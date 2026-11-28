"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { apiSend } from "@/lib/client/api";
import type { PortalData, Probe, StatusPayload, StatusPhase } from "@/lib/portal-types";
import { searchApps, stepIndex, type SearchHit } from "@/lib/search";
import { displayName } from "@/lib/view";
import { AppIcon } from "@/components/app-icon";
import { Modal } from "@/components/modal";
import { ThemeToggle } from "@/components/theme-toggle";

type PortalContextValue = {
  data: PortalData;
  refresh: () => Promise<void>;
  statuses: Map<string, Probe>;
  statusPhase: StatusPhase;
  refreshStatus: (force?: boolean) => Promise<void>;
  notify: (message: string) => void;
  openSearch: () => void;
};

const PortalContext = createContext<PortalContextValue | null>(null);

export function usePortal(): PortalContextValue {
  const value = useContext(PortalContext);
  if (!value) throw new Error("Portal context is missing");
  return value;
}

const nav = [
  { href: "/", label: "目录" },
  { href: "/admin", label: "管理" },
  { href: "/oidc", label: "OIDC" },
];

function isActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

export function openTarget(url: string, openInNewTab: boolean): void {
  if (openInNewTab) window.open(url, "_blank", "noopener,noreferrer");
  else window.location.assign(url);
}

export function Shell({ initial, children }: { initial: PortalData; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [data, setData] = useState(initial);
  const [statuses, setStatuses] = useState<Map<string, Probe>>(() => new Map());
  const [statusPhase, setStatusPhase] = useState<StatusPhase>(initial.settings.showHealthStatus ? "loading" : "off");
  const [toasts, setToasts] = useState<{ id: number; message: string }[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [shortcut, setShortcut] = useState("Ctrl K");
  const toastId = useRef(0);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setData(initial);
  }, [initial]);

  useEffect(() => {
    const apple = /\b(Mac|iPhone|iPad|iPod)\b/i.test(navigator.platform) || /\bMac OS X\b/.test(navigator.userAgent);
    if (apple) setShortcut("⌘K");
  }, []);

  const notify = useCallback((message: string) => {
    const id = toastId.current + 1;
    toastId.current = id;
    setToasts((items) => [...items.slice(-2), { id, message }]);
    window.setTimeout(() => {
      setToasts((items) => items.filter((item) => item.id !== id));
    }, 2600);
  }, []);

  const refresh = useCallback(async () => {
    const next = await apiSend<PortalData>("/api/dashboard", "GET");
    setData(next);
    router.refresh();
  }, [router]);

  const refreshStatus = useCallback(async (force = false) => {
    try {
      const payload = await apiSend<StatusPayload>(`/api/status${force ? "?force=true" : ""}`, "GET");
      if (!payload.enabled) {
        setStatuses(new Map());
        setStatusPhase("off");
        return;
      }
      setStatuses(new Map(payload.statuses.map((item) => [item.appId, item])));
      setStatusPhase("ready");
    } catch (error) {
      setStatusPhase("error");
      if (force) notify(error instanceof Error ? error.message : "状态刷新失败");
    }
  }, [notify]);

  const probedSignature = useMemo(
    () =>
      data.groups
        .flatMap((group) => group.apps)
        .filter((app) => app.healthCheckEnabled)
        .map((app) => `${app.id}:${app.healthCheckUrl ?? app.url}`)
        .join("|"),
    [data.groups],
  );

  useEffect(() => {
    if (!data.settings.showHealthStatus) {
      setStatuses(new Map());
      setStatusPhase("off");
      return;
    }
    let stopped = false;
    const tick = () => {
      if (!stopped && !document.hidden) void refreshStatus(false);
    };
    void refreshStatus(false);
    const timer = window.setInterval(tick, Math.max(5, data.settings.healthCheckIntervalSec) * 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [data.settings.showHealthStatus, data.settings.healthCheckIntervalSec, probedSignature, refreshStatus]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen((open) => !open);
        return;
      }
      if (
        event.key === "/" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !document.querySelector("dialog[open]")
      ) {
        const target = event.target as HTMLElement | null;
        const tag = target?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) return;
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    setSearchOpen(false);
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointer = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  async function logout() {
    setMenuOpen(false);
    try {
      const result = await apiSend<{ logoutUrl: string | null }>("/api/auth/logout", "POST");
      if (result.logoutUrl) window.location.assign(result.logoutUrl);
      else notify("本地开发模式会保持登录");
    } catch (error) {
      notify(error instanceof Error ? error.message : "退出失败");
    }
  }

  const value = useMemo(
    () => ({ data, refresh, statuses, statusPhase, refreshStatus, notify, openSearch: () => setSearchOpen(true) }),
    [data, refresh, statuses, statusPhase, refreshStatus, notify],
  );

  const mark = (data.settings.siteTitle.trim()[0] || "Y").toUpperCase();

  return (
    <PortalContext.Provider value={value}>
      <div className="shell">
        <header className="nav">
          <Link href="/" className="brand">
            <span className="logo-sq" aria-hidden="true">{mark}</span>
            <span className="brand-name">{data.settings.siteTitle}</span>
          </Link>
          <button type="button" className="search-pill" aria-keyshortcuts="Control+K Meta+K /" onClick={() => setSearchOpen(true)}>
            <span>搜索应用、服务…</span>
            <kbd>{shortcut}</kbd>
          </button>
          <div className="nav-right">
            {nav.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={isActive(pathname, item.href) ? "nav-link active" : "nav-link"}
                aria-current={isActive(pathname, item.href) ? "page" : undefined}
              >
                {item.label}
              </Link>
            ))}
            <ThemeToggle defaultTheme={data.settings.defaultTheme} />
            <div className="user-menu" ref={menuRef}>
              <button
                type="button"
                className={menuOpen ? "nav-link active" : "nav-link"}
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                onClick={() => setMenuOpen((open) => !open)}
              >
                {displayName(data.user)}
              </button>
              {menuOpen ? (
                <div className="user-pop" role="menu">
                  <div className="user-pop-meta">
                    <p className="user-pop-name">{data.user.name}</p>
                    {data.user.email ? <p className="user-pop-sub">{data.user.email}</p> : null}
                  </div>
                  <button type="button" className="text-btn" role="menuitem" onClick={() => void logout()}>
                    退出登录
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </header>
        {children}
      </div>
      {searchOpen ? <CommandPalette groups={data.groups} onClose={() => setSearchOpen(false)} /> : null}
      <div className="toasts" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className="toast" role="status">{toast.message}</div>
        ))}
      </div>
    </PortalContext.Provider>
  );
}

function CommandPalette({ groups, onClose }: { groups: PortalData["groups"]; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const totalApps = useMemo(() => groups.reduce((sum, group) => sum + group.apps.length, 0), [groups]);
  const hits = useMemo(() => searchApps(groups, query), [groups, query]);
  const index = hits.length === 0 ? 0 : Math.min(selected, hits.length - 1);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    document.getElementById(`hit-${hits[index]?.appId}`)?.scrollIntoView({ block: "nearest" });
  }, [hits, index]);

  function choose(hit: SearchHit) {
    openTarget(hit.url, hit.openInNewTab);
    onClose();
  }

  return (
    <Modal onClose={onClose} className="command" labelledBy="command-title">
      <h2 id="command-title" className="sr-only">搜索项目</h2>
      <input
        ref={inputRef}
        role="combobox"
        aria-expanded="true"
        aria-controls="search-list"
        aria-autocomplete="list"
        aria-activedescendant={hits[index] ? `hit-${hits[index].appId}` : undefined}
        placeholder="搜索项目、描述或域名…"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setSelected(0);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setSelected(stepIndex(index, 1, hits.length));
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setSelected(stepIndex(index, -1, hits.length));
          } else if (event.key === "Enter" && hits[index]) {
            event.preventDefault();
            choose(hits[index]);
          }
        }}
      />
      <div className="command-list" id="search-list" role="listbox">
        {hits.length === 0 ? (
          <div className="command-empty">{totalApps === 0 ? "还没有项目" : "没有匹配"}</div>
        ) : null}
        {hits.map((hit, hitIndex) => (
          <button
            key={hit.appId}
            id={`hit-${hit.appId}`}
            type="button"
            role="option"
            aria-selected={hitIndex === index}
            className="command-row"
            onMouseEnter={() => setSelected(hitIndex)}
            onClick={() => choose(hit)}
          >
            <span className="command-primary">
              <AppIcon app={hit} size={15} />
              <span className="command-name">{hit.name}</span>
              <span className="command-group">{hit.groupName}</span>
            </span>
            <span className="command-meta">
              {hit.ssoEnabled ? <span className="badge-pass">SSO</span> : null}
              <span className="command-host">{hit.host}</span>
            </span>
          </button>
        ))}
      </div>
      <div className="command-foot">
        <span>↑↓ 选择 · 回车打开 · Esc 关闭</span>
        <span>{hits.length}/{totalApps}</span>
      </div>
    </Modal>
  );
}
