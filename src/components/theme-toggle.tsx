"use client";

import { useEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import type { Settings } from "@/lib/db/schema";

export type ThemeMode = Settings["defaultTheme"];

const cycle: Record<ThemeMode, ThemeMode> = {
  system: "light",
  light: "dark",
  dark: "system",
};

const labels: Record<ThemeMode, string> = {
  system: "主题：跟随系统（点击切换浅色）",
  light: "主题：浅色（点击切换深色）",
  dark: "主题：深色（点击跟随系统）",
};

function parseTheme(value: string | undefined): ThemeMode | null {
  return value === "light" || value === "dark" || value === "system" ? value : null;
}

function readThemeCookie(): ThemeMode | null {
  if (typeof document === "undefined") return null;
  const match = /(?:^|;\s*)ypage-theme=(light|dark|system)(?:;|$)/.exec(document.cookie);
  return parseTheme(match?.[1]);
}

function applyThemeClass(mode: ThemeMode): void {
  const root = document.documentElement;
  root.classList.remove("light", "dark");
  if (mode === "light" || mode === "dark") root.classList.add(mode);
}

export function ThemeToggle({
  initialTheme,
  defaultTheme = "system",
}: {
  initialTheme?: ThemeMode | null;
  defaultTheme?: ThemeMode;
}) {
  const [mode, setMode] = useState<ThemeMode>(() => initialTheme ?? defaultTheme);

  useEffect(() => {
    const stored = readThemeCookie();
    const resolved = stored ?? defaultTheme;
    setMode(resolved);
    applyThemeClass(resolved);
  }, [defaultTheme]);

  function toggle() {
    setMode((current) => {
      const next = cycle[current];
      const secure = window.location.protocol === "https:" ? "; Secure" : "";
      document.cookie = `ypage-theme=${next}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
      applyThemeClass(next);
      return next;
    });
  }

  const label = labels[mode];

  return (
    <button
      type="button"
      className="nav-link icon-only"
      onClick={toggle}
      aria-label={label}
      title={label}
    >
      {mode === "light" ? (
        <Sun size={15} strokeWidth={1.8} aria-hidden="true" />
      ) : mode === "dark" ? (
        <Moon size={15} strokeWidth={1.8} aria-hidden="true" />
      ) : (
        <Monitor size={15} strokeWidth={1.8} aria-hidden="true" />
      )}
    </button>
  );
}
