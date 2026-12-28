import { Action, ActionPanel, Color, Icon, List } from "@raycast/api";
import { useEffect, useState } from "react";
import { type FocusKind, controlFocus, formatRemaining } from "../api";

export interface ActiveTimerProps {
  sectionTitle: string;
  kind: FocusKind;
  status: string;
  intentionText: string | null;
  remainingSeconds: number;
  endsAt?: string | null;
  baseUrl: string;
  onAction: (label: string, fn: () => Promise<unknown>) => Promise<void>;
}

export function ActiveTimerSection({
  sectionTitle,
  kind,
  status,
  intentionText,
  remainingSeconds,
  endsAt,
  baseUrl,
  onAction,
}: ActiveTimerProps) {
  const isRunning = status === "running";
  const [liveRemaining, setLiveRemaining] = useState(remainingSeconds);

  useEffect(() => {
    setLiveRemaining(remainingSeconds);
    if (!isRunning) return;
    const syncedAt = Date.now();
    const endsAtMs = endsAt ? Date.parse(endsAt) : NaN;
    const id = setInterval(() => {
      const now = Date.now();
      if (Number.isFinite(endsAtMs)) {
        setLiveRemaining(Math.max(0, (endsAtMs - now) / 1000));
      } else {
        setLiveRemaining(Math.max(0, remainingSeconds - (now - syncedAt) / 1000));
      }
    }, 1000);
    return () => clearInterval(id);
  }, [isRunning, remainingSeconds, endsAt]);

  return (
    <List.Section title={sectionTitle}>
      <List.Item
        icon={{ source: Icon.Clock, tintColor: status === "paused" ? Color.Yellow : Color.Blue }}
        title={`${kind} · ${formatRemaining(liveRemaining)} left`}
        subtitle={intentionText ?? "Unassigned session"}
        accessories={[{ tag: status }]}
        actions={
          <ActionPanel>
            {kind === "hourglass" && (
              <Action
                title={status === "paused" ? "Resume Timer" : "Pause Timer"}
                icon={status === "paused" ? Icon.Play : Icon.Pause}
                onAction={() =>
                  onAction(status === "paused" ? "Timer resumed" : "Timer paused", () =>
                    controlFocus({ action: status === "paused" ? "resume" : "pause" })
                  )
                }
              />
            )}
            {kind === "hourglass" && (
              <Action
                title="Add 5 Minutes"
                icon={Icon.Plus}
                onAction={() => onAction("Added 5m", () => controlFocus({ action: "adjust", deltaMinutes: 5 }))}
              />
            )}
            {kind === "hourglass" && (
              <Action
                title="Remove 5 Minutes"
                icon={Icon.Minus}
                onAction={() => onAction("Removed 5m", () => controlFocus({ action: "adjust", deltaMinutes: -5 }))}
              />
            )}
            {kind === "hourglass" && (
              <Action
                title="Save & Stop"
                icon={Icon.Stop}
                onAction={() => onAction("Timer saved & stopped", () => controlFocus({ action: "stop" }))}
              />
            )}
            <Action
              title="Cancel Timer"
              style={Action.Style.Destructive}
              icon={Icon.XMarkCircle}
              onAction={() => onAction("Timer cancelled", () => controlFocus({ action: "cancel" }))}
            />
            <Action.OpenInBrowser title="Open Focus View" url={`${baseUrl}/today?view=focus`} />
          </ActionPanel>
        }
      />
    </List.Section>
  );
}
