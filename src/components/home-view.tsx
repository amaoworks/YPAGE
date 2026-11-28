"use client";

import Link from "next/link";
import { useState, type KeyboardEvent } from "react";
import type { App } from "@/lib/db/schema";
import type { Probe, StatusPhase } from "@/lib/portal-types";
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
import { usePortal } from "@/components/shell";

const accents = ["c-indigo", "c-sky", "c-slate", "c-emerald", "c-rose", "c-amber"];

function accentClass(key: string): string {
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) hash = (hash * 31 + key.charCodeAt(index)) >>> 0;
  return accents[hash % accents.length];
}

export function HomeView() {
  const { data, statuses, statusPhase, refreshStatus } = usePortal();
  const [groupId, setGroupId] = useState("all");
  const [refreshing, setRefreshing] = useState(false);
  const activeGroup = groupId !== "all" && data.groups.some((group) => group.id === groupId) ? groupId : "all";
  const visible = activeGroup === "all" ? data.groups : data.groups.filter((group) => group.id === activeGroup);
  const totalApps = data.groups.reduce((sum, group) => sum + group.apps.length, 0);
  const probed = data.groups.flatMap((group) => group.apps).filter((app) => app.healthCheckEnabled);
  const known = probed.filter((app) => statuses.has(app.id));
  const healthy = known.filter((app) => statuses.get(app.id)?.status === "online");
  const ssoCount = data.groups.reduce((sum, group) => sum + group.apps.filter((app) => app.ssoEnabled).length, 0);
  const summary = statusLine(data.settings.showHealthStatus, probed.length, healthy.length, statusPhase, known.length);
  const tone = summaryTone(data.settings.showHealthStatus, probed, statuses, statusPhase);
  const tabIds = ["all", ...data.groups.map((group) => group.id)];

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
    setGroupId(tabIds[nextIndex]);
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIndex]?.focus();
  }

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
          onClick={() => setGroupId("all")}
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
            onClick={() => setGroupId(group.id)}
          >
            {group.name} {group.apps.length}
          </button>
        ))}
      </div>
      <main className="catalog-main">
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
                  <h2 className="group-title" id={`group-${group.id}`}>{groupIcon ? `${groupIcon} ` : ""}{group.name}</h2>
                  {group.description ? <p className="group-desc">{group.description}</p> : null}
                </div>
                <span className="group-count">{group.apps.length} 个项目</span>
              </div>
              <div className="bento-grid">
                {group.apps.length === 0 ? (
                  <div className="bento-card bento-empty">此分组还没有项目。<Link href="/admin">去管理界面添加</Link></div>
                ) : null}
                {group.apps.map((app) => (
                  <AppCell key={app.id} app={app} showProbe={data.settings.showHealthStatus && app.healthCheckEnabled} probe={statuses.get(app.id)} />
                ))}
              </div>
            </section>
          );
        })}
      </main>
      <footer className="foot-strip">
        <span>{data.settings.siteSubtitle || data.oidc.brandName}</span>
        <span>{data.oidc.brandName} · 跨域名单点登录</span>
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

function AppCell({ app, showProbe, probe }: { app: App; showProbe: boolean; probe: Probe | undefined }) {
  const pictorial = app.iconType === "favicon" || app.iconType === "image";
  const tone = probeTone(probe);
  const label = !probe ? "···" : probe.status === "offline" ? "离线" : probeLabel(probe);
  return (
    <a className="bento-card" href={app.url} target={app.openInNewTab ? "_blank" : undefined} rel={app.openInNewTab ? "noopener noreferrer" : undefined}>
      <div>
        <div className="bento-top">
          <span className={pictorial ? "squircle squircle-plain" : `squircle ${accentClass(app.id)}`}>
            <AppIcon app={app} size={pictorial ? 22 : 20} />
          </span>
          {showProbe ? (
            <span className="bento-status" title={probeTitle(probe)}>
              <span className={`dot ${tone}`} />
              {label}
            </span>
          ) : (
            <span className="arrow" aria-hidden="true">{app.openInNewTab ? "↗" : "→"}</span>
          )}
        </div>
        <div className="bento-name">{app.name}</div>
        {app.description ? <p className="bento-desc">{app.description}</p> : null}
      </div>
      <div className="bento-foot">
        <span className="host">{appHost(app.url)}</span>
        <span className="badges">
          {app.ssoEnabled ? <span className="badge-pass">SSO</span> : null}
          {showProbe ? <span className="arrow" aria-hidden="true">{app.openInNewTab ? "↗" : "→"}</span> : null}
        </span>
      </div>
    </a>
  );
}
