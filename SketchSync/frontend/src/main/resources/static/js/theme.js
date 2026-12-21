/**
 * theme.js — Light / dark theme persistence and toggle wiring.
 *
 * Reads the saved preference from localStorage ("wb-theme"). When unset,
 * falls back to the OS prefers-color-scheme media query.
 * Applied via data-theme="light" | "dark" on <html>.
 */

const STORAGE_KEY = "wb-theme";
const root = document.documentElement;

/** Returns "dark" or "light" based on saved choice or system preference. */
export function resolveTheme() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    // Ignore storage errors (e.g. private browsing restrictions).
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

/** Applies the given theme and updates every toggle button's ARIA label. */
export function applyTheme(theme) {
  const next = theme === "dark" ? "dark" : "light";
  root.setAttribute("data-theme", next);
  root.setAttribute("data-bs-theme", next);

  const label = next === "dark" ? "Switch to light mode" : "Switch to dark mode";
  for (const btn of document.querySelectorAll("[data-theme-toggle]")) {
    btn.setAttribute("aria-label", label);
    btn.setAttribute("title", label);
    btn.setAttribute("aria-pressed", String(next === "dark"));
  }
}

/** Persists and applies the opposite of the current theme. */
export function toggleTheme() {
  const current = root.getAttribute("data-theme") === "dark" ? "dark" : "light";
  const next = current === "dark" ? "light" : "dark";
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Ignore storage errors.
  }
  applyTheme(next);
}

/** Initializes theme toggle buttons and listens for system preference changes. */
export function initTheme() {
  applyTheme(resolveTheme());

  document.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-theme-toggle]");
    if (!btn) return;
    toggleTheme();
  });

  // Follow OS changes only when the user has not chosen a theme explicitly.
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", (event) => {
    try {
      if (localStorage.getItem(STORAGE_KEY)) return;
    } catch {
      return;
    }
    applyTheme(event.matches ? "dark" : "light");
  });
}

initTheme();
