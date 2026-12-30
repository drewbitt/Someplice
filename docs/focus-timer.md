# Focus timer

The compact timer and settings button live inline in the **Plan / Focus** header bar (with a wall-clock finish time like `til 3:20` while running); click the clock to open Focus, and the timer stays visible on other pages while active. In Today → Focus you can choose a pending intention (or use **Next up** / **Pick random**), start an auto-detected duration (such as `15m` or `1.5 hours`), add a next action, import from NotDones, take a break, or mark / **Defer to end** / defer an intention without ending the timer. Press `t` on Today or Focus to start the timer (or pause/resume an Hourglass).

- **Pomodoro**: uninterrupted countdown (default 25m); cannot pause. Cancel requires confirmation and earns no credit.
- **Hourglass**: pausable/resumable countdown; saving early records elapsed work only, excluding paused time.
- **Breaks**: started manually (short/long defaults 5m/20m); Today suggests the next break. Long-break interval defaults to every 4 completed Pomodoros per day.

Settings apply before a session starts. Start work from Plan on a pending intention or unassigned. Afterward **Assign focus time**, **Change intention**, or **Today's sessions** credits work (including to checked-off intentions) to an intention from the session's starting day. Intention completion and review verdicts stay separate, and Plan shows each intention's focus totals.

Sessions live in SQLite with one running or paused timer per user. Reloads, closed tabs, and browser sleep recover from timestamps; expiry records at most planned time and never auto-starts another session. Retried starts and stale controls cannot create duplicate sessions or change a newer timer. History keeps its original day and intention text after deletion; interrupted Pomodoros and breaks add no work time.
