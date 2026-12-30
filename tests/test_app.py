import io
import json
import re

import openpyxl
import pytest
from fastapi.testclient import TestClient

from app import main
from app.exporter import build_xlsx
from app.importer import parse_workbook
from app.lang import LANG

H = {"X-Dziennik": "1"}
TEMPLATE = main.STATIC / "szablon-planu.xlsx"


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "DATA", tmp_path)
    monkeypatch.setattr(main, "SEED", tmp_path / "brak.xlsx")
    with TestClient(main.app, headers=H) as c:
        yield c


@pytest.fixture
def user(client):
    assert client.post("/api/setup", json={"password": "1234"}).status_code == 200
    return client


def doc(id_, kind, data, updated=1000, deleted=False):
    return {"id": id_, "kind": kind, "data": data, "updated": updated, "deleted": deleted}


def sync(c, *changes, since=0):
    return c.post("/api/sync", content=json.dumps({"since": since, "changes": list(changes)}))


def test_starts_without_plan(user):
    docs = sync(user).json()["docs"]
    assert [d["kind"] for d in docs] == ["settings"]
    assert docs[0]["data"]["activePlan"] is None
    assert user.get("/api/export.xlsx").status_code == 200


def test_broken_seed_does_not_stop_the_app(tmp_path, monkeypatch):
    bad = tmp_path / "plan.xlsx"
    bad.write_bytes(b"to nie jest excel")
    monkeypatch.setattr(main, "DATA", tmp_path)
    monkeypatch.setattr(main, "SEED", bad)
    with TestClient(main.app) as c:
        assert c.get("/healthz").status_code == 200


def test_login_rules(client):
    assert client.post("/api/setup", json={"password": "12a4"}).status_code == 400
    assert sync(client).status_code == 401
    assert client.get("/api/export.xlsx").status_code == 401
    client.post("/api/setup", json={"password": "1234"})
    assert client.post("/api/setup", json={"password": "9999"}).status_code == 409
    codes = [client.post("/api/login", json={"password": "0000"}).status_code for _ in range(6)]
    assert codes == [403] * 5 + [429]
    assert client.post("/api/login", json={"password": "1234"}).status_code == 429


def test_header_and_size_guard(client):
    assert client.post("/api/login", json={}, headers={"X-Dziennik": ""}).status_code == 403
    assert client.post("/api/import", headers={"Content-Length": str(10**9)}, content=b"").status_code == 413


def test_sync_newest_wins_and_delete(user):
    rev = sync(user, doc("w1", "weight", {"date": "2026-01-01", "kg": 80}, 2000)).json()["rev"]
    back = sync(user, doc("w1", "weight", {"date": "2026-01-01", "kg": 70}, 1000), since=rev).json()["docs"]
    assert back[0]["data"]["kg"] == 80
    sync(user, doc("w1", "weight", {}, 3000, True))
    assert next(d for d in sync(user).json()["docs"] if d["id"] == "w1")["deleted"]


@pytest.mark.parametrize("bad", [doc("x", "nieznany", {}), doc("", "weight", {}), doc("x", "weight", []), doc("x", "weight", {}, 2**70), doc("x", "weight", {}, True)])
def test_sync_rejects_bad_entries(user, bad):
    assert sync(user, bad).status_code == 400


def test_sync_rejects_nan(user):
    assert user.post("/api/sync", content='{"since":0,"changes":[{"id":"x","kind":"weight","updated":1,"data":{"kg":NaN}}]}').status_code == 400


def test_failed_backup_does_not_fail_sync(user, monkeypatch):
    def full_disk():
        raise OSError("brak miejsca")
    monkeypatch.setattr(main, "backup", full_disk)
    assert sync(user, doc("w1", "weight", {"date": "2026-01-01", "kg": 80})).status_code == 200


def test_template_download_and_import(user):
    r = user.get("/szablon-planu.xlsx")
    assert r.status_code == 200 and "BeltOps-szablon-planu.xlsx" in r.headers["content-disposition"]
    sheets = user.post("/api/import", files={"file": ("p.xlsx", r.content)}).json()["sheets"]
    assert [s["name"] for s in sheets] == ["Przykład"] and sheets[0]["warnings"] == []


def sample_docs():
    plan = parse_workbook(TEMPLATE.read_bytes())[1][0]
    w = plan["workouts"][0]

    def session(start, date, kg, note):
        ex = [{**{k: e[k] for k in ("id", "name", "type", "equip", "note")}, "t": e["weeks"][0], "rpe": 8,
               "sets": [{"w": k, "r": 8, "done": 1} for k in kg] + [{"w": 1, "r": 1}]} for e in w["exercises"]]
        return {"date": date, "start": start, "end": start + 1, "min": 60, "kcal": 300, "kcalRope": 50, "planId": "p", "planName": plan["name"],
                "week": 1, "wn": 1, "wname": w["name"], "ex": ex, "note": note, "rope": {"t": {}, "sets": [45, None]}, "sauna": {"sec": 900}}
    return plan, [("p", "plan", plan), ("settings", "settings", {"activePlan": "p"}), ("s1", "session", session(1, "2026-01-05", [50, 50], "=1+1")),
                  ("s2", "session", session(2, "2026-01-07", [60, 55], "zły znak \x0b tutaj")), ("w", "weight", {"date": "2026-01-05", "kg": 80}),
                  ("a", "activity", {"type": "bjj", "date": "2026-01-06", "min": 75, "kcal": 600, "note": ""})]


def test_export_contents():
    _, docs = sample_docs()
    wb = openpyxl.load_workbook(io.BytesIO(build_xlsx(docs)))
    assert wb.sheetnames == ["Wyniki Przykład", "Plan Przykład", "Postępy", "Serie", "Aktywności i kalorie", "Waga"]
    ws = wb["Wyniki Przykład"]
    assert ws["B1"].value == "Tydzień 1, 07.01 (ostatni z 2)"
    assert [c.value for c in ws[3]][:5] == ["Przysiad ze sztangą", "60 / 55", "8 / 8", 2, 8]
    row = next(r for r in wb["Postępy"].iter_rows(values_only=True) if r[0] == "Przysiad ze sztangą")
    assert row[1:4] == (2, "50 kg × 8", "60 kg × 8")
    notes = [r[4] for r in wb["Aktywności i kalorie"].iter_rows(min_row=2)]
    assert notes[0].value == "=1+1" and notes[0].data_type == "s"
    assert wb["Serie"]["A2"].is_date


def test_exported_plan_can_be_imported_again():
    plan, docs = sample_docs()
    sheets = parse_workbook(build_xlsx(docs))[1]
    assert [s["name"] for s in sheets] == ["Przykład"] and sheets[0]["warnings"] == []
    assert sheets[0]["workouts"] == plan["workouts"]


def test_two_plans_with_the_same_name():
    plan, docs = sample_docs()
    second = [("q", "plan", plan), ("s3", "session", {**docs[2][2], "planId": "q"})]
    assert "Wyniki Przykład 2" in openpyxl.load_workbook(io.BytesIO(build_xlsx(docs + second))).sheetnames


def test_version_matches_in_both_files():
    js = (main.STATIC / "app.js").read_text(encoding="utf-8")
    assert js.startswith(f"const VERSION = {main.VERSION};")


@pytest.fixture
def english():
    token = LANG.set("en")
    yield
    LANG.reset(token)


def test_english_messages(user):
    en = {"X-Lang": "en"}
    assert user.post("/api/login", json={"password": "0000"}, headers=en).json()["detail"] == "Wrong PIN or password."
    assert user.post("/api/import", files={"file": ("p.xlsx", b"abc")}, headers=en).json()["detail"].startswith("This file can't be opened")
    # bez nagłówka, także zaraz po żądaniu angielskim, zostaje polski
    assert user.post("/api/login", json={"password": "0000"}).json()["detail"] == "Zły PIN lub hasło."


def test_english_template_matches_the_polish_one(user):
    r = user.get("/plan-template.xlsx")
    assert r.status_code == 200 and "BeltOps-plan-template.xlsx" in r.headers["content-disposition"]
    en = user.post("/api/import", files={"file": ("p.xlsx", r.content)}, headers={"X-Lang": "en"}).json()["sheets"]
    assert [s["name"] for s in en] == ["Example"] and en[0]["warnings"] == []
    pl = parse_workbook(TEMPLATE.read_bytes())[1][0]
    for a, b in zip(en[0]["workouts"], pl["workouts"], strict=True):
        assert [(e["type"], e["equip"], e["weeks"]) for e in a["exercises"]] == [(e["type"], e["equip"], e["weeks"]) for e in b["exercises"]]
        assert len(a["warmup"]) == len(b["warmup"])
    assert en[0]["workouts"][0]["exercises"][2]["note"] == "per side"


def test_english_export(english):
    plan, docs = sample_docs()
    rope = {"type": "inne", "date": "2026-01-08", "min": 7, "iv": {"name": "Skakanka", "w": 45, "sets": [45, 45]}}
    raw = build_xlsx([*docs, ("i", "activity", rope)])
    wb = openpyxl.load_workbook(io.BytesIO(raw))
    assert wb.sheetnames == ["Results Przykład", "Plan Przykład", "Progress", "Sets", "Activities and calories", "Weight"]
    assert wb["Results Przykład"]["B1"].value == "Week 1, 7 Jan (last of 2)"
    assert "Jump rope, intervals 2 × 45 s" in [r[1] for r in wb["Activities and calories"].iter_rows(values_only=True)]
    # plan wgrany po polsku wraca z angielskiego pliku taki sam, tylko „na stronę” jest po angielsku
    sheets = parse_workbook(raw)[1]
    assert [s["name"] for s in sheets] == ["Przykład"] and sheets[0]["warnings"] == []
    want = json.loads(json.dumps(plan["workouts"], ensure_ascii=False).replace('"note": "na stronę"', '"note": "per side"'))
    assert sheets[0]["workouts"] == want


def test_app_is_translated():
    """Polski tekst w app.js poza tr(), komentarzami i listami danych to brakujące tłumaczenie."""
    js = (main.STATIC / "app.js").read_text(encoding="utf-8")
    js = re.sub(r"(?m)(^|\s)//.*$|/\*.*?\*/", "", js)
    js = "\n".join(x for x in js.split("\n") if not x.startswith(("const SAY", "const STAGES", "  : [[4,", "const STORED", "const key ")))
    js = re.sub(r"plural\([^()]*(\([^()]*\))?[^()]*, '[^']*', '[^']*', '[^']*', '[a-zA-Z ]+', '[a-zA-Z ]+'\)", "", js)
    out, i = [], 0
    while i < len(js):
        if js.startswith("tr(", i) and not js[i - 1].isalnum():
            depth, quote, i = 0, None, i + 2
            while True:
                c = js[i]
                if quote:
                    quote = None if c == quote else quote
                elif c in "'\"":
                    quote = c
                elif c in "()":
                    depth += 1 if c == "(" else -1
                i += 1
                if not depth:
                    break
            continue
        out.append(js[i])
        i += 1
    rest = "".join(out).replace("'Interwały'", "").replace("'Wiosła'", "").replace("shown('na stronę')", "").replace("Dad0ąęłó", "")
    assert re.findall(r"[^\n]{0,30}[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ][^\n]{0,30}", rest) == []
