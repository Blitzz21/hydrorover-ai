using HydroRoverAI.Components;
using HydroRoverAI.Data;
using HydroRoverAI.Hubs;
using HydroRoverAI.Models;
using HydroRoverAI.Services;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);
// Load framework files (blazor.web.js) from build output even when not running as Development.
builder.WebHost.UseStaticWebAssets();
builder.Services.AddRazorComponents().AddInteractiveServerComponents();
builder.Services.AddSignalR();
builder.Services.AddDbContextFactory<AppDbContext>(o => o.UseSqlite(builder.Configuration.GetConnectionString("Default") ?? "Data Source=hydrorover.db"));
builder.Services.AddSingleton<RoverStateService>();
builder.Services.AddSingleton<IRoverService, RoverLinkService>();
builder.Services.AddHostedService(sp => (RoverLinkService)sp.GetRequiredService<IRoverService>());
builder.Services.AddScoped<IMissionService, MissionService>();
builder.Services.AddScoped<IDetectionService, DetectionService>();
builder.Services.AddScoped<IAlertService, AlertService>();
builder.Services.AddScoped<IReportService, ReportService>();
builder.Services.AddScoped<ISettingsService, SettingsService>();
builder.Services.AddScoped<IFarmMapService, FarmMapService>();
builder.Services.AddScoped<ITelemetryService, TelemetryService>();
builder.Services.AddScoped<IAuthService, AuthService>();
builder.Services.AddSingleton<IDatasetService, DatasetService>();
builder.Services.AddSingleton<ApiKeyFilter>();
builder.Services.AddHttpContextAccessor();
builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
    .AddCookie(o =>
    {
        o.LoginPath = "/welcome"; // logged-out visitors see the welcome page first, then "Next" goes to log in
        o.LogoutPath = "/account/logout";
        o.AccessDeniedPath = "/login";
        o.Cookie.Name = "HydroRover.Auth";
        o.Cookie.HttpOnly = true;
        o.Cookie.SameSite = SameSiteMode.Lax;
        o.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest;
        o.ExpireTimeSpan = TimeSpan.FromDays(7);
        o.SlidingExpiration = true;
    });
builder.Services.AddAuthorization();
builder.Services.AddCascadingAuthenticationState();
var app = builder.Build();
using (var scope = app.Services.CreateScope()) { var factory=scope.ServiceProvider.GetRequiredService<IDbContextFactory<AppDbContext>>(); await using var db=await factory.CreateDbContextAsync(); await db.Database.MigrateAsync(); await DbSeeder.SeedAsync(db); }
if (!app.Environment.IsDevelopment()) { app.UseExceptionHandler("/Error"); app.UseHsts(); }
app.UseHttpsRedirection(); app.UseStaticFiles();
app.UseAuthentication(); app.UseAuthorization();
app.UseAntiforgery();
app.MapHub<RoverHub>("/hubs/rover").RequireAuthorization();
app.MapPost("/account/logout", async (HttpContext ctx, IAntiforgery antiforgery) =>
{
    await antiforgery.ValidateRequestAsync(ctx);
    await ctx.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
    return Results.LocalRedirect("/login?loggedOut=1");
});
app.MapPost("/api/detections", async (DetectionIngestDto dto, IDetectionService detections, IRoverService rover) =>
{
    var problems = new Dictionary<string, string[]>();
    if (string.IsNullOrWhiteSpace(dto.PlantId)) problems["plantId"] = ["plantId is required, e.g. \"L-A01-03\"."];
    if (string.IsNullOrWhiteSpace(dto.Station)) problems["station"] = ["station is required, e.g. \"A-01\"."];
    if (string.IsNullOrWhiteSpace(dto.Result)) problems["result"] = ["result is required: \"Healthy\" or \"VisibleSymptoms\"."];
    if (problems.Count > 0) return Results.ValidationProblem(problems);
    var saved = await detections.IngestAsync(dto with { PlantId = dto.PlantId.Trim(), Station = dto.Station.Trim() });
    rover.RegisterDetection(saved);
    return Results.Ok(saved);
}).WithName("IngestDetection").AllowAnonymous().DisableAntiforgery().AddEndpointFilter<ApiKeyFilter>();

// The rover sends the photo and the AI result together. The photo is kept in datasets/raw/ so the team can
// sort it into healthy/defective later: every rover photo becomes possible training data.
app.MapPost("/api/detections/upload", async (HttpRequest request, IDetectionService detections, IDatasetService ds, IRoverService rover, CancellationToken ct) =>
{
    if (!request.HasFormContentType) return Results.BadRequest(new { error = "Send multipart/form-data with an \"image\" file and a \"data\" field holding the detection JSON." });
    var form = await request.ReadFormAsync(ct);
    var image = form.Files.GetFile("image");
    if (image == null || image.Length == 0) return Results.BadRequest(new { error = "Attach the photo as the \"image\" field." });
    DetectionIngestDto? dto;
    try { dto = System.Text.Json.JsonSerializer.Deserialize<DetectionIngestDto>(form["data"].ToString(), new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web)); }
    catch (System.Text.Json.JsonException ex) { return Results.BadRequest(new { error = "The \"data\" field is not valid JSON: " + ex.Message }); }
    if (dto == null || string.IsNullOrWhiteSpace(dto.PlantId) || string.IsNullOrWhiteSpace(dto.Station) || string.IsNullOrWhiteSpace(dto.Result))
        return Results.BadRequest(new { error = "data needs plantId, station and result." });
    var taken = dto.CapturedAt?.ToUniversalTime() ?? DateTime.UtcNow;
    var safePlant = new string(dto.PlantId.Trim().Select(c => char.IsLetterOrDigit(c) || c == '-' ? c : '_').ToArray());
    var ext = Path.GetExtension(image.FileName) is { Length: > 0 } e ? e : ".jpg";
    DatasetImage saved;
    try { await using var stream = image.OpenReadStream(); saved = await ds.SaveAsync("raw", null, $"rover_{taken:yyyyMMdd_HHmmss}_{safePlant}{ext}", stream, ct); }
    catch (Exception ex) when (ex is InvalidOperationException or ArgumentException) { return Results.BadRequest(new { error = ex.Message }); }
    var url = "/datasets/file/" + Uri.EscapeDataString(saved.Path).Replace("%2F", "/");
    var det = await detections.IngestAsync(dto with { PlantId = dto.PlantId.Trim(), Station = dto.Station.Trim(), ImageUrl = url });
    rover.RegisterDetection(det);
    return Results.Ok(det);
}).WithName("UploadDetection").AllowAnonymous().DisableAntiforgery().AddEndpointFilter<ApiKeyFilter>();

// ───────── Rover link: the rover posts telemetry and gets its pending commands back ─────────
var roverApi = app.MapGroup("/api/rover").AllowAnonymous().DisableAntiforgery().AddEndpointFilter<ApiKeyFilter>();
roverApi.MapPost("/telemetry", async (RoverTelemetryDto telemetry, IRoverService rover) =>
    Results.Ok(new { serverTime = DateTime.UtcNow, commands = await rover.ReceiveTelemetryAsync(telemetry) }))
    .WithName("RoverTelemetry");
roverApi.MapPost("/backlog", async (RoverBacklogDto backlog, IRoverService rover) =>
{
    var (gps, events) = await rover.ReceiveBacklogAsync(backlog);
    return Results.Ok(new { serverTime = DateTime.UtcNow, storedGps = gps, storedEvents = events });
}).WithName("RoverBacklog");
roverApi.MapGet("/commands", (long? after, IRoverService rover) =>
    Results.Ok(new { serverTime = DateTime.UtcNow, commands = rover.PendingCommands(after ?? 0) }))
    .WithName("RoverCommands");
roverApi.MapGet("/state", (IRoverService rover) => Results.Ok(rover.Current)).WithName("RoverState");

// ───────── Datasets: lettuce images stored as files in the repository's datasets/ folder ─────────
var datasets = app.MapGroup("/api/datasets").AllowAnonymous().DisableAntiforgery().AddEndpointFilter<ApiKeyFilter>();
datasets.MapGet("", (string? folder, IDatasetService ds) =>
{
    if (!string.IsNullOrEmpty(folder) && !DatasetService.Folders.Contains(folder)) return Results.BadRequest(new { error = $"folder must be one of: {string.Join(", ", DatasetService.Folders)}" });
    var s = ds.Summary();
    return Results.Ok(new { counts = new { s.Raw, s.Healthy, s.Defective, s.Total }, totalBytes = s.TotalBytes, images = ds.List(folder).Select(i => new { i.Path, i.Name, i.Folder, i.Disease, i.Bytes, modified = i.ModifiedUtc, url = "/datasets/file/" + Uri.EscapeDataString(i.Path).Replace("%2F", "/") }) });
}).WithName("ListDatasetImages");
datasets.MapPost("/{folder}", async (string folder, string? disease, HttpRequest request, IDatasetService ds, CancellationToken ct) =>
{
    if (!DatasetService.Folders.Contains(folder)) return Results.BadRequest(new { error = $"folder must be one of: {string.Join(", ", DatasetService.Folders)}" });
    if (!request.HasFormContentType) return Results.BadRequest(new { error = "Send the images as multipart/form-data (field name: files)." });
    var form = await request.ReadFormAsync(ct);
    if (form.Files.Count == 0) return Results.BadRequest(new { error = "No files were attached. Use the field name \"files\"." });
    var saved = new List<DatasetImage>();
    var errors = new List<string>();
    foreach (var file in form.Files)
    {
        try { await using var stream = file.OpenReadStream(); saved.Add(await ds.SaveAsync(folder, disease, file.FileName, stream, ct)); }
        catch (Exception ex) when (ex is InvalidOperationException or ArgumentException) { errors.Add(ex.Message); }
    }
    return saved.Count == 0 ? Results.BadRequest(new { errors }) : Results.Ok(new { saved = saved.Select(i => i.Path), errors });
}).WithName("UploadDatasetImages").WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(512L * 1024 * 1024));
app.MapGet("/datasets/file/{**path}", (string path, IDatasetService ds) =>
    ds.Resolve(path) is { } full ? Results.File(full, ds.ContentType(full), enableRangeProcessing: true) : Results.NotFound())
    .AllowAnonymous().AddEndpointFilter<ApiKeyFilter>();
app.MapGet("/api/reports/detections.csv", async (IReportService reports) => Results.File(await reports.ExportCsvAsync(), "text/csv", "hydrorover-detections.csv")).RequireAuthorization();
app.MapGet("/api/reports/missions.csv", async (IReportService reports) => Results.File(await reports.ExportMissionsCsvAsync(), "text/csv", "hydrorover-missions.csv")).RequireAuthorization();
app.MapGet("/api/reports/summary.pdf", async (IReportService reports) => Results.File(await reports.ExportPdfAsync(), "application/pdf", "hydrorover-report.pdf")).RequireAuthorization();
app.MapStaticAssets(); // serves _framework/blazor.web.js in every environment
app.MapRazorComponents<App>().AddInteractiveServerRenderMode();
app.Run();

/// <summary>
/// Protects the machine-facing endpoints. If "Api:Key" is empty (the default for local testing) they are open;
/// once a key is set, callers must send it in the X-Api-Key header. Logged-in dashboard users always pass.
/// </summary>
sealed class ApiKeyFilter(IConfiguration config) : IEndpointFilter
{
    public ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var key = config["Api:Key"];
        var http = context.HttpContext;
        if (string.IsNullOrEmpty(key) || http.User.Identity?.IsAuthenticated == true) return next(context);
        var sent = http.Request.Headers["X-Api-Key"].ToString();
        var ok = System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(
            System.Text.Encoding.UTF8.GetBytes(sent), System.Text.Encoding.UTF8.GetBytes(key));
        return ok ? next(context) : ValueTask.FromResult<object?>(Results.Unauthorized());
    }
}
