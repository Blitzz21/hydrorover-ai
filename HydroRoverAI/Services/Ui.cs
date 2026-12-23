using HydroRoverAI.Models;

namespace HydroRoverAI.Services;

/// <summary>Display helpers shared by the Razor components.</summary>
public static class Ui
{
    public static string Disease(DiseaseCategory d) => d switch
    {
        DiseaseCategory.None => "No visible symptoms",
        DiseaseCategory.Tipburn => "Tipburn",
        DiseaseCategory.DownyMildew => "Downy mildew",
        DiseaseCategory.BacterialLeafSpot => "Bacterial leaf spot",
        DiseaseCategory.NutrientDeficiency => "Nutrient deficiency",
        _ => "Unknown"
    };

    /// <summary>What to show for a detection: the AI model's condition name when it sent one, otherwise the old category.</summary>
    public static string Condition(Detection d) => !string.IsNullOrWhiteSpace(d.ConditionName) ? d.ConditionName : Disease(d.Disease);

    /// <summary>Closest dashboard category for an AI model class (used for the charts).</summary>
    public static DiseaseCategory DiseaseFor(string condition) => condition switch
    {
        "" => DiseaseCategory.Unknown,
        "healthy" => DiseaseCategory.None,
        "tipburn" => DiseaseCategory.Tipburn,
        "downy_mildew" => DiseaseCategory.DownyMildew,
        "bacterial_leaf_spot" => DiseaseCategory.BacterialLeafSpot,
        _ when condition.EndsWith("_deficiency") || condition == "nutrient_deficiency_unspecified" => DiseaseCategory.NutrientDeficiency,
        _ => DiseaseCategory.Unknown
    };

    public static string Result(DetectionResult r) => r == DetectionResult.Healthy ? "Healthy" : "Symptoms";

    public static DateTime Local(DateTime utc) => DateTime.SpecifyKind(utc, DateTimeKind.Utc).ToLocalTime();

    public static string Ago(DateTime utc)
    {
        var span = DateTime.UtcNow - DateTime.SpecifyKind(utc, DateTimeKind.Utc);
        if (span.TotalSeconds < 45) return "just now";
        if (span.TotalMinutes < 60) return $"{(int)span.TotalMinutes} min ago";
        if (span.TotalHours < 24) return $"{(int)span.TotalHours} h ago";
        if (span.TotalDays < 7) return $"{(int)span.TotalDays} d ago";
        return Local(utc).ToString("MMM d");
    }

    public static string StatusText(RoverState s) =>
        !s.Connected ? (s.EmergencyStopActive ? "Offline · E-stop sent" : "Offline") :
        s.EmergencyStopActive ? "E-stop" :
        s.MissionPaused && s.Status == RoverStatus.Idle ? "Paused" :
        s.Status.ToString();

    /// <summary>How the rover is reaching the dashboard, for the status chip.</summary>
    public static string LinkText(RoverState s) =>
        !s.Connected ? "No signal · rover works offline" :
        (s.Link switch { "wifi" => "Wi-Fi", "cellular" => "Mobile data", _ => "Connected" })
        + (s.SignalPercent is int p ? $" · {p}% signal" : "")
        + (s.Backlog > 0 ? $" · uploading {s.Backlog} offline readings" : "");

    public static string LinkIcon(RoverState s) => !s.Connected ? "wifi-off" : s.Link == "cellular" ? "signal" : "wifi";

    public static string StatusCss(RoverState s) =>
        !s.Connected ? "offline" :
        s.EmergencyStopActive ? "estop" :
        s.MissionPaused && s.Status == RoverStatus.Idle ? "paused" :
        s.Status.ToString().ToLowerInvariant();

    /// <summary>Battery as text, or a dash when the rover hasn't reported it.</summary>
    public static string Battery(RoverState s) => s.Connected && s.HasBattery ? $"{s.BatteryPercent:0}%" : "—";

    public static string Speed(RoverState s) => s.Connected ? $"{s.SpeedMps:0.00} m/s" : "—";

    public static string Heading(RoverState s) => s.Connected ? $"{s.HeadingDeg:0}°" : "—";

    public static string StopName(RoverState s) => string.IsNullOrEmpty(s.CurrentStation) ? "—" : s.CurrentStation;

    public static string Obstacle(RoverState s) => s.Connected && s.HasObstacleReading ? $"{s.ObstacleDistanceCm:0} cm" : "—";

    public static string LastSeen(RoverState s) => s.LastSeenUtc is DateTime t ? $"last report {Ago(t)}" : "never connected";

    /// <summary>Line-follower offset from -2 (far left) to 2 (far right); 0 is centred.</summary>
    public static double LineOffset(int mask)
    {
        double sum = 0; int on = 0;
        for (var i = 0; i < 5; i++)
            if ((mask & (1 << (4 - i))) != 0) { sum += i - 2; on++; }
        return on == 0 ? 0 : sum / on;
    }

    public static string LineLabel(int mask)
    {
        if (mask == 0) return "Line lost";
        var o = LineOffset(mask);
        return Math.Abs(o) < .5 ? "Centred on line" : o < 0 ? "Drifting left · correcting" : "Drifting right · correcting";
    }

    public static int LineConfidence(int mask) => mask == 0 ? 0 : (int)Math.Round(100 - Math.Abs(LineOffset(mask)) * 22);
}
