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
import { useRef, useState } from "react";
import {
  type DraftItem,
  type Intention,
  appendIntention,
  clearDrafts,
  controlFocus,
  createIntention,
  deleteIntention,
  getDrafts,
  getToday,
  patchIntention,
  replaceDrafts,
  safeGetBaseUrl,
} from "./api";
import { ActiveTimerSection } from "./components/ActiveTimerSection";
import { failToast, goalPrefix, makeActionRunner } from "./utils";

const DRAFT_LINE_RE = /^([1-9])([a-z]{0,3})?\)\s*(\S.*)$/;

const TIMER_STARTS = [
  {
    kind: "pomodoro",
    title: "Start Pomodoro",
    ok: "Pomodoro started",
    icon: Icon.Stopwatch,
    key: "p",
  },
  {
    kind: "hourglass",
    title: "Start Hourglass",
    ok: "Hourglass started",
    icon: Icon.Hourglass,
    key: "h",
  },
] as const;

type TextFormProps = {
  intention: Intention;
  mode: "append" | "edit";
  onDone: () => void;
};

function IntentionTextForm({ intention, mode, onDone }: TextFormProps) {
  const { pop } = useNavigation();
  const isAppend = mode === "append";
  const submittingRef = useRef(false);

  async function handleSubmit({ text }: { text?: string }) {
    if (submittingRef.current) return;
    const trimmed = (text ?? "").trim();
    if (!trimmed) return;
    submittingRef.current = true;
    try {
      await (isAppend
        ? appendIntention(intention.id, trimmed)
        : patchIntention(intention.id, { text: trimmed }));
      await showToast(
        Toast.Style.Success,
        isAppend ? "Appended to intention" : "Intention updated",
      );
      onDone();
      pop();
    } catch (error) {
      await failToast(
        error,
        isAppend ? "Failed to append" : "Failed to update intention",
      );
    } finally {
      submittingRef.current = false;
    }
  }

  return (
    <Form
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title={isAppend ? "Append Text" : "Save Changes"}
            onSubmit={handleSubmit}
          />
        </ActionPanel>
      }
    >
      {isAppend && (
        <Form.Description text={`Appending to: ${intention.text}`} />
      )}
      <Form.TextField
        id="text"
        title={isAppend ? "Text" : "Intention"}
        defaultValue={isAppend ? "" : intention.text}
      />
    </Form>
  );
}

function EditDraftsForm({
  initialText,
  goals,
  drafts,
  onDone,
}: {
  initialText: string;
  goals: Array<{ id: number; orderNumber: number; title: string }>;
  drafts: DraftItem[];
  onDone: () => void;
}) {
  const { pop } = useNavigation();
  const submittingRef = useRef(false);
  const activeGoalIds = new Set(goals.map((g) => g.id));
  const goalByOrder = new Map(goals.map((g) => [g.orderNumber, g.id]));
  const archivedDrafts = drafts.filter((d) => !activeGoalIds.has(d.goalId));

  async function handleSubmit({ drafts: rawDrafts }: { drafts?: string }) {
    if (submittingRef.current) return;
    const lines = (rawDrafts ?? "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const activeItems: Array<{
      goalId: number;
      text: string;
      subIntentionQualifier: string | null;
    }> = [];
    for (const line of lines) {
      const match = DRAFT_LINE_RE.exec(line);
      if (!match) {
        await showToast(
          Toast.Style.Failure,
          "Invalid draft line",
          `Use shorthand like "1) Task": ${line}`,
        );
        return;
      }
      const goalId = goalByOrder.get(Number(match[1]));
      if (goalId === undefined) {
        await showToast(
          Toast.Style.Failure,
          `No active goal ${match[1]}`,
          line,
        );
        return;
      }
      activeItems.push({
        goalId,
        text: match[3].trim(),
        subIntentionQualifier: match[2] || null,
      });
    }
    const items = [
      ...archivedDrafts.map((d) => ({
        goalId: d.goalId,
        text: d.text,
        subIntentionQualifier: d.subIntentionQualifier,
      })),
      ...activeItems,
    ];
    submittingRef.current = true;
    try {
      await replaceDrafts({ items });
      await showToast(Toast.Style.Success, "Tomorrow drafts saved");
      onDone();
      pop();
    } catch (error) {
      await failToast(error, "Failed to save drafts");
    } finally {
      submittingRef.current = false;
    }
  }

  return (
    <Form
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title="Save Tomorrow Drafts"
            onSubmit={handleSubmit}
          />
        </ActionPanel>
      }
    >
      <Form.Description text="Prefills tomorrow's Today box when it starts empty — never auto-commits." />
      {archivedDrafts.length > 0 && (
        <Form.Description
          text={`${archivedDrafts.length} draft item${archivedDrafts.length === 1 ? "" : "s"} for archived goals will be preserved.`}
        />
      )}
      <Form.TextArea
        id="drafts"
        title="Drafts"
        placeholder={"1) Ship release\n2a) Run 5k"}
        defaultValue={initialText}
      />
    </Form>
  );
}

const loadTodayView = () =>
  Promise.all([
    getToday(),
    getDrafts().catch(() => ({ drafts: [], text: "" })),
  ]).then(([today, drafts]) => ({
    today,
    drafts,
  }));

export default function TodayCommand() {
  const { data, isLoading, error, revalidate, mutate } =
    usePromise(loadTodayView);
  const [filter, setFilter] = useState("all");
  const baseUrl = safeGetBaseUrl();
  const runAction = makeActionRunner(revalidate);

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

  async function mutateIntentions(
    label: string,
    fn: () => Promise<unknown>,
    update: (rows: Intention[]) => Intention[],
    failTitle = `Failed: ${label}`,
  ) {
    if (!data) return;
    try {
      await mutate(fn(), {
        optimisticUpdate: (cur) =>
          cur
            ? {
                ...cur,
                today: {
                  ...cur.today,
                  intentions: update(cur.today.intentions),
                },
              }
            : data,
      });
      await showToast(Toast.Style.Success, label);
    } catch (err) {
      await failToast(err, failTitle);
    }
  }

  const today = data?.today;
  const drafts = data?.drafts;
  const goals = today?.goals ?? [];
  const goalMap = new Map(goals.map((g) => [g.id, g]));

  const filteredIntentions = (today?.intentions ?? []).filter((item) => {
    if (filter === "all") return true;
    if (filter.startsWith("goal:"))
      return String(item.goalId) === filter.slice(5);
    return item.status === filter;
  });

  return (
    <List
      isLoading={isLoading}
      navigationTitle={today ? `Today · ${today.day}` : "Someplice Today"}
      searchBarAccessory={
        <List.Dropdown
          tooltip="Filter Intentions"
          value={filter}
          onChange={setFilter}
        >
          <List.Dropdown.Item title="All Intentions" value="all" />
          <List.Dropdown.Section title="By Status">
            <List.Dropdown.Item title="Pending" value="pending" />
            <List.Dropdown.Item title="Done" value="done" />
            <List.Dropdown.Item
              title="Deferred (Not Today)"
              value="not_today"
            />
          </List.Dropdown.Section>
          {goals.length > 0 && (
            <List.Dropdown.Section title="By Goal">
              {goals.map((goal) => (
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
          timer={today.timer}
          baseUrl={baseUrl}
          onAction={runAction}
          onExpire={revalidate}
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
                <Action.OpenInBrowser
                  title="Open Review"
                  url={`${baseUrl}/today`}
                />
              </ActionPanel>
            }
          />
        </List.Section>
      )}

      {today && (
        <List.Section title={`Intentions (${filteredIntentions.length})`}>
          {filteredIntentions.map((item) => {
            const isDone = item.status === "done";
            const isDeferred = item.status === "not_today";
            const toggleStatus = isDone ? "pending" : "done";
            const deferStatus = isDeferred ? "pending" : "not_today";
            const icon = isDone
              ? { source: Icon.CheckCircle, tintColor: Color.Green }
              : isDeferred
                ? { source: Icon.MinusCircle, tintColor: Color.SecondaryText }
                : { source: Icon.Circle, tintColor: Color.Blue };
            return (
              <List.Item
                key={item.id}
                icon={icon}
                title={`${goalPrefix(goalMap.get(item.goalId)?.orderNumber, item.subIntentionQualifier)}${item.text}`}
                subtitle={goalMap.get(item.goalId)?.title}
                accessories={[{ tag: isDeferred ? "deferred" : item.status }]}
                actions={
                  <ActionPanel>
                    <Action
                      title={isDone ? "Mark Pending" : "Mark Done"}
                      icon={isDone ? Icon.Circle : Icon.CheckCircle}
                      onAction={() =>
                        mutateIntentions(
                          isDone ? "Marked pending" : "Marked done",
                          () =>
                            patchIntention(item.id, { status: toggleStatus }),
                          (rows) =>
                            rows.map((row) =>
                              row.id === item.id
                                ? { ...row, status: toggleStatus }
                                : row,
                            ),
                        )
                      }
                    />
                    <Action.Push
                      title="Edit Intention"
                      icon={Icon.Pencil}
                      shortcut={{ modifiers: ["cmd"], key: "e" }}
                      target={
                        <IntentionTextForm
                          intention={item}
                          mode="edit"
                          onDone={revalidate}
                        />
                      }
                    />
                    <Action.Push
                      title="Append Text"
                      icon={Icon.PlusSquare}
                      shortcut={{ modifiers: ["cmd", "shift"], key: "a" }}
                      target={
                        <IntentionTextForm
                          intention={item}
                          mode="append"
                          onDone={revalidate}
                        />
                      }
                    />
                    <Action
                      title={
                        isDeferred ? "Restore to Pending" : "Mark Not Today"
                      }
                      icon={Icon.ArrowCounterClockwise}
                      shortcut={{ modifiers: ["cmd"], key: "d" }}
                      onAction={() =>
                        mutateIntentions(
                          isDeferred ? "Restored to pending" : "Deferred",
                          () =>
                            patchIntention(item.id, { status: deferStatus }),
                          (rows) =>
                            rows.map((row) =>
                              row.id === item.id
                                ? { ...row, status: deferStatus }
                                : row,
                            ),
                        )
                      }
                    />
                    {!today.timer &&
                      item.status === "pending" &&
                      TIMER_STARTS.map((t) => (
                        <Action
                          key={t.kind}
                          title={t.title}
                          icon={t.icon}
                          shortcut={{ modifiers: ["cmd"], key: t.key }}
                          onAction={() =>
                            runAction(t.ok, () =>
                              controlFocus({
                                action: "start",
                                kind: t.kind,
                                intentionId: item.id,
                              }),
                            )
                          }
                        />
                      ))}
                    <Action.Push
                      title="Edit Tomorrow Drafts"
                      icon={Icon.Document}
                      target={
                        <EditDraftsForm
                          initialText={drafts?.text ?? ""}
                          goals={goals}
                          drafts={drafts?.drafts ?? []}
                          onDone={revalidate}
                        />
                      }
                    />
                    <Action
                      title="Delete Intention"
                      style={Action.Style.Destructive}
                      icon={Icon.Trash}
                      shortcut={{ modifiers: ["ctrl"], key: "x" }}
                      onAction={() =>
                        mutateIntentions(
                          "Intention deleted",
                          () => deleteIntention(item.id),
                          (rows) => rows.filter((row) => row.id !== item.id),
                          "Failed: Delete intention",
                        )
                      }
                    />
                    <Action.OpenInBrowser
                      title="Open Today"
                      url={`${baseUrl}/today`}
                    />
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
            const slot = goalMap.get(entry.goalId)?.orderNumber;
            const label = `${slot ? goalPrefix(slot, entry.subIntentionQualifier) : "[archived] "}${entry.text}`;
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
                      target={
                        <EditDraftsForm
                          initialText={drafts.text}
                          goals={goals}
                          drafts={drafts.drafts}
                          onDone={revalidate}
                        />
                      }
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
                          }),
                        )
                      }
                    />
                    <Action
                      title="Clear All Drafts"
                      style={Action.Style.Destructive}
                      icon={Icon.Trash}
                      onAction={() => runAction("Drafts cleared", clearDrafts)}
                    />
                    <Action.OpenInBrowser
                      title="Open Today"
                      url={`${baseUrl}/today`}
                    />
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
            const slot = goalMap.get(item.goalId)?.orderNumber;
            const prefix = goalPrefix(
              slot,
              item.subIntentionQualifier,
              ")".repeat(1 + item.missCount) + " ",
            );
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
                          }),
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
