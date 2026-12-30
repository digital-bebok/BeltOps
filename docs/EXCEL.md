# Excel plan format

The easiest way is the template: in the app open **Plan**, **Get the plan template**. The same files are in this repository in [English](../app/static/plan-template.xlsx) and [Polish](../app/static/szablon-planu.xlsx). The template has a guide, a filled-in example (**Example**) and an empty sheet (**New**). The first column checks each row while you type.

## Layout

One table per workout, with the workout's title in the row above it. Weeks go side by side, up to 12.

| | Exercise | Equipment | Week 1 | | | | Week 2 … |
|---|---|---|---|---|---|---|---|
| | | | **Intensity** | **Reps** | **Sets** | **Rest** | |
| | Barbell squat | Barbell | RPE 7 | 8/10 | 3 | 90/120s | |
| | Plank | Bodyweight | | 30/45s | 3 | 60s | |

Polish and English headings both work, whatever language the app is in: Nazwa ćwiczenia, Sprzęt, Ciężar, Powtórzenia, Serie, Przerwa.

A plain table with one heading row also works: `Exercise`, `RPE`, `Reps`, `Sets`, `Rest`. It needs all of reps, sets and rest.

## Values

| Column | Accepted | Result |
|---|---|---|
| Reps / Powtórzenia | `10`, `8/12`, `8-12`, `8 to 12` | A number or a range |
| | `10/10`, `12 per side` | Reps per side, or a note next to the exercise |
| | `3x10` | 3 sets of 10, when the sets column is empty |
| | `30s`, `20/30s`, `30 sec`, `1 min`, `1:30` | A timed exercise |
| | `max` | Kept as 8–12, with a warning |
| Sets / Serie | `3` | 1 to 19. If missing everywhere, 3 is used, with a warning |
| Rest / Przerwa | `90s`, `60/90s`, `2 min`, `1-2 min`, `1:30` | Seconds. A bare 1 to 5 means minutes. If missing, 60–90 s |
| Intensity / Ciężar (also Weight, Load) | `RPE 7`, `@8`, `RIR 2` | Target effort. Kilograms are not read, you enter them while training |
| Equipment / Sprzęt | Barbell, Dumbbells, Kettlebell, Bodyweight, Machine | If empty, guessed from the name |

- **Empty weeks** take the values of the week before.
- **Warm-up:** a row without reps and sets. Its description goes in the first `Intensity` cell and needs at least 13 characters.
- **Video:** a link on the exercise name.
- **Dates:** Excel likes to turn `6/8` into a date. The app turns it back.
- **Hidden sheets** are skipped.
- Save as `.xlsx` without a password. From Numbers or Google Sheets, export to Excel.

## Export

The export is in the language of the app.

| Sheet | Content |
|---|---|
| Results … | Results week by week: weight, reps, sets, RPE and notes |
| Plan … | The current plan in the template layout. Edit it and upload the same file again |
| Progress | First, best and latest result for each exercise |
| Sets, Activities and calories, Weight | Complete lists with filters |

## Rebuilding the templates

```bash
python -m tools.make_template en app/static/plan-template.xlsx
python -m tools.make_template pl app/static/szablon-planu.xlsx
```

Open each file in Excel or LibreOffice and save it once, so that the check column has values in previews too.
