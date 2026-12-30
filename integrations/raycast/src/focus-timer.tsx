import { Action, ActionPanel, Icon, List } from "@raycast/api";
import { usePromise } from "@raycast/utils";
import { type FocusKind, controlFocus, getFocus, safeGetBaseUrl } from "./api";
import { ActiveTimerSection } from "./components/ActiveTimerSection";
import { makeActionRunner } from "./utils";

type StartOption = {
  label: string;
  kind: FocusKind;
  minutes: number;
  icon: Icon;
  subtitle?: string;
  ok: string;
};

export default function FocusTimerCommand() {
  const { data, isLoading, error, revalidate } = usePromise(getFocus);
  const baseUrl = safeGetBaseUrl();
  const run = makeActionRunner(revalidate);

  if (!baseUrl) {
    return (
      <List>
        <List.EmptyView
          icon={Icon.ExclamationMark}
          title="Invalid Someplice URL"
          description="Someplice URL must start with http:// or https:// in Raycast preferences."
        />
      </List>
    );
  }

  const active = data?.active;
  const prefs = data?.preferences;
  const activeRemaining =
    active && data
      ? Math.max(
          0,
          active.plannedSeconds -
            (active.elapsedSeconds +
              (active.status === "running" && active.lastStartedAt !== null
                ? Math.max(0, (data.now - active.lastStartedAt) / 1000)
                : 0)),
        )
      : 0;
  const activeEndsAt =
    active && active.status === "running" && active.lastStartedAt !== null
      ? new Date(
          active.lastStartedAt +
            (active.plannedSeconds - active.elapsedSeconds) * 1000,
        ).toISOString()
      : null;

  const quickStarts: StartOption[] = prefs
    ? [
        {
          label: "Pomodoro",
          kind: "pomodoro",
          minutes: prefs.workMinutes,
          icon: Icon.Stopwatch,
          subtitle: "Unassigned",
          ok: "Pomodoro started",
        },
        {
          label: "Hourglass",
          kind: "hourglass",
          minutes: prefs.hourglassMinutes,
          icon: Icon.Hourglass,
          subtitle: "Pausable timer",
          ok: "Hourglass started",
        },
        {
          label: "Short Break",
          kind: "break",
          minutes: prefs.shortBreakMinutes,
          icon: Icon.Mug,
          ok: "Break started",
        },
        {
          label: "Long Break",
          kind: "break",
          minutes: prefs.longBreakMinutes,
          icon: Icon.Mug,
          ok: "Long break started",
        },
      ]
    : [];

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
        <List.EmptyView
          icon={Icon.ExclamationMark}
          title="Could not load Focus"
          description={error.message}
        />
      )}

      {active && (
        <ActiveTimerSection
          sectionTitle="Running / Paused"
          timer={{
            id: active.id,
            kind: active.kind,
            status: active.status,
            intentionText: active.intentionText,
            remainingSeconds: activeRemaining,
            endsAt: activeEndsAt,
          }}
          baseUrl={baseUrl}
          onAction={run}
          onExpire={revalidate}
        />
      )}

      {!active && prefs && (
        <List.Section title="Quick Start">
          {quickStarts.map((t) => (
            <List.Item
              key={t.label}
              icon={t.icon}
              title={`Start ${t.label} (${t.minutes}m)`}
              subtitle={t.subtitle}
              actions={
                <ActionPanel>
                  <Action
                    title={`Start ${t.label}`}
                    onAction={() =>
                      run(t.ok, () =>
                        controlFocus({
                          action: "start",
                          kind: t.kind,
                          minutes: t.minutes,
                        }),
                      )
                    }
                  />
                </ActionPanel>
              }
            />
          ))}
        </List.Section>
      )}

      {!active && prefs && data && data.intentions.length > 0 && (
        <List.Section title="Start on Pending Intention">
          {data.intentions.map((item) => (
            <List.Item
              key={item.id}
              icon={Icon.Circle}
              title={item.text}
              subtitle={item.goalTitle}
              actions={
                <ActionPanel>
                  {(
                    [
                      {
                        kind: "pomodoro",
                        label: "Pomodoro",
                        minutes: prefs.workMinutes,
                      },
                      {
                        kind: "hourglass",
                        label: "Hourglass",
                        minutes: prefs.hourglassMinutes,
                      },
                    ] as const
                  ).map((t) => (
                    <Action
                      key={t.kind}
                      title={`Start ${t.label} (${t.minutes}m)`}
                      onAction={() =>
                        run(`${t.label} started`, () =>
                          controlFocus({
                            action: "start",
                            kind: t.kind,
                            minutes: t.minutes,
                            intentionId: item.id,
                          }),
                        )
                      }
                    />
                  ))}
                </ActionPanel>
              }
            />
          ))}
        </List.Section>
      )}
    </List>
  );
}
