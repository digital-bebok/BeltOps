import datetime as dt
import io

import pytest
from openpyxl import Workbook

from app.importer import ImportError_, guess_equip, parse_rest, parse_rpe, parse_sets, parse_target, parse_workbook, txt


def book(rows, title="Plan"):
    wb = Workbook()
    ws = wb.active
    ws.title = title
    for r in rows:
        ws.append(r)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


HEAD = [[None, "Trening 1"], [None, None, "Nazwa Ćwiczenia", "W1"], [None, None, None, "Ciężar", "Powtórzenia", "Serie", "Przerwa"]]


def one(*cells):
    _, sheets = parse_workbook(book(HEAD + [[None, None, *cells]]))
    return sheets[0]["workouts"][0]["exercises"][0], sheets[0]["warnings"]


@pytest.mark.parametrize("raw,kind,lo,hi", [
    ("6/8", "reps", 6, 8), ("8-12", "reps", 8, 12), ("8–12", "reps", 8, 12), ("8 do 12", "reps", 8, 12), ("12/8", "reps", 8, 12),
    (10, "reps", 10, 10), (10.0, "reps", 10, 10), ("10 powt.", "reps", 10, 10), ("20/30s", "time", 20, 30), ("30s", "time", 30, 30),
    ("30 sek", "time", 30, 30), ("30s-45s", "time", 30, 45), ("1 min", "time", 60, 60), ("1-2 min", "time", 60, 120), ("1:30", "time", 90, 90),
    (dt.datetime(2026, 6, 8), "reps", 6, 8), (dt.time(1, 30), "time", 90, 90),
])
def test_targets(raw, kind, lo, hi):
    t = parse_target(raw)
    assert (t["type"], t["lo"], t["hi"], t["extra"]) == (kind, lo, hi, "")


def test_target_extras():
    assert parse_target("10/10")["extra"] == "na stronę"
    assert parse_target("20s Na rękę")["extra"] == "Na rękę"
    assert parse_target("3x10")["sets"] == 3 and parse_target("3x10")["lo"] == 10
    assert parse_target("max")["lo"] is None
    assert parse_target("") is None


def test_excel_month_year():
    assert txt(dt.datetime(2015, 12, 1), "mmm-yy") == "12/15"
    assert txt(dt.datetime(2026, 8, 12), "m/d") == "8/12"


@pytest.mark.parametrize("raw,want", [
    ("90s", [90, 90]), ("60/90s", [60, 90]), ("60–90", [60, 90]), ("2 min", [120, 120]), ("1-2 min", [60, 120]), ("1:30", [90, 90]),
    ("2 min 30 s", [150, 150]), ("1,5 min", [90, 90]), (2, [120, 120]), (90, [90, 90]), (dt.time(1, 30), [90, 90]), ("", None), ("krótka", None),
])
def test_rest(raw, want):
    assert parse_rest(raw) == want


def test_sets_and_rpe():
    assert [parse_sets(x) for x in (3, 3.0, "3", "3-4", "", None, 40)] == [3, 3, 3, 3, None, None, None]
    assert [parse_rpe(x) for x in ("RPE 7", "RPE7", "@8", "RIR 2", "RPE 7,5", "60 kg")] == [7, 7, 8, 8, 7.5, None]
    assert parse_rpe("8", column=True) == 8


def test_equipment():
    got = [guess_equip(x) for x in ("DB Row", "Wyciskanie hantli", "Przysiad ze sztangą", "Ściąganie drążka", "Pompki", "KB Swing")]
    assert got == ["db", "db", "bb", "other", "bw", "kb"]


def test_max_reps_stay_an_exercise():
    e, warnings = one("Pompki", None, "max", 3, "60s")
    assert (e["weeks"][0]["lo"], e["weeks"][0]["hi"], e["weeks"][0]["sets"]) == (8, 12, 3)
    assert "max" in warnings[0]


def test_kilos_give_a_warning():
    assert "Kilogramy" in one("Przysiad", "60 kg", 8, 3, "60s")[1][0]


def test_workout_numbers_and_ids_are_unique():
    def block(title):
        return [[None, title], *HEAD[1:], [None, None, "Row", None, 8, 3], [None, None, "Row", None, 12, 2], []]
    _, sheets = parse_workbook(book(block("Góra 1") + block("Dół 1")))
    ws = sheets[0]["workouts"]
    assert [(w["n"], w["name"]) for w in ws] == [(1, "Góra 1"), (2, "Dół 1")]
    assert all(len({e["id"] for e in w["exercises"]}) == 2 for w in ws)


def test_simple_english_table():
    _, sheets = parse_workbook(book([["Exercise", "RPE", "Reps", "Sets", "Rest"], ["Back Squat", 8, "5", 5, "3 min"]]))
    e = sheets[0]["workouts"][0]["exercises"][0]
    assert e["weeks"] == [{"lo": 5, "hi": 5, "sets": 5, "rest": [180, 180], "rpe": 8}]


def test_twelve_weeks():
    head = [["Ćwiczenie"] + ["Tydzień"] * 48, [None] + ["Ciężar", "Powtórzenia", "Serie", "Przerwa"] * 12]
    row = ["Row"] + [v for k in range(12) for v in (None, k + 5, 3, "60s")]
    _, sheets = parse_workbook(book(head + [row]))
    assert [w["lo"] for w in sheets[0]["workouts"][0]["exercises"][0]["weeks"]] == list(range(5, 17))


@pytest.mark.parametrize("raw,word", [(b"abc", "otworzyć"), (b"\xd0\xcf\x11\xe0rest", ".xls"), (b"", "otworzyć")])
def test_bad_files(raw, word):
    with pytest.raises(ImportError_, match=word):
        parse_workbook(raw)


def test_file_without_plan():
    assert parse_workbook(book([["Zakupy"], ["Mleko"]]))[1] == []
