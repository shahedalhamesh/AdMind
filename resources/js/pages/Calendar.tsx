import { useState } from "react";
import type { CSSProperties } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../components/AuthContext";
import { can } from "../services/auth";
import { usePortalTheme } from "../services/portalTheme";
import { clientsApi } from "../services/clients";
import { calendarApi } from "../services/calendar";
import type { CalendarItem } from "../services/calendar";
import { Btn, Loading, Modal, Notice, RED, Select, errorText } from "../components/Ui";

const pad = (n: number) => String(n).padStart(2, "0");
const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default function Calendar() {
  const { p } = usePortalTheme();
  const { user } = useAuth();
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [clientId, setClientId] = useState("");
  const [openDay, setOpenDay] = useState<string | null>(null);

  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
  const from = dayKey(month);
  const to = dayKey(last);

  const clients = useQuery({ queryKey: ["clients", { q: "", status: "" }], queryFn: () => clientsApi.list({}), enabled: can(user, "clients.view") });
  const q = useQuery({ queryKey: ["calendar", from, to, clientId], queryFn: () => calendarApi.get({ from, to, client_id: clientId }) });

  const byDay = new Map<string, CalendarItem[]>();
  for (const it of q.data?.items ?? []) {
    const k = dayKey(new Date(it.at));
    byDay.set(k, [...(byDay.get(k) ?? []), it]);
  }

  const lead = month.getDay();
  const total = Math.ceil((lead + last.getDate()) / 7) * 7;
  const cells = Array.from({ length: total }, (_, i) => {
    const n = i - lead + 1;
    return n >= 1 && n <= last.getDate() ? new Date(month.getFullYear(), month.getMonth(), n) : null;
  });
  const todayKey = dayKey(new Date());

  const chip = (it: CalendarItem) => {
    const time = new Date(it.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const style: CSSProperties = {
      display: "block", padding: "3px 6px", borderRadius: 6, fontSize: 11, lineHeight: 1.35, textDecoration: "none",
      overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
      border: `1px solid ${it.overdue ? RED : p.border}`, color: it.overdue ? RED : p.text,
      borderInlineStart: `3px solid ${it.kind === "post" ? p.link : p.muted}`,
    };
    const label = `${it.kind === "post" ? "Post" : "Task"} · ${time} · ${it.title}`;
    return it.kind === "post"
      ? <Link key={`p${it.id}`} to={`/content/${it.content_id}`} style={style} title={`${it.title} (${it.status})`}>{label}</Link>
      : <Link key={`t${it.id}`} to="/tasks" style={style} title={`${it.title} (${it.status})`}>{label}</Link>;
  };

  const title = month.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const dayItems = openDay ? byDay.get(openDay) ?? [] : [];

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
        <div>
          <p style={{ margin: 0, fontFamily: "ui-monospace, monospace", fontSize: 11, letterSpacing: ".2em", textTransform: "uppercase", color: p.eyeb }}>Calendar</p>
          <h1 style={{ margin: "10px 0 0", fontFamily: "Georgia, serif", fontSize: 38, fontWeight: 500 }}>{title}</h1>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          {can(user, "clients.view") && (
            <div style={{ width: 200 }}>
              <Select aria-label="Filter by client" value={clientId} onChange={(e) => setClientId(e.target.value)}>
                <option value="">All clients</option>
                {(clients.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </div>
          )}
          <Btn small onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>← Previous</Btn>
          <Btn small onClick={() => { const d = new Date(); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)); }}>Today</Btn>
          <Btn small onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>Next →</Btn>
        </div>
      </div>

      <div style={{ display: "flex", gap: 14, margin: "14px 0", fontSize: 12, color: p.muted, flexWrap: "wrap" }}>
        <span>Posts and tasks with a due date. Red = late.</span>
      </div>

      {q.isLoading && <Loading />}
      {q.isError && <Notice kind="error">{errorText(q.error)}</Notice>}

      {!q.isLoading && !q.isError && (
        <div style={{ overflowX: "auto" }}>
          <div style={{ minWidth: 760, display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", border: `1px solid ${p.border}`, borderRadius: 14, overflow: "hidden" }}>
            {WEEKDAYS.map((w) => (
              <div key={w} style={{ padding: "8px 10px", fontSize: 12, fontWeight: 700, color: p.muted, background: p.card, borderBottom: `1px solid ${p.border}` }}>{w}</div>
            ))}
            {cells.map((d, i) => {
              const k = d ? dayKey(d) : "";
              const items = d ? byDay.get(k) ?? [] : [];
              return (
                <div key={i} style={{ minHeight: 112, padding: 6, display: "grid", gap: 4, alignContent: "start", borderInlineEnd: `1px solid ${p.border}`, borderBottom: `1px solid ${p.border}`, background: d ? "transparent" : p.card, opacity: d ? 1 : 0.4 }}>
                  {d && (
                    <div style={{ fontSize: 12, fontWeight: k === todayKey ? 800 : 600, color: k === todayKey ? p.link : p.muted }}>{d.getDate()}</div>
                  )}
                  {items.slice(0, 3).map(chip)}
                  {items.length > 3 && (
                    <button type="button" onClick={() => setOpenDay(k)} style={{ border: 0, background: "transparent", color: p.link, cursor: "pointer", fontSize: 11, textAlign: "start", padding: 0, fontFamily: "inherit" }}>+{items.length - 3} more</button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {q.isSuccess && (q.data?.items.length ?? 0) === 0 && (
        <div style={{ marginTop: 16, padding: 20, borderRadius: 14, border: `1px dashed ${p.border}`, color: p.muted, fontSize: 14 }}>Nothing scheduled this month.</div>
      )}

      {openDay && (
        <Modal title={openDay} onClose={() => setOpenDay(null)} width={520}>
          <div style={{ display: "grid", gap: 6 }}>
            {dayItems.map(chip)}
            <div><Btn onClick={() => setOpenDay(null)}>Close</Btn></div>
          </div>
        </Modal>
      )}
    </div>
  );
}