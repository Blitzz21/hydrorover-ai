using HydroRoverAI.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace HydroRoverAI.Data.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("202611140001_InitialCreate")]
public sealed class InitialCreate : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable("Plants", table => new
        {
            Id = table.Column<int>(nullable: false).Annotation("Sqlite:Autoincrement", true),
            PlantId = table.Column<string>(nullable: false), RowName = table.Column<string>(nullable: false),
            Position = table.Column<int>(nullable: false), Variety = table.Column<string>(nullable: false),
            PlantedAt = table.Column<DateTime>(nullable: false)
        }, constraints: table => table.PrimaryKey("PK_Plants", x => x.Id));
        migrationBuilder.CreateTable("Missions", table => new
        {
            Id = table.Column<int>(nullable: false).Annotation("Sqlite:Autoincrement", true),
            Name = table.Column<string>(nullable: false), StartedAt = table.Column<DateTime>(nullable: false),
            CompletedAt = table.Column<DateTime>(nullable: true), PlantsScanned = table.Column<int>(nullable: false),
            HealthyCount = table.Column<int>(nullable: false), DiseasedCount = table.Column<int>(nullable: false),
            Status = table.Column<int>(nullable: false), Notes = table.Column<string>(nullable: false)
        }, constraints: table => table.PrimaryKey("PK_Missions", x => x.Id));
        migrationBuilder.CreateTable("Detections", table => new
        {
            Id = table.Column<int>(nullable: false).Annotation("Sqlite:Autoincrement", true),
            PlantId = table.Column<string>(nullable: false), Station = table.Column<string>(nullable: false),
            Result = table.Column<int>(nullable: false), Disease = table.Column<int>(nullable: false),
            Confidence = table.Column<double>(nullable: false), CapturedAt = table.Column<DateTime>(nullable: false),
            ImageUrl = table.Column<string>(nullable: false), Notes = table.Column<string>(nullable: false),
            Reviewed = table.Column<bool>(nullable: false), HealthyConfidence = table.Column<double>(nullable: false),
            SymptomConfidence = table.Column<double>(nullable: false)
        }, constraints: table => table.PrimaryKey("PK_Detections", x => x.Id));
        migrationBuilder.CreateTable("Alerts", table => new
        {
            Id = table.Column<int>(nullable: false).Annotation("Sqlite:Autoincrement", true),
            Title = table.Column<string>(nullable: false), Message = table.Column<string>(nullable: false),
            Severity = table.Column<int>(nullable: false), CreatedAt = table.Column<DateTime>(nullable: false),
            IsRead = table.Column<bool>(nullable: false)
        }, constraints: table => table.PrimaryKey("PK_Alerts", x => x.Id));
        migrationBuilder.CreateTable("GpsReadings", table => new
        {
            Id = table.Column<int>(nullable: false).Annotation("Sqlite:Autoincrement", true),
            Latitude = table.Column<double>(nullable: false), Longitude = table.Column<double>(nullable: false),
            RecordedAt = table.Column<DateTime>(nullable: false)
        }, constraints: table => table.PrimaryKey("PK_GpsReadings", x => x.Id));
        migrationBuilder.CreateTable("Settings", table => new
        {
            Id = table.Column<int>(nullable: false), RoverHost = table.Column<string>(nullable: false),
            Port = table.Column<int>(nullable: false), Protocol = table.Column<string>(nullable: false),
            DefaultMode = table.Column<string>(nullable: false), MaxSpeed = table.Column<double>(nullable: false),
            ObstacleStopCm = table.Column<int>(nullable: false), ScanIntervalSeconds = table.Column<int>(nullable: false),
            StationCount = table.Column<int>(nullable: false), StationSpacingCm = table.Column<int>(nullable: false),
            CameraStreamUrl = table.Column<string>(nullable: false), OperatorName = table.Column<string>(nullable: false),
            Email = table.Column<string>(nullable: false), AlertNotifications = table.Column<bool>(nullable: false),
            CriticalOnly = table.Column<bool>(nullable: false)
        }, constraints: table => table.PrimaryKey("PK_Settings", x => x.Id));
        migrationBuilder.CreateIndex("IX_Detections_CapturedAt", "Detections", "CapturedAt");
        migrationBuilder.CreateIndex("IX_Missions_StartedAt", "Missions", "StartedAt");
        migrationBuilder.CreateIndex("IX_Plants_PlantId", "Plants", "PlantId", unique: true);
    }
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable("Alerts"); migrationBuilder.DropTable("Detections");
        migrationBuilder.DropTable("GpsReadings"); migrationBuilder.DropTable("Missions");
        migrationBuilder.DropTable("Plants"); migrationBuilder.DropTable("Settings");
    }
}
