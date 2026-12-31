#!/bin/bash
set -e
cd "$(dirname "$0")"
case "$PWD" in
  "$HOME/Downloads"*|"$HOME/Desktop"*|"$HOME/Documents"*)
    echo "Перенесите папку в $HOME/price-updater: из этой папки macOS не даст работать по расписанию."; exit 1;;
esac
python3 -c 'import sys; sys.exit(sys.version_info < (3, 9))' || { echo "Нужен Python 3.9 или новее: https://www.python.org/downloads/"; exit 1; }
python3 -m venv .venv
.venv/bin/pip install -q -r requirements.txt
[ -f config.json ] || cp config.example.json config.json
echo "Готово"
