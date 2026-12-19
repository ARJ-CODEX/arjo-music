#!/usr/bin/env python3
"""ARJO Music icon by A.R.J. Clean flat 2D, no white/off-white anywhere,
transparent outside the frame, glossy black inside, safe-zone inset."""
import math, pathlib
from PIL import Image, ImageDraw

ROOT = pathlib.Path(__file__).parent
S = 1024
RED = (225, 6, 32, 255)        # vivid glossy red (dominant, ARJO)
RED_D = (150, 0, 22, 255)
RED_L = (255, 64, 84, 255)
BLACK = (10, 10, 14, 255)      # glossy black
BLACK_L = (34, 30, 38, 255)
GOLD = (245, 183, 49, 255)     # shiny gold
GOLD_L = (255, 220, 120, 255)
GOLD_D = (176, 116, 18, 255)

def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(4))

def draw_icon(size=S):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, "RGBA")
    u = size / 1024.0
    # Frame: inset 92 (safe zone) rounded square, glossy black w/ red rim.
    inset, rad = 92 * u, 210 * u
    box = [inset, inset, size - inset, size - inset]
    d.rounded_rectangle(box, rad, fill=BLACK)
    # Gloss: soft diagonal sheen bands clipped by re-drawing rim after.
    sheen = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    sd = ImageDraw.Draw(sheen)
    for i in range(60):
        t = i / 60
        sd.line([(inset + t * 520 * u, inset), (inset + t * 520 * u - 300 * u, size - inset)],
                fill=(255, 120, 130, int(26 * (1 - t))), width=max(1, int(9 * u)))
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle(box, rad, fill=255)
    img.paste(Image.composite(sheen, Image.new("RGBA", (size, size), (0, 0, 0, 0)), mask), (0, 0), mask)
    d = ImageDraw.Draw(img, "RGBA")
    d.rounded_rectangle(box, rad, outline=RED, width=max(2, int(26 * u)))
    d.rounded_rectangle([inset + 34 * u, inset + 34 * u, size - inset - 34 * u, size - inset - 34 * u],
                        rad - 34 * u, outline=GOLD_D, width=max(1, int(6 * u)))

    cx, cy = size / 2, size * 0.485
    R = 282 * u
    # Vinyl disc: red-dominant with black grooves + gold label.
    d.ellipse([cx - R, cy - R, cx + R, cy + R], fill=RED_D)
    for i, rr in enumerate([0.97, 0.90, 0.83, 0.76, 0.69, 0.62]):
        col = RED if i % 2 == 0 else (110, 0, 16, 255)
        r = R * rr
        d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=col, width=max(2, int(17 * u)))
    # Gloss arc on disc (flat shapes, gold-red light, never white).
    d.arc([cx - R * 0.88, cy - R * 0.88, cx + R * 0.88, cy + R * 0.88],
          start=200, end=285, fill=RED_L, width=max(2, int(20 * u)))
    d.arc([cx - R * 0.72, cy - R * 0.72, cx + R * 0.72, cy + R * 0.72],
          start=20, end=80, fill=(255, 150, 90, 200), width=max(2, int(12 * u)))
    # Gold label + black spindle + red core.
    lr = R * 0.40
    d.ellipse([cx - lr, cy - lr, cx + lr, cy + lr], fill=GOLD)
    d.ellipse([cx - lr, cy - lr, cx + lr, cy + lr], outline=GOLD_D, width=max(2, int(8 * u)))
    d.arc([cx - lr * 0.82, cy - lr * 0.82, cx + lr * 0.82, cy + lr * 0.82],
          start=190, end=300, fill=GOLD_L, width=max(2, int(12 * u)))
    # Play triangle cut into label (black) - instantly readable at small size.
    tw, th = lr * 0.62, lr * 0.78
    d.polygon([(cx - tw * 0.55, cy - th / 2), (cx - tw * 0.55, cy + th / 2),
               (cx + tw * 0.85, cy)], fill=BLACK)
    d.ellipse([cx - 13 * u, cy - 13 * u, cx + 13 * u, cy + 13 * u], fill=RED)

    # Equalizer bars under disc: gold/red, rounded, flat.
    bars = [0.55, 0.9, 0.65, 1.0, 0.75, 0.95, 0.6]
    bw, gap, base = 44 * u, 26 * u, size * 0.845
    total = len(bars) * bw + (len(bars) - 1) * gap
    x = cx - total / 2
    for i, h in enumerate(bars):
        bh = 132 * u * h
        col = GOLD if i % 2 else RED_L
        d.rounded_rectangle([x, base - bh, x + bw, base], bw / 2, fill=col)
        x += bw + gap
    # Two gold note dots flanking disc top corners.
    for sx in (-1, 1):
        nx, ny = cx + sx * 318 * u, cy - 252 * u
        d.ellipse([nx - 30 * u, ny - 22 * u, nx + 30 * u, ny + 22 * u], fill=GOLD)
        d.rectangle([nx + 20 * u, ny - 108 * u, nx + 32 * u, ny], fill=GOLD)
        d.polygon([(nx + 20 * u, ny - 108 * u), (nx + 74 * u, ny - 84 * u),
                   (nx + 74 * u, ny - 48 * u), (nx + 32 * u, ny - 70 * u)], fill=RED_L)
    return img

def masked(icon, kind, size):
    im = icon.resize((size, size), Image.LANCZOS)
    m = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(m)
    if kind == "circle":
        d.ellipse([0, 0, size, size], fill=255)
    elif kind == "squircle":
        d.rounded_rectangle([0, 0, size, size], size * 0.36, fill=255)
    else:
        d.rounded_rectangle([0, 0, size, size], size * 0.22, fill=255)
    bg = Image.new("RGBA", (size, size), (24, 18, 26, 255))  # dark launcher-ish backdrop
    bg.paste(im, (0, 0), im)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(bg, (0, 0), m)
    return out

def main():
    icon = draw_icon()
    icon.save(ROOT / "icon-1024.png")
    for s in (512, 192):
        icon.resize((s, s), Image.LANCZOS).save(ROOT / f"icon-{s}.png")
    icon.resize((180, 180), Image.LANCZOS).save(ROOT / "apple-touch-icon.png")
    # Maskable: artwork must fit the 66/108 safe circle (<=313 px wide
    # on a 512 canvas; permanent-tests enforces this). The framed art
    # spans ~83% of the icon canvas, so scale the icon to 372 px and
    # centre it on opaque glossy black full bleed (~310 px artwork).
    maskable = Image.new("RGBA", (512, 512), BLACK)
    inner = icon.resize((372, 372), Image.LANCZOS)
    maskable.alpha_composite(inner, ((512 - 372) // 2, (512 - 372) // 2))
    maskable.save(ROOT / "icon-maskable-512.png")
    icon.resize((48, 48), Image.LANCZOS).save(ROOT / "favicon.ico", format="ICO",
                                                sizes=[(16, 16), (32, 32), (48, 48)])
    # Android launcher + round launcher at every density. Artwork is
    # inset to ~75% of the canvas (transparent padding) so circle /
    # squircle launcher masks never crop the frame.
    for density, px in (("mdpi", 48), ("hdpi", 72), ("xhdpi", 96),
                        ("xxhdpi", 144), ("xxxhdpi", 192)):
        folder = ROOT / f"android/res/mipmap-{density}"
        folder.mkdir(parents=True, exist_ok=True)
        # Icon canvas already carries a 92/1024 inset, so scale by
        # 0.90 for the artwork itself to span ~75% of the canvas.
        art = icon.resize((round(px * 0.90), round(px * 0.90)), Image.LANCZOS)
        for name in ("ic_launcher.png", "ic_launcher_round.png"):
            canvas = Image.new("RGBA", (px, px), (0, 0, 0, 0))
            canvas.alpha_composite(art, ((px - art.width) // 2, (px - art.height) // 2))
            canvas.save(folder / name)
    # SVG twin (flat shapes, same palette).
    (ROOT / "icon.svg").write_text(SVG)
    # Contact sheet: masks x sizes on dark backdrop.
    kinds = ["circle", "squircle", "rounded"]
    sizes = [192, 96, 48]
    sheet = Image.new("RGBA", (3 * 220 + 20, 3 * 220 + 20), (18, 14, 20, 255))
    for r, kind in enumerate(kinds):
        for c, s in enumerate(sizes):
            cell = masked(icon, kind, s)
            sheet.paste(cell, (20 + c * 220 + (192 - s) // 2, 20 + r * 220 + (192 - s) // 2), cell)
    sheet.save(ROOT / "icon-contact-sheet.png")
    # Verification: no white/off-white, transparent corners, art inside frame.
    px = icon.load()
    white = sum(1 for y in range(0, 1024, 2) for x in range(0, 1024, 2)
                if px[x, y][3] > 10 and px[x, y][0] > 235 and px[x, y][1] > 235 and px[x, y][2] > 235)
    corners = [px[4, 4][3], px[1019, 4][3], px[4, 1019][3], px[1019, 1019][3]]
    bbox = icon.getbbox()
    print(f"white-ish sampled px={white} corner alpha={corners} bbox={bbox}")
    assert white == 0 and all(a == 0 for a in corners)
    assert bbox[0] >= 80 and bbox[1] >= 80 and bbox[2] <= 944 and bbox[3] <= 944, bbox
    # Maskable safe-circle + launcher density verification.
    mp = maskable.load(); bg = mp[0, 0]
    xs = [x for y in range(512) for x in range(512)
          if sum(abs(mp[x, y][i] - bg[i]) for i in range(3)) > 24]
    ys = [y for y in range(512) for x in range(512)
          if sum(abs(mp[x, y][i] - bg[i]) for i in range(3)) > 24]
    safe = round(512 * 66 / 108)
    assert max(xs) - min(xs) + 1 <= safe + 2, (min(xs), max(xs), safe)
    assert max(ys) - min(ys) + 1 <= safe + 2, (min(ys), max(ys), safe)
    for density, px in (("mdpi", 48), ("hdpi", 72), ("xhdpi", 96),
                        ("xxhdpi", 144), ("xxxhdpi", 192)):
        for name in ("ic_launcher.png", "ic_launcher_round.png"):
            im = Image.open(ROOT / f"android/res/mipmap-{density}" / name)
            assert im.size == (px, px), (density, name, im.size)
            alpha = im.convert("RGBA").getchannel("A")
            bb = alpha.point(lambda a: 255 if a > 8 else 0).getbbox()
            assert bb and bb[2] - bb[0] <= round(px * 0.78), (density, name, bb)
    print("icon OK")

SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
<rect x="92" y="92" width="840" height="840" rx="210" fill="#0a0a0e" stroke="#e10620" stroke-width="26"/>
<circle cx="512" cy="497" r="268" fill="#960016"/>
<circle cx="512" cy="497" r="238" fill="none" stroke="#e10620" stroke-width="17"/>
<circle cx="512" cy="497" r="200" fill="none" stroke="#6e0010" stroke-width="17"/>
<circle cx="512" cy="497" r="165" fill="none" stroke="#e10620" stroke-width="17"/>
<circle cx="512" cy="497" r="107" fill="#f5b731" stroke="#b07412" stroke-width="8"/>
<polygon points="475,455 475,539 548,497" fill="#0a0a0e"/>
<circle cx="512" cy="497" r="13" fill="#e10620"/>
<g fill="#ff4054"><rect x="292" y="812" width="44" height="53" rx="22"/><rect x="432" y="794" width="44" height="71" rx="22"/><rect x="572" y="782" width="44" height="83" rx="22"/><rect x="712" y="806" width="44" height="59" rx="22" transform="translate(-24 0)"/></g>
<g fill="#f5b731"><rect x="362" y="765" width="44" height="100" rx="22"/><rect x="502" y="747" width="44" height="118" rx="22"/><rect x="642" y="753" width="44" height="112" rx="22"/></g>
</svg>
"""

if __name__ == "__main__":
    main()
