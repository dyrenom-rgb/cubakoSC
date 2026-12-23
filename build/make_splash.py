"""Draws build/splash.bmp, shown while the portable cubakoSC.exe unpacks itself."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

W, H = 360, 120
image = Image.new("RGB", (W, H), "#e4e4e2")
draw = ImageDraw.Draw(image)
draw.rectangle((0, 0, W - 1, H - 1), outline="#161616")
draw.text((24, 34), "cubakoSC", font=ImageFont.truetype("arialbd.ttf", 22), fill="#161616")
draw.text((24, 68), "Opening. This takes a few seconds.", font=ImageFont.truetype("arial.ttf", 13), fill="#5a5a58")
image.save(Path(__file__).with_name("splash.bmp"))
