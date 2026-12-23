"""Step 5 — train the lettuce condition classifier (transfer learning).

Model: EfficientNet-B0 pretrained on ImageNet (torchvision, BSD licence), new classifier head.
Why a classifier and not YOLO: at every stop the rover's camera is aimed at one lettuce, so the
question is "what condition does this plant show?", one label per photo. Most of the source data is
image-level labels too. A classifier is smaller and faster on the Raspberry Pi 5's CPU, needs no
bounding boxes, and avoids the AGPL licence of the Ultralytics YOLO package for a public release.

    python ml/scripts/train.py                      # defaults below
    python ml/scripts/train.py --arch mobilenet_v3_large --epochs 40

Writes HydroRover_AI_Dataset/training/: best.pt, labels.json, history.csv, run.json.
Training stops early when validation macro-F1 has not improved for --patience epochs.
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import sys
import time
from collections import Counter

import torch
import torch.nn as nn
import yaml
from sklearn.metrics import f1_score
from torch.utils.data import DataLoader
from torchvision import datasets, models, transforms

from common import DATASET_DIR, TRAINING_DIR, taxonomy

MEAN, STD = [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]
SIZE = 224


def build_model(arch: str, n: int) -> nn.Module:
    if arch == "efficientnet_b0":
        m = models.efficientnet_b0(weights=models.EfficientNet_B0_Weights.IMAGENET1K_V1)
        m.classifier[1] = nn.Linear(m.classifier[1].in_features, n)
    elif arch == "mobilenet_v3_large":
        m = models.mobilenet_v3_large(weights=models.MobileNet_V3_Large_Weights.IMAGENET1K_V2)
        m.classifier[3] = nn.Linear(m.classifier[3].in_features, n)
    else:
        raise SystemExit(f"Unknown --arch {arch}")
    return m


def head_params(m: nn.Module):
    return list(m.classifier.parameters())


def loaders(classes: list[str], batch: int, workers: int):
    train_tf = transforms.Compose([
        transforms.RandomResizedCrop(SIZE, scale=(0.55, 1.0)),
        transforms.RandomHorizontalFlip(), transforms.RandomVerticalFlip(),
        transforms.RandomRotation(20),
        transforms.ColorJitter(0.25, 0.25, 0.2, 0.03),   # greenhouse light varies
        transforms.ToTensor(), transforms.Normalize(MEAN, STD)])
    eval_tf = transforms.Compose([transforms.Resize(256), transforms.CenterCrop(SIZE), transforms.ToTensor(), transforms.Normalize(MEAN, STD)])
    ds = {}
    for split, tf in (("train", train_tf), ("val", eval_tf), ("test", eval_tf)):
        d = datasets.ImageFolder(DATASET_DIR / "images" / split, transform=tf,
                                 allow_empty=True) if (DATASET_DIR / "images" / split).exists() else None
        if d is None or not len(d):
            raise SystemExit(f"images/{split} is empty. Run build_dataset.py first.")
        # keep the class order of dataset.yaml even if a split lacks a class
        d.class_to_idx = {c: i for i, c in enumerate(classes)}
        d.samples = [(p, classes.index(d.classes[t])) for p, t in d.samples if d.classes[t] in classes]
        d.targets = [t for _, t in d.samples]
        ds[split] = d
    dl = {s: DataLoader(d, batch_size=batch, shuffle=(s == "train"), num_workers=workers, pin_memory=True,
                        persistent_workers=workers > 0) for s, d in ds.items()}
    return ds, dl


def run_epoch(model, dl, crit, opt, sched, scaler, device, train: bool):
    model.train(train)
    total, loss_sum, ys, ps = 0, 0.0, [], []
    for x, y in dl:
        x, y = x.to(device, non_blocking=True), y.to(device, non_blocking=True)
        with torch.set_grad_enabled(train), torch.autocast(device.type, enabled=device.type == "cuda"):
            out = model(x)
            loss = crit(out, y)
        if train:
            opt.zero_grad(set_to_none=True)
            scaler.scale(loss).backward()
            scaler.step(opt); scaler.update(); sched.step()
        loss_sum += loss.item() * len(y); total += len(y)
        ys += y.tolist(); ps += out.argmax(1).tolist()
    acc = sum(a == b for a, b in zip(ys, ps)) / max(1, total)
    return loss_sum / max(1, total), acc, f1_score(ys, ps, average="macro", zero_division=0)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--arch", default="efficientnet_b0", choices=["efficientnet_b0", "mobilenet_v3_large"])
    ap.add_argument("--epochs", type=int, default=30)
    ap.add_argument("--freeze-epochs", type=int, default=3, help="epochs training only the new head first")
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--lr", type=float, default=3e-4)
    ap.add_argument("--patience", type=int, default=6)
    ap.add_argument("--workers", type=int, default=2)
    ap.add_argument("--seed", type=int, default=42)
    args = ap.parse_args()

    cfg = yaml.safe_load((DATASET_DIR / "dataset.yaml").read_text(encoding="utf-8"))
    classes = [cfg["names"][i] for i in sorted(cfg["names"])] if cfg.get("names") else []
    if len(classes) < 2:
        raise SystemExit(f"dataset.yaml lists {len(classes)} trainable class(es); at least 2 are needed. See documentation/class_distribution.md.")

    torch.manual_seed(args.seed)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    ds, dl = loaders(classes, args.batch, args.workers)
    counts = Counter(ds["train"].targets)
    print(f"device {device} · classes {len(classes)} · train {len(ds['train'])} · val {len(ds['val'])} · test {len(ds['test'])}")

    model = build_model(args.arch, len(classes)).to(device)
    # rarer classes weigh more (inverse square root of frequency), so a big "healthy" class can't drown the rest
    w = torch.tensor([1 / math.sqrt(max(1, counts.get(i, 0))) for i in range(len(classes))], device=device)
    crit = nn.CrossEntropyLoss(weight=w / w.mean(), label_smoothing=0.1)
    scaler = torch.amp.GradScaler(enabled=device.type == "cuda")

    TRAINING_DIR.mkdir(parents=True, exist_ok=True)
    group_of, name_of = taxonomy()
    (TRAINING_DIR / "labels.json").write_text(json.dumps(
        [{"index": i, "class": c, "group": group_of.get(c, "unknown"), "name": name_of.get(c, c)} for i, c in enumerate(classes)], indent=2), encoding="utf-8")

    history, best, bad, t0 = [], -1.0, 0, time.time()
    for epoch in range(1, args.epochs + 1):
        frozen = epoch <= args.freeze_epochs
        if epoch == 1 or epoch == args.freeze_epochs + 1:
            for p in model.parameters(): p.requires_grad = not frozen
            for p in head_params(model): p.requires_grad = True
            params = [p for p in model.parameters() if p.requires_grad]
            opt = torch.optim.AdamW(params, lr=args.lr * (3 if frozen else 1), weight_decay=1e-4)
            remaining = (args.freeze_epochs if frozen else args.epochs - args.freeze_epochs) * len(dl["train"])
            sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=opt.param_groups[0]["lr"], total_steps=max(1, remaining))
        tl, ta, tf = run_epoch(model, dl["train"], crit, opt, sched, scaler, device, True)
        vl, va, vf = run_epoch(model, dl["val"], crit, None, None, scaler, device, False)
        history.append({"epoch": epoch, "frozen": frozen, "train_loss": round(tl, 4), "train_acc": round(ta, 4), "train_f1": round(tf, 4),
                        "val_loss": round(vl, 4), "val_acc": round(va, 4), "val_macro_f1": round(vf, 4)})
        print(f"epoch {epoch:2d}{' (head only)' if frozen else ''}  train loss {tl:.3f} acc {ta:.3f}  ·  val loss {vl:.3f} acc {va:.3f} macro-F1 {vf:.3f}")
        if vf > best:
            best, bad = vf, 0
            torch.save({"arch": args.arch, "classes": classes, "state_dict": model.state_dict(), "epoch": epoch, "val_macro_f1": vf,
                        "mean": MEAN, "std": STD, "size": SIZE}, TRAINING_DIR / "best.pt")
        elif not frozen:
            bad += 1
            if bad >= args.patience:
                print(f"No improvement for {args.patience} epochs: stopping."); break

    with open(TRAINING_DIR / "history.csv", "w", newline="", encoding="utf-8") as f:
        wr = csv.DictWriter(f, fieldnames=list(history[0])); wr.writeheader(); wr.writerows(history)
    (TRAINING_DIR / "run.json").write_text(json.dumps({**vars(args), "device": str(device), "classes": classes,
        "train_counts": {classes[i]: n for i, n in sorted(counts.items())}, "best_val_macro_f1": round(best, 4),
        "minutes": round((time.time() - t0) / 60, 1)}, indent=2), encoding="utf-8")
    print(f"Best validation macro-F1 {best:.3f}. Model: {TRAINING_DIR / 'best.pt'}. Next: evaluate.py")
    return 0


if __name__ == "__main__":
    sys.exit(main())
