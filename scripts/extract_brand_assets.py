#!/usr/bin/env python3
"""Extract branded raster assets from the supplied source images.

Sources (read-only, in repo root):
  Gemini_Generated_Image_45e304b0c0c32ccd.jpeg  full logo master, 2048x2048
  Gemini_Generated_Image_c81fcf57a2cddb80.jpeg  simplified mark, 2048x2048
  watermarked_img_12429627150632511673.jpg      brand sheet, 1344x756
  Gemini_Generated_Image_cfadd1373d1b2f45.jpeg  inverse-status sheet, 2688x1512
  Gemini_Generated_Image_8061e882ca5b4975.jpeg  profile-picture sheet, 2304x1728

Outputs only:
  src/assets/brand/*.webp, public/favicon.png, public/apple-touch-icon.png,
  build-resources/icon.png, build-resources/icon.ico, build-resources/tray.png
"""
import math
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
FULL_MASTER = ROOT / "Gemini_Generated_Image_45e304b0c0c32ccd.jpeg"
SIMPLIFIED_MARK = ROOT / "Gemini_Generated_Image_c81fcf57a2cddb80.jpeg"
BRAND_SHEET = ROOT / "watermarked_img_12429627150632511673.jpg"
INVERSE_SHEET = ROOT / "Gemini_Generated_Image_cfadd1373d1b2f45.jpeg"
PROFILE_SHEET = ROOT / "Gemini_Generated_Image_8061e882ca5b4975.jpeg"
CAM_OFF_BANNER = ROOT / "Gemini_Generated_Image_7f0e8dcc8fcd4747.jpeg"
CAM_SLOTS = ROOT / "4callers.png"

# Profile pictures: 5x4 grid, row-major avatar keys.
PROFILE_NAMES = [
    "gamer", "cozy", "chef", "artist", "coder",
    "musician", "reader", "skater", "gardener", "explorer",
    "sleepy", "bookworm", "coffee", "chill", "wizard",
    "pilot", "photographer", "detective", "athlete", "mystic",
]

BRAND_DIR = ROOT / "src" / "assets" / "brand"
PUBLIC_DIR = ROOT / "public"
BUILD_DIR = ROOT / "build-resources"

LANCZOS = Image.Resampling.LANCZOS

# Brand-sheet crops: (left, top, right, bottom), right/bottom exclusive.
SHEET_CROPS = [
    ("hero-main.webp", (52, 64, 1292, 272)),
    ("welcome-card.webp", (940, 588, 1292, 722)),
    ("status-online.webp", (52, 584, 172, 704)),
    ("status-muted.webp", (192, 584, 312, 704)),
    ("status-cam-on.webp", (340, 584, 460, 704)),
    ("status-afk.webp", (482, 584, 602, 704)),
    ("status-voice.webp", (632, 584, 752, 704)),
    ("status-typing.webp", (774, 584, 894, 704)),
]

# Inverse-status sheet: (filename, centre x fraction). Row centre y ≈ 0.485,
# circle diameter ≈ 0.168 of width; crops are squares resized to 240px.
INVERSE_CROPS = [
    ("status-offline.webp", 0.104),
    ("status-unmuted.webp", 0.268),
    ("status-cam-off.webp", 0.436),
    ("status-active.webp", 0.596),
    ("status-silent.webp", 0.756),
]
INVERSE_CENTRE_Y = 0.485
INVERSE_SIDE_FRACTION = 0.175

ICO_SIZES = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]

# Tray keying (pure Pillow): key on the 256px downscale, ramp on colour distance.
TRAY_KEY_LOW = 15.0
TRAY_KEY_HIGH = 45.0

records = []  # (relative path, format, size string, bytes)


def rel(path):
    return str(path.relative_to(ROOT))


def verify(path, expected_format, expected_size=None, expected_ico_sizes=None):
    assert path.is_file(), f"missing output: {path}"
    with Image.open(path) as im:
        im.load()
        fmt = im.format
        size = im.size
        mode = im.mode
        if expected_ico_sizes is not None:
            ico_sizes = set(im.ico.sizes())
    assert fmt == expected_format, f"{path}: format {fmt} != {expected_format}"
    if expected_size is not None:
        assert size == expected_size, f"{path}: size {size} != {expected_size}"
    if expected_ico_sizes is not None:
        assert ico_sizes == set(expected_ico_sizes), (
            f"{path}: ico sizes {sorted(ico_sizes)} != {sorted(expected_ico_sizes)}"
        )
        size_str = f"{size[0]}x{size[1]} ({len(ico_sizes)} sizes)"
    else:
        size_str = f"{size[0]}x{size[1]}"
    nbytes = path.stat().st_size
    records.append((rel(path), fmt, size_str, nbytes, mode))
    return records[-1]


def square_cover(box, width, height):
    """Expand the shorter side symmetrically to a square covering `box`."""
    left, upper, right, lower = box
    side = max(right - left, lower - upper)
    assert side <= width and side <= height, "square cover exceeds frame"
    cx = (left + right) // 2
    cy = (upper + lower) // 2
    half = side // 2
    x0 = max(0, min(cx - half, width - side))
    y0 = max(0, min(cy - half, height - side))
    return (x0, y0, x0 + side, y0 + side)


def sample_corner_color(im, patch=16):
    """Mean RGB of the four corner patches of an RGB image."""
    w, h = im.size
    px = im.load()
    totals = [0.0, 0.0, 0.0]
    count = 0
    for ox, oy in ((0, 0), (w - patch, 0), (0, h - patch), (w - patch, h - patch)):
        for y in range(oy, oy + patch):
            for x in range(ox, ox + patch):
                r, g, b = px[x, y][:3]
                totals[0] += r
                totals[1] += g
                totals[2] += b
                count += 1
    return tuple(t / count for t in totals)


def make_tray(simplified):
    """64x64 RGBA: key the flat dark-green background to transparency."""
    base = simplified.resize((256, 256), LANCZOS).convert("RGB")
    bg = sample_corner_color(base)
    src = base.load()
    keyed = Image.new("RGBA", (256, 256))
    dst = keyed.load()
    span = TRAY_KEY_HIGH - TRAY_KEY_LOW
    for y in range(256):
        for x in range(256):
            r, g, b = src[x, y]
            d = math.sqrt((r - bg[0]) ** 2 + (g - bg[1]) ** 2 + (b - bg[2]) ** 2)
            if d <= TRAY_KEY_LOW:
                a = 0
            elif d >= TRAY_KEY_HIGH:
                a = 255
            else:
                a = int(round((d - TRAY_KEY_LOW) / span * 255))
            dst[x, y] = (r, g, b, a)
    tray = keyed.resize((64, 64), LANCZOS)
    print(
        f"Tray key: sampled bg=({bg[0]:.1f},{bg[1]:.1f},{bg[2]:.1f}) "
        f"ramp={TRAY_KEY_LOW:.0f}-{TRAY_KEY_HIGH:.0f} "
        f"corner_alpha={tray.load()[0, 0][3]}"
    )
    return tray


def main():
    for d in (BRAND_DIR, PUBLIC_DIR, BUILD_DIR):
        d.mkdir(parents=True, exist_ok=True)

    with Image.open(FULL_MASTER) as im:
        assert im.size == (2048, 2048), f"full master size {im.size} != (2048, 2048)"
        full = im.convert("RGB")
    with Image.open(SIMPLIFIED_MARK) as im:
        assert im.size == (2048, 2048), f"simplified mark size {im.size} != (2048, 2048)"
        simplified = im.convert("RGB")
    with Image.open(BRAND_SHEET) as im:
        assert im.size == (1344, 756), f"brand sheet size {im.size} != (1344, 756)"
        sheet = im.convert("RGB")
    with Image.open(INVERSE_SHEET) as im:
        assert im.size == (2688, 1512), f"inverse sheet size {im.size} != (2688, 1512)"
        inverse = im.convert("RGB")
    with Image.open(PROFILE_SHEET) as im:
        assert im.size == (2304, 1728), f"profile sheet size {im.size} != (2304, 1728)"
        profiles = im.convert("RGB")
    with Image.open(CAM_OFF_BANNER) as im:
        assert im.size == (2688, 1512), f"cam-off banner size {im.size} != (2688, 1512)"
        cam_off = im.convert("RGB")
    with Image.open(CAM_SLOTS) as im:
        assert im.size == (287, 618), f"cam slots size {im.size} != (287, 618)"
        cam_slots = im.convert("RGB")

    # 1. Full logo.
    crow_logo = BRAND_DIR / "crow-logo.webp"
    full.resize((512, 512), LANCZOS).save(crow_logo, "WebP", quality=90, method=6)
    verify(crow_logo, "WEBP", (512, 512))

    # 2. Simplified mark: centre-crop to crow, then resize.
    #    Requested region x 14-86%, y 9-91%; expanded to a square cover
    #    (same centre, longer side) so the 256x256 resize does not distort.
    w, h = simplified.size
    approx = (round(0.14 * w), round(0.09 * h), round(0.86 * w), round(0.91 * h))
    crop_box = square_cover(approx, w, h)
    print(f"Crow-mark crop: approx={approx} square={crop_box}")
    crow_mark = BRAND_DIR / "crow-mark.webp"
    simplified.crop(crop_box).resize((256, 256), LANCZOS).save(
        crow_mark, "WebP", quality=90, method=6
    )
    verify(crow_mark, "WEBP", (256, 256))

    # 3. Brand-sheet crops, lossless WebP.
    sw, sh = sheet.size
    for name, box in SHEET_CROPS:
        left, upper, right, lower = box
        assert 0 <= left < right <= sw and 0 <= upper < lower <= sh, (
            f"crop {name} {box} out of bounds for {sw}x{sh}"
        )
        out = BRAND_DIR / name
        sheet.crop(box).save(out, "WebP", lossless=True, method=6)
        verify(out, "WEBP", (right - left, lower - upper))

    # 3b. Inverse-status crops from the second sheet.
    iw, ih = inverse.size
    side = round(INVERSE_SIDE_FRACTION * iw)
    cy = round(INVERSE_CENTRE_Y * ih)
    for name, cx_fraction in INVERSE_CROPS:
        cx = round(cx_fraction * iw)
        x0 = max(0, min(cx - side // 2, iw - side))
        y0 = max(0, min(cy - side // 2, ih - side))
        box = (x0, y0, x0 + side, y0 + side)
        assert 0 <= box[0] and box[2] <= iw and 0 <= box[1] and box[3] <= ih, (
            f"inverse crop {name} {box} out of bounds for {iw}x{ih}"
        )
        out = BRAND_DIR / name
        inverse.crop(box).resize((240, 240), LANCZOS).save(
            out, "WebP", lossless=True, method=6
        )
        verify(out, "WEBP", (240, 240))

    # 3c. Profile pictures: detect each teal medallion per grid cell.
    import numpy as np

    pw, ph = profiles.size
    arr = np.asarray(profiles).astype(int)
    teal = (arr[..., 1] > arr[..., 0] + 18) & (arr[..., 1] > 80) & (arr[..., 1] >= arr[..., 2])
    cols, rows = 5, 4
    for idx, avatar_name in enumerate(PROFILE_NAMES):
        col, row = idx % cols, idx // cols
        x0 = round(col * pw / cols)
        x1 = round((col + 1) * pw / cols)
        y0 = round(row * ph / rows)
        y1 = round((row + 1) * ph / rows)
        ys, xs = np.where(teal[y0:y1, x0:x1])
        assert len(xs) > 1000, f"profile cell {avatar_name} has too few teal pixels"
        bx0, bx1 = int(xs.min()) + x0, int(xs.max()) + x0
        by0, by1 = int(ys.min()) + y0, int(ys.max()) + y0
        pad = 14
        bx0 = max(0, bx0 - pad)
        by0 = max(0, by0 - pad)
        bx1 = min(pw, bx1 + pad + 1)
        by1 = min(ph, by1 + pad + 1)
        # Square around the medallion centre, clamped to the cell's artwork
        # band (excludes the baked label below the circle and neighbours).
        side = max(bx1 - bx0, by1 - by0)
        ax0, ay0 = x0 + 6, y0 + 6
        ax1, ay1 = x1 - 6, y1 - 78
        side = min(side, ax1 - ax0, ay1 - ay0)
        cxm = (bx0 + bx1) // 2
        cym = (by0 + by1) // 2
        sx = max(ax0, min(cxm - side // 2, ax1 - side))
        sy = max(ay0, min(cym - side // 2, ay1 - side))
        box = (sx, sy, sx + side, sy + side)
        out = BRAND_DIR / f"avatar-{avatar_name}.webp"
        profiles.crop(box).resize((128, 128), LANCZOS).save(
            out, "WebP", quality=90, method=6
        )
        verify(out, "WEBP", (128, 128))

    # 3d. Cam-off banner medallion (embedded in the VDO tile theme).
    bw, bh = cam_off.size
    banner_box = (
        round(bw * 0.295),
        round(bh * 0.115),
        round(bw * 0.705),
        round(bh * 0.885),
    )
    banner_crop = cam_off.crop(banner_box)
    banner_crop.resize(
        (round(256 * banner_crop.size[0] / banner_crop.size[1]), 256), LANCZOS
    ).save(BRAND_DIR / "cam-off-banner.webp", "WebP", quality=80, method=6)
    verify(BRAND_DIR / "cam-off-banner.webp", "WEBP")

    # 3e. Four stacked cam slots (4callers.png): 96px per-slot placeholders
    # embedded under video tiles in the VDO theme URL (budget), plus the
    # full stack as the in-room background when no cameras are connected.
    cw, ch = cam_slots.size
    for i in range(4):
        box = (0, round(i * ch / 4), cw, round((i + 1) * ch / 4))
        out = BRAND_DIR / f"slot-{i + 1}.webp"
        cam_slots.crop(box).resize((96, round(96 * (box[3] - box[1]) / cw)), LANCZOS).save(
            out, "WebP", quality=48, method=6
        )
        verify(out, "WEBP")
    slots_backdrop = BRAND_DIR / "cam-slots.webp"
    # cam-slots.webp is a PREMADE stage-fitted backdrop (1020x1342,
    # generated 2026-12-22 to match the 4-stack tile geometry; see
    # docs/TECHNICAL.md section 18). Do not overwrite it from
    # 4callers.png — only regenerate slots above from the sheet.
    if not slots_backdrop.exists():
        cam_slots.save(slots_backdrop, "WebP", quality=85, method=6)
        verify(slots_backdrop, "WEBP", cam_slots.size)

    # 4. App icon PNG from full master.
    icon_png = BUILD_DIR / "icon.png"
    full.resize((512, 512), LANCZOS).save(icon_png, "PNG")
    verify(icon_png, "PNG", (512, 512))

    # 5. Multi-size ICO from simplified mark (whole square).
    icon_ico = BUILD_DIR / "icon.ico"
    simplified.save(icon_ico, "ICO", sizes=ICO_SIZES)
    verify(icon_ico, "ICO", (256, 256), expected_ico_sizes=ICO_SIZES)

    # 6. Favicon + touch icon.
    favicon = PUBLIC_DIR / "favicon.png"
    simplified.resize((32, 32), LANCZOS).save(favicon, "PNG")
    verify(favicon, "PNG", (32, 32))

    touch = PUBLIC_DIR / "apple-touch-icon.png"
    full.resize((180, 180), LANCZOS).save(touch, "PNG")
    verify(touch, "PNG", (180, 180))

    # 7. Tray icon with keyed transparency.
    tray_path = BUILD_DIR / "tray.png"
    make_tray(simplified).save(tray_path, "PNG")
    tray_rec = verify(tray_path, "PNG", (64, 64))
    assert tray_rec[4] == "RGBA", f"tray mode {tray_rec[4]} != RGBA"
    with Image.open(tray_path) as im:
        corner = im.convert("RGBA").load()[0, 0]
    assert corner[3] == 0, f"tray corner not transparent: {corner}"

    print(f"{'path':<45} {'format':<6} {'size':<22} {'bytes':>10}")
    print("-" * 90)
    for path, fmt, size_str, nbytes, _mode in records:
        print(f"{path:<45} {fmt:<6} {size_str:<22} {nbytes:>10}")

    brand_files = [BRAND_DIR / "crow-logo.webp", BRAND_DIR / "crow-mark.webp"]
    brand_files += [BRAND_DIR / name for name, _ in SHEET_CROPS]
    brand_files += [BRAND_DIR / name for name, _ in INVERSE_CROPS]
    brand_files += [BRAND_DIR / f"avatar-{name}.webp" for name in PROFILE_NAMES]
    brand_files.append(BRAND_DIR / "cam-off-banner.webp")
    brand_files += [BRAND_DIR / f"slot-{i}.webp" for i in range(1, 5)]
    brand_files.append(BRAND_DIR / "cam-slots.webp")
    total = sum(p.stat().st_size for p in brand_files)
    print("-" * 90)
    print(f"src/assets/brand total: {total} bytes ({len(brand_files)} files)")
    print(f"outputs verified: {len(records)}")


if __name__ == "__main__":
    main()
