from __future__ import annotations

import argparse
import fcntl
import getpass
import json
import os
import plistlib
import subprocess
import sys
import traceback
from datetime import datetime, timedelta
from pathlib import Path

from . import dclink, update
from .dclink import PriceError
from .sheets import Sheets, SheetsError

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
STATE = DATA / "state.json"
SERVICE = "price-updater-dclink"
LABEL = "local.price-updater"
PLIST = Path.home() / "Library/LaunchAgents" / f"{LABEL}.plist"


def notify(title: str, text: str) -> None:
    if sys.platform == "darwin":
        subprocess.run(["osascript", "-e", "on run a", "-e",
                        "display notification (item 2 of a) with title (item 1 of a)",
                        "-e", "end run", title, text[:200]], check=False)


def last_due(schedule: list, now: datetime) -> datetime:
    """Последний плановый запуск, который уже должен был состояться."""
    slots = [datetime.combine(now.date() - timedelta(days=d), datetime.strptime(t, "%H:%M").time())
             for t in schedule for d in (0, 1)]
    return max(s for s in slots if s <= now)


def is_due(schedule: list, now: datetime) -> bool:
    if not STATE.exists():
        return True
    return datetime.fromisoformat(json.loads(STATE.read_text())["last_success"]) < last_due(schedule, now)


def credentials() -> tuple:
    import keyring
    login = keyring.get_password(SERVICE, "login")
    password = keyring.get_password(SERVICE, "password")
    if not (login and password):
        raise PriceError("Не сохранён вход DC Link, выполните команду login")
    return login, password


def cmd_run(args, cfg) -> int:
    if args.if_due and not is_due(cfg["schedule"], datetime.now()):
        return 0
    c = cfg["dclink"]
    report, failed = [f"DC Link, запуск {datetime.now():%d-%m-%Y %H:%M}"], False
    try:
        path = Path(args.file).expanduser() if args.file else dclink.download(
            c["url"], *credentials(), DATA, c.get("browser_channel"))
        price = dclink.parse(path)
        report.append(f"Прайс от {price.date:%d-%m-%Y %H:%M}, товаров {len(price.items)}")
        dclink.check_fresh(price, c["limits"])
        sheets = Sheets.from_key(ROOT / "service-account.json")
        targets = c["targets"]
        if args.copy:
            targets = [{**targets[0], "name": "Копия для проверки", "spreadsheet_id": args.copy}]
        for t in targets:
            report.append(f"\n== {t['name']}")
            try:
                report += update.run_target(sheets, t, price, c["limits"], DATA, args.write, args.force)
            except (PriceError, SheetsError) as e:
                failed = True
                report.append(f"ОШИБКА: {e}")
    except (PriceError, SheetsError) as e:
        failed = True
        report.append(f"ОШИБКА: {e}")
    except Exception:
        failed = True
        report.append("ОШИБКА программы:\n" + traceback.format_exc())

    text = "\n".join(report)
    print(text)
    folder = DATA / "reports"
    folder.mkdir(parents=True, exist_ok=True)
    out = folder / f"{datetime.now():%Y%m%d-%H%M%S}.txt"
    out.write_text(text, encoding="utf-8")
    for d, mask in ((folder, "*.txt"), (DATA / "downloads", "*.xlsx")):
        for old in sorted(d.glob(mask))[:-60]:
            old.unlink()
    if args.write and not failed and not args.copy:
        STATE.write_text(json.dumps({"last_success": datetime.now().isoformat()}))
    if failed:
        notify("Прайс DC Link НЕ обновлён", f"Подробности: {out}")
    elif args.write:
        notify("Прайс DC Link обновлён", report[1])
    return int(failed)


def cmd_login(args, cfg) -> int:
    import keyring
    keyring.set_password(SERVICE, "login", input("Логин DC Link: ").strip())
    keyring.set_password(SERVICE, "password", getpass.getpass("Пароль (не отображается): "))
    print("Сохранено в Связке ключей")
    return 0


def cmd_restore(args, cfg) -> int:
    if not args.backup:
        for p in sorted((DATA / "backups").glob("*/*.json.gz")):
            print(p)
        return 0
    print(update.restore(Sheets.from_key(ROOT / "service-account.json"), Path(args.backup)))
    return 0


def plist(schedule: list) -> dict:
    times = [datetime.strptime(t, "%H:%M") for t in schedule]
    return {"Label": LABEL, "WorkingDirectory": str(ROOT), "RunAtLoad": True,
            "ProgramArguments": [sys.executable, "-m", "price_updater", "run", "--write", "--if-due"],
            "StartCalendarInterval": [{"Hour": t.hour, "Minute": t.minute} for t in times],
            "ProcessType": "Background", "LowPriorityIO": True, "Nice": 10,
            "StandardOutPath": str(DATA / "launchd.log"), "StandardErrorPath": str(DATA / "launchd.log")}


def cmd_schedule(args, cfg) -> int:
    domain = f"gui/{os.getuid()}"
    subprocess.run(["launchctl", "bootout", f"{domain}/{LABEL}"], check=False, capture_output=True)
    if args.state == "off":
        PLIST.unlink(missing_ok=True)
        print("Расписание выключено")
        return 0
    PLIST.parent.mkdir(parents=True, exist_ok=True)
    PLIST.write_bytes(plistlib.dumps(plist(cfg["schedule"])))
    subprocess.run(["launchctl", "bootstrap", domain, str(PLIST)], check=True)
    print("Расписание включено:", ", ".join(cfg["schedule"]))
    return 0


def main() -> int:
    p = argparse.ArgumentParser(prog="price_updater")
    sub = p.add_subparsers(required=True)
    r = sub.add_parser("run", help="обновить прайс (без --write только показывает изменения)")
    r.add_argument("--write", action="store_true", help="записать в таблицы")
    r.add_argument("--file", help="взять готовый файл вместо скачивания")
    r.add_argument("--force", action="store_true", help="записать, несмотря на резкие изменения")
    r.add_argument("--copy", metavar="ID", help="работать только с копией первой таблицы")
    r.add_argument("--if-due", action="store_true", help=argparse.SUPPRESS)
    r.set_defaults(fn=cmd_run)
    sub.add_parser("login", help="сохранить вход DC Link").set_defaults(fn=cmd_login)
    s = sub.add_parser("restore", help="вернуть прежний лист из копии")
    s.add_argument("backup", nargs="?")
    s.set_defaults(fn=cmd_restore)
    t = sub.add_parser("schedule", help="расписание")
    t.add_argument("state", choices=["on", "off"])
    t.set_defaults(fn=cmd_schedule)
    args = p.parse_args()

    os.umask(0o077)
    DATA.mkdir(exist_ok=True)
    cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
    with open(DATA / "lock", "w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print("Обновление уже идёт")
            return 1
        try:
            return args.fn(args, cfg)
        except (PriceError, SheetsError) as e:
            print("ОШИБКА:", e)
            return 1


if __name__ == "__main__":
    sys.exit(main())
