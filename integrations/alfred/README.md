# Someplice for Alfred 5

Local Alfred 5 workflow using Python 3 stdlib only.

## Install

```bash
cd integrations/alfred
./build-workflow.sh
open dist/Someplice.alfredworkflow
```

Enter **Someplice URL** and an **API Token** (from `/settings` → **API Tokens**, **Raycast / Alfred** preset) in workflow configuration.

## Keywords

- **`sp [filter]`** — Today's intentions, active timer (1s auto-refresh while running), review link, and NotDones.
  Modifiers: `Enter` toggle done/pending (or import NotDone / open review), `⌘ Enter` Pomodoro (or pause/resume Hourglass), `⇧ Enter` Hourglass on pending item, `⌥ Enter` defer/restore, `⌃ Enter` open Today in browser.
- **`spa [shorthand]`** — Goal prefix hints (cached 60s) and batch add (`POST /api/v1/intentions/batch`); `⌘ Enter` saves to tomorrow's draft (`POST /api/v1/drafts`).
- **`spd [shorthand]`** — View/append tomorrow drafts. `Enter` opens Today; `⌘ Enter` removes one draft (keeps other archived-goal drafts) or clears all.
- **`spf [minutes]`** — Start Pomodoro, Hourglass, Break, custom minutes (`spf 45`), or a pending intention (`Enter` Pomodoro, `⌘ Enter` Hourglass); 1s refresh while running.

## Tests

```bash
python3 -m unittest discover -s integrations/alfred -v
```
