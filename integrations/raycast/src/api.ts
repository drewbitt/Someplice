import { getPreferenceValues } from "@raycast/api";

type Preferences = { baseUrl: string; apiToken: string };
export type IntentionStatus = "pending" | "done" | "not_today";
export type FocusKind = "pomodoro" | "hourglass" | "break";

export interface Intention {
  id: number;
  goalId: number;
  status: IntentionStatus;
  text: string;
  subIntentionQualifier: string | null;
}

interface NotDoneItem {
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
  intentionText: string | null;
  remainingSeconds: number;
  endsAt: string | null;
}

export interface TodayResponse {
  day: string;
  goals: Array<{ id: number; title: string; orderNumber: number }>;
  intentions: Intention[];
  nextAction: Intention | null;
  timer: TodayTimer | null;
  hasOutstandingReview: boolean;
  outstandingReviewDate: string | null;
  notDones: NotDoneItem[];
}

interface FocusSession {
  id?: string;
  kind: FocusKind;
  status: string;
  intentionText: string | null;
  plannedSeconds: number;
  elapsedSeconds: number;
  lastStartedAt: number | null;
}

interface FocusStateResponse {
  now: number;
  active: FocusSession | null;
  totals: { pomodoros: number; seconds: number };
  intentions: Array<{ id: number; text: string; goalTitle: string }>;
  preferences: {
    workMinutes: number;
    hourglassMinutes: number;
    shortBreakMinutes: number;
    longBreakMinutes: number;
  };
}

export type FocusControlInput =
  | {
      action: "start";
      kind: FocusKind;
      minutes?: number;
      intentionId?: number | null;
    }
  | { action: "adjust"; deltaMinutes: number }
  | { action: "pause" | "resume" | "stop" | "cancel" };

function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new Error(
      "Someplice URL must start with http:// or https:// in Raycast preferences.",
    );
  }
  return trimmed;
}

export function getBaseUrl(): string {
  return normalizeBaseUrl(getPreferenceValues<Preferences>().baseUrl);
}

export function safeGetBaseUrl(): string | undefined {
  try {
    return getBaseUrl();
  } catch {
    return undefined;
  }
}

function scopeHintFor(status: number, path: string): string {
  if (status === 401)
    return "Check your Someplice API token in Raycast extension preferences.";
  if (status === 403) {
    if (path.startsWith("/focus"))
      return "Enable focus:read / focus:write scopes in /settings.";
    if (path.startsWith("/intentions") || path.startsWith("/drafts"))
      return "Enable intentions:read / intentions:write scopes in /settings.";
    if (path.startsWith("/goals"))
      return "Enable goals:read / goals:write scopes in /settings.";
    if (path.startsWith("/today"))
      return "Enable today:read scope in /settings.";
    return "Your token is missing a required scope. Use the Raycast / Alfred preset in /settings.";
  }
  return "";
}

export async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const { baseUrl, apiToken } = getPreferenceValues<Preferences>();
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${apiToken.trim()}`);
  if (init.body && !headers.has("Content-Type"))
    headers.set("Content-Type", "application/json");

  const res = await fetch(`${normalizeBaseUrl(baseUrl)}/api/v1${path}`, {
    ...init,
    headers,
  });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let payload: unknown = null;
  let parseFailed = false;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      parseFailed = true;
    }
  }
  if (!res.ok) {
    const msg = (payload as { message?: unknown } | null)?.message;
    const message = typeof msg === "string" ? msg : `HTTP ${res.status}`;
    const hint = scopeHintFor(res.status, path);
    throw new Error(hint ? `${message} — ${hint}` : message);
  }
  if (parseFailed) {
    throw new Error(
      `Someplice returned non-JSON response (HTTP ${res.status}). Check your base URL.`,
    );
  }
  return payload as T;
}

export interface DraftItem {
  id: number;
  goalId: number;
  text: string;
  subIntentionQualifier: string | null;
}

export interface DraftsResponse {
  drafts: DraftItem[];
  text: string;
}

type StructuredIntentionItem = {
  goalId: number;
  text: string;
  subIntentionQualifier?: string | null;
};

type ReplaceDraftsBody =
  | { text: string }
  | {
      items: StructuredIntentionItem[];
    };

type BatchCreateBody = { text: string } | { items: StructuredIntentionItem[] };

const send = <T>(method: string, path: string, body?: unknown) =>
  apiRequest<T>(path, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

export const getToday = () => apiRequest<TodayResponse>("/today");
export const listGoals = (active = true) =>
  apiRequest<{
    goals: Array<{ id: number; orderNumber: number; title: string }>;
  }>(`/goals?active=${active ? "true" : "false"}`);
export const getDrafts = () => apiRequest<DraftsResponse>("/drafts");
export const appendDrafts = (text: string) =>
  send<DraftsResponse>("POST", "/drafts", { text });
export const replaceDrafts = (input: string | ReplaceDraftsBody) =>
  send<DraftsResponse>(
    "PUT",
    "/drafts",
    typeof input === "string" ? { text: input } : input,
  );
export const clearDrafts = () => send<void>("DELETE", "/drafts");
export const createIntention = (input: {
  goalId?: number;
  goalOrderNumber?: number;
  text: string;
  subIntentionQualifier?: string | null;
}) => send<{ intention: Intention }>("POST", "/intentions", input);
export const batchCreateIntentions = (input: string | BatchCreateBody) =>
  send<{ day: string; intentions: Intention[] }>(
    "POST",
    "/intentions/batch",
    typeof input === "string" ? { text: input } : input,
  );
export const patchIntention = (
  id: number,
  input: { status?: IntentionStatus; text?: string },
) => send<{ intention: Intention }>("PATCH", `/intentions/${id}`, input);
export const appendIntention = (id: number, text: string) =>
  send<{ intention: Intention }>("POST", `/intentions/${id}/append`, { text });
export const deleteIntention = (id: number) =>
  send<void>("DELETE", `/intentions/${id}`);
export const getFocus = () => apiRequest<FocusStateResponse>("/focus");
export const controlFocus = (input: FocusControlInput) =>
  send<FocusStateResponse>("POST", "/focus", input);

export function formatRemaining(seconds: number): string {
  const clamped = Math.max(0, Math.round(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}
