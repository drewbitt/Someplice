import {
  Action,
  ActionPanel,
  Color,
  Form,
  Icon,
  List,
  Toast,
  showToast,
  useNavigation,
} from "@raycast/api";
import { usePromise } from "@raycast/utils";
import { useState } from "react";
import {
  type Intention,
  appendIntention,
  controlFocus,
  createIntention,
  deleteIntention,
  formatRemaining,
  getBaseUrl,
  getToday,
  patchIntention,
} from "./api";

function AppendForm({ intention, onDone }: { intention: Intention; onDone: () => void }) {
  const { pop } = useNavigation();
  const [text, setText] = useState("");

  async function handleSubmit() {
    const trimmed = text.trim();
    if (!trimmed) return;
    try {
      await appendIntention(intention.id, trimmed);
      await showToast({ style: Toast.Style.Success, title: "Appended to intention" });
      onDone();
      pop();
    } catch (error) {
      await showToast({
        style: Toast.Style.Failure,
        title: "Failed to append",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return (
    <Form
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Append Text" onSubmit={handleSubmit} />
        </ActionPanel>
      }
    >
      <Form.Description text={`Appending to: ${intention.text}`} />
      <Form.TextField id="text" title="Text" value={text} onChange={setText} />
    </Form>
  );
}

export default function TodayCommand() {
  const { data, isLoading, error, revalidate } = usePromise(getToday);
  const baseUrl = getBaseUrl();

  async function runAction(label: string, fn: () => Promise<unknown>) {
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

  const goalOrder = new Map((data?.goals ?? []).map((g) => [g.id, g.orderNumber]));
  const goalTitle = new Map((data?.goals ?? []).map((g) => [g.id, g.title]));

  return (
    <List isLoading={isLoading} navigationTitle={data ? `Today · ${data.day}` : "Someplice Today"}>
      {error && (
        <List.EmptyView
          icon={Icon.ExclamationMark}
          title="Could not load Someplice"
          description={error.message}
        />
      )}

      {data?.timer && (
        <List.Section title="Active Focus Timer">
          <List.Item
            icon={{ source: Icon.Clock, tintColor: Color.Blue }}
            title={`${data.timer.kind} · ${formatRemaining(data.timer.remainingSeconds)} left`}
            subtitle={data.timer.intentionText ?? "Unassigned session"}
            accessories={[{ tag: data.timer.status }]}
            actions={
              <ActionPanel>
                {data.timer.kind === "hourglass" && (
                  <Action
                    title={data.timer.status === "paused" ? "Resume Timer" : "Pause Timer"}
                    icon={data.timer.status === "paused" ? Icon.Play : Icon.Pause}
                    onAction={() =>
                      runAction(
                        data.timer?.status === "paused" ? "Timer resumed" : "Timer paused",
                        () =>
                          controlFocus({
                            action: data.timer?.status === "paused" ? "resume" : "pause",
                          })
                      )
                    }
                  />
                )}
                {data.timer.kind === "hourglass" && (
                  <Action
                    title="Save & Stop"
                    icon={Icon.Stop}
                    onAction={() => runAction("Timer saved & stopped", () => controlFocus({ action: "stop" }))}
                  />
                )}
                <Action
                  title="Cancel Timer"
                  style={Action.Style.Destructive}
                  icon={Icon.XMarkCircle}
                  onAction={() => runAction("Timer cancelled", () => controlFocus({ action: "cancel" }))}
                />
                <Action.OpenInBrowser title="Open Focus View" url={`${baseUrl}/today?view=focus`} />
              </ActionPanel>
            }
          />
        </List.Section>
      )}

      {data?.hasOutstandingReview && data.outstandingReviewDate && (
        <List.Section title="Review Due">
          <List.Item
            icon={{ source: Icon.Calendar, tintColor: Color.Orange }}
            title={`Finish reviewing ${data.outstandingReviewDate}`}
            subtitle="Open Someplice in browser to complete your outcome review"
            actions={
              <ActionPanel>
                <Action.OpenInBrowser title="Open Review" url={`${baseUrl}/today`} />
              </ActionPanel>
            }
          />
        </List.Section>
      )}

      {data && (
        <List.Section title={`Intentions (${data.intentions.length})`}>
          {data.intentions.map((item) => {
            const slot = goalOrder.get(item.goalId);
            const prefix = slot ? `${slot}${item.subIntentionQualifier ?? ""}) ` : "";
            const icon =
              item.status === "done"
                ? { source: Icon.CheckCircle, tintColor: Color.Green }
                : item.status === "not_today"
                  ? { source: Icon.MinusCircle, tintColor: Color.SecondaryText }
                  : { source: Icon.Circle, tintColor: Color.Blue };
            return (
              <List.Item
                key={item.id}
                icon={icon}
                title={`${prefix}${item.text}`}
                subtitle={goalTitle.get(item.goalId)}
                accessories={[{ tag: item.status === "not_today" ? "deferred" : item.status }]}
                actions={
                  <ActionPanel>
                    <Action
                      title={item.status === "done" ? "Mark Pending" : "Mark Done"}
                      icon={item.status === "done" ? Icon.Circle : Icon.CheckCircle}
                      onAction={() =>
                        runAction(item.status === "done" ? "Marked pending" : "Marked done", () =>
                          patchIntention(item.id, { status: item.status === "done" ? "pending" : "done" })
                        )
                      }
                    />
                    <Action.Push
                      title="Append Text"
                      icon={Icon.Pencil}
                      target={<AppendForm intention={item} onDone={revalidate} />}
                    />
                    <Action
                      title={item.status === "not_today" ? "Restore to Pending" : "Mark Not Today"}
                      icon={Icon.ArrowCounterClockwise}
                      onAction={() =>
                        runAction("Updated status", () =>
                          patchIntention(item.id, {
                            status: item.status === "not_today" ? "pending" : "not_today",
                          })
                        )
                      }
                    />
                    {!data.timer && item.status === "pending" && (
                      <Action
                        title="Start Pomodoro"
                        icon={Icon.Clock}
                        onAction={() =>
                          runAction("Pomodoro started", () =>
                            controlFocus({ action: "start", kind: "pomodoro", intentionId: item.id })
                          )
                        }
                      />
                    )}
                    <Action
                      title="Delete Intention"
                      style={Action.Style.Destructive}
                      icon={Icon.Trash}
                      onAction={() => runAction("Intention deleted", () => deleteIntention(item.id))}
                    />
                    <Action.OpenInBrowser title="Open Today" url={`${baseUrl}/today`} />
                  </ActionPanel>
                }
              />
            );
          })}
        </List.Section>
      )}

      {data && data.notDones.length > 0 && (
        <List.Section title={`NotDones (${data.notDones.length})`}>
          {data.notDones.map((item) => {
            const slot = goalOrder.get(item.goalId);
            const parens = ")".repeat(1 + item.missCount);
            const prefix = slot ? `${slot}${item.subIntentionQualifier ?? ""}${parens} ` : "";
            return (
              <List.Item
                key={item.id}
                icon={{ source: Icon.RotateClockwise, tintColor: Color.Yellow }}
                title={`${prefix}${item.text}`}
                subtitle={`${item.day} · ${item.status === "not_today" ? "Deferred" : "Unfinished"}`}
                actions={
                  <ActionPanel>
                    <Action
                      title="Bring Into Today"
                      icon={Icon.Plus}
                      onAction={() =>
                        runAction("Added to today", () =>
                          createIntention({
                            goalId: item.goalId,
                            text: item.text.replace(/ ⟶ .*$/, "").trim(),
                            subIntentionQualifier: item.subIntentionQualifier,
                          })
                        )
                      }
                    />
                  </ActionPanel>
                }
              />
            );
          })}
        </List.Section>
      )}
    </List>
  );
}
