import json
import re
from pathlib import Path

import fitz

SOURCE = Path("attached_assets/Raspored_zaposlenih_oktobar_2026_1793035018453.pdf")
OUTPUT = Path(".agents/outputs/october_schedule_import.json")

EMPLOYEES = [
    "Dragana K", "Stojanovic", "Stojna", "Magdalena", "Kristijan", "Miljan",
    "Darko", "Vanja", "Nenad", "Ivana S", "Milan", "Jakov", "Dragana",
    "Filip", "David", "Nevena", "Mihajlo", "Ognjen", "Helen", "Goca",
    "Fatima", "Ratka", "Gariga", "Dubravka", "Elizabeta", "Maja", "Zana",
    "Djina",
]
EMPLOYEES.sort(key=len, reverse=True)
SECTORS = {
    "Roštilj": "Roštilj",
    "Ložač": "Ložači",
    "Čišćenje lokala": "Čišćenje lokala",
    "Konobari": "Konobari",
    "Kuhinja": "Kuhinja",
    "Pekara": "Pekara",
    "Proizvodnja": "Proizvodnja",
}


def parse_days(value: str) -> list[int]:
    value = value.replace(".", " ")
    result: set[int] = set()
    for part in re.split(r"[,;]", value):
        part = part.strip()
        if not part:
            continue
        match = re.fullmatch(r"(\d{1,2})(?:\s*[–-]\s*(\d{1,2}))?", part)
        if not match:
            continue
        first = int(match.group(1))
        last = int(match.group(2) or first)
        if 1 <= first <= last <= 31:
            result.update(range(first, last + 1))
    return sorted(result)


doc = fitz.open(SOURCE)
text = "\n".join(page.get_text("text", sort=True) for page in doc)
lines = [line.rstrip() for line in text.splitlines()]

records: list[dict] = []
current_sector = None
current_employee = None
current_lines: list[str] = []
warnings: list[str] = []


def finish_record() -> None:
    if current_employee and current_sector:
        records.append({
            "employee": current_employee,
            "sector": current_sector,
            "text": " ".join(line.strip() for line in current_lines),
        })


for line in lines:
    section = re.match(r"^\s*\d+\.\s+(.+?)\s+\(\d+\s+zaposlenih\)", line)
    if section:
        finish_record()
        current_employee = None
        current_lines = []
        label = section.group(1).strip()
        current_sector = SECTORS.get(label)
        if not current_sector:
            warnings.append(f"Nepoznat sektor u PDF-u: {label}")
        continue

    if not current_sector:
        continue

    candidate = None
    stripped = line.strip()
    for name in EMPLOYEES:
        if stripped.startswith(name) and re.match(
            rf"^{re.escape(name)}\s{{2,}}", stripped
        ):
            candidate = name
            break

    if candidate:
        finish_record()
        current_employee = candidate
        current_lines = [stripped[len(candidate):].strip()]
    elif current_employee:
        current_lines.append(stripped)

finish_record()

assignments: list[dict] = []
for record in records:
    content = record["text"]
    name = record["employee"]
    sector = record["sector"]

    for match in re.finditer(
        r"(\d{1,2}:\d{2})\s*[–-]\s*(\d{1,2}:\d{2})\s*:\s*([^;.\n]+)",
        content,
    ):
        start, end, day_list = match.groups()
        for day in parse_days(day_list):
            assignments.append({
                "employee": name,
                "sector": sector,
                "date": f"2026-10-{day:02d}",
                "category": "work",
                "start": start,
                "end": end,
            })

    for match in re.finditer(r"Slobodno\s*:\s*([^.]*(?:\.(?!\s*\d))?)", content, re.I):
        for day in parse_days(match.group(1)):
            assignments.append({
                "employee": name,
                "sector": sector,
                "date": f"2026-10-{day:02d}",
                "category": "off",
                "start": "00:00",
                "end": "00:00",
            })

    for match in re.finditer(r"Bolovanje\s*:\s*([^.;]+)", content, re.I):
        for day in parse_days(match.group(1)):
            assignments.append({
                "employee": name,
                "sector": sector,
                "date": f"2026-10-{day:02d}",
                "category": "sick",
                "start": "00:00",
                "end": "00:00",
            })

    for match in re.finditer(r"(\d{1,2})\.\s*oktobar\s*:\s*slava", content, re.I):
        day = int(match.group(1))
        if 1 <= day <= 31:
            assignments.append({
                "employee": name,
                "sector": sector,
                "date": f"2026-10-{day:02d}",
                "category": "slava",
                "start": "00:00",
                "end": "00:00",
            })

    if re.search(r"\bdo\s+01:00\b", content, re.I):
        warnings.append(f"Vreme početka nije navedeno: {name}, {sector}, 2026-10-19")

OUTPUT.parent.mkdir(parents=True, exist_ok=True)
OUTPUT.write_text(
    json.dumps({"records": records, "assignments": assignments, "warnings": warnings}, ensure_ascii=False, indent=2),
    encoding="utf-8",
)

counts: dict[str, int] = {}
for item in assignments:
    counts[item["category"]] = counts.get(item["category"], 0) + 1

print(json.dumps({
    "records": len(records),
    "assignments": len(assignments),
    "by_category": counts,
    "by_sector": {
        sector: sum(1 for item in assignments if item["sector"] == sector)
        for sector in SECTORS.values()
    },
    "warnings": warnings,
    "json": str(OUTPUT),
}, ensure_ascii=False, indent=2))
