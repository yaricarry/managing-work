"""Сравнение прайса с листом, резервная копия, запись и проверка."""
from __future__ import annotations

import gzip
import json
from datetime import datetime
from pathlib import Path

from .dclink import (ART, CODE, HEAD_ROWS, MON, NAME, PRICE, RRP, WIDTH, Price, PriceError,
                     is_number, title_date)
from .sheets import Sheets, SheetsError, quoted

GREEN = {"red": 0.6, "green": 1, "blue": 0.6}
YELLOW = {"red": 1, "green": 1, "blue": 0.6}


def pad(rows: list) -> list:
    return [(list(r) + [""] * WIDTH)[:WIDTH] for r in rows]


def fix_article(v, texts: set, numbers: set):
    """Формулы Google различают 123 и "123", поэтому тип берём такой, как в каталоге."""
    s = str(v).strip()
    if not (s.isascii() and s.isdigit()):
        return v
    if s in texts:
        return s
    if int(s) in numbers:
        return int(s)
    return s if len(s) >= 12 else v


def build(price: Price, catalog: list) -> list:
    cells = [c for r in catalog for c in r]
    texts = {c.strip() for c in cells if isinstance(c, str)}
    numbers = {int(c) for c in cells if is_number(c) and c == int(c)}
    items = [list(r) for r in price.items]
    for r in items:
        r[ART] = fix_article(r[ART], texts, numbers)
    return [list(r) for r in price.head] + items


def compare(old: list, price: Price, limits: dict) -> tuple:
    """Возвращает (отчёт, причины остановки)."""
    before = {r[CODE]: r for r in old[HEAD_ROWS:] if r[CODE] != ""}
    after = {r[CODE]: r for r in price.items}
    common = [c for c in after if c in before and is_number(before[c][PRICE]) and before[c][PRICE] > 0]
    changed = [c for c in common if before[c][PRICE] != after[c][PRICE]]
    jump = lambda c: after[c][PRICE] / before[c][PRICE] - 1
    jumps = sorted((c for c in changed if abs(jump(c)) > limits["jump"]), key=lambda c: -abs(jump(c)))
    added = [c for c in after if c not in before]
    gone = [c for c in before if c not in after]
    low = [r for r in price.items if is_number(r[RRP]) and r[RRP] < r[PRICE]]

    stop = []
    old_date = title_date(old[0][0]) if old else None
    if old_date and price.date < old_date:
        stop.append(f"в таблице прайс новее ({old_date:%d-%m-%Y %H:%M})")
    if before and len(after) < len(before) * (1 - limits["max_row_drop"]):
        stop.append(f"товаров стало намного меньше: {len(before)} → {len(after)}")
    if before and not common:
        stop.append("ни один код товара не совпал со старым прайсом")
    if common and len(jumps) > len(common) * limits["max_jump_share"]:
        stop.append(f"резко изменились цены у {len(jumps)} товаров из {len(common)}")

    name = lambda r: f"{r[CODE]} {str(r[NAME])[:70]}"
    lines = [f"Товаров: {len(before)} → {len(after)}", f"Новых: {len(added)}, пропало: {len(gone)}",
             f"Цена изменилась: {len(changed)}, из них больше чем на {limits['jump']:.0%}: {len(jumps)}"]
    lines += [f"  {jump(c):+.0%}  {before[c][PRICE]} → {after[c][PRICE]}  {name(after[c])}" for c in jumps[:50]]
    lines.append(f"РРЦ ниже закупочной цены: {len(low)}")
    lines += [f"  {r[PRICE]} / РРЦ {r[RRP]}  {name(r)}" for r in low[:50]]
    lines.append(f"Без РРЦ: {sum(r[RRP] == '' for r in price.items)}")
    return lines, stop


def save_backup(folder: Path, target: dict, rows: list) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{datetime.now():%Y%m%d-%H%M%S-%f}.json.gz"
    with gzip.open(path, "wt", encoding="utf-8") as f:
        json.dump({"spreadsheet_id": target["spreadsheet_id"], "sheet": target["sheet"],
                   "name": target["name"], "rows": rows}, f, ensure_ascii=False)
    for old in sorted(folder.glob("*.json.gz"))[:-60]:
        old.unlink()
    return path


def colors(sheet_id: int, rows: list, total: int) -> list:
    """Цвета из исходного прайса: жёлтые цены, зелёная РРЦ там, где стоит «+»."""
    rng = lambda a, b, c, d: {"sheetId": sheet_id, "startRowIndex": a, "endRowIndex": b,
                              "startColumnIndex": c, "endColumnIndex": d}
    fmt = lambda c: {"userEnteredFormat": {"backgroundColorStyle": {"rgbColor": c}}} if c else {}
    field = "userEnteredFormat.backgroundColorStyle"
    paint = [{"values": [fmt(GREEN if r[MON] == "+" else None)]} for r in rows[HEAD_ROWS:]]
    res = [{"repeatCell": {"range": rng(HEAD_ROWS, len(rows), 6, 8), "cell": fmt(YELLOW), "fields": field}},
           {"updateCells": {"range": rng(HEAD_ROWS, total, 9, 10), "rows": paint, "fields": field}}]
    if total > len(rows):
        res.append({"repeatCell": {"range": rng(len(rows), total, 6, 8), "cell": {}, "fields": field}})
    return res


def put(sheets: Sheets, target: dict, rows: list, old_len: int) -> list:
    """Одна операция записи: лист ни на миг не остаётся пустым. Возвращает предупреждения."""
    sid, sheet = target["spreadsheet_id"], target["sheet"]
    props = sheets.props(sid, sheet)
    total = max(len(rows), old_len)
    have = props["gridProperties"]["rowCount"]
    if have < total:
        sheets.batch(sid, [{"appendDimension": {"sheetId": props["sheetId"], "dimension": "ROWS",
                                                "length": total - have}}])
    full = rows + [[""] * WIDTH for _ in range(total - len(rows))]
    sheets.write(sid, f"{quoted(sheet)}!A1:P{total}", full)

    got = pad(sheets.read(sid, f"{quoted(sheet)}!A1:P"))
    while got and not any(v != "" for v in got[-1]):
        got.pop()
    if got != rows:
        bad = next((i for i, (a, b) in enumerate(zip(got, rows)) if a != b), min(len(got), len(rows)))
        raise SheetsError(f"После записи лист отличается от прайса, начиная со строки {bad + 1}")
    try:
        sheets.batch(sid, colors(props["sheetId"], rows, total))
    except SheetsError as e:
        return [f"Данные записаны, но цвета ячеек не обновились: {e}"]
    return []


def run_target(sheets: Sheets, target: dict, price: Price, limits: dict, data: Path,
               write: bool, force: bool = False) -> list:
    sid = target["spreadsheet_id"]
    old = pad(sheets.read(sid, f"{quoted(target['sheet'])}!A1:P"))
    catalog = sheets.read(sid, target["catalog"]) if target.get("catalog") else []
    rows = build(price, catalog)
    if old == rows:
        return ["Уже актуально, запись не нужна"]
    lines, stop = compare(old, price, limits)
    if stop and not force:
        raise PriceError("Остановлено: " + "; ".join(stop) + "\n" + "\n".join(lines))
    if not write:
        return ["ПРОБНЫЙ РЕЖИМ, в таблицу ничего не записано"] + lines
    path = save_backup(data / "backups" / sid, target, old)
    lines.append(f"Копия прежнего листа: {path}")
    return ["ЗАПИСАНО и проверено"] + put(sheets, target, rows, len(old)) + lines


def restore(sheets: Sheets, path: Path) -> str:
    with gzip.open(path, "rt", encoding="utf-8") as f:
        b = json.load(f)
    rows = pad(b["rows"])
    for r in rows[HEAD_ROWS:]:
        if str(r[MON]).startswith("#"):   # старая ручная вставка: «+» превращался в #ERROR!
            r[MON] = "+"
    if not rows:
        raise PriceError("Копия пустая")
    now = sheets.read(b["spreadsheet_id"], f"{quoted(b['sheet'])}!A1:P")
    put(sheets, b, rows, len(now))
    return f"Восстановлено: {b['name']}, лист «{b['sheet']}»"
