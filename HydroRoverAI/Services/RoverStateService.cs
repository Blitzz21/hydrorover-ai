using HydroRoverAI.Models;

namespace HydroRoverAI.Services;

/// <summary>Singleton hub that lets every open browser tab react to live changes.</summary>
public sealed class RoverStateService
{
    public RoverState State { get; private set; } = new();

    /// <summary>Raised whenever rover telemetry changes (about once a second).</summary>
    public event Action? OnChange;

    /// <summary>Raised when stored data changes: new detections, alerts, missions or settings.</summary>
    public event Action? DataChanged;

    public void Update(RoverState state)
    {
        State = state;
        OnChange?.Invoke();
    }

    public void NotifyData() => DataChanged?.Invoke();
}
