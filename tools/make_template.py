"""Buduje szablony planu, które aplikacja podaje pod /szablon-planu.xlsx i /plan-template.xlsx.

    python -m tools.make_template pl app/static/szablon-planu.xlsx
    python -m tools.make_template en app/static/plan-template.xlsx

Potem przelicz formuły (otwórz i zapisz w Excelu albo LibreOffice), żeby kolumna „Kontrola” (Check)
była widoczna także w podglądzie na telefonie.
"""
import sys

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font

from app.lang import LANG, tr
from app.planxlsx import DARK, FONT, LINE, MID, write_plan

STEPS_PL = (
    "1. Przejdź do ostatniego arkusza, „Nowy”, i wypełnij żółte pola. Arkusz „Przykład” pokazuje gotowy plan.",
    "2. Jeśli tygodnie są takie same, wypełnij tylko tydzień 1. Puste pola przejmują wartości z poprzedniego tygodnia.",
    "3. Kolumna „Kontrola” ma pokazywać OK albo Rozgrzewka. Czerwone pole mówi, co poprawić.",
    "4. Zapisz plik jako .xlsx. W aplikacji: Plan, „Wgraj plan z Excela”, arkusz „Nowy”, „Użyj tego planu”.",
)
FIELDS_PL = (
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

STEPS_EN = (
    "1. Go to the last sheet, “New”, and fill in the yellow cells. The “Example” sheet shows a finished plan.",
    "2. If the weeks are the same, fill in week 1 only. Empty cells take the values of the week before.",
    "3. The “Check” column should say OK or Warm-up. A red cell tells you what to fix.",
    "4. Save the file as .xlsx. In the app: Plan, “Upload plan from Excel”, sheet “New”, “Use this plan”.",
)
FIELDS_EN = (
    ("Workout 1, Workout 2…", "Workout 1", "You can rename it, for example to “Upper 1”. Empty workouts are skipped."),
    ("Exercise", "Barbell squat", "Each exercise in its own row. The same name in later plans joins the results into one chart."),
    ("Equipment", "Barbell", "Choose from the list. It sets the weight step and the plate drawing. If empty, the app guesses from the name."),
    ("Intensity", "RPE 7", "How hard it should be on a scale to 10. “RIR 2” works too. Can stay empty. You enter kilograms while training."),
    ("Reps", "10  or  8/12  or  8-12", "From 8 to 12 reps. 10/10 means 10 per side. A note after the number, such as “12 per side”, is shown with the exercise."),
    ("Timed exercises", "30s  or  20/30s  or  1 min", "Type a time in Reps. The app then uses a stopwatch."),
    ("Sets", "3", "Just the number."),
    ("Rest", "90s  or  60/90s  or  2 min", "If you enter none, it will be 60–90 s."),
    ("Warm-up", "A name without reps and sets", "Such a row goes to the warm-up. Put its description, at least 13 characters, in the “Intensity” cell of week 1."),
    ("YouTube video", "A link on the exercise name", "Select the name, choose Insert, Link and paste the address. You can also add it later in the app: Plan, tap the exercise."),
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

    put([tr("Szablon planu treningowego do BeltOps", "BeltOps training plan template")], True, DARK, 15, "FFFFFF", 32, True)
    r += 1
    for t in tr(STEPS_PL, STEPS_EN):
        put([t], merge=True, h=22)
    r += 1
    put(tr(["Pole", "Jak wpisać", "Co warto wiedzieć"], ["Field", "What to type", "Good to know"]), True, MID)
    for v in tr(FIELDS_PL, FIELDS_EN):
        put(v, h=36)
    r += 1
    put([tr("Nie zmieniaj nagłówków kolumn, bo po nich aplikacja rozpoznaje plan. Możesz dodać kolejne tygodnie, do 12: skopiuj cztery kolumny tygodnia w prawo. "
         "Nazwa arkusza staje się nazwą planu, więc możesz ją zmienić.",
            "Don't change the column headings, the app finds the plan by them. You can add more weeks, up to 12: copy the four columns of a week to the right. "
            "The sheet name becomes the plan name, so you can change it.")], merge=True, h=36)
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToHeight = 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True


Y = "https://www.youtube.com/results?search_query="
EXAMPLE_PL = [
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

EXAMPLE_EN = [
    ("Workout 1", [
        ("Hip circles", None, [["2 minutes, easy, no pain"]], None),
        ("Barbell squat", "bb", [["RPE 7", "8/10", 3, "90/120s"], ["RPE 8"], ["RPE 8", "6/8", 4], ["RPE 6", "8/10", 2]], Y + "barbell+back+squat+technique"),
        ("Dumbbell bench press", "db", [["RPE 7", "8/12", 3, "90s"]], Y + "dumbbell+bench+press+technique"),
        ("One-arm dumbbell row", "db", [["RPE 7", "10/12 per side", 3, "60/90s"]], None),
        ("Plank", "bw", [[None, "30/45s", 3, "60s"]], None)]),
    ("Workout 2", [
        ("Arm circles", None, [["10 reps in each direction"]], None),
        ("Romanian deadlift", "bb", [["RPE 7", "8/10", 3, "2 min"]], None),
        ("Lat pulldown", "other", [["RPE 7", "10/12", 3, "60/90s"]], None),
        ("Goblet squat", "kb", [["RPE 8", "12", 3, "90s"]], None),
        ("Farmer's walk", "kb", [["RPE 8", "30/40s", 3, "60s"]], None)]),
]


def main(lang, path):
    LANG.set(lang)
    wb = Workbook()
    wb.properties.creator, wb.properties.title = "BeltOps", tr("Szablon planu treningowego", "Training plan template")
    guide(wb.active)
    wb.active.title = tr("Instrukcja", "Guide")
    write_plan(wb.create_sheet(tr("Przykład", "Example")), tr(EXAMPLE_PL, EXAMPLE_EN), check=True, rows=8)
    write_plan(wb.create_sheet(tr("Nowy", "New")), [], blocks=6, check=True)  # ostatni arkusz: aplikacja podpowiada go domyślnie
    wb.save(path)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
