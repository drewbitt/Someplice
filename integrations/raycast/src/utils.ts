import { Toast, showToast } from "@raycast/api";

export type ActionRunner = (
  label: string,
  fn: () => Promise<unknown>,
) => Promise<void>;

export function makeActionRunner(revalidate: () => unknown): ActionRunner {
  return async (label, fn) => {
    try {
      await fn();
      await showToast(Toast.Style.Success, label);
      await revalidate();
    } catch (error) {
      await failToast(error, `Failed: ${label}`);
    }
  };
}

export const failToast = (error: unknown, title: string) =>
  showToast(
    Toast.Style.Failure,
    title,
    error instanceof Error ? error.message : String(error),
  );

export function goalPrefix(
  orderNumber?: number,
  qualifier?: string | null,
  close = ") ",
): string {
  return orderNumber ? `${orderNumber}${qualifier ?? ""}${close}` : "";
}
