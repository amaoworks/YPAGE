"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import {
  ArrowRight, ArrowUpRight, FolderPlus, LayoutGrid, Pencil, Pin, Plus,
  RefreshCw, Rows3, Search, ShieldCheck, Upload,
} from "lucide-react";
import type { App } from "@/lib/db/schema";
import type { PortalGroup, Probe, StatusPhase } from "@/lib/portal-types";
import { selectQuickApps } from "@/lib/client/usage";
import {
  accentClass,
  appHost,
  appLaunchUrl,
  appSsoLabel,
  displayName,
  formatGroupIcon,
  probeLabel,
  probeTitle,
  probeTone,
  slowProbeMs,
} from "@/lib/view";
import { AppIcon } from "@/components/app-icon";
import { useCatalogEditor } from "@/components/catalog-editors";
import { usePortal } from "@/components/portal-context";
import { openTarget } from "@/components/shell";

const DENSITY_KEY = "ypage-density-v1";
export type ViewDensity = "comfort" | "compact";

export function HomeView({ initialDensity = "comfort" }: { initialDensity?: ViewDensity } = {}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data, usage, trackVisit, clearVisits, statuses, statusPhase, refresh, refreshStatus, savePreferences, notify, openSearch } = usePortal();
  const { openGroupEditor, openAppEditor } = useCatalogEditor();
  const [shortcut, setShortcut] = useState("Ctrl K");
  const [refreshing, setRefreshing] = useState(false);
  const [pinSaving, setPinSaving] = useState(false);
  const [density, setDensity] = useState<ViewDensity>(initialDensity);
  const { canEditCatalog, canManageSite, isOwner } = data.access;
  const { pinnedIds, defaultGroupId } = data.preferences;

  const groupId = searchParams.get("group") ?? defaultGroupId ?? "all";
  const activeGroup = groupId !== "all" && data.groups.some((group) => group.id === groupId) ? groupId : "all";
  const [limit, setLimit] = useState(60);
  const filtered = activeGroup === "all" ? data.groups : data.groups.filter((group) => group.id === activeGroup);
  const visible: (PortalGroup & { shown: App[] })[] = [];
  let remaining = limit;
  for (const group of filtered) {
    if (remaining <= 0) break;
    visible.push({ ...group, shown: group.apps.slice(0, remaining) });
    remaining -= Math.max(1, group.apps.length);
  }
  const more = remaining < 0 || visible.length < filtered.length;
  const allApps = useMemo(() => data.groups.flatMap((group) => group.apps), [data.groups]);
  const totalApps = allApps.length;
  const probed = useMemo(() => allApps.filter((app) => app.healthCheckEnabled), [allApps]);
  const known = probed.filter((app) => statuses.has(app.id));
  const healthy = known.filter((app) => statuses.get(app.id)?.status === "online");
  const ssoCount = useMemo(() => allApps.filter((app) => app.oidcVerifiedAt).length, [allApps]);
  const summary = statusLine(data.settings.showHealthStatus, probed.length, healthy.length, statusPhase, known.length);
  const tone = summaryTone(data.settings.showHealthStatus, probed, statuses, statusPhase);
  const tabIds = ["all", ...data.groups.map((group) => group.id)];
  const defaultTargetGroupId = activeGroup !== "all" ? activeGroup : (data.groups[0]?.id ?? "");

  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);
  const quickApps = useMemo(
    () => (activeGroup === "all" ? selectQuickApps(allApps, pinnedIds, usage, 6) : []),
    [activeGroup, allApps, pinnedIds, usage],
  );
  const hasRecentOnly = quickApps.some((item) => !item.pinned);

  // Ordered apps for 1-9 keyboard shortcuts: quick apps first (when visible), then visible groups without duplicates.
  const shortcutApps = useMemo(() => {
    const ordered: App[] = [];
    const seen = new Set<string>();
    for (const item of quickApps) {
      if (ordered.length >= 9) break;
      if (!seen.has(item.app.id)) {
        seen.add(item.app.id);
        ordered.push(item.app);
      }
    }
    for (const group of visible) {
      for (const app of group.apps) {
        if (ordered.length >= 9) break;
        if (!seen.has(app.id)) {
          seen.add(app.id);
          ordered.push(app);
        }
      }
    }
    return ordered;
  }, [quickApps, visible]);

  const shortcutNumberById = useMemo(
    () => new Map(shortcutApps.map((app, index) => [app.id, index + 1])),
    [shortcutApps],
  );

  useEffect(() => {
    if (/Mac|iPhone|iPad|iPod/i.test(navigator.platform) || /Mac OS X/.test(navigator.userAgent)) setShortcut("⌘ K");
    if (!/(?:^|;\s*)ypage-density=(compact|comfort)(?:;|$)/.test(document.cookie)) {
      try {
        const saved = window.localStorage.getItem(DENSITY_KEY);
        if (saved === "compact" || saved === "comfort") setDensity(saved);
      } catch {
        // Ignore storage errors.
      }
    }
  }, []);

  function updateDensity(next: ViewDensity) {
    setDensity(next);
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `ypage-density=${next}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
    try {
      window.localStorage.setItem(DENSITY_KEY, next);
    } catch {
      // Ignore storage errors.
    }
  }

  useEffect(() => {
    const onFocus = () => void refresh().catch(() => undefined);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (document.querySelector("dialog[open]")) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) return;
      if (event.key >= "1" && event.key <= "9") {
        const chosen = shortcutApps[Number(event.key) - 1];
        if (!chosen) return;
        event.preventDefault();
        trackVisit(chosen.id);
        openTarget(appLaunchUrl(chosen), chosen.openInNewTab);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcutApps, trackVisit]);

  function selectGroup(next: string) {
    setLimit(60);
    const url = new URL(window.location.href);
    if (next === (defaultGroupId ?? "all")) url.searchParams.delete("group");
    else url.searchParams.set("group", next);
    window.history.replaceState(null, "", url.pathname + url.search);
  }

  async function togglePin(app: App) {
    if (pinSaving) return;
    const pinned = !pinnedSet.has(app.id);
    setPinSaving(true);
    try {
      await savePreferences({ appId: app.id, pinned });
      notify(pinned ? `已置顶「${app.name}」` : `已取消置顶「${app.name}」`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "无法保存置顶", { tone: "error" });
    } finally {
      setPinSaving(false);
    }
  }

  function clearRecent() {
    clearVisits();
    notify("已清除最近访问记录");
  }

  async function forceRefresh() {
    setRefreshing(true);
    try {
      await refreshStatus(true);
    } finally {
      setRefreshing(false);
    }
  }

  function handleTabKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const current = tabIds.indexOf(activeGroup);
    const delta = event.key === "ArrowRight" ? 1 : -1;
    const nextIndex = (current + delta + tabIds.length) % tabIds.length;
    selectGroup(tabIds[nextIndex]);
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIndex]?.focus();
  }

  const showHealth = data.settings.showHealthStatus && probed.length > 0;
  const gridClass = density === "compact" ? "bento-grid bento-grid-compact" : "bento-grid";

  return (
    <div className="page catalog-page">
      <div className="hero">
        <h1 className="hero-title">欢迎回来，<bdi>{displayName(data.user)}</bdi></h1>
        <p className="hero-sub">{data.settings.siteSubtitle || data.settings.siteTitle}</p>
        <button
          type="button"
          className="hero-search"
          aria-keyshortcuts="Control+K Meta+K /"
          aria-haspopup="dialog"
          onClick={openSearch}
        >
          <Search size={20} strokeWidth={1.8} className="hero-search-icon" aria-hidden="true" />
          <span>搜索项目、描述或域名，支持拼音…</span>
          <kbd className="desktop-hint">{shortcut}</kbd>
        </button>
        {showHealth || ssoCount > 0 ? (
          <div className="stat-chips">
            {showHealth ? (
              <button
                type="button"
                className="chip"
                title="刷新状态"
                aria-label={refreshing ? "正在刷新" : `刷新状态，${summary}`}
                onClick={() => void forceRefresh()}
                disabled={refreshing}
              >
                <span className={`dot ${tone}`} />{refreshing ? "正在刷新" : summary}
                <RefreshCw size={13} className={refreshing ? "spin" : undefined} aria-hidden="true" />
              </button>
            ) : null}
            {ssoCount > 0 ? (
              <Link href="/oidc" className="chip">
                <ShieldCheck size={15} aria-hidden="true" />{ssoCount} 个 SSO 已验证
              </Link>
            ) : null}
          </div>
        ) : null}
      </div>

      {data.groups.length > 0 ? (
        <div className="seg-row">
          <div className="seg-tabs" role="tablist" aria-label="分组" onKeyDown={handleTabKey}>
            <button
              type="button"
              role="tab"
              id="tab-all"
              aria-selected={activeGroup === "all"}
              tabIndex={activeGroup === "all" ? 0 : -1}
              className={activeGroup === "all" ? "seg-tab active" : "seg-tab"}
              onClick={() => selectGroup("all")}
            >
              <LayoutGrid size={15} aria-hidden="true" />
              <span>全部</span>
              <span className="seg-count">{totalApps}</span>
            </button>
            {data.groups.map((group) => {
              const icon = formatGroupIcon(group.icon);
              return (
                <button
                  key={group.id}
                  type="button"
                  role="tab"
                  id={`tab-${group.id}`}
                  aria-selected={activeGroup === group.id}
                  tabIndex={activeGroup === group.id ? 0 : -1}
                  className={activeGroup === group.id ? "seg-tab active" : "seg-tab"}
                  onClick={() => selectGroup(group.id)}
                >
                  <span>{icon ? `${icon} ${group.name}` : group.name}</span>
                  <span className="seg-count">{group.apps.length}</span>
                </button>
              );
            })}
          </div>
          <div className="seg-actions">
            {totalApps > 0 ? (
              <div className="density-switch" role="group" aria-label="视图密度">
                <button
                  type="button"
                  className={density === "comfort" ? "density-btn active" : "density-btn"}
                  aria-label="舒适卡片"
                  aria-pressed={density === "comfort"}
                  title="舒适卡片视图"
                  onClick={() => updateDensity("comfort")}
                >
                  <LayoutGrid size={14} strokeWidth={1.85} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={density === "compact" ? "density-btn active" : "density-btn"}
                  aria-label="紧凑视图"
                  aria-pressed={density === "compact"}
                  title="紧凑网格视图"
                  onClick={() => updateDensity("compact")}
                >
                  <Rows3 size={14} strokeWidth={1.85} aria-hidden="true" />
                </button>
              </div>
            ) : null}
            {canEditCatalog ? (
              <>
                <button type="button" className="text-btn seg-action-btn" onClick={() => openGroupEditor(null)}>
                  <FolderPlus size={14} strokeWidth={1.8} aria-hidden="true" />
                  新建分组
                </button>
                <button
                  type="button"
                  className="inv-btn seg-action-btn"
                  onClick={() => openAppEditor({ app: null, groupId: defaultTargetGroupId })}
                >
                  <Plus size={14} strokeWidth={2} aria-hidden="true" />
                  添加项目
                </button>
              </>
            ) : null}
          </div>
        </div>
      ) : null}

      <main className="catalog-main">
        {quickApps.length > 0 ? (
          <section className="group-section" aria-labelledby="group-quick">
            <div className="group-head">
              <div className="group-head-lead">
                <Pin size={17} aria-hidden="true" />
                <h2 className="group-title" id="group-quick">常用与置顶</h2>
                <span className="group-count">{quickApps.length} 个</span>
              </div>
              <span className="section-actions">
                {hasRecentOnly ? (
                  <button type="button" className="link-subtle" onClick={clearRecent}>
                    清除访问记录
                  </button>
                ) : null}
              </span>
            </div>
            <div className={gridClass}>
              {quickApps.map(({ app, pinned }) => (
                <AppCell
                  key={`quick-${app.id}`}
                  app={app}
                  compact={density === "compact"}
                  pinned={pinned}
                  pinSaving={pinSaving}
                  shortcutNumber={shortcutNumberById.get(app.id)}
                  showProbe={data.settings.showHealthStatus && app.healthCheckEnabled}
                  probe={statuses.get(app.id)}
                  onVisit={() => trackVisit(app.id)}
                  onTogglePin={() => void togglePin(app)}
                  onEdit={canEditCatalog ? () => openAppEditor({ app, groupId: app.groupId }) : undefined}
                  onOpenConnect={isOwner ? () => router.push(`/oidc?app=${encodeURIComponent(app.id)}`) : undefined}
                />
              ))}
            </div>
          </section>
        ) : null}

        {data.groups.length === 0 ? (
          <section className="empty-stage" aria-labelledby="empty-stage-title">
            <div className="empty-stage-inner">
              <span className="empty-emblem" aria-hidden="true" />
              <h2 className="empty-title" id="empty-stage-title">
                {canEditCatalog ? "从第一个分组开始" : "暂无可查看的项目"}
              </h2>
              <p className="empty-desc">
                {canEditCatalog ? "创建分组，收纳常用的网站、项目和工具。" : "请联系管理员为你分配项目访问权限。"}
              </p>
              {canEditCatalog ? (
                <div className="empty-actions">
                  <button type="button" className="inv-btn" onClick={() => openGroupEditor(null)}>
                    <Plus size={17} strokeWidth={2} aria-hidden="true" />
                    新建分组
                  </button>
                  {canManageSite ? (
                    <Link href="/admin?tab=backup" className="text-btn">
                      <Upload size={16} aria-hidden="true" />导入备份
                    </Link>
                  ) : null}
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        {visible.map((group) => {
          const groupIcon = formatGroupIcon(group.icon);
          return (
            <section key={group.id} className="group-section" aria-labelledby={`group-${group.id}`}>
              <div className="group-head">
                <div className="group-head-lead">
                  <h2 className="group-title" id={`group-${group.id}`}>
                    {groupIcon ? `${groupIcon} ` : ""}
                    {group.name}
                  </h2>
                  <span className="group-count">{group.apps.length} 个</span>
                  {group.description ? <p className="group-desc">{group.description}</p> : null}
                </div>
                {canEditCatalog ? (
                  <span className="group-head-actions">
                    <button
                      type="button"
                      className="link-subtle group-quick-add"
                      aria-label={`在 ${group.name} 中添加项目`}
                      title={`在「${group.name}」中添加项目`}
                      onClick={() => openAppEditor({ app: null, groupId: group.id })}
                    >
                      <Plus size={13} aria-hidden="true" />添加
                    </button>
                    <button type="button" className="link-subtle" onClick={() => openGroupEditor(group)}>
                      <Pencil size={13} aria-hidden="true" />编辑分组
                    </button>
                  </span>
                ) : null}
              </div>
              {group.apps.length > 0 ? (
                <div className={gridClass}>
                  {group.shown.map((app) => (
                    <AppCell
                      key={app.id}
                      app={app}
                      compact={density === "compact"}
                      pinned={pinnedSet.has(app.id)}
                      pinSaving={pinSaving}
                      shortcutNumber={quickApps.some((q) => q.app.id === app.id) ? undefined : shortcutNumberById.get(app.id)}
                      showProbe={data.settings.showHealthStatus && app.healthCheckEnabled}
                      probe={statuses.get(app.id)}
                      onVisit={() => trackVisit(app.id)}
                      onTogglePin={() => void togglePin(app)}
                      onEdit={canEditCatalog ? () => openAppEditor({ app, groupId: group.id }) : undefined}
                      onOpenConnect={isOwner ? () => router.push(`/oidc?app=${encodeURIComponent(app.id)}`) : undefined}
                    />
                  ))}
                </div>
              ) : (
                <div className="group-empty-strip">
                  <span>「{group.name}」暂无可查看的项目</span>
                  {canEditCatalog ? (
                    <button
                      type="button"
                      className="text-btn"
                      onClick={() => openAppEditor({ app: null, groupId: group.id })}
                    >
                      <Plus size={13} strokeWidth={2} aria-hidden="true" />
                      添加项目
                    </button>
                  ) : null}
                </div>
              )}
            </section>
          );
        })}
        {more && (
          <div className="catalog-more">
            <button className="text-btn" type="button" onClick={() => setLimit((count) => count + 60)}>
              加载更多项目
            </button>
          </div>
        )}
      </main>

      <footer className="foot-strip">
        <Link href="/oidc" className="foot-link">
          <ShieldCheck size={15} aria-hidden="true" />已通过 {data.oidc.brandName} 登录
        </Link>
        {totalApps > 0 ? (
          <span className="desktop-hint">{data.groups.length} 个分组 · {totalApps} 个项目　/　按 1–9 快速打开</span>
        ) : null}
      </footer>
    </div>
  );
}

function statusLine(enabled: boolean, probed: number, healthy: number, phase: StatusPhase, known: number): string {
  if (!enabled) return "未开启探测";
  if (probed === 0) return "没有探测项";
  if (phase === "error") return known ? "结果已过期" : "探测失败";
  if (phase === "loading" && known === 0) return "正在检查";
  return `${healthy} / ${probed} 在线`;
}

function summaryTone(
  enabled: boolean,
  probed: App[],
  statuses: Map<string, Probe>,
  phase: string,
): string {
  if (!enabled || probed.length === 0) return "";
  const results = probed.map((app) => statuses.get(app.id)).filter((item): item is Probe => item !== undefined);
  if (phase === "loading" && results.length < probed.length) return "";
  if (phase === "error") return "pending";
  if (results.some((probe) => probe.status === "offline")) return "offline";
  if (results.some((probe) => probe.status === "degraded" || probe.latencyMs >= slowProbeMs)) return "degraded";
  return results.length > 0 ? "online" : "";
}

function AppCell({
  app,
  compact,
  pinned,
  pinSaving,
  shortcutNumber,
  showProbe,
  probe,
  onVisit,
  onTogglePin,
  onEdit,
  onOpenConnect,
}: {
  app: App;
  compact: boolean;
  pinned: boolean;
  pinSaving: boolean;
  shortcutNumber?: number;
  showProbe: boolean;
  probe: Probe | undefined;
  onVisit: () => void;
  onTogglePin: () => void;
  onEdit?: () => void;
  onOpenConnect?: () => void;
}) {
  const pictorial = app.iconType === "favicon" || app.iconType === "image";
  const tone = probeTone(probe);
  const label = probeLabel(probe);
  const sso = appSsoLabel(app);
  const ssoTitle = app.oidcVerifiedAt ? "绑定的客户端已成功用授权码换取令牌" : undefined;
  const launchUrl = appLaunchUrl(app);
  const openLabel = launchUrl === app.url ? "打开" : "SSO 登录";
  const iconSize = compact ? (pictorial ? 22 : 19) : (pictorial ? 30 : 25);

  return (
    <div className={compact ? "bento-card-wrap is-compact" : "bento-card-wrap"}>
      <div className="bento-card">
        <a
          className="bento-card-link"
          href={launchUrl}
          target={app.openInNewTab ? "_blank" : undefined}
          rel={app.openInNewTab ? "noopener noreferrer" : undefined}
          aria-label={`${openLabel} ${app.name}`}
          onClick={onVisit}
        />
        {compact ? (
          <div className="compact-row">
            <span className={pictorial ? "squircle squircle-compact squircle-plain" : `squircle squircle-compact ${accentClass(app.id)}`}>
              <AppIcon app={app} size={iconSize} />
            </span>
            <div className="compact-main">
              <div className="compact-title-line">
                <span className="compact-name">{app.name}</span>
                {shortcutNumber ? <kbd className="kbd-hint" aria-hidden="true">{shortcutNumber}</kbd> : null}
              </div>
              <div className="compact-sub-line">
                {showProbe ? (
                  <span className="compact-probe" title={probeTitle(probe)}>
                    <span className={`dot ${tone}`} />
                    <span>{label}</span>
                  </span>
                ) : null}
                <span className="compact-host">{appHost(app.url)}</span>
                {sso ? <span className="compact-sso" title={ssoTitle}>{app.oidcVerifiedAt ? "SSO" : "SSO·待"}</span> : null}
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className={showProbe ? "bento-body has-probe" : "bento-body"}>
              <div className="bento-top">
                <span className={pictorial ? "squircle squircle-plain" : `squircle ${accentClass(app.id)}`}>
                  <AppIcon app={app} size={iconSize} />
                </span>
                <span className="bento-top-right">
                  {showProbe ? (
                    <span className="bento-status" title={probeTitle(probe)}>
                      <span className={`dot ${tone}`} />
                      {label}
                    </span>
                  ) : null}
                  {shortcutNumber ? <kbd className="kbd-hint" aria-hidden="true">{shortcutNumber}</kbd> : null}
                </span>
              </div>
              <div className="bento-name">{app.name}</div>
              {app.description ? <p className="bento-desc">{app.description}</p> : null}
            </div>
            <div className="bento-foot">
              <span className="host">{appHost(app.url)}</span>
              <span className="badges">
                {sso ? (
                  onOpenConnect ? (
                    <button type="button" className="badge-pass" title={ssoTitle} onClick={onOpenConnect}>{sso}</button>
                  ) : <span className="badge-pass" title={ssoTitle}>{sso}</span>
                ) : null}
                <span className="arrow" aria-hidden="true">
                  {openLabel}{app.openInNewTab ? <ArrowUpRight size={15} /> : <ArrowRight size={15} />}
                </span>
              </span>
            </div>
          </>
        )}
      </div>
      <div className="card-tools">
        {onEdit ? (
          <button
            type="button"
            className="pin-btn"
            aria-label={`编辑 ${app.name}`}
            title="编辑"
            onClick={onEdit}
          >
            <Pencil size={13} strokeWidth={2} />
          </button>
        ) : null}
        <button
          type="button"
          className={pinned ? "pin-btn active" : "pin-btn"}
          aria-label={pinned ? `取消置顶 ${app.name}` : `置顶 ${app.name}`}
          aria-pressed={pinned}
          disabled={pinSaving}
          title={pinned ? "取消置顶" : "置顶到常用"}
          onClick={onTogglePin}
        >
          <Pin size={13} strokeWidth={2} className={pinned ? "pin-filled" : undefined} />
        </button>
      </div>
    </div>
  );
}
