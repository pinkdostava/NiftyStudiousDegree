from pathlib import Path

import fitz

source = Path("attached_assets/Raspored_zaposlenih_oktobar_2026_1793035018453.pdf")
output_dir = Path(".agents/outputs")
output_dir.mkdir(parents=True, exist_ok=True)

document = fitz.open(source)
for index, page in enumerate(document, start=1):
    image = page.get_pixmap(matrix=fitz.Matrix(1.5, 1.5), alpha=False)
    image.save(output_dir / f"october_schedule_page_{index}.png")

print(f"Rendered {document.page_count} pages to {output_dir}")
