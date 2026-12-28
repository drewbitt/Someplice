import { Icon, MenuBarExtra, open, showHUD } from "@raycast/api";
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

  const timer = data?.timer ?? null;
  const next = data?.nextAction ?? null;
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
        <>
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
          <MenuBarExtra.Separator />
        </>
      )}

      {next && (
        <>
          <MenuBarExtra.Item
            title={`Complete Next: ${next.text}`}
            onAction={() => runAction(() => patchIntention(next.id, { status: "done" }))}
          />
          {!timer && (
            <MenuBarExtra.Item
              title="Start Pomodoro on Next"
              onAction={() =>
                runAction(() =>
                  controlFocus({
                    action: "start",
                    kind: "pomodoro",
                    intentionId: next.id,
                  })
                )
              }
            />
          )}
          <MenuBarExtra.Separator />
        </>
      )}

      {!timer && !next && (
        <MenuBarExtra.Item
          title="Start Pomodoro"
          onAction={() => runAction(() => controlFocus({ action: "start", kind: "pomodoro" }))}
        />
      )}

      <MenuBarExtra.Item title="Open Someplice" onAction={() => open(`${baseUrl}/today`)} />
    </MenuBarExtra>
  );
}
