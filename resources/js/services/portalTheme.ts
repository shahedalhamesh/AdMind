import { useEffect, useState } from "react";

export const LIGHT = {
  bg: "#C9D3E6", side: "#B2C0DA", hdr: "rgba(214,222,238,0.9)",
  card: "#F3F6FB", field: "#E1E8F4", border: "#98A9C9", text: "#0F1824", muted: "#34405A",
  pri: "#0F1824", priB: "#22364F", priSh: "rgba(15,24,36,0.22)", eyeb: "#1E3050", link: "#1F4E8C",
  track: "#98A9C9", iconBg: "#D6DEEE", iconFg: "#2A4B8D", accf: "#3A5BA0", good: "#0F6B49",
  chipBg: "rgba(184,147,90,0.32)", chipFg: "#4F3812", glow: "rgba(15,24,36,0.08)",
  logoBg: "#0F1824", logoIc: "#FFFFFF",
  // AI = deep blue
  ai: "#2A4B8D", ai2: "#1F3A70", aiBg: "rgba(42,75,141,0.10)", aiBorder: "rgba(42,75,141,0.5)",
  aiGlow: "rgba(42,75,141,0.22)", aiText: "#1F3A70", aiOn: "#FFFFFF",
};
export const DARK = {
  bg: "#0A121C", side: "#08101A", hdr: "rgba(10,18,28,0.7)",
  card: "#0F1A27", field: "#132133", border: "#1B2A3B", text: "#E8EEF6", muted: "#8FA2B6",
  pri: "#D9563A", priB: "#FF7A59", priSh: "rgba(255,122,89,0.35)", eyeb: "#FF8F72", link: "#FF8F72",
  track: "#132133", iconBg: "#132133", iconFg: "#4FB3D9", accf: "#2B93BC", good: "#3FCB8E",
  chipBg: "rgba(255,122,89,0.14)", chipFg: "#FF9A80", glow: "rgba(255,122,89,0.18)",
  logoBg: "#E8EEF6", logoIc: "#0A121C",
  // AI = light neon blue
  ai: "#4DD8FF", ai2: "#7AE6FF", aiBg: "rgba(77,216,255,0.08)", aiBorder: "rgba(77,216,255,0.55)",
  aiGlow: "rgba(77,216,255,0.35)", aiText: "#7AE6FF", aiOn: "#031722",
};
export type Pal = typeof LIGHT;

const readDark = () =>
  document.documentElement.classList.contains("dark") ||
  document.documentElement.getAttribute("data-theme") === "dark" ||
  localStorage.getItem("theme") === "dark";

export function usePortalTheme() {
  const [dark, setDark] = useState(readDark);
  useEffect(() => {
    const obs = new MutationObserver(() => setDark(readDark()));
    obs.observe(document.documentElement, { attributes: true });
    return () => obs.disconnect();
  }, []);
  const toggle = () => {
    const next = !dark;
    document.documentElement.classList.toggle("dark", next);
    document.documentElement.setAttribute("data-theme", next ? "dark" : "light");
    try { localStorage.setItem("theme", next ? "dark" : "light"); } catch { /* ignore */ }
    setDark(next);
  };
  return { dark, toggle, p: dark ? DARK : LIGHT };
}