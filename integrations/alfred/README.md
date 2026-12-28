# Someplice for Alfred 5 (Zero-Dependency Workflow)

A local Alfred 5 workflow powered by Python 3's standard library—no pip installs or external dependencies required.

## Install

```bash
cd integrations/alfred
./build-workflow.sh
open dist/Someplice.alfredworkflow
```

When Alfred prompts for workflow configuration, enter:
- **Someplice URL**: e.g. `https://someplice.example` or `http://localhost:3000`
- **API Token**: a token created in **`/settings`** using the **Raycast / Alfred** preset

## Keywords

- **`sp [filter]`** — Today's intentions, active timer (auto-refreshes every 1s while running), review due link, and NotDones
  - `Enter`: toggle done/pending (or bring a NotDone into today / open review)
  - `⌘ Enter`: start Pomodoro on intention (or pause/resume Hourglass)
  - `⇧ Enter`: start Hourglass on pending intention
  - `⌥ Enter`: mark Not Today / restore to pending
  - `⌃ Enter`: open Today in browser
- **`spa [shorthand]`** — Live goal prefix hints (cached 60s) and quick-add via `POST /api/v1/intentions/batch` (e.g. `spa 1) Ship release`; `⌘ Enter` saves as tomorrow's draft instead via `POST /api/v1/drafts`)
- **`spd [shorthand]`** — View saved tomorrow drafts (`Enter`: open Today, `⌘ Enter`: remove one draft preserving archived-goal drafts, or clear all) or append a draft line via `POST /api/v1/drafts`
- **`spf [minutes]`** — Start Pomodoro, Hourglass, Break, custom duration (e.g. `spf 45`), or start directly on a pending intention (`Enter`: Pomodoro, `⌘ Enter`: Hourglass); auto-refreshes every 1s while running

## Tests

```bash
python3 -m unittest discover -s integrations/alfred -v
```
