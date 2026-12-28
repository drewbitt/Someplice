# Someplice for Raycast (Local Extension)

A local Raycast extension for managing your self-hosted Someplice instance—no Raycast Store publishing required.

## Prerequisites

1. Open your Someplice instance's **`/settings`** page.
2. Under **API Tokens**, click the **Raycast / Alfred** preset (`today:read`, `goals:read`, `intentions:read`, `intentions:write`, `focus:read`, `focus:write`) and create a token (`spl_...`).

## Local Setup

```bash
cd integrations/raycast
npm install
npm run dev
```

Or in Raycast run **Import Extension**, select `integrations/raycast/`, and enter:
- **Someplice URL**: e.g. `https://someplice.example` or `http://localhost:3000`
- **API Token**: your `spl_...` token

## Commands

- **Today's Intentions**: Live 1s countdown timer (`ActiveTimerSection`), status/goal filter dropdown, optimistic toggle/delete updates, shortcuts (`⌘E` edit, `⌘⇧A` append, `⌘D` defer/restore, `⌘P` Pomodoro, `⌘H` Hourglass, `⌃X` delete), **Tomorrow Drafts** section (`Edit Drafts`, `Remove Draft` preserving archived-goal drafts, `Clear All Drafts`), and NotDones import.
- **Quick Add Intentions**: Accepts an optional `text` argument; add multiple lines using Intend shorthand (`1) Ship PR\n2a) Run 5k`), pick a goal directly, or append to tomorrow's draft via `POST /api/v1/drafts`.
- **Complete Next Intention** (`no-view`): Instantly mark today's next pending intention done via hotkey with HUD confirmation.
- **Focus Timer**: Live 1s countdown timer with Pause/Resume, ±5m, Save & Stop, and Cancel, or start Pomodoro/Hourglass/Break unassigned or linked to a pending intention.
- **Menu Bar Status**: Live timer countdown (`🍅 18m`) or next action, all pending items (click to complete), Pomodoro/Hourglass on Next, Review Due & NotDones counts, and quick links to Today, Quick Add, and Focus Timer.
