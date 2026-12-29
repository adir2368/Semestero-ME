"""Makes icon.ico (Windows taskbar, icon by the clock, notifications) from icon-512.png.

Same drawing, without the black square around it. The black inside the drawing stays,
and a thin dark edge keeps the white lines visible on a light taskbar.
Run from any folder: python scripts/make_windows_icon.py
"""
import os
from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256]
EDGE = 7  # width of the dark edge in the 512 drawing

drawing = Image.open(os.path.join(ROOT, 'icon-512.png')).convert('L')

# The black square is what can be reached from the corner without crossing a white line.
# The flask has two small gaps beside its stopper: close them, or its inside would be emptied too.
lines = drawing.point(lambda v: 255 if v >= 110 else 0)
pen = ImageDraw.Draw(lines)
pen.line((118, 122, 127, 131), fill=255, width=3)
pen.line((190, 81, 195, 93), fill=255, width=3)
ImageDraw.floodfill(lines, (0, 0), 77)
shape = lines.point(lambda v: 0 if v == 77 else 255)
shape = shape.filter(ImageFilter.MaxFilter(EDGE)).filter(ImageFilter.GaussianBlur(1))

icon = Image.merge('RGBA', (drawing, drawing, drawing, ImageChops.lighter(shape, drawing.point(lambda v: v if v > 30 else 0))))

# Cut the empty margin, so that the drawing fills the icon like its neighbours do.
left, top, right, bottom = shape.point(lambda v: 255 if v > 30 else 0).getbbox()
side = max(right - left, bottom - top)
x, y = (left + right - side) // 2, (top + bottom - side) // 2
icon = icon.crop((x, y, x + side, y + side))

frames = [icon.resize((s, s), Image.Resampling.LANCZOS) for s in SIZES]
frames[-1].save(os.path.join(ROOT, 'icon.ico'), sizes=[(s, s) for s in SIZES], append_images=frames[:-1])
print('[OK] icon.ico', SIZES)
