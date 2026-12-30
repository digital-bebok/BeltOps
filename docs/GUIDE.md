# BeltOps: user guide

[Wersja polska](INSTRUKCJA.md)

A training log for the iPhone. It runs on your computer in one Docker container, and on the phone it is an icon on the home screen.
The Excel template also explains the plan step by step: Plan tab, "Get the plan template".

## 1. Start (once)

Install and start Docker Desktop. In Terminal, in the app's folder:

    docker compose up -d --build

Open http://localhost:8420 and set a 4-digit PIN. Do this **before** step 2.
Then upload a plan from Excel (see "Plan in Excel") and enter your body weight in the Progress tab. Calories depend on it.

After the computer restarts, the app comes up together with Docker (turn on start at login in Docker Desktop).

## 2. Access from the iPhone (Tailscale)

1. Install Tailscale on the Mac and the iPhone, and sign in to the same account on both.
2. On the Mac:

       tailscale serve --bg 8420

   If Terminal doesn't know the `tailscale` command:

       /Applications/Tailscale.app/Contents/MacOS/Tailscale serve --bg 8420

   The first time, Tailscale asks you to turn on HTTPS. Then it shows an address like `https://….ts.net`.
3. On the iPhone, open that address in Safari, choose Share, then "Add to Home Screen".
4. Start the app from the icon and log in there.

Don't use `tailscale funnel` or any other public address: a 4-digit PIN is only enough
when nothing but your own devices can reach the app.

## When the Mac is asleep

Training still works. It is saved on the phone and sent once the connection is back.
You only need a connection to log in, upload a plan and get Excel files.

## Counter and cabin

Every finished workout (gym, BJJ, boxing, other) is one of the 32 pieces of a cabin. After 32, the next cabin starts.
A break never takes anything away. Only deleting a workout removes its piece.

## Tools and "Show it off"

You earn each of the six tools once and keep it forever, even if you delete a workout later. Each adds something to the cabin.
Workouts from before an update count too.
Cabin, "Show it off" makes a picture for a story or a post. It is made on the phone and only goes where you send it.
It never shows your body weight, plan or name.

## Gym workout

- Cardio: rower or air bike, 3–5 minutes. The countdown saves itself. The app remembers your last choice.
- Timed exercises (such as planks) have a stopwatch under the sets: 5 s to get ready, a signal at the target, and Stop saves the set.
  For one-sided exercises it times both sides and saves the shorter time. You can turn this off under the stopwatch.
- The rest timer runs between sets of one exercise, but not after the last set.
- The weight suggestion looks at your last workout. All sets at the top of the range and RPE up to 8: the next weight.
  If some sets were lighter: the same top weight in one more set. At RPE 9–10 it suggests nothing.
- Under the sets you see what is up next. Tap an exercise to swap it with the next one, in this workout only.
- Sauna is the last step, after the jump rope. It counts down 15 minutes (or 10 or 20), also with the phone locked, but then without a signal.
  It doesn't count towards gym time or calories. You can also finish without it.
- Set the dumbbell step at your gym in the Plan tab, "Bar and calories".

## Jump rope and intervals

Start, Stop and Resume are one wide button. Tapping the number or the forest does the same.
You start separate intervals (jump rope, Tabata, boxing or your own times) from the Today screen. Once saved, they count as a workout.
To hear the signal between work and rest, the ringer must be on and the screen unlocked.

## Videos

The button appears for exercises with a link in Excel. On the iPhone it opens the YouTube app.
You can also add a link yourself: Plan, tap the exercise, "Video link".

## Plan in Excel

1. Plan tab, "Get the plan template". The file has a Guide, an Example and an empty sheet, "New".
2. Fill in "New". The "Check" column shows OK or what to fix.
3. Plan tab, "Upload plan from Excel", then choose the file and the sheet. The app shows the whole plan as it read it.
4. Check the sets, reps and rest before you tap "Use this plan". Results from earlier plans stay.

A coach's plan in another layout usually works too, if it has these columns: exercise, intensity, reps, sets, rest.

| Field | What the app understands |
|---|---|
| Reps | `10`, `8/12`, `8-12`, `8 to 12`, `10/10` (per side), `12 per side`, `3x10` |
| Time | `30s`, `20/30s`, `30 sec`, `1 min`, `1:30` |
| Rest | `90s`, `60/90s`, `2 min`, `1-2 min`, `1:30`, or just `2` (minutes) |
| Intensity | `RPE 7`, `@8`, `RIR 2`. Kilograms in the plan are not read |
| Equipment | Barbell, Dumbbells, Kettlebell, Bodyweight, Machine. If empty, the app guesses from the name |

The file must be saved as `.xlsx`, without a password. From Numbers and Google Sheets, export to Excel.

## Excel for your coach

Plan tab, "Get Excel for your coach". The sheets:

- **Results**: weight, reps, sets, RPE and your notes, week by week. If you did a workout twice in a week, you see the last one.
- **Plan**: the current plan in the template layout. Your coach can edit it and you upload the same file again.
- **Progress**: the first, best and latest result in each exercise.
- **Sets**, **Activities and calories**, **Weight**: full lists with filters.

## Language

The app is in English and Polish. Switch in the Plan tab, "Wersja polska", or on the login screen.
The choice applies to this phone only. The template, the coach's Excel and messages follow it.
Exercise names and your notes stay as they were typed.

## Calories

Calories = (MET − 1) × body weight × hours, so energy above resting. MET values:

| Activity | MET | Source |
|---|---|---|
| Gym, sets of 8–15 reps | 3.5 | 2024 Compendium, 02054 |
| Jump rope, jumping time only | 11.8 | 2024 Compendium, 15551 |
| BJJ or boxing, technique | 5.3 | 2024 Compendium, 15425 |
| BJJ or boxing, mixed | 7.5 | a value in between |
| BJJ or boxing, hard sparring | 10.3 | 2024 Compendium, 15430 |

This is an estimate. https://pacompendium.com

## PIN, backups, updates

- Change the PIN in the Plan tab. After you log in, the phone remembers you for 180 days.
- Forgotten PIN: `docker compose exec dad python -m app.reset_password`
- Backup: Plan tab, "Download a data backup". The server also keeps 14 daily copies in its volume:
  `docker compose cp dad:/data/kopie ./kopie`
- Update after a code change: `docker compose up -d --build`. Your data stays.
- Which version is running: at the very bottom of the Plan tab, or in Terminal `curl -s localhost:8420/api/me`.
- New icon on the iPhone: wait for "Synced" on the Today screen, delete the old icon,
  open the `https://….ts.net` address in Safari and choose "Add to Home Screen" again. Log in with the PIN.
- **Never use** `docker compose down -v`: `-v` deletes your data.

## When something doesn't work

| Problem | What to do |
|---|---|
| The app doesn't open on the phone the first time | Check that Tailscale is on on both the Mac and the iPhone, and that Docker Desktop is running |
| You see an old version | Open the app, close it and open it again. Or tap "Load the new version" at the bottom of the Plan tab |
| "Safe on your phone, but the computer refused it" | Nothing is lost. Update the container and open the app again |
| "No plan found" | Compare the column headings with the template |
| "Too many tries" | After 5 wrong PINs the lock lasts from 1 minute to an hour |
| Port 8420 is in use | Change the first number in `ports` in `docker-compose.yml`, for example `127.0.0.1:8421:8420` |
| The app is empty after a rebuild | Don't save anything on the computer, log in on the phone. The phone gives the new database everything it remembers |

Server log: `docker compose logs --tail 50`.
