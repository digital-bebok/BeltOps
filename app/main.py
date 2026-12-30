"""Dziennik treningowy: serwer. Jeden użytkownik, jedno hasło, jeden plik SQLite."""
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import sqlite3
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool

from .exporter import build_xlsx
from .importer import ImportError_, parse_history, parse_workbook
from .lang import LANG, tr

DATA = Path(os.environ.get("DATA_DIR", "/data"))
SEED = Path(os.environ.get("SEED_FILE", "/srv/seed/plan.xlsx"))
STATIC = Path(__file__).parent / "static"
SESSION_DAYS = 180
KINDS = {"plan", "session", "activity", "weight", "settings", "history"}
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
PIN = re.compile(r"[0-9]{4}")
VERSION = int(re.search(r"dad-(\d+)", (STATIC / "sw.js").read_text(encoding="utf-8")).group(1))
MAX_BODY = 20 * 1024 * 1024
BIG = 2**53  # największa liczba całkowita, którą JavaScript trzyma dokładnie
lock = threading.Lock()
log = logging.getLogger("uvicorn.error")


def connect():
    db = sqlite3.connect(DATA / "dziennik.db", check_same_thread=False, isolation_level=None)
    db.execute("PRAGMA journal_mode=WAL")
    db.executescript("""
        CREATE TABLE IF NOT EXISTS docs(id TEXT PRIMARY KEY, kind TEXT NOT NULL, rev INTEGER NOT NULL,
            updated INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS docs_rev ON docs(rev);
        CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS logins(token TEXT PRIMARY KEY, expires INTEGER NOT NULL);
    """)
    return db


def meta(k, default=None):
    row = db.execute("SELECT v FROM meta WHERE k=?", (k,)).fetchone()
    return row[0] if row else default


def set_meta(k, v):
    db.execute("INSERT INTO meta VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", (k, str(v)))


def next_rev():
    r = int(meta("rev", 0)) + 1
    set_meta("rev", r)
    return r


def put(id_, kind, data, updated, deleted=False):
    db.execute("INSERT INTO docs VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET kind=excluded.kind, rev=excluded.rev,"
               "updated=excluded.updated, deleted=excluded.deleted, data=excluded.data",
               (id_, kind, next_rev(), updated, int(deleted), json.dumps(data, ensure_ascii=False)))


def seed():
    """Pierwsze uruchomienie: plan z ostatniego arkusza, dawne wyniki i waga startowa."""
    if meta("seeded"):
        return
    settings = {"rope": {"sets": 4, "sec": 45, "rest": 45},
                "bar": 20, "gymMet": 3.5, "activePlan": None, "week": {}}
    db.execute("BEGIN")
    try:
        if SEED.exists():
            try:
                wb, sheets = parse_workbook(SEED.read_bytes())
                old = parse_history(wb)[0]
            except Exception:  # zły plik startowy nie może zablokować aplikacji
                log.exception("Nie udało się wczytać %s, start bez planu", SEED)
                sheets, old = [], []
            if sheets:
                last = sheets[-1]
                pid = "plan-" + hashlib.sha1(last["name"].encode()).hexdigest()[:10]
                put(pid, "plan", last, 1)
                settings["activePlan"] = pid
            for i, h in enumerate(old):
                put(f"hist-{i}", "history", h, 1)
        if os.environ.get("SEED_WEIGHT_KG"):
            put("weight-start", "weight", {"date": os.environ.get("SEED_WEIGHT_DATE") or time.strftime("%Y-%m-%d"),
                                           "kg": float(os.environ["SEED_WEIGHT_KG"])}, 1)
        put("settings", "settings", settings, 1)
        set_meta("seeded", 1)
        db.execute("COMMIT")
    except Exception:
        db.execute("ROLLBACK")
        raise


def backup():
    """Codzienna kopia bazy w wolumenie, ostatnie 14 dni."""
    d = DATA / "kopie"
    d.mkdir(exist_ok=True)
    target = d / f"dziennik-{time.strftime('%Y-%m-%d')}.db"
    if target.exists():
        return
    part = target.with_suffix(".part")
    with lock:
        out = sqlite3.connect(part)
        try:
            db.backup(out)
        finally:
            out.close()
    part.replace(target)
    for old in sorted(d.glob("dziennik-*.db"))[:-14]:
        old.unlink()


def hash_password(pw, salt=None):
    salt = salt or secrets.token_bytes(16)
    h = hashlib.scrypt(pw.encode(), salt=salt, n=2**15, r=8, p=1, maxmem=64 * 1024 * 1024)
    return salt.hex() + ":" + h.hex()


def check_password(pw, stored):
    return hmac.compare_digest(hash_password(pw, bytes.fromhex(stored.split(":")[0])), stored)


db = None


@asynccontextmanager
async def lifespan(_):
    global db
    DATA.mkdir(parents=True, exist_ok=True)
    db = connect()
    seed()
    yield
    db.close()


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.middleware("http")
async def guard(req: Request, call_next):
    LANG.set("en" if req.headers.get("x-lang") == "en" else "pl")
    if req.method not in ("GET", "HEAD") and req.headers.get("x-dziennik") != "1":
        return JSONResponse({"detail": tr("Nieprawidłowe żądanie.", "Invalid request.")}, 403)
    size = req.headers.get("content-length", "0")
    if not size.isdigit() or int(size) > MAX_BODY:
        return JSONResponse({"detail": tr("Plik jest za duży.", "The file is too big.")}, 413)
    res = await call_next(req)
    res.headers["X-Content-Type-Options"] = "nosniff"
    res.headers["X-Frame-Options"] = "DENY"
    res.headers["Referrer-Policy"] = "no-referrer"
    res.headers["Content-Security-Policy"] = (
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'")
    res.headers["Cache-Control"] = "no-store" if req.url.path.startswith("/api/") else "no-cache"
    return res


def token_hash(t):
    return hashlib.sha256(t.encode()).hexdigest()


def logged_in(req):
    t = req.cookies.get("dziennik")
    if not t:
        return False
    with lock:
        return bool(db.execute("SELECT 1 FROM logins WHERE token=? AND expires>?", (token_hash(t), int(time.time()))).fetchone())


def need_login(req):
    if not logged_in(req):
        raise HTTPException(401, tr("Zaloguj się.", "Log in."))


def start_session(req, res):
    t = secrets.token_urlsafe(32)
    with lock:
        db.execute("DELETE FROM logins WHERE expires<?", (int(time.time()),))
        db.execute("INSERT INTO logins VALUES(?,?)", (token_hash(t), int(time.time()) + SESSION_DAYS * 86400))
    https = req.url.scheme == "https" or req.headers.get("x-forwarded-proto") == "https"
    res.set_cookie("dziennik", t, max_age=SESSION_DAYS * 86400, httponly=True, samesite="strict", secure=https, path="/")


async def body(req, limit=8 * 1024 * 1024):
    buf = b""
    async for part in req.stream():
        buf += part
        if len(buf) > limit:
            raise HTTPException(413, tr("Za dużo danych naraz.", "Too much data at once."))
    try:
        d = json.loads(buf, parse_constant=lambda _: 1 / 0)  # NaN i Infinity zepsułyby odpowiedzi
        assert isinstance(d, dict)
        return d
    except Exception:
        raise HTTPException(400, tr("Nieprawidłowe dane.", "Invalid data.")) from None


@app.get("/api/me")
def me(req: Request):
    with lock:
        has = bool(meta("password"))
        # hasło sprzed wprowadzenia PIN-u nadal działa, dopóki nie zostanie zmienione
        pin = not has or meta("pin") == "1"
    return {"setup": not has, "auth": logged_in(req), "pin": pin, "wersja": VERSION}


@app.post("/api/setup")
async def setup(req: Request, res: Response):
    pw = str((await body(req)).get("password", ""))
    if not PIN.fullmatch(pw):
        raise HTTPException(400, tr("PIN musi mieć 4 cyfry.", "The PIN must have 4 digits."))
    h = await run_in_threadpool(hash_password, pw)
    with lock:
        if meta("password"):
            raise HTTPException(409, tr("PIN jest już ustawiony.", "The PIN is already set."))
        set_meta("password", h)
        set_meta("pin", 1)
    start_session(req, res)
    return {"ok": True}


async def verify(pw):
    """Sprawdza PIN. Po 5 błędach blokuje kolejne próby na 1, 2, 4... do 60 minut."""
    pw = pw[:500]
    with lock:
        stored = meta("password")
        wait = float(meta("login_until", 0)) - time.time()
        if wait > 0:
            raise HTTPException(429, tr(f"Za dużo prób. Spróbuj za {int(wait // 60) + 1} min.", f"Too many tries. Try again in {int(wait // 60) + 1} min."))
        # próba liczy się przed sprawdzeniem, żeby równoległe żądania nie omijały limitu
        fails = int(meta("login_fails", 0)) + 1
        set_meta("login_fails", fails)
        if fails >= 5:
            set_meta("login_until", time.time() + min(3600, 60 * 2 ** (fails - 5)))
    if not stored or not await run_in_threadpool(check_password, pw, stored):
        raise HTTPException(403, tr("Zły PIN lub hasło.", "Wrong PIN or password."))
    with lock:
        set_meta("login_fails", 0)
        set_meta("login_until", 0)


@app.post("/api/login")
async def login(req: Request, res: Response):
    await verify(str((await body(req)).get("password", "")))
    start_session(req, res)
    return {"ok": True}


@app.post("/api/pin")
async def change_pin(req: Request, res: Response):
    need_login(req)
    d = await body(req)
    new = str(d.get("new", ""))
    if not PIN.fullmatch(new):
        raise HTTPException(400, tr("Nowy PIN musi mieć 4 cyfry.", "The new PIN must have 4 digits."))
    await verify(str(d.get("old", "")))
    h = await run_in_threadpool(hash_password, new)
    with lock:
        set_meta("password", h)
        set_meta("pin", 1)
        db.execute("DELETE FROM logins")  # inne urządzenia muszą zalogować się nowym PIN-em
    start_session(req, res)
    return {"ok": True}


@app.post("/api/logout")
def logout(req: Request, res: Response):
    with lock:
        db.execute("DELETE FROM logins WHERE token=?", (token_hash(req.cookies.get("dziennik", "")),))
    res.delete_cookie("dziennik", path="/")
    return {"ok": True}


@app.post("/api/sync")
async def sync(req: Request):
    need_login(req)
    d = await body(req)
    changes, since = d.get("changes", []), d.get("since", 0)
    if not isinstance(changes, list) or len(changes) > 2000 or not isinstance(since, int) or not 0 <= since < BIG:
        raise HTTPException(400, tr("Nieprawidłowe dane.", "Invalid data."))
    for c in changes:
        if not (isinstance(c, dict) and isinstance(c.get("id"), str) and 0 < len(c["id"]) <= 80 and c.get("kind") in KINDS
                and type(c.get("updated")) is int and 0 <= c["updated"] < BIG and isinstance(c.get("data"), dict)):
            raise HTTPException(400, tr("Nieprawidłowy wpis.", "Invalid entry."))
    with lock:
        db.execute("BEGIN")
        try:
            stale = []
            for c in changes:
                row = db.execute("SELECT updated FROM docs WHERE id=?", (c["id"],)).fetchone()
                if row and row[0] > c["updated"]:
                    stale.append(c["id"])  # na serwerze jest nowsza wersja, odsyłamy ją
                elif not row or row[0] < c["updated"]:
                    put(c["id"], c["kind"], c["data"], c["updated"], bool(c.get("deleted")))
            rows = db.execute("SELECT id,kind,updated,deleted,data FROM docs WHERE rev>?", (since,)).fetchall()
            got = {r[0] for r in rows}
            for i in stale:
                if i not in got:
                    rows.append(db.execute("SELECT id,kind,updated,deleted,data FROM docs WHERE id=?", (i,)).fetchone())
            rev = int(meta("rev", 0))
            db.execute("COMMIT")
        except Exception:
            db.execute("ROLLBACK")
            raise
    try:
        await run_in_threadpool(backup)
    except (OSError, sqlite3.Error):  # np. pełny dysk: treningi są już zapisane, kopia spróbuje następnym razem
        log.exception("Kopia zapasowa się nie udała")
    return {"rev": rev, "docs": [{"id": r[0], "kind": r[1], "updated": r[2], "deleted": bool(r[3]), "data": json.loads(r[4])} for r in rows]}


@app.post("/api/import")
async def import_plan(req: Request, file: UploadFile = File(...)):
    need_login(req)
    raw = await file.read(15 * 1024 * 1024 + 1)
    if len(raw) > 15 * 1024 * 1024:
        raise HTTPException(413, tr("Plik jest większy niż 15 MB.", "The file is bigger than 15 MB."))
    try:
        _, sheets = await run_in_threadpool(parse_workbook, raw)
    except ImportError_ as e:
        raise HTTPException(400, str(e)) from None
    if not sheets:
        raise HTTPException(400, tr(
            "Nie znaleziono planu. Potrzebne są kolumny: Nazwa ćwiczenia, Ciężar, Powtórzenia, Serie, Przerwa. Najprościej użyć szablonu z zakładki Plan.",
            "No plan found. It needs these columns: Exercise, Intensity, Reps, Sets, Rest. The easiest way is the template from the Plan tab."))
    return {"sheets": sheets}


@app.get("/api/export.xlsx")
def export(req: Request):
    need_login(req)
    with lock:
        rows = db.execute("SELECT id,kind,data FROM docs WHERE deleted=0").fetchall()
    data = build_xlsx([(i, k, json.loads(d)) for i, k, d in rows])
    return Response(data, media_type=XLSX,
                    headers={"Content-Disposition": f'attachment; filename="beltops-{time.strftime("%Y-%m-%d")}.xlsx"'})


@app.get("/szablon-planu.xlsx")
def template():
    return FileResponse(STATIC / "szablon-planu.xlsx", media_type=XLSX, filename="BeltOps-szablon-planu.xlsx")


@app.get("/plan-template.xlsx")
def template_en():
    return FileResponse(STATIC / "plan-template.xlsx", media_type=XLSX, filename="BeltOps-plan-template.xlsx")


@app.get("/healthz")
def health():
    return {"ok": True}


@app.get("/")
def index():
    return FileResponse(STATIC / "index.html")


app.mount("/", StaticFiles(directory=STATIC))
