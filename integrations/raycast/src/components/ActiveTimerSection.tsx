import {
  Action,
  ActionPanel,
  Color,
  Icon,
  type Image,
  List,
} from "@raycast/api";
import { useEffect, useRef, useState } from "react";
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
    id?: string;
    kind: FocusKind;
    status: string;
    intentionText: string | null;
    remainingSeconds: number;
    endsAt?: string | null;
  };
  baseUrl: string;
  onAction: ActionRunner;
  onExpire?: () => void;
}

function computeRemaining(
  status: string,
  remainingSeconds: number,
  endsAt: string | null | undefined,
  fallbackTarget: number,
): number {
  if (status !== "running") return remainingSeconds;
  const parsedEnd = endsAt ? Date.parse(endsAt) : NaN;
  const target = Number.isFinite(parsedEnd) ? parsedEnd : fallbackTarget;
  return Math.max(0, (target - Date.now()) / 1000);
}

export function ActiveTimerSection({
  sectionTitle,
  timer,
  baseUrl,
  onAction,
  onExpire,
}: ActiveTimerProps) {
  const { id: sessionId, kind, status, intentionText, remainingSeconds, endsAt } = timer;
  const isPaused = status === "paused";
  const expiredKeyRef = useRef<string | null>(null);
  const expiryKey = `${sessionId ?? `${kind}:${intentionText ?? ""}`}:${endsAt ?? ""}`;
  const [liveRemaining, setLiveRemaining] = useState(() =>
    computeRemaining(status, remainingSeconds, endsAt, Date.now() + remainingSeconds * 1000),
  );

  useEffect(() => {
    const fallbackTarget = Date.now() + remainingSeconds * 1000;
    const initial = computeRemaining(status, remainingSeconds, endsAt, fallbackTarget);
    setLiveRemaining(initial);
    if (status !== "running") {
      expiredKeyRef.current = null;
      return;
    }
    if (initial <= 0) {
      if (expiredKeyRef.current !== expiryKey) {
        expiredKeyRef.current = expiryKey;
        onExpire?.();
      }
      return;
    }
    const id = setInterval(() => {
      const next = computeRemaining(status, remainingSeconds, endsAt, fallbackTarget);
      setLiveRemaining(next);
      if (next <= 0 && expiredKeyRef.current !== expiryKey) {
        expiredKeyRef.current = expiryKey;
        clearInterval(id);
        onExpire?.();
      }
    }, 1000);
    return () => clearInterval(id);
  }, [status, remainingSeconds, endsAt, expiryKey, onExpire]);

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
