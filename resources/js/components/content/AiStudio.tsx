import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../AuthContext";
import { can } from "../../services/auth";
import { usePortalTheme } from "../../services/portalTheme";
import { api } from "../../services/api";
import { agentApi, NOTE_PREFIX } from "../../services/agent";
import type { AgentRun } from "../../services/agent";
import { useAiOff } from "../../services/aiPolicy";
import { CONTENT_TYPES, contentApi } from "../../services/content";
import { ASPECT_RATIOS, mediaApi } from "../../services/media";
import { MediaPreview } from "./MediaGallery";
import AgentTimeline from "./AgentTimeline";
import AiOrb from "./AiOrb";
import { MediaWarnings, VoiceSelect, mediaErrorText, mediaHint, withVoice } from "./mediaHelpers";
import type { Voice } from "./mediaHelpers";
import { Badge, Btn, Field, Notice, Select, TextArea, TextInput, errorText, fieldError } from "../Ui";

type Mode = "text" | "image" | "reel" | "story";
type Msg =
  | { id: number; role: "user"; text: string }
  | { id: number; role: "agent"; text: string; runId: number; note: boolean; failed: boolean; corrected: boolean }
  | { id: number; role: "media"; mediaId: number; story: boolean };

let nextId = 1;

// The conversation itself lives in the backend (messages table). The browser only remembers WHICH conversation
// belongs to this user + client (+ task/post), plus the image/reel cards, which are not part of the conversation.
type Saved = { conversationId: number | null; media: { mediaId: number; story: boolean; at: number }[] };
type ServerMessage = { id: number; sender_type: string; sender_agent: string | null; content: string; meta?: { agent_run_id?: number } | null };
const readSaved = (key: string): Saved => {
  try { return { conversationId: null, media: [], ...(JSON.parse(localStorage.getItem(key) || "{}") as Partial<Saved>) }; } catch { return { conversationId: null, media: [] }; }
};
const writeSaved = (key: string, patch: Partial<Saved>) => {
  try { localStorage.setItem(key, JSON.stringify({ ...readSaved(key), ...patch })); } catch { /* storage blocked: the chat just will not be restored */ }
};

const REEL_STEPS: [string, string][] = [
  ["queued", "Waiting in the queue"],
  ["planning", "Planning"],
  ["image", "Creating the image"],
  ["video_voice_music", "Video, voice and music"],
  ["mixing", "Mixing"],
  ["saving", "Saving"],
];

function ReelProgress({ step }: { step?: string }) {
  // the AI service says "done" a few seconds before the file is saved, so we show it as the last step
  const idx = step === "done" ? REEL_STEPS.length - 1 : REEL_STEPS.findIndex(([k]) => k === step);
  if (idx < 0) return <span style={{ fontSize: 13, opacity: 0.7 }}>Working…</span>;
  return (
    <ol style={{ margin: 0, padding: 0, listStyle: "none", display: "grid", gap: 4, fontSize: 13 }}>
      {REEL_STEPS.map(([k, label], i) => (
        <li key={k} style={{ display: "flex", alignItems: "center", gap: 8, opacity: i > idx ? 0.4 : 1 }}>
          <span>{i < idx ? "✓" : i === idx ? "●" : "○"}</span>
          <span style={{ fontWeight: i === idx ? 600 : 400 }}>{label}</span>
        </li>
      ))}
    </ol>
  );
}
// One place to talk to the AI: it writes text, or makes an image, a reel or a story (an image at 9:16).
// `initial`: open with a client and a task (or a post) already chosen, so the question is about it.
export default function AiStudio({ clients, onClose, initial }: { clients: { id: number; name: string }[]; onClose: () => void; initial?: { clientId?: string; taskId?: number; contentId?: number } }) {
  const { p } = usePortalTheme();
  const { user } = useAuth();
  const qc = useQueryClient();
  const canMedia = can(user, "content.create");

  const [clientId, setClientId] = useState(initial?.clientId ?? "");
  const [mode, setMode] = useState<Mode>("text");
  const [language, setLanguage] = useState<"Arabic" | "English">("Arabic");
  const [voice, setVoice] = useState<Voice>("none");
  const [ratio, setRatio] = useState("1:1");
  const [conversationId, setConversationId] = useState<number | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [runId, setRunId] = useState<number | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const policy = useAiOff(clientId);
  const [restoring, setRestoring] = useState(false);
  const storageKey = `admind_ai_chat:${user?.id ?? 0}:${clientId}:${initial?.taskId ?? 0}:${initial?.contentId ?? 0}`;
  const textCount = useRef(0);
  textCount.current = messages.filter((m) => m.role !== "media").length;

  const send = useMutation({
    mutationFn: (message: string) =>
      agentApi.chat({
        client_id: Number(clientId),
        message,
        conversation_id: conversationId,
        language,
        // the task or post is sent with the first message only; the conversation remembers it
        ...(conversationId === null && initial?.taskId ? { task_id: initial.taskId } : {}),
        ...(conversationId === null && initial?.contentId ? { content_id: initial.contentId } : {}),
      }),
    onSuccess: (res) => {
      setConversationId(res.conversation_id);
      setRunId(res.agent_run_id);
      if (clientId) writeSaved(storageKey, { conversationId: res.conversation_id });
    },
  });

  // A story is made like an image (kind "image"); the mode is remembered so the post can be created as a story.
  const generate = useMutation({
    mutationFn: (v: { request: string; mode: Mode }) =>
      mediaApi.generate({
        client_id: Number(clientId),
        kind: v.mode === "reel" ? "reel" : "image",
        request: v.mode === "reel" ? withVoice(v.request, voice) : v.request,
        aspect_ratio: ratio,
        ...(v.mode === "reel" ? { language } : {}),
      }),
    onSuccess: (media, v) => {
      setMessages((m) => [...m, { id: nextId++, role: "media", mediaId: media.id, story: v.mode === "story" }]);
      writeSaved(storageKey, { media: [...readSaved(storageKey).media, { mediaId: media.id, story: v.mode === "story", at: textCount.current }] });
      qc.invalidateQueries({ queryKey: ["media"] });
    },
  });

  const run = useQuery({
    queryKey: ["agent-run", runId],
    queryFn: () => agentApi.run(runId as number),
    enabled: runId !== null,
    refetchInterval: (q) => (!q.state.data || q.state.data.status === "running" ? 3000 : false),
  });

  // when a text answer is ready, add it to the chat
  useEffect(() => {
    const r: AgentRun | undefined = run.data;
    if (runId === null || !r || r.id !== runId || r.status === "running") return;
    const text = r.status === "failed" ? r.error || "The AI could not finish. Try again later." : r.output || "";
    setMessages((m) => [
      ...m,
      {
        id: nextId++, role: "agent", text, runId: r.id,
        failed: r.status === "failed",
        corrected: r.verification_status === "corrected",
        note: r.status === "succeeded" && (!!r.needs_info || text.startsWith(NOTE_PREFIX)),
      },
    ]);
    setRunId(null);
  }, [run.data, runId]);

  // Coming back to the chat: ask the backend for the conversation we were in, so nothing is lost when the employee leaves.
  useEffect(() => {
    if (!clientId) return;
    const saved = readSaved(storageKey);
    if (saved.conversationId === null) return;
    let cancelled = false;
    setRestoring(true);
    api<ServerMessage[]>(`/conversations/${saved.conversationId}/messages`)
      .then((rows) => {
        if (cancelled) return;
        const text: Msg[] = rows.map((r): Msg =>
          r.sender_type === "user"
            ? { id: nextId++, role: "user", text: r.content }
            : { id: nextId++, role: "agent", text: r.content, runId: r.meta?.agent_run_id ?? 0, note: r.content.startsWith(NOTE_PREFIX), failed: false, corrected: false });
        const merged: Msg[] = [];
        const cards = [...saved.media].sort((a, b) => a.at - b.at);
        let ci = 0;
        const flush = (upTo: number) => {
          while (ci < cards.length && cards[ci].at <= upTo) { merged.push({ id: nextId++, role: "media", mediaId: cards[ci].mediaId, story: cards[ci].story }); ci++; }
        };
        flush(0);
        text.forEach((m, i) => { merged.push(m); flush(i + 1); });
        flush(Number.MAX_SAFE_INTEGER);
        setMessages(merged);
        setConversationId(saved.conversationId);
      })
      .catch(() => { if (!cancelled) writeSaved(storageKey, { conversationId: null, media: [] }); }) // deleted or not ours any more: start fresh
      .finally(() => { if (!cancelled) setRestoring(false); });
    return () => { cancelled = true; };
  }, [storageKey]);

  useEffect(() => { bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages, runId]);

  const busy = send.isPending || generate.isPending || runId !== null;
  const canSend = !!clientId && !policy.off && input.trim().length > 0 && !busy;

  const submit = () => {
    if (!canSend) return;
    const text = input.trim();
    setMessages((m) => [...m, { id: nextId++, role: "user", text }]);
    setInput("");
    if (mode === "text") send.mutate(text);
    else generate.mutate({ request: text, mode });
  };

  const chooseMode = (m: Mode) => {
    setMode(m);
    setRatio(m === "reel" || m === "story" ? "9:16" : "1:1");
    send.reset();
    generate.reset();
  };
  const clearChat = () => { setMessages([]); setConversationId(null); setRunId(null); send.reset(); generate.reset(); };
  // "New conversation" forgets the saved one; switching client only clears the screen (each client keeps its own chat).
  const newConversation = () => { writeSaved(storageKey, { conversationId: null, media: [] }); clearChat(); };
  const changeClient = (v: string) => { clearChat(); setClientId(v); };

  const placeholder = !clientId
    ? "Choose a client first"
    : policy.off ? "The AI is turned off for this client"
    : mode === "text" ? "Write your request…"
    : mode === "image" ? "Describe the image you want…"
    : mode === "story" ? "Describe the story image you want…"
    : "Describe the reel you want. Pick a voice below if you want a voiceover.";

  const modeBtn = (m: Mode, label: string) => (
    <button
      type="button"
      className={mode === m ? "ai-button ai-button-solid" : "ai-button"}
      style={{ padding: "6px 14px", fontSize: 13, cursor: "pointer" }}
      onClick={() => chooseMode(m)}
    >
      {label}
    </button>
  );

  return (
    <div className="ai-surface" style={{ marginBottom: 26, padding: 20 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <h2 style={{ margin: 0, fontFamily: "Georgia, serif", fontSize: 24, fontWeight: 500, color: p.aiText, display: "flex", alignItems: "center", gap: 10 }}>
          <span className="ai-dot" />Create with AI
        </h2>
        <div style={{ display: "flex", gap: 8 }}>
          {messages.length > 0 && <Btn small onClick={newConversation} disabled={busy}>New conversation</Btn>}
          <Btn small onClick={onClose}>Close</Btn>
        </div>
      </div>

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", margin: "16px 0", alignItems: "center" }}>
        <div style={{ width: 240 }}>
          <Select aria-label="Client" value={clientId} onChange={(e) => changeClient(e.target.value)} disabled={!!(initial?.taskId || initial?.contentId)}>
            <option value="">Choose a client…</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </div>
        <div style={{ width: 150 }}>
          <Select aria-label="Language" value={language} onChange={(e) => setLanguage(e.target.value as "Arabic" | "English")}>
            <option value="Arabic">Arabic</option>
            <option value="English">English</option>
          </Select>
        </div>
        {mode !== "text" && (
          <div style={{ width: 110 }}>
            <Select aria-label="Shape" value={ratio} onChange={(e) => setRatio(e.target.value)}>
              {ASPECT_RATIOS.map((r) => <option key={r} value={r}>{r}</option>)}
            </Select>
          </div>
        )}
        {mode === "reel" && (
          <div style={{ width: 170 }}>
            <VoiceSelect value={voice} onChange={setVoice} noneLabel="No voiceover" />
          </div>
        )}
      </div>

      {(initial?.taskId || initial?.contentId) && (
        <div style={{ marginBottom: 14 }}>
          <Badge>{initial.taskId ? `Asking about task #${initial.taskId}` : `Asking about post #${initial.contentId}`}</Badge>
        </div>
      )}

      {policy.off && (
        <div style={{ marginBottom: 14, padding: "10px 14px", borderRadius: 12, border: `1px solid ${p.border}`, color: p.muted, fontSize: 13 }}>
          {policy.message}
        </div>
      )}

      <div style={{ display: "grid", gap: 14, minHeight: messages.length > 0 || busy ? 160 : undefined, padding: 16, borderRadius: 14, border: `1px solid ${p.border}` }}>
        {restoring && <p style={{ margin: 0, fontSize: 13, color: p.muted }}>Loading your previous conversation…</p>}
        {messages.length === 0 && !busy && !restoring && (
          <p style={{ margin: 0, fontSize: 14, color: p.muted, lineHeight: 1.6 }}>
            {clientId ? "Choose Text, Image, Reel or Story, then write what you need." : "Choose a client first."}
          </p>
        )}

        {messages.map((m) => {
          if (m.role === "media") return <MediaCard key={m.id} id={m.mediaId} clientId={Number(clientId)} story={m.story} />;
          return (
            <div key={m.id} style={{ display: "grid", gap: 8, justifyItems: m.role === "user" ? "end" : "start" }}>
              <div dir="auto" style={{
                maxWidth: "88%", padding: "12px 16px", borderRadius: 14, whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: 15, lineHeight: 1.7,
                background: m.role === "user" ? `linear-gradient(135deg, ${p.ai2}, ${p.ai})` : p.aiBg,
                color: m.role === "user" ? p.aiOn : p.text,
                border: m.role === "user" ? "none" : `1px solid ${m.role === "agent" && m.failed ? "#E5484D" : p.aiBorder}`,
              }}>
                {m.role === "agent" && m.note && <div style={{ marginBottom: 6 }}><Badge tone="warn">The AI needs more information</Badge></div>}
                {m.role === "agent" && m.failed && <div style={{ marginBottom: 6 }}><Badge tone="bad">Failed</Badge></div>}
                {m.text}
              </div>
              {m.role === "agent" && m.corrected && <Badge>Corrected by the AI's fact check</Badge>}
              {m.role === "agent" && !m.failed && !m.note && clientId && m.runId > 0 && (
                <SaveAsContent clientId={Number(clientId)} runId={m.runId} text={m.text} />
              )}
            </div>
          );
        })}

        {busy && (
          mode === "text" ? (
            <AgentTimeline run={run.data} />
          ) : (
            <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 14, color: p.aiText }}>
              <AiOrb size={20} />
              Sending your request…
            </div>
          )
        )}
        {send.isError && <Notice kind="error">{errorText(send.error)}</Notice>}
        {generate.isError && <Notice kind="error">{mediaErrorText(generate.error)}</Notice>}
        {run.isError && <Notice kind="error">{errorText(run.error)}</Notice>}
        <div ref={bottom} />
      </div>

      <form onSubmit={(e) => { e.preventDefault(); submit(); }} style={{ display: "grid", gap: 10, marginTop: 14 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {modeBtn("text", "Text")}
          {canMedia && modeBtn("image", "Image")}
          {canMedia && modeBtn("reel", "Reel")}
          {canMedia && modeBtn("story", "Story")}
        </div>
        <TextArea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); } }}
          maxLength={mode === "text" ? 4000 : 1980}
          dir="auto"
          placeholder={placeholder}
          disabled={!clientId || policy.off}
        />
     
       
        <div>
          <button
            type="submit"
            className="ai-button ai-button-solid"
            disabled={!canSend}
            title={policy.off ? policy.message : undefined}
            style={{ padding: "10px 22px", cursor: canSend ? "pointer" : "not-allowed", opacity: canSend ? 1 : 0.55 }}
          >
            {busy ? "Please wait…" : mode === "text" ? "Send" : "Create"}
          </button>
        </div>
      </form>
    </div>
  );
}

// A card for one image, story or reel: shows the progress, then the file.
function MediaCard({ id, clientId, story }: { id: number; clientId: number; story: boolean }) {
  const { p } = usePortalTheme();
  const q = useQuery({
    queryKey: ["media-item", id],
    queryFn: () => mediaApi.get(id),
    refetchInterval: (s) => (s.state.data?.status === "processing" ? 5000 : false),
  });
  const m = q.data;

  const box: React.CSSProperties = { maxWidth: 420, padding: 14, borderRadius: 14, border: `1px solid ${p.border}`, display: "grid", gap: 10 };

  if (q.isError) return <Notice kind="error">{errorText(q.error)}</Notice>;
  if (!m) return <div style={{ ...box, color: p.muted, fontSize: 14 }}>Starting…</div>;
  if (m.status === "processing") {
    return (
      <div style={{ ...box, color: p.muted, fontSize: 14, borderColor: p.aiBorder }}>
        <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <AiOrb size={22} />
          <strong style={{ color: p.text }}>{m.type === "video" ? "Reel" : story ? "Story" : "Image"}</strong>
          {m.type !== "video" && <span>· Creating…</span>}
        </span>
        {m.type === "video" && <ReelProgress step={m.metadata?.step} />}
      </div>
    );
  }
  if (m.status === "failed") return <Notice kind="error">{mediaHint(m.error || "The AI could not make this file.")}</Notice>;

  return (
    <div style={box}>
      <MediaPreview m={m} onBroken={() => q.refetch()} />
      {m.metadata?.script && <div dir="auto" style={{ whiteSpace: "pre-wrap", fontSize: 13, lineHeight: 1.6 }}><strong>Voiceover:</strong> {m.metadata.script}</div>}
      <MediaWarnings m={m} />
      <span style={{ fontSize: 12, color: p.muted }}>
        Saved in the <Link to="/media" style={{ fontWeight: 600 }}>Media library</Link>.
      </span>
      <PostFromMedia mediaId={m.id} clientId={clientId} story={story} />
      <AddToDraft mediaId={m.id} clientId={clientId} />
    </div>
  );
}

// "Create a post with this file": the backend makes a draft post from the media. A story is sent as type "story" on Instagram.
function PostFromMedia({ mediaId, clientId, story }: { mediaId: number; clientId: number; story: boolean }) {
  const qc = useQueryClient();
  const make = useMutation({
    mutationFn: () =>
      api<{ id?: number; content?: { id: number } }>("/content", {
        method: "POST",
        body: { client_id: clientId, media_id: mediaId, ...(story ? { type: "story", platform: "instagram" } : {}) },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["content-list"] }),
  });
  const newId = make.data?.id ?? make.data?.content?.id;

  if (make.isSuccess) {
    return (
      <Notice kind="success">
        {story ? "Story created as a draft." : "Post created as a draft."}{" "}
        {newId ? <Link to={`/content/${newId}`} style={{ fontWeight: 600 }}>Open it</Link> : <Link to="/content" style={{ fontWeight: 600 }}>See it in Content</Link>}
      </Notice>
    );
  }
  return (
    <div style={{ display: "grid", gap: 8 }}>
      {make.isError && <Notice kind="error">{errorText(make.error)}</Notice>}
      <div>
        <Btn small variant="primary" onClick={() => make.mutate()} disabled={make.isPending}>
          {make.isPending ? "Creating…" : story ? "Create a story with this file" : "Create a post with this file"}
        </Btn>
      </div>
    </div>
  );
}

// "Add to a draft": attach this image or reel to one of the client's drafts.
function AddToDraft({ mediaId, clientId }: { mediaId: number; clientId: number }) {
  const qc = useQueryClient();
  const [postId, setPostId] = useState("");
  const drafts = useQuery({
    queryKey: ["drafts-for-media", clientId],
    queryFn: () => contentApi.list({ client_id: String(clientId), status: "draft", type: "", platform: "", page: 1, per_page: 50 }),
  });
  const add = useMutation({
    mutationFn: () => mediaApi.attach(Number(postId), mediaId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["content-media", Number(postId)] }),
  });

  if (add.isSuccess) {
    return <Notice kind="success">Added to the draft. <Link to={`/content/${postId}`} style={{ fontWeight: 600 }}>Open the post</Link></Notice>;
  }
  const list = drafts.data?.data ?? [];
  if (drafts.isLoading || list.length === 0) return null;

  return (
    <div style={{ display: "grid", gap: 8 }}>
      <Select aria-label="Draft" value={postId} onChange={(e) => setPostId(e.target.value)}>
        <option value="">Or add it to an existing draft…</option>
        {list.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
      </Select>
      {add.isError && <Notice kind="error">{errorText(add.error)}</Notice>}
      <div><Btn small onClick={() => add.mutate()} disabled={!postId || add.isPending}>{add.isPending ? "Adding…" : "Add to a draft"}</Btn></div>
    </div>
  );
}

// "Save as content": the AI's answer becomes a draft the team can review and send for approval.
function SaveAsContent({ clientId, runId, text }: { clientId: number; runId: number; text: string }) {
  const { p } = usePortalTheme();
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<string>("post");
  const [title, setTitle] = useState(text.replace(/\s+/g, " ").trim().slice(0, 50));

  const save = useMutation({ mutationFn: () => agentApi.saveAsContent({ client_id: clientId, type, platform: "instagram", title: title.trim(), agent_run_id: runId }) });

  if (save.isSuccess) {
    return (
      <div style={{ fontSize: 13 }}>
        <Notice kind="success">Saved as a draft. <Link to={`/content/${save.data.id}`} style={{ fontWeight: 600 }}>Open it to send it for approval</Link></Notice>
      </div>
    );
  }
  if (!open) return <Btn small onClick={() => setOpen(true)}>Save as content</Btn>;

  return (
    <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }}
      style={{ display: "grid", gap: 10, width: "min(420px, 100%)", padding: 14, borderRadius: 14, border: `1px solid ${p.border}` }}>
      <Field label="Type" error={fieldError(save.error, "type")}>
        <Select value={type} onChange={(e) => setType(e.target.value)}>
          {CONTENT_TYPES.map((t) => <option key={t} value={t}>{t[0].toUpperCase() + t.slice(1)}</option>)}
        </Select>
      </Field>
      <Field label="Title *" error={fieldError(save.error, "title")}>
        <TextInput value={title} onChange={(e) => setTitle(e.target.value)} maxLength={255} dir="auto" />
      </Field>
      <span style={{ fontSize: 12, color: p.muted }}>Platform: Instagram</span>
      {save.isError && <Notice kind="error">{errorText(save.error)}</Notice>}
      <div style={{ display: "flex", gap: 8 }}>
        <Btn small variant="primary" type="submit" disabled={save.isPending || !title.trim()}>{save.isPending ? "Saving…" : "Save"}</Btn>
        <Btn small onClick={() => setOpen(false)}>Cancel</Btn>
      </div>
    </form>
  );
}