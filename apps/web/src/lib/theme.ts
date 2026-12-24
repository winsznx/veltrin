import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark";
const KEY = "veltrin.theme";

function current(): Theme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  const system = matchMedia("(prefers-color-scheme: dark)");
  const follow = (event: MediaQueryListEvent) => {
    if (localStorage.getItem(KEY) === null) document.documentElement.dataset.theme = event.matches ? "dark" : "light";
  };
  system.addEventListener("change", follow);
  return () => {
    observer.disconnect();
    system.removeEventListener("change", follow);
  };
}

export function setTheme(theme: Theme | "system"): void {
  if (theme === "system") {
    localStorage.removeItem(KEY);
    document.documentElement.dataset.theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    return;
  }
  localStorage.setItem(KEY, theme);
  document.documentElement.dataset.theme = theme;
}

export function themePreference(): Theme | "system" {
  const saved = localStorage.getItem(KEY);
  return saved === "light" || saved === "dark" ? saved : "system";
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, current, () => "light");
}
