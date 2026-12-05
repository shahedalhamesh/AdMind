import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { usePortalTheme } from "../../services/portalTheme";
import { fmtDateTime } from "../../services/content";
import { satisfactionApi, stars } from "../../services/satisfaction";
import type { Feedback } from "../../services/satisfaction";
import { Btn, Field, Notice, Select, TextArea, errorText, fieldError } from "../Ui";

// Finds the list of feedback inside whatever the API returned (a plain list, or inside data / feedback…).
function findList(v: unknown, depth = 0): Feedback[] {
  if (Array.isArray(v)) return v as Feedback[];
  if (v && typeof v === "object" && depth < 3) {
    for (const x of Object.values(v as Record<string, unknown>)) {
      if (Array.isArray(x)) return x as Feedback[];
    }
    for (const x of Object.values(v as Record<string, unknown>)) {
      const found = findList(x, depth + 1);
      if (found.length) return found;
    }
  }
  return [];
}

// The client's earlier feedback, with the agency's reply when there is one.
function MyFeedbackList() {
  const { p } = usePortalTheme();
  const q = useQuery({
    queryKey: ["satisfaction", "mine"],
    queryFn: async () => findList(await satisfactionApi.mine()),
  });
  const rows = q.data ?? [];
  if (q.isError) return <Notice kind="error">{errorText(q.error)}</Notice>;
  if (rows.length === 0) return null;

  return (
    <div style={{ display: "grid", gap: 12, marginTop: 28 }}>
      <h3 style={{ margin: 0, fontFamily: "Georgia, serif", fontSize: 20, fontWeight: 500 }}>Your previous feedback</h3>
      {rows.map((r) => (
        <div key={r.id} style={{ display: "grid", gap: 8, padding: 16, borderRadius: 14, border: `1px solid ${p.border}`, background: p.card }}>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            {r.rating && <span style={{ color: "#E8A33D", letterSpacing: 2 }}>{stars(r.rating)}</span>}
            <span style={{ fontSize: 12, color: p.muted }}>{fmtDateTime(r.created_at)}</span>
          </div>
          {r.comment && <div dir="auto" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: 15, lineHeight: 1.6 }}>{r.comment}</div>}
          {r.reply && (
            <div style={{ padding: "10px 12px", borderRadius: 10, border: `1px solid ${p.border}` }}>
              <div style={{ fontSize: 11, letterSpacing: ".12em", textTransform: "uppercase", color: p.muted }}>Agency reply</div>
              <div dir="auto" style={{ marginTop: 4, whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: 14, lineHeight: 1.6 }}>{r.reply}</div>
              {r.replied_at && <div style={{ marginTop: 6, fontSize: 12, color: p.muted }}>{fmtDateTime(r.replied_at)}</div>}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

// "How are we doing?": the client rates the agency from the portal.
export default function FeedbackForm() {
  const { p } = usePortalTheme();
  const qc = useQueryClient();
  const [rating, setRating] = useState(0);
  const [topic, setTopic] = useState("");
  const [comment, setComment] = useState("");

  const send = useMutation({
    mutationFn: () =>
      satisfactionApi.sendMine({
        ...(rating ? { rating } : {}),
        ...(comment.trim() ? { comment: comment.trim() } : {}),
        ...(topic ? { topic } : {}),
      }),
    onSuccess: () => {
      setRating(0); setTopic(""); setComment("");
      qc.invalidateQueries({ queryKey: ["satisfaction", "mine"] });
    },
  });

  const ok = rating > 0 || !!comment.trim();

  if (send.isSuccess) {
    return (
      <div>
        <div style={{ display: "grid", gap: 14 }}>
          <Notice kind="success">Thank you! Your agency got your feedback.</Notice>
          <div><Btn onClick={() => send.reset()}>Send another</Btn></div>
        </div>
        <MyFeedbackList />
      </div>
    );
  }

  return (
    <div>
      <form onSubmit={(e) => { e.preventDefault(); send.mutate(); }}
        style={{ display: "grid", gap: 16, padding: 22, borderRadius: 16, border: `1px solid ${p.border}`, background: p.card }}>
        <div>
          <h2 style={{ margin: 0, fontFamily: "Georgia, serif", fontSize: 24, fontWeight: 500 }}>How are we doing?</h2>
          <p style={{ margin: "6px 0 0", fontSize: 14, color: p.muted, lineHeight: 1.6 }}>Tell your agency what you think. It helps them serve you better.</p>
        </div>

        <div>
          <div style={{ display: "flex", gap: 6 }} role="radiogroup" aria-label="Rating">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} out of 5`}
                onClick={() => setRating(rating === n ? 0 : n)}
                style={{ border: 0, background: "transparent", cursor: "pointer", fontSize: 34, lineHeight: 1, padding: 2, color: n <= rating ? "#E8A33D" : p.muted, opacity: n <= rating ? 1 : 0.5 }}>
                {n <= rating ? "★" : "☆"}
              </button>
            ))}
          </div>
          {fieldError(send.error, "rating") && <div style={{ fontSize: 12, color: "#E5484D", marginTop: 4 }}>{fieldError(send.error, "rating")}</div>}
        </div>

        <div style={{ width: 240 }}>
          <Field label="About (optional)" error={fieldError(send.error, "topic")}>
            <Select value={topic} onChange={(e) => setTopic(e.target.value)}>
              <option value="">Anything</option>
              <option value="content">The content</option>
              <option value="timing">Timing</option>
              <option value="communication">Communication</option>
              <option value="results">Results</option>
            </Select>
          </Field>
        </div>

        <Field label="Your comment" error={fieldError(send.error, "comment")}>
          <TextArea value={comment} onChange={(e) => setComment(e.target.value)} dir="auto" maxLength={2000} />
        </Field>

        {send.isError && <Notice kind="error">{errorText(send.error)}</Notice>}
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Btn variant="primary" type="submit" disabled={send.isPending || !ok}>{send.isPending ? "Sending…" : "Send"}</Btn>
          {!ok && <span style={{ fontSize: 12, color: p.muted }}>Choose stars or write a comment.</span>}
        </div>
      </form>
      <MyFeedbackList />
    </div>
  );
}