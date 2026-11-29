# Focus timer

The timer sits above Today and remains available on other pages while a session is active.

- **Pomodoro:** an uninterrupted countdown, defaulting to 25 minutes. It cannot pause. Cancelling requires confirmation and earns no completed Pomodoro.
- **Hourglass:** a flexible countdown that can pause and resume. Saving early records elapsed work and excludes paused time.
- **Breaks** start when you choose them. After a work block, Today highlights the next break. Short and long breaks default to 5 and 20 minutes. The long-break interval defaults to every four completed Pomodoros that day and can be changed in Timer settings.

Durations can be changed before starting. A work session can start with a pending intention or start unassigned. After it finishes, use **Assign focus time**, **Change intention**, or **Today's sessions** to credit it to an intention from the session's starting day. You can credit intentions you've already checked off. Today shows each intention's total focus time and Pomodoro count. Intention completion and daily review verdicts are separate actions.

Sessions are stored in SQLite, with one running or paused timer per installation. Reloading or returning after browser sleep restores the clock from timestamps. Expiration records at most the planned duration and never starts another session automatically. Retried starts and stale controls cannot create duplicate sessions or change a newer timer.

History retains the original starting day and intention text, including after an intention is deleted. Today shows recent sessions and totals; interrupted Pomodoros and breaks do not contribute recorded work time.

The clock recovers after all tabs have been closed. Completion feedback appears in the app.

In **Today → Focus**, choose a pending intention from **Work on**. Start a timer, mark the intention done, or defer it for today. Completing or deferring an intention clears the picker. An active timer continues to record time for the intention it started with.
