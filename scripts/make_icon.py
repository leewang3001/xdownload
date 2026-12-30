"""Generate build/icon.ico (+ build/icon.png) for XDownload.

Usage: python scripts/make_icon.py
Requires Pillow (only needed to regenerate the committed icon, not to build).
"""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
BUILD = ROOT / "build"
BUILD.mkdir(exist_ok=True)

SIZE = 512  # draw at 512 then downsample for smooth edges
TOP = (64, 150, 255)
BOTTOM = (21, 78, 196)


def lerp(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


def make_icon(size: int) -> Image.Image:
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Rounded square
    radius = int(SIZE * 0.22)
    draw.rounded_rectangle((0, 0, SIZE - 1, SIZE - 1), radius=radius, fill=(255, 255, 255, 255))

    # Vertical gradient inside the rounded square
    grad = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    gp = grad.load()
    for y in range(SIZE):
        c = lerp(TOP, BOTTOM, y / (SIZE - 1))
        for x in range(SIZE):
            gp[x, y] = (c[0], c[1], c[2], 255)
    mask = Image.new("L", (SIZE, SIZE), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, SIZE - 1, SIZE - 1), radius=radius, fill=255)
    img.paste(grad, (0, 0), mask)
    draw = ImageDraw.Draw(img)

    # Download arrow: shaft + head + tray
    white = (255, 255, 255, 255)
    cx = SIZE // 2
    shaft_w = int(SIZE * 0.11)
    draw.rounded_rectangle(
        (cx - shaft_w // 2, int(SIZE * 0.20), cx + shaft_w // 2, int(SIZE * 0.56)),
        radius=shaft_w // 2,
        fill=white,
    )
    head_w = int(SIZE * 0.17)
    draw.polygon(
        [
            (cx - head_w, int(SIZE * 0.50)),
            (cx + head_w, int(SIZE * 0.50)),
            (cx, int(SIZE * 0.76)),
        ],
        fill=white,
    )
    tray_y = int(SIZE * 0.84)
    tray_h = int(SIZE * 0.055)
    tray_w = int(SIZE * 0.30)
    draw.rounded_rectangle(
        (cx - tray_w, tray_y, cx + tray_w, tray_y + tray_h),
        radius=tray_h // 2,
        fill=white,
    )

    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    big = make_icon(512)
    big.save(BUILD / "icon.png")
    make_icon(256).save(
        BUILD / "icon.ico",
        format="ICO",
        sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)],
    )
    print("icon written:", BUILD / "icon.ico", BUILD / "icon.png")


if __name__ == "__main__":
    main()
