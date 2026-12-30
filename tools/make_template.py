"""Buduje szablon planu, który aplikacja podaje pod /szablon-planu.xlsx.

    python -m tools.make_template app/static/szablon-planu.xlsx

Potem przelicz formuły (otwórz i zapisz w Excelu albo LibreOffice), żeby kolumna „Kontrola”
była widoczna także w podglądzie na telefonie.
"""
import sys

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font

from app.planxlsx import DARK, FONT, LINE, MID, write_plan

STEPS = (
    "1. Przejdź do ostatniego arkusza, „Nowy”, i wypełnij żółte pola. Arkusz „Przykład” pokazuje gotowy plan.",
    "2. Jeśli tygodnie są takie same, wypełnij tylko tydzień 1. Puste pola przejmują wartości z poprzedniego tygodnia.",
    "3. Kolumna „Kontrola” ma pokazywać OK albo Rozgrzewka. Czerwone pole mówi, co poprawić.",
    "4. Zapisz plik jako .xlsx. W aplikacji: Plan, „Wgraj plan z Excela”, arkusz „Nowy”, „Użyj tego planu”.",
)
FIELDS = (
    ("Trening 1, Trening 2…", "Trening 1", "Nazwę możesz zmienić, na przykład na „Góra 1”. Puste treningi są pomijane."),
    ("Nazwa ćwiczenia", "Przysiad ze sztangą", "Każde ćwiczenie w osobnym wierszu. Ta sama nazwa w kolejnych planach łączy wyniki w jeden wykres."),
    ("Sprzęt", "Sztanga", "Wybierz z listy. Od tego zależą skok ciężaru i rysunek talerzy. Puste pole: aplikacja zgaduje po nazwie."),
    ("Ciężar", "RPE 7", "Jak ciężko ma być w skali do 10. „RIR 2” też działa. Może zostać puste. Kilogramy wpisujesz dopiero na treningu."),
    ("Powtórzenia", "10  albo  8/12  albo  8-12", "Od 8 do 12 powtórzeń. 10/10 znaczy 10 na stronę. Dopisek po liczbie, np. „12 na stronę”, pokaże się przy ćwiczeniu."),
    ("Powtórzenia na czas", "30s  albo  20/30s  albo  1 min", "Czas zamiast powtórzeń. Aplikacja włączy wtedy stoper."),
    ("Serie", "3", "Sama liczba."),
    ("Przerwa", "90s  albo  60/90s  albo  2 min", "Gdy nie wpiszesz żadnej, będzie 60–90 s."),
    ("Rozgrzewka", "Nazwa bez powtórzeń i serii", "Taki wiersz trafia do rozgrzewki. Opis, co najmniej 13 znaków, wpisz w pole „Ciężar” tygodnia 1."),
    ("Film z YouTube", "Link na nazwie ćwiczenia", "Zaznacz nazwę, wybierz Wstaw, Link i wklej adres. Link dodasz też później w aplikacji: Plan, dotknij ćwiczenia."),
)


def guide(ws):
    ws.sheet_view.showGridLines = False
    for c, w in {"A": 24, "B": 34, "C": 66}.items():
        ws.column_dimensions[c].width = w
    r = 1

    def put(vals, bold=False, bg=None, size=10, color="000000", h=20, merge=False):
        nonlocal r
        for c in range(1, 4):
            x = ws.cell(r, c, vals[c - 1] if c <= len(vals) else None)
            x.font = Font(name=FONT, bold=bold or (c == 1 and len(vals) > 1), size=size, color=color)
            x.alignment, x.number_format = Alignment(wrap_text=True, vertical="center"), "@"
            if bg:
                x.fill = bg
            if len(vals) > 1:
                x.border = Border(bottom=LINE)
        if merge:
            ws.merge_cells(start_row=r, end_row=r, start_column=1, end_column=3)
        ws.row_dimensions[r].height = h
        r += 1

    put(["Szablon planu treningowego do BeltOps"], True, DARK, 15, "FFFFFF", 32, True)
    r += 1
    for t in STEPS:
        put([t], merge=True, h=22)
    r += 1
    put(["Pole", "Jak wpisać", "Co warto wiedzieć"], True, MID)
    for v in FIELDS:
        put(v, h=36)
    r += 1
    put(["Nie zmieniaj nagłówków kolumn, bo po nich aplikacja rozpoznaje plan. Możesz dodać kolejne tygodnie, do 12: skopiuj cztery kolumny tygodnia w prawo. "
         "Nazwa arkusza staje się nazwą planu, więc możesz ją zmienić."], merge=True, h=36)
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToHeight = 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True


Y = "https://www.youtube.com/results?search_query="
EXAMPLE = [
    ("Trening 1", [
        ("Krążenia bioder", None, [["2 minuty spokojnie, bez bólu"]], None),
        ("Przysiad ze sztangą", "bb", [["RPE 7", "8/10", 3, "90/120s"], ["RPE 8"], ["RPE 8", "6/8", 4], ["RPE 6", "8/10", 2]], Y + "barbell+back+squat+technique"),
        ("Wyciskanie hantli leżąc", "db", [["RPE 7", "8/12", 3, "90s"]], Y + "dumbbell+bench+press+technique"),
        ("Wiosłowanie hantlem jednorącz", "db", [["RPE 7", "10/12 na stronę", 3, "60/90s"]], None),
        ("Plank", "bw", [[None, "30/45s", 3, "60s"]], None)]),
    ("Trening 2", [
        ("Krążenia ramion", None, [["10 powtórzeń w każdą stronę"]], None),
        ("Martwy ciąg rumuński", "bb", [["RPE 7", "8/10", 3, "2 min"]], None),
        ("Ściąganie drążka wyciągu", "other", [["RPE 7", "10/12", 3, "60/90s"]], None),
        ("Goblet squat", "kb", [["RPE 8", "12", 3, "90s"]], None),
        ("Spacer farmera", "kb", [["RPE 8", "30/40s", 3, "60s"]], None)]),
]


def main(path):
    wb = Workbook()
    wb.properties.creator, wb.properties.title = "BeltOps", "Szablon planu treningowego"
    guide(wb.active)
    wb.active.title = "Instrukcja"
    write_plan(wb.create_sheet("Przykład"), EXAMPLE, check=True, rows=8)
    write_plan(wb.create_sheet("Nowy"), [], blocks=6, check=True)  # ostatni arkusz: aplikacja podpowiada go domyślnie
    wb.save(path)


if __name__ == "__main__":
    main(sys.argv[1])
