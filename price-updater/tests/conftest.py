import os

import pytest


@pytest.fixture(autouse=True)
def system_chromium(monkeypatch):
    """TEST_CHROMIUM: путь к Chromium, если браузер Playwright не установлен."""
    path = os.environ.get("TEST_CHROMIUM")
    if path:
        from playwright.sync_api import BrowserType
        real = BrowserType.launch_persistent_context
        monkeypatch.setattr(BrowserType, "launch_persistent_context",
                            lambda self, d, **kw: real(self, d, **{**kw, "executable_path": path}))
