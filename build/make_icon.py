"""Draws the app icon: snip corners around a record dot."""
from PIL import Image, ImageDraw
S = 1024
im = Image.new('RGBA', (S, S))
d = ImageDraw.Draw(im)
d.rectangle((0, 0, S, S), fill='#e4e4e2')
a, b, l, w = 176, S - 176, 210, 72
for x, y, dx, dy in ((a, a, 1, 1), (b, a, -1, 1), (a, b, 1, -1), (b, b, -1, -1)):
    d.rectangle((min(x, x + dx * l), min(y, y + dy * w), max(x, x + dx * l), max(y, y + dy * w)), fill='#161616')
    d.rectangle((min(x, x + dx * w), min(y, y + dy * l), max(x, x + dx * w), max(y, y + dy * l)), fill='#161616')
d.ellipse((S / 2 - 150, S / 2 - 150, S / 2 + 150, S / 2 + 150), fill='#ef5b1d')
im.resize((256, 256), Image.LANCZOS).save('src/ui/icon.png')
im.resize((256, 256), Image.LANCZOS).save('build/icon.ico', sizes=[(n, n) for n in (16, 24, 32, 48, 64, 128, 256)])
im = Image.new('RGBA', (S, S))
ImageDraw.Draw(im).ellipse((64, 64, S - 64, S - 64), fill='#ef5b1d')
im.resize((64, 64), Image.LANCZOS).save('src/ui/icon-live.png')  # tray, while recording
