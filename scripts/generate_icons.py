from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "public" / "assets" / "icons"


def main() -> None:
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for size in (192, 512):
        image = Image.new("RGB", (size, size), "#101b2d")
        draw = ImageDraw.Draw(image)
        scale = size / 512
        draw.rounded_rectangle((0, 0, size - 1, size - 1), radius=round(100 * scale), fill="#101b2d")
        draw.line((302 * scale, 78 * scale, 201 * scale, 382 * scale), fill="#f4f7fb", width=round(36 * scale))
        draw.arc((160 * scale, 360 * scale, 275 * scale, 490 * scale), 190, 315, fill="#37d6b2", width=round(24 * scale))
        draw.ellipse((291 * scale, 69 * scale, 377 * scale, 155 * scale), outline="#37d6b2", width=round(22 * scale))
        draw.arc((342 * scale, 30 * scale, 468 * scale, 171 * scale), 210, 330, fill="#37d6b2", width=round(14 * scale))
        image.save(OUTPUT / f"icon-{size}.png", format="PNG", optimize=True)
        print(f"Generated {OUTPUT / f'icon-{size}.png'}")


if __name__ == "__main__":
    main()
