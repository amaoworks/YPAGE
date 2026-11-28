"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { Pin } from "lucide-react";
import type { App } from "@/lib/db/schema";
import type { Probe, StatusPhase } from "@/lib/portal-types";
import {
  clearUsageHistory,
  readPinnedIds,
  readUsageMap,
  recordUsage,
  selectQuickApps,
  writePinnedIds,
  type UsageMap,
} from "@/lib/client/usage";
import {
  appHost,
  displayName,
  formatGroupIcon,
  probeLabel,
  probeTitle,
  probeTone,
  slowProbeMs,
} from "@/lib/view";
import { AppIcon } from "@/components/app-icon";
import { openTarget, usePortal } from "@/components/shell";

const accents = ["c-indigo", "c-sky", "c-slate", "c-emerald", "c-rose", "c-amber"];

function accentClass(key: string): string {
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) hash = (hash * 31 + key.charCodeAt(index)) >>> 0;
  return accents[hash % accents.length];
}

export function HomeView({ initialGroup = "all" }: { initialGroup?: string }) {
  const { data, statuses, statusPhase, refreshStatus, notify } = usePortal();
  const [groupId, setGroupId] = useState(initialGroup);
  const [refreshing, setRefreshing] = useState(false);
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [usage, setUsage] = useState<UsageMap>({});

  const activeGroup = groupId !== "all" && data.groups.some((group) => group.id === groupId) ? groupId : "all";
  const visible = activeGroup === "all" ? data.groups : data.groups.filter((group) => group.id === activeGroup);
  const allApps = useMemo(() => data.groups.flatMap((group) => group.apps), [data.groups]);
  const totalApps = allApps.length;
  const probed = useMemo(() => allApps.filter((app) => app.healthCheckEnabled), [allApps]);
  const known = probed.filter((app) => statuses.has(app.id));
  const healthy = known.filter((app) => statuses.get(app.id)?.status === "online");
  const ssoCount = useMemo(() => allApps.filter((app) => app.ssoEnabled).length, [allApps]);
  const summary = statusLine(data.settings.showHealthStatus, probed.length, healthy.length, statusPhase, known.length);
  const tone = summaryTone(data.settings.showHealthStatus, probed, statuses, statusPhase);
  const tabIds = ["all", ...data.groups.map((group) => group.id)];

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

  const trackVisit = useCallback((appId: string) => {
    setUsage((current) => recordUsage(current, appId));
  }, []);

  useEffect(() => {
    setPinnedIds(readPinnedIds());
    setUsage(readUsageMap());
  }, []);

  useEffect(() => {
    const onVisit = (event: Event) => {
      const appId = (event as CustomEvent<{ appId?: string }>).detail?.appId;
      if (appId) trackVisit(appId);
    };
    const onPopState = () => {
      const next = new URLSearchParams(window.location.search).get("group") ?? "all";
      setGroupId(next);
    };
    window.addEventListener("ypage:visit", onVisit);
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("ypage:visit", onVisit);
      window.removeEventListener("popstate", onPopState);
    };
  }, [trackVisit]);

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
        openTarget(chosen.url, chosen.openInNewTab);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcutApps, trackVisit]);

  function selectGroup(next: string) {
    setGroupId(next);
    const url = new URL(window.location.href);
    if (next === "all") url.searchParams.delete("group");
    else url.searchParams.set("group", next);
    window.history.replaceState(null, "", url.pathname + url.search);
  }

  function togglePin(app: App) {
    setPinnedIds((current) => {
      const exists = current.includes(app.id);
      const next = exists ? current.filter((id) => id !== app.id) : [...current, app.id];
      writePinnedIds(next);
      notify(exists ? `已取消置顶「${app.name}」` : `已置顶「${app.name}」`);
      return next;
    });
  }

  function clearRecent() {
    clearUsageHistory();
    setUsage({});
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

  const footerLeft =
    data.settings.siteSubtitle ||
    (data.settings.siteTitle !== data.oidc.brandName ? data.settings.siteTitle : `共 ${totalApps} 个项目`);

  return (
    <div className="page">
      <div className="hero">
        <div>
          <h1 className="hero-title">欢迎回来，{displayName(data.user)}</h1>
          <p className="hero-sub">{data.settings.siteSubtitle || `已通过 ${data.oidc.brandName} 登录`}</p>
        </div>
        <div className="stat-chips">
          <span className="chip"><span className={`dot ${tone}`} />{summary}</span>
          {ssoCount > 0 ? <span className="chip"><span className="dot sso" />{ssoCount} 个已接入 SSO</span> : null}
          {data.settings.showHealthStatus ? (
            <button type="button" className="chip" onClick={() => void forceRefresh()} disabled={refreshing}>
              {refreshing ? "正在刷新" : "刷新状态"}
            </button>
          ) : null}
        </div>
      </div>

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
          全部 {totalApps}
        </button>
        {data.groups.map((group) => (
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
            {group.name} {group.apps.length}
          </button>
        ))}
      </div>

      <main className="catalog-main">
        {quickApps.length > 0 ? (
          <section className="group-section" aria-labelledby="group-quick">
            <div className="group-head">
              <div>
                <h2 className="group-title" id="group-quick">常用与置顶</h2>
              </div>
              <span className="section-actions">
                {hasRecentOnly ? (
                  <button type="button" className="link-subtle" onClick={clearRecent}>
                    清除访问记录
                  </button>
                ) : null}
                <span className="group-count">{quickApps.length} 个项目</span>
              </span>
            </div>
            <div className="bento-grid">
              {quickApps.map(({ app, pinned }) => (
                <AppCell
                  key={`quick-${app.id}`}
                  app={app}
                  pinned={pinned}
                  shortcutNumber={shortcutNumberById.get(app.id)}
                  showProbe={data.settings.showHealthStatus && app.healthCheckEnabled}
                  probe={statuses.get(app.id)}
                  onVisit={() => trackVisit(app.id)}
                  onTogglePin={() => togglePin(app)}
                />
              ))}
            </div>
          </section>
        ) : null}

        {data.groups.length === 0 ? (
          <div className="bento-grid">
            <div className="bento-card bento-empty">还没有分组。<Link href="/admin">去管理界面添加</Link></div>
          </div>
        ) : null}

        {visible.map((group) => {
          const groupIcon = formatGroupIcon(group.icon);
          return (
            <section key={group.id} className="group-section" aria-labelledby={`group-${group.id}`}>
              <div className="group-head">
                <div>
                  <h2 className="group-title" id={`group-${group.id}`}>
                    {groupIcon ? `${groupIcon} ` : ""}
                    {group.name}
                  </h2>
                  {group.description ? <p className="group-desc">{group.description}</p> : null}
                </div>
                <span className="group-count">{group.apps.length} 个项目</span>
              </div>
              <div className="bento-grid">
                {group.apps.length === 0 ? (
                  <div className="bento-card bento-empty">此分组还没有项目。<Link href="/admin">去管理界面添加</Link></div>
                ) : null}
                {group.apps.map((app) => (
                  <AppCell
                    key={app.id}
                    app={app}
                    pinned={pinnedSet.has(app.id)}
                    shortcutNumber={quickApps.some((q) => q.app.id === app.id) ? undefined : shortcutNumberById.get(app.id)}
                    showProbe={data.settings.showHealthStatus && app.healthCheckEnabled}
                    probe={statuses.get(app.id)}
                    onVisit={() => trackVisit(app.id)}
                    onTogglePin={() => togglePin(app)}
                  />
                ))}
              </div>
            </section>
          );
        })}
      </main>

      <footer className="foot-strip">
        <span>{footerLeft}</span>
        <span>
          <span className="desktop-hint">快捷键：1–9 快速打开 · </span>
          {data.oidc.brandName} · 跨域名单点登录
        </span>
      </footer>
    </div>
  );
}

function statusLine(enabled: boolean, probed: number, healthy: number, phase: StatusPhase, known: number): string {
  if (!enabled) return "未开启探测";
  if (probed === 0) return "没有探测项";
  if (phase === "error" && known === 0) return "探测失败";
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
  if (phase === "error" && results.length === 0) return "offline";
  if (results.some((probe) => probe.status === "offline")) return "offline";
  if (results.some((probe) => probe.status === "degraded" || probe.latencyMs >= slowProbeMs)) return "degraded";
  return results.length > 0 ? "online" : "";
}

function AppCell({
  app,
  pinned,
  shortcutNumber,
  showProbe,
  probe,
  onVisit,
  onTogglePin,
}: {
  app: App;
  pinned: boolean;
  shortcutNumber?: number;
  showProbe: boolean;
  probe: Probe | undefined;
  onVisit: () => void;
  onTogglePin: () => void;
}) {
  const pictorial = app.iconType === "favicon" || app.iconType === "image";
  const tone = probeTone(probe);
  const label = !probe ? "···" : probe.status === "offline" ? "离线" : probeLabel(probe);

  return (
    <div className="bento-card-wrap">
      <a
        className="bento-card"
        href={app.url}
        target={app.openInNewTab ? "_blank" : undefined}
        rel={app.openInNewTab ? "noopener noreferrer" : undefined}
        onClick={onVisit}
      >
        <div>
          <div className="bento-top">
            <span className={pictorial ? "squircle squircle-plain" : `squircle ${accentClass(app.id)}`}>
              <AppIcon app={app} size={pictorial ? 22 : 20} />
            </span>
            <span className="bento-top-right">
              {showProbe ? (
                <span className="bento-status" title={probeTitle(probe)}>
                  <span className={`dot ${tone}`} />
                  {label}
                </span>
              ) : (
                <span className="arrow" aria-hidden="true">{app.openInNewTab ? "↗" : "→"}</span>
              )}
            </span>
          </div>
          <div className="bento-name">{app.name}</div>
          {app.description ? <p className="bento-desc">{app.description}</p> : null}
        </div>
        <div className="bento-foot">
          <span className="host">{appHost(app.url)}</span>
          <span className="badges">
            {shortcutNumber ? <kbd className="kbd-hint" aria-hidden="true">{shortcutNumber}</kbd> : null}
            {app.ssoEnabled ? <span className="badge-pass">SSO</span> : null}
            {showProbe ? <span className="arrow" aria-hidden="true">{app.openInNewTab ? "↗" : "→"}</span> : null}
          </span>
        </div>
      </a>
      <button
        type="button"
        className={pinned ? "pin-btn active" : "pin-btn"}
        aria-label={pinned ? `取消置顶 ${app.name}` : `置顶 ${app.name}`}
        aria-pressed={pinned}
        title={pinned ? "取消置顶" : "置顶到常用"}
        onClick={onTogglePin}
      >
        <Pin size={12} strokeWidth={2} />
      </button>
    </div>
  );
}
