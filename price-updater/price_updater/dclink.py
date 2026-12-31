"""Прайс DC Link: скачивание с портала, чтение и проверки."""
from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path

import openpyxl

WIDTH = 16
HEAD_ROWS = 3
ART, CODE, NAME, CUR, PRICE, RRP, MON = 3, 4, 5, 7, 8, 9, 14
HEADERS = [
    "Тип виробу", "Підтип", "Виробник", "Артикул виробника", "Код DC Link", "Назва товару",
    "Ціна за од.", "Валюта товару", "Ціна UAH", "РРЦ UAH", "Наявність на складах",
    "Гарантія міс.", "Ціна б/г UAH", "Наявність б/г", "Моніторинг РРЦ", "Код УКТ ЗЕД",
]


class PriceError(Exception):
    """Прайс нельзя записывать; текст показывается пользователю."""


@dataclass
class Price:
    date: datetime
    head: list
    items: list


def title_date(title) -> datetime | None:
    m = re.search(r"(\d{2}-\d{2}-\d{4} \d{1,2}:\d{2})", str(title or ""))
    return datetime.strptime(m.group(1), "%d-%m-%Y %H:%M") if m else None


def is_number(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def parse(path: Path) -> Price:
    try:
        wb = openpyxl.load_workbook(path)
    except Exception as e:
        raise PriceError(f"Файл не открывается как Excel: {path.name} ({e})")
    rows = [list(r) for r in wb.worksheets[0].iter_rows(values_only=True)]
    if len(rows) <= HEAD_ROWS:
        raise PriceError("В прайсе нет товаров")
    if any(v not in (None, "") for r in rows for v in r[WIDTH:]):
        raise PriceError(f"В прайсе появились новые колонки (ожидалось {WIDTH})")
    rows = [["" if v is None else v for v in (r + [None] * WIDTH)[:WIDTH]] for r in rows]

    found = [f"{a} {b}".strip() for a, b in zip(rows[1], rows[2])]
    wrong = [f"«{w}» → «{f}»" for w, f in zip(HEADERS, found) if w != f]
    if wrong:
        raise PriceError("Изменились колонки прайса: " + ", ".join(wrong))
    date = title_date(rows[0][0])
    if not date:
        raise PriceError("В первой строке прайса не найдена дата")

    items = [r for r in rows[HEAD_ROWS:] if any(v != "" for v in r)]
    codes = [r[CODE] for r in items]
    if "" in codes or len(set(codes)) != len(codes):
        raise PriceError("Есть товары без кода DC Link или с одинаковым кодом")
    bad = [r[CODE] for r in items if not is_number(r[PRICE]) or r[PRICE] <= 0]
    if bad:
        raise PriceError(f"Нет нормальной цены у {len(bad)} товаров, например код {bad[0]}")
    if any(r[CUR] != "UAH" for r in items):
        raise PriceError("В прайсе появилась валюта, отличная от UAH")
    return Price(date, rows[:HEAD_ROWS], items)


def check_fresh(price: Price, limits: dict, now: datetime | None = None) -> None:
    now = now or datetime.now()
    if now - price.date > timedelta(hours=limits["max_age_hours"]):
        raise PriceError(f"Прайс устарел: он от {price.date:%d-%m-%Y %H:%M}")
    if len(price.items) < limits["min_rows"]:
        raise PriceError(f"Слишком мало товаров: {len(price.items)}")


def download(url: str, login: str, password: str, data: Path, channel: str | None,
             timeout: int = 60_000) -> Path:
    """Входит на портал и нажимает «Прайс» в невидимом браузере со своим профилем."""
    from playwright.sync_api import Error, sync_playwright

    out = data / "downloads" / f"dclink-{datetime.now():%Y%m%d-%H%M%S}.xlsx"
    out.parent.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(
            str(data / "browser-dclink"), channel=channel, headless=True,
            accept_downloads=True, viewport={"width": 1440, "height": 900})
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        page.set_default_timeout(timeout)
        try:
            page.goto(url)
            pwd = page.locator("input[type=password]:visible")
            link = page.get_by_text("Прайс", exact=True).locator("visible=true")
            pwd.or_(link).first.wait_for()
            if pwd.count():
                page.locator("input:visible:not([type=password]):not([type=checkbox])"
                             ":not([type=hidden])").first.fill(login)
                pwd.first.fill(password)
                page.get_by_text(re.compile(r"^\s*Увійти")).locator("visible=true").first.click()
                try:
                    link.first.wait_for()
                except Error:
                    raise PriceError("Не удалось войти на портал: проверьте логин и пароль "
                                     "или войдите вручную и посмотрите, не просит ли сайт чего-то ещё")
            with page.expect_download() as d:
                link.first.click()
            d.value.save_as(out)
        except (Error, PriceError) as e:
            shot = data / "dclink-error.png"
            try:
                page.screenshot(path=str(shot))
            except Error:
                pass
            if isinstance(e, PriceError):
                raise
            raise PriceError(f"Портал не отдал прайс (снимок страницы: {shot}): "
                             f"{str(e).splitlines()[0]}")
        finally:
            ctx.close()
    return out
