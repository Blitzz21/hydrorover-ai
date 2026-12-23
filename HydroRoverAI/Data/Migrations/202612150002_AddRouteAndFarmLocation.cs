using HydroRoverAI.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace HydroRoverAI.Data.Migrations;

/// <summary>Farm location pin and the route options (sides to check, blocker check, stops per row).</summary>
[DbContext(typeof(AppDbContext))]
[Migration("202612150002_AddRouteAndFarmLocation")]
public sealed class AddRouteAndFarmLocation : Migration
{
    protected override void Up(MigrationBuilder m)
    {
        m.AddColumn<double>("FarmLatitude", "Settings", nullable: true);
        m.AddColumn<double>("FarmLongitude", "Settings", nullable: true);
        m.AddColumn<string>("FarmName", "Settings", nullable: false, defaultValue: "");
        m.AddColumn<string>("ScanSides", "Settings", nullable: false, defaultValue: "Both");
        m.AddColumn<bool>("ObstacleCheckEnabled", "Settings", nullable: false, defaultValue: true);
        m.AddColumn<int>("ObstacleWaitSeconds", "Settings", nullable: false, defaultValue: 10);
        m.AddColumn<int>("StopsPerRow", "Settings", nullable: false, defaultValue: 8);
    }

    protected override void Down(MigrationBuilder m)
    {
        foreach (var c in new[] { "FarmLatitude", "FarmLongitude", "FarmName", "ScanSides", "ObstacleCheckEnabled", "ObstacleWaitSeconds", "StopsPerRow" })
            m.DropColumn(c, "Settings");
    }
}
