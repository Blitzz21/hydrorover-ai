using HydroRoverAI.Data;
using HydroRoverAI.Hubs;
using HydroRoverAI.Models;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using System.Diagnostics;
using System.Net.Sockets;

namespace HydroRoverAI.Services;

/// <summary>
/// Link to the real rover. Nothing here is simulated: every reading comes from telemetry the rover posts to
/// <c>/api/rover/telemetry</c>, and dashboard buttons become commands the rover collects in the reply
/// (or from <c>/api/rover/commands</c>). When the rover stops reporting it is shown as offline.
/// </summary>
public sealed class RoverLinkService(
    IDbContextFactory<AppDbContext> dbFactory,
    IHubContext<RoverHub> hub,
    RoverStateService state,
    IConfiguration config,
    ILogger<RoverLinkService> logger) : BackgroundService, IRoverService
{
    private const int MaxQueuedCommands = 200;
    private static readonly TimeSpan MoveCommandLifetime = TimeSpan.FromSeconds(1.5);

    private readonly object gate = new();
    private readonly RoverState current = new();
    private readonly LinkedList<NavEvent> events = new();
    private readonly LinkedList<RoverCommand> commands = new();
    private long nextCommandId = DateTime.UtcNow.Ticks / TimeSpan.TicksPerMillisecond; // keeps ids increasing across restarts
    private AppSettings settings = new();
    private FarmMap farmMap = new();
    private List<PlanStop> planStops = [];
    private List<GeoPoint> planLoop = [];
    private bool lowBatteryAlerted, lostDuringMission;
    private int lastStoredStops = -1;
    private DateTime lastGpsStored;

    /// <summary>Ids of the last command that changed these, so a late telemetry report can't undo a button press.</summary>
    private long estopCmd, manualCmd, pauseCmd;

    private TimeSpan OfflineAfter => TimeSpan.FromSeconds(Math.Clamp(config.GetValue("Rover:OfflineAfterSeconds", 5), 2, 120));

    public event Action<RoverState>? Updated;

    public RoverState Current { get { lock (gate) return current.Clone(); } }

    public IReadOnlyList<NavEvent> RecentEvents(int count = 20)
    {
        lock (gate) return events.Take(count).ToList();
    }

    // ───────────────────────────── telemetry from the rover ─────────────────────────────

    public async Task<IReadOnlyList<RoverCommand>> ReceiveTelemetryAsync(RoverTelemetryDto t)
    {
        GpsReading? gps = null;
        Alert? alert = null;
        (int Id, MissionStatus Status, string Notes)? finish = null;
        (int Id, MissionStatus Status)? missionStatus = null;
        int? progressId = null;
        int scanned = 0, healthy = 0, symptoms = 0;
        long after;

        lock (gate)
        {
            var now = DateTime.UtcNow;
            var wasConnected = current.Connected;
            current.Connected = true;
            current.LastSeenUtc = now;
            current.LastUpdated = now;
            if (!wasConnected)
            {
                lostDuringMission = false;
                Log("Rover connected", "Telemetry is coming in");
            }

            var acked = t.LastCommandId ?? 0;
            if (acked > current.CommandsAcked) current.CommandsAcked = acked;
            after = acked;

            // Which link the report came over. The rover prefers Wi-Fi, falls back to mobile data, and works offline when it has neither.
            var link = (t.Link ?? "").Trim().ToLowerInvariant() switch { "wifi" or "wi-fi" or "wlan" => "wifi", "cellular" or "mobile" or "data" or "lte" or "4g" or "3g" => "cellular", _ => "" };
            if (link != "" && link != current.Link)
            {
                if (current.Link != "") Log(link == "wifi" ? "Rover back on Wi-Fi" : "Rover switched to mobile data", link == "wifi" ? "Reports come over Wi-Fi again" : "Wi-Fi is out of reach; reports now come over the rover's SIM");
                current.Link = link;
            }
            if (t.SignalPercent is int sig) current.SignalPercent = Math.Clamp(sig, 0, 100);
            if (t.Backlog is int bk)
            {
                if (bk > 0 && current.Backlog == 0) Log("Uploading offline data", $"{bk} readings saved while the rover had no signal");
                current.Backlog = Math.Max(0, bk);
            }

            if (t.BatteryPercent is double b) { current.BatteryPercent = Math.Clamp(b, 0, 100); current.HasBattery = true; }
            if (t.GpsFix is bool fix) current.HasGpsFix = fix;
            if (t.Latitude is double lat && t.Longitude is double lng && lat is >= -90 and <= 90 && lng is >= -180 and <= 180)
            {
                current.Latitude = lat; current.Longitude = lng;
                if (t.GpsFix is null) current.HasGpsFix = true;
            }
            if (t.SpeedMps is double sp) current.SpeedMps = Math.Max(0, sp);
            if (t.HeadingDeg is double hd) current.HeadingDeg = ((hd % 360) + 360) % 360;
            if (t.ObstacleCm is double ob) { current.ObstacleDistanceCm = Math.Max(0, ob); current.HasObstacleReading = true; }
            if (t.ObstacleDetected is bool od) current.ObstacleDetected = od;
            if (t.BlockedSecondsLeft is int bl) current.BlockedSecondsLeft = Math.Max(0, bl);
            if (t.LineSensors is int ls) { current.LineSensorMask = ls & 0b11111; current.HasLineSensors = true; }
            if (t.Phase != null) current.ScanPhase = t.Phase;
            if (t.PhaseSecondsLeft is int pl) current.PhaseSecondsLeft = Math.Max(0, pl);
            if (!string.IsNullOrWhiteSpace(t.CurrentStop)) current.CurrentStation = t.CurrentStop.Trim();

            // Fields the operator can change from the dashboard: trust the rover only once it has seen that command.
            if (t.EmergencyStop is bool es && acked >= estopCmd) current.EmergencyStopActive = es;
            if (t.ManualMode is bool mm && acked >= manualCmd) current.ManualMode = mm;

            current.Status = (t.Status ?? "").Trim().ToLowerInvariant() switch
            {
                "moving" => RoverStatus.Moving,
                "scanning" => RoverStatus.Scanning,
                "idle" => RoverStatus.Idle,
                _ => current.Status == RoverStatus.Offline ? RoverStatus.Online : current.Status
            };

            // Mission progress reported by the rover.
            if (current.MissionId is int mid && mid > 0 && (t.MissionId is null || t.MissionId == mid))
            {
                if (t.StopsTotal is int st && st > 0) current.StationsTotal = st;
                if (t.StopsCompleted is int sc)
                {
                    current.StationsCompleted = Math.Clamp(sc, 0, current.StationsTotal);
                    current.MissionProgress = current.StationsTotal == 0 ? 0 : (int)Math.Round(current.StationsCompleted * 100d / current.StationsTotal);
                }
                if (current.MissionStartedAt is DateTime started) current.MissionElapsed = now - started;
                current.EtaMinutes = Eta();

                var ms = (t.MissionState ?? "").Trim().ToLowerInvariant();
                if (ms is "completed" or "stopped")
                {
                    finish = (mid, ms == "completed" ? MissionStatus.Completed : MissionStatus.Stopped,
                        ms == "completed" ? "Completed by the rover" : "Stopped by the rover");
                    Log(ms == "completed" ? "Mission completed" : "Mission stopped by rover",
                        $"{current.StationsCompleted} of {current.StationsTotal} stops · {current.HealthyCount + current.SymptomCount} detections received");
                    if (ms == "completed")
                        alert = new Alert { Title = "Mission completed", Message = $"Row sweep finished: {current.StationsCompleted} stops, {current.HealthyCount + current.SymptomCount} detections received ({current.SymptomCount} flagged).", Severity = AlertSeverity.Info };
                    ClearMission();
                }
                else if (acked >= pauseCmd)
                {
                    var paused = ms is "paused" or "blocked";
                    if (ms is "running" or "paused" or "blocked" && paused != current.MissionPaused)
                    {
                        current.MissionPaused = paused;
                        missionStatus = (mid, paused ? MissionStatus.Paused : MissionStatus.Running);
                        if (ms == "blocked")
                        {
                            Log("Path blocked", $"Rover paused the mission at {current.CurrentStation}: something is in the way", AlertSeverity.Critical);
                            alert = new Alert { Title = "Rover path blocked", Message = $"The rover paused before {current.CurrentStation} because its path is blocked. Clear it and press Resume.", Severity = AlertSeverity.Critical };
                        }
                    }
                }

                if (finish == null && current.StationsCompleted != lastStoredStops)
                {
                    lastStoredStops = current.StationsCompleted;
                    progressId = mid;
                    (scanned, healthy, symptoms) = (current.HealthyCount + current.SymptomCount, current.HealthyCount, current.SymptomCount);
                }
            }

            if (current.HasGpsFix && (current.Latitude != 0 || current.Longitude != 0)
                && (progressId != null || (current.SpeedMps > 0 && now - lastGpsStored > TimeSpan.FromSeconds(10))))
            {
                gps = new GpsReading { Latitude = current.Latitude, Longitude = current.Longitude, RecordedAt = now };
                lastGpsStored = now;
            }

            foreach (var e in (t.Events ?? []).Take(20))
            {
                if (string.IsNullOrWhiteSpace(e.Title)) continue;
                var sev = Enum.TryParse<AlertSeverity>(e.Severity, true, out var sv) ? sv : AlertSeverity.Info;
                Log(Trim(e.Title, 80), Trim(e.Message ?? "", 300), sev);
                if (sev == AlertSeverity.Critical) alert ??= new Alert { Title = Trim(e.Title, 80), Message = Trim(e.Message ?? "", 300), Severity = sev };
            }

            if (current.HasBattery && current.BatteryPercent < 20 && !lowBatteryAlerted)
            {
                lowBatteryAlerted = true;
                Log("Low battery", $"Battery at {current.BatteryPercent:0}% — return to dock soon", AlertSeverity.Warning);
                alert ??= new Alert { Title = "Low battery", Message = $"Rover battery at {current.BatteryPercent:0}%. Return it to its dock.", Severity = AlertSeverity.Warning };
            }
            else if (current.BatteryPercent > 30) lowBatteryAlerted = false;
        }

        if (gps != null || alert != null || progressId != null || missionStatus != null)
        {
            await using var db = await dbFactory.CreateDbContextAsync();
            if (gps != null) db.GpsReadings.Add(gps);
            if (alert != null) db.Alerts.Add(alert);
            if (progressId is int pid && await db.Missions.FindAsync(pid) is { } m)
            {
                m.PlantsScanned = scanned; m.HealthyCount = healthy; m.DiseasedCount = symptoms;
            }
            if (missionStatus is { } ms2 && await db.Missions.FindAsync(ms2.Id) is { } m2) m2.Status = ms2.Status;
            await db.SaveChangesAsync();
            state.NotifyData();
        }
        if (finish is { } f) await FinishMissionAsync(f.Id, f.Status, f.Notes);
        Publish();
        return PendingCommands(after);
    }

    public IReadOnlyList<RoverCommand> PendingCommands(long afterId)
    {
        var now = DateTime.UtcNow;
        lock (gate) return commands.Where(c => c.Id > afterId && (c.ExpiresAt is null || c.ExpiresAt > now)).ToList();
    }

    // ───────────────────────────── commands from the dashboard ─────────────────────────────

    public async Task StartAsync()
    {
        Mission mission;
        lock (gate)
        {
            if (!current.Connected || current.EmergencyStopActive || current.MissionId != null) return;
            current.MissionId = -1; // reserve so a double click cannot start two missions
            mission = new Mission
            {
                Name = $"Row health sweep · {DateTime.Now:MMM d, HH:mm}",
                StartedAt = DateTime.UtcNow,
                Status = MissionStatus.Running,
                Notes = "Started from the dashboard"
            };
        }
        try
        {
            await using var db = await dbFactory.CreateDbContextAsync();
            db.Missions.Add(mission);
            await db.SaveChangesAsync();
        }
        catch
        {
            lock (gate) current.MissionId = null;
            throw;
        }
        lock (gate)
        {
            current.MissionId = mission.Id;
            current.MissionName = mission.Name;
            current.MissionStartedAt = mission.StartedAt;
            current.MissionPaused = false;
            current.StationsTotal = PlannedStops();
            current.StationsCompleted = 0;
            current.MissionProgress = 0;
            current.MissionElapsed = TimeSpan.Zero;
            current.ScannedCount = current.HealthyCount = current.SymptomCount = 0;
            current.EtaMinutes = Eta();
            lastStoredStops = -1;
            Enqueue("start-mission", new { missionId = mission.Id, name = mission.Name, route = Route() });
            Log("Mission sent to rover", $"{current.StationsTotal} stops · checking {SidesText()} · {settings.ScanIntervalSeconds}s per lettuce");
        }
        Publish();
        state.NotifyData();
    }

    public async Task PauseAsync()
    {
        int id;
        lock (gate)
        {
            if (current.MissionId is not > 0 || current.MissionPaused) return;
            id = current.MissionId.Value;
            current.MissionPaused = true;
            pauseCmd = Enqueue("pause", new { missionId = id });
            Log("Pause sent", $"Rover will hold at {Stop()}");
        }
        await SetMissionStatusAsync(id, MissionStatus.Paused);
        Publish();
    }

    public async Task ResumeAsync()
    {
        int id;
        lock (gate)
        {
            if (current.MissionId is not > 0 || !current.MissionPaused || current.EmergencyStopActive || !current.Connected) return;
            id = current.MissionId.Value;
            current.MissionPaused = false;
            pauseCmd = Enqueue("resume", new { missionId = id });
            Log("Resume sent", $"Continuing from {Stop()}");
        }
        await SetMissionStatusAsync(id, MissionStatus.Running);
        Publish();
    }

    public async Task StopAsync()
    {
        int? id = null;
        lock (gate)
        {
            Enqueue("stop", current.MissionId is > 0 ? new { missionId = current.MissionId } : null);
            if (current.MissionId is > 0)
            {
                id = current.MissionId;
                Log("Stop sent", $"Mission ended at {Stop()} · {current.HealthyCount + current.SymptomCount} detections received");
                ClearMission();
            }
            else Log("Stop sent", "Rover told to halt");
        }
        if (id is int mid) await FinishMissionAsync(mid, MissionStatus.Stopped, "Stopped by operator");
        Publish();
    }

    public async Task EmergencyStopAsync()
    {
        int? pausedId = null;
        lock (gate)
        {
            current.EmergencyStopActive = true;
            estopCmd = Enqueue("estop", null);
            if (current.MissionId is > 0 && !current.MissionPaused)
            {
                current.MissionPaused = true;
                pausedId = current.MissionId;
            }
            Log("Emergency stop sent", current.Connected ? "Rover told to cut the motors" : "Rover is offline: it will stop as soon as it reconnects. Use the physical E-stop if it is moving.", AlertSeverity.Critical);
        }
        await using (var db = await dbFactory.CreateDbContextAsync())
        {
            db.Alerts.Add(new Alert { Title = "Emergency stop activated", Message = "Operator pressed the emergency stop on the dashboard.", Severity = AlertSeverity.Critical });
            if (pausedId is int id && await db.Missions.FindAsync(id) is { } m) m.Status = MissionStatus.Paused;
            await db.SaveChangesAsync();
        }
        Publish();
        state.NotifyData();
    }

    public Task ResetEmergencyStopAsync()
    {
        lock (gate)
        {
            if (!current.EmergencyStopActive) return Task.CompletedTask;
            current.EmergencyStopActive = false;
            estopCmd = Enqueue("estop-reset", null);
            Log("E-stop reset sent", current.MissionPaused ? "Mission stays paused — press Resume to continue" : "Awaiting command");
        }
        Publish();
        return Task.CompletedTask;
    }

    public async Task SetManualModeAsync(bool enabled)
    {
        int? pausedId = null;
        lock (gate)
        {
            if (current.ManualMode == enabled) return;
            if (enabled && current.MissionId is > 0 && !current.MissionPaused)
            {
                current.MissionPaused = true;
                pausedId = current.MissionId;
                pauseCmd = Enqueue("pause", new { missionId = pausedId });
            }
            current.ManualMode = enabled;
            manualCmd = Enqueue("manual-mode", new { enabled });
            Log(enabled ? "Manual control on" : "Manual control off", enabled ? (pausedId != null ? "Mission paused for manual driving" : "Use the D-pad or arrow keys") : "Rover back under autonomous control");
        }
        if (pausedId is int id) await SetMissionStatusAsync(id, MissionStatus.Paused);
        Publish();
    }

    public Task ManualMoveAsync(string direction)
    {
        lock (gate)
        {
            if (direction is not ("Forward" or "Backward" or "Left" or "Right" or "Stop")) return Task.CompletedTask;
            if (direction != "Stop" && (!current.ManualMode || current.EmergencyStopActive || !current.Connected)) return Task.CompletedTask;
            // Short-lived: a drive command that arrives late is dropped instead of moving the rover unexpectedly.
            Enqueue("move", new { direction = direction.ToLowerInvariant(), speedMps = Math.Round(Math.Min(.25, settings.MaxSpeed), 2) },
                direction == "Stop" ? null : MoveCommandLifetime);
        }
        Publish();
        return Task.CompletedTask;
    }

    public void RegisterDetection(Detection d)
    {
        lock (gate)
        {
            if (current.MissionId is not > 0) return;
            if (d.Result == DetectionResult.Healthy) current.HealthyCount++; else current.SymptomCount++;
            current.ScannedCount = current.HealthyCount + current.SymptomCount;
            Log(d.Result == DetectionResult.Healthy ? "Detection received" : "Symptoms flagged",
                $"{d.PlantId} at {d.Station}: {Ui.Disease(d.Disease)} ({d.Confidence:P0})",
                d.Result == DetectionResult.Healthy ? AlertSeverity.Info : AlertSeverity.Warning);
        }
        Publish();
    }

    public Task ApplySettingsAsync(AppSettings s)
    {
        lock (gate)
        {
            ApplySettings(s);
            Enqueue("config", Route());
            Log("Settings sent to rover", $"{settings.StationCount} stops · checking {SidesText()} · {settings.ScanIntervalSeconds}s per lettuce · " +
                (settings.ObstacleCheckEnabled ? $"blocker check on ({settings.ObstacleStopCm} cm, wait {settings.ObstacleWaitSeconds}s)" : "blocker check OFF"));
        }
        Publish();
        return Task.CompletedTask;
    }

    public Task ApplyFarmMapAsync(FarmMap map, AppSettings? s = null)
    {
        lock (gate)
        {
            ApplyFarmMap(map);
            ApplySettings(s ?? settings);
            Enqueue("config", Route());
            Log(farmMap.PlanDone ? "Farm map sent to rover" : "Farm map saved (draft)",
                farmMap.PlanDone ? $"{planStops.Count} lettuce stops on a {planLoop.Count}-point loop"
                                 : $"{planLoop.Count}-point loop · {planStops.Count} stops so far · press Done to send the stops");
        }
        Publish();
        return Task.CompletedTask;
    }

    private void ApplyFarmMap(FarmMap m)
    {
        farmMap = m;
        planLoop = m.GetLoop();
        planStops = m.GetStops();
        current.FarmPlace = m.Place;
        current.PlanDone = m.PlanDone && planStops.Count > 0;
        current.PlanStops = planStops.Count;
    }

    /// <summary>Stops in the next mission: the plotted stops once the owner pressed Done, otherwise the stop count from route setup.</summary>
    private int PlannedStops() => current.PlanDone ? planStops.Count : Math.Clamp(settings.StationCount, 1, FarmMap.MaxStops);

    public async Task<ConnectionTestResult> TestConnectionAsync(string host, int port)
    {
        var sw = Stopwatch.StartNew();
        if (string.IsNullOrWhiteSpace(host)) return new(false, "Enter the rover's IP address first.", 0);
        try
        {
            using var client = new TcpClient();
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(3));
            await client.ConnectAsync(host.Trim(), port, cts.Token);
            return new(true, $"Reached {host}:{port} in {sw.ElapsedMilliseconds} ms.", sw.ElapsedMilliseconds);
        }
        catch (OperationCanceledException)
        {
            return new(false, $"No response from {host}:{port} within 3 s.", sw.ElapsedMilliseconds);
        }
        catch (Exception ex)
        {
            return new(false, $"Could not reach {host}:{port} — {ex.Message}", sw.ElapsedMilliseconds);
        }
    }

    // ───────────────────────────── background: settings + offline watch ─────────────────────────────

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try
        {
            await using var db = await dbFactory.CreateDbContextAsync(ct);
            var s = await db.Settings.AsNoTracking().FirstOrDefaultAsync(ct) ?? new AppSettings();
            var fm = await db.FarmMaps.AsNoTracking().FirstOrDefaultAsync(ct) ?? new FarmMap();
            // A mission left open by a previous run can't be resumed: the dashboard lost track of it.
            await db.Missions.Where(m => m.Status == MissionStatus.Running || m.Status == MissionStatus.Paused)
                .ExecuteUpdateAsync(u => u.SetProperty(m => m.Status, MissionStatus.Aborted).SetProperty(m => m.Notes, "Aborted: dashboard restarted mid-mission"), ct);
            lock (gate)
            {
                ApplyFarmMap(fm);
                ApplySettings(s);
                Log("Dashboard started", "Waiting for the rover to send telemetry");
            }
            Publish();
        }
        catch (OperationCanceledException) { return; }
        catch (Exception ex) { logger.LogError(ex, "Could not load rover settings"); }

        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(1));
        try
        {
            while (await timer.WaitForNextTickAsync(ct))
            {
                try { await WatchAsync(); }
                catch (Exception ex) { logger.LogError(ex, "Rover link check failed"); }
            }
        }
        catch (OperationCanceledException) { }
    }

    private async Task WatchAsync()
    {
        Alert? alert = null;
        var changed = false;
        lock (gate)
        {
            var now = DateTime.UtcNow;
            if (current.Connected && current.LastSeenUtc is DateTime seen && now - seen > OfflineAfter)
            {
                current.Connected = false;
                current.Status = RoverStatus.Offline;
                current.SpeedMps = 0;
                changed = true;
                Log("Rover offline", $"No telemetry for {OfflineAfter.TotalSeconds:0} s", current.MissionId is > 0 ? AlertSeverity.Critical : AlertSeverity.Warning);
                if (current.MissionId is > 0 && !lostDuringMission)
                {
                    lostDuringMission = true;
                    alert = new Alert { Title = "Rover connection lost", Message = $"The rover stopped reporting during a mission (last at {Stop()}). It keeps driving its saved plan on its own and uploads what it saw when Wi-Fi or mobile data comes back. If it stays silent, check its power.", Severity = AlertSeverity.Critical };
                }
            }
            if (current.MissionId is > 0 && current.MissionStartedAt is DateTime started)
            {
                current.MissionElapsed = now - started;
                changed = true;
            }
            // Drop expired drive commands so the queue stays small.
            for (var n = commands.First; n != null;)
            {
                var next = n.Next;
                if (n.Value.ExpiresAt is DateTime exp && exp < now) commands.Remove(n);
                n = next;
            }
        }
        if (alert != null)
        {
            await using var db = await dbFactory.CreateDbContextAsync();
            db.Alerts.Add(alert);
            await db.SaveChangesAsync();
            state.NotifyData();
        }
        if (changed) Publish();
    }

    // ───────────────────────────── helpers (call while holding gate) ─────────────────────────────

    private long Enqueue(string type, object? data, TimeSpan? lifetime = null)
    {
        var now = DateTime.UtcNow;
        var cmd = new RoverCommand(++nextCommandId, type, now, lifetime is { } l ? now + l : null, data);
        commands.AddLast(cmd);
        while (commands.Count > MaxQueuedCommands) commands.RemoveFirst();
        current.CommandsQueued = cmd.Id;
        return cmd.Id;
    }

    private void ApplySettings(AppSettings s)
    {
        settings = s;
        current.ScanSides = s.ScanSides is "Left" or "Right" ? s.ScanSides : "Both";
        current.ObstacleCheckEnabled = s.ObstacleCheckEnabled;
        if (current.MissionId == null) current.StationsTotal = PlannedStops();
        var hasPin = s.FarmLatitude is >= -90 and <= 90 && s.FarmLongitude is >= -180 and <= 180;
        current.FarmLocationSet = hasPin;
        current.FarmLatitude = hasPin ? s.FarmLatitude!.Value : 0;
        current.FarmLongitude = hasPin ? s.FarmLongitude!.Value : 0;
        current.FarmName = s.FarmName ?? "";
    }

    private object Route() => new
    {
        stops = PlannedStops(),
        stopsPerRow = Math.Clamp(settings.StopsPerRow, 1, 50),
        spacingCm = settings.StationSpacingCm,
        sides = settings.ScanSides.ToLowerInvariant(),
        secondsPerLettuce = settings.ScanIntervalSeconds,
        obstacleCheck = settings.ObstacleCheckEnabled,
        obstacleStopCm = settings.ObstacleStopCm,
        obstacleWaitSeconds = settings.ObstacleWaitSeconds,
        maxSpeedMps = settings.MaxSpeed,
        farm = settings.FarmLatitude is double la && settings.FarmLongitude is double lo
            ? new { latitude = la, longitude = lo, name = settings.FarmName, country = farmMap.Country, region = farmMap.Region, province = farmMap.Province, city = farmMap.City, barangay = farmMap.Barangay }
            : null,
        // The owner's map plan. Sent only after "Done": loop points in driving order, then each stop with the side(s) to check.
        plan = current.PlanDone
            ? new
            {
                loop = planLoop.Select(p => new { latitude = p.Lat, longitude = p.Lng }),
                closedLoop = planLoop.Count >= 3,
                stops = planStops.Select(x => new { n = x.N, latitude = x.Lat, longitude = x.Lng, side = x.Side.ToLowerInvariant(), alongM = Math.Round(x.AlongM, 2) })
            }
            : null
    };

    private string SidesText() => current.PlanDone ? "sides set per stop" : settings.ScanSides == "Both" ? "left and right" : settings.ScanSides.ToLowerInvariant() + " side only";

    private string Stop() => string.IsNullOrEmpty(current.CurrentStation) ? "its current position" : current.CurrentStation;

    private int Eta()
    {
        var remaining = Math.Max(0, current.StationsTotal - current.StationsCompleted);
        var sides = settings.ScanSides == "Both" ? 2 : 1;
        var drive = Math.Max(1, Math.Ceiling(settings.StationSpacingCm / 100.0 / Math.Max(.05, settings.MaxSpeed * .31)));
        return (int)Math.Ceiling(remaining * (sides * settings.ScanIntervalSeconds + drive) / 60d);
    }

    private void ClearMission()
    {
        current.MissionId = null;
        current.MissionPaused = false;
        current.MissionName = "";
        current.MissionStartedAt = null;
        current.ScanPhase = "";
        current.PhaseSecondsLeft = 0;
        current.BlockedSecondsLeft = 0;
        current.EtaMinutes = 0;
    }

    private static string Trim(string s, int max) => s.Length <= max ? s : s[..max];

    public async Task<(int Gps, int Events)> ReceiveBacklogAsync(RoverBacklogDto backlog)
    {
        var now = DateTime.UtcNow;
        static bool Recent(DateTime at, DateTime now) { var u = at.ToUniversalTime(); return u <= now.AddMinutes(1) && u > now.AddDays(-30); }
        var gps = (backlog.Gps ?? []).Take(5000)
            .Where(p => Recent(p.At, now) && p.Latitude is >= -90 and <= 90 && p.Longitude is >= -180 and <= 180 && (p.Latitude != 0 || p.Longitude != 0))
            .Select(p => new GpsReading { Latitude = p.Latitude, Longitude = p.Longitude, RecordedAt = p.At.ToUniversalTime() }).ToList();
        var evs = (backlog.Events ?? []).Take(500).Where(e => !string.IsNullOrWhiteSpace(e.Title) && Recent(e.At, now)).OrderBy(e => e.At).ToList();
        var alerts = new List<Alert>();
        lock (gate)
        {
            foreach (var e in evs)
            {
                var sev = Enum.TryParse<AlertSeverity>(e.Severity, true, out var sv) ? sv : AlertSeverity.Info;
                var title = Trim(e.Title, 80) + " (while offline)";
                InsertEvent(new NavEvent(e.At.ToUniversalTime(), title, Trim(e.Message ?? "", 300), sev));
                if (sev == AlertSeverity.Critical) alerts.Add(new Alert { Title = title, Message = Trim(e.Message ?? "", 300), Severity = sev, CreatedAt = e.At.ToUniversalTime() });
            }
            if (gps.Count + evs.Count > 0)
            {
                current.LastBacklogAt = now;
                Log("Offline data received", $"{gps.Count} GPS points and {evs.Count} events recorded while the rover had no signal");
            }
        }
        if (gps.Count + alerts.Count > 0)
        {
            await using var db = await dbFactory.CreateDbContextAsync();
            db.GpsReadings.AddRange(gps);
            db.Alerts.AddRange(alerts);
            await db.SaveChangesAsync();
            state.NotifyData();
        }
        Publish();
        return (gps.Count, evs.Count);
    }

    /// <summary>Adds an event at its own time, keeping the log newest first.</summary>
    private void InsertEvent(NavEvent e)
    {
        var n = events.First;
        while (n != null && n.Value.At > e.At) n = n.Next;
        if (n == null) events.AddLast(e); else events.AddBefore(n, e);
        while (events.Count > 60) events.RemoveLast();
    }

    private void Log(string title, string message, AlertSeverity severity = AlertSeverity.Info)
    {
        events.AddFirst(new NavEvent(DateTime.UtcNow, title, message, severity));
        while (events.Count > 60) events.RemoveLast();
        current.NavigationMessage = title;
    }

    // ───────────────────────────── persistence + broadcast ─────────────────────────────

    private async Task FinishMissionAsync(int id, MissionStatus status, string notes)
    {
        int scanned, healthy, symptoms;
        lock (gate) { scanned = current.ScannedCount; healthy = current.HealthyCount; symptoms = current.SymptomCount; }
        await using var db = await dbFactory.CreateDbContextAsync();
        if (await db.Missions.FindAsync(id) is { } m)
        {
            m.Status = status;
            m.CompletedAt = DateTime.UtcNow;
            m.PlantsScanned = Math.Max(m.PlantsScanned, scanned);
            m.HealthyCount = Math.Max(m.HealthyCount, healthy);
            m.DiseasedCount = Math.Max(m.DiseasedCount, symptoms);
            m.Notes = notes;
            await db.SaveChangesAsync();
        }
        state.NotifyData();
    }

    private async Task SetMissionStatusAsync(int id, MissionStatus status)
    {
        await using var db = await dbFactory.CreateDbContextAsync();
        await db.Missions.Where(m => m.Id == id).ExecuteUpdateAsync(u => u.SetProperty(m => m.Status, status));
        state.NotifyData();
    }

    private void Publish()
    {
        var snapshot = Current;
        state.Update(snapshot);
        Updated?.Invoke(snapshot);
        _ = hub.Clients.All.SendAsync("RoverUpdated", snapshot).ContinueWith(
            t => logger.LogDebug(t.Exception, "SignalR broadcast failed"), TaskContinuationOptions.OnlyOnFaulted);
    }
}
