import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../AuthContext";
import { can } from "../../services/auth";
import { usePortalTheme } from "../../services/portalTheme";
import { fmtDateTime } from "../../services/content";
import { satisfactionApi, stars } from "../../services/satisfaction";
import type { Sentiment } from "../../services/satisfaction";
import { Badge, Btn, Loading, Notice, errorText } from "../Ui";

const SENTIMENT_TONE: Record<Sentiment, "good" | "warn" | "bad"> = { positive: "good", neutral: "warn", negative: "bad" };

// The client writes its own feedback from the client portal (Feedback tab). Here the team only reads it.
export default function SatisfactionTab({ clientId }: { clientId: number }) {
  const { p } = usePortalTheme();
  const { user } = useAuth();
  const qc = useQueryClient();
  const canEdit = can(user, "clients.update");
  const [page, setPage] = useState(1);

  const q = useQuery({ queryKey: ["satisfaction", clientId, page], queryFn: () => satisfactionApi.get(clientId, page) });
  const refresh = () => qc.invalidateQueries({ queryKey: ["satisfaction", clientId] });
  const remove = useMutation({ mutationFn: (id: number) => satisfactionApi.remove(id), onSuccess: refresh });

  if (q.isLoading) return <Loading />;
  if (q.isError) return <Notice kind="error">{errorText(q.error)}</Notice>;

  const s = q.data!.summary;
  const rows = q.data!.feedback.data;
  const lastPage = q.data!.feedback.last_page;
  const topics = Object.entries(s.top_topics ?? {});

  const stat = (label: string, value: string | number) => (
    <div style={{ padding: 14, borderRadius: 14, border: `1px solid ${p.border}`, background: p.card, minWidth: 130 }}>
      <div style={{ fontSize: 11, letterSpacing: ".12em", textTransform: "uppercase", color: p.muted }}>{label}</div>
      <div style={{ marginTop: 6, fontSize: 22, fontWeight: 600 }}>{value}</div>
    </div>
  );

  return (
    <div style={{ display: "grid", gap: 20 }}>
      {s.at_risk && <Notice kind="error">This client may be unhappy. The average rating is low or there is more than one negative comment.</Notice>}

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        {stat("Average rating", s.average_rating !== null ? `${s.average_rating.toFixed(1)} / 5` : "—")}
        {stat("Feedback", s.count)}
        {stat("Positive", s.by_sentiment?.positive ?? 0)}
        {stat("Neutral", s.by_sentiment?.neutral ?? 0)}
        {stat("Negative", s.by_sentiment?.negative ?? 0)}
      </div>

      {topics.length > 0 && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", fontSize: 13, color: p.muted }}>
          Topics:
          {topics.map(([t, n]) => <Badge key={t}>{`${t} · ${n}`}</Badge>)}
        </div>
      )}

      {remove.isError && <Notice kind="error">{errorText(remove.error)}</Notice>}
      {rows.length === 0 && (
        <div style={{ padding: 24, borderRadius: 14, border: `1px dashed ${p.border}`, color: p.muted, fontSize: 15 }}>No feedback yet. Your client can send it from its portal.</div>
      )}

      <div style={{ display: "grid", gap: 10 }}>
        {rows.map((r) => (
          <div key={r.id} style={{ display: "flex", gap: 14, padding: 14, borderRadius: 14, border: `1px solid ${p.border}`, background: p.card }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 6 }}>
                {r.rating && <span style={{ color: "#E8A33D", letterSpacing: 2 }}>{stars(r.rating)}</span>}
                {r.sentiment && <Badge tone={SENTIMENT_TONE[r.sentiment]}>{r.sentiment}</Badge>}
                <Badge>{r.source}</Badge>
                {r.topic && <Badge>{r.topic}</Badge>}
              </div>
              {r.comment && <div dir="auto" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: 15, lineHeight: 1.6 }}>{r.comment}</div>}
              <div style={{ marginTop: 6, fontSize: 12, color: p.muted }}>{fmtDateTime(r.created_at)}</div>
            </div>
            {canEdit && (
              <Btn small variant="danger" disabled={remove.isPending}
                onClick={() => { if (window.confirm("Delete this feedback?")) remove.mutate(r.id); }}>Delete</Btn>
            )}
          </div>
        ))}
      </div>

      {lastPage > 1 && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 12, fontSize: 13, color: p.muted }}>
          <Btn small onClick={() => setPage((n) => n - 1)} disabled={page <= 1}>← Previous</Btn>
          <span>Page {page} of {lastPage}</span>
          <Btn small onClick={() => setPage((n) => n + 1)} disabled={page >= lastPage}>Next →</Btn>
        </div>
      )}
    </div>
  );
}