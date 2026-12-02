import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../AuthContext";
import { usePortalTheme } from "../../services/portalTheme";
import { asStrings, clientsApi } from "../../services/clients";
import { Btn, Field, Loading, Notice, TagInput, TextArea, TextInput, errorText, fieldError } from "../Ui";

// "My brand": the client fills in and edits its own brand profile. The AI writes in this voice.
export default function BrandProfile() {
  const { p } = usePortalTheme();
  const { user } = useAuth();
  const qc = useQueryClient();
  const clientId = user?.client_id ?? 0;

  const query = useQuery({ queryKey: ["client-profile", clientId], queryFn: () => clientsApi.profile(clientId), enabled: clientId > 0 });

  const [editing, setEditing] = useState(false);
  const [tone, setTone] = useState("");
  const [audience, setAudience] = useState("");
  const [style, setStyle] = useState("");
  const [guidelines, setGuidelines] = useState("");
  const [forbidden, setForbidden] = useState<string[]>([]);
  const [platforms, setPlatforms] = useState<string[]>([]);
  // kept as they are: the portal does not edit colors and fonts
  const [colors, setColors] = useState<string[]>([]);
  const [fonts, setFonts] = useState<string[]>([]);

  const fill = (pr?: { tone?: string | null; target_audience?: string | null; content_style?: string | null; guidelines?: string | null; colors?: unknown; fonts?: unknown; forbidden_words?: unknown; platforms?: unknown } | null) => {
    setTone(pr?.tone ?? "");
    setAudience(pr?.target_audience ?? "");
    setStyle(pr?.content_style ?? "");
    setGuidelines(pr?.guidelines ?? "");
    setColors(asStrings(pr?.colors as never));
    setFonts(asStrings(pr?.fonts as never));
    setForbidden(asStrings(pr?.forbidden_words as never));
    setPlatforms(asStrings(pr?.platforms as never));
  };

  useEffect(() => { if (query.data?.profile) fill(query.data.profile); }, [query.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useMutation({
    mutationFn: () =>
      clientsApi.saveProfile(clientId, {
        tone: tone.trim(),
        target_audience: audience.trim(),
        content_style: style.trim() || null,
        guidelines: guidelines.trim() || null,
        colors,
        fonts,
        forbidden_words: forbidden,
        platforms,
      }),
    onSuccess: () => {
      setEditing(false);
      qc.invalidateQueries({ queryKey: ["client-profile", clientId] });
    },
  });

  if (query.isLoading) return <Loading />;
  if (query.isError) return <Notice kind="error">{errorText(query.error)}</Notice>;

  const hasProfile = !!query.data?.profile;
  const locked = hasProfile && !editing;
  const err = save.error;

  return (
    <div style={{ display: "grid", gap: 16, padding: 22, borderRadius: 16, border: `1px solid ${p.border}`, background: p.card }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
        <div>
          <h2 style={{ margin: 0, fontFamily: "Georgia, serif", fontSize: 24, fontWeight: 500 }}>My brand</h2>
          <p style={{ margin: "6px 0 0", fontSize: 14, color: p.muted, lineHeight: 1.6 }}>
            This is how your agency writes for you. Keep it up to date and your posts will sound like you.
          </p>
        </div>
        {hasProfile && !editing && <Btn small onClick={() => setEditing(true)}>Edit</Btn>}
      </div>

      {!hasProfile && <Notice>Tell us about your brand. At least the tone and your audience.</Notice>}

      <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} style={{ display: "grid", gap: 14 }}>
        <Field label="Tone *" error={fieldError(err, "tone")}>
          <TextInput value={tone} onChange={(e) => setTone(e.target.value)} maxLength={255} disabled={locked} required />
        </Field>
        <Field label="Target audience *" error={fieldError(err, "target_audience")}>
          <TextArea value={audience} onChange={(e) => setAudience(e.target.value)} disabled={locked} required />
        </Field>
        <Field label="Content style" error={fieldError(err, "content_style")}>
          <TextArea value={style} onChange={(e) => setStyle(e.target.value)} disabled={locked} />
        </Field>
        <Field label="Guidelines" error={fieldError(err, "guidelines")}>
          <TextArea value={guidelines} onChange={(e) => setGuidelines(e.target.value)} disabled={locked} />
        </Field>
        <Field label="Platforms" error={fieldError(err, "platforms")} hint={!locked ? "Press Enter after each one." : undefined}>
          <TagInput value={platforms} onChange={setPlatforms} placeholder="For example: instagram" disabled={locked} />
        </Field>
        <Field label="Words to never use" error={fieldError(err, "forbidden_words")} hint={!locked ? "Press Enter after each word." : undefined}>
          <TagInput value={forbidden} onChange={setForbidden} placeholder="Type a word and press Enter" disabled={locked} />
        </Field>

        {err && <Notice kind="error">{errorText(err)}</Notice>}
        {save.isSuccess && <Notice kind="success">Saved. Your agency has been told.</Notice>}

        {!locked && (
          <div style={{ display: "flex", gap: 8 }}>
            <Btn variant="primary" type="submit" disabled={save.isPending || !tone.trim() || !audience.trim()}>{save.isPending ? "Saving…" : "Save"}</Btn>
            {hasProfile && <Btn onClick={() => { fill(query.data?.profile); save.reset(); setEditing(false); }} disabled={save.isPending}>Cancel</Btn>}
          </div>
        )}
      </form>
    </div>
  );
}