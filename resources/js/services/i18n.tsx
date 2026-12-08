import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";

export type Lang = "en" | "ar";
const KEY = "admind_lang";

/* English text (exact, trimmed) → Arabic. A text that is not here stays English.
   To find what is still missing: switch to Arabic, open the browser console, run  __missingTexts()  */
const ar: Record<string, string> = {
  // navigation
  Home: "الرئيسية", Clients: "العملاء", Team: "الفريق", Content: "المحتوى", Approvals: "الموافقات",
  "AI Assistant": "المساعد الذكي", Tasks: "المهام", Reports: "التقارير", Media: "الوسائط",
  Meetings: "الاجتماعات", Recommendations: "التوصيات", Campaigns: "الحملات", Notifications: "الإشعارات",
  Settings: "الإعدادات", "Sign out": "تسجيل الخروج", "Sign in": "تسجيل الدخول",
  // common
  Save: "حفظ", Cancel: "إلغاء", Close: "إغلاق", Edit: "تعديل", Delete: "حذف", Create: "إنشاء",
  Add: "إضافة", Remove: "إزالة", Back: "رجوع", Next: "التالي", Previous: "السابق", Search: "بحث",
  Send: "إرسال", Upload: "رفع", Download: "تنزيل", Confirm: "تأكيد", "Choose…": "اختاري…",
  "Saving…": "جاري الحفظ…", "Creating…": "جاري الإنشاء…", "Sending…": "جاري الإرسال…", Loading: "جاري التحميل",
  "← Previous": "السابق →", "Next →": "← التالي", "← All content": "المحتوى كله →",
  "Nothing here.": "ما في شي هون.", Name: "الاسم", Email: "البريد الإلكتروني", Password: "كلمة المرور",
  Status: "الحالة", Type: "النوع", Platform: "المنصة", Client: "العميل", Date: "التاريخ", Language: "اللغة",
  "All clients": "كل العملاء", "All statuses": "كل الحالات", Active: "نشط", Disabled: "معطّل",
  // content & approvals
  "New content": "محتوى جديد", Draft: "مسودة", "In review": "قيد المراجعة", Approved: "تمت الموافقة",
  Scheduled: "مجدول", Published: "منشور", Failed: "فشل", "Changes requested": "مطلوب تعديل",
  Post: "منشور", Reel: "ريل", Story: "ستوري", Text: "النص", Script: "السكربت", Versions: "النسخ",
  "Send for approval": "إرسال للموافقة", Approve: "موافقة", "Request changes": "طلب تعديل", Reject: "رفض",
  "Approval history": "سجل الموافقات", "Manager review": "مراجعة المدير", "Client review": "مراجعة العميل",
  "Mark as published": "تعليم كمنشور", Waiting: "بالانتظار", Rejected: "مرفوض",
  // campaigns
  "New campaign": "حملة جديدة", "Create campaign": "إنشاء حملة", Objective: "الهدف", Budget: "الميزانية",
  Channels: "القنوات", Starts: "تبدأ", Ends: "تنتهي", Planned: "مخطط لها", Paused: "متوقفة", Completed: "مكتملة",
  "Content in this campaign": "المحتوى بهذه الحملة", "No campaigns yet.": "ما في حملات لسا.",
  // tasks / meetings / reports
  "Create task": "إنشاء مهمة", "To do": "للعمل", "In progress": "قيد التنفيذ", Done: "منجزة",
  "My tasks": "مهامي", "New meeting": "اجتماع جديد", Transcript: "النص المفرّغ", Summary: "الملخص",
  "Action items": "بنود العمل", Numbers: "الأرقام", Goals: "الأهداف", "To review": "للمراجعة", Decided: "تم البت فيها",
  // login / portal
  Welcome: "أهلاً", "Welcome back": "أهلاً بعودتك", "Create account": "إنشاء حساب",
  "Sign in to your account": "سجّلي الدخول لحسابك",
    WORKSPACE: "مساحة العمل",
  "COMING SOON": "قريباً",
  "Log out": "تسجيل الخروج",
  "Search clients, content, requests": "ابحثي عن عملاء، محتوى، طلبات",
  "Your agency": "وكالتك",
  User: "مستخدم",
    // meetings, team access, requests, publishing
  "+ New meeting": "+ اجتماع جديد",
  "● Record a meeting": "● تسجيل اجتماع",
  "Has a transcript": "فيه نص مفرّغ",
  Processing: "قيد المعالجة",
  Summarized: "تم التلخيص",
  "Choose a client first.": "اختاري عميل أول.",
  "Filter by status": "تصفية حسب الحالة",
  "Remaining:": "المتبقي:",
  "Team access": "صلاحيات الفريق",
  "Invitations and join requests": "الدعوات وطلبات الانضمام",
  "Invite a member": "دعوة عضو",
  "Create invitation": "إنشاء دعوة",
  "Join link": "رابط الانضمام",
  "Valid for (days)": "صالحة لمدة (أيام)",
  "Email *": "البريد الإلكتروني *",
  "Role *": "الدور *",
  Invitations: "الدعوات",
  No: "لا",
  Pending: "قيد الانتظار",
  Accepted: "مقبولة",
  Expired: "منتهية",
  Revoked: "ملغاة",
  Declined: "مرفوضة",
  Dismissed: "مستبعدة",
  Decline: "رفض",
  "Client requests": "طلبات العملاء",
  "Turn into a task": "تحويل لمهمة",
  "What your clients ask for from their portal. Turn a request into a task, or decline it with a reason.": "اللي بيطلبو عملاؤك من البوابة. حوّلي الطلب لمهمة أو ارفضيه مع السبب.",
  "The AI reads the client's performance numbers and suggests what to do next.": "الذكاء الاصطناعي بيقرأ أرقام أداء العميل وبيقترح الخطوة الجاية.",
  "Publishing calendar": "تقويم النشر",
  "To publish today": "للنشر اليوم",
  "Nothing to publish today.": "ما في شي للنشر اليوم.",
  "All scheduled": "كل المجدول",
  Overdue: "متأخرة",
  "Publish now": "انشر الآن",
  "Approved posts are published to Instagram automatically at the scheduled time. You can also tap": "المنشورات المعتمدة بتنزل على إنستغرام تلقائياً بالوقت المجدول. وبتقدري كمان تضغطي",
  "on a post. Late items are highlighted.": "على منشور. المنشورات المتأخرة بتظهر مميّزة.",
  // AI policy
  "AI level": "مستوى الذكاء الاصطناعي",
  Assisted: "بمساعدة",
  Autonomous: "مستقل",
  Off: "متوقف",
  On: "مفعّل",
  "Company default": "افتراضي الشركة",
  "Company default: Assisted": "افتراضي الشركة: بمساعدة",
  "Decide how much the AI may do. Set one rule for the whole company, then change it for a single client if you need to.": "حدّدي كم بيقدر الذكاء الاصطناعي يعمل. حطي قاعدة وحدة للشركة كلها، وبعدين غيّريها لعميل معيّن إذا لزم.",
  "The AI works, and people approve every step.": "الذكاء الاصطناعي بيشتغل، والفريق بيوافق على كل خطوة.",
  "Use the company default": "استخدام افتراضي الشركة",
  "Used for every client that has no rule of its own.": "بيُستخدم لكل عميل ما إله قاعدة خاصة.",
  // activity log
  "Every change made by your team is saved here: who did it, what it was, and when. Only the owner can see this page.": "كل تغيير بيعملو فريقك بيتسجّل هون: مين عملو وشو كان ومتى. بس المالك بيشوف هالصفحة.",
  Action: "الإجراء",
  "Action (e.g. create)": "الإجراء (مثلاً create)",
  "Type (e.g. content)": "النوع (مثلاً content)",
  "Any result": "أي نتيجة",
  Clear: "مسح",
  Denied: "مرفوض",
  Everyone: "الجميع",
  From: "من",
  To: "إلى",
  of: "من",
  Page: "الصفحة",
  Person: "الشخص",
  Result: "النتيجة",
  Success: "نجاح",
  When: "متى",
  accept: "قبول",
  approve: "موافقة",
  confirm: "تأكيد",
  create: "إنشاء",
  delete: "حذف",
  generate: "توليد",
  revise: "تعديل",
  submit: "إرسال",
  summarize: "تلخيص",
  update: "تحديث",
  success: "نجاح",
  // contracts
  "All contracts": "كل العقود",
  Cancelled: "ملغاة",
  "Ending soon": "بتنتهي قريباً",
  'Every client\'s contracts in one place. A contract shows "Ending soon" when it ends or renews within 30 days.': 'عقود كل العملاء بمكان واحد. بيظهر العقد "بتنتهي قريباً" لما ينتهي أو يتجدد خلال 30 يوم.',
  "No contract is ending soon.": "ما في عقد بينتهي قريباً.",
  // AI performance
  "How well the AI agents work: how many jobs they did, how many failed, and how long they took.": "شو أداء وكلاء الذكاء الاصطناعي: كم مهمة عملوا، كم فشلت، وكم أخدت وقت.",
  "By agent": "حسب الوكيل",
  "By kind of work": "حسب نوع العمل",
  "Average time": "متوسط الوقت",
  "Average time per job:": "متوسط الوقت لكل مهمة:",
  "Avg time": "متوسط الوقت",
  "Client #": "رقم العميل",
  "Content agent": "وكيل المحتوى",
  "Analytics agent": "وكيل التحليلات",
  "Main agent": "الوكيل الرئيسي",
  "Fact check": "التحقق من الحقائق",
  "Fixed by fact check": "صُحّح بالتحقق من الحقائق",
  Revisions: "التعديلات",
  Insights: "الرؤى",
  Chat: "المحادثة",
  Jobs: "المهام",
  "Jobs per day": "المهام باليوم",
  "Last 30 days": "آخر 30 يوم",
  "Latest failures": "آخر الإخفاقات",
  "No message.": "ما في رسالة.",
  "OK or still running": "ناجحة أو لسا شغّالة",
  "Success rate": "نسبة النجاح",
  ok: "سليم",
  failed: "فشل",
  fixed: "تم الإصلاح",
  "fact check failed": "فشل التحقق من الحقائق",
  "fixed by fact check": "صُحّح بالتحقق من الحقائق",
  pending: "قيد الانتظار",
    // sidebar and team access (missing)
  "Join requests": "طلبات الانضمام",
  Requests: "الطلبات",
  Publishing: "النشر",
  "AI policy": "سياسة الذكاء الاصطناعي",
  "Activity log": "سجل النشاط",
  "AI performance": "أداء الذكاء الاصطناعي",
  Renewals: "التجديدات",
  "My account": "حسابي",
  MORE: "المزيد",
  "Toggle theme": "تبديل المظهر",
  "Change language": "تغيير اللغة",
  "Open the menu": "فتح القائمة",
  "Owner · Your agency": "المالك · وكالتك",
  "Add people to your team with a link. There is no email sending yet: copy the link and send it yourself (WhatsApp, email...).": "ضيفي أشخاص لفريقك عبر رابط. ما في إرسال إيميل لسا: انسخي الرابط وابعتيه بنفسك (واتساب، إيميل...).",
    // team
  "(you)": "(أنت)",
  "+ Add member": "+ إضافة عضو",
  "All roles": "كل الأدوار",
  "Any status": "أي حالة",
  "Client logins": "حسابات العملاء",
  "Client:": "العميل:",
  Employee: "موظف",
  Employees: "الموظفون",
  "Employees and the clients each one handles.": "الموظفون والعملاء اللي يتولى كل واحد منهم.",
  "Filter by role": "تصفية حسب الدور",
  Manager: "مدير",
  Owner: "المالك",
  "Manager · Your agency": "مدير · وكالتك",
  "Employee · Your agency": "موظف · وكالتك",
  "No clients assigned": "ما في عملاء معيّنين",
  "No employees yet. Add your team from the Team page.": "ما في موظفين لسا. ضيفي فريقك من صفحة الفريق.",
  "People from your clients who can sign in to review and approve content.": "أشخاص من عملائك بيقدروا يسجّلوا الدخول لمراجعة المحتوى والموافقة عليه.",
  "Search by name or email": "ابحث بالاسم أو البريد",
  "Search team": "بحث بالفريق",
  "Your team": "فريقك",
  // home
  "+ Add client": "+ إضافة عميل",
  "+ Add more": "+ إضافة المزيد",
  "+ New campaign": "+ حملة جديدة",
  "+ New task": "+ مهمة جديدة",
  "✦ Create with AI": "✦ إنشاء بالذكاء الاصطناعي",
  "Create with AI": "إنشاء بالذكاء الاصطناعي",
  "AI image": "صورة بالذكاء الاصطناعي",
  "AI video": "فيديو بالذكاء الاصطناعي",
  "AI · content": "ذكاء اصطناعي · محتوى",
  "Active clients": "العملاء النشطون",
  "Active clients without an employee": "عملاء نشطون بدون موظف",
  "Active employees": "الموظفون النشطون",
  "Assign →": "← تعيين",
  Churned: "منتهي",
  "Clients at risk": "عملاء معرّضون للخسارة",
  "Clients with low ratings or negative comments in the last 90 days.": "عملاء بتقييمات منخفضة أو تعليقات سلبية بآخر 90 يوم.",
  "Good morning": "صباح الخير",
  "Good afternoon": "مساء الخير",
  "Good evening": "مساء الخير",
  "Latest clients": "أحدث العملاء",
  "Loading…": "جاري التحميل…",
  "Manage team": "إدارة الفريق",
  "Needs attention": "بحاجة لاهتمام",
  "No employee yet": "ما في موظف لسا",
  "See all": "عرض الكل",
  "Search by name": "بحث بالاسم",
  "Search clients": "بحث عن عملاء",
  "These clients have nobody in charge yet:": "هدول العملاء لسا ما إلهم مسؤول:",
  "Your clients": "عملاؤك",
  active: "نشط",
  draft: "مسودة",
  published: "منشور",
  post: "منشور",
  reel: "ريل",
  instagram: "إنستغرام",
  Instagram: "إنستغرام",
  // content & media
  "All content": "كل المحتوى",
  "All files": "كل الملفات",
  "All platforms": "كل المنصات",
  "All posts": "كل المنشورات",
  "All types": "كل الأنواع",
  Audio: "صوت",
  Campaign: "الحملة",
  "No campaign": "بدون حملة",
  "Choose a client to see their files.": "اختاري عميل لعرض ملفاته.",
  "Choose a client to see their posts. Content goes to a manager first, then to the client.": "اختاري عميل لعرض منشوراته. المحتوى بيروح للمدير أول، وبعدين للعميل.",
  "Choose a client…": "اختاري عميل…",
  "Failed to publish": "فشل النشر",
  "Filter by client": "تصفية حسب العميل",
  "Filter by platform": "تصفية حسب المنصة",
  "Filter by type": "تصفية حسب النوع",
  Idea: "فكرة",
  Images: "صور",
  Videos: "فيديوهات",
  "Media library": "مكتبة الوسائط",
  "Needs your review": "بحاجة لمراجعتك",
  Posted: "تم النشر",
  "Remove from this content": "إزالة من هذا المحتوى",
  "Scheduled posts": "منشورات مجدولة",
  "To change it, write only what should be different. The AI already remembers this request.": "للتعديل اكتبي بس اللي لازم يتغيّر. الذكاء الاصطناعي بيتذكّر الطلب أصلاً.",
  Version: "النسخة",
  "What was asked": "الطلب الأصلي",
  "With the client": "عند العميل",
  // tasks & campaigns
  "All priorities": "كل الأولويات",
  "Filter by priority": "تصفية حسب الأولوية",
  Due: "الاستحقاق",
  High: "عالية",
  Medium: "متوسطة",
  Low: "منخفضة",
  Urgent: "عاجلة",
  high: "عالية",
  medium: "متوسطة",
  low: "منخفضة",
  urgent: "عاجلة",
  New: "جديدة",
  "Waiting for approval": "بانتظار الموافقة",
  "Waiting for info": "بانتظار معلومات",
  Spent: "المصروف",
    Arabic: "العربية",
  "Choose a client first": "اختاري عميل أول",
  Image: "صورة",
    // login
  "Secure agent access": "دخول آمن للوكلاء",
  "Welcome back.": "أهلاً بعودتك.",
  "Welcome to AdMind Set your Email&Password to Continue.": "أهلاً بك في AdMind. أدخلي بريدك وكلمة المرور للمتابعة.",
  "Continue with Google": "المتابعة باستخدام Google",
  "or use email": "أو استخدمي البريد",
  "Work email": "بريد العمل",
  "Enter your password": "أدخلي كلمة المرور",
  "Remember me": "تذكّرني",
  "Forgot password?": "نسيتِ كلمة المرور؟",
  "Enter workspace": "دخول مساحة العمل",
  "Signing in…": "جاري تسجيل الدخول…",
  "New to AdMind?": "جديدة على AdMind؟",
  "Create an account": "إنشاء حساب",
  "Live orchestration": "تنسيق مباشر",
  "Multi-agent intelligence system": "نظام ذكاء متعدد الوكلاء",
  "Toggle color theme": "تبديل المظهر",
  "Show password": "إظهار كلمة المرور",
  "Hide password": "إخفاء كلمة المرور",
    // client portal
  Theme: "المظهر",
  "Your content": "محتواك",
  "Your agency sends you posts and reels here. Approve them, or tell them what to change.": "وكالتك بتبعتلك المنشورات والريلز هون. وافق عليها أو قلّهم شو لازم يتغيّر.",
  "Waiting for you": "بانتظارك",
  "Review →": "← مراجعة",
  "You approved": "وافقت",
  "You asked for changes": "طلبت تعديلات",
  "Your agency has not shared a report yet.": "وكالتك ما شاركت تقرير لسا.",
  "My requests": "طلباتي",
  Feedback: "رأيك",
  "My brand": "علامتي",
  "New request": "طلب جديد",
  "Send request": "إرسال الطلب",
  "Subject *": "الموضوع *",
  Details: "التفاصيل",
  Priority: "الأولوية",
  Complaint: "شكوى",
  Report: "تقرير",
  Other: "أخرى",
  Sent: "تم الإرسال",
  "How are we doing?": "كيف أداؤنا؟",
  "Tell your agency what you think. It helps them serve you better.": "قول لوكالتك رأيك. بيساعدهم يخدموك أحسن.",
  "Choose stars or write a comment.": "اختار نجوم أو اكتب تعليق.",
  Rating: "التقييم",
  "About (optional)": "عن شو (اختياري)",
  Anything: "أي شي",
  Communication: "التواصل",
  Results: "النتائج",
  Timing: "التوقيت",
  "The content": "المحتوى",
  "Your comment": "تعليقك",
  "1 out of 5": "1 من 5",
  "2 out of 5": "2 من 5",
  "3 out of 5": "3 من 5",
  "4 out of 5": "4 من 5",
  "5 out of 5": "5 من 5",
  "This is how your agency writes for you. Keep it up to date and your posts will sound like you.": "هيك وكالتك بتكتب لأجلك. خليها محدّثة وبتطلع منشوراتك بصوتك.",
  "Tone *": "نبرة الكتابة *",
  "Target audience *": "الجمهور المستهدف *",
  "Content style": "أسلوب المحتوى",
  Guidelines: "الإرشادات",
  Platforms: "المنصات",
  "Words to never use": "كلمات ممنوعة",
    // calendar
  Calendar: "التقويم",
  Today: "اليوم",
  Sun: "الأحد", Mon: "الاثنين", Tue: "الثلاثاء", Wed: "الأربعاء", Thu: "الخميس", Fri: "الجمعة", Sat: "السبت",
  "Posts and tasks with a due date. Red = late.": "منشورات ومهام إلها تاريخ استحقاق. الأحمر = متأخرة.",
  // new task form
  "New task": "مهمة جديدة",
  "Title *": "العنوان *",
  Description: "الوصف",
  "No client": "بدون عميل",
  "Assign to": "تعيين إلى",
  "Nobody yet": "ما حدا لسا",
  "AI ·": "ذكاء اصطناعي ·",
  "If you leave it empty, a date is suggested by the priority.": "إذا تركتيه فاضي، بيُقترح تاريخ حسب الأولوية.",
  // client page
  "← All clients": "كل العملاء →",
  Contact: "التواصل",
  "Agreed services": "الخدمات المتفق عليها",
  "Responsible employee": "الموظف المسؤول",
  "Brand profile": "ملف العلامة",
  Documents: "المستندات",
  "Social accounts": "حسابات التواصل الاجتماعي",
  History: "السجل",
  Satisfaction: "الرضا",
  Contracts: "العقود",
  "Client brief": "موجز العميل",
  "Fill it from a brief": "عبّيه من موجز",
  "Suggest fields": "اقتراح الحقول",
  "Forbidden words": "كلمات ممنوعة",
  "Paste an email or notes from the client. The AI suggests the fields below. Nothing is saved until you press Save.": "الصقي إيميل أو ملاحظات من العميل. الذكاء الاصطناعي بيقترح الحقول تحت. ما بينحفظ شي لحد ما تضغطي حفظ.",
  "Paste the client's brief here (at least 10 characters)": "الصقي موجز العميل هون (10 أحرف على الأقل)",
};

type Ctx = { lang: Lang; setLang: (l: Lang) => void; t: (s: string) => string; dir: "ltr" | "rtl" };
const I18nContext = createContext<Ctx>({ lang: "en", setLang: () => {}, t: (s) => s, dir: "ltr" });

function initial(): Lang {
  try { return localStorage.getItem(KEY) === "ar" ? "ar" : "en"; } catch { return "en"; }
}

/* ---------- text translator: swaps visible text, remembers the English original ---------- */
const SKIP = new Set(["SCRIPT", "STYLE", "TEXTAREA", "CODE", "PRE"]);
const ATTRS = ["placeholder", "aria-label", "title"] as const;
const textState = new WeakMap<Text, { orig: string; shown: string }>();
const missing = new Set<string>();

function target(orig: string, lang: Lang): string {
  const key = orig.trim();
  if (lang === "en" || !key) return orig;
  const tr = ar[key];
  if (tr === undefined) { if (/[A-Za-z]{2}/.test(key) && key.length < 120) missing.add(key); return orig; }
  return orig.replace(key, tr);
}

function doText(node: Text, lang: Lang) {
  if (node.parentElement && (SKIP.has(node.parentElement.tagName) || node.parentElement.closest("[data-no-i18n]"))) return;
  const now = node.nodeValue ?? "";
  const st = textState.get(node);
  const orig = st && now === st.shown ? st.orig : now; // changed by React → new original
  const shown = target(orig, lang);
  textState.set(node, { orig, shown });
  if (shown !== now) node.nodeValue = shown;
}

function doElement(el: Element, lang: Lang) {
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (v === null) continue;
    const store = `data-i18n-${a}`;
    const saved = el.getAttribute(store);
    const orig = saved !== null && v === el.getAttribute(`${store}-shown`) ? saved : v;
    const shown = target(orig, lang);
    el.setAttribute(store, orig);
    el.setAttribute(`${store}-shown`, shown);
    if (shown !== v) el.setAttribute(a, shown);
  }
}

function walk(root: Node, lang: Lang) {
  if (root.nodeType === Node.TEXT_NODE) return doText(root as Text, lang);
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  if (root instanceof Element) doElement(root, lang);
  let n: Node | null = w.nextNode();
  while (n) {
    if (n.nodeType === Node.TEXT_NODE) doText(n as Text, lang);
    else doElement(n as Element, lang);
    n = w.nextNode();
  }
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initial);
  const dir = lang === "ar" ? "rtl" : "ltr";

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = dir;
    (window as unknown as Record<string, unknown>).__missingTexts = () => Array.from(missing).sort();

    walk(document.body, lang);
    const obs = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === "characterData") walk(r.target, lang);
        else if (r.type === "attributes") walk(r.target, lang);
        else r.addedNodes.forEach((n) => walk(n, lang));
      }
    });
    obs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATTRS] });
    return () => obs.disconnect();
  }, [lang, dir]);

  const setLang = (l: Lang) => {
    setLangState(l);
    try { localStorage.setItem(KEY, l); } catch { /* ignore */ }
  };
  const t = (s: string) => (lang === "ar" ? ar[s.trim()] ?? s : s);

    const copyMissing = async () => {
    const list = Array.from(missing).sort().join("\n");
    try { await navigator.clipboard.writeText(list); alert(`Copied ${missing.size} texts`); }
    catch { window.prompt("Copy this:", list); }
  };

  return (
    <I18nContext.Provider value={{ lang, setLang, t, dir }}>
      {children}
      {lang === "ar" && (
        <button type="button" data-no-i18n onClick={copyMissing}
          style={{ position: "fixed", bottom: 14, insetInlineEnd: 14, zIndex: 9999, padding: "8px 12px", borderRadius: 8, border: "1px solid #999", background: "#fff", color: "#000", fontSize: 12, cursor: "pointer" }}>
          Copy missing texts
        </button>
      )}
    </I18nContext.Provider>
  );
}

export const useI18n = () => useContext(I18nContext);