"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import {
  AlertCircle,
  Cable,
  CheckCircle2,
  ChevronDown,
  Info,
  LayoutGrid,
  LogOut,
  Menu,
  Search,
  Settings2,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { apiSend } from "@/lib/client/api";
import type { PortalData, PortalPreferences, Probe, StatusPayload, StatusPhase } from "@/lib/portal-types";
import type { PreferenceInput } from "@/lib/preferences";
import dynamic from "next/dynamic";
import { clearUsageHistory, recordUsage, readUsageMap, type UsageMap } from "@/lib/client/usage";
import { displayName } from "@/lib/view";
import { CatalogEditorProvider, type CatalogRemoval } from "@/components/catalog-editors";
import { PortalContext, usePortal, type NotifyOptions } from "@/components/portal-context";
import { PreferencesDialog } from "@/components/preferences-dialog";
import { ThemeToggle, type ThemeMode } from "@/components/theme-toggle";

const CommandPalette = dynamic(() => import("./command-palette"), { ssr: false });

export type { NotifyOptions };
export { usePortal };

type ToastItem = {
  id: number;
  message: string;
  action?: { label: string; onClick: () => void };
  tone: "default" | "success" | "error";
};

const nav = [
  { href: "/", label: "目录", icon: LayoutGrid },
  { href: "/admin", label: "管理", icon: Settings2 },
  { href: "/oidc", label: "接入", icon: Cable },
];

const routeTitles: Record<string, string> = {
  "/admin": "管理",
  "/oidc": "接入",
};

function isActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

export function openTarget(url: string, openInNewTab: boolean): void {
  if (openInNewTab) window.open(url, "_blank", "noopener,noreferrer");
  else window.location.assign(url);
}

export function Shell({
  initial,
  initialTheme,
  children,
}: {
  initial: PortalData;
  initialTheme?: ThemeMode | null;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [catalog, setData] = useState(initial);
  const [pendingRemovals, setPendingRemovals] = useState<CatalogRemoval[]>([]);
  const data = useMemo(() => {
    if (!pendingRemovals.length) return catalog;
    const groups = pendingRemovals.reduce((visible, remove) => remove(visible), catalog.groups);
    return { ...catalog, groups };
  }, [catalog, pendingRemovals]);
  const subject = data.user.sub;
  const [usage, setUsage] = useState<UsageMap>({});
  const visits = useRef<UsageMap>({});
  useEffect(() => {
    visits.current = readUsageMap(subject);
    setUsage(visits.current);
  }, [subject]);
  const trackVisit = useCallback((appId: string) => {
    visits.current = recordUsage(subject, visits.current, appId);
    setUsage(visits.current);
  }, [subject]);
  const clearVisits = useCallback(() => {
    clearUsageHistory(subject);
    visits.current = {};
    setUsage(visits.current);
  }, [subject]);
  const catalogRevision = useRef(0);
  const preferenceSaves = useRef<Promise<void>>(Promise.resolve());
  const [statuses, setStatuses] = useState<Map<string, Probe>>(() => new Map());
  const [statusPhase, setStatusPhase] = useState<StatusPhase>(initial.settings.showHealthStatus ? "loading" : "off");
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [shortcut, setShortcut] = useState("Ctrl K");
  const toastId = useRef(0);
  const toastTimers = useRef<Map<number, number>>(new Map());
  const menuRef = useRef<HTMLDivElement>(null);
  const menuPopRef = useRef<HTMLDivElement>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const mobileMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (/Mac|iPhone|iPad|iPod/i.test(navigator.platform) || /Mac OS X/.test(navigator.userAgent)) setShortcut("⌘ K");
  }, []);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const prefix = routeTitles[pathname];
    document.title = prefix ? `${prefix} · ${data.settings.siteTitle}` : data.settings.siteTitle;
  }, [pathname, data.settings.siteTitle]);

  useEffect(() => {
    const timers = toastTimers.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const dismissToast = useCallback((id: number) => {
    const timer = toastTimers.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimers.current.delete(id);
    }
    setToasts((items) => items.filter((item) => item.id !== id));
  }, []);

  const notify = useCallback((message: string, options?: NotifyOptions) => {
    const id = toastId.current + 1;
    toastId.current = id;
    const duration = options?.duration ?? (options?.action ? 5000 : 2800);
    const tone = options?.tone ?? "default";
    setToasts((items) => [...items.slice(-2), { id, message, action: options?.action, tone }]);
    const timer = window.setTimeout(() => {
      toastTimers.current.delete(id);
      setToasts((items) => items.filter((item) => item.id !== id));
    }, duration);
    toastTimers.current.set(id, timer);
  }, []);

  const commitRemoval = useCallback((remove: CatalogRemoval) => {
    catalogRevision.current += 1;
    setData((current) => ({ ...current, groups: remove(current.groups) }));
  }, []);

  const refresh = useCallback(async () => {
    // A delete may have committed after the server read the dashboard.
    let revision: number;
    let next: PortalData;
    do {
      revision = catalogRevision.current;
      next = await apiSend<PortalData>("/api/dashboard", "GET");
    } while (revision !== catalogRevision.current);
    setData(next);
    return next;
  }, []);

  const refreshAfterWrite = useCallback(function retry() {
    catalogRevision.current += 1;
    void refresh().catch(() => notify("已保存，刷新失败", {
      tone: "error", duration: 10000, action: { label: "重试刷新", onClick: retry },
    }));
  }, [notify, refresh]);

  const savePreferences = useCallback((input: PreferenceInput) => {
    const save = preferenceSaves.current.then(async () => {
      const preferences = await apiSend<PortalPreferences>("/api/preferences", "PATCH", input);
      catalogRevision.current += 1;
      setData((current) => ({ ...current, preferences }));
    });
    preferenceSaves.current = save.catch(() => undefined);
    return save;
  }, []);

  const probeRequest = useRef<AbortController | null>(null);
  const refreshStatus = useCallback(async (force = false) => {
    if (probeRequest.current) return;
    const request = new AbortController();
    probeRequest.current = request;
    const timeout = window.setTimeout(() => request.abort(), 30000);
    try {
      const payload = await apiSend<StatusPayload>(`/api/status${force ? "?force=true" : ""}`, "GET", undefined, undefined, request.signal);
      if (probeRequest.current !== request) return;
      if (!payload.enabled) {
        setStatuses(new Map());
        setStatusPhase("off");
        return;
      }
      setStatuses(new Map(payload.statuses.map((item) => [item.appId, item])));
      setStatusPhase("ready");
    } catch (error) {
      if (probeRequest.current !== request) return;
      setStatuses((previous) => new Map([...previous].map(([id, probe]) => [id, { ...probe, stale: true }])));
      setStatusPhase("error");
      if (force) notify(error instanceof Error ? error.message : "状态刷新失败", { tone: "error" });
    } finally {
      window.clearTimeout(timeout);
      if (probeRequest.current === request) probeRequest.current = null;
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
    setStatuses(new Map());
    setStatusPhase("loading");
    let stopped = false;
    const tick = () => {
      if (!stopped && !document.hidden) void refreshStatus(false);
    };
    void refreshStatus(false);
    const timer = window.setInterval(tick, Math.max(5, data.settings.healthCheckIntervalSec) * 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      stopped = true;
      probeRequest.current?.abort();
      probeRequest.current = null;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [data.settings.showHealthStatus, data.settings.healthCheckIntervalSec, probedSignature, refreshStatus]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (!document.querySelector("dialog[open]:not(.command)")) setSearchOpen((open) => !open);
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
    setMobileMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointer = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
        menuTriggerRef.current?.focus();
      }
    };
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onPointer = (event: MouseEvent) => {
      if (!mobileMenuRef.current?.contains(event.target as Node)) setMobileMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileMenuOpen(false);
    };
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [mobileMenuOpen]);

  function handleUserMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const items = Array.from(menuPopRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    if (!items.length) return;
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      items[(current + 1) % items.length]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      items[(current - 1 + items.length) % items.length]?.focus();
    }
  }

  async function logout() {
    setMenuOpen(false);
    setMobileMenuOpen(false);
    try {
      const result = await apiSend<{ logoutUrl: string | null }>("/api/auth/logout", "POST");
      if (result.logoutUrl) window.location.assign(result.logoutUrl);
      else notify("本地开发模式会保持登录");
    } catch (error) {
      notify(error instanceof Error ? error.message : "退出失败", { tone: "error" });
    }
  }

  const value = useMemo(
    () => ({ data, usage, trackVisit, clearVisits, setData, refresh, refreshAfterWrite, hasPendingRemovals: pendingRemovals.length > 0, savePreferences, statuses, statusPhase, refreshStatus, notify, openSearch: () => setSearchOpen(true) }),
    [data, usage, trackVisit, clearVisits, refresh, refreshAfterWrite, pendingRemovals, savePreferences, statuses, statusPhase, refreshStatus, notify],
  );

  const navItems = nav.filter((item) => item.href !== "/admin" || data.access.canEditCatalog);
  function openPreferences() {
    setMenuOpen(false);
    setMobileMenuOpen(false);
    setPreferencesOpen(true);
  }

  const name = displayName(data.user);
  const roleLabel = data.access.isOwner
    ? "管理员"
    : data.access.canManageSite
      ? "站点管理"
      : data.access.canEditCatalog
        ? "编辑者"
        : "只读";

  return (
    <PortalContext.Provider value={value}>
      <CatalogEditorProvider setPendingRemovals={setPendingRemovals} commitRemoval={commitRemoval}>
      <div className={pathname === "/" ? "shell home-shell" : "shell"}>
        <header className={scrolled ? "nav scrolled" : "nav"} ref={mobileMenuRef}>
          <Link href="/" className="brand">
            <span className="brand-mark" aria-hidden="true" />
            <span className="brand-name">{data.settings.siteTitle}</span>
          </Link>
          <div className="nav-right">
            <nav className="nav-links" aria-label="主导航">
              {navItems.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className={isActive(pathname, item.href) ? "nav-link active" : "nav-link"}
                  aria-current={isActive(pathname, item.href) ? "page" : undefined}
                >
                  <item.icon size={16} strokeWidth={1.8} aria-hidden="true" />
                  {item.label}
                </Link>
              ))}
            </nav>
            <button
              type="button"
              className="nav-link nav-search"
              aria-label="搜索应用"
              aria-keyshortcuts="Control+K Meta+K /"
              onClick={() => setSearchOpen(true)}
            >
              <Search size={16} strokeWidth={1.85} aria-hidden="true" />
              <span className="nav-search-label" aria-hidden="true">搜索…</span>
              <kbd className="nav-search-kbd" aria-hidden="true">{shortcut}</kbd>
            </button>
            <ThemeToggle initialTheme={initialTheme} defaultTheme={data.settings.defaultTheme} />
            <div className="user-menu desktop-only" ref={menuRef}>
              <button
                ref={menuTriggerRef}
                type="button"
                className={menuOpen ? "nav-link active" : "nav-link"}
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                onClick={() => setMenuOpen((open) => !open)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    setMenuOpen(true);
                    window.requestAnimationFrame(() => {
                      menuPopRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
                    });
                  }
                }}
              >
                <span className="avatar" aria-hidden="true">{Array.from(name)[0].toUpperCase()}</span>
                <span className="sr-only">{name}</span>
                <ChevronDown size={14} aria-hidden="true" />
              </button>
              {menuOpen ? (
                <div className="user-pop" role="menu" ref={menuPopRef} onKeyDown={handleUserMenuKeyDown}>
                  <div className="user-pop-meta">
                    <div className="user-pop-title">
                      <p className="user-pop-name">{data.user.name}</p>
                      <span className="user-role-tag">{roleLabel}</span>
                    </div>
                    {data.user.email ? <p className="user-pop-sub">{data.user.email}</p> : null}
                  </div>
                  <button type="button" className="text-btn" role="menuitem" onClick={openPreferences}>
                    <SlidersHorizontal size={14} strokeWidth={1.8} aria-hidden="true" />
                    个人偏好
                  </button>
                  <button type="button" className="text-btn danger-btn" role="menuitem" onClick={() => void logout()}>
                    <LogOut size={14} strokeWidth={1.8} aria-hidden="true" />
                    退出登录
                  </button>
                </div>
              ) : null}
            </div>
            <button
              type="button"
              className={mobileMenuOpen ? "nav-link icon-only mobile-only active" : "nav-link icon-only mobile-only"}
              aria-label={mobileMenuOpen ? "关闭菜单" : "打开菜单"}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen((open) => !open)}
            >
              {mobileMenuOpen ? <X size={19} strokeWidth={1.8} /> : <Menu size={19} strokeWidth={1.8} />}
            </button>
          </div>
          {mobileMenuOpen ? (
            <div className="mobile-drawer" role="menu" aria-label="移动端导航菜单">
              <div className="mobile-drawer-links">
                {navItems.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    role="menuitem"
                    className={isActive(pathname, item.href) ? "mobile-nav-item active" : "mobile-nav-item"}
                    aria-current={isActive(pathname, item.href) ? "page" : undefined}
                    onClick={() => setMobileMenuOpen(false)}
                  >
                    <item.icon size={16} strokeWidth={1.8} aria-hidden="true" />
                    {item.label}
                  </Link>
                ))}
              </div>
              <div className="mobile-drawer-foot">
                <div className="user-pop-meta">
                  <div className="user-pop-title">
                    <p className="user-pop-name">{data.user.name}</p>
                    <span className="user-role-tag">{roleLabel}</span>
                  </div>
                  {data.user.email ? <p className="user-pop-sub">{data.user.email}</p> : null}
                </div>
                <button type="button" className="text-btn" role="menuitem" onClick={openPreferences}>
                  <SlidersHorizontal size={14} strokeWidth={1.8} aria-hidden="true" />
                  个人偏好
                </button>
                <button type="button" className="text-btn danger-btn" role="menuitem" onClick={() => void logout()}>
                  <LogOut size={14} strokeWidth={1.8} aria-hidden="true" />
                  退出登录
                </button>
              </div>
            </div>
          ) : null}
        </header>
        {children}
      </div>
      {preferencesOpen ? <PreferencesDialog onClose={() => setPreferencesOpen(false)} /> : null}
      {searchOpen ? <CommandPalette groups={data.groups} onClose={() => setSearchOpen(false)} /> : null}
      <div className="toasts" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast toast-${toast.tone}`} role="status">
            <span className="toast-lead">
              {toast.tone === "success" ? (
                <CheckCircle2 size={16} strokeWidth={2} className="toast-icon" aria-hidden="true" />
              ) : toast.tone === "error" ? (
                <AlertCircle size={16} strokeWidth={2} className="toast-icon" aria-hidden="true" />
              ) : (
                <Info size={16} strokeWidth={2} className="toast-icon" aria-hidden="true" />
              )}
              <span>{toast.message}</span>
            </span>
            <span className="toast-actions">
              {toast.action ? (
                <button
                  type="button"
                  className="toast-action"
                  onClick={() => {
                    const action = toast.action;
                    dismissToast(toast.id);
                    action?.onClick();
                  }}
                >
                  {toast.action.label}
                </button>
              ) : null}
              <button
                type="button"
                className="toast-close"
                aria-label="关闭通知"
                onClick={() => dismissToast(toast.id)}
              >
                <X size={14} strokeWidth={1.8} aria-hidden="true" />
              </button>
            </span>
          </div>
        ))}
      </div>
      </CatalogEditorProvider>
    </PortalContext.Provider>
  );
}
