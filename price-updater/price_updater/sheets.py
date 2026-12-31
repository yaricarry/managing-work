"""Минимальный клиент Google Sheets API."""
from __future__ import annotations

import time
from pathlib import Path
from urllib.parse import quote

API = "https://sheets.googleapis.com/v4/spreadsheets"


class SheetsError(Exception):
    pass


def quoted(sheet: str) -> str:
    return "'" + sheet.replace("'", "''") + "'"


class Sheets:
    def __init__(self, session):
        self.session = session

    @classmethod
    def from_key(cls, key: Path) -> "Sheets":
        from google.auth.transport.requests import AuthorizedSession
        from google.oauth2.service_account import Credentials
        if not key.exists():
            raise SheetsError(f"Нет файла доступа Google: {key}")
        return cls(AuthorizedSession(Credentials.from_service_account_file(
            str(key), scopes=["https://www.googleapis.com/auth/spreadsheets"])))

    def _call(self, method: str, url: str, **kw) -> dict:
        import requests
        for attempt in range(4):
            last = attempt == 3
            try:
                r = self.session.request(method, url, timeout=180, **kw)
            except requests.RequestException as e:
                if last:
                    raise SheetsError(f"Нет связи с Google: {e}")
            else:
                if r.status_code < 400:
                    return r.json()
                if last or (r.status_code != 429 and r.status_code < 500):
                    hint = {403: "нет доступа, добавьте служебный аккаунт редактором",
                            404: "таблица не найдена"}.get(r.status_code, "")
                    raise SheetsError(f"Google ответил {r.status_code}. {hint} {r.text[:300]}")
            time.sleep(2 ** attempt * 2)
        raise AssertionError

    def props(self, sid: str, sheet: str) -> dict:
        res = self._call("GET", f"{API}/{sid}", params={"fields": "sheets.properties"})
        for s in res["sheets"]:
            if s["properties"]["title"] == sheet:
                return s["properties"]
        raise SheetsError(f"В таблице нет листа «{sheet}»")

    def read(self, sid: str, rng: str) -> list:
        res = self._call("GET", f"{API}/{sid}/values/{quote(rng, safe='')}",
                         params={"valueRenderOption": "UNFORMATTED_VALUE"})
        return res.get("values", [])

    def write(self, sid: str, rng: str, rows: list) -> None:
        """RAW: значения не превращаются в формулы, числа или даты. "" очищает ячейку."""
        self._call("PUT", f"{API}/{sid}/values/{quote(rng, safe='')}",
                   params={"valueInputOption": "RAW"},
                   json={"range": rng, "majorDimension": "ROWS", "values": rows})

    def batch(self, sid: str, requests_: list) -> None:
        self._call("POST", f"{API}/{sid}:batchUpdate", json={"requests": requests_})
