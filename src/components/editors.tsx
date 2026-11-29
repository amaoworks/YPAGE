"use client";

import { useEffect, useState } from "react";
import type { App } from "@/lib/db/schema";
import { apiSend } from "@/lib/client/api";
import type { PortalGroup } from "@/lib/portal-types";
import { isHttpUrl, toIconName } from "@/lib/view";
import { AppIcon, isKnownLucideIcon } from "@/components/app-icon";
import { ConnectSnippet } from "@/components/connect-snippet";
import { Field } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Switch } from "@/components/ui/switch";
import { usePortal } from "@/components/portal-context";

export function GroupEditor({
  group,
  onClose,
  onDelete,
}: {
  group: PortalGroup | null;
  onClose: () => void;
  onDelete: (group: PortalGroup) => void;
}) {
  const { refresh, notify } = usePortal();
  const initialName = group?.name ?? "";
  const initialDescription = group?.description ?? "";
  const initialIcon = group?.icon ?? "";

  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState(initialDescription);
  const [icon, setIcon] = useState(initialIcon);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const dirty = name !== initialName || description !== initialDescription || icon !== initialIcon;

  function requestClose() {
    if (saving) return;
    if (dirty && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  }

  async function save() {
    const payload = { name: name.trim(), description: description.trim(), icon: icon.trim() };
    if (!payload.name) {
      setError("名称不能为空");
      return;
    }
    setSaving(true);
    setError("");
    try {
      if (group) await apiSend(`/api/groups/${group.id}`, "PATCH", payload);
      else await apiSend("/api/groups", "POST", payload);
      await refresh();
      notify(group ? "分组已更新" : "分组已创建", { tone: "success" });
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal onClose={requestClose} className="drawer" labelledBy="group-editor-title">
      <div className="drawer-body">
        <div className="drawer-head">
          <h2 id="group-editor-title">{group ? "编辑分组" : "新建分组"}</h2>
          <button type="button" className="text-btn" onClick={requestClose}>关闭</button>
        </div>
        {confirmDiscard ? (
          <div className="discard-banner" role="alert">
            <span>有未保存的更改，确定放弃吗？</span>
            <div className="discard-actions">
              <button type="button" className="text-btn" onClick={() => setConfirmDiscard(false)}>继续编辑</button>
              <button type="button" className="text-btn danger-btn" onClick={onClose}>放弃更改</button>
            </div>
          </div>
        ) : null}
        <form
          className="drawer-form"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <Field label="名称">
            <input
              value={name}
              maxLength={120}
              autoComplete="off"
              onChange={(event) => {
                setName(event.target.value);
                setConfirmDiscard(false);
              }}
            />
          </Field>
          <Field label="描述">
            <textarea
              value={description}
              maxLength={500}
              rows={3}
              onChange={(event) => {
                setDescription(event.target.value);
                setConfirmDiscard(false);
              }}
            />
          </Field>
          <Field label="图标" hint="可选，显示为一个 Emoji 或短符号。">
            <input
              value={icon}
              maxLength={16}
              autoComplete="off"
              placeholder="⌘"
              onChange={(event) => {
                setIcon(event.target.value);
                setConfirmDiscard(false);
              }}
            />
          </Field>
          {error ? <p className="form-error">{error}</p> : null}
          <div className="actions">
            {group ? (
              <button type="button" className="text-btn danger-btn" onClick={() => onDelete(group)}>
                删除
              </button>
            ) : null}
            <button type="button" className="text-btn" onClick={requestClose}>取消</button>
            <button type="submit" className="inv-btn" disabled={saving}>{saving ? "保存中" : "保存"}</button>
          </div>
        </form>
      </div>
    </Modal>
  );
}

export function AppEditor({
  app,
  groupId,
  groups,
  initialUrl,
  onClose,
  onDelete,
}: {
  app: App | null;
  groupId: string;
  groups: PortalGroup[];
  initialUrl?: string;
  onClose: () => void;
  onDelete: (app: App) => void;
}) {
  const { data, refresh, notify } = usePortal();
  const [initial] = useState(() => ({
    groupId: app?.groupId ?? groupId,
    name: app?.name ?? "",
    description: app?.description ?? "",
    url: app?.url ?? initialUrl ?? "https://",
    iconType: (app?.iconType ?? "favicon") as App["iconType"],
    iconValue: app?.iconValue ?? "",
    ssoEnabled: app?.ssoEnabled ?? false,
    healthCheckEnabled: app?.healthCheckEnabled ?? false,
    healthCheckUrl: app?.healthCheckUrl ?? "",
    openInNewTab: app?.openInNewTab ?? true,
  }));
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [fetchingMeta, setFetchingMeta] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [debouncedUrl, setDebouncedUrl] = useState(draft.url);
  const [debouncedIconValue, setDebouncedIconValue] = useState(draft.iconValue);

  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);

  useEffect(() => {
    if (app) return;
    const target = (initialUrl ?? "").trim();
    if (!isHttpUrl(target)) return;
    let cancelled = false;
    void (async () => {
      try {
        const meta = await apiSend<{ title: string; description: string }>(
          `/api/meta?url=${encodeURIComponent(target)}`,
          "GET",
        );
        if (cancelled || (!meta.title && !meta.description)) return;
        setDraft((current) => ({
          ...current,
          name: current.name.trim() ? current.name : meta.title || current.name,
          description: current.description.trim() ? current.description : meta.description || current.description,
        }));
      } catch {
        // The address is still usable if the title cannot be read.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [app, initialUrl]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedUrl(draft.url);
      setDebouncedIconValue(draft.iconValue);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [draft.url, draft.iconValue]);

  const preview = {
    name: draft.name || "预览",
    url: draft.iconType === "favicon" ? debouncedUrl : draft.url,
    iconType: draft.iconType,
    iconValue: draft.iconType === "image" ? debouncedIconValue : draft.iconValue,
  };
  const lucideUnknown =
    draft.iconType === "lucide" && Boolean(draft.iconValue.trim()) && !isKnownLucideIcon(draft.iconValue);
  const iconPlaceholder =
    draft.iconType === "lucide"
      ? "book-open"
      : draft.iconType === "image"
        ? "https://example.com/icon.png"
        : "🚀";
  const iconHint =
    draft.iconType === "lucide"
      ? "输入 Lucide 图标名（如 book-open、terminal、database）"
      : draft.iconType === "image"
        ? "输入公开或可访问的 HTTP/HTTPS 图片地址"
        : "输入单个 Emoji 表情";

  function update<K extends keyof typeof draft>(key: K, value: (typeof draft)[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    setConfirmDiscard(false);
  }

  function requestClose() {
    if (saving) return;
    if (dirty && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  }

  async function identifyMeta(manual = false) {
    const target = draft.url.trim();
    if (!isHttpUrl(target) || fetchingMeta) return;
    setFetchingMeta(true);
    try {
      const meta = await apiSend<{ title: string; description: string }>(
        `/api/meta?url=${encodeURIComponent(target)}`,
        "GET",
      );
      if (meta.title || meta.description) {
        setDraft((current) => ({
          ...current,
          name: current.name.trim() ? current.name : meta.title || current.name,
          description: current.description.trim() ? current.description : meta.description || current.description,
        }));
        if (manual) notify("已自动识别网站信息");
      } else if (manual) {
        notify("未识别到页面标题");
      }
    } catch {
      if (manual) notify("无法获取网站标题", { tone: "error" });
    } finally {
      setFetchingMeta(false);
    }
  }

  async function save() {
    const healthCheckUrl = draft.healthCheckUrl.trim();
    if (!draft.name.trim()) return setError("名称不能为空");
    if (!isHttpUrl(draft.url.trim())) return setError("地址需要是不带账号密码的 HTTP 或 HTTPS URL");
    if (healthCheckUrl && !isHttpUrl(healthCheckUrl)) return setError("探测地址需要是 HTTP 或 HTTPS URL");
    if (draft.iconType === "image" && !isHttpUrl(draft.iconValue.trim())) return setError("图片图标需要是 HTTP 或 HTTPS URL");
    const payload = {
      groupId: draft.groupId,
      name: draft.name.trim(),
      description: draft.description.trim(),
      url: draft.url.trim(),
      iconType: draft.iconType,
      iconValue: draft.iconValue.trim(),
      ssoEnabled: draft.ssoEnabled,
      healthCheckEnabled: draft.healthCheckEnabled,
      healthCheckUrl: healthCheckUrl || null,
      openInNewTab: draft.openInNewTab,
    };
    setSaving(true);
    setError("");
    try {
      if (app) await apiSend(`/api/apps/${app.id}`, "PATCH", payload);
      else await apiSend("/api/apps", "POST", payload);
      await refresh();
      notify(app ? "项目已更新" : "项目已创建", { tone: "success" });
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal onClose={requestClose} className="drawer" labelledBy="app-editor-title">
      <div className="drawer-body">
        <div className="drawer-head">
          <h2 id="app-editor-title">{app ? "编辑项目" : "新建项目"}</h2>
          <button type="button" className="text-btn" onClick={requestClose}>关闭</button>
        </div>
        {confirmDiscard ? (
          <div className="discard-banner" role="alert">
            <span>有未保存的更改，确定放弃吗？</span>
            <div className="discard-actions">
              <button type="button" className="text-btn" onClick={() => setConfirmDiscard(false)}>继续编辑</button>
              <button type="button" className="text-btn danger-btn" onClick={onClose}>放弃更改</button>
            </div>
          </div>
        ) : null}
        <form
          className="drawer-form"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <Field label="分组">
            <select value={draft.groupId} onChange={(event) => update("groupId", event.target.value)}>
              {groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
            </select>
          </Field>
          <Field label="地址 URL" hint="填写完整地址后可自动识别页面标题。">
            <div className="input-with-btn">
              <input
                value={draft.url}
                maxLength={2048}
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                placeholder="https://app.example.com"
                onChange={(event) => update("url", event.target.value)}
                onBlur={() => {
                  if (!app && !draft.name.trim() && isHttpUrl(draft.url.trim())) {
                    void identifyMeta(false);
                  }
                }}
              />
              <button
                type="button"
                className="text-btn"
                disabled={fetchingMeta || !isHttpUrl(draft.url.trim())}
                onClick={() => void identifyMeta(true)}
              >
                {fetchingMeta ? "识别中…" : "识别标题"}
              </button>
            </div>
          </Field>
          <Field label="名称">
            <input value={draft.name} maxLength={120} autoComplete="off" onChange={(event) => update("name", event.target.value)} />
          </Field>
          <Field label="描述">
            <textarea value={draft.description} maxLength={500} rows={3} onChange={(event) => update("description", event.target.value)} />
          </Field>
          <Field label="图标类型">
            <select value={draft.iconType} onChange={(event) => update("iconType", event.target.value as App["iconType"])}>
              <option value="favicon">自动 Favicon</option>
              <option value="lucide">Lucide 图标</option>
              <option value="image">图片 URL</option>
              <option value="emoji">Emoji</option>
            </select>
          </Field>
          {draft.iconType !== "favicon" ? (
            <Field label="图标值" hint={iconHint}>
              <input
                value={draft.iconValue}
                maxLength={2048}
                autoComplete="off"
                spellCheck={false}
                placeholder={iconPlaceholder}
                onChange={(event) => update("iconValue", event.target.value)}
              />
            </Field>
          ) : null}
          <div className="icon-preview">
            <AppIcon app={preview} />
            <span>
              {lucideUnknown
                ? `未找到图标「${toIconName(draft.iconValue) || draft.iconValue.trim()}」`
                : draft.iconType === "lucide" && draft.iconValue.trim()
                  ? `图标预览 · ${toIconName(draft.iconValue)}`
                  : "图标预览"}
            </span>
          </div>
          <label className="switch-row">
            <span>新窗口打开</span>
            <Switch checked={draft.openInNewTab} label="新窗口打开" onChange={(checked) => update("openInNewTab", checked)} />
          </label>
          <label className="switch-row">
            <span>使用 {data.oidc.brandName}</span>
            <Switch checked={draft.ssoEnabled} label={`使用 ${data.oidc.brandName}`} onChange={(checked) => update("ssoEnabled", checked)} />
          </label>
          {draft.ssoEnabled ? (
            <ConnectSnippet
              oidc={data.oidc}
              name={draft.name}
              url={draft.url}
              alreadyRegistered={Boolean(app?.ssoEnabled)}
              showGuideLink
              appId={app?.id}
            />
          ) : null}
          <label className="switch-row">
            <span>健康检查</span>
            <Switch checked={draft.healthCheckEnabled} label="健康检查" onChange={(checked) => update("healthCheckEnabled", checked)} />
          </label>
          {draft.healthCheckEnabled ? (
            <Field label="探测 URL" hint="留空则直接探测项目地址。">
              <input
                value={draft.healthCheckUrl}
                maxLength={2048}
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                placeholder="可选，例如 https://app.example.com/health"
                onChange={(event) => update("healthCheckUrl", event.target.value)}
              />
            </Field>
          ) : null}
          {error ? <p className="form-error">{error}</p> : null}
          <div className="actions">
            {app ? <button type="button" className="text-btn danger-btn" onClick={() => onDelete(app)}>删除</button> : null}
            <button type="button" className="text-btn" onClick={requestClose}>取消</button>
            <button type="submit" className="inv-btn" disabled={saving}>{saving ? "保存中" : "保存"}</button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
