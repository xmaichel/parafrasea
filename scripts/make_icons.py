"""Genera los iconos PNG de la extensión (16/32/48/128) sin dependencias externas raras."""
from PIL import Image, ImageDraw, ImageFont

SIZES = [16, 32, 48, 128]
OUT = "/root/projects/parafrasea/icons"

FONT_CANDIDATES = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
]


def font(size):
    for path in FONT_CANDIDATES:
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            continue
    return ImageFont.load_default()


def make(size):
    scale = 8  # supersampling para bordes suaves
    s = size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))

    # Fondo con degradado indigo → violeta
    grad = Image.new("RGBA", (s, s))
    gd = ImageDraw.Draw(grad)
    for y in range(s):
        for_x = y / max(s - 1, 1)
        r = int(99 + (139 - 99) * for_x)
        g = int(102 + (92 - 102) * for_x)
        b = int(241 + (246 - 241) * for_x)
        gd.line([(0, y), (s, y)], fill=(r, g, b, 255))

    # Máscara redondeada
    mask = Image.new("L", (s, s), 0)
    md = ImageDraw.Draw(mask)
    md.rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * 0.24), fill=255)
    img.paste(grad, (0, 0), mask)

    # Letra P
    d = ImageDraw.Draw(img)
    f = font(int(s * 0.62))
    bbox = d.textbbox((0, 0), "P", font=f)
    w, h = bbox[2] - bbox[0], bbox[3] - bbox[1]
    d.text(((s - w) / 2 - bbox[0], (s - h) / 2 - bbox[1]), "P", font=f, fill=(255, 255, 255, 255))

    return img.resize((size, size), Image.LANCZOS)


if __name__ == "__main__":
    import os

    os.makedirs(OUT, exist_ok=True)
    for size in SIZES:
        path = f"{OUT}/icon{size}.png"
        make(size).save(path, "PNG")
        print("escrito", path)