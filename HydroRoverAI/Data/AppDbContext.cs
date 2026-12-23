using HydroRoverAI.Models; using Microsoft.EntityFrameworkCore;
namespace HydroRoverAI.Data;
public sealed class AppDbContext(DbContextOptions<AppDbContext> options):DbContext(options) { public DbSet<Plant> Plants=>Set<Plant>(); public DbSet<Mission> Missions=>Set<Mission>(); public DbSet<Detection> Detections=>Set<Detection>(); public DbSet<Alert> Alerts=>Set<Alert>(); public DbSet<GpsReading> GpsReadings=>Set<GpsReading>(); public DbSet<AppSettings> Settings=>Set<AppSettings>(); public DbSet<AppUser> Users=>Set<AppUser>(); public DbSet<FarmMap> FarmMaps=>Set<FarmMap>(); protected override void OnModelCreating(ModelBuilder b){ b.Entity<AppSettings>().HasKey(x=>x.Id); b.Entity<FarmMap>().HasKey(x=>x.Id); b.Entity<FarmMap>().Property(x=>x.Id).ValueGeneratedNever(); b.Entity<Plant>().HasIndex(x=>x.PlantId).IsUnique(); b.Entity<Detection>().HasIndex(x=>x.CapturedAt); b.Entity<Mission>().HasIndex(x=>x.StartedAt); b.Entity<AppUser>().HasIndex(x=>x.Email).IsUnique(); } }
/// <summary>Starts with an empty database: only the default settings row is created.
/// Plants, missions, detections and alerts come from real use and from datasets posted to /api/detections.</summary>
public static class DbSeeder
{
    public static async Task SeedAsync(AppDbContext db)
    {
        if (!await db.Settings.AnyAsync()) db.Settings.Add(new AppSettings());
        await db.SaveChangesAsync();
    }
}
