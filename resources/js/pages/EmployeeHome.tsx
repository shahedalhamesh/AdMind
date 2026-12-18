import { useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../components/AuthContext";
import { can } from "../services/auth";
import { useI18n } from "../services/i18n";
import { usePortalTheme } from "../services/portalTheme";
import { contentApi } from "../services/content";
import { tasksApi } from "../services/tasks";

// Welcome lines: one is picked each time the page opens (never the same one twice in a row).
// {name} is replaced with the first name. The Arabic lines are written for any reader.
const WELCOME_EN = [
  "Good to see you, {name}. Let's make today count.",
  "A new day, a new idea. What will you create?",
  "Great content starts with a small spark.",
  "Welcome back, {name}. Your clients are lucky to have you.",
  "Small steps, big campaigns. You've got this.",
  "Make something people will remember.",
  "Every post tells a story. Make it a good one.",
  "Ready when you are. Let's get creative.",
  "Your ideas move brands forward. Keep going.",
  "Good things happen when creativity meets teamwork.",
  "Today is a great day to publish something great.",
  "Hello, {name}. Let's turn ideas into results.",
];
const WELCOME_AR = [
  "سعدنا برؤيتك يا {name}. لنجعل اليوم مميزاً.",
  "يوم جديد وفكرة جديدة. هل نبدع معاً؟",
  "المحتوى الرائع يبدأ بشرارة صغيرة.",
  "أهلاً بعودتك يا {name}. عملاؤنا محظوظون بوجودك.",
  "خطوات صغيرة وحملات كبيرة. نحن معك.",
  "لنصنع اليوم شيئاً يتذكره الناس.",
  "كل منشور يحكي قصة. لنجعلها قصة جميلة.",
  "جاهزون متى شئت. هيا نبدع.",
  "أفكارك تدفع العلامات التجارية إلى الأمام.",
  "الأشياء الجميلة تحدث حين يلتقي الإبداع بالعمل الجماعي.",
  "اليوم يوم مناسب لنشر شيء رائع.",
  "مرحباً يا {name}. هيا نحوّل الأفكار إلى نتائج.",
];

// index of the line for this visit: random, and different from the last one shown
function pickWelcomeIndex(count: number): number {
  let last = -1;
  try { last = Number(localStorage.getItem("admind.welcome.last") ?? -1); } catch { /* storage not available */ }
  let next = Math.floor(Math.random() * count);
  if (count > 1 && next === last) next = (next + 1 + Math.floor(Math.random() * (count - 1))) % count;
  try { localStorage.setItem("admind.welcome.last", String(next)); } catch { /* storage not available */ }
  return next;
}

// Home for an employee: a rotating welcome line, and two small cards that lead to the full pages.
const NEW_DAYS = 3; // a task counts as new for this many days after it was created

export default function EmployeeHome() {
  const { p } = usePortalTheme();
  const { user } = useAuth();
  const { lang } = useI18n();
  const arabic = lang === "ar";
  const [welcomeIndex] = useState(() => pickWelcomeIndex(WELCOME_EN.length));
  const first = user?.name?.split(" ")[0] ?? (arabic ? "صديقنا" : "there");
  const welcome = (arabic ? WELCOME_AR : WELCOME_EN)[welcomeIndex].replace("{name}", first);
  const today = new Date().toLocaleDateString(arabic ? "ar" : "en-GB", { weekday: "long", day: "numeric", month: "long" });

  const showTasks = can(user, "tasks.view");
  const tasks = useQuery({
    queryKey: ["tasks", { home: "new" }],
    queryFn: () => tasksApi.list({ mine: "1", top_level: "1", per_page: 100 }),
    enabled: showTasks,
  });
  const revisions = useQuery({
    queryKey: ["content-list", { home: "revision_requested" }],
    queryFn: () => contentApi.list({ status: "revision_requested", per_page: 100 }),
  });

  const approvedQ = useQuery({
    queryKey: ["content-list", { home: "approved" }],
    queryFn: () => contentApi.list({ status: "approved", per_page: 100 }),
  });
  const approved = approvedQ.data?.data.length ?? 0;

  // new = still not started, or created in the last few days
  const since = Date.now() - NEW_DAYS * 24 * 3600 * 1000;
  const newTasks = (tasks.data?.data ?? []).filter((t) => {
    const created = (t as { created_at?: string }).created_at;
    return t.status !== "completed" && (t.status === "new" || (created ? new Date(created).getTime() >= since : false));
  }).length;
  const changes = revisions.data?.data.length ?? 0;

  const svg = (children: ReactNode) => (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
  );
  const iconTask = svg(<><rect x="4" y="3" width="16" height="18" rx="3" /><path d="M8 9l2 2 4-4" /><path d="M8 16h8" /></>);
  const iconEdit = svg(<><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" /></>);

  const iconCheck = svg(<><circle cx="12" cy="12" r="9" /><path d="M8 12.5l2.7 2.7L16 9.5" /></>);

  // the last sentence of the welcome line is shown in the accent colour
  const parts = welcome.split(/(?<=[.!?؟])\s+/);
  const lead = parts.length > 1 ? parts.slice(0, -1).join(" ") + " " : "";
  const tail = parts.length > 1 ? parts[parts.length - 1] : welcome;

  const CORAL = "#F26B4A";
  const TEAL = "#2DD4D0";
  const VIOLET = "#A78BFA";

  const card = (to: string, count: number, ready: boolean, tone: string, icon: ReactNode, pill: { en: string; ar: string },
    label: { en: string; ar: string }, none: { en: string; ar: string }, cta: { en: string; ar: string }) => {
    const on = ready && count > 0;
    return (
      <Link to={to} className="eh-card" dir={arabic ? "rtl" : "ltr"} data-no-i18n style={{ ["--tone" as string]: tone }}>
        <span className="eh-bar" />
        <span className="eh-top">
          <span className="eh-icon">{icon}</span>
          {on && <span className="eh-pill">{arabic ? pill.ar : pill.en}</span>}
        </span>
        <span>
          <span className="eh-num" style={{ opacity: on || !ready ? 1 : 0.45 }}>{ready ? count : "…"}</span>
          <span className="eh-label">{ready && count === 0 ? (arabic ? none.ar : none.en) : (arabic ? label.ar : label.en)}</span>
        </span>
        <span className="eh-cta">{arabic ? cta.ar : cta.en} {arabic ? "←" : "→"}</span>
      </Link>
    );
  };

  return (
    <div>
      <style>{`
        .eh-hero { border-radius: 22px; padding: clamp(24px, 4vw, 40px) clamp(22px, 4vw, 40px); border: 1px solid color-mix(in srgb, ${p.text} 14%, transparent);
          background: radial-gradient(560px 240px at 6% 0%, rgba(80,150,220,.20), transparent 70%), radial-gradient(440px 230px at 100% 100%, rgba(242,107,74,.13), transparent 70%); }
        .eh-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 16px; margin-top: 26px; max-width: 1040px; }
        .eh-card { position: relative; overflow: hidden; display: grid; gap: 22px; padding: 22px 24px; border-radius: 18px; text-decoration: none; color: ${p.text};
          background: color-mix(in srgb, ${p.text} 5%, transparent); border: 1px solid color-mix(in srgb, ${p.text} 16%, transparent);
          transition: transform .16s ease, border-color .16s ease, box-shadow .16s ease; }
        .eh-card:hover { transform: translateY(-3px); border-color: var(--tone); box-shadow: 0 12px 30px -16px var(--tone); }
        .eh-bar { position: absolute; inset-inline-start: 0; top: 22px; bottom: 22px; width: 3px; border-radius: 3px; background: var(--tone); }
        .eh-top { display: flex; justify-content: space-between; align-items: center; }
        .eh-icon { width: 44px; height: 44px; border-radius: 14px; display: grid; place-items: center; color: var(--tone);
          background: color-mix(in srgb, var(--tone) 14%, transparent); border: 1px solid color-mix(in srgb, var(--tone) 42%, transparent); }
        .eh-pill { font-size: 12px; font-weight: 600; color: var(--tone); border: 1px solid color-mix(in srgb, var(--tone) 55%, transparent); border-radius: 999px; padding: 3px 12px; }
        .eh-num { font-family: Georgia, serif; font-size: 56px; line-height: 1; }
        .eh-label { margin-inline-start: 10px; font-size: 16px; color: ${p.muted}; }
        .eh-cta { font-size: 14px; font-weight: 600; color: var(--tone); }
      `}</style>

      <div className="eh-hero">
        <p style={{ margin: 0, fontFamily: "ui-monospace, monospace", fontSize: 11, letterSpacing: ".22em", textTransform: "uppercase", color: CORAL }}>{today}</p>
        <h1 dir={arabic ? "rtl" : "ltr"} style={{ margin: "14px 0 0", maxWidth: 760, fontFamily: "Georgia, serif", fontSize: "clamp(30px, 4.2vw, 44px)", lineHeight: 1.2, fontWeight: 400 }}>
          {lead}<span style={{ color: parts.length > 1 ? CORAL : "inherit" }}>{tail}</span>
        </h1>
      </div>

      <div className="eh-grid">
        {showTasks && card("/tasks", newTasks, tasks.isSuccess, CORAL, iconTask,
          { en: "New", ar: "جديدة" },
          { en: newTasks === 1 ? "task waiting" : "tasks waiting", ar: newTasks === 1 ? "مهمة بانتظارك" : "مهام بانتظارك" },
          { en: "No new tasks", ar: "ما في مهام جديدة" },
          { en: "Open tasks", ar: "فتح المهام" })}
        {card("/content", changes, revisions.isSuccess, TEAL, iconEdit,
          { en: "Needs you", ar: "بانتظارك" },
          { en: changes === 1 ? "change request" : "change requests", ar: changes === 1 ? "طلب تعديل" : "طلبات تعديل" },
          { en: "No change requests", ar: "ما في طلبات تعديل" },
          { en: "Review changes", ar: "مراجعة التعديلات" })}
        {card("/content", approved, approvedQ.isSuccess, VIOLET, iconCheck,
          { en: "Ready", ar: "جاهزة" },
          { en: approved === 1 ? "approved post" : "approved posts", ar: approved === 1 ? "منشور معتمد" : "منشورات معتمدة" },
          { en: "Nothing approved yet", ar: "ما في شي معتمد لسا" },
          { en: "See approved", ar: "عرض المعتمد" })}
      </div>
    </div>
  );
}