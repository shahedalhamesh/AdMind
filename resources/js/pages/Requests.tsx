import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../components/AuthContext";
import { can } from "../services/auth";
import { usePortalTheme } from "../services/portalTheme";
import { clientsApi } from "../services/clients";
import { fmtDateTime } from "../services/content";
import { api } from "../services/api";
import { STAFF_LABEL, cap, clientRequestsApi, requestTone } from "../services/clientRequests";
import type { ClientRequest, RequestStatus } from "../services/clientRequests";
import { Badge, Btn, Field, Loading, Modal, Notice, Select, TextArea, errorText, fieldError } from "../components/Ui";

const STATUSES: RequestStatus[] = ["new", "in_progress", "completed", "rejected"];

export default function Requests() {
  const { p } = usePortalTheme();
  const { user } = useAuth();
  const [status, setStatus] = useState<string>("new");
  const [clientId, setClientId] = useState("");
  const [page, setPage] = useState(1);
  const [declining, setDeclining] = useState<ClientRequest | null>(null);

  const clients = useQuery({ queryKey: ["clients", { q: "", status: "" }], queryFn: () => clientsApi.list({}) });
  const list = useQuery({
    queryKey: ["client-requests", { status, clientId, page }],
    queryFn: () => clientRequestsApi.list({ status, client_id: clientId, page, per_page: 20 }),
    refetchInterval: 30000,
  });
  const items = list.data?.data ?? [];
  const canHandle = can(user, "requests.handle");
  const qc = useQueryClient();
  // "Done": the employee finished the request, the client is told
  const done = useMutation({
    mutationFn: (id: number) => api(`/client-requests/${id}/complete`, { method: "POST", body: {} }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["client-requests"] });
      qc.invalidateQueries({ queryKey: ["notifications"] });
    },
  });

  return (
    <div>
      <p style={{ margin: 0, fontFamily: "ui-monospace, monospace", fontSize: 11, letterSpacing: ".2em", textTransform: "uppercase", color: p.eyeb }}>Requests</p>
      <h1 style={{ margin: "10px 0 0", fontFamily: "Georgia, serif", fontSize: 38, fontWeight: 500 }}>Client requests</h1>
      <p style={{ margin: "8px 0 0", fontSize: 15, color: p.muted, maxWidth: 640 }}>What your clients ask for from their portal. Mark a request as done when it is finished, or decline it with a reason.</p>

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", margin: "22px 0 18px" }}>
        <div style={{ width: 200 }}>
          <Select aria-label="Filter by client" value={clientId} onChange={(e) => { setClientId(e.target.value); setPage(1); }}>
            <option value="">All clients</option>
            {(clients.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </div>
        <div style={{ width: 170 }}>
          <Select aria-label="Filter by status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="">All statuses</option>
            {STATUSES.map((s) => <option key={s} value={s}>{STAFF_LABEL[s]}</option>)}
          </Select>
        </div>
      </div>

      {list.isLoading && <Loading />}
      {list.isError && <Notice kind="error">{errorText(list.error)}</Notice>}
      {done.isError && <Notice kind="error">{errorText(done.error)}</Notice>}
      {list.isSuccess && items.length === 0 && <div style={{ padding: 28, borderRadius: 16, border: `1px dashed ${p.border}`, color: p.muted, fontSize: 15 }}>No requests here.</div>}

      <div style={{ display: "grid", gap: 12 }}>
        {items.map((r) => (
          <div key={r.id} style={{ display: "grid", gap: 10, padding: "16px 18px", borderRadius: 14, border: `1px solid ${p.border}`, background: p.card }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
              <span dir="auto" style={{ fontSize: 17, fontWeight: 600, overflowWrap: "anywhere" }}>{r.subject}</span>
              <Badge tone={requestTone(r.status)}>{STAFF_LABEL[r.status] ?? r.status}</Badge>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", fontSize: 13, color: p.muted }}>
              {r.client && <Link to={`/clients/${r.client.id}`} style={{ color: p.link, fontWeight: 600, textDecoration: "none" }}>{r.client.name}</Link>}
              {r.type === "content" ? (
                <Link
                  to={`/content?request=${r.id}`}
                  state={{ request: r }}
                  title="Open the AI studio with this request"
                  style={{ textDecoration: "none", cursor: "pointer" }}
                >
                  <Badge>{cap(r.type)} ✦ Open in AI</Badge>
                </Link>
              ) : (
                <Badge>{cap(r.type)}</Badge>
              )}
              <Badge tone={r.priority === "urgent" || r.priority === "high" ? "bad" : "plain"}>{cap(r.priority)}</Badge>
              <span>{fmtDateTime(r.created_at)}</span>
            </div>
            {r.description && <div dir="auto" style={{ whiteSpace: "pre-wrap", fontSize: 14, lineHeight: 1.7, overflowWrap: "anywhere" }}>{r.description}</div>}
            {r.task && <div style={{ fontSize: 13, color: p.muted }}>Task: <Link to="/tasks" style={{ color: p.link, fontWeight: 600, textDecoration: "none" }}>{r.task.title}</Link> ({r.task.status.replace(/_/g, " ")})</div>}
            {(r.status === "new" || r.status === "in_progress") && canHandle && (
              <div style={{ display: "flex", gap: 8 }}>
                <Btn small variant="primary" onClick={() => done.mutate(r.id)} disabled={done.isPending}>{done.isPending && done.variables === r.id ? "Saving…" : "Done"}</Btn>
                {r.status === "new" && <Btn small variant="danger" onClick={() => setDeclining(r)}>Decline</Btn>}
              </div>
            )}
          </div>
        ))}
      </div>

      {list.data && list.data.last_page > 1 && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 12, marginTop: 22, fontSize: 13, color: p.muted }}>
          <Btn small onClick={() => setPage((n) => n - 1)} disabled={page <= 1}>← Previous</Btn>
          <span>Page {list.data.current_page} of {list.data.last_page}</span>
          <Btn small onClick={() => setPage((n) => n + 1)} disabled={page >= list.data.last_page}>Next →</Btn>
        </div>
      )}

      {declining && <DeclineModal r={declining} onClose={() => setDeclining(null)} />}
    </div>
  );
}

function DeclineModal({ r, onClose }: { r: ClientRequest; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  const reject = useMutation({
    mutationFn: () => clientRequestsApi.reject(r.id, reason.trim() || undefined),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["client-requests"] });
      qc.invalidateQueries({ queryKey: ["notifications"] });
      onClose();
    },
  });
  return (
    <Modal title="Decline this request" onClose={onClose} width={500}>
      <form onSubmit={(e) => { e.preventDefault(); reject.mutate(); }} style={{ display: "grid", gap: 14 }}>
        <Field label="Reason (the client will see it)" error={fieldError(reject.error, "reason")}><TextArea value={reason} onChange={(e) => setReason(e.target.value)} dir="auto" /></Field>
        {reject.isError && <Notice kind="error">{errorText(reject.error)}</Notice>}
        <div style={{ display: "flex", gap: 8 }}>
          <Btn variant="danger" type="submit" disabled={reject.isPending}>{reject.isPending ? "Declining…" : "Decline"}</Btn>
          <Btn onClick={onClose}>Cancel</Btn>
        </div>
      </form>
    </Modal>
  );
}