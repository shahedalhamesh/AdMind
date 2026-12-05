import { api } from "./api";

/* Mirrors GET /calendar: scheduled posts (publish jobs) and tasks with a due date, sorted by `at`. */

export type CalendarPost = {
  kind: "post";
  id: number; // publish job id
  content_id: number;
  client_id: number;
  title: string;
  type: string;
  platform: string;
  status: string; // pending | published | failed | cancelled
  overdue: boolean;
  at: string;
};

export type CalendarTask = {
  kind: "task";
  id: number;
  client_id: number | null;
  title: string;
  status: string;
  priority: string;
  overdue: boolean;
  at: string;
};

export type CalendarItem = CalendarPost | CalendarTask;

export const calendarApi = {
  // from / to are "YYYY-MM-DD" (max 93 days). client_id is optional.
  get: (p: { from: string; to: string; client_id?: string }) =>
    api<{ from: string; to: string; items: CalendarItem[] }>("/calendar", {
      params: { from: p.from, to: p.to, ...(p.client_id ? { client_id: p.client_id } : {}) },
    }),
};