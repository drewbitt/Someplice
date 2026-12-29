import {
  Action,
  ActionPanel,
  Form,
  type LaunchProps,
  Toast,
  popToRoot,
  showToast,
} from "@raycast/api";
import { usePromise } from "@raycast/utils";
import { useState } from "react";
import {
  appendDrafts,
  batchCreateIntentions,
  createIntention,
  listGoals,
} from "./api";
import { failToast } from "./utils";

export default function QuickAddCommand(
  props: LaunchProps<{ arguments: { text?: string } }>,
) {
  const { data, isLoading } = usePromise(listGoals);
  const [goalId, setGoalId] = useState("");
  const [text, setText] = useState(props.arguments?.text ?? "");
  const [saveAsDraft, setSaveAsDraft] = useState(false);

  async function handleSubmit() {
    const trimmed = text.trim();
    if (!trimmed) {
      await showToast(Toast.Style.Failure, "Enter an intention first");
      return;
    }
    try {
      let toastTitle: string;
      if (saveAsDraft) {
        const selectedGoal = data?.goals.find((g) => String(g.id) === goalId);
        const addition = selectedGoal
          ? trimmed
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter(Boolean)
              .map((l) => `${selectedGoal.orderNumber}) ${l}`)
              .join("\n")
          : trimmed;
        const res = await appendDrafts(addition);
        toastTitle = `Saved tomorrow draft (${res.drafts.length} total)`;
      } else if (goalId) {
        await createIntention({ goalId: Number(goalId), text: trimmed });
        toastTitle = "Intention added";
      } else {
        const res = await batchCreateIntentions(trimmed);
        toastTitle = `Added ${res.intentions.length} intention${res.intentions.length === 1 ? "" : "s"}`;
      }
      await showToast(Toast.Style.Success, toastTitle);
      setText("");
      await popToRoot();
    } catch (error) {
      await failToast(
        error,
        saveAsDraft ? "Could not save draft" : "Could not add intention",
      );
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
        <Form.Dropdown.Item
          value=""
          title="Use Intend shorthand (e.g. 1) Ship PR)"
        />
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
