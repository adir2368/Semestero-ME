"""Makes the two Windows icons from icon-512.png: icon.ico (taskbar, window, notifications) and icon_tray.ico (by the clock).

Both icons are the original drawing with all its details centered on the black squircle tile (the shape Samsung phones give
app icons), with a transparent background outside the shape. icon_tray.ico keeps the sizes Windows uses by the clock:
16, 20, 24, 32, 40 and 48 pixels.
Run from any folder: python scripts/make_windows_icon.py
"""
import os
from PIL import Image, ImageDraw, ImageOps

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SIZES = [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 128, 256]  # also 125% and 150% scaling
TRAY_SIZES = [16, 20, 24, 32, 40, 48]                                   # sizes Windows uses by the clock
CURVE = 0.72             # every quarter of the tile is one curve; measured on a One UI screenshot
FILL = 0.80              # how much of the tile the drawing takes
CENTER = (256.5, 267)    # middle of the gear in the 512 drawing (the bubbles are not counted)
BIG = 2048

drawing = Image.open(os.path.join(ROOT, 'icon-512.png')).convert('L')


def tile_shape():
    """A square whose sides bend gently into the corners, instead of straight sides with round corners."""
    quarter = []
    for i in range(201):
        k = i / 200
        a, b, c, d = (1 - k) ** 3, 3 * (1 - k) ** 2 * k, 3 * (1 - k) * k * k, k ** 3
        quarter.append((b * CURVE + c + d, a + b + c * CURVE))
    points = quarter + [(x, -y) for x, y in quarter[::-1]] + [(-x, -y) for x, y in quarter] + [(-x, y) for x, y in quarter[::-1]]
    mask = Image.new('L', (BIG, BIG), 0)
    ImageDraw.Draw(mask).polygon([((x + 1) * BIG / 2, (1 - y) * BIG / 2) for x, y in points], fill=255)
    return mask


def tile(size):
    # The drawing reaches 221 pixels from the middle of the gear, up to the bubbles. One step from the original to the
    # final size keeps the thin lines as sharp as they can be.
    half = 221 / FILL
    box = (CENTER[0] - half + 100, CENTER[1] - half + 100, CENTER[0] + half + 100, CENTER[1] + half + 100)
    art = ImageOps.expand(drawing, 100, 0).resize((size, size), Image.Resampling.LANCZOS, box=box)
    return Image.merge('RGBA', (art, art, art, tile_shape().resize((size, size), Image.Resampling.BOX)))


def save(name, frames):
    frames[-1].save(os.path.join(ROOT, name), sizes=[f.size for f in frames], append_images=frames[:-1])
    print('[OK]', name, [f.size[0] for f in frames])


if __name__ == '__main__':
    save('icon.ico', [tile(s) for s in SIZES])
    save('icon_tray.ico', [tile(s) for s in TRAY_SIZES])
