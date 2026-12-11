"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Sparkles, X } from "lucide-react";
import type { App } from "@/lib/db/schema";
import { apiSend } from "@/lib/client/api";
import type { PortalGroup } from "@/lib/portal-types";
import { appSsoLabel, isHttpUrl, suggestCallbackUrl, toIconName } from "@/lib/view";
import { AppIcon, isKnownLucideIcon } from "@/components/app-icon";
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
    <Modal onClose={requestClose} className="editor-modal editor-modal-sm" labelledBy="group-editor-title">
      <form
        className="modal-shell"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="modal-head">
          <div>
            <h2 id="group-editor-title">{group ? "编辑分组" : "新建分组"}</h2>
            <p className="modal-sub">按项目、环境或用途整理导航卡片</p>
          </div>
          <button type="button" className="icon-btn" aria-label="关闭" onClick={requestClose}>
            <X size={15} strokeWidth={1.8} />
          </button>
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
        <div className="modal-body">
          <div className="modal-grid-icon">
            <Field label="分组名称">
              <input
                value={name}
                maxLength={120}
                autoComplete="off"
                autoFocus
                placeholder="例如：自建服务"
                onChange={(event) => {
                  setName(event.target.value);
                  setConfirmDiscard(false);
                }}
              />
            </Field>
            <Field label="图标" hint="可选 Emoji">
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
          </div>
          <Field label="简介（可选）">
            <textarea
              value={description}
              maxLength={500}
              rows={2}
              placeholder="简短说明这个分组包含哪些服务"
              onChange={(event) => {
                setDescription(event.target.value);
                setConfirmDiscard(false);
              }}
            />
          </Field>
          {error ? <p className="form-error">{error}</p> : null}
        </div>
        <div className="modal-foot">
          {group ? (
            <button type="button" className="text-btn danger-btn" onClick={() => onDelete(group)}>
              删除分组
            </button>
          ) : <span />}
          <div className="actions">
            <button type="button" className="text-btn" onClick={requestClose}>取消</button>
            <button type="submit" className="inv-btn" disabled={saving}>{saving ? "保存中…" : group ? "保存修改" : "创建分组"}</button>
          </div>
        </div>
      </form>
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
  const router = useRouter();
  const options = data.connectionOptions;
  const [initial] = useState(() => ({
    groupId: app?.groupId ?? groupId,
    name: app?.name ?? "",
    description: app?.description ?? "",
    url: app?.url ?? initialUrl ?? "https://",
    iconType: (app?.iconType ?? "favicon") as App["iconType"],
    iconValue: app?.iconValue ?? "",
    oidcSelection: app?.oidcClientId ?? (app?.ssoEnabled ? "legacy" : ""),
    callback: "",
    allowedGroupIds: app?.allowedGroupIds ?? null,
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
      ? "Lucide 图标名（如 terminal、database）"
      : draft.iconType === "image"
        ? "可访问的 HTTP/HTTPS 图片地址"
        : "单个 Emoji 表情";

  function update<K extends keyof typeof draft>(key: K, value: (typeof draft)[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    setConfirmDiscard(false);
  }

  function selectClient(value: string) {
    const client = options?.clients.find(({ clientId }) => clientId === value);
    setDraft((current) => ({
      ...current,
      oidcSelection: value,
      allowedGroupIds: current.allowedGroupIds ?? client?.allowedGroupIds ?? null,
    }));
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
    const selection = draft.oidcSelection;
    const callback = draft.callback.trim() || suggestCallbackUrl(draft.url.trim());
    if (selection === "new" && !isHttpUrl(callback)) return setError("回调地址需要是 HTTP 或 HTTPS URL");
    const changedClient = selection !== initial.oidcSelection;
    const payload = {
      groupId: draft.groupId,
      name: draft.name.trim(),
      description: draft.description.trim(),
      url: draft.url.trim(),
      iconType: draft.iconType,
      iconValue: draft.iconValue.trim(),
      healthCheckEnabled: draft.healthCheckEnabled,
      healthCheckUrl: healthCheckUrl || null,
      openInNewTab: draft.openInNewTab,
      ...(options && {
        allowedGroupIds: draft.allowedGroupIds,
        ...(selection === "new" ? { newOidcClient: { name: draft.name.trim(), redirectUris: [callback] } } :
          changedClient && selection !== "legacy" ? { oidcClientId: selection || null } : {}),
      }),
    };
    setSaving(true);
    setError("");
    try {
      const saved = app
        ? await apiSend<App>(`/api/apps/${app.id}`, "PATCH", payload)
        : await apiSend<App>("/api/apps", "POST", payload);
      await refresh().catch(() => undefined);
      const connect = () => router.push(`/oidc?app=${encodeURIComponent(saved.id)}`);
      notify(app ? "项目已更新" : "项目已创建", {
        tone: "success",
        action: changedClient && saved.oidcClientId ? { label: "查看接入配置", onClick: connect } : undefined,
      });
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal onClose={requestClose} className="editor-modal" labelledBy="app-editor-title">
      <form
        className="modal-shell"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="modal-head">
          <div>
            <h2 id="app-editor-title">{app ? "编辑项目" : "添加项目"}</h2>
            <p className="modal-sub">填写网址即可自动识别标题与图标，支持配置单点登录与健康检查</p>
          </div>
          <button type="button" className="icon-btn" aria-label="关闭" onClick={requestClose}>
            <X size={15} strokeWidth={1.8} />
          </button>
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
        <div className="modal-body">
          <Field label="访问地址 URL" hint="粘贴完整 HTTP/HTTPS 网址，失焦或点击按钮可自动识别标题。">
            <div className="input-with-btn">
              <input
                value={draft.url}
                maxLength={2048}
                inputMode="url"
                autoComplete="off"
                autoFocus={!app}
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
                <Sparkles size={13} strokeWidth={1.8} aria-hidden="true" />
                {fetchingMeta ? "识别中…" : "识别标题"}
              </button>
            </div>
          </Field>

          <div className="modal-grid-2">
            <Field label="项目名称">
              <input
                value={draft.name}
                maxLength={120}
                autoComplete="off"
                placeholder="例如：个人知识库"
                onChange={(event) => update("name", event.target.value)}
              />
            </Field>
            <Field label="所属分组">
              <select value={draft.groupId} onChange={(event) => update("groupId", event.target.value)}>
                {groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
              </select>
            </Field>
          </div>

          <Field label="描述（可选）">
            <textarea
              value={draft.description}
              maxLength={500}
              rows={2}
              placeholder="一句话介绍服务用途，也会参与搜索"
              onChange={(event) => update("description", event.target.value)}
            />
          </Field>

          <div className="modal-grid-2">
            <Field label="图标来源">
              <select value={draft.iconType} onChange={(event) => update("iconType", event.target.value as App["iconType"])}>
                <option value="favicon">自动获取 Favicon</option>
                <option value="lucide">Lucide 矢量图标</option>
                <option value="image">自定义图片 URL</option>
                <option value="emoji">Emoji 表情</option>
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
            ) : (
              <div className="field">
                <span>实时预览</span>
                <div className="icon-preview">
                  <AppIcon app={preview} />
                  <span>自动解析站点图标</span>
                </div>
              </div>
            )}
          </div>

          {draft.iconType !== "favicon" ? (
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
          ) : null}

          <div className="option-stack">
            <label className="option-row">
              <div>
                <strong>新窗口打开</strong>
                <span>点击卡片时在浏览器新标签页打开</span>
              </div>
              <Switch checked={draft.openInNewTab} label="新窗口打开" onChange={(checked) => update("openInNewTab", checked)} />
            </label>
            <label className="option-row">
              <div>
                <strong>在线健康检查</strong>
                <span>服务端定期探测可访问性并在卡片显示延迟</span>
              </div>
              <Switch checked={draft.healthCheckEnabled} label="健康检查" onChange={(checked) => update("healthCheckEnabled", checked)} />
            </label>
            {draft.healthCheckEnabled ? (
              <div className="option-sub">
                <Field label="自定义探测 URL（可选）" hint="留空则直接探测上面的访问地址。">
                  <input
                    value={draft.healthCheckUrl}
                    maxLength={2048}
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="https://app.example.com/health"
                    onChange={(event) => update("healthCheckUrl", event.target.value)}
                  />
                </Field>
              </div>
            ) : null}
          </div>

          {options ? (
            <>
              <Field label={`${data.oidc.brandName} 客户端`}>
                <select value={draft.oidcSelection} onChange={(event) => selectClient(event.target.value)}>
                  <option value="">未绑定</option>
                  {initial.oidcSelection === "legacy" ? <option value="legacy">待绑定（旧标记）</option> : null}
                  {options.clients.filter((client) => !client.appId || client.appId === app?.id).map((client) => (
                    <option key={client.clientId} value={client.clientId}>{client.name}</option>
                  ))}
                  <option value="new">新建并绑定客户端</option>
                </select>
              </Field>
              {draft.oidcSelection === "new" ? (
                <Field label="回调地址" hint="填写业务应用实际使用的回调地址。留空使用下方建议值。">
                  <input
                    value={draft.callback}
                    maxLength={2048}
                    inputMode="url"
                    spellCheck={false}
                    placeholder={suggestCallbackUrl(draft.url.trim()) || "https://app.example.com/api/auth/callback"}
                    onChange={(event) => update("callback", event.target.value)}
                  />
                </Field>
              ) : null}
              {app?.oidcClientId && draft.oidcSelection === app.oidcClientId ? (
                <div className="section-actions">
                  <span className="badge-pass">{appSsoLabel(app)}</span>
                  <a className="text-btn" href={`/oidc?app=${encodeURIComponent(app.id)}`} target="_blank" rel="noopener noreferrer">
                    查看接入配置 ↗
                  </a>
                </div>
              ) : null}
              <Field label="应用访问范围" hint={`同时应用于导航卡片和绑定客户端的 ${data.oidc.brandName} 登录。`}>
                <select
                  value={draft.allowedGroupIds === null ? "all" : "groups"}
                  onChange={(event) => update("allowedGroupIds", event.target.value === "all" ? null : [])}
                >
                  <option value="all">所有登录用户</option>
                  <option value="groups">指定用户组和初始化管理员</option>
                </select>
              </Field>
              {draft.allowedGroupIds !== null ? (
                <div className="group-choices" role="group" aria-label="允许访问的用户组">
                  {options.groups.map((group) => (
                    <label className="group-choice" key={group.id}>
                      <input
                        type="checkbox"
                        checked={draft.allowedGroupIds?.includes(group.id) ?? false}
                        onChange={(event) => {
                          const selected = draft.allowedGroupIds ?? [];
                          update("allowedGroupIds", event.target.checked
                            ? [...selected, group.id]
                            : selected.filter((id) => id !== group.id));
                        }}
                      />
                      <span>{group.name}</span>
                    </label>
                  ))}
                  {draft.allowedGroupIds.length === 0 ? <small className="hint">当前仅初始化管理员可访问</small> : null}
                </div>
              ) : null}
            </>
          ) : null}

          {error ? <p className="form-error">{error}</p> : null}
        </div>
        <div className="modal-foot">
          {app ? (
            <button type="button" className="text-btn danger-btn" onClick={() => onDelete(app)}>
              删除项目
            </button>
          ) : <span />}
          <div className="actions">
            <button type="button" className="text-btn" onClick={requestClose}>取消</button>
            <button type="submit" className="inv-btn" disabled={saving}>{saving ? "保存中…" : app ? "保存修改" : "添加项目"}</button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
