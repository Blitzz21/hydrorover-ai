using HydroRoverAI.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace HydroRoverAI.Data.Migrations;

/// <summary>The AI model's result on each detection: its class, display name and group, whether a person should review it,
/// the model version and its best guesses.</summary>
[DbContext(typeof(AppDbContext))]
[Migration("202612180002_AddDetectionCondition")]
public sealed class AddDetectionCondition : Migration
{
    protected override void Up(MigrationBuilder m)
    {
        m.AddColumn<string>("Condition", "Detections", nullable: false, defaultValue: "");
        m.AddColumn<string>("ConditionName", "Detections", nullable: false, defaultValue: "");
        m.AddColumn<string>("ConditionGroup", "Detections", nullable: false, defaultValue: "");
        m.AddColumn<bool>("NeedsReview", "Detections", nullable: false, defaultValue: false);
        m.AddColumn<string>("ModelVersion", "Detections", nullable: false, defaultValue: "");
        m.AddColumn<string>("TopJson", "Detections", nullable: false, defaultValue: "");
    }

    protected override void Down(MigrationBuilder m)
    {
        foreach (var c in new[] { "Condition", "ConditionName", "ConditionGroup", "NeedsReview", "ModelVersion", "TopJson" }) m.DropColumn(c, "Detections");
    }
}
