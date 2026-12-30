# BeltOps

A training log for lifting, BJJ and boxing that lives on your iPhone home screen and stores its data on your own computer.
Your coach writes the plan in Excel, you train with the phone, and your coach gets the results back in Excel.

The app is in English and Polish. It starts in your phone's language, and you can switch on the login screen or in **Plan**.
Read the full user guide in [English](docs/GUIDE.md) or [Polish](docs/INSTRUKCJA.md). The Excel format is described in [docs/EXCEL.md](docs/EXCEL.md).

![Today, a set in progress, the cabin and the plan preview](docs/screens.png)

## What it does

- **Plan from Excel.** Upload the coach's `.xlsx`, check the preview, start training. A template with an example is built in.
- **Workout mode.** Sets, reps, weight, RPE, rest timer, set stopwatch, plates for the bar, a queue you can reorder when a machine is taken, warm-up, skipping rope and sauna.
- **Weight suggestions** based on your last session and RPE.
- **Any time, any order.** No fixed training days. BJJ, boxing and interval sessions start with one tap or are logged afterwards.
- **Works offline.** Everything is saved on the phone first and synced when the computer is reachable.
- **Motivation.** Every workout adds one log to a cabin, and breaks never take anything away.
- **English and Polish**, including the Excel template and the export.
- **Export to Excel** with results, progress and a plan sheet the coach can edit and you can upload again.

## Quick start

You need [Docker Desktop](https://www.docker.com/products/docker-desktop/).

```bash
git clone https://github.com/digital-bebok/BeltOps.git
cd BeltOps
docker compose up -d --build
```

1. Open <http://localhost:8420> and set a 4-digit PIN. Do this before you connect the phone.
2. Tap **No plan yet, get the template** to get the Excel template, or **Upload plan** if you already have a plan.
3. Check the preview and tap **Use this plan**.
4. Enter your body weight in **Progress**. Calorie estimates use it.

### On the iPhone

The app is reached over [Tailscale](https://tailscale.com), a private network between your own devices.

1. Install Tailscale on the computer and the iPhone, and sign in to the same account on both.
2. On the computer run `tailscale serve --bg 8420`. On a Mac where the command is not found, use
   `/Applications/Tailscale.app/Contents/MacOS/Tailscale serve --bg 8420`.
3. Open the `https://….ts.net` address in Safari, then choose Share, **Add to Home Screen**.
4. Start the app from the icon and log in with the PIN.

> [!WARNING]
> Never put BeltOps on a public address and do not use `tailscale funnel`. A 4-digit PIN is only enough when nobody but your own devices can reach the app.

## Updating

```bash
git pull
docker compose up -d --build
curl -s localhost:8420/api/me
```

`wersja` in the last line is the running version. Then open the app on the phone, close it and open it again.

> [!CAUTION]
> Your workouts live in a Docker volume. `docker compose down -v` deletes them. Also keep `name`, the service and the volume in `docker-compose.yml` as they are (`dad` is the app's former name): Docker finds the data by those names.

## Backups

- In the app: **Plan**, **Download a data backup**. Restore with **Restore from backup**.
- The server keeps 14 daily copies. Copy them out with `docker compose cp dad:/data/kopie ./kopie`.
- Forgotten PIN: `docker compose exec dad python -m app.reset_password`.

## Optional settings

| Setting | Meaning |
|---|---|
| `seed/plan.xlsx` | A plan loaded on the very first start. Git ignores Excel files in this folder, so your plan stays private |
| `SEED_WEIGHT_KG`, `SEED_WEIGHT_DATE` | Body weight for the very first start |
| `TZ` | Time zone, `Europe/Warsaw` by default |

## Troubleshooting

| Problem | Try |
|---|---|
| The phone cannot open the app | Check that Tailscale is on in both places and Docker Desktop is running |
| The phone shows an old version | Close and reopen the app, or tap **Load the new version** at the bottom of **Plan** |
| "No plan found" when uploading | Compare the column headings with the template, see [docs/EXCEL.md](docs/EXCEL.md) |
| Port 8420 is in use | Change the first number in `ports`, for example `127.0.0.1:8421:8420` |
| Anything else | `docker compose logs --tail 50` |

## Development

FastAPI and SQLite on the server, plain JavaScript in the browser, no build step.

```
app/main.py       server: login, sync, import, export, daily copies
app/importer.py   reads plans from Excel
app/exporter.py   writes the coach's Excel
app/lang.py       language of the current request
app/planxlsx.py   plan sheet layout shared by the template and the export
app/static/       the app (PWA)
tools/            builds the Excel templates
tests/            server, import and export tests
```

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
python -m pytest
DATA_DIR=./data SEED_FILE=./seed/plan.xlsx uvicorn app.main:app --reload --port 8421
```

After a change in `app/static/`, raise the version in two places: `C` in `sw.js` and `VERSION` in `app.js`. A test checks that they match.

Texts stand in the code side by side: `tr('Zapisz', 'Save')`. In `app.js` the language is chosen when the app starts, and it goes to the server in the `X-Lang` header. A test looks for Polish text without a translation. Names saved with workouts (such as `Skakanka`) stay Polish in the data and are translated when shown.

Every entry is a JSON document with a kind (`plan`, `session`, `activity`, `weight`, `settings`, `history`). When two devices change the same entry, the newer change wins.

## Limits

- One user per installation.
- iOS plays the timer sound only while the screen is on and the app is open.
- Calories are estimates from the [2024 Compendium of Physical Activities](https://pacompendium.com), not measurements.

The Archivo font is under the SIL Open Font License, see `app/static/font-license.txt`.
