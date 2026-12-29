"""Makes the two Windows icons from icon-512.png: icon.ico (taskbar, window, notifications) and icon_tray.ico (by the clock).

icon.ico is the drawing with all its details on a black tile in the shape that Samsung phones give app icons, like the icon
of the phone app, with the gear in the middle of the tile.
icon_tray.ico is the drawing without any black around it, with a thin dark edge that keeps it visible on a light taskbar.
Run from any folder: python scripts/make_windows_icon.py
"""
import os
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SIZES = [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 128, 256]  # also 125% and 150% scaling
CURVE = 0.72             # every quarter of the tile is one curve; measured on a One UI screenshot
FILL = 0.80              # how much of the tile the drawing takes
CENTER = (256.5, 267)    # middle of the gear in the 512 drawing (the bubbles are not counted)
BIG = 2048

drawing = Image.open(os.path.join(ROOT, 'icon-512.png')).convert('L')


def silhouette():
    """White where the drawing is. The black around it is what can be reached from the corner without crossing a white line."""
    lines = drawing.point(lambda v: 255 if v >= 110 else 0)
    pen = ImageDraw.Draw(lines)                      # the flask has two small gaps beside its stopper: close them
    pen.line((118, 122, 127, 131), fill=255, width=3)
    pen.line((190, 81, 195, 93), fill=255, width=3)
    ImageDraw.floodfill(lines, (0, 0), 77)
    return lines.point(lambda v: 0 if v == 77 else 255)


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


def bare():
    """The drawing alone, as large as the icon allows."""
    shape = silhouette().filter(ImageFilter.MaxFilter(7)).filter(ImageFilter.GaussianBlur(1))
    alpha = ImageChops.lighter(shape, drawing.point(lambda v: v if v > 30 else 0))
    left, top, right, bottom = shape.point(lambda v: 255 if v > 30 else 0).getbbox()
    side = max(right - left, bottom - top)
    x, y = (left + right - side) // 2, (top + bottom - side) // 2
    return Image.merge('RGBA', (drawing, drawing, drawing, alpha)).crop((x, y, x + side, y + side))


def save(name, frames):
    frames[-1].save(os.path.join(ROOT, name), sizes=[f.size for f in frames], append_images=frames[:-1])
    print('[OK]', name, [f.size[0] for f in frames])


if __name__ == '__main__':
    save('icon.ico', [tile(s) for s in SIZES])
    save('icon_tray.ico', [bare().resize((s, s), Image.Resampling.LANCZOS) for s in (16, 20, 24, 32, 40, 48, 64)])
