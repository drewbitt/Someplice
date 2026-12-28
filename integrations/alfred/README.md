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

- **`sp`** — Today's intentions, active timer, review due link, and NotDones
  - `Enter`: toggle done/pending (or bring a NotDone into today / open review)
  - `⌘ Enter`: start 25m Pomodoro on intention (or pause/resume Hourglass)
  - `⌥ Enter`: mark Not Today / restore to pending
  - `⌃ Enter`: open Today in browser
- **`spa <shorthand>`** — Quick-add via `POST /api/v1/intentions/batch` (e.g. `spa 1) Ship release`)
- **`spf [minutes]`** — Start Pomodoro, Hourglass, Break, or custom duration (e.g. `spf 45`), pause/resume, ±5m, save & stop, or cancel

## Tests

```bash
python3 -m unittest discover -s integrations/alfred -v
```
