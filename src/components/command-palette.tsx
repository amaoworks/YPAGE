"use client";

import { useMemo, useState, useRef, useEffect, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, CornerDownLeft, Search, X } from "lucide-react";
import type { PortalData } from "@/lib/portal-types";
import { searchApps, stepIndex, type SearchHit } from "@/lib/search";
import { appSsoLabel, probeTitle, probeTone } from "@/lib/view";
import { useCatalogEditor } from "./catalog-editors";
import { usePortal } from "./portal-context";
import { Modal } from "./ui/modal";
import { AppIcon } from "./app-icon";
import { openTarget } from "./shell";

const pageSize = 30;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function HighlightText({ text, pattern }: { text: string; pattern: RegExp | null }): ReactNode {
  if (!pattern || !text) return text;
  const parts = text.split(pattern);
  if (parts.length === 1) return text;
  return parts.map((part, idx) =>
    idx % 2 === 1 ? <mark key={idx} className="cmd-mark">{part}</mark> : part,
  );
}

export default function CommandPalette({ groups, onClose }: { groups: PortalData["groups"]; onClose: () => void }) {
  const router = useRouter();
  const { openGroupEditor, openAppEditor } = useCatalogEditor();
  const { data, statuses, trackVisit } = usePortal();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const totalApps = useMemo(() => groups.reduce((sum, group) => sum + group.apps.length, 0), [groups]);
  const hits = useMemo(() => searchApps(groups, query), [groups, query]);
  const index = hits.length === 0 ? 0 : Math.min(selected, hits.length - 1);

  const highlightPattern = useMemo(() => {
    const tokens = [...new Set(query.trim().split(/\s+/).filter(Boolean))]
      .sort((a, b) => b.length - a.length)
      .map(escapeRegExp);
    return tokens.length > 0 ? new RegExp(`(${tokens.join("|")})`, "gi") : null;
  }, [query]);

  const start = Math.floor(index / pageSize) * pageSize;
  const page = hits.slice(start, start + pageSize);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    document.getElementById(`hit-${hits[index]?.appId}`)?.scrollIntoView({ block: "nearest" });
  }, [hits, index]);

  function choose(hit: SearchHit) {
    trackVisit(hit.appId);
    openTarget(hit.launchUrl, hit.openInNewTab);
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
          placeholder="搜索项目名称、别名、拼音、描述或域名…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelected(0);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "PageDown" || event.key === "PageUp") {
              event.preventDefault();
              setSelected(Math.max(0, Math.min(hits.length - 1, index + (event.key === "PageDown" ? pageSize : -pageSize))));
            } else if (event.key === "ArrowDown") {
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
        {query ? (
          <button
            type="button"
            className="link-subtle command-clear"
            onClick={() => {
              setQuery("");
              setSelected(0);
              inputRef.current?.focus();
            }}
          >
            清空
          </button>
        ) : null}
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
              <span>没有找到与「{query.trim()}」匹配的项目</span>
            )}
          </div>
        ) : null}
        {page.map((hit, hitIndex) => {
          const isSelected = start + hitIndex === index;
          const sso = appSsoLabel(hit);
          const probe = data.settings.showHealthStatus ? statuses.get(hit.appId) : undefined;
          return (
            <button
              key={hit.appId}
              id={`hit-${hit.appId}`}
              type="button"
              role="option"
              aria-posinset={start + hitIndex + 1}
              aria-setsize={hits.length}
              aria-selected={isSelected}
              className="command-row"
              onMouseMove={() => setSelected(start + hitIndex)}
              onClick={(event) => {
                if ((event.target as HTMLElement).closest("[data-sso]")) return;
                choose(hit);
              }}
            >
              <span className="command-primary">
                <span className="command-icon-box" aria-hidden="true">
                  <AppIcon app={hit} size={18} />
                </span>
                <span className="command-text">
                  <span className="command-title-line">
                    <span className="command-name">
                      <HighlightText text={hit.name} pattern={highlightPattern} />
                    </span>
                    <span className="command-group">
                      <HighlightText text={hit.groupName} pattern={highlightPattern} />
                    </span>
                  </span>
                  {hit.description ? (
                    <span className="command-desc">
                      <HighlightText text={hit.description} pattern={highlightPattern} />
                    </span>
                  ) : null}
                </span>
              </span>
              <span className="command-meta">
                {probe ? (
                  <span className={`dot ${probeTone(probe)}`} title={probeTitle(probe)} />
                ) : null}
                {sso ? (
                  <span
                    className="badge-pass"
                    data-sso="true"
                    title="查看接入说明"
                    onClick={(event) => {
                      event.stopPropagation();
                      onClose();
                      router.push(`/oidc?app=${encodeURIComponent(hit.appId)}`);
                    }}
                  >
                    {sso}
                  </span>
                ) : null}
                <span className="command-host">
                  <HighlightText text={hit.host} pattern={highlightPattern} />
                </span>
                <span className="command-enter" aria-hidden="true">
                  {hit.openInNewTab ? <ArrowUpRight size={13} /> : <CornerDownLeft size={13} />}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <div className="command-foot">
        {hits.length > pageSize ? (
          <div className="actions">
            <button type="button" className="text-btn" disabled={!start} onClick={() => setSelected(start - pageSize)}>上一页</button>
            <button type="button" className="text-btn" disabled={start + pageSize >= hits.length} onClick={() => setSelected(start + pageSize)}>下一页</button>
          </div>
        ) : <span>↑↓ 选择 · 回车打开 · Esc 关闭</span>}
        <span aria-live="polite">{hits.length > pageSize && `${start + 1}–${start + page.length} · `}{hits.length}/{totalApps}</span>
      </div>
    </Modal>
  );
}
