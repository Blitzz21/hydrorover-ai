using System.Security.Claims;
using HydroRoverAI.Data;
using HydroRoverAI.Models;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace HydroRoverAI.Services;

public interface IAuthService
{
    Task<(AppUser? User, string? Error)> RegisterAsync(string displayName, string email, string password);
    Task<AppUser?> ValidateAsync(string email, string password);
    ClaimsPrincipal CreatePrincipal(AppUser user);
    /// <summary>"" (not asked yet), "Accepted" or "Declined".</summary>
    Task<string> GetLocationConsentAsync(int userId);
    Task SetLocationConsentAsync(int userId, bool accepted);
}

public sealed class AuthService(IDbContextFactory<AppDbContext> f) : IAuthService
{
    private static readonly PasswordHasher<AppUser> Hasher = new();
    // Used to spend the same time verifying when the email is unknown, so response time does not reveal which emails exist.
    private static readonly string DummyHash = Hasher.HashPassword(new AppUser(), "not-a-real-password");

    private static string Normalize(string email) => email.Trim().ToLowerInvariant();

    public async Task<(AppUser? User, string? Error)> RegisterAsync(string displayName, string email, string password)
    {
        var normalized = Normalize(email);
        await using var db = await f.CreateDbContextAsync();
        if (await db.Users.AnyAsync(u => u.Email == normalized))
            return (null, "An account with this email already exists. Try logging in instead.");

        var user = new AppUser { Email = normalized, DisplayName = displayName.Trim() };
        user.PasswordHash = Hasher.HashPassword(user, password);
        db.Users.Add(user);
        try { await db.SaveChangesAsync(); }
        catch (DbUpdateException) { return (null, "An account with this email already exists. Try logging in instead."); }
        return (user, null);
    }

    public async Task<AppUser?> ValidateAsync(string email, string password)
    {
        var normalized = Normalize(email);
        await using var db = await f.CreateDbContextAsync();
        var user = await db.Users.FirstOrDefaultAsync(u => u.Email == normalized);
        if (user == null)
        {
            Hasher.VerifyHashedPassword(new AppUser(), DummyHash, password);
            return null;
        }
        var result = Hasher.VerifyHashedPassword(user, user.PasswordHash, password);
        if (result == PasswordVerificationResult.Failed) return null;
        if (result == PasswordVerificationResult.SuccessRehashNeeded) user.PasswordHash = Hasher.HashPassword(user, password);
        user.LastLoginAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return user;
    }

    public async Task<string> GetLocationConsentAsync(int userId)
    {
        await using var db = await f.CreateDbContextAsync();
        return await db.Users.Where(u => u.Id == userId).Select(u => u.LocationConsent).FirstOrDefaultAsync() ?? "";
    }

    public async Task SetLocationConsentAsync(int userId, bool accepted)
    {
        await using var db = await f.CreateDbContextAsync();
        await db.Users.Where(u => u.Id == userId).ExecuteUpdateAsync(u => u
            .SetProperty(x => x.LocationConsent, accepted ? "Accepted" : "Declined")
            .SetProperty(x => x.LocationConsentAt, DateTime.UtcNow));
    }

    public ClaimsPrincipal CreatePrincipal(AppUser user) => new(new ClaimsIdentity(
    [
        new Claim(ClaimTypes.NameIdentifier, user.Id.ToString()),
        new Claim(ClaimTypes.Name, user.DisplayName),
        new Claim(ClaimTypes.Email, user.Email),
    ], CookieAuthenticationDefaults.AuthenticationScheme));
}
