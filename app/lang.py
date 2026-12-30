"""Język bieżącego żądania. Aplikacja wysyła go w nagłówku X-Lang, bez nagłówka zostaje polski."""
from contextvars import ContextVar

LANG = ContextVar("lang", default="pl")
# Nazwy zapisane w treningach po polsku, tłumaczone dopiero przy pokazywaniu (to samo robi app.js)
STORED = {"Skakanka": "Jump rope", "Boks": "Boxing", "Interwały": "Intervals", "Wiosła": "Rower", "na stronę": "per side"}
POLISH = {en: pl for pl, en in STORED.items()}


def tr(pl, en):
    return en if LANG.get() == "en" else pl


def shown(v):
    return (STORED if LANG.get() == "en" else POLISH).get(v, v)
