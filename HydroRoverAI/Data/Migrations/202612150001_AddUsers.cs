using HydroRoverAI.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace HydroRoverAI.Data.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("202612150001_AddUsers")]
public sealed class AddUsers : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable("Users", table => new
        {
            Id = table.Column<int>(nullable: false).Annotation("Sqlite:Autoincrement", true),
            Email = table.Column<string>(nullable: false),
            DisplayName = table.Column<string>(nullable: false),
            PasswordHash = table.Column<string>(nullable: false),
            CreatedAt = table.Column<DateTime>(nullable: false),
            LastLoginAt = table.Column<DateTime>(nullable: true)
        }, constraints: table => table.PrimaryKey("PK_Users", x => x.Id));
        migrationBuilder.CreateIndex("IX_Users_Email", "Users", "Email", unique: true);
    }

    protected override void Down(MigrationBuilder migrationBuilder) => migrationBuilder.DropTable("Users");
}
