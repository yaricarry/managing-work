import http.server
import json
import re
import threading
from datetime import datetime, timedelta
from urllib.parse import unquote

import openpyxl
import pytest

from price_updater import __main__ as cli, dclink, update
from price_updater.dclink import PriceError
from price_updater.sheets import Sheets, SheetsError

LIMITS = {"max_age_hours": 24, "min_rows": 1, "max_row_drop": 0.3, "jump": 0.2, "max_jump_share": 0.1}
TARGET = {"name": "T", "spreadsheet_id": "sid", "sheet": "S", "catalog": "CAT!C3:D"}
NOW = datetime(2030, 1, 2, 12, 0)


def item(code, art="A-1", price=100.5, rrp=150, mon="+"):
    return ["Тип", "Під", "B", art, code, f"Товар {code}", price, "UAH", price, rrp, "*", 12, price, "*", mon, 8471]


def xlsx(path, items, date=NOW, headers=None):
    ws = openpyxl.Workbook().active
    ws.append([f"Товари, станом на {date:%d-%m-%Y %H:%M} | склади"])
    top = [h.split(" ", 1) if h not in ("Тип виробу", "Назва товару") else [h] for h in headers or dclink.HEADERS]
    ws.append([t[0] for t in top])
    ws.append([t[1] if len(t) > 1 else None for t in top])
    for i in items:
        ws.append(i)
    ws.parent.save(path)
    return path


class Fake:
    """Google Sheets в памяти, на уровне HTTP."""
    def __init__(self, rows, catalog=(), row_count=50):
        self.rows, self.catalog, self.row_count = [list(r) for r in rows], list(catalog), row_count
        self.puts, self.batches, self.corrupt = 0, [], False

    def request(self, method, url, params=None, json=None, timeout=None):
        body = {}
        if method == "PUT":
            assert params["valueInputOption"] == "RAW"
            self.puts += 1
            n = int(re.search(r"P(\d+)$", unquote(url)).group(1))
            assert len(json["values"]) == n <= self.row_count
            self.rows = [list(r) for r in json["values"]] + self.rows[n:]
            if self.corrupt:
                self.rows[4][8] = 1
        elif method == "POST":
            self.batches.append(json["requests"])
            for r in json["requests"]:
                if "appendDimension" in r:
                    self.row_count += r["appendDimension"]["length"]
        elif "/values/" in url:
            rows = self.catalog if "CAT" in url else self.rows
            rows = [list(r) for r in rows]
            for r in rows:
                while r and r[-1] == "":
                    r.pop()
            while rows and not rows[-1]:
                rows.pop()
            body = {"values": rows} if rows else {}
        else:
            body = {"sheets": [{"properties": {"title": "S", "sheetId": 7, "gridProperties": {"rowCount": self.row_count}}}]}
        return type("R", (), {"status_code": 200, "json": lambda s: body, "text": ""})()


def old_sheet(items):
    return [["станом на 01-01-2030 10:00"], [], []] + items


def go(fake, price, tmp, **kw):
    return "\n".join(update.run_target(Sheets(fake), TARGET, price, LIMITS, tmp, **{"write": True, **kw}))


def test_write_shrinks_verifies_and_restores(tmp_path):
    price = dclink.parse(xlsx(tmp_path / "p.xlsx", [item(1), item(2, mon=None)]))
    before = old_sheet([item(1, price=100, mon="#ERROR!"), item(2, price=100.5)] )
    before.append(item(3) [:])
    fake = Fake(before)
    lim = {**LIMITS, "max_row_drop": 0.5}
    out = "\n".join(update.run_target(Sheets(fake), TARGET, price, lim, tmp_path, True))
    assert "ЗАПИСАНО" in out and "пропало: 1" in out and fake.puts == 1
    assert fake.rows[3][14] == "+" and fake.rows[5] == [""] * 16
    paint = fake.batches[-1][1]["updateCells"]["rows"]
    assert paint[0]["values"][0] and not paint[1]["values"][0]
    backup = next((tmp_path / "backups").glob("*/*.gz"))
    update.restore(Sheets(fake), backup)
    assert fake.rows[3][8] == 100 and fake.rows[3][14] == "+" and fake.rows[5][4] == 3


def test_dry_run_and_same_do_not_write(tmp_path):
    price = dclink.parse(xlsx(tmp_path / "p.xlsx", [item(1)]))
    fake = Fake(old_sheet([item(1, price=99)]))
    assert "ПРОБНЫЙ" in go(fake, price, tmp_path, write=False) and fake.puts == 0
    go(fake, price, tmp_path)
    assert "Уже актуально" in go(fake, price, tmp_path) and fake.puts == 1


def test_grows_grid(tmp_path):
    price = dclink.parse(xlsx(tmp_path / "p.xlsx", [item(i) for i in range(1, 9)]))
    fake = Fake([], row_count=5)
    go(fake, price, tmp_path)
    assert fake.row_count == 11 and len(fake.rows) == 11


def test_bad_write_detected(tmp_path):
    fake = Fake([])
    fake.corrupt = True
    with pytest.raises(SheetsError, match="строки 5"):
        go(fake, dclink.parse(xlsx(tmp_path / "p.xlsx", [item(1), item(2)])), tmp_path)


@pytest.mark.parametrize("old,why", [
    ([item(1, price=50)], "резко"), ([item(i) for i in range(1, 9)], "меньше"), ([item(77)], "ни один")])
def test_stops(tmp_path, old, why):
    price = dclink.parse(xlsx(tmp_path / "p.xlsx", [item(1)]))
    fake = Fake(old_sheet(old))
    with pytest.raises(PriceError, match=why):
        go(fake, price, tmp_path)
    assert fake.puts == 0
    go(fake, price, tmp_path, force=True)
    assert fake.puts == 1


def test_older_price_stops(tmp_path):
    price = dclink.parse(xlsx(tmp_path / "p.xlsx", [item(1)], date=datetime(2029, 1, 1)))
    with pytest.raises(PriceError, match="новее"):
        go(Fake(old_sheet([item(1, price=99)])), price, tmp_path)


def test_articles_follow_catalog():
    f = lambda v: update.fix_article(v, {"0601", "555"}, {777, 602})
    assert [f(v) for v in ("0601", 555, "777", "0602", 3663792035918, 42, "AB1")] == \
        ["0601", "555", 777, 602, "3663792035918", 42, "AB1"]


def test_parse_rejects(tmp_path):
    p = tmp_path / "p.xlsx"
    h = dclink.HEADERS[:]
    h[8], h[9] = h[9], h[8]
    for kw, why in [({"items": [item(1)], "headers": h}, "колонки"), ({"items": [item(1), item(1)]}, "кодом"),
                    ({"items": [item(1, price=0)]}, "цены"), ({"items": [item(1) + ["x"]]}, "новые колонки")]:
        with pytest.raises(PriceError, match=why):
            dclink.parse(xlsx(p, **kw))
    p.write_text("<html>")
    with pytest.raises(PriceError, match="не открывается"):
        dclink.parse(p)
    with pytest.raises(PriceError, match="устарел"):
        dclink.check_fresh(dclink.parse(xlsx(p, [item(1)])), LIMITS, NOW + timedelta(days=2))


def test_due(tmp_path, monkeypatch):
    monkeypatch.setattr(cli, "STATE", tmp_path / "s.json")
    assert cli.is_due(["09:10"], NOW)
    cli.STATE.write_text(json.dumps({"last_success": "2030-01-02T09:11:00"}))
    assert not cli.is_due(["09:10"], NOW)
    assert cli.is_due(["09:10"], NOW + timedelta(days=1))
    assert not cli.is_due(["09:10"], datetime(2030, 1, 3, 8, 0))


class Portal(http.server.BaseHTTPRequestHandler):
    xlsx = b""

    def log_message(self, *a):
        pass

    def do_GET(self):
        ok = "s=1" in (self.headers.get("Cookie") or "")
        self.send_response(200)
        if self.path == "/price":
            self.send_header("Content-Disposition", "attachment; filename=client.xlsx")
            self.end_headers()
            return self.wfile.write(self.xlsx)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        page = "<a href='/price'><span>Прайс</span></a>" if ok else (
            "<input name=l><input type=password><button onclick=\"if(document.querySelector('[type=password]').value=='pw'"
            "&&document.querySelector('[name=l]').value=='me'){document.cookie='s=1';location='/'}\">Увійти &gt;</button>")
        self.wfile.write(f"<body>{page}</body>".encode())


def test_download(tmp_path):
    Portal.xlsx = xlsx(tmp_path / "src.xlsx", [item(1)]).read_bytes()
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Portal)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{srv.server_port}"
    with pytest.raises(PriceError, match="войти"):
        dclink.download(url, "me", "bad", tmp_path / "a", None, timeout=3000)
    assert (tmp_path / "a/dclink-error.png").exists()
    for _ in range(2):  # со входом и затем с сохранённым сеансом либо повторным входом
        assert len(dclink.parse(dclink.download(url, "me", "pw", tmp_path / "b", None)).items) == 1
    srv.shutdown()
