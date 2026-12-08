import { api } from "./api";
import type { Paginated } from "./content";

/* Mirrors section 5j of the backend. status: new -> accepted (becomes a task) | dismissed. Staff only. */

export type RecStatus = "new" | "accepted" | "dismissed";

// Filled after "Apply to campaign": what changed on the campaign, before and after.
export type RecApplied = {
  campaign_id: number;
  campaign_name: string;
  by_user_id: number;
  at: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  note?: string | null;
};

export type Recommendation = {
  id: number;
  client_id: number;
  recommendation: string;
  status: RecStatus;
  based_on: {
    title?: string;
    reason?: string;
    priority?: "low" | "medium" | "high";
    period?: { start: string; end: string };
    agent_run_id?: number;
    task_id?: number | null;
    applied?: RecApplied;
  } | null;
};

export const recommendationsApi = {
  // 422 when the client has no performance numbers in that period
  generate: (body: { client_id: number; days: number; language: "Arabic" | "English" }) => api<{ agent_run_id: number }>("/recommendations/generate", { method: "POST", body }),
  list: (params: { client_id?: string; status?: string; per_page?: number }) => api<Paginated<Recommendation>>("/recommendations", { params }),
  accept: (id: number, body: { assignee_user_id?: number; assignee_agent?: string; due_at?: string; priority?: string; title?: string }) =>
    api<{ recommendation: Recommendation; task: { id: number } }>(`/recommendations/${id}/accept`, { method: "POST", body }),
  dismiss: (id: number) => api<unknown>(`/recommendations/${id}/dismiss`, { method: "POST", body: {} }),
  // Owner/Manager only. Only an accepted recommendation that was not applied before. 422 with a message otherwise.
  // campaign_id (same client) + at least one of budget, channels, ends_on, status.
  apply: (id: number, body: { campaign_id: number; budget?: number; channels?: string[]; ends_on?: string; status?: string; note?: string }) =>
    api<{ campaign: unknown; recommendation: Recommendation }>(`/recommendations/${id}/apply`, { method: "POST", body }),
};