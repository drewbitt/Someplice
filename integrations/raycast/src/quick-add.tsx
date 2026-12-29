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
import { useEffect, useRef, useState } from "react";
import {
  appendDrafts,
  batchCreateIntentions,
  createIntention,
  listGoals,
} from "./api";
import { failToast } from "./utils";

const SHORTHAND_PREFIX_RE = /^[1-9][a-z]{0,3}\)/;

export default function QuickAddCommand(
  props: LaunchProps<{ arguments: { text?: string } }>,
) {
  const { data, isLoading, error } = usePromise(listGoals);
  const [goalId, setGoalId] = useState("");
  const [text, setText] = useState(props.arguments?.text ?? "");
  const [saveAsDraft, setSaveAsDraft] = useState(false);
  const submittingRef = useRef(false);

  useEffect(() => {
    if (error) {
      void failToast(error, "Could not load goals");
    }
  }, [error]);

  async function handleSubmit() {
    if (submittingRef.current) return;
    const trimmed = text.trim();
    if (!trimmed) {
      await showToast(Toast.Style.Failure, "Enter an intention first");
      return;
    }
    const lines = trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    submittingRef.current = true;
    try {
      let toastTitle: string;
      if (saveAsDraft) {
        const selectedGoal = data?.goals.find((g) => String(g.id) === goalId);
        const addition = selectedGoal
          ? lines
              .map((l) =>
                SHORTHAND_PREFIX_RE.test(l)
                  ? l
                  : `${selectedGoal.orderNumber}) ${l}`,
              )
              .join("\n")
          : trimmed;
        const res = await appendDrafts(addition);
        toastTitle = `Saved tomorrow draft (${res.drafts.length} total)`;
      } else if (goalId) {
        if (lines.length > 1) {
          const res = await batchCreateIntentions({
            items: lines.map((line) => ({
              goalId: Number(goalId),
              text: line,
            })),
          });
          toastTitle = `Added ${res.intentions.length} intentions`;
        } else {
          await createIntention({ goalId: Number(goalId), text: lines[0] });
          toastTitle = "Intention added";
        }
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
    } finally {
      submittingRef.current = false;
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
