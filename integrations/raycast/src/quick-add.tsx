import { Action, ActionPanel, Form, type LaunchProps, Toast, popToRoot, showToast } from "@raycast/api";
import { usePromise } from "@raycast/utils";
import { useState } from "react";
import { appendDrafts, batchCreateIntentions, createIntention, listGoals } from "./api";

export default function QuickAddCommand(props: LaunchProps<{ arguments: { text?: string } }>) {
  const { data, isLoading } = usePromise(() => listGoals(true));
  const [goalId, setGoalId] = useState<string>("");
  const [text, setText] = useState(props.arguments?.text ?? "");
  const [saveAsDraft, setSaveAsDraft] = useState(false);

  async function handleSubmit() {
    const trimmed = text.trim();
    if (!trimmed) {
      await showToast({ style: Toast.Style.Failure, title: "Enter an intention first" });
      return;
    }
    try {
      if (saveAsDraft) {
        const selectedGoal = goalId ? (data?.goals ?? []).find((g) => String(g.id) === goalId) : undefined;
        const addition = selectedGoal
          ? trimmed
              .split(/\r?\n/)
              .map((line) => line.trim())
              .filter(Boolean)
              .map((line) => `${selectedGoal.orderNumber}) ${line}`)
              .join("\n")
          : trimmed;
        const res = await appendDrafts(addition);
        await showToast({
          style: Toast.Style.Success,
          title: `Saved tomorrow draft (${res.drafts.length} total)`,
        });
      } else if (goalId) {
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
        title: saveAsDraft ? "Could not save draft" : "Could not add intention",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return (
    <Form
      isLoading={isLoading}
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title={saveAsDraft ? "Save to Tomorrow's Draft" : "Add to Today"}
            onSubmit={handleSubmit}
          />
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
        placeholder={
          goalId
            ? saveAsDraft
              ? "Write a draft action for tomorrow"
              : "Write a clear action for today"
            : "1) Ship release\n2a) Run 5k"
        }
        value={text}
        onChange={setText}
        enableMarkdown={false}
      />
      <Form.Checkbox
        id="saveAsDraft"
        label="Save as draft for tomorrow"
        value={saveAsDraft}
        onChange={setSaveAsDraft}
      />
    </Form>
  );
}
