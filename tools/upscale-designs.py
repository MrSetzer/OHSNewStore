"""Make 2x versions of the design artwork for zoom and large previews.

    python tools/upscale-designs.py

Reads public/images/designs/<id>.png and writes <id>@2x.png next to it. The
originals are never modified.

Nothing is redrawn or invented. Flat-color logos (most of the set) are
upscaled with Lanczos and then every pixel is snapped back to the logo's own
palette, so edges come out smooth at zoom while colors stay exactly the same.
Artwork with gradients or photographic texture (Cyclones Tornado, the seniors
design, Ottawa Circle) gets a plain Lanczos upscale with light sharpening.
This only smooths what is already there; it cannot recover detail that the
low-resolution screenshots lost, which is why original files are still needed.
"""
import glob
import os
import sys

import numpy as np
from PIL import Image, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
DESIGNS = os.path.join(HERE, '..', 'public', 'images', 'designs')


def palette(rgba, min_share=0.004):
    a = rgba[..., 3]
    px = rgba[a > 247][:, :3]
    colors, counts = np.unique(px, axis=0, return_counts=True)
    keep = colors[counts >= max(1, min_share * len(px))]
    return keep.astype(np.float32)


def is_flat(rgba, min_share=0.004):
    # Flat logos: a handful of solid colors cover at least 90% of the art.
    a = rgba[..., 3]
    px = rgba[a > 247][:, :3]
    colors, counts = np.unique(px, axis=0, return_counts=True)
    keep = counts >= max(1, min_share * len(px))
    return counts[keep].sum() / len(px) >= 0.9


def upscale(path):
    im = Image.open(path).convert('RGBA')
    src = np.asarray(im)
    w, h = im.size
    # premultiply so transparent pixels don't bleed dark halos into edges
    pm = src.astype(np.float32)
    pm[..., :3] *= pm[..., 3:4] / 255.0
    big = np.stack([np.asarray(Image.fromarray(pm[..., c].astype(np.float32), 'F').resize((w * 2, h * 2), Image.LANCZOS)) for c in range(4)], -1)
    alpha = np.clip(big[..., 3], 0, 255)
    rgb = np.where(alpha[..., None] > 0.5, big[..., :3] / np.maximum(alpha[..., None], 1e-3) * 255.0, 0)
    rgb = np.clip(rgb, 0, 255)

    if is_flat(src):
        pal = palette(src)
        flat = rgb.reshape(-1, 3)
        idx = np.empty(len(flat), dtype=np.int32)
        for i in range(0, len(flat), 262144):  # chunked nearest-color search
            d = ((flat[i:i + 262144, None, :] - pal[None, :, :]) ** 2).sum(-1)
            idx[i:i + 262144] = d.argmin(1)
        rgb = pal[idx].reshape(rgb.shape)
        # tighten the anti-aliased edge to about one output pixel
        t = alpha / 255.0
        alpha = np.clip((t - 0.5) * 2.2 + 0.5, 0, 1) * 255.0
        mode = 'flat palette'
    else:
        mode = 'lanczos + sharpen'

    out = Image.fromarray(np.dstack([rgb, alpha]).round().astype(np.uint8), 'RGBA')
    if mode != 'flat palette':
        r, g, b, a = out.split()
        sharp = Image.merge('RGB', (r, g, b)).filter(ImageFilter.UnsharpMask(radius=1.2, percent=60, threshold=2))
        out = Image.merge('RGBA', (*sharp.split(), a))
    target = path[:-4] + '@2x.png'
    out.save(target, optimize=True)
    return mode, out.size


# Designs supplied as full-size files: their @2x is the untouched original,
# so it is never regenerated.
ORIGINALS = {
    'cyclone-country-football', 'set-the-storm-loose', 'run-with-the-storm', 'storm-warning', 'fast-break-storm',
    'own-the-paint', 'chase-the-wind', 'eye-of-the-storm', 'sleigh-the-season', 'merry-christmas-cyclone-country',
    'no-easy-buckets', 'beyond-the-arc', 'the-sixth-man', 'throw-squad', 'hoops-and-holly', 'cyclone-express',
}


def main():
    files = [f for f in sorted(glob.glob(os.path.join(DESIGNS, '*.png'))) if not f.endswith('@2x.png') and os.path.basename(f)[:-4] not in ORIGINALS]
    if len(sys.argv) > 1:
        files = [f for f in files if os.path.basename(f)[:-4] in sys.argv[1:]]
    for f in files:
        mode, size = upscale(f)
        print(f'{os.path.basename(f):24s} -> {size[0]}x{size[1]}  ({mode})')


if __name__ == '__main__':
    main()
