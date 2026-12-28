import { getPreferenceValues } from "@raycast/api";

export interface Preferences {
  baseUrl: string;
  apiToken: string;
}

export type IntentionStatus = "pending" | "done" | "not_today";
export type FocusKind = "pomodoro" | "hourglass" | "break";

export interface Goal {
  id: number;
  active: number;
  orderNumber: number;
  title: string;
  description: string | null;
  color: string;
}

export interface Intention {
  id: number;
  goalId: number;
  orderNumber: number;
  status: IntentionStatus;
  text: string;
  subIntentionQualifier: string | null;
  day?: string;
  date?: string;
}

export interface NotDoneItem {
  id: number;
  goalId: number;
  text: string;
  status: IntentionStatus;
  day: string;
  subIntentionQualifier: string | null;
  missCount: number;
}

export interface TodayTimer {
  kind: FocusKind;
  status: string;
  startedOn: string;
  intentionId: number | null;
  intentionText: string | null;
  remainingSeconds: number;
  endsAt: string | null;
}

export interface TodayResponse {
  day: string;
  goals: Array<{ id: number; title: string; color: string; orderNumber: number }>;
  intentions: Intention[];
  nextAction: Intention | null;
  timer: TodayTimer | null;
  hasOutstandingReview: boolean;
  outstandingReviewDate: string | null;
  notDones: NotDoneItem[];
}

export interface FocusSession {
  id: string;
  kind: FocusKind;
  status: string;
  day: string;
  intentionId: number | null;
  intentionText: string | null;
  plannedSeconds: number;
  elapsedSeconds: number;
  startedAt: number;
  lastStartedAt: number | null;
  endedAt: number | null;
  revision: number;
}

export interface FocusStateResponse {
  now: number;
  day: string;
  active: FocusSession | null;
  totals: { pomodoros: number; seconds: number };
  intentions: Array<{ id: number; goalId: number; text: string; goalTitle: string; goalColor: string }>;
  preferences: {
    workMinutes: number;
    hourglassMinutes: number;
    shortBreakMinutes: number;
    longBreakMinutes: number;
    longBreakEvery: number;
    defaultMode: "pomodoro" | "hourglass";
    soundEnabled: boolean;
  };
}

export type FocusControlInput =
  | { action: "start"; kind: FocusKind; minutes?: number; intentionId?: number | null }
  | { action: "adjust"; deltaMinutes: number }
  | { action: "pause" | "resume" | "stop" | "cancel" };

export function getBaseUrl(): string {
  const { baseUrl } = getPreferenceValues<Preferences>();
  return baseUrl.trim().replace(/\/+$/, "");
}

function scopeHintFor(status: number, path: string): string {
  if (status === 401) return "Check your Someplice API token in Raycast extension preferences.";
  if (status === 403) {
    if (path.startsWith("/focus")) return "Enable focus:read / focus:write scopes in /settings.";
    if (path.startsWith("/intentions")) return "Enable intentions:read / intentions:write scopes in /settings.";
    if (path.startsWith("/goals")) return "Enable goals:read / goals:write scopes in /settings.";
    if (path.startsWith("/today")) return "Enable today:read scope in /settings.";
    return "Your token is missing a required scope. Use the Raycast / Alfred preset in /settings.";
  }
  return "";
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { apiToken } = getPreferenceValues<Preferences>();
  const url = `${getBaseUrl()}/api/v1${path}`;
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${apiToken.trim()}`);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(url, { ...init, headers });
  if (res.status === 204) {
    return undefined as T;
  }
  const text = await res.text();
  let payload: unknown;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }
  if (!res.ok) {
    const message =
      payload && typeof payload === "object" && "message" in payload && typeof payload.message === "string"
        ? payload.message
        : `HTTP ${res.status}`;
    const hint = scopeHintFor(res.status, path);
    throw new Error(hint ? `${message} — ${hint}` : message);
  }
  return payload as T;
}

export const getToday = () => apiRequest<TodayResponse>("/today");
export const listGoals = (active = true) =>
  apiRequest<{ goals: Goal[] }>(`/goals?active=${active ? "true" : "false"}`);
export const createIntention = (input: {
  goalId?: number;
  goalOrderNumber?: number;
  text: string;
  subIntentionQualifier?: string | null;
}) => apiRequest<{ intention: Intention }>("/intentions", { method: "POST", body: JSON.stringify(input) });
export const batchCreateIntentions = (text: string) =>
  apiRequest<{ day: string; intentions: Intention[] }>("/intentions/batch", {
    method: "POST",
    body: JSON.stringify({ text }),
  });
export const patchIntention = (id: number, input: { status?: IntentionStatus; text?: string }) =>
  apiRequest<{ intention: Intention }>(`/intentions/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
export const appendIntention = (id: number, text: string) =>
  apiRequest<{ intention: Intention }>(`/intentions/${id}/append`, {
    method: "POST",
    body: JSON.stringify({ text }),
  });
export const deleteIntention = (id: number) =>
  apiRequest<void>(`/intentions/${id}`, { method: "DELETE" });
export const getFocus = () => apiRequest<FocusStateResponse>("/focus");
export const controlFocus = (input: FocusControlInput) =>
  apiRequest<FocusStateResponse>("/focus", { method: "POST", body: JSON.stringify(input) });

export function formatRemaining(seconds: number): string {
  const clamped = Math.max(0, Math.round(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}
