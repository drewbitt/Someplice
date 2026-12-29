# Someplice for Raycast

Local Raycast extension for a self-hosted Someplice instance (no Store publishing needed).

1. In Someplice `/settings` → **API Tokens**, create a token with the **Raycast / Alfred** preset (`spl_...`).
2. Run locally:
   ```bash
   cd integrations/raycast
   npm install
   npm run dev
   ```
   Or run **Import Extension** in Raycast, choose `integrations/raycast/`, and enter **Someplice URL** and **API Token**.

## Commands

- **Today's Intentions**: 1s timer countdown, status/goal filter, optimistic edits, shortcuts (`⌘E` edit, `⌘⇧A` append, `⌘D` defer/restore, `⌘P` Pomodoro, `⌘H` Hourglass, `⌃X` delete), **Tomorrow Drafts** (Edit, Remove one while keeping archived-goal drafts, Clear all), and NotDones import.
- **Quick Add Intentions**: Optional `text` argument; Intend shorthand lines (`1) Ship PR\n2a) Run 5k`) via `POST /api/v1/intentions/batch`, direct goal selection, or tomorrow draft via `POST /api/v1/drafts`.
- **Complete Next Intention** (`no-view`): Marks today's next pending intention done via hotkey with HUD feedback.
- **Focus Timer**: Countdown with Pause/Resume (Hourglass), ±5m, Save & Stop, Cancel, and Pomodoro/Hourglass/Break starts on an intention or unassigned.
- **Menu Bar Status**: Timer countdown (`🍅 18m`) or next action, pending items (click to complete), timer starts on Next, Review Due/NotDones links, and quick links to Today, Quick Add, and Focus Timer.
