import { Action, ActionPanel, Form, Toast, popToRoot, showToast } from "@raycast/api";
import { usePromise } from "@raycast/utils";
import { useState } from "react";
import { batchCreateIntentions, createIntention, listGoals } from "./api";

export default function QuickAddCommand() {
  const { data, isLoading } = usePromise(() => listGoals(true));
  const [goalId, setGoalId] = useState<string>("");
  const [text, setText] = useState("");

  async function handleSubmit() {
    const trimmed = text.trim();
    if (!trimmed) {
      await showToast({ style: Toast.Style.Failure, title: "Enter an intention first" });
      return;
    }
    try {
      if (goalId) {
        await createIntention({ goalId: Number(goalId), text: trimmed });
        await showToast({ style: Toast.Style.Success, title: "Intention added" });
      } else {
        const res = await batchCreateIntentions(trimmed);
        await showToast({
          style: Toast.Style.Success,
          title: `Added ${res.intentions.length} intention${res.intentions.length === 1 ? "" : "s"}`,
        });
      }
      setText("");
      await popToRoot();
    } catch (error) {
      await showToast({
        style: Toast.Style.Failure,
        title: "Could not add intention",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return (
    <Form
      isLoading={isLoading}
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Add to Today" onSubmit={handleSubmit} />
        </ActionPanel>
      }
    >
      <Form.Dropdown id="goal" title="Goal" value={goalId} onChange={setGoalId}>
        <Form.Dropdown.Item value="" title="Use Intend shorthand (e.g. 1) Ship PR)" />
        {(data?.goals ?? []).map((goal) => (
          <Form.Dropdown.Item
            key={goal.id}
            value={String(goal.id)}
            title={`${goal.orderNumber}) ${goal.title}`}
          />
        ))}
      </Form.Dropdown>
      <Form.TextArea
        id="text"
        title="Intention(s)"
        placeholder={goalId ? "Write a clear action for today" : "1) Ship Milestone 0.8\n2a) Run 5k"}
        value={text}
        onChange={setText}
        enableMarkdown={false}
      />
    </Form>
  );
}
