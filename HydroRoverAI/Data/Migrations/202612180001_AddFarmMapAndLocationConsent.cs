using HydroRoverAI.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace HydroRoverAI.Data.Migrations;

/// <summary>The farm map (address, rover loop, lettuce stops) and each person's answer to the location-sharing agreement.</summary>
[DbContext(typeof(AppDbContext))]
[Migration("202612180001_AddFarmMapAndLocationConsent")]
public sealed class AddFarmMapAndLocationConsent : Migration
{
    protected override void Up(MigrationBuilder m)
    {
        m.CreateTable("FarmMaps", t => new
        {
            Id = t.Column<int>(nullable: false),
            Country = t.Column<string>(nullable: false, defaultValue: ""),
            Region = t.Column<string>(nullable: false, defaultValue: ""),
            Province = t.Column<string>(nullable: false, defaultValue: ""),
            City = t.Column<string>(nullable: false, defaultValue: ""),
            Barangay = t.Column<string>(nullable: false, defaultValue: ""),
            LoopJson = t.Column<string>(nullable: false, defaultValue: "[]"),
            StopsJson = t.Column<string>(nullable: false, defaultValue: "[]"),
            PlanDone = t.Column<bool>(nullable: false, defaultValue: false),
            UpdatedAt = t.Column<DateTime>(nullable: false)
        }, constraints: t => t.PrimaryKey("PK_FarmMaps", x => x.Id));
        m.AddColumn<string>("LocationConsent", "Users", nullable: false, defaultValue: "");
        m.AddColumn<DateTime>("LocationConsentAt", "Users", nullable: true);
    }

    protected override void Down(MigrationBuilder m)
    {
        m.DropTable("FarmMaps");
        m.DropColumn("LocationConsent", "Users");
        m.DropColumn("LocationConsentAt", "Users");
    }
}
