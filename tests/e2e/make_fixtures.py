"""Builds fake-camera .y4m clips for the browser test (Chromium
--use-file-for-fake-video-capture). Frames are the RAW camera image:
image-left = the user's right. Needs Pillow + ffmpeg.
Usage: python3 tests/e2e/make_fixtures.py <outdir> [portrait.jpg]"""
import math, os, subprocess, sys
from PIL import Image, ImageDraw

W, H = 640, 480
out = sys.argv[1]
portrait = sys.argv[2] if len(sys.argv) > 2 else None
os.makedirs(out, exist_ok=True)

# Same center region as src/analysis.ts centerRegion()
fx, fy, fw, fh = int(W * .3), int(H * .15), int(W * .4), int(H * .55)

def gray(fn):
    im = Image.new('L', (W, H))
    im.putdata([fn(x, y) for y in range(H) for x in range(W)])
    return im.convert('RGB')

scenes = {
    'dark': lambda: Image.new('RGB', (W, H), (25, 25, 25)),
    'bright': lambda: Image.new('RGB', (W, H), (250, 250, 250)),
    'good': lambda: gray(lambda x, y: 150 if fx <= x < fx + fw and fy <= y < fy + fh else 125),
    'userLeftLit': lambda: gray(lambda x, y: int(40 + 180 * x / W)),
    'userRightLit': lambda: gray(lambda x, y: int(220 - 180 * x / W)),
    'backlit': lambda: gray(lambda x, y: 70 if fx <= x < fx + fw and fy <= y < fy + fh else 235),
}

def relight(im, fn):
    """Multiply brightness by fn(x) per column."""
    px = im.load()
    for x in range(im.width):
        k = fn(x / im.width)
        for y in range(im.height):
            r, g, b = px[x, y]
            px[x, y] = (min(255, int(r * k)), min(255, int(g * k)), min(255, int(b * k)))
    return im

if portrait:
    src = Image.open(portrait).convert('RGB')
    base = src.crop((0, 0, 820, 615)).resize((W, H))  # face roughly centered
    scenes['face-centered'] = lambda: base.copy()
    # Face on the RAW image's left -> on the user's right in the mirror.
    def off():
        c = Image.new('RGB', (W, H), (90, 60, 55))
        c.paste(base.resize((W // 2, H // 2)), (0, H // 4))
        return c
    scenes['face-off-center'] = off
    # Raw right side much brighter -> light from the user's LEFT.
    # Tight crop around the face -> too close.
    scenes['face-too-close'] = lambda: src.crop((250, 60, 570, 300)).resize((W, H))
    # Whole portrait shrunk into the middle of a wall -> too far.
    def far():
        c = Image.new('RGB', (W, H), (120, 110, 100))
        small = base.resize((W // 2, H // 2))
        c.paste(small, ((W - small.width) // 2, H // 6))
        return c
    scenes['face-too-far'] = far
    # Strong side light: shadow on the raw-left half, lit raw-right half.
    scenes['face-left-lit'] = lambda: relight(base.copy(), lambda t: 0.3 + 1.0 / (1 + math.exp(-(t - 0.5) * 14)))

for name, make in scenes.items():
    png = os.path.join(out, name + '.png')
    make().save(png)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-loop', '1', '-i', png, '-t', '2', '-r', '15',
                    '-pix_fmt', 'yuv420p', os.path.join(out, name + '.y4m')], check=True)
    print('wrote', name)
