using HydroRoverAI.Models;

namespace HydroRoverAI.Services;

public interface IRoverService
{
    RoverState Current { get; }
    event Action<RoverState>? Updated;
    IReadOnlyList<NavEvent> RecentEvents(int count = 20);
    Task StartAsync();
    Task PauseAsync();
    Task ResumeAsync();
    Task StopAsync();
    Task EmergencyStopAsync();
    Task ResetEmergencyStopAsync();
    Task SetManualModeAsync(bool enabled);
    /// <summary>Forward, Backward, Left, Right or Stop.</summary>
    Task ManualMoveAsync(string direction);
    Task ApplySettingsAsync(AppSettings settings);
    /// <summary>Uses the saved farm map (and, if given, new settings) and sends the updated route to the rover once.</summary>
    Task ApplyFarmMapAsync(FarmMap map, AppSettings? settings = null);
    /// <summary>Counts a real detection (posted to /api/detections) toward the active mission.</summary>
    void RegisterDetection(Detection detection);
    Task<ConnectionTestResult> TestConnectionAsync(string host, int port);
    /// <summary>Takes a telemetry report from the real rover and returns the commands it has not carried out yet.</summary>
    Task<IReadOnlyList<RoverCommand>> ReceiveTelemetryAsync(RoverTelemetryDto telemetry);
    /// <summary>Stores what the rover recorded while it had no signal, with the times it was recorded.</summary>
    Task<(int Gps, int Events)> ReceiveBacklogAsync(RoverBacklogDto backlog);
    /// <summary>Commands newer than <paramref name="afterId"/> that have not expired.</summary>
    IReadOnlyList<RoverCommand> PendingCommands(long afterId);
}

public interface IMissionService
{
    Task<List<Mission>> GetRecentAsync(int count = 20);
    Task<List<Mission>> GetAllAsync();
    Task<Mission?> GetActiveAsync();
    Task<(List<Mission> Items, int Total)> SearchAsync(MissionStatus? status, int page, int pageSize);
}

public interface IDetectionService
{
    Task<List<Detection>> GetRecentAsync(int count = 8);
    Task<(List<Detection> Items, int Total)> SearchAsync(string? query, DetectionResult? result, double minConfidence, DateTime? from, DateTime? to, int page, int pageSize, bool? reviewed = null);
    Task<List<Detection>> GetBetweenAsync(DateTime fromUtc, DateTime toUtc, int max);
    Task<Detection?> GetAsync(int id);
    Task MarkReviewedAsync(int id, string? notes);
    Task SetReviewedAsync(int id, bool reviewed, string? notes);
    Task<Detection> IngestAsync(DetectionIngestDto dto);
    Task<DashboardStats> GetStatsAsync();
    Task<int> GetPendingReviewCountAsync();
}

public interface IAlertService
{
    Task<List<Alert>> GetRecentAsync(int count = 8);
    Task<List<Alert>> SearchAsync(AlertSeverity? severity, bool unreadOnly);
    Task<List<Alert>> GetNewerThanAsync(int id);
    Task<int> GetUnreadCountAsync();
    Task MarkReadAsync(int id);
    Task MarkAllReadAsync();
    Task DeleteAsync(int id);
    Task<int> ClearReadAsync();
    Task AddAsync(string title, string message, AlertSeverity severity);
}

public interface ITelemetryService
{
    Task<List<GpsReading>> GetTrailAsync(int count = 40);
}

public interface IReportService
{
    Task<byte[]> ExportCsvAsync();
    Task<byte[]> ExportMissionsCsvAsync();
    Task<byte[]> ExportPdfAsync();
}

/// <summary>The farm map: address of the pin, the rover's loop and the lettuce stops.</summary>
public interface IFarmMapService
{
    Task<FarmMap> GetAsync();
    Task SaveAsync(FarmMap map);
}

public interface ISettingsService
{
    Task<AppSettings> GetAsync();
    Task SaveAsync(AppSettings settings);
}
