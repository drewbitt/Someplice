import { showHUD } from "@raycast/api";
import { getToday, patchIntention } from "./api";

export default async function CompleteNextCommand() {
  try {
    const today = await getToday();
    const next = today.nextAction;
    if (!next) {
      await showHUD("All caught up — no pending intentions");
      return;
    }
    await patchIntention(next.id, { status: "done" });
    await showHUD(`Completed: ${next.text}`);
  } catch (err) {
    await showHUD(
      `Someplice error: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}
