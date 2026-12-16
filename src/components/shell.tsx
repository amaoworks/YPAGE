"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Cable, ChevronDown, LayoutGrid, Menu, Search, Settings2, X } from "lucide-react";
import { apiSend } from "@/lib/client/api";
import type { PortalData, PortalPreferences, Probe, StatusPayload, StatusPhase } from "@/lib/portal-types";
import type { PreferenceInput } from "@/lib/preferences";
import { searchApps, stepIndex, type SearchHit } from "@/lib/search";
import { appSsoLabel, displayName } from "@/lib/view";
import { AppIcon } from "@/components/app-icon";
import { CatalogEditorProvider, useCatalogEditor, type CatalogRemoval } from "@/components/catalog-editors";
import { PortalContext, usePortal, type NotifyOptions } from "@/components/portal-context";
import { PreferencesDialog } from "@/components/preferences-dialog";
import { Modal } from "@/components/ui/modal";
import { ThemeToggle, type ThemeMode } from "@/components/theme-toggle";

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
  const toastId = useRef(0);
  const toastTimers = useRef<Map<number, number>>(new Map());
  const menuRef = useRef<HTMLDivElement>(null);
  const mobileMenuRef = useRef<HTMLDivElement>(null);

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
  }, []);

  const savePreferences = useCallback((input: PreferenceInput) => {
    const save = preferenceSaves.current.then(async () => {
      const preferences = await apiSend<PortalPreferences>("/api/preferences", "PATCH", input);
      catalogRevision.current += 1;
      setData((current) => ({ ...current, preferences }));
    });
    preferenceSaves.current = save.catch(() => undefined);
    return save;
  }, []);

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
      if (force) notify(error instanceof Error ? error.message : "状态刷新失败", { tone: "error" });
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
    setMobileMenuOpen(false);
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
    () => ({ data, setData, refresh, savePreferences, statuses, statusPhase, refreshStatus, notify, openSearch: () => setSearchOpen(true) }),
    [data, refresh, savePreferences, statuses, statusPhase, refreshStatus, notify],
  );

  const navItems = nav.filter((item) => item.href !== "/admin" || data.access.canEditCatalog);
  function openPreferences() {
    setMenuOpen(false);
    setMobileMenuOpen(false);
    setPreferencesOpen(true);
  }

  const name = displayName(data.user);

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
              className="nav-link icon-only nav-search"
              aria-label="搜索应用"
              aria-keyshortcuts="Control+K Meta+K /"
              onClick={() => setSearchOpen(true)}
            >
              <Search size={18} strokeWidth={1.8} aria-hidden="true" />
            </button>
            <ThemeToggle initialTheme={initialTheme} defaultTheme={data.settings.defaultTheme} />
            <div className="user-menu desktop-only" ref={menuRef}>
              <button
                type="button"
                className={menuOpen ? "nav-link active" : "nav-link"}
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                onClick={() => setMenuOpen((open) => !open)}
              >
                <span className="avatar" aria-hidden="true">{Array.from(name)[0].toUpperCase()}</span>
                <span className="sr-only">{name}</span>
                <ChevronDown size={14} aria-hidden="true" />
              </button>
              {menuOpen ? (
                <div className="user-pop" role="menu">
                  <div className="user-pop-meta">
                    <p className="user-pop-name">{data.user.name}</p>
                    {data.user.email ? <p className="user-pop-sub">{data.user.email}</p> : null}
                  </div>
                  <button type="button" className="text-btn" role="menuitem" onClick={openPreferences}>
                    个人偏好
                  </button>
                  <button type="button" className="text-btn" role="menuitem" onClick={() => void logout()}>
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
                  <p className="user-pop-name">{data.user.name}</p>
                  {data.user.email ? <p className="user-pop-sub">{data.user.email}</p> : null}
                </div>
                <button type="button" className="text-btn" role="menuitem" onClick={openPreferences}>
                  个人偏好
                </button>
                <button type="button" className="text-btn danger-btn" role="menuitem" onClick={() => void logout()}>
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
            <span>{toast.message}</span>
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
          </div>
        ))}
      </div>
      </CatalogEditorProvider>
    </PortalContext.Provider>
  );
}

function CommandPalette({ groups, onClose }: { groups: PortalData["groups"]; onClose: () => void }) {
  const { openGroupEditor, openAppEditor } = useCatalogEditor();
  const { data } = usePortal();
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
    window.dispatchEvent(new CustomEvent("ypage:visit", { detail: { appId: hit.appId } }));
    openTarget(hit.url, hit.openInNewTab);
    onClose();
  }

  return (
    <Modal onClose={onClose} className="command" labelledBy="command-title">
      <h2 id="command-title" className="sr-only">搜索项目</h2>
      <div className="command-search">
        <Search size={19} aria-hidden="true" />
        <input
          ref={inputRef}
          aria-labelledby="command-title"
          role="combobox"
          aria-expanded="true"
          aria-controls="search-list"
          aria-autocomplete="list"
          aria-activedescendant={hits[index] ? `hit-${hits[index].appId}` : undefined}
          placeholder="搜索项目名称、拼音、描述或域名…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelected(0);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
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
        <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭搜索">
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="command-list" id="search-list" role="listbox">
        {hits.length === 0 ? (
          <div className="command-empty">
            {totalApps === 0 ? (
              <>
                <span>还没有项目</span>
                {data.access.canEditCatalog ? (
                  <button
                    type="button"
                    className="inv-btn"
                    onClick={() => {
                      onClose();
                      if (groups.length === 0) openGroupEditor(null);
                      else openAppEditor({ app: null, groupId: groups[0].id });
                    }}
                  >
                    {groups.length === 0 ? "新建分组" : "添加项目"}
                  </button>
                ) : null}
              </>
            ) : (
              "没有匹配"
            )}
          </div>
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
            onClick={(event) => {
              if ((event.target as HTMLElement).closest("[data-sso]")) return;
              choose(hit);
            }}
          >
            <span className="command-primary">
              <AppIcon app={hit} size={19} />
              <span className="command-name">{hit.name}</span>
              <span className="command-group">{hit.groupName}</span>
            </span>
            <span className="command-meta">
              {hit.ssoEnabled ? (
                <span
                  className="badge-pass"
                  data-sso="true"
                  title="查看接入说明"
                  onClick={(event) => {
                    event.stopPropagation();
                    window.location.assign(`/oidc?app=${encodeURIComponent(hit.appId)}`);
                  }}
                >
                  {appSsoLabel(hit)}
                </span>
              ) : null}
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
