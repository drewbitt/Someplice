import { Action, ActionPanel, Color, Icon, List, Toast, showToast } from "@raycast/api";
import { usePromise } from "@raycast/utils";
import { controlFocus, elapsedText, getBaseUrl, getFocus } from "./focus-helpers";

export default function FocusTimerCommand() {
  const { data, isLoading, error, revalidate } = usePromise(getFocus);
  const baseUrl = getBaseUrl();

  async function run(label: string, fn: () => Promise<unknown>) {
    try {
      await fn();
      await showToast({ style: Toast.Style.Success, title: label });
      await revalidate();
    } catch (err) {
      await showToast({
        style: Toast.Style.Failure,
        title: `Failed: ${label}`,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const active = data?.active ?? null;
  const prefs = data?.preferences;

  return (
    <List
      isLoading={isLoading}
      navigationTitle={
        data
          ? `Focus · ${data.totals.pomodoros} pomodoros · ${Math.round(data.totals.seconds / 60)}m`
          : "Someplice Focus"
      }
    >
      {error && (
        <List.EmptyView icon={Icon.ExclamationMark} title="Could not load Focus" description={error.message} />
      )}

      {active && data && (
        <List.Section title="Running / Paused">
          <List.Item
            icon={{ source: Icon.Clock, tintColor: active.status === "paused" ? Color.Yellow : Color.Blue }}
            title={`${active.kind} · ${elapsedText(active, data.now)} left`}
            subtitle={active.intentionText ?? "Unassigned"}
            accessories={[{ tag: active.status }]}
            actions={
              <ActionPanel>
                {active.kind === "hourglass" && (
                  <Action
                    title={active.status === "paused" ? "Resume" : "Pause"}
                    onAction={() =>
                      run(active.status === "paused" ? "Resumed" : "Paused", () =>
                        controlFocus({ action: active.status === "paused" ? "resume" : "pause" })
                      )
                    }
                  />
                )}
                {active.kind === "hourglass" && (
                  <Action title="Add 5 Minutes" onAction={() => run("Added 5m", () => controlFocus({ action: "adjust", deltaMinutes: 5 }))} />
                )}
                {active.kind === "hourglass" && (
                  <Action title="Remove 5 Minutes" onAction={() => run("Removed 5m", () => controlFocus({ action: "adjust", deltaMinutes: -5 }))} />
                )}
                {active.kind === "hourglass" && (
                  <Action title="Save & Stop" onAction={() => run("Saved & stopped", () => controlFocus({ action: "stop" }))} />
                )}
                <Action
                  title="Cancel Timer"
                  style={Action.Style.Destructive}
                  onAction={() => run("Cancelled", () => controlFocus({ action: "cancel" }))}
                />
                <Action.OpenInBrowser title="Open Focus View" url={`${baseUrl}/today?view=focus`} />
              </ActionPanel>
            }
          />
        </List.Section>
      )}

      {!active && prefs && (
        <List.Section title="Quick Start">
          <List.Item
            icon={Icon.Stopwatch}
            title={`Start Pomodoro (${prefs.workMinutes}m)`}
            subtitle="Unassigned"
            actions={
              <ActionPanel>
                <Action
                  title="Start Pomodoro"
                  onAction={() => run("Pomodoro started", () => controlFocus({ action: "start", kind: "pomodoro", minutes: prefs.workMinutes }))}
                />
              </ActionPanel>
            }
          />
          <List.Item
            icon={Icon.Hourglass}
            title={`Start Hourglass (${prefs.hourglassMinutes}m)`}
            subtitle="Pausable timer"
            actions={
              <ActionPanel>
                <Action
                  title="Start Hourglass"
                  onAction={() => run("Hourglass started", () => controlFocus({ action: "start", kind: "hourglass", minutes: prefs.hourglassMinutes }))}
                />
              </ActionPanel>
            }
          />
          <List.Item
            icon={Icon.Mug}
            title={`Start Short Break (${prefs.shortBreakMinutes}m)`}
            actions={
              <ActionPanel>
                <Action
                  title="Start Short Break"
                  onAction={() => run("Break started", () => controlFocus({ action: "start", kind: "break", minutes: prefs.shortBreakMinutes }))}
                />
              </ActionPanel>
            }
          />
          <List.Item
            icon={Icon.Mug}
            title={`Start Long Break (${prefs.longBreakMinutes}m)`}
            actions={
              <ActionPanel>
                <Action
                  title="Start Long Break"
                  onAction={() => run("Long break started", () => controlFocus({ action: "start", kind: "break", minutes: prefs.longBreakMinutes }))}
                />
              </ActionPanel>
            }
          />
        </List.Section>
      )}

      {!active && data && prefs && data.intentions.length > 0 && (
        <List.Section title="Start on Pending Intention">
          {data.intentions.map((item) => (
            <List.Item
              key={item.id}
              icon={Icon.Circle}
              title={item.text}
              subtitle={item.goalTitle}
              actions={
                <ActionPanel>
                  <Action
                    title={`Start Pomodoro (${prefs.workMinutes}m)`}
                    onAction={() =>
                      run("Pomodoro started", () =>
                        controlFocus({ action: "start", kind: "pomodoro", minutes: prefs.workMinutes, intentionId: item.id })
                      )
                    }
                  />
                  <Action
                    title={`Start Hourglass (${prefs.hourglassMinutes}m)`}
                    onAction={() =>
                      run("Hourglass started", () =>
                        controlFocus({ action: "start", kind: "hourglass", minutes: prefs.hourglassMinutes, intentionId: item.id })
                      )
                    }
                  />
                </ActionPanel>
              }
            />
          ))}
        </List.Section>
      )}
    </List>
  );
}
