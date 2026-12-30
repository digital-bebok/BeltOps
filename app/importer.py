"""Czyta arkusze trenera: plan (serie, powtórzenia, przerwy, RPE) oraz dawne wyniki."""
import datetime as dt
import io
import re
import unicodedata
import zipfile

import openpyxl

from .lang import tr

MAX_UNPACKED = 80 * 1024 * 1024
URL = re.compile(r"https?://\S+")


class ImportError_(ValueError):
    pass


def clean(v):
    return re.sub(r"\s+", " ", str(v)).strip() if v is not None else ""


def num(v):
    f = float(str(v).replace(",", "."))
    return int(f) if f == int(f) else f


def txt(v, fmt=""):
    """Excel zamienia '6/8' na datę 8 czerwca, a '12/15' na grudzień 2015. Tu wraca do postaci '6/8'."""
    if isinstance(v, (dt.datetime, dt.date)):
        fmt = re.sub(r'"[^"]*"|\[[^\]]*\]', "", fmt or "").lower()
        if "y" in fmt and "d" not in fmt:
            return f"{v.month}/{v.year % 100}"
        return f"{v.month}/{v.day}"
    if isinstance(v, dt.time):  # '1:30' to dla Excela godzina, a w planie minuta i 30 sekund
        return f"{v.minute}:{v.second:02}" if v.second or not v.hour else f"{v.hour}:{v.minute:02}"
    if isinstance(v, float) and v == int(v):
        return str(int(v))
    return clean(v)


def cell_txt(c):
    return txt(c.value, c.number_format)


def tidy(s):
    """Jeden rodzaj kreski, '8 do 12' i '8 to 12' jak '8-12'."""
    s = re.sub(r"[‐-―−]", "-", s)
    return re.sub(r"(\d)\s+(?:do|to)\s+(\d)", r"\1-\2", s, flags=re.I).strip()


MIN = r"(?:min(?:\.|ut\w*)?|')(?!\w)"
SEC = r"(?:sekund\w*|sek\.?|seconds?|secs?\.?|s|\"|'')(?!\w)"


def seconds(s):
    """'1:30', '1,5 min' i '2 min 30 s' -> liczba sekund. None, gdy to nie są minuty."""
    if m := re.match(rf"^(\d+):(\d\d)(?!\d)\s*(?:{MIN})?", s, re.I):
        return int(m[1]) * 60 + int(m[2]), s[m.end():]
    if m := re.match(rf"^(\d+(?:[.,]\d+)?)\s*{MIN}(?:\s*(\d+)\s*{SEC})?", s, re.I):
        return round(float(m[1].replace(",", ".")) * 60) + int(m[2] or 0), s[m.end():]
    return None


def parse_target(s):
    """'6/8' -> powtórzenia 6-8; '20/30s' -> czas 20-30 s; '20s Na rękę' -> czas + dopisek; '3x10' -> 3 serie po 10."""
    s = tidy(txt(s))
    if not s:
        return None
    sets = None
    if m := re.match(r"^(\d{1,2})\s*[x×*]\s*(?=\d)", s, re.I):
        sets, s = int(m[1]), s[m.end():]
    if m := re.match(rf"^(\d+)\s*[/-]\s*(\d+)\s*{MIN}", s, re.I):  # '1-2 min'
        a, b, kind, extra = int(m[1]) * 60, int(m[2]) * 60, "time", s[m.end():]
    elif t := seconds(s):
        a, kind, extra = t[0], "time", t[1]
        b = a
        if m := re.match(r"^\s*[/-]\s*(?=\d)", extra):
            if t := seconds(extra[m.end():]):
                b, extra = t
    else:
        m = re.match(rf"^(\d+)\s*({SEC})?(?:\s*[/-]\s*(\d+))?\s*({SEC})?\s*(.*)$", s, re.I)
        if not m or not int(m[1]):
            return {"type": "reps", "lo": None, "hi": None, "extra": s, "sets": sets}
        a, b, extra = int(m[1]), int(m[3] or m[1]), m[5]
        kind = "time" if m[2] or m[4] else "reps"
        if a == b and m[3]:  # '10/10' = 10 na stronę
            extra = (extra + " " + tr("na stronę", "per side")).strip()
    extra = re.sub(r"^(?:powt\w*|reps?)\b\.?", "", extra.strip(" /"), flags=re.I).strip(" /")
    return {"type": kind, "lo": min(a, b) or max(a, b), "hi": max(a, b), "extra": extra, "sets": sets}


def parse_rest(s):
    """'60/90s', '2 min', '1-2 min', '1:30' -> [od, do] w sekundach. Samo 1-5 to minuty: nikt nie odpoczywa 3 sekund."""
    s = tidy(txt(s))
    out, mins = [], re.search(MIN, s, re.I)
    while s:
        if t := seconds(s):
            out.append(t[0])
            s = t[1]
        elif m := re.match(rf"^(\d+)\s*({SEC})?", s, re.I):
            n = int(m[1])
            out.append(n * 60 if not m[2] and 0 < n <= (10 if mins else 5) else n)
            s = s[m.end():]
        else:
            s = s[1:]
    if not out:
        return None
    lo, hi = min(out[0], 900), min(out[-1], 900)
    return [lo, hi if hi >= lo else lo]


def parse_sets(v):
    if isinstance(v, (dt.datetime, dt.date)):  # '3-4' zamienione na datę
        v = v.month
    if isinstance(v, str):
        m = re.match(r"^\s*(\d+)", v)
        v = int(m[1]) if m else None
    return int(v) if isinstance(v, (int, float)) and 1 <= v < 20 else None


def parse_rpe(s, column=False):
    """'RPE 7', 'RPE7', '@8' albo 'RIR 2' (zapas 2 powtórzeń = RPE 8). W osobnej kolumnie RPE wystarczy liczba."""
    N = r"\s*:?\s*(\d+(?:[.,]\d)?)"
    if m := re.search("RIR" + N, s, re.I):
        v = 10 - float(m[1].replace(",", "."))
    elif m := re.search("(?:RPE|@)" + N, s, re.I) or (re.match(N, s) if column else None):
        v = float(m[1].replace(",", "."))
    else:
        return None
    return num(v) if 1 <= v <= 10 else None


# Polskie nazwy sprawdzane po kolei: najpierw sprzęt nazwany wprost, potem ruch
POLISH = (
    ("db", r"hantl|hantel"), ("kb", r"kettl|odważnik"), ("bb", r"sztang|gryf"),
    ("other", r"wyciąg|maszyn|ściąganie|suwnic|brama"),
    ("bw", r"pompk|podciąg|deska|dipy|brzuszk|wspięcia|wykrok|zwis"),
)
SPRZET = (("bb", r"sztang|barbell|^bb"), ("db", r"hant|dumbbell|^db"), ("kb", r"kettl|^kb"),
          ("bw", r"masa|ciał|body|^bw"), ("other", r"maszyn|wyci|inne|machine|cable|other"))


def named_equip(v):
    v = clean(v).lower()
    return next((k for k, words in SPRZET if v and re.search(words, v)), None)


def guess_equip(name):
    n = f" {name.lower()} "
    for kind, words in POLISH:
        if re.search(words, n):
            return kind
    if re.search(r"\b(db|dumbbell|zottman|spider curls|lateral raises)\b", n):
        return "db"
    if re.search(r"\b(kb|goblet|gorilla|farmer)\b", n):
        return "kb"
    if re.search(r"cable|pulldown|facepull|machine|hammer|hack|leg|allahy|ham|flyes", n):
        return "other"
    if re.search(r"plank|hollow|push up|pull up|iso hold|dead ?bug|sissy|knees|twist|calf|jump|row \(", n):
        return "bw"
    if re.search(r"\b(bb|barbell|rdl|hip thrust|squat|deadlift|dl|ohp|pendlay|bench press|floor press)\b", n):
        return "bb"
    return "other"


def slug(s):
    s = unicodedata.normalize("NFKD", s.lower().replace("ł", "l")).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-") or "cwiczenie"


def unique_ids(exercises):
    """To samo ćwiczenie dwa razy w treningu musi mieć dwa identyfikatory."""
    seen = set()
    for e in exercises:
        base, k = e["id"], 2
        while e["id"] in seen:
            e["id"] = f"{base}-{k}"
            k += 1
        seen.add(e["id"])


NAMES = {"nazwa ćwiczenia", "ćwiczenie", "ćwiczenia", "exercise", "exercises", "exercise name"}
COLUMNS = {
    "load": {"ciężar", "obciążenie", "load", "weight", "intensywność", "intensity", "effort"},
    "reps": {"powtórzenia", "powt.", "powt", "reps", "repetitions"},
    "sets": {"serie", "liczba serii", "sets"},
    "rest": {"przerwa", "przerwy", "rest"},
    "rpe": {"rpe"},
    "equip": {"sprzęt", "equipment"},
}
KIND = {v: k for k, vs in COLUMNS.items() for v in vs}
MAX_COL = 80


def head_text(c):
    """Nagłówek bez jednostki: 'Przerwa (s)' -> 'przerwa'."""
    return re.sub(r"\s*[(\[].*$", "", clean(c.value).lower()).strip(" :")


def find_columns(ws, r0, nc):
    """Bloki tygodni. Nagłówki stoją pod 'Nazwa ćwiczenia' (układ trenera) albo w tym samym wierszu (zwykła tabela)."""
    for r in (r0 + 1, r0):
        blocks, cur, equip = [], {}, None
        for c in range(nc + 1, MAX_COL):
            k = KIND.get(head_text(ws.cell(r, c)))
            if k == "equip":
                equip = c
            elif k:
                if k in cur:
                    blocks.append(cur)
                    cur = {}
                cur[k] = c
                if k == "load":  # brakujące nagłówki obok: stałe miejsca z układu trenera
                    for i, x in enumerate(("reps", "sets", "rest"), 1):
                        if not clean(ws.cell(r, c + i).value):
                            cur[x] = c + i
        blocks.append(cur)
        blocks = [b for b in blocks if "reps" in b][:12]
        # w tabeli z jednym nagłówkiem wymagamy przerwy: arkusz z wynikami z eksportu jej nie ma
        if blocks and (r > r0 or all("rest" in b for b in blocks)):
            if not equip:
                equip = next((c for c in range(1, MAX_COL) if KIND.get(head_text(ws.cell(r0, c))) == "equip"), None)
            return r + 1, blocks, equip
    return None, [], None


def cell_url(c):
    if c.hyperlink and c.hyperlink.target:
        return c.hyperlink.target
    if c.comment and (m := URL.search(c.comment.text or "")):
        return m[0]
    m = URL.search(str(c.value or ""))
    return m[0] if m else None


def parse_grid_sheet(ws, prev=None):
    """Obecny układ trenera: 'Nazwa Ćwiczenia' + bloki W1..W12 po Ciężar/Powtórzenia/Serie/Przerwa. Czyta też nagłówki angielskie."""
    warnings, workouts, with_kilos = [], [], []
    rows = min(ws.max_row, 400)
    heads = []
    for r in range(1, rows + 1):
        for c in range(1, 12):
            if head_text(ws.cell(r, c)) in NAMES:
                heads.append((r, c))
                break
    for i, (r0, nc) in enumerate(heads):
        first, blocks, equip_col = find_columns(ws, r0, nc)
        if not blocks:
            continue
        # wiersz tuż nad następną tabelą to jej tytuł, a nie ćwiczenie
        end = heads[i + 1][0] - 1 if i + 1 < len(heads) else rows + 1
        note_col = min(blocks[0].values())
        title = ""
        for c in range(1, 12):
            v = clean(ws.cell(r0 - 1, c).value) if r0 > 1 else ""
            title = title or ("" if URL.match(v) else v)
        number = int(m[0]) if (m := re.search(r"\d+", title)) else i + 1
        w = {"n": number, "name": title or f"{tr('Trening', 'Workout')} {i + 1}", "warmup": [], "exercises": []}
        # link dopisany tuż nad tabelą należy do rozgrzewki tego treningu
        for r in (r0 - 2, r0 - 3):
            if r > 0:
                for c in range(nc, nc + 3):
                    v = str(ws.cell(r, c).value or "")
                    if URL.match(v.strip()):
                        w["warmup"].append({"name": tr("Dodatkowa rozgrzewka (film)", "Extra warm-up (video)"), "url": v.strip(), "note": ""})
        for r in range(first, end):
            cell = ws.cell(r, nc)
            name = clean(cell.value)
            if not name or name.endswith(":") or URL.match(name) or re.match(r"workout\b", name, re.I):
                continue
            url = cell_url(cell)
            if url and prev and prev["title"] != ws.title:
                old = prev["ws"].cell(r, nc)
                if cell_url(old) == url and clean(old.value).lower() != name.lower():
                    url = None  # film został po innym ćwiczeniu z poprzedniego miesiąca
            weeks, warn, kilos = [], [], False
            for k, b in enumerate(blocks):
                at = {x: ws.cell(r, c) for x, c in b.items()}
                load = cell_txt(at["load"]) if "load" in at else ""
                raw = cell_txt(at["reps"])
                t = parse_target(raw)
                rpe = parse_rpe(cell_txt(at["rpe"]), True) if "rpe" in at else None
                rest = cell_txt(at["rest"]) if "rest" in at else ""
                kilos = kilos or bool(re.match(r"^\d", load)) and not parse_rpe(load)
                weeks.append({
                    "rpe": rpe or parse_rpe(load),
                    "t": t,
                    "sets": (parse_sets(at["sets"].value) if "sets" in at else None) or (t or {}).get("sets"),
                    "rest": parse_rest(rest),
                })
                if rest and not weeks[-1]["rest"]:
                    warn.append(tr(f"W{k + 1}: nie rozumiem przerwy „{rest}”, użyto innej z planu", f"W{k + 1}: can't read the rest “{rest}”, used another one from the plan"))
            targets = [x for x in weeks if x["t"] and x["t"]["lo"]]
            odd = next((x for x in weeks if x["t"] and x["sets"]), None)
            if not targets and odd:  # np. 'max' przy podanych seriach: to ćwiczenie, nie rozgrzewka
                warn.append(tr(f"nie rozumiem powtórzeń „{odd['t']['extra']}”, przyjęto 8–12", f"can't read the reps “{odd['t']['extra']}”, used 8–12"))
                odd["t"].update(lo=8, hi=12)
                targets = [odd]
            if not targets:
                note = cell_txt(ws.cell(r, note_col))
                if not note and w["warmup"] and w["warmup"][-1].get("m"):
                    note = w["warmup"][-1]["note"]
                item = {"name": name, "url": url, "note": note if len(note) > 12 else ""}
                if any(r in range(m.min_row, m.max_row) and m.min_col == note_col for m in ws.merged_cells.ranges):
                    item["m"] = 1
                w["warmup"].append(item)
                continue
            base = targets[0]["t"]
            if not any(x["sets"] for x in weeks):
                warn.append(tr("trener nie wpisał liczby serii, przyjęto 3", "the coach gave no number of sets, used 3"))
            if kilos:
                with_kilos.append(name)
            rest_any = next((x["rest"] for x in weeks if x["rest"]), [60, 90])
            out, last = [], None
            for k, x in enumerate(weeks):
                t = x["t"] if x["t"] and x["t"]["lo"] else None
                if t and t["type"] != base["type"]:
                    raw = cell_txt(ws.cell(r, blocks[k]["reps"]))
                    warn.append(tr(f"W{k + 1}: „{raw}” nie pasuje do reszty, użyto celu z poprzedniego tygodnia",
                                   f"W{k + 1}: “{raw}” doesn't match the other weeks, used the target from the week before"))
                    t = None
                cur = {
                    "lo": t["lo"] if t else last["lo"] if last else base["lo"],
                    "hi": t["hi"] if t else last["hi"] if last else base["hi"],
                    "sets": x["sets"] or (last["sets"] if last else next((y["sets"] for y in weeks if y["sets"]), 3)),
                    "rest": x["rest"] or (last["rest"] if last else rest_any),
                    "rpe": x["rpe"] or (last["rpe"] if last else next((y["rpe"] for y in weeks if y["rpe"]), None)),
                }
                out.append(cur)
                last = cur
            w["exercises"].append({
                "id": f"{number}-{slug(name)}", "name": name, "type": base["type"], "note": base["extra"],
                "url": url, "equip": (named_equip(ws.cell(r, equip_col).value) if equip_col else None) or guess_equip(name),
                "weeks": out,
            })
            warnings += [f"{w['name']}, {name}: {x}" for x in warn]
        for x in w["warmup"]:
            x.pop("m", None)
        if w["exercises"]:
            unique_ids(w["exercises"])
            workouts.append(w)
    if with_kilos:
        names = ", ".join(dict.fromkeys(with_kilos))
        warnings.append(tr(f"Kilogramy z planu nie są wczytywane, ciężar wpisujesz na treningu: {names}",
                           f"Kilograms in the plan are not read, you enter the weight while training: {names}"))
    # numer odróżnia treningi w tygodniu, więc nie może się powtórzyć ('Góra 1' i 'Dół 1')
    if len({w["n"] for w in workouts}) < len(workouts):
        for i, w in enumerate(workouts):
            w["n"] = i + 1
    workouts.sort(key=lambda x: x["n"])
    return workouts, warnings


def parse_old_plan(ws):
    """Starszy układ: 'Ćwiczenie | Serie x Powtórzenia | Week 1..4'."""
    workouts = []
    for title, rows in old_tables(ws):
        ex = []
        for r in rows:
            m = re.match(r"^(\d+)\s*x\s*/?(\d+)(?:\s*[/-]\s*(\d+))?\s*(s)?", r["scheme"], re.I)
            if not m:
                continue
            a, b = int(m[2]), int(m[3] or m[2])
            wk = {"lo": min(a, b), "hi": max(a, b), "sets": int(m[1]), "rest": [60, 90], "rpe": None}
            ex.append({"id": f"{len(workouts) + 1}-{slug(r['name'])}", "name": r["name"], "url": None,
                       "type": "time" if m[4] else "reps", "note": tr("na stronę", "per side") if a == b and m[3] else "",
                       "equip": guess_equip(r["name"]), "weeks": [dict(wk) for _ in range(4)]})
        if ex:
            unique_ids(ex)
            workouts.append({"n": len(workouts) + 1, "name": title or f"{tr('Trening', 'Workout')} {len(workouts) + 1}", "warmup": [], "exercises": ex})
    return workouts


def old_tables(ws):
    rows = min(ws.max_row, 400)
    heads = [(r, c) for r in range(1, rows + 1) for c in range(1, 12) if clean(ws.cell(r, c).value).lower() == "ćwiczenie"]
    for i, (r0, c0) in enumerate(heads):
        wk = [c for c in range(c0, c0 + 10) if re.match(r"week \d", clean(ws.cell(r0, c).value), re.I)]
        if not wk:
            continue
        sc = wk[0] - 1
        end = heads[i + 1][0] - 1 if i + 1 < len(heads) else rows + 1
        title = clean(ws.cell(r0 - 1, c0).value)
        out, cur = [], None
        for r in range(r0 + 1, end):
            name = ""
            for c in range(sc - 1, c0 - 1, -1):
                v = clean(ws.cell(r, c).value)
                if len(v) > 2 and v.lower() not in ("main lifts", "acc", "volume/prehab", "abs"):
                    name = v
                    break
            if name:
                cur = {"name": name, "scheme": txt(ws.cell(r, sc).value), "weeks": [[] for _ in wk]}
                out.append(cur)
            if cur:
                for k, c in enumerate(wk):
                    if ws.cell(r, c).value is not None:
                        cur["weeks"][k].append(ws.cell(r, c).value)
        yield title, out


def parse_result(v, planned):
    """Zapis wyniku z arkusza -> {w, r, s}. Zwraca None, gdy nie da się go odczytać jednoznacznie."""
    if isinstance(v, (dt.datetime, dt.date)):
        return None
    if isinstance(v, (int, float)):
        # sama liczba: ciężar, jeśli nie jest to po prostu liczba powtórzeń z planu
        return {"w": num(v)} if v >= 20 and v not in planned else None
    s = clean(v).lower().replace(",", ".").replace(" ", "")
    N = r"(\d+(?:\.\d+)?)"
    if m := re.match(rf"^2x{N}[-x](\d+)s$", s):
        return {"w": num(m[1]), "s": int(m[2])}
    if m := re.match(rf"^(\d+)x\+{N}(kg)?$", s):
        return {"w": num(m[2]), "r": int(m[1])}
    if m := re.match(rf"^(\d+)x2x{N}(kg)?$", s):
        r = int(m[1])
        return {"w": num(m[2]), **({"r": r} if r > 2 else {})}
    if m := re.match(rf"^2x{N}(kg)?$", s):
        return {"w": num(m[1])}
    if m := re.match(rf"^(\d+)x{N}(kg)?$", s):
        return {"w": num(m[2]), "r": int(m[1])} if int(m[1]) > 3 else None
    if m := re.match(rf"^{N}kg$", s):
        return {"w": num(m[1])}
    return None


def grid_results(ws, prev):
    """Ciężary wpisane w nowszym układzie. Pomija wartości skopiowane z poprzedniego miesiąca."""
    heads = [(r, c) for r in range(1, min(ws.max_row, 400) + 1) for c in range(1, 12)
             if clean(ws.cell(r, c).value).lower() == "nazwa ćwiczenia"]
    for wi, (r0, nc) in enumerate(heads):
        blocks = [c for c in range(nc + 1, 40) if clean(ws.cell(r0 + 1, c).value).lower() == "ciężar"]
        for r in range(r0 + 2, heads[wi + 1][0] - 1 if wi + 1 < len(heads) else r0 + 14):
            name = clean(ws.cell(r, nc).value)
            if not name:
                continue
            for k, b in enumerate(blocks):
                for c in (b, b + 3):
                    v = ws.cell(r, c).value
                    if v is None or (prev is not None and prev.cell(r, c).value == v):
                        continue
                    one = {"w": num(v)} if c == b and isinstance(v, (int, float)) else (
                        parse_result(v, set()) if isinstance(v, str) and (c == b or "kg" in v) else None)
                    if one:
                        reps = ws.cell(r, b + 1).value
                        if isinstance(reps, (int, float)) and "r" not in one:
                            one["r"] = int(reps)
                        yield name, k, wi, one


def parse_history(wb):
    """Dawne wyniki. Arkusze mają tylko miesiąc w nazwie, więc daty są przybliżone."""
    out, skipped, prev = [], 0, None
    for ws in wb.worksheets:
        m = re.match(r"^(\d\d)\.(\d\d)\b", ws.title)
        if not m:
            continue
        start = dt.date(2000 + int(m[2]), int(m[1]), 1)
        for name, k, wi, one in grid_results(ws, prev):
            out.append({"name": name, "date": (start + dt.timedelta(days=7 * k + 2 * wi)).isoformat(),
                        "sheet": ws.title, "week": k + 1, "sets": [one]})
        prev = ws
        for wi, (_, rows) in enumerate(old_tables(ws)):
            for r in rows:
                planned = {int(x) for x in re.findall(r"\d+", r["scheme"])}
                for k, vals in enumerate(r["weeks"]):
                    sets = [parse_result(v, planned) for v in vals]
                    skipped += sum(x is None for x in sets)
                    sets = [x for x in sets if x]
                    if sets:
                        # '6x2x36' przy ćwiczeniu ze sztangą to wersja z hantlami
                        two = all(re.match(r"^(\d+x)?2x", clean(v)) for v in vals)
                        name = "DB " + r["name"] if two and guess_equip(r["name"]) == "bb" else r["name"]
                        out.append({"name": name, "date": (start + dt.timedelta(days=7 * k + 2 * wi)).isoformat(),
                                    "sheet": ws.title, "week": k + 1, "sets": sets})
    return out, skipped


def parse_workbook(raw):
    if raw[:4] == b"\xd0\xcf\x11\xe0":
        raise ImportError_(tr("To stary plik .xls albo plik z hasłem. Otwórz go w Excelu i zapisz bez hasła jako .xlsx.",
                              "This is an old .xls file or has a password. Open it in Excel and save it as .xlsx without a password."))
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            if sum(i.file_size for i in z.infolist()) > MAX_UNPACKED:
                raise ImportError_(tr("Plik jest za duży po rozpakowaniu.", "The file is too big once unpacked."))
            if "xl/workbook.xml" not in z.namelist():
                raise ImportError_(tr("To nie jest plik Excela. W Numbers albo Arkuszach Google wybierz eksport do .xlsx.",
                                      "This is not an Excel file. In Numbers or Google Sheets, export it to .xlsx."))
        wb = openpyxl.load_workbook(io.BytesIO(raw), data_only=True)
    except ImportError_:
        raise
    except Exception as e:
        raise ImportError_(tr("Nie da się otworzyć tego pliku. Zapisz go w Excelu jeszcze raz jako .xlsx.",
                              "This file can't be opened. Save it in Excel again as .xlsx.")) from e
    sheets, prev = [], None
    for ws in wb.worksheets:
        if ws.sheet_state != "visible":
            continue
        workouts, warnings = parse_grid_sheet(ws, prev)
        if workouts:
            prev = {"title": ws.title, "ws": ws}
        else:
            workouts, warnings = parse_old_plan(ws), []
        if workouts:
            # arkusz z naszego eksportu nazywa się „Plan 11.26”, a sam plan 11.26
            sheets.append({"name": re.sub(r"^Plan (?=\S)", "", ws.title), "workouts": workouts, "warnings": warnings})
    return wb, sheets
