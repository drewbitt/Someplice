import {
  Icon,
  LaunchType,
  MenuBarExtra,
  launchCommand,
  open,
  showHUD,
} from "@raycast/api";
import { usePromise } from "@raycast/utils";
import { controlFocus, getToday, patchIntention, safeGetBaseUrl } from "./api";
import { goalPrefix } from "./utils";

const NEXT_STARTS = [
  { kind: "pomodoro", icon: Icon.Stopwatch, label: "Pomodoro" },
  { kind: "hourglass", icon: Icon.Hourglass, label: "Hourglass" },
] as const;

export default function MenuBarCommand() {
  const { data, isLoading, error, revalidate } = usePromise(getToday);
  const baseUrl = safeGetBaseUrl();

  if (!baseUrl) {
    return (
      <MenuBarExtra icon={Icon.CheckCircle} title="SP!" tooltip="Someplice">
        <MenuBarExtra.Item title="Invalid Someplice URL — check preferences" />
      </MenuBarExtra>
    );
  }

  async function runAction(fn: () => Promise<unknown>) {
    try {
      await fn();
      await revalidate();
    } catch (err) {
      await showHUD(
        `Someplice error: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async function openCommand(name: string) {
    try {
      await launchCommand({ name, type: LaunchType.UserInitiated });
    } catch (err) {
      await showHUD(
        `Could not open ${name}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const timer = data?.timer;
  const next = data?.nextAction;
  const pending = (data?.intentions ?? []).filter(
    (item) => item.status === "pending",
  );
  const goalOrder = new Map(
    (data?.goals ?? []).map((g) => [g.id, g.orderNumber]),
  );
  const timerRemaining = (() => {
    if (!timer) return 0;
    if (timer.status === "running" && timer.endsAt) {
      const parsedEnd = Date.parse(timer.endsAt);
      if (Number.isFinite(parsedEnd)) {
        return Math.max(0, (parsedEnd - Date.now()) / 1000);
      }
    }
    return Math.max(0, timer.remainingSeconds);
  })();
  const timerMins = timer
    ? timerRemaining <= 0
      ? 0
      : Math.max(1, Math.ceil(timerRemaining / 60))
    : 0;

  let title = "Someplice";
  if (error) {
    title = "SP!";
  } else if (timer) {
    const glyph =
      timer.kind === "break" ? "☕" : timer.kind === "hourglass" ? "⏳" : "🍅";
    title = `${glyph} ${timerMins}m`;
  } else if (next) {
    const short =
      next.text.length > 22 ? `${next.text.slice(0, 21)}…` : next.text;
    title = `${goalPrefix(goalOrder.get(next.goalId), next.subIntentionQualifier)}${short}`;
  }

  return (
    <MenuBarExtra
      icon={Icon.CheckCircle}
      title={title}
      isLoading={isLoading}
      tooltip="Someplice"
    >
      {error && <MenuBarExtra.Item title={`Error: ${error.message}`} />}
      {timer && (
        <MenuBarExtra.Section title="Active Timer">
          <MenuBarExtra.Item
            title={`${timer.kind}: ${timerMins}m left (${timer.status})`}
            subtitle={timer.intentionText ?? undefined}
          />
          {timer.kind === "hourglass" && (
            <MenuBarExtra.Item
              title={
                timer.status === "paused"
                  ? "Resume Hourglass"
                  : "Pause Hourglass"
              }
              onAction={() =>
                runAction(() =>
                  controlFocus({
                    action: timer.status === "paused" ? "resume" : "pause",
                  }),
                )
              }
            />
          )}
          {timer.kind === "hourglass" && (
            <MenuBarExtra.Item
              title="Save & Stop"
              onAction={() => runAction(() => controlFocus({ action: "stop" }))}
            />
          )}
          <MenuBarExtra.Item
            title="Cancel Timer"
            onAction={() => runAction(() => controlFocus({ action: "cancel" }))}
          />
        </MenuBarExtra.Section>
      )}

      {data?.hasOutstandingReview && data.outstandingReviewDate && (
        <MenuBarExtra.Item
          icon={Icon.Calendar}
          title={`Review Due: ${data.outstandingReviewDate}`}
          onAction={() => open(`${baseUrl}/today`)}
        />
      )}

      {next && !timer && (
        <MenuBarExtra.Section title="Next Action">
          {NEXT_STARTS.map((t) => (
            <MenuBarExtra.Item
              key={t.kind}
              icon={t.icon}
              title={`Start ${t.label} on Next`}
              onAction={() =>
                runAction(() =>
                  controlFocus({
                    action: "start",
                    kind: t.kind,
                    intentionId: next.id,
                  }),
                )
              }
            />
          ))}
        </MenuBarExtra.Section>
      )}

      {pending.length > 0 && (
        <MenuBarExtra.Section title={`Pending (${pending.length})`}>
          {pending.map((item) => (
            <MenuBarExtra.Item
              key={item.id}
              icon={Icon.Circle}
              title={`${goalPrefix(goalOrder.get(item.goalId), item.subIntentionQualifier)}${item.text}`}
              onAction={() =>
                runAction(() => patchIntention(item.id, { status: "done" }))
              }
            />
          ))}
        </MenuBarExtra.Section>
      )}

      {!timer && !next && (
        <MenuBarExtra.Item
          title="Start Pomodoro"
          onAction={() =>
            runAction(() => controlFocus({ action: "start", kind: "pomodoro" }))
          }
        />
      )}

      {data && data.notDones.length > 0 && (
        <MenuBarExtra.Item
          icon={Icon.RotateClockwise}
          title={`NotDones (${data.notDones.length})`}
          onAction={() => open(`${baseUrl}/today`)}
        />
      )}

      <MenuBarExtra.Section>
        <MenuBarExtra.Item
          title="Today's Intentions"
          onAction={() => openCommand("today")}
        />
        <MenuBarExtra.Item
          title="Quick Add"
          onAction={() => openCommand("quick-add")}
        />
        <MenuBarExtra.Item
          title="Focus Timer"
          onAction={() => openCommand("focus-timer")}
        />
        <MenuBarExtra.Item
          title="Open in Browser"
          onAction={() => open(`${baseUrl}/today`)}
        />
      </MenuBarExtra.Section>
    </MenuBarExtra>
  );
}
