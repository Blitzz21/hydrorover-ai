using System.ComponentModel.DataAnnotations;

namespace HydroRoverAI.Models;
public enum RoverStatus { Online, Offline, Moving, Idle, Scanning }
public enum DetectionResult { Healthy, VisibleSymptoms }
public enum AlertSeverity { Info, Warning, Critical }
public enum SensorState { OK, Warning, Fault }
public enum MissionStatus { Queued, Running, Paused, Completed, Stopped, Aborted }
public enum DiseaseCategory { None, Tipburn, DownyMildew, BacterialLeafSpot, NutrientDeficiency, Unknown }

public sealed class RoverState {
 public RoverStatus Status {get;set;}=RoverStatus.Offline; public double BatteryPercent {get;set;} public double Latitude {get;set;} public double Longitude {get;set;} public bool HasGpsFix {get;set;} public double SpeedMps {get;set;} public string CurrentStation {get;set;}=""; public int StationsCompleted {get;set;} public int StationsTotal {get;set;}=24; public int MissionProgress {get;set;} public TimeSpan MissionElapsed {get;set;} public int EtaMinutes {get;set;} public bool EmergencyStopActive {get;set;} public bool ObstacleDetected {get;set;} public double ObstacleDistanceCm {get;set;} public DateTime LastUpdated {get;set;}=DateTime.UtcNow; public bool ManualMode {get;set;} public string NavigationMessage {get;set;}="Waiting for the rover to connect";
 public int? MissionId {get;set;} public string MissionName {get;set;}=""; public DateTime? MissionStartedAt {get;set;} public bool MissionPaused {get;set;}
 public int ScannedCount {get;set;} public int HealthyCount {get;set;} public int SymptomCount {get;set;}
 public int LineSensorMask {get;set;} public double HeadingDeg {get;set;}
 /// <summary>What the rover is doing at the current stop: Driving, Checking left, Checking right, Blocked.</summary>
 public string ScanPhase {get;set;}=""; public int PhaseSecondsLeft {get;set;} public string ScanSides {get;set;}="Both";
 public bool FarmLocationSet {get;set;} public double FarmLatitude {get;set;} public double FarmLongitude {get;set;} public string FarmName {get;set;}="";
 public bool ObstacleCheckEnabled {get;set;}=true; public int BlockedSecondsLeft {get;set;}
 /// <summary>Place name of the farm pin (barangay, city) and whether the owner finished plotting the stops on the map.</summary>
 public string FarmPlace {get;set;}=""; public bool PlanDone {get;set;} public int PlanStops {get;set;}
 /// <summary>True while the real rover is sending telemetry. Every reading above is only meaningful when this is true.</summary>
 public bool Connected {get;set;} public DateTime? LastSeenUtc {get;set;} public bool HasBattery {get;set;} public bool HasObstacleReading {get;set;} public bool HasLineSensors {get;set;}
 public long CommandsQueued {get;set;} public long CommandsAcked {get;set;}
 /// <summary>How the rover is reaching the dashboard: "wifi", "cellular" (mobile data) or "" (unknown). <c>Backlog</c> = readings it saved offline and has not uploaded yet.</summary>
 public string Link {get;set;}=""; public int? SignalPercent {get;set;} public int Backlog {get;set;} public DateTime? LastBacklogAt {get;set;}
 public bool HasActiveMission => MissionId is > 0;
 public RoverState Clone() => (RoverState)MemberwiseClone();
}
public sealed class Mission { public int Id {get;set;} public string Name {get;set;}="Lettuce scan"; public DateTime StartedAt {get;set;}=DateTime.UtcNow; public DateTime? CompletedAt {get;set;} public int PlantsScanned {get;set;} public int HealthyCount {get;set;} public int DiseasedCount {get;set;} public MissionStatus Status {get;set;}=MissionStatus.Completed; public string Notes {get;set;}=""; }
public sealed class Detection { public int Id {get;set;} public string PlantId {get;set;}=""; public string Station {get;set;}=""; public DetectionResult Result {get;set;} public DiseaseCategory Disease {get;set;} public double Confidence {get;set;} public DateTime CapturedAt {get;set;}=DateTime.UtcNow; public string ImageUrl {get;set;}="/images/lettuce-healthy.svg"; public string Notes {get;set;}=""; public bool Reviewed {get;set;} public double HealthyConfidence {get;set;} public double SymptomConfidence {get;set;}
 /// <summary>The AI model's class (e.g. "downy_mildew"), its display name and group (fungal, viral, pest_damage …). Empty for detections sent without them.</summary>
 public string Condition {get;set;}=""; public string ConditionName {get;set;}=""; public string ConditionGroup {get;set;}="";
 /// <summary>True when the model was not sure enough: a person should look at the photo.</summary>
 public bool NeedsReview {get;set;} public string ModelVersion {get;set;}=""; public string TopJson {get;set;}=""; }
public sealed class Alert { public int Id {get;set;} public string Title {get;set;}=""; public string Message {get;set;}=""; public AlertSeverity Severity {get;set;} public DateTime CreatedAt {get;set;}=DateTime.UtcNow; public bool IsRead {get;set;} }
public sealed class GpsReading { public int Id {get;set;} public double Latitude {get;set;} public double Longitude {get;set;} public DateTime RecordedAt {get;set;}=DateTime.UtcNow; }
public sealed class SensorStatus { public string Name {get;set;}=""; public SensorState State {get;set;}=SensorState.OK; public string Detail {get;set;}="Operational"; }
public sealed class AppSettings { public int Id {get;set;}=1; public string RoverHost {get;set;}=""; [Range(1,65535)] public int Port {get;set;}=8080; public string Protocol {get;set;}="WebSocket"; public string DefaultMode {get;set;}="Autonomous"; [Range(0.1,2.0)] public double MaxSpeed {get;set;}=0.6; [Range(5,200)] public int ObstacleStopCm {get;set;}=25; [Range(1,120)] public int ScanIntervalSeconds {get;set;}=4; [Range(1,1000)] public int StationCount {get;set;}=24; [Range(5,100)] public int StationSpacingCm {get;set;}=30; public double? FarmLatitude {get;set;} public double? FarmLongitude {get;set;} public string FarmName {get;set;}=""; public string ScanSides {get;set;}="Both"; public bool ObstacleCheckEnabled {get;set;}=true; public int ObstacleWaitSeconds {get;set;}=10; public int StopsPerRow {get;set;}=8; public string CameraStreamUrl {get;set;}=""; public string OperatorName {get;set;}=""; public string Email {get;set;}=""; public bool AlertNotifications {get;set;}=true; public bool CriticalOnly {get;set;}=false; }
/// <summary>A detection from the rover. <c>CapturedAt</c> is when the photo was taken: detections made offline are uploaded later with their real time.
/// <c>Condition</c> / <c>ConditionName</c> / <c>ConditionGroup</c> come from the AI model's model.json; <c>Top</c> is its best guesses; <c>NeedsReview</c> flags an uncertain result.</summary>
public sealed record DetectionIngestDto(string PlantId, string Station, string Result, string? Disease, double Confidence, string? ImageUrl, string? Notes, DateTime? CapturedAt = null,
    string? Condition = null, string? ConditionName = null, string? ConditionGroup = null, bool? NeedsReview = null, string? ModelVersion = null, ConditionScore[]? Top = null);
public sealed record ConditionScore(string Condition, double Confidence);

public sealed class Plant { public int Id {get;set;} public string PlantId {get;set;}=""; public string RowName {get;set;}=""; public int Position {get;set;} public string Variety {get;set;}="Butterhead"; public DateTime PlantedAt {get;set;}=DateTime.UtcNow.AddDays(-28); }

public sealed record NavEvent(DateTime At, string Title, string Message, AlertSeverity Severity);
public sealed record ConnectionTestResult(bool Success, string Message, long ElapsedMs);
public sealed record DailyCount(DateTime Day, int Total, int Symptoms);
public sealed class DashboardStats { public int Total {get;set;} public int Healthy {get;set;} public int Symptoms {get;set;} public int PendingReview {get;set;} public double HealthPct {get;set;} public double HealthDelta {get;set;} public List<DailyCount> Daily {get;set;}=[]; public Dictionary<DiseaseCategory,int> Diseases {get;set;}=[]; }

/// <summary>A dashboard user. Passwords are stored only as salted PBKDF2 hashes (ASP.NET Core PasswordHasher).</summary>
public sealed class AppUser { public int Id {get;set;} public string Email {get;set;}=""; public string DisplayName {get;set;}=""; public string PasswordHash {get;set;}=""; public DateTime CreatedAt {get;set;}=DateTime.UtcNow; public DateTime? LastLoginAt {get;set;}
 /// <summary>The person's answer to the location-sharing agreement: "" (not asked yet), "Accepted" or "Declined".</summary>
 public string LocationConsent {get;set;}=""; public DateTime? LocationConsentAt {get;set;} }

/// <summary>The route and scanning options the owner edits on the Rover location page.</summary>
public sealed class RouteSetup
{
    [Range(1, 1000, ErrorMessage = "Stops must be between 1 and 1000.")] public int StationCount { get; set; } = 24;
    [Range(1, 50, ErrorMessage = "Stops per row must be between 1 and 50.")] public int StopsPerRow { get; set; } = 8;
    [Range(5, 100, ErrorMessage = "Spacing must be between 5 and 100 cm.")] public int StationSpacingCm { get; set; } = 30;
    [RegularExpression("Left|Right|Both", ErrorMessage = "Choose left, right or both.")] public string ScanSides { get; set; } = "Both";
    [Range(1, 120, ErrorMessage = "Camera time must be between 1 and 120 seconds.")] public int ScanIntervalSeconds { get; set; } = 4;
    public bool ObstacleCheckEnabled { get; set; } = true;
    [Range(5, 200, ErrorMessage = "Stop distance must be between 5 and 200 cm.")] public int ObstacleStopCm { get; set; } = 25;
    [Range(1, 120, ErrorMessage = "Wait time must be between 1 and 120 seconds.")] public int ObstacleWaitSeconds { get; set; } = 10;

    public static RouteSetup From(AppSettings s) => new()
    {
        StationCount = s.StationCount, StopsPerRow = s.StopsPerRow, StationSpacingCm = s.StationSpacingCm, ScanSides = s.ScanSides,
        ScanIntervalSeconds = s.ScanIntervalSeconds, ObstacleCheckEnabled = s.ObstacleCheckEnabled, ObstacleStopCm = s.ObstacleStopCm, ObstacleWaitSeconds = s.ObstacleWaitSeconds
    };

    public void ApplyTo(AppSettings s)
    {
        s.StationCount = StationCount; s.StopsPerRow = StopsPerRow; s.StationSpacingCm = StationSpacingCm; s.ScanSides = ScanSides;
        s.ScanIntervalSeconds = ScanIntervalSeconds; s.ObstacleCheckEnabled = ObstacleCheckEnabled; s.ObstacleStopCm = ObstacleStopCm; s.ObstacleWaitSeconds = ObstacleWaitSeconds;
    }

    public int SideCount => ScanSides == "Both" ? 2 : 1;
}

/// <summary>
/// What the rover sends to <c>POST /api/rover/telemetry</c> about once a second. Every field is optional:
/// send what the hardware has. Field names are camelCase in JSON.
/// </summary>
public sealed record RoverTelemetryDto(
    double? BatteryPercent = null,
    double? Latitude = null, double? Longitude = null, bool? GpsFix = null,
    double? SpeedMps = null, double? HeadingDeg = null,
    string? Status = null,              // "idle", "moving" or "scanning"
    bool? EmergencyStop = null, bool? ManualMode = null,
    int? MissionId = null,
    string? MissionState = null,        // "running", "paused", "blocked", "completed" or "stopped"
    int? StopsCompleted = null, int? StopsTotal = null, string? CurrentStop = null,
    string? Phase = null, int? PhaseSecondsLeft = null,
    double? ObstacleCm = null, bool? ObstacleDetected = null, int? BlockedSecondsLeft = null,
    int? LineSensors = null,            // 5-bit mask, leftmost sensor = bit 4
    long? LastCommandId = null,         // id of the last command the rover carried out
    RoverEventDto[]? Events = null,
    string? Link = null,                // how this report reached the dashboard: "wifi" or "cellular" (mobile data)
    int? SignalPercent = null,          // signal strength of that link, 0-100
    int? Backlog = null);               // readings saved on the rover while it had no signal, still waiting to upload

/// <summary>What the rover recorded while it had no Wi-Fi and no mobile data. It uploads this once it is back online, oldest first.</summary>
public sealed record RoverBacklogDto(RoverBacklogPoint[]? Gps = null, RoverBacklogEvent[]? Events = null);
public sealed record RoverBacklogPoint(double Latitude, double Longitude, DateTime At);
public sealed record RoverBacklogEvent(string Title, DateTime At, string? Message = null, string? Severity = null);

public sealed record RoverEventDto(string Title, string? Message = null, string? Severity = null);

/// <summary>A command waiting for the rover. The rover receives it in the telemetry reply or from <c>GET /api/rover/commands</c>.</summary>
public sealed record RoverCommand(long Id, string Type, DateTime CreatedAt, DateTime? ExpiresAt, object? Data);

public sealed record GeoPoint(double Lat, double Lng);

/// <summary>A lettuce stop the owner pinned on the rover's loop. <c>Side</c> is Left, Right or Both (relative to the direction of travel).</summary>
public sealed record PlanStop(int N, double Lat, double Lng, string Side, double AlongM);

/// <summary>Place names for a point, from the map's address lookup. Any part can be empty.</summary>
public sealed record PlaceAddress(string? Country, string? Region, string? Province, string? City, string? Barangay, string? Display);

/// <summary>Whether a farm pin is on a real place. Status: ok, warn (exists but nothing mapped nearby), bad (water or no place), unknown (could not check).</summary>
public record PlaceCheck(string Status, string Reason, PlaceAddress? Address, int Nearby);
public sealed record PlaceResult(string Name, double Lat, double Lng, PlaceAddress? Address);

/// <summary>
/// The farm map: the pinned place's address, the rover's loop (up to <see cref="MaxLoopPoints"/> points, driven in order)
/// and the lettuce stops on that loop. Kept in its own table so saving other settings never overwrites it.
/// </summary>
public sealed class FarmMap
{
    public const int MaxLoopPoints = 5;
    public const int MaxStops = 1000;
    private static readonly System.Text.Json.JsonSerializerOptions Json = new(System.Text.Json.JsonSerializerDefaults.Web);

    public int Id { get; set; } = 1;
    public string Country { get; set; } = "";
    public string Region { get; set; } = "";
    public string Province { get; set; } = "";
    public string City { get; set; } = "";
    public string Barangay { get; set; } = "";
    public string LoopJson { get; set; } = "[]";
    public string StopsJson { get; set; } = "[]";
    /// <summary>True once the owner pressed "Done": the stops are final and are sent to the rover.</summary>
    public bool PlanDone { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;

    public List<GeoPoint> GetLoop() => Read<GeoPoint>(LoopJson);
    public List<PlanStop> GetStops() => Read<PlanStop>(StopsJson);
    public void SetLoop(IEnumerable<GeoPoint> points) => LoopJson = System.Text.Json.JsonSerializer.Serialize(points.Take(MaxLoopPoints).ToList(), Json);
    public void SetStops(IEnumerable<PlanStop> stops) => StopsJson = System.Text.Json.JsonSerializer.Serialize(
        stops.Take(MaxStops).Select((x, i) => x with { N = i + 1, Side = x.Side is "Left" or "Right" ? x.Side : "Both" }).ToList(), Json);

    /// <summary>Short place name for cards: "Barangay, City".</summary>
    public string Place => string.Join(", ", new[] { Barangay, City }.Where(x => !string.IsNullOrWhiteSpace(x)));

    public void SetAddress(PlaceAddress? a)
    {
        Country = Clip(a?.Country); Region = Clip(a?.Region); Province = Clip(a?.Province); City = Clip(a?.City); Barangay = Clip(a?.Barangay);
    }

    private static string Clip(string? v) => (v ?? "").Trim() is var t && t.Length > 120 ? t[..120] : (v ?? "").Trim();

    private static List<T> Read<T>(string json)
    {
        try { return System.Text.Json.JsonSerializer.Deserialize<List<T>>(string.IsNullOrWhiteSpace(json) ? "[]" : json, Json) ?? []; }
        catch (System.Text.Json.JsonException) { return []; }
    }
}
