import {
  Action,
  ActionPanel,
  Color,
  Icon,
  type Image,
  List,
} from "@raycast/api";
import { useEffect, useState } from "react";
import {
  type FocusControlInput,
  type FocusKind,
  controlFocus,
  formatRemaining,
} from "../api";
import { type ActionRunner } from "../utils";

const HOURGLASS_CONTROLS: Array<{
  title: string;
  icon: Image.ImageLike;
  label: string;
  input: FocusControlInput;
}> = [
  {
    title: "Add 5 Minutes",
    icon: Icon.Plus,
    label: "Added 5m",
    input: { action: "adjust", deltaMinutes: 5 },
  },
  {
    title: "Remove 5 Minutes",
    icon: Icon.Minus,
    label: "Removed 5m",
    input: { action: "adjust", deltaMinutes: -5 },
  },
  {
    title: "Save & Stop",
    icon: Icon.Stop,
    label: "Timer saved & stopped",
    input: { action: "stop" },
  },
];

interface ActiveTimerProps {
  sectionTitle: string;
  timer: {
    kind: FocusKind;
    status: string;
    intentionText: string | null;
    remainingSeconds: number;
    endsAt?: string | null;
  };
  baseUrl: string;
  onAction: ActionRunner;
}

export function ActiveTimerSection({
  sectionTitle,
  timer,
  baseUrl,
  onAction,
}: ActiveTimerProps) {
  const { kind, status, intentionText, remainingSeconds, endsAt } = timer;
  const isPaused = status === "paused";
  const [liveRemaining, setLiveRemaining] = useState(remainingSeconds);

  useEffect(() => {
    setLiveRemaining(remainingSeconds);
    if (status !== "running") return;
    const syncedAt = Date.now();
    const parsedEnd = endsAt ? Date.parse(endsAt) : NaN;
    const target = Number.isFinite(parsedEnd)
      ? parsedEnd
      : syncedAt + remainingSeconds * 1000;
    const id = setInterval(
      () => setLiveRemaining(Math.max(0, (target - Date.now()) / 1000)),
      1000,
    );
    return () => clearInterval(id);
  }, [status, remainingSeconds, endsAt]);

  return (
    <List.Section title={sectionTitle}>
      <List.Item
        icon={{
          source: Icon.Clock,
          tintColor: isPaused ? Color.Yellow : Color.Blue,
        }}
        title={`${kind} · ${formatRemaining(liveRemaining)} left`}
        subtitle={intentionText ?? "Unassigned session"}
        accessories={[{ tag: status }]}
        actions={
          <ActionPanel>
            {kind === "hourglass" && (
              <Action
                title={isPaused ? "Resume Timer" : "Pause Timer"}
                icon={isPaused ? Icon.Play : Icon.Pause}
                onAction={() =>
                  onAction(isPaused ? "Timer resumed" : "Timer paused", () =>
                    controlFocus({ action: isPaused ? "resume" : "pause" }),
                  )
                }
              />
            )}
            {kind === "hourglass" &&
              HOURGLASS_CONTROLS.map((a) => (
                <Action
                  key={a.title}
                  title={a.title}
                  icon={a.icon}
                  onAction={() =>
                    onAction(a.label, () => controlFocus(a.input))
                  }
                />
              ))}
            <Action
              title="Cancel Timer"
              style={Action.Style.Destructive}
              icon={Icon.XMarkCircle}
              onAction={() =>
                onAction("Timer cancelled", () =>
                  controlFocus({ action: "cancel" }),
                )
              }
            />
            <Action.OpenInBrowser
              title="Open Focus View"
              url={`${baseUrl}/today?view=focus`}
            />
          </ActionPanel>
        }
      />
    </List.Section>
  );
}
