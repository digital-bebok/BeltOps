"""Eksport dla trenera: wyniki tydzień po tygodniu, plan gotowy do poprawienia i ponownego wgrania oraz pełne listy."""
import datetime as dt
import io

from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter as L

from .lang import shown, tr
from .planxlsx import write_plan

HEAD, BAND = PatternFill("solid", fgColor="DDE3D6"), PatternFill("solid", fgColor="F1F3EC")
BOLD = Font(bold=True)


def kind_name(k):
    return {"bjj": "BJJ", "boks": tr("Boks", "Boxing")}.get(k) or tr("Inne", "Other")


def text(v):
    """Excel nie przyjmuje znaków sterujących ani bardzo długich tekstów."""
    return ILLEGAL_CHARACTERS_RE.sub("", v)[:30000] if isinstance(v, str) else v


def put(ws, r, c, v):
    cell = ws.cell(r, c, text(v))
    if cell.data_type == "f":  # tekst zaczynający się od '=' nie może stać się formułą
        cell.data_type = "s"
        cell.quotePrefix = 1
    if isinstance(v, dt.date):
        cell.number_format = "yyyy-mm-dd"
    return cell


def day(s):
    try:
        return dt.date.fromisoformat(s)
    except (TypeError, ValueError):
        return s


def short(s):
    """'2026-01-07' -> '07.01', a po angielsku '7 Jan', bo tam kolejność liczb bywa różna."""
    months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()
    return tr(f"{s[8:]}.{s[5:7]}", f"{int(s[8:])} {months[int(s[5:7]) - 1]}")


def number(x):
    return str(x).replace(".", tr(",", "."))


def comma(xs):
    return " / ".join(number(x) if x is not None else "–" for x in xs)


def table(ws, heads, rows, widths):
    for i, (h, w) in enumerate(zip(heads, widths)):
        c = put(ws, 1, i + 1, h)
        c.font, c.fill = BOLD, HEAD
        ws.column_dimensions[L(i + 1)].width = w
    for r, row in enumerate(rows, 2):
        for c, v in enumerate(row, 1):
            put(ws, r, c, v).alignment = Alignment(vertical="top", wrap_text=heads[c - 1] in ("Uwagi", "Notes"))
    ws.freeze_panes = "A2"
    if rows:
        ws.auto_filter.ref = f"A1:{L(len(heads))}{len(rows) + 1}"


def sheet_name(wb, name):
    """Excel: do 31 znaków, bez []:*?/\\ i apostrofu na brzegu, bez powtórek."""
    base = "".join(ch for ch in text(name) if ch not in "[]:*?/\\").strip(" '")[:28] or "Plan"
    out, k = base, 2
    while out.lower() in {x.lower() for x in wb.sheetnames}:
        out, k = f"{base[:25]} {k}", k + 1
    return out


def done_sets(e):
    return [x for x in e.get("sets") or [] if x.get("done")]


def rope_sets(s):
    return [x for x in (s.get("rope") or {}).get("sets") or [] if x]


def results_sheet(ws, plan, mine):
    """Jeden blok na trening, w każdym tygodniu ciężar, powtórzenia, serie i RPE."""
    weeks = max([len(e["weeks"]) for w in plan["workouts"] for e in w["exercises"]] + [s.get("week") or 1 for s in mine])
    r = 1
    for w in plan["workouts"]:
        by_week = {}
        for s in mine:
            if s.get("wn") == w["n"]:
                by_week.setdefault(s.get("week") or 1, []).append(s)
        put(ws, r, 1, w["name"]).font = Font(bold=True, size=13)
        for k in range(weeks):
            c, ss = 2 + 4 * k, by_week.get(k + 1, [])
            when = ""
            if ss:
                when = f", {short(ss[-1]['date'])}" + (tr(f" (ostatni z {len(ss)})", f" (last of {len(ss)})") if len(ss) > 1 else "")
            put(ws, r, c, f"{tr('Tydzień', 'Week')} {k + 1}{when}").font = BOLD
        r += 1
        for c, h in enumerate(tr(["Ćwiczenie"], ["Exercise"]) + tr(["Wykonane, kg", "Powtórzenia", "Serie", "RPE"], ["Done, kg", "Reps", "Sets", "RPE"]) * weeks, 1):
            x = put(ws, r, c, h)
            x.font, x.fill = BOLD, HEAD
        r += 1
        last = {wk: ss[-1] for wk, ss in by_week.items()}
        names = {e["id"]: e["name"] for e in w["exercises"]}
        for s in last.values():
            for e in s["ex"]:
                names.setdefault(e["id"], e["name"])
        for eid, name in names.items():
            put(ws, r, 1, name)
            for wk, s in last.items():
                e = next((x for x in s["ex"] if x["id"] == eid), None)
                sets = done_sets(e) if e else []
                if not sets:
                    continue
                c = 2 + 4 * (wk - 1)
                kg = [x.get("w") or 0 for x in sets]
                put(ws, r, c, kg[0] if len(set(kg)) == 1 else comma(kg))
                put(ws, r, c + 1, comma([f"{x.get('r')}s" if e.get("type") == "time" else x.get("r") for x in sets]))
                put(ws, r, c + 2, len(sets))
                put(ws, r, c + 3, e.get("rpe"))
                if e["name"] != name:  # w tym tygodniu zamienione na inne
                    put(ws, r, c, f"{e['name']}: {comma(kg)}")
            r += 1
        for label, get in ((shown("Skakanka"), rope_sets), (tr("Uwagi", "Notes"), lambda s: s.get("note"))):
            if not any(get(s) for s in last.values()):
                continue
            put(ws, r, 1, label).fill = BAND
            for wk, s in last.items():
                v, c = get(s), 2 + 4 * (wk - 1)
                if v and get is rope_sets:
                    put(ws, r, c + 1, comma([f"{x}s" for x in v]))
                    put(ws, r, c + 2, len(v))
                elif v:
                    put(ws, r, c, v).alignment = Alignment(vertical="top", wrap_text=True)
                    ws.merge_cells(start_row=r, end_row=r, start_column=c, end_column=c + 3)
                    ws.row_dimensions[r].height = max(ws.row_dimensions[r].height or 15, 15 * (len(v) // 40 + 1 + v.count("\n")))
            r += 1
        r += 1
    ws.column_dimensions["A"].width = 36
    for k in range(weeks):
        for j, w in enumerate((17, 15, 7, 6)):
            ws.column_dimensions[L(2 + 4 * k + j)].width = w
    ws.freeze_panes = "B1"


def plan_rows(plan):
    """Plan z aplikacji w układzie szablonu, z poprawkami zrobionymi w telefonie."""
    out = []
    for w in plan["workouts"]:
        items = [(text(x["name"]), None, [[text(x.get("note") or "") or None]], x.get("url")) for x in w.get("warmup", [])]
        for e in w["exercises"]:
            weeks, unit = [], "s" if e["type"] == "time" else ""
            for t in e["weeks"]:
                reps = f"{t['lo']}{unit}" if t["lo"] == t["hi"] else f"{t['lo']}/{t['hi']}{unit}"
                lo, hi = t["rest"]
                weeks.append([f"RPE {number(t['rpe'])}" if t.get("rpe") else None,
                              text(f"{reps} {shown(e.get('note')) or ''}".strip()), t["sets"], f"{lo}s" if lo == hi else f"{lo}/{hi}s"])
            items.append((text(e["name"]), e.get("equip"), weeks, e.get("url")))
        out.append((text(w["name"]), items))
    return out


def set_rows(sessions):
    for s in sessions:
        head = [day(s["date"]), s.get("planName"), s.get("week"), s.get("wname")]
        boot, sauna = s.get("boot") or {}, s.get("sauna") or {}
        if boot.get("sec"):
            yield head + [f"{tr('Rozruch', 'Cardio')}: {shown(boot.get('kind'))}", 1, None, None, boot["sec"], None]
        for e in s["ex"]:
            for i, x in enumerate(e.get("sets") or []):
                if x.get("done"):
                    t = e.get("type") == "time"
                    yield head + [e["name"], i + 1, x.get("w") or 0, None if t else x.get("r"), x.get("r") if t else None, e.get("rpe")]
        for i, x in enumerate((s.get("rope") or {}).get("sets") or []):
            if x:
                yield head + [shown("Skakanka"), i + 1, None, None, x, None]
        if sauna.get("sec"):
            yield head + ["Sauna", 1, None, None, sauna["sec"], None]


def best_rows(sessions):
    """Postęp w każdym ćwiczeniu: pierwszy raz, najlepsza seria i ostatni raz."""
    seen = {}
    for s in sessions:
        for e in s["ex"]:
            if sets := done_sets(e):
                top = max(sets, key=lambda x: (x.get("w") or 0, x.get("r") or 0))
                key = (" ".join(e["name"].lower().split()), e.get("type") == "time")
                seen.setdefault(key, []).append((e["name"], s["date"], top.get("w") or 0, top.get("r") or 0))

    def show(x, t):
        kg = f"{number(x[2])} kg × " if x[2] else ""
        return f"{kg}{x[3]}{' s' if t else ''}"

    for (_, t), xs in sorted(seen.items()):
        best = max(xs, key=lambda x: (x[2], x[3]))
        yield [xs[-1][0], len(xs), show(xs[0], t), show(best, t), day(best[1]), show(xs[-1], t), day(xs[-1][1])]


def activity_rows(docs, sessions):
    rows = [[day(s["date"]), s.get("wname"), s.get("min"), (s.get("kcal") or 0) + (s.get("kcalRope") or 0), s.get("note")] for s in sessions]
    for _, k, d in docs:
        if k == "activity" and d.get("min"):
            kind, iv = kind_name(d.get("type")), d.get("iv")
            if iv:
                kind = f"{shown(iv['name'])}, {tr('interwały', 'intervals')} {sum(1 for x in iv['sets'] if x)} × {iv['w']} s"
            rows.append([day(d["date"]), kind, d["min"], (d.get("kcal") or 0) + (d.get("kcalRope") or 0), d.get("note")])
    return sorted(rows, key=lambda x: str(x[0]))


def build_xlsx(docs):
    wb = Workbook()
    wb.remove(wb.active)
    plans = {i: d for i, k, d in docs if k == "plan"}
    active = next((d.get("activePlan") for _, k, d in docs if k == "settings"), None)
    sessions = sorted((d for _, k, d in docs if k == "session" and d.get("end")), key=lambda s: (s["date"], s.get("start") or 0))
    # bieżący plan pierwszy, żeby trener nie musiał szukać
    for pid, plan in sorted(plans.items(), key=lambda x: x[0] != active):
        if mine := [s for s in sessions if s.get("planId") == pid]:
            results_sheet(wb.create_sheet(sheet_name(wb, f"{tr('Wyniki', 'Results')} {plan['name']}")), plan, mine)
    if active in plans:
        plan = plans[active]
        weeks = max(len(e["weeks"]) for w in plan["workouts"] for e in w["exercises"])
        write_plan(wb.create_sheet(sheet_name(wb, f"Plan {plan['name']}")), plan_rows(plan), weeks=weeks, rows=8)
    table(wb.create_sheet(tr("Postępy", "Progress")),
          tr(["Ćwiczenie", "Treningi", "Pierwszy raz", "Najlepsza seria", "Kiedy najlepsza", "Ostatnio", "Kiedy ostatnio"],
             ["Exercise", "Workouts", "First time", "Best set", "Date of best", "Latest", "Date of latest"]),
          list(best_rows(sessions)), [36, 10, 16, 16, 16, 16, 16])
    table(wb.create_sheet(tr("Serie", "Sets")),
          tr(["Data", "Plan", "Tydzień", "Trening", "Ćwiczenie", "Seria", "Ciężar (kg)", "Powtórzenia", "Czas (s)", "RPE"],
             ["Date", "Plan", "Week", "Workout", "Exercise", "Set", "Weight (kg)", "Reps", "Time (s)", "RPE"]),
          list(set_rows(sessions)), [12, 12, 9, 14, 36, 7, 12, 13, 10, 6])
    table(wb.create_sheet(tr("Aktywności i kalorie", "Activities and calories")),
          tr(["Data", "Rodzaj", "Czas (min)", "Kalorie (szac.)", "Uwagi"], ["Date", "Type", "Time (min)", "Calories (est.)", "Notes"]),
          activity_rows(docs, sessions), [12, 30, 11, 15, 50])
    table(wb.create_sheet(tr("Waga", "Weight")), tr(["Data", "Waga (kg)"], ["Date", "Weight (kg)"]),
          sorted(([day(d["date"]), d.get("kg")] for _, k, d in docs if k == "weight"), key=lambda x: str(x[0])), [12, 11])
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()
