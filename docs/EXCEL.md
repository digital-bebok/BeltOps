# Excel plan format

The easiest way is the template: in the app open **Plan**, **Pobierz szablon planu**. The same file is in this repository as [`app/static/szablon-planu.xlsx`](../app/static/szablon-planu.xlsx). It has instructions, a filled-in example (**Przykład**) and an empty sheet (**Nowy**). The first column checks each row while you type.

## Layout

One table per workout, with the workout's title in the row above it. Weeks go side by side, up to 12.

| | Nazwa ćwiczenia | Sprzęt | Tydzień 1 | | | | Tydzień 2 … |
|---|---|---|---|---|---|---|---|
| | | | **Ciężar** | **Powtórzenia** | **Serie** | **Przerwa** | |
| | Przysiad ze sztangą | Sztanga | RPE 7 | 8/10 | 3 | 90/120s | |
| | Plank | Masa ciała | | 30/45s | 3 | 60s | |

A plain table with one heading row also works, in Polish or English: `Exercise`, `RPE`, `Reps`, `Sets`, `Rest`. It needs all of reps, sets and rest.

## Values

| Column | Accepted | Result |
|---|---|---|
| Powtórzenia / Reps | `10`, `8/12`, `8-12`, `8 do 12` | A number or a range |
| | `10/10`, `12 na stronę` | Reps per side, or a note next to the exercise |
| | `3x10` | 3 sets of 10, when the sets column is empty |
| | `30s`, `20/30s`, `30 sek`, `1 min`, `1:30` | A timed exercise |
| | `max` | Kept as 8–12, with a warning |
| Serie / Sets | `3` | 1 to 19. If missing everywhere, 3 is used, with a warning |
| Przerwa / Rest | `90s`, `60/90s`, `2 min`, `1-2 min`, `1:30` | Seconds. A bare 1 to 5 means minutes. If missing, 60–90 s |
| Ciężar / Weight | `RPE 7`, `@8`, `RIR 2` | Target effort. Kilograms are not read, you enter them while training |
| Sprzęt / Equipment | Sztanga, Hantle, Kettlebell, Masa ciała, Maszyna | If empty, guessed from the name |

- **Empty weeks** take the values of the week before.
- **Warm-up:** a row without reps and sets. Its description goes in the first `Ciężar` cell and needs at least 13 characters.
- **Video:** a link on the exercise name.
- **Dates:** Excel likes to turn `6/8` into a date. The app turns it back.
- **Hidden sheets** are skipped.
- Save as `.xlsx` without a password. From Numbers or Google Sheets, export to Excel.

## Export

| Sheet | Content |
|---|---|
| Wyniki … | Results week by week: weight, reps, sets, RPE and notes |
| Plan … | The current plan in the template layout. Edit it and upload the same file again |
| Postępy | First, best and latest result for each exercise |
| Serie, Aktywności i kalorie, Waga | Complete lists with filters |

## Rebuilding the template

```bash
python -m tools.make_template app/static/szablon-planu.xlsx
```

Open the file in Excel or LibreOffice and save it once, so that the check column has values in previews too.
