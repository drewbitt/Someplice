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
  type DraftsResponse,
  type Intention,
  type IntentionStatus,
  type TodayResponse,
  appendIntention,
  clearDrafts,
  controlFocus,
  createIntention,
  deleteIntention,
  getBaseUrl,
  getDrafts,
  getToday,
  patchIntention,
  replaceDrafts,
} from "./api";
import { ActiveTimerSection } from "./components/ActiveTimerSection";

interface TodayViewData {
  today: TodayResponse;
  drafts: DraftsResponse;
}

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

function EditIntentionForm({ intention, onDone }: { intention: Intention; onDone: () => void }) {
  const { pop } = useNavigation();
  const [text, setText] = useState(intention.text);

  async function handleSubmit() {
    const trimmed = text.trim();
    if (!trimmed) return;
    try {
      await patchIntention(intention.id, { text: trimmed });
      await showToast({ style: Toast.Style.Success, title: "Intention updated" });
      onDone();
      pop();
    } catch (error) {
      await showToast({
        style: Toast.Style.Failure,
        title: "Failed to update intention",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return (
    <Form
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Save Changes" onSubmit={handleSubmit} />
        </ActionPanel>
      }
    >
      <Form.TextField id="text" title="Intention" value={text} onChange={setText} />
    </Form>
  );
}

function EditDraftsForm({ initialText, onDone }: { initialText: string; onDone: () => void }) {
  const { pop } = useNavigation();
  const [text, setText] = useState(initialText);

  async function handleSubmit() {
    try {
      await replaceDrafts(text);
      await showToast({ style: Toast.Style.Success, title: "Tomorrow drafts saved" });
      onDone();
      pop();
    } catch (error) {
      await showToast({
        style: Toast.Style.Failure,
        title: "Failed to save drafts",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return (
    <Form
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Save Tomorrow Drafts" onSubmit={handleSubmit} />
        </ActionPanel>
      }
    >
      <Form.Description text="Prefills tomorrow's Today box when it starts empty — never auto-commits." />
      <Form.TextArea
        id="drafts"
        title="Drafts"
        placeholder={"1) Ship release\n2a) Run 5k"}
        value={text}
        onChange={setText}
        enableMarkdown={false}
      />
    </Form>
  );
}

async function loadTodayView(): Promise<TodayViewData> {
  const [today, drafts] = await Promise.all([getToday(), getDrafts()]);
  return { today, drafts };
}

export default function TodayCommand() {
  const { data, isLoading, error, revalidate, mutate } = usePromise(loadTodayView);
  const [filter, setFilter] = useState("all");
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

  async function updateStatusOptimistic(item: Intention, nextStatus: IntentionStatus, label: string) {
    if (!data) return;
    try {
      await mutate(patchIntention(item.id, { status: nextStatus }), {
        optimisticUpdate(current) {
          if (!current) return data;
          return {
            ...current,
            today: {
              ...current.today,
              intentions: current.today.intentions.map((row) =>
                row.id === item.id ? { ...row, status: nextStatus } : row
              ),
            },
          };
        },
        shouldRevalidateAfter: true,
      });
      await showToast({ style: Toast.Style.Success, title: label });
    } catch (err) {
      await showToast({
        style: Toast.Style.Failure,
        title: `Failed: ${label}`,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async function deleteOptimistic(item: Intention) {
    if (!data) return;
    try {
      await mutate(deleteIntention(item.id), {
        optimisticUpdate(current) {
          if (!current) return data;
          return {
            ...current,
            today: {
              ...current.today,
              intentions: current.today.intentions.filter((row) => row.id !== item.id),
            },
          };
        },
        shouldRevalidateAfter: true,
      });
      await showToast({ style: Toast.Style.Success, title: "Intention deleted" });
    } catch (err) {
      await showToast({
        style: Toast.Style.Failure,
        title: "Failed: Delete intention",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const today = data?.today;
  const drafts = data?.drafts;
  const goalOrder = new Map((today?.goals ?? []).map((g) => [g.id, g.orderNumber]));
  const goalTitle = new Map((today?.goals ?? []).map((g) => [g.id, g.title]));

  const filteredIntentions = (today?.intentions ?? []).filter((item) => {
    if (filter === "all") return true;
    if (filter.startsWith("goal:")) return String(item.goalId) === filter.slice(5);
    return item.status === filter;
  });

  return (
    <List
      isLoading={isLoading}
      navigationTitle={today ? `Today · ${today.day}` : "Someplice Today"}
      searchBarAccessory={
        <List.Dropdown tooltip="Filter Intentions" value={filter} onChange={setFilter}>
          <List.Dropdown.Item title="All Intentions" value="all" />
          <List.Dropdown.Section title="By Status">
            <List.Dropdown.Item title="Pending" value="pending" />
            <List.Dropdown.Item title="Done" value="done" />
            <List.Dropdown.Item title="Deferred (Not Today)" value="not_today" />
          </List.Dropdown.Section>
          {(today?.goals ?? []).length > 0 && (
            <List.Dropdown.Section title="By Goal">
              {(today?.goals ?? []).map((goal) => (
                <List.Dropdown.Item
                  key={goal.id}
                  title={`${goal.orderNumber}) ${goal.title}`}
                  value={`goal:${goal.id}`}
                />
              ))}
            </List.Dropdown.Section>
          )}
        </List.Dropdown>
      }
    >
      {error && (
        <List.EmptyView
          icon={Icon.ExclamationMark}
          title="Could not load Someplice"
          description={error.message}
        />
      )}

      {today?.timer && (
        <ActiveTimerSection
          sectionTitle="Active Focus Timer"
          kind={today.timer.kind}
          status={today.timer.status}
          intentionText={today.timer.intentionText}
          remainingSeconds={today.timer.remainingSeconds}
          endsAt={today.timer.endsAt}
          baseUrl={baseUrl}
          onAction={runAction}
        />
      )}

      {today?.hasOutstandingReview && today.outstandingReviewDate && (
        <List.Section title="Review Due">
          <List.Item
            icon={{ source: Icon.Calendar, tintColor: Color.Orange }}
            title={`Finish reviewing ${today.outstandingReviewDate}`}
            subtitle="Open Someplice in browser to complete your outcome review"
            actions={
              <ActionPanel>
                <Action.OpenInBrowser title="Open Review" url={`${baseUrl}/today`} />
              </ActionPanel>
            }
          />
        </List.Section>
      )}

      {today && (
        <List.Section title={`Intentions (${filteredIntentions.length})`}>
          {filteredIntentions.map((item) => {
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
                        updateStatusOptimistic(
                          item,
                          item.status === "done" ? "pending" : "done",
                          item.status === "done" ? "Marked pending" : "Marked done"
                        )
                      }
                    />
                    <Action.Push
                      title="Edit Intention"
                      icon={Icon.Pencil}
                      shortcut={{ modifiers: ["cmd"], key: "e" }}
                      target={<EditIntentionForm intention={item} onDone={revalidate} />}
                    />
                    <Action.Push
                      title="Append Text"
                      icon={Icon.PlusSquare}
                      shortcut={{ modifiers: ["cmd", "shift"], key: "a" }}
                      target={<AppendForm intention={item} onDone={revalidate} />}
                    />
                    <Action
                      title={item.status === "not_today" ? "Restore to Pending" : "Mark Not Today"}
                      icon={Icon.ArrowCounterClockwise}
                      shortcut={{ modifiers: ["cmd"], key: "d" }}
                      onAction={() =>
                        updateStatusOptimistic(
                          item,
                          item.status === "not_today" ? "pending" : "not_today",
                          item.status === "not_today" ? "Restored to pending" : "Deferred"
                        )
                      }
                    />
                    {!today.timer && item.status === "pending" && (
                      <Action
                        title="Start Pomodoro"
                        icon={Icon.Stopwatch}
                        shortcut={{ modifiers: ["cmd"], key: "p" }}
                        onAction={() =>
                          runAction("Pomodoro started", () =>
                            controlFocus({ action: "start", kind: "pomodoro", intentionId: item.id })
                          )
                        }
                      />
                    )}
                    {!today.timer && item.status === "pending" && (
                      <Action
                        title="Start Hourglass"
                        icon={Icon.Hourglass}
                        shortcut={{ modifiers: ["cmd"], key: "h" }}
                        onAction={() =>
                          runAction("Hourglass started", () =>
                            controlFocus({ action: "start", kind: "hourglass", intentionId: item.id })
                          )
                        }
                      />
                    )}
                    <Action.Push
                      title="Edit Tomorrow Drafts"
                      icon={Icon.Document}
                      target={<EditDraftsForm initialText={drafts?.text ?? ""} onDone={revalidate} />}
                    />
                    <Action
                      title="Delete Intention"
                      style={Action.Style.Destructive}
                      icon={Icon.Trash}
                      shortcut={{ modifiers: ["ctrl"], key: "x" }}
                      onAction={() => deleteOptimistic(item)}
                    />
                    <Action.OpenInBrowser title="Open Today" url={`${baseUrl}/today`} />
                  </ActionPanel>
                }
              />
            );
          })}
        </List.Section>
      )}

      {drafts && drafts.drafts.length > 0 && (
        <List.Section title={`Tomorrow Drafts (${drafts.drafts.length})`}>
          {drafts.drafts.map((entry) => {
            const slot = goalOrder.get(entry.goalId);
            const label = slot
              ? `${slot}${entry.subIntentionQualifier ?? ""}) ${entry.text}`
              : `[archived] ${entry.text}`;
            return (
              <List.Item
                key={`draft-${entry.id}`}
                icon={{ source: Icon.Document, tintColor: Color.SecondaryText }}
                title={label}
                subtitle="Prefill for next empty day"
                actions={
                  <ActionPanel>
                    <Action.Push
                      title="Edit Drafts"
                      icon={Icon.Pencil}
                      shortcut={{ modifiers: ["cmd"], key: "e" }}
                      target={<EditDraftsForm initialText={drafts.text} onDone={revalidate} />}
                    />
                    <Action
                      title="Remove Draft"
                      icon={Icon.MinusCircle}
                      onAction={() =>
                        runAction("Draft removed", () =>
                          replaceDrafts({
                            items: drafts.drafts
                              .filter((d) => d.id !== entry.id)
                              .map((d) => ({
                                goalId: d.goalId,
                                text: d.text,
                                subIntentionQualifier: d.subIntentionQualifier,
                              })),
                          })
                        )
                      }
                    />
                    <Action
                      title="Clear All Drafts"
                      style={Action.Style.Destructive}
                      icon={Icon.Trash}
                      onAction={() => runAction("Drafts cleared", () => clearDrafts())}
                    />
                    <Action.OpenInBrowser title="Open Today" url={`${baseUrl}/today`} />
                  </ActionPanel>
                }
              />
            );
          })}
        </List.Section>
      )}

      {today && today.notDones.length > 0 && (
        <List.Section title={`NotDones (${today.notDones.length})`}>
          {today.notDones.map((item) => {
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
