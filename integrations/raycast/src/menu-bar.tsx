import { Icon, LaunchType, MenuBarExtra, launchCommand, open, showHUD } from "@raycast/api";
import { usePromise } from "@raycast/utils";
import { controlFocus, getBaseUrl, getToday, patchIntention } from "./api";

export default function MenuBarCommand() {
  const { data, isLoading, error, revalidate } = usePromise(getToday);
  const baseUrl = getBaseUrl();

  async function runAction(fn: () => Promise<unknown>) {
    try {
      await fn();
      await revalidate();
    } catch (err) {
      await showHUD(`Someplice error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function openCommand(name: string) {
    try {
      await launchCommand({ name, type: LaunchType.UserInitiated });
    } catch (err) {
      await showHUD(`Could not open ${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const timer = data?.timer ?? null;
  const next = data?.nextAction ?? null;
  const pending = (data?.intentions ?? []).filter((item) => item.status === "pending");
  const goalOrder = new Map((data?.goals ?? []).map((g) => [g.id, g.orderNumber]));

  let title = "Someplice";
  if (error) {
    title = "SP!";
  } else if (timer) {
    const mins = Math.max(1, Math.ceil(timer.remainingSeconds / 60));
    const glyph = timer.kind === "break" ? "☕" : timer.kind === "hourglass" ? "⏳" : "🍅";
    title = `${glyph} ${mins}m`;
  } else if (next) {
    const slot = goalOrder.get(next.goalId);
    const short = next.text.length > 22 ? `${next.text.slice(0, 21)}…` : next.text;
    title = `${slot ? `${slot}) ` : ""}${short}`;
  }

  return (
    <MenuBarExtra icon={Icon.CheckCircle} title={title} isLoading={isLoading} tooltip="Someplice">
      {error && <MenuBarExtra.Item title={`Error: ${error.message}`} />}
      {timer && (
        <MenuBarExtra.Section title="Active Timer">
          <MenuBarExtra.Item
            title={`${timer.kind}: ${Math.max(1, Math.ceil(timer.remainingSeconds / 60))}m left (${timer.status})`}
            subtitle={timer.intentionText ?? undefined}
          />
          {timer.kind === "hourglass" && (
            <MenuBarExtra.Item
              title={timer.status === "paused" ? "Resume Hourglass" : "Pause Hourglass"}
              onAction={() =>
                runAction(() => controlFocus({ action: timer.status === "paused" ? "resume" : "pause" }))
              }
            />
          )}
          {timer.kind === "hourglass" && (
            <MenuBarExtra.Item title="Save & Stop" onAction={() => runAction(() => controlFocus({ action: "stop" }))} />
          )}
          <MenuBarExtra.Item title="Cancel Timer" onAction={() => runAction(() => controlFocus({ action: "cancel" }))} />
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
          <MenuBarExtra.Item
            icon={Icon.Stopwatch}
            title="Start Pomodoro on Next"
            onAction={() =>
              runAction(() => controlFocus({ action: "start", kind: "pomodoro", intentionId: next.id }))
            }
          />
          <MenuBarExtra.Item
            icon={Icon.Hourglass}
            title="Start Hourglass on Next"
            onAction={() =>
              runAction(() => controlFocus({ action: "start", kind: "hourglass", intentionId: next.id }))
            }
          />
        </MenuBarExtra.Section>
      )}

      {pending.length > 0 && (
        <MenuBarExtra.Section title={`Pending (${pending.length})`}>
          {pending.map((item) => {
            const slot = goalOrder.get(item.goalId);
            const prefix = slot ? `${slot}${item.subIntentionQualifier ?? ""}) ` : "";
            return (
              <MenuBarExtra.Item
                key={item.id}
                icon={Icon.Circle}
                title={`${prefix}${item.text}`}
                onAction={() => runAction(() => patchIntention(item.id, { status: "done" }))}
              />
            );
          })}
        </MenuBarExtra.Section>
      )}

      {!timer && !next && (
        <MenuBarExtra.Item
          title="Start Pomodoro"
          onAction={() => runAction(() => controlFocus({ action: "start", kind: "pomodoro" }))}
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
        <MenuBarExtra.Item title="Today's Intentions" onAction={() => openCommand("today")} />
        <MenuBarExtra.Item title="Quick Add" onAction={() => openCommand("quick-add")} />
        <MenuBarExtra.Item title="Focus Timer" onAction={() => openCommand("focus-timer")} />
        <MenuBarExtra.Item title="Open in Browser" onAction={() => open(`${baseUrl}/today`)} />
      </MenuBarExtra.Section>
    </MenuBarExtra>
  );
}
