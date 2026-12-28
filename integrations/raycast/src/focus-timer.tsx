import { Action, ActionPanel, Icon, List, Toast, showToast } from "@raycast/api";
import { usePromise } from "@raycast/utils";
import { controlFocus, getBaseUrl, getFocus } from "./api";
import { ActiveTimerSection } from "./components/ActiveTimerSection";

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
  const activeRemainingSeconds =
    active && data
      ? Math.max(
          0,
          active.plannedSeconds -
            (active.elapsedSeconds +
              (active.status === "running" && active.lastStartedAt !== null
                ? Math.max(0, (data.now - active.lastStartedAt) / 1000)
                : 0))
        )
      : 0;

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
        <ActiveTimerSection
          sectionTitle="Running / Paused"
          kind={active.kind}
          status={active.status}
          intentionText={active.intentionText}
          remainingSeconds={activeRemainingSeconds}
          endsAt={null}
          baseUrl={baseUrl}
          onAction={run}
        />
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
                  onAction={() =>
                    run("Pomodoro started", () =>
                      controlFocus({ action: "start", kind: "pomodoro", minutes: prefs.workMinutes })
                    )
                  }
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
                  onAction={() =>
                    run("Hourglass started", () =>
                      controlFocus({ action: "start", kind: "hourglass", minutes: prefs.hourglassMinutes })
                    )
                  }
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
                  onAction={() =>
                    run("Break started", () =>
                      controlFocus({ action: "start", kind: "break", minutes: prefs.shortBreakMinutes })
                    )
                  }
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
                  onAction={() =>
                    run("Long break started", () =>
                      controlFocus({ action: "start", kind: "break", minutes: prefs.longBreakMinutes })
                    )
                  }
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
                        controlFocus({
                          action: "start",
                          kind: "pomodoro",
                          minutes: prefs.workMinutes,
                          intentionId: item.id,
                        })
                      )
                    }
                  />
                  <Action
                    title={`Start Hourglass (${prefs.hourglassMinutes}m)`}
                    onAction={() =>
                      run("Hourglass started", () =>
                        controlFocus({
                          action: "start",
                          kind: "hourglass",
                          minutes: prefs.hourglassMinutes,
                          intentionId: item.id,
                        })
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
