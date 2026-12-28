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

- **Today's Intentions**: View active timer, review due banner, toggle/append/defer/delete intentions, start a 25m Pomodoro, and bring NotDones into today.
- **Quick Add Intentions**: Add multiple lines using Intend shorthand (`1) Ship PR\n2a) Run 5k`) via `POST /api/v1/intentions/batch`, or pick a goal directly.
- **Focus Timer**: Start Pomodoro, Hourglass, Short Break, or Long Break (unassigned or linked to a pending intention), pause/resume, adjust ±5m, save & stop, or cancel.
- **Menu Bar Status**: Live timer countdown (`🍅 18m`) or next pending action with 1-click Complete Next and Start Pomodoro.
