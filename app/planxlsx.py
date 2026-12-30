"""Układ arkusza z planem. Wspólny dla szablonu i eksportu, czyta go parse_grid_sheet w importer.py."""
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter as L
from openpyxl.worksheet.datavalidation import DataValidation

from .lang import tr

FONT = "Arial"


def fill(color):
    return PatternFill("solid", fgColor=color)


DARK, MID, SOFT, INPUT = fill("26352A"), fill("DDE3D6"), fill("F1F3EC"), fill("FFF9E3")
LINE, THICK = Side(style="thin", color="C3CABB"), Side(style="medium", color="26352A")
FIRST = 4  # kolumny: A kontrola, B nazwa, C sprzęt, od D tygodnie po cztery kolumny


def heads():
    return tr(("Ciężar", "Powtórzenia", "Serie", "Przerwa"), ("Intensity", "Reps", "Sets", "Rest"))


def equipment():
    """Bez przecinków, bo w Excelu rozdzielają pozycje listy."""
    return tr({"bb": "Sztanga", "db": "Hantle", "kb": "Kettlebell", "bw": "Masa ciała", "other": "Maszyna"},
              {"bb": "Barbell", "db": "Dumbbells", "kb": "Kettlebell", "bw": "Bodyweight", "other": "Machine"})


def check_formula(r, a, b, weeks):
    """Podpowiedź w kolumnie A: OK, Rozgrzewka albo co poprawić."""
    no_name, twice, no_reps, warmup, fix_reps, no_sets, fix_rest, only_rpe = tr(
        ("Brak nazwy", "Nazwa się powtarza", "Brak powtórzeń", "Rozgrzewka", "Popraw powtórzenia", "Wpisz serie", "Popraw przerwę", "Tu wpisz tylko RPE"),
        ("Name missing", "Name used twice", "Reps missing", "Warm-up", "Fix the reps", "Enter sets", "Fix the rest", "Only RPE goes here"))
    ws = [[f"{L(FIRST + 4 * k + j)}{r}" for j in range(4)] for k in range(weeks)]
    last = L(FIRST - 1 + 4 * weeks)
    bad = ",".join(f'AND({w[1]}<>"",ISERROR(VALUE(LEFT(TRIM({w[1]}),1))))' for w in ws)
    rest = ",".join(f'AND({w[3]}<>"",ISERROR(VALUE(LEFT(TRIM({w[3]}),1))))' for w in ws)
    load = ",".join(f'AND({w[0]}<>"",ISNUMBER(VALUE(LEFT(TRIM({w[0]}),1))))' for w in ws)
    reps, sets = ",".join(w[1] for w in ws), ",".join(w[2] for w in ws)
    return (f'=IF(TRIM(B{r})="",IF(COUNTA(D{r}:{last}{r})>0,"{no_name}",""),'
            f'IF(COUNTIF(B${a}:B${b},B{r})>1,"{twice}",'
            f'IF(COUNTA({reps})=0,IF(COUNTA({sets})>0,"{no_reps}","{warmup}"),'
            f'IF(OR({bad}),"{fix_reps}",IF(COUNTA({sets})=0,"{no_sets}",'
            f'IF(OR({rest}),"{fix_rest}",IF(OR({load}),"{only_rpe}","OK")))))))')


def write_plan(ws, workouts, weeks=4, rows=12, blocks=None, check=False):
    """workouts: [(tytuł, [(nazwa, sprzęt, [[ciężar, powtórzenia, serie, przerwa], ...], link), ...]), ...]"""
    last = FIRST - 1 + 4 * weeks
    ws.sheet_view.showGridLines = False
    ws.sheet_properties.tabColor = "26352A"
    for c, w in {"A": 21 if check else 14, "B": 38, "C": 15}.items():
        ws.column_dimensions[c].width = w
    for k in range(weeks):
        for j, w in enumerate((11, 14, 8, 11)):
            ws.column_dimensions[L(FIRST + 4 * k + j)].width = w
    rpe = DataValidation(type="list", formula1='"RPE 6,RPE 7,RPE 8,RPE 9,RPE 10"', allow_blank=True, showErrorMessage=False)
    sets = DataValidation(type="whole", operator="between", formula1="1", formula2="15", allow_blank=True,
                          showErrorMessage=True, errorTitle=tr("Serie", "Sets"), error=tr("Wpisz samą liczbę od 1 do 15.", "Enter just a number from 1 to 15."))
    equip = DataValidation(type="list", formula1=f'"{",".join(equipment().values())}"', allow_blank=True, showErrorMessage=False)
    for v in (rpe, sets, equip):
        ws.add_data_validation(v)
    r = 1
    for i in range(max(len(workouts), blocks or 0)):
        title, items = workouts[i] if i < len(workouts) else (f"{tr('Trening', 'Workout')} {i + 1}", [])
        n = max(rows, len(items) + (2 if not check else 0))
        # tytuł stoi tuż nad nagłówkiem, poza kolumną z nazwami
        ws.cell(r, 1, title)
        for c in range(1, last + 1):
            x = ws.cell(r, c)
            x.fill, x.font, x.alignment = DARK, Font(name=FONT, bold=True, size=13, color="FFFFFF"), Alignment(vertical="center")
        ws.row_dimensions[r].height = 26
        h = r + 1
        if check:
            ws.cell(h, 1, tr("Kontrola", "Check"))
        ws.cell(h, 2, tr("Nazwa ćwiczenia", "Exercise"))
        ws.cell(h, 3, tr("Sprzęt", "Equipment"))
        for k in range(weeks):
            c = FIRST + 4 * k
            ws.cell(h, c, f"{tr('Tydzień', 'Week')} {k + 1}")
            ws.merge_cells(start_row=h, end_row=h, start_column=c, end_column=c + 3)
            for j, t in enumerate(heads()):
                ws.cell(h + 1, c + j, t)
        for rr in (h, h + 1):
            for c in range(1, last + 1):
                x = ws.cell(rr, c)
                x.fill, x.font = MID, Font(name=FONT, bold=True, size=10)
                x.alignment = Alignment(horizontal="left" if c < FIRST else "center", vertical="center")
                x.border = Border(left=THICK if c >= FIRST and (c - FIRST) % 4 == 0 else None, bottom=LINE)
        a, b = h + 2, h + 1 + n
        for rr in range(a, b + 1):
            row = items[rr - a] if rr - a < len(items) else None
            if check:
                ws.cell(rr, 1, check_formula(rr, a, b, weeks))
            if row:
                name, eq, vals, url = row
                ws.cell(rr, 2, name)
                ws.cell(rr, 3, equipment().get(eq))
                if url:
                    ws.cell(rr, 2).hyperlink = url
                for k, week in enumerate(vals):
                    for j, v in enumerate(week):
                        if v is not None:
                            ws.cell(rr, FIRST + 4 * k + j, v)
            for c in range(1, last + 1):
                x, first = ws.cell(rr, c), c >= FIRST and (c - FIRST) % 4 == 0
                if x.data_type == "f" and c > 1:
                    x.data_type = "s"  # nazwa zaczynająca się od '=' to tekst, nie formuła
                is_link = c == 2 and row and row[3]
                x.border = Border(left=THICK if first else LINE if c > 1 else None, bottom=LINE)
                x.font = Font(name=FONT, size=9 if c == 1 else 10, underline="single" if is_link else None,
                              color="5B6659" if c == 1 else "0B5394" if is_link else "000000")
                x.fill = SOFT if c == 1 else INPUT
                x.alignment = Alignment(horizontal="left" if c < FIRST else "center", vertical="center")
                # format tekstowy: inaczej Excel zamienia 8/12 na datę
                x.number_format = "General" if c == 1 or c >= FIRST and (c - FIRST) % 4 == 2 else "@"
            if row and not any(len(v) > 1 for v in row[2]):
                ws.cell(rr, FIRST).alignment = Alignment(horizontal="left", vertical="center")
        for k in range(weeks):
            rpe.add(f"{L(FIRST + 4 * k)}{a}:{L(FIRST + 4 * k)}{b}")
            sets.add(f"{L(FIRST + 2 + 4 * k)}{a}:{L(FIRST + 2 + 4 * k)}{b}")
        equip.add(f"C{a}:C{b}")
        if check:
            ws.conditional_formatting.add(f"A{a}:A{b}", FormulaRule(
                formula=[f'AND(A{a}<>"",A{a}<>"OK",A{a}<>"{tr("Rozgrzewka", "Warm-up")}")'],
                font=Font(bold=True, color="FFFFFF"), fill=PatternFill("solid", bgColor="A4523A")))
        r = b + 2
    ws.freeze_panes = "C1"
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
