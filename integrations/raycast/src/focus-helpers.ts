import { type FocusSession, formatRemaining } from "./api";

export { controlFocus, getBaseUrl, getFocus } from "./api";

export function elapsedText(session: FocusSession, nowMs: number): string {
  const extra =
    session.status === "running" && session.lastStartedAt !== null
      ? Math.max(0, (nowMs - session.lastStartedAt) / 1000)
      : 0;
  return formatRemaining(session.plannedSeconds - (session.elapsedSeconds + extra));
}
