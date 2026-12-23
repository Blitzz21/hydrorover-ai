using HydroRoverAI.Data;
using HydroRoverAI.Models;
using Microsoft.EntityFrameworkCore;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;
using System.Text;

namespace HydroRoverAI.Services;

public sealed class MissionService(IDbContextFactory<AppDbContext> f) : IMissionService
{
    public async Task<List<Mission>> GetRecentAsync(int count = 20)
    {
        await using var d = await f.CreateDbContextAsync();
        return await d.Missions.AsNoTracking().OrderByDescending(x => x.StartedAt).Take(count).ToListAsync();
    }

    public async Task<List<Mission>> GetAllAsync()
    {
        await using var d = await f.CreateDbContextAsync();
        return await d.Missions.AsNoTracking().OrderByDescending(x => x.StartedAt).ToListAsync();
    }

    public async Task<Mission?> GetActiveAsync()
    {
        await using var d = await f.CreateDbContextAsync();
        return await d.Missions.AsNoTracking().OrderByDescending(x => x.StartedAt)
            .FirstOrDefaultAsync(x => x.Status == MissionStatus.Running || x.Status == MissionStatus.Paused);
    }

    public async Task<(List<Mission> Items, int Total)> SearchAsync(MissionStatus? status, int page, int pageSize)
    {
        await using var d = await f.CreateDbContextAsync();
        var q = d.Missions.AsNoTracking().AsQueryable();
        if (status.HasValue) q = q.Where(x => x.Status == status);
        var total = await q.CountAsync();
        var items = await q.OrderByDescending(x => x.StartedAt).Skip((page - 1) * pageSize).Take(pageSize).ToListAsync();
        return (items, total);
    }
}

public sealed class DetectionService(IDbContextFactory<AppDbContext> f, RoverStateService hub) : IDetectionService
{
    public async Task<List<Detection>> GetRecentAsync(int count = 8)
    {
        await using var d = await f.CreateDbContextAsync();
        return await d.Detections.AsNoTracking().OrderByDescending(x => x.CapturedAt).Take(count).ToListAsync();
    }

    public async Task<(List<Detection> Items, int Total)> SearchAsync(string? q, DetectionResult? r, double c, DateTime? from, DateTime? to, int page, int size, bool? reviewed = null)
    {
        await using var d = await f.CreateDbContextAsync();
        var x = d.Detections.AsNoTracking().AsQueryable();
        if (!string.IsNullOrWhiteSpace(q))
        {
            var term = q.Trim();
            x = x.Where(a => a.PlantId.Contains(term) || a.Station.Contains(term) || a.Notes.Contains(term));
        }
        if (r.HasValue) x = x.Where(a => a.Result == r);
        if (reviewed.HasValue) x = x.Where(a => a.Reviewed == reviewed.Value);
        if (c > 0) x = x.Where(a => a.Confidence >= c);
        // Date pickers are in local time; stored timestamps are UTC.
        if (from.HasValue) { var fu = from.Value.Date.ToUniversalTime(); x = x.Where(a => a.CapturedAt >= fu); }
        if (to.HasValue) { var tu = to.Value.Date.AddDays(1).ToUniversalTime(); x = x.Where(a => a.CapturedAt < tu); }
        var total = await x.CountAsync();
        var items = await x.OrderByDescending(a => a.CapturedAt).Skip((page - 1) * size).Take(size).ToListAsync();
        return (items, total);
    }

    public async Task<List<Detection>> GetBetweenAsync(DateTime fromUtc, DateTime toUtc, int max)
    {
        await using var d = await f.CreateDbContextAsync();
        return await d.Detections.AsNoTracking()
            .Where(a => a.CapturedAt >= fromUtc && a.CapturedAt <= toUtc)
            .OrderByDescending(a => a.CapturedAt).Take(max).ToListAsync();
    }

    public async Task<Detection?> GetAsync(int id)
    {
        await using var d = await f.CreateDbContextAsync();
        return await d.Detections.AsNoTracking().FirstOrDefaultAsync(a => a.Id == id);
    }

    public Task MarkReviewedAsync(int id, string? notes) => SetReviewedAsync(id, true, notes);

    public async Task SetReviewedAsync(int id, bool reviewed, string? notes)
    {
        await using var d = await f.CreateDbContextAsync();
        var x = await d.Detections.FindAsync(id);
        if (x == null) return;
        x.Reviewed = reviewed;
        if (notes != null) x.Notes = notes;
        await d.SaveChangesAsync();
        hub.NotifyData();
    }

    public async Task<Detection> IngestAsync(DetectionIngestDto dto)
    {
        await using var d = await f.CreateDbContextAsync();
        var result = Enum.TryParse<DetectionResult>(dto.Result, true, out var r) ? r : DetectionResult.VisibleSymptoms;
        var condition = (dto.Condition ?? "").Trim().ToLowerInvariant();
        if (condition == "healthy") result = DetectionResult.Healthy;
        var conf = Math.Clamp(dto.Confidence, 0, 1);
        var x = new Detection
        {
            PlantId = dto.PlantId,
            Station = dto.Station,
            Result = result,
            Disease = Enum.TryParse<DiseaseCategory>(dto.Disease, true, out var dis) ? dis : result == DetectionResult.Healthy ? DiseaseCategory.None : Ui.DiseaseFor(condition),
            Confidence = conf,
            HealthyConfidence = result == DetectionResult.Healthy ? conf : 1 - conf,
            SymptomConfidence = result == DetectionResult.Healthy ? 1 - conf : conf,
            ImageUrl = dto.ImageUrl?.Trim() ?? "",
            Notes = dto.Notes ?? "",
            Condition = condition.Length > 60 ? condition[..60] : condition,
            ConditionName = (dto.ConditionName ?? "").Trim() is { Length: > 0 } cn ? (cn.Length > 80 ? cn[..80] : cn) : "",
            ConditionGroup = (dto.ConditionGroup ?? "").Trim().ToLowerInvariant() is { Length: > 0 } cg ? (cg.Length > 40 ? cg[..40] : cg) : "",
            NeedsReview = dto.NeedsReview ?? false,
            ModelVersion = (dto.ModelVersion ?? "").Trim() is { Length: > 0 } mv ? (mv.Length > 60 ? mv[..60] : mv) : "",
            TopJson = dto.Top is { Length: > 0 } top ? System.Text.Json.JsonSerializer.Serialize(top.Take(5)) : "",
            // Detections made offline keep the time they were taken (never in the future, at most 30 days back).
            CapturedAt = dto.CapturedAt is DateTime at && at.ToUniversalTime() <= DateTime.UtcNow && at.ToUniversalTime() > DateTime.UtcNow.AddDays(-30) ? at.ToUniversalTime() : DateTime.UtcNow
        };
        d.Detections.Add(x);
        if (x.NeedsReview)
            d.Alerts.Add(new Alert { Title = "Uncertain result: please check", Message = $"{x.PlantId} at {x.Station}: the AI is not sure ({Ui.Condition(x)}, {conf:P0}). Look at the photo and mark it reviewed.", Severity = AlertSeverity.Warning });
        else if (result != DetectionResult.Healthy)
            d.Alerts.Add(new Alert { Title = "Detection requires review", Message = $"{x.PlantId} at {x.Station}: {Ui.Condition(x)} ({conf:P0}).", Severity = AlertSeverity.Warning });
        await d.SaveChangesAsync();
        hub.NotifyData();
        return x;
    }

    public async Task<DashboardStats> GetStatsAsync()
    {
        await using var d = await f.CreateDbContextAsync();
        var rows = await d.Detections.AsNoTracking()
            .Select(a => new { a.CapturedAt, a.Result, a.Reviewed, a.Disease }).ToListAsync();

        var s = new DashboardStats
        {
            Total = rows.Count,
            Healthy = rows.Count(a => a.Result == DetectionResult.Healthy),
        };
        s.Symptoms = s.Total - s.Healthy;
        s.PendingReview = rows.Count(a => a.Result == DetectionResult.VisibleSymptoms && !a.Reviewed);
        s.HealthPct = s.Total == 0 ? 0 : s.Healthy * 100d / s.Total;

        var now = DateTime.UtcNow;
        double Pct(IEnumerable<DetectionResult> set) { var l = set.ToList(); return l.Count == 0 ? 0 : l.Count(r => r == DetectionResult.Healthy) * 100d / l.Count; }
        var last = rows.Where(a => a.CapturedAt >= now.AddDays(-7)).Select(a => a.Result);
        var prev = rows.Where(a => a.CapturedAt < now.AddDays(-7) && a.CapturedAt >= now.AddDays(-14)).Select(a => a.Result);
        s.HealthDelta = Pct(last) - Pct(prev);

        var today = DateTime.Now.Date;
        for (var i = 6; i >= 0; i--)
        {
            var day = today.AddDays(-i);
            var dayRows = rows.Where(a => Ui.Local(a.CapturedAt).Date == day).ToList();
            s.Daily.Add(new DailyCount(day, dayRows.Count, dayRows.Count(a => a.Result != DetectionResult.Healthy)));
        }
        s.Diseases = rows.Where(a => a.Disease != DiseaseCategory.None)
            .GroupBy(a => a.Disease).ToDictionary(g => g.Key, g => g.Count());
        return s;
    }

    public async Task<int> GetPendingReviewCountAsync()
    {
        await using var d = await f.CreateDbContextAsync();
        return await d.Detections.CountAsync(a => a.Result == DetectionResult.VisibleSymptoms && !a.Reviewed);
    }
}

public sealed class AlertService(IDbContextFactory<AppDbContext> f, RoverStateService hub) : IAlertService
{
    public async Task<List<Alert>> GetRecentAsync(int count = 8)
    {
        await using var d = await f.CreateDbContextAsync();
        return await d.Alerts.AsNoTracking().OrderByDescending(x => x.CreatedAt).Take(count).ToListAsync();
    }

    public async Task<List<Alert>> SearchAsync(AlertSeverity? severity, bool unreadOnly)
    {
        await using var d = await f.CreateDbContextAsync();
        var q = d.Alerts.AsNoTracking().AsQueryable();
        if (severity.HasValue) q = q.Where(x => x.Severity == severity);
        if (unreadOnly) q = q.Where(x => !x.IsRead);
        return await q.OrderByDescending(x => x.CreatedAt).Take(500).ToListAsync();
    }

    public async Task<List<Alert>> GetNewerThanAsync(int id)
    {
        await using var d = await f.CreateDbContextAsync();
        return await d.Alerts.AsNoTracking().Where(x => x.Id > id).OrderBy(x => x.Id).ToListAsync();
    }

    public async Task<int> GetUnreadCountAsync()
    {
        await using var d = await f.CreateDbContextAsync();
        return await d.Alerts.CountAsync(x => !x.IsRead);
    }

    public async Task MarkReadAsync(int id)
    {
        await using var d = await f.CreateDbContextAsync();
        var a = await d.Alerts.FindAsync(id);
        if (a == null || a.IsRead) return;
        a.IsRead = true;
        await d.SaveChangesAsync();
        hub.NotifyData();
    }

    public async Task MarkAllReadAsync()
    {
        await using var d = await f.CreateDbContextAsync();
        await d.Alerts.Where(x => !x.IsRead).ExecuteUpdateAsync(s => s.SetProperty(x => x.IsRead, true));
        hub.NotifyData();
    }

    public async Task DeleteAsync(int id)
    {
        await using var d = await f.CreateDbContextAsync();
        await d.Alerts.Where(x => x.Id == id).ExecuteDeleteAsync();
        hub.NotifyData();
    }

    public async Task<int> ClearReadAsync()
    {
        await using var d = await f.CreateDbContextAsync();
        var n = await d.Alerts.Where(x => x.IsRead).ExecuteDeleteAsync();
        hub.NotifyData();
        return n;
    }

    public async Task AddAsync(string t, string m, AlertSeverity s)
    {
        await using var d = await f.CreateDbContextAsync();
        d.Alerts.Add(new Alert { Title = t, Message = m, Severity = s });
        await d.SaveChangesAsync();
        hub.NotifyData();
    }
}

public sealed class TelemetryService(IDbContextFactory<AppDbContext> f) : ITelemetryService
{
    public async Task<List<GpsReading>> GetTrailAsync(int count = 40)
    {
        await using var d = await f.CreateDbContextAsync();
        var rows = await d.GpsReadings.AsNoTracking().OrderByDescending(x => x.RecordedAt).Take(count).ToListAsync();
        rows.Reverse();
        return rows;
    }
}

public sealed class SettingsService(IDbContextFactory<AppDbContext> f, RoverStateService hub) : ISettingsService
{
    public async Task<AppSettings> GetAsync()
    {
        await using var d = await f.CreateDbContextAsync();
        return await d.Settings.AsNoTracking().FirstOrDefaultAsync() ?? new AppSettings();
    }

    public async Task SaveAsync(AppSettings s)
    {
        await using var d = await f.CreateDbContextAsync();
        s.Id = 1;
        var old = await d.Settings.FindAsync(1);
        if (old == null) d.Settings.Add(s);
        else d.Entry(old).CurrentValues.SetValues(s);
        await d.SaveChangesAsync();
        hub.NotifyData();
    }
}

public sealed class FarmMapService(IDbContextFactory<AppDbContext> f, RoverStateService hub) : IFarmMapService
{
    public async Task<FarmMap> GetAsync()
    {
        await using var d = await f.CreateDbContextAsync();
        return await d.FarmMaps.AsNoTracking().FirstOrDefaultAsync() ?? new FarmMap();
    }

    public async Task SaveAsync(FarmMap map)
    {
        await using var d = await f.CreateDbContextAsync();
        map.Id = 1;
        map.UpdatedAt = DateTime.UtcNow;
        var old = await d.FarmMaps.FindAsync(1);
        if (old == null) d.FarmMaps.Add(map);
        else d.Entry(old).CurrentValues.SetValues(map);
        await d.SaveChangesAsync();
        hub.NotifyData();
    }
}

public sealed class ReportService(IDbContextFactory<AppDbContext> f) : IReportService
{
    private static string Csv(string v) => v.Contains(',') || v.Contains('"') || v.Contains('\n') ? $"\"{v.Replace("\"", "\"\"")}\"" : v;

    public async Task<byte[]> ExportCsvAsync()
    {
        await using var d = await f.CreateDbContextAsync();
        var rows = await d.Detections.AsNoTracking().OrderByDescending(x => x.CapturedAt).ToListAsync();
        var b = new StringBuilder("Id,Plant,Station,Result,Disease,Confidence,CapturedAt,Reviewed,Notes\n");
        foreach (var x in rows)
            b.AppendLine($"{x.Id},{Csv(x.PlantId)},{Csv(x.Station)},{Ui.Result(x.Result)},{Csv(Ui.Disease(x.Disease))},{x.Confidence:P1},{Ui.Local(x.CapturedAt):yyyy-MM-dd HH:mm:ss},{(x.Reviewed ? "Yes" : "No")},{Csv(x.Notes)}");
        return Encoding.UTF8.GetPreamble().Concat(Encoding.UTF8.GetBytes(b.ToString())).ToArray();
    }

    public async Task<byte[]> ExportMissionsCsvAsync()
    {
        await using var d = await f.CreateDbContextAsync();
        var rows = await d.Missions.AsNoTracking().OrderByDescending(x => x.StartedAt).ToListAsync();
        var b = new StringBuilder("Id,Mission,Started,Completed,Status,PlantsScanned,Healthy,Symptoms,HealthPercent,Notes\n");
        foreach (var x in rows)
        {
            var pct = x.PlantsScanned == 0 ? 0 : x.HealthyCount * 100d / x.PlantsScanned;
            b.AppendLine($"{x.Id},{Csv(x.Name)},{Ui.Local(x.StartedAt):yyyy-MM-dd HH:mm},{(x.CompletedAt is DateTime c ? Ui.Local(c).ToString("yyyy-MM-dd HH:mm") : "")},{x.Status},{x.PlantsScanned},{x.HealthyCount},{x.DiseasedCount},{pct:0.0},{Csv(x.Notes)}");
        }
        return Encoding.UTF8.GetPreamble().Concat(Encoding.UTF8.GetBytes(b.ToString())).ToArray();
    }

    public async Task<byte[]> ExportPdfAsync()
    {
        await using var d = await f.CreateDbContextAsync();
        var rows = await d.Detections.AsNoTracking().OrderByDescending(x => x.CapturedAt).Take(60).ToListAsync();
        var total = await d.Detections.CountAsync();
        var healthy = await d.Detections.CountAsync(x => x.Result == DetectionResult.Healthy);
        var pending = await d.Detections.CountAsync(x => x.Result == DetectionResult.VisibleSymptoms && !x.Reviewed);
        var missions = await d.Missions.CountAsync();
        QuestPDF.Settings.License = LicenseType.Community;
        var green = "#16a34a";
        return Document.Create(c => c.Page(p =>
        {
            p.Margin(32);
            p.DefaultTextStyle(t => t.FontSize(9));
            p.Header().Column(col =>
            {
                col.Item().Text("HydroRover AI — Farm Health Report").FontSize(20).Bold().FontColor("#123d28");
                col.Item().Text($"Generated {DateTime.Now:dddd, MMMM d, yyyy h:mm tt}").FontColor(Colors.Grey.Darken1);
                col.Item().PaddingVertical(10).Row(r =>
                {
                    void Kpi(string label, string value) => r.RelativeItem().Border(1).BorderColor(Colors.Grey.Lighten2).Padding(8).Column(k =>
                    {
                        k.Item().Text(label).FontSize(7).FontColor(Colors.Grey.Darken1);
                        k.Item().Text(value).FontSize(14).Bold().FontColor(green);
                    });
                    Kpi("PLANTS SCANNED", total.ToString());
                    Kpi("HEALTHY", total == 0 ? "—" : $"{healthy * 100d / total:0.0}%");
                    Kpi("NEEDS REVIEW", pending.ToString());
                    Kpi("MISSIONS", missions.ToString());
                });
            });
            p.Content().Table(t =>
            {
                t.ColumnsDefinition(x => { x.RelativeColumn(); x.RelativeColumn(); x.RelativeColumn(); x.RelativeColumn(2); x.RelativeColumn(); x.RelativeColumn(2); });
                t.Header(h =>
                {
                    foreach (var title in new[] { "Plant", "Station", "Result", "Classification", "Confidence", "Captured" })
                        h.Cell().Background("#e9f8ed").Padding(5).Text(title).Bold().FontColor("#123d28");
                });
                foreach (var x in rows)
                {
                    t.Cell().BorderBottom(1).BorderColor(Colors.Grey.Lighten3).Padding(4).Text(x.PlantId);
                    t.Cell().BorderBottom(1).BorderColor(Colors.Grey.Lighten3).Padding(4).Text(x.Station);
                    t.Cell().BorderBottom(1).BorderColor(Colors.Grey.Lighten3).Padding(4).Text(Ui.Result(x.Result)).FontColor(x.Result == DetectionResult.Healthy ? green : "#b87b0d");
                    t.Cell().BorderBottom(1).BorderColor(Colors.Grey.Lighten3).Padding(4).Text(Ui.Disease(x.Disease));
                    t.Cell().BorderBottom(1).BorderColor(Colors.Grey.Lighten3).Padding(4).Text(x.Confidence.ToString("P0"));
                    t.Cell().BorderBottom(1).BorderColor(Colors.Grey.Lighten3).Padding(4).Text(Ui.Local(x.CapturedAt).ToString("MMM d, yyyy h:mm tt"));
                }
            });
            p.Footer().Row(r =>
            {
                r.RelativeItem().Text("Generated by HydroRover AI").FontColor(Colors.Grey.Darken1);
                r.RelativeItem().AlignRight().Text(x => { x.Span("Page "); x.CurrentPageNumber(); x.Span(" of "); x.TotalPages(); });
            });
        })).GeneratePdf();
    }
}
