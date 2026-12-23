using Microsoft.AspNetCore.StaticFiles;

namespace HydroRoverAI.Services;

/// <summary>One image in the datasets folder. <see cref="Path"/> is relative to the datasets root and uses forward slashes.</summary>
public sealed record DatasetImage(string Path, string Name, string Folder, string? Disease, long Bytes, DateTime ModifiedUtc);

public sealed record DatasetSummary(string RootPath, int Raw, int Healthy, int Defective, long TotalBytes)
{
    public int Total => Raw + Healthy + Defective;
}

/// <summary>
/// Lettuce image datasets stored as plain files, so they can be committed to the repository
/// or copied in by hand. The folder an image sits in is its label:
/// <c>raw/</c> (not sorted yet), <c>healthy/</c>, <c>defective/</c> (optionally <c>defective/&lt;disease&gt;/</c>).
/// </summary>
public interface IDatasetService
{
    string RootPath { get; }
    DatasetSummary Summary();
    IReadOnlyList<DatasetImage> List(string? folder = null);
    Task<DatasetImage> SaveAsync(string folder, string? disease, string fileName, Stream content, CancellationToken ct = default);
    DatasetImage Move(string relativePath, string folder, string? disease);
    void Delete(string relativePath);
    /// <summary>Full path of an existing dataset image, or null if the path is outside the datasets folder or not an image.</summary>
    string? Resolve(string relativePath);
    string ContentType(string fullPath);
}

public sealed class DatasetService : IDatasetService
{
    public static readonly string[] Folders = ["raw", "healthy", "defective"];
    public static readonly string[] Diseases = ["tipburn", "downy-mildew", "bacterial-leaf-spot", "nutrient-deficiency", "other"];
    public static readonly string[] Extensions = [".jpg", ".jpeg", ".png", ".webp", ".bmp"];
    public const long MaxFileBytes = 25 * 1024 * 1024;

    private static readonly FileExtensionContentTypeProvider Types = new();
    private readonly object gate = new();

    public string RootPath { get; }

    public DatasetService(IConfiguration config, IWebHostEnvironment env)
    {
        var configured = config["Datasets:Path"];
        RootPath = Path.GetFullPath(string.IsNullOrWhiteSpace(configured) ? Path.Combine(env.ContentRootPath, "..", "datasets") : Path.Combine(env.ContentRootPath, configured));
        foreach (var f in Folders) Directory.CreateDirectory(Path.Combine(RootPath, f));
    }

    public DatasetSummary Summary()
    {
        var all = List();
        return new(RootPath, all.Count(i => i.Folder == "raw"), all.Count(i => i.Folder == "healthy"), all.Count(i => i.Folder == "defective"), all.Sum(i => i.Bytes));
    }

    public IReadOnlyList<DatasetImage> List(string? folder = null)
    {
        var folders = string.IsNullOrEmpty(folder) ? Folders : Folders.Where(f => f == folder).ToArray();
        var list = new List<DatasetImage>();
        foreach (var f in folders)
        {
            var dir = Path.Combine(RootPath, f);
            if (!Directory.Exists(dir)) continue;
            foreach (var file in Directory.EnumerateFiles(dir, "*", SearchOption.AllDirectories))
            {
                if (!IsImage(file)) continue;
                var info = new FileInfo(file);
                list.Add(ToImage(info));
            }
        }
        return list.OrderByDescending(i => i.ModifiedUtc).ThenBy(i => i.Path, StringComparer.OrdinalIgnoreCase).ToList();
    }

    public async Task<DatasetImage> SaveAsync(string folder, string? disease, string fileName, Stream content, CancellationToken ct = default)
    {
        var dir = TargetDir(folder, disease);
        var name = SafeName(fileName);
        if (!IsImage(name)) throw new InvalidOperationException($"\"{name}\" is not a supported image. Use {string.Join(", ", Extensions)}.");
        string path;
        FileStream stream;
        lock (gate)
        {
            path = Unique(dir, name);
            stream = new FileStream(path, FileMode.CreateNew, FileAccess.Write);
        }
        try
        {
            await using (stream)
            {
                var buffer = new byte[81920];
                long total = 0;
                int read;
                while ((read = await content.ReadAsync(buffer, ct)) > 0)
                {
                    total += read;
                    if (total > MaxFileBytes) throw new InvalidOperationException($"\"{name}\" is larger than {MaxFileBytes / 1024 / 1024} MB.");
                    await stream.WriteAsync(buffer.AsMemory(0, read), ct);
                }
            }
        }
        catch
        {
            TryDelete(path);
            throw;
        }
        return ToImage(new FileInfo(path));
    }

    public DatasetImage Move(string relativePath, string folder, string? disease)
    {
        var from = Resolve(relativePath) ?? throw new FileNotFoundException("Image not found.", relativePath);
        var dir = TargetDir(folder, disease);
        if (string.Equals(Path.GetDirectoryName(from), dir, StringComparison.OrdinalIgnoreCase)) return ToImage(new FileInfo(from));
        string to;
        lock (gate)
        {
            to = Unique(dir, Path.GetFileName(from));
            File.Move(from, to);
        }
        return ToImage(new FileInfo(to));
    }

    public void Delete(string relativePath)
    {
        var full = Resolve(relativePath) ?? throw new FileNotFoundException("Image not found.", relativePath);
        File.Delete(full);
    }

    public string? Resolve(string relativePath)
    {
        if (string.IsNullOrWhiteSpace(relativePath)) return null;
        var full = Path.GetFullPath(Path.Combine(RootPath, relativePath.Replace('/', Path.DirectorySeparatorChar)));
        var root = RootPath.EndsWith(Path.DirectorySeparatorChar) ? RootPath : RootPath + Path.DirectorySeparatorChar;
        if (!full.StartsWith(root, StringComparison.OrdinalIgnoreCase)) return null; // blocks ../ escapes
        return IsImage(full) && File.Exists(full) ? full : null;
    }

    public string ContentType(string fullPath) => Types.TryGetContentType(fullPath, out var t) ? t : "application/octet-stream";

    // ───────── helpers ─────────

    private string TargetDir(string folder, string? disease)
    {
        folder = (folder ?? "").Trim().ToLowerInvariant();
        if (!Folders.Contains(folder)) throw new ArgumentException($"Folder must be one of: {string.Join(", ", Folders)}.", nameof(folder));
        var dir = Path.Combine(RootPath, folder);
        if (folder == "defective" && !string.IsNullOrWhiteSpace(disease))
        {
            disease = disease.Trim().ToLowerInvariant();
            if (!Diseases.Contains(disease)) throw new ArgumentException($"Disease must be one of: {string.Join(", ", Diseases)}.", nameof(disease));
            dir = Path.Combine(dir, disease);
        }
        Directory.CreateDirectory(dir);
        return dir;
    }

    private DatasetImage ToImage(FileInfo f)
    {
        var rel = Path.GetRelativePath(RootPath, f.FullName).Replace('\\', '/');
        var parts = rel.Split('/');
        var folder = parts[0].ToLowerInvariant();
        var disease = folder == "defective" && parts.Length > 2 ? parts[1] : null;
        return new(rel, f.Name, folder, disease, f.Length, f.LastWriteTimeUtc);
    }

    private static bool IsImage(string path) => Extensions.Contains(Path.GetExtension(path).ToLowerInvariant());

    private static string SafeName(string fileName)
    {
        var name = Path.GetFileName(fileName ?? "");
        foreach (var c in Path.GetInvalidFileNameChars()) name = name.Replace(c, '_');
        name = name.Trim().TrimStart('.');
        return string.IsNullOrWhiteSpace(Path.GetFileNameWithoutExtension(name)) ? $"image-{DateTime.UtcNow:yyyyMMdd-HHmmss}{Path.GetExtension(name)}" : name;
    }

    private static string Unique(string dir, string name)
    {
        var path = Path.Combine(dir, name);
        var stem = Path.GetFileNameWithoutExtension(name);
        var ext = Path.GetExtension(name);
        for (var i = 2; File.Exists(path); i++) path = Path.Combine(dir, $"{stem}-{i}{ext}");
        return path;
    }

    private static void TryDelete(string path)
    {
        try { File.Delete(path); } catch (IOException) { } catch (UnauthorizedAccessException) { }
    }
}
