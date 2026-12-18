from PIL import Image, ImageFilter, ImageDraw
import numpy as np, os

CREAM = np.array([250.0, 242.0, 231.0])
SPEC = [
    ('coffee',    '30777667', 1.00,  0.00,  0.00),
    ('breakfast', '16991275', 1.15,  0.00,  0.00),
    ('mains',     '6542792',  1.45, -0.03,  0.00),
    ('drinks',    '13307546', 1.10, -0.05,  0.00),
    ('desserts',  '19526811', 1.10,  0.00,  0.00, 0.55),
    ('pizza',     '35760004', 1.05,  0.00,  0.00),
    ('salads',    '3743537',  1.50,  0.00,  0.00),
    ('tagine',    '36984667', 1.10,  0.00,  0.00),
    ('pastries',  '28869021', 1.00,  0.00,  0.00, 0.20),
    ('burgers',   '7828570',  1.00,  0.00,  0.00),
]

def square(im, zoom, dx, dy):
    w, h = im.size
    s = min(w, h) / zoom
    cx, cy = w / 2 + dx * s, h / 2 + dy * s
    x0 = max(0, min(w - s, cx - s / 2)); y0 = max(0, min(h - s, cy - s / 2))
    return im.crop((int(x0), int(y0), int(x0 + s), int(y0 + s)))

def frame_pixels(im):
    w, h = im.size
    band = max(6, int(min(w, h) * 0.04))
    parts = [np.asarray(im.crop((0, 0, w, band))), np.asarray(im.crop((0, h - band, w, h))),
             np.asarray(im.crop((0, 0, band, h))), np.asarray(im.crop((w - band, 0, w, h)))]
    return np.concatenate([p.reshape(-1, 3) for p in parts]).astype(np.float32)

def to_lab(rgb):
    """sRGB (0-255) to CIELAB, vectorised, D65."""
    c = rgb / 255.0
    c = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    m = np.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]])
    xyz = c @ m.T / np.array([0.95047, 1.0, 1.08883])
    f = np.where(xyz > 0.008856, np.cbrt(xyz), (7.787 * xyz) + 16 / 116)
    L = (116 * f[..., 1]) - 16
    a = 500 * (f[..., 0] - f[..., 1])
    b = 200 * (f[..., 1] - f[..., 2])
    return np.stack([L, a, b], axis=-1)

def from_lab(lab):
    L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
    fy = (L + 16) / 116; fx = fy + a / 500; fz = fy - b / 200
    def inv(t):
        return np.where(t ** 3 > 0.008856, t ** 3, (t - 16 / 116) / 7.787)
    xyz = np.stack([inv(fx), inv(fy), inv(fz)], axis=-1) * np.array([0.95047, 1.0, 1.08883])
    m = np.array([[3.2406, -1.5372, -0.4986], [-0.9689, 1.8758, 0.0415], [0.0557, -0.2040, 1.0570]])
    lin = xyz @ m.T
    lin = np.clip(lin, 0, 1)
    srgb = np.where(lin <= 0.0031308, lin * 12.92, 1.055 * (lin ** (1 / 2.4)) - 0.055)
    return np.clip(srgb * 255.0, 0, 255)

def normalise(im, cast=0.75, lift=1.0):
    arr = np.asarray(im).astype(np.float32)
    frame = frame_pixels(im)
    # 1. white point: map the ground the food sits on to the set's cream
    bg = np.median(frame, axis=0)
    gain = np.clip(CREAM / np.maximum(18.0, bg), 0.80, 1.22)
    gain = 1 + lift * (gain - 1)
    arr = np.clip(arr * gain, 0, 255)
    # 2. colour cast: pull the ground's a/b toward cream's, most of the way,
    #    so the pink haze some frames carry lands on the same neutral warm note
    lab = to_lab(arr)
    bg_lab = to_lab(np.median(frame, axis=0)[None, :])[0]
    cream_lab = to_lab(CREAM[None, :])[0]
    lab[..., 1] += cast * (cream_lab[1] - bg_lab[1])
    lab[..., 2] += cast * (cream_lab[2] - bg_lab[2])
    # 3. gentle warmth in the midtones only, blacks kept
    lab[..., 0] = np.clip(lab[..., 0] * 1.012, 0, 100)
    out = from_lab(lab)
    return Image.fromarray(out.astype(np.uint8))

def tile(name, pid, zoom, dx, dy, cast=0.75):
    im = Image.open(f'/tmp/px/{pid}.jpg').convert('RGB')
    im = square(im, zoom, dx, dy).resize((640, 640), Image.LANCZOS)
    im = normalise(im, cast=cast)
    im = im.filter(ImageFilter.UnsharpMask(radius=1.6, percent=105, threshold=2))
    big = Image.new('L', (2560, 2560), 0)
    ImageDraw.Draw(big).ellipse((0, 0, 2559, 2559), fill=255)
    out = im.convert('RGBA'); out.putalpha(big.resize((640, 640), Image.LANCZOS))
    out.save(f'/tmp/cat2png/{name}.png')
    im.resize((320, 320), Image.LANCZOS).save(f'/tmp/cat2/{name}.webp', quality=86, method=6)
    return out

tiles = [tile(s[0], s[1], s[2], s[3], s[4], *(s[5:])) for s in SPEC]
cell = 260
sheet = Image.new('RGB', (cell * 5, (cell + 20) * 2), (252, 246, 238))
d = ImageDraw.Draw(sheet)
for i, (spec, t) in enumerate(zip(SPEC, tiles)):
    x, y = (i % 5) * cell, (i // 5) * (cell + 20)
    small = t.resize((cell - 16, cell - 16), Image.LANCZOS)
    sheet.paste(small, (x + 8, y + 8), small)
    d.text((x + 8, y + cell + 4), spec[0], fill=(59, 16, 53))
sheet.save('/tmp/shots/cat-set-12.png')
print('ok', [(s[0], os.path.getsize(f'/tmp/cat2/{s[0]}.webp')) for s in SPEC])
