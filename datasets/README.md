# Datasets

Lettuce images for testing and training. The folder an image is in is its label:

```
datasets/
├── raw/          ← photos straight from the phone camera, not sorted yet
├── healthy/      ← healthy lettuce
└── defective/    ← lettuce with visible problems
    ├── tipburn/                 (optional subfolders, one per defect)
    ├── downy-mildew/
    ├── bacterial-leaf-spot/
    ├── nutrient-deficiency/
    └── other/
```

Supported files: `.jpg`, `.jpeg`, `.png`, `.webp`, `.bmp` (up to 25 MB each).

## Three ways to add images

1. **Copy files in.** Put them in the right folder, then press **Refresh** on the dashboard's *Datasets* page.
2. **Upload from the dashboard.** *Insights → Datasets*: choose a folder, then drop the photos.
3. **Upload over HTTP** (scripts, the phone, other services):

   ```bash
   curl -F "files=@leaf1.jpg" -F "files=@leaf2.jpg" http://localhost:5080/api/datasets/raw
   # defective with a defect type:
   curl -F "files=@leaf3.jpg" "http://localhost:5080/api/datasets/defective?disease=tipburn"
   # list everything (counts + URLs):
   curl http://localhost:5080/api/datasets
   ```

   If an API key is set (`Api:Key` in `appsettings.json`), add `-H "X-Api-Key: <key>"`.

On the dashboard, sorting **raw** images into **healthy** or **defective** moves the file on disk.

## Large datasets and Git

Image folders get big quickly. Before committing thousands of photos, consider [Git LFS](https://git-lfs.com):

```bash
git lfs install
git lfs track "datasets/**/*.jpg" "datasets/**/*.jpeg" "datasets/**/*.png" "datasets/**/*.webp"
git add .gitattributes
```

To keep images out of Git entirely, add `datasets/**/*.*` and `!datasets/**/.gitkeep` to `.gitignore`.

The folder location can be changed with `Datasets:Path` in `HydroRoverAI/appsettings.json`. The path is relative to the `HydroRoverAI` project folder.
