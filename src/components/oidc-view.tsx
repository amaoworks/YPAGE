"use client";

import { useMemo, useState, useEffect, useRef, type FormEvent, type KeyboardEvent } from "react";
import {
  Check,
  ChevronDown,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { ConfirmDialog, type ConfirmState } from "@/components/admin/confirm-dialog";
import { usePortal } from "@/components/portal-context";
import { ActionMenu, type ActionMenuItem } from "@/components/ui/action-menu";
import { Field } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Switch } from "@/components/ui/switch";
import { apiSend, copyText } from "@/lib/client/api";
import { oidcRoutes } from "@/lib/oidc/paths";
import type { ClientSummary, PublicOidc } from "@/lib/portal-types";
import { buildSnippet, type SnippetTab } from "@/lib/oidc/snippets";
import { CallbackSelect } from "@/components/ui/callback-select";
import { type CallbackPreset, isHttpUrl, suggestCallbackUrl } from "@/lib/view";

const clientsPath = "/api/oidc/clients";
type ClientInput = Pick<
  ClientSummary,
  "name" | "redirectUris" | "postLogoutRedirectUris" | "skipConsent" | "tokenEndpointAuthMethod"
>;

const scopeGuide = [
  { key: "openid", name: "身份识别（必选）", desc: "验证登录身份并返回用户唯一标识 sub" },
  { key: "profile", name: "基础资料", desc: "读取用户名（preferred_username）与显示名" },
  { key: "email", name: "电子邮箱", desc: "读取账号绑定的邮箱地址" },
  { key: "groups", name: "用户组", desc: "读取所属用户组，便于在业务应用内区分权限" },
  { key: "offline_access", name: "按需 · 离线续期", desc: "签发 Refresh Token，需额外请求并确认授权" },
];

const snippetTabs: { id: SnippetTab; label: string }[] = [
  { id: "env", label: ".env" },
  { id: "authjs", label: "Auth.js" },
  { id: "node", label: "Node.js" },
  { id: "python", label: "FastAPI" },
  { id: "proxy", label: "oauth2-proxy" },
];

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" });
}

export function OidcView({ clients, initialAppId }: { clients: ClientSummary[] | null; initialAppId?: string }) {
  const { data, notify, refresh } = usePortal();
  const apps = useMemo(
    () => data.groups.flatMap((group) => group.apps.map((app) => ({ ...app, groupName: group.name }))),
    [data.groups],
  );
  const initialApp = useMemo(() => apps.find((app) => app.id === initialAppId), [apps, initialAppId]);
  const initialClient = clients?.find((client) => client.clientId === initialApp?.oidcClientId);

  const [registered, setRegistered] = useState(clients ?? []);
  const [editorState, setEditorState] = useState<{ mode: "create"; appId?: string } | { mode: "edit"; client: ClientSummary } | null>(
    () => (clients && initialApp && !initialApp.oidcClientId ? { mode: "create", appId: initialApp.id } : null),
  );
  const [credentials, setCredentials] = useState<ClientSummary | null>(initialClient ?? null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [copiedKey, setCopiedKey] = useState("");
  const [guideTab, setGuideTab] = useState<SnippetTab>("env");

  const issuer = data.oidc.issuer;
  const manualEndpoints: { key: string; label: string; path: string; url: string | null }[] = [
    { key: "authorization", label: "授权端点 (Authorization)", path: oidcRoutes.authorization, url: issuer ? `${issuer}${oidcRoutes.authorization}` : null },
    { key: "token", label: "令牌端点 (Token)", path: oidcRoutes.token, url: issuer ? `${issuer}${oidcRoutes.token}` : null },
    { key: "userinfo", label: "用户信息 (Userinfo)", path: oidcRoutes.userinfo, url: issuer ? `${issuer}${oidcRoutes.userinfo}` : null },
    { key: "jwks", label: "签名公钥 (JWKS)", path: oidcRoutes.jwks, url: issuer ? `${issuer}${oidcRoutes.jwks}` : null },
    { key: "revocation", label: "令牌撤销 (Revocation)", path: oidcRoutes.revocation, url: issuer ? `${issuer}${oidcRoutes.revocation}` : null },
    { key: "end_session", label: "统一登出 (End Session)", path: oidcRoutes.end_session, url: issuer ? `${issuer}${oidcRoutes.end_session}` : null },
  ];

  async function copy(key: string, value: string, label?: string) {
    try {
      await copyText(value);
      setCopiedKey(key);
      if (label) notify(`已复制 ${label}`);
      window.setTimeout(() => setCopiedKey((current) => (current === key ? "" : current)), 1500);
    } catch (error) {
      notify(error instanceof Error ? error.message : "复制失败", { tone: "error" });
    }
  }

  async function createClient(input: ClientInput, appId?: string) {
    const { client: created } = await apiSend<{ client: ClientSummary }>(clientsPath, "POST", { ...input, appId });
    setRegistered((items) => [created, ...items]);
    setEditorState(null);
    setCredentials(created);
    await refresh().catch(() => undefined);
    notify(`客户端「${created.name}」已注册`, { tone: "success" });
  }

  async function updateClient(client: ClientSummary, input: ClientInput) {
    const { client: updated } = await apiSend<{ client: ClientSummary }>(`${clientsPath}/${client.clientId}`, "PUT", input);
    setRegistered((items) => items.map((item) => (item.clientId === updated.clientId ? updated : item)));
    setCredentials((current) => (current?.clientId === updated.clientId ? updated : current));
    setEditorState(null);
    await refresh().catch(() => undefined);
    notify(`客户端「${updated.name}」已更新`, { tone: "success" });
  }

  function askRotate(client: ClientSummary) {
    setConfirm({
      title: "轮换客户端密钥",
      body: `「${client.name}」的旧密钥、已有授权与令牌会立即失效，轮换后请及时更新业务应用配置。`,
      label: "确认轮换",
      async run() {
        const { client: rotated } = await apiSend<{ client: ClientSummary }>(`${clientsPath}/${client.clientId}/secret`, "POST");
        setRegistered((items) => items.map((item) => (item.clientId === rotated.clientId ? rotated : item)));
        setCredentials(rotated);
        await refresh().catch(() => undefined);
        notify(`已生成「${rotated.name}」的新密钥`, { tone: "success" });
      },
    });
  }

  function askDelete(client: ClientSummary) {
    setConfirm({
      title: "删除客户端",
      body: `确定删除「${client.name}」？该客户端的全部授权和令牌会被立即撤销，业务应用将无法继续使用 ${data.oidc.brandName} 登录。`,
      label: "删除客户端",
      danger: true,
      async run() {
        await apiSend(`${clientsPath}/${client.clientId}`, "DELETE");
        setRegistered((items) => items.filter((item) => item.clientId !== client.clientId));
        setCredentials((current) => (current?.clientId === client.clientId ? null : current));
        await refresh().catch(() => undefined);
        notify(`已删除客户端「${client.name}」`);
      },
    });
  }

  return (
    <div className="page">
      <section className="panel oidc-shell">
        <div className="panel-head">
          <div>
            <div className="hero-eyebrow">
              <span className="hero-eyebrow-dot" aria-hidden="true" />
              <span>OPENID CONNECT</span>
              <span aria-hidden="true">·</span>
              <span>IDENTITY PROVIDER</span>
            </div>
            <h1>{data.oidc.brandName} 单点登录接入</h1>
            <p className="kicker">
              标准 OIDC 身份认证中心，让不同域名下的自部署应用复用同一套账号与登录会话。
            </p>
          </div>
          {clients ? (
            <div className="h-controls">
              <button
                type="button"
                className="inv-btn"
                onClick={() => setEditorState({ mode: "create" })}
              >
                <Plus size={14} strokeWidth={2} aria-hidden="true" />
                注册客户端
              </button>
            </div>
          ) : null}
        </div>

        {/* Provider Endpoints & Scope Guide */}
        <div className="oidc-provider-card">
          <div className="oidc-section-head">
            <div>
              <h2>认证服务地址</h2>
              <p className="kicker">大多数支持 OIDC 自动发现的应用只需填写 Issuer 或 Discovery 地址。</p>
            </div>
            <span className="tag-mono">
              <span className={`dot ${issuer ? "online" : ""}`} />
              {issuer ? "已启用" : "本地预览模式"}
            </span>
          </div>

          <div className="oidc-kv-grid">
            <div className="oidc-kv-item">
              <div className="oidc-kv-meta">
                <span className="oidc-kv-label">Issuer（签发地址）</span>
                <span className="oidc-kv-hint">认证中心根域名</span>
              </div>
              <div className="oidc-kv-val-row">
                <code className="oidc-kv-val">{issuer ?? "未配置（启用 HTTPS 托管模式后自动生成）"}</code>
                {issuer ? (
                  <CopyButton copied={copiedKey === "issuer"} onClick={() => void copy("issuer", issuer)} />
                ) : null}
              </div>
            </div>

            <div className="oidc-kv-item">
              <div className="oidc-kv-meta">
                <span className="oidc-kv-label">Discovery（自动发现）</span>
                <span className="oidc-kv-hint">标准 OIDC 元数据 JSON</span>
              </div>
              <div className="oidc-kv-val-row">
                <code className="oidc-kv-val">{data.oidc.discoveryUrl ?? "未配置"}</code>
                {data.oidc.discoveryUrl ? (
                  <CopyButton copied={copiedKey === "discovery"} onClick={() => void copy("discovery", data.oidc.discoveryUrl!)} />
                ) : null}
              </div>
            </div>
          </div>

          {/* Scope Explainer */}
          <div className="oidc-scope-box">
            <div className="oidc-scope-head">
              <div>
                <div className="oidc-kv-label">Scope（权限范围）</div>
                <p className="oidc-kv-hint">
                  定义业务应用登录时要向 {data.oidc.brandName} 申请读取的用户信息，直接复制到目标应用的 Scope 配置中：
                </p>
              </div>
              <div className="oidc-scope-copy">
                <code className="oidc-scope-raw">{data.oidc.scope}</code>
                <CopyButton copied={copiedKey === "scope"} onClick={() => void copy("scope", data.oidc.scope)} />
              </div>
            </div>
            <div className="oidc-scope-grid">
              {scopeGuide.map((item) => (
                <div key={item.key} className="oidc-scope-chip">
                  <div className="oidc-scope-chip-top">
                    <code>{item.key}</code>
                    <span>{item.name}</span>
                  </div>
                  <p>{item.desc}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Collapsible Manual Endpoints (inspired by Pocket ID) */}
          <details className="oidc-more-endpoints">
            <summary>
              <ChevronDown size={14} strokeWidth={1.8} aria-hidden="true" />
              <span>查看完整手动端点（适用于不支持自动发现的应用）</span>
            </summary>
            <dl className="endpoint-list">
              {manualEndpoints.map((ep) => (
                <div key={ep.key} className="endpoint oidc-manual-row">
                  <dt>{ep.label}</dt>
                  <dd>{ep.url ?? `<issuer>${ep.path}`}</dd>
                  {ep.url ? (
                    <CopyButton copied={copiedKey === ep.key} onClick={() => void copy(ep.key, ep.url!)} />
                  ) : null}
                </div>
              ))}
            </dl>
          </details>
        </div>

        {/* Registered OIDC Clients (Owner view) */}
        {clients ? (
          <div className="oidc-clients-section">
            <div className="oidc-section-head">
              <div>
                <h2>已注册客户端</h2>
                <p className="kicker">每个接入 {data.oidc.brandName} 的业务应用对应一组独立的 Client ID 与密钥，注册后立即生效。</p>
              </div>
              <span className="group-count">{registered.length} 个客户端</span>
            </div>

            {registered.length === 0 ? (
              <div className="oidc-empty-card">
                <span className="oidc-empty-icon" aria-hidden="true">
                  <ShieldCheck size={22} strokeWidth={1.8} />
                </span>
                <h3>还没有接入任何业务应用</h3>
                <p>注册一个客户端并填写回调地址，随后即可一键复制环境变量或框架配置代码完成 SSO 对接。</p>
                <button type="button" className="inv-btn" onClick={() => setEditorState({ mode: "create" })}>
                  <Plus size={14} strokeWidth={2} aria-hidden="true" />
                  注册第一个客户端
                </button>
              </div>
            ) : (
              <div className="oidc-client-cards">
                {registered.map((client) => {
                  const app = apps.find((item) => item.oidcClientId === client.clientId);
                  const accessGroups = data.connectionOptions?.groups.filter((group) => client.allowedGroupIds?.includes(group.id)) ?? [];
                  const menuItems: ActionMenuItem[] = [
                    {
                      key: "creds",
                      label: "查看接入配置",
                      icon: <Terminal size={13} strokeWidth={1.8} />,
                      onSelect: () => setCredentials(client),
                    },
                    {
                      key: "edit",
                      label: "编辑客户端",
                      icon: <Pencil size={13} strokeWidth={1.8} />,
                      onSelect: () => setEditorState({ mode: "edit", client }),
                    },
                    {
                      key: "rotate",
                      label: "轮换客户端密钥",
                      icon: <RefreshCw size={13} strokeWidth={1.8} />,
                      dividerBefore: true,
                      onSelect: () => askRotate(client),
                    },
                    {
                      key: "delete",
                      label: "删除客户端",
                      icon: <Trash2 size={13} strokeWidth={1.8} />,
                      danger: true,
                      dividerBefore: true,
                      onSelect: () => askDelete(client),
                    },
                  ];
                  const initialChar = (client.name.trim()[0] || "A").toUpperCase();
                  const isHighlighted = initialClient?.clientId === client.clientId;
                  return (
                    <article
                      key={client.clientId}
                      className={isHighlighted ? "oidc-client-card is-highlighted" : "oidc-client-card"}
                    >
                      <div className="oidc-client-top">
                        <div className="oidc-client-identity">
                          <span className="oidc-client-avatar" aria-hidden="true">{initialChar}</span>
                          <div className="oidc-client-title-wrap">
                            <div className="oidc-client-title-row">
                              <h3>{client.name}</h3>
                              <span className="tag-mono">
                                <span className={`dot ${client.verifiedAt ? "online" : "degraded"}`} />
                                {client.verifiedAt ? "已验证" : "待验证"}
                              </span>
                              {app ? <span className="tag-mono">导航项目 · {app.name}</span> : null}
                              {client.allowedGroupIds !== null ? (
                                <span className="tag-mono">限 {["初始化管理员", ...accessGroups.map(({ name }) => name)].join("、")}</span>
                              ) : null}
                              <span className={client.skipConsent ? "badge-pass" : "tag-mono"}>
                                {client.skipConsent ? "免确认静默登录" : "首次需确认授权"}
                              </span>
                              <span className="tag-mono">
                                {client.tokenEndpointAuthMethod === "client_secret_basic" ? "Basic 鉴权" : "Post 鉴权"}
                              </span>
                            </div>
                            <div className="oidc-client-id-row">
                              <code>{client.clientId}</code>
                              <button
                                type="button"
                                className="link-subtle"
                                onClick={() => void copy(`cid-${client.clientId}`, client.clientId, "Client ID")}
                              >
                                {copiedKey === `cid-${client.clientId}` ? "已复制" : "复制 ID"}
                              </button>
                              {formatDate(client.createdAt) ? (
                                <span className="oidc-created">创建于 {formatDate(client.createdAt)}</span>
                              ) : null}
                            </div>
                          </div>
                        </div>
                        <div className="oidc-client-actions">
                          <button type="button" className="text-btn" onClick={() => setCredentials(client)}>
                            <KeyRound size={13} strokeWidth={1.8} aria-hidden="true" />
                            接入配置
                          </button>
                          <button
                            type="button"
                            className="text-btn"
                            onClick={() => setEditorState({ mode: "edit", client })}
                          >
                            编辑
                          </button>
                          <ActionMenu label={`客户端「${client.name}」更多操作`} items={menuItems} />
                        </div>
                      </div>

                      <div className="oidc-uri-strip">
                        <span className="oidc-uri-label">回调地址</span>
                        <div className="oidc-uri-tags">
                          {client.redirectUris.map((uri) => (
                            <code key={uri} className="oidc-uri-tag">{uri}</code>
                          ))}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          /* Non-owner / Local dev reference template */
          <div className="oidc-provider-card">
            <div className="oidc-section-head">
              <div>
                <h2>接入代码参考</h2>
                <p className="kicker">初始化管理员可在「接入配置」中按需查看或复制密钥。</p>
              </div>
              <div className="seg-tabs" role="tablist" aria-label="代码模板">
                {snippetTabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={guideTab === tab.id}
                    className={guideTab === tab.id ? "seg-tab active" : "seg-tab"}
                    onClick={() => setGuideTab(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="code-block">
              <div className="code-head">
                <span>{snippetTabs.find((t) => t.id === guideTab)?.label}</span>
                <CopyButton
                  copied={copiedKey === `guide-${guideTab}`}
                  onClick={() => void copy(`guide-${guideTab}`, buildSnippet(guideTab, data.oidc))}
                />
              </div>
              <pre className="code-mono">{buildSnippet(guideTab, data.oidc)}</pre>
            </div>
          </div>
        )}
      </section>

      {/* Register / Edit Client Modal */}
      {editorState ? (
        <ClientEditorModal
          mode={editorState.mode}
          client={editorState.mode === "edit" ? editorState.client : undefined}
          initialAppId={editorState.mode === "create" ? editorState.appId : undefined}
          apps={apps.filter((app) => !app.oidcClientId)}
          brandName={data.oidc.brandName}
          onClose={() => setEditorState(null)}
          onSubmit={async (input, appId) => {
            if (editorState.mode === "edit") await updateClient(editorState.client, input);
            else await createClient(input, appId);
          }}
        />
      ) : null}

      {/* Credentials & Quickstart Modal */}
      {credentials ? (
        <CredentialsModal
          client={credentials}
          oidc={data.oidc}
          onClose={() => setCredentials(null)}
          onRotate={() => askRotate(credentials)}
          onCopy={(key, val, label) => void copy(key, val, label)}
          copiedKey={copiedKey}
        />
      ) : null}

      {confirm ? (
        <ConfirmDialog
          confirm={confirm}
          onClose={() => setConfirm(null)}
          onError={(message) => notify(message, { tone: "error" })}
        />
      ) : null}
    </div>
  );
}

function CopyButton({ copied, onClick }: { copied: boolean; onClick: () => void }) {
  return (
    <button type="button" className="text-btn oidc-copy-btn" onClick={onClick}>
      {copied ? <Check size={13} strokeWidth={2.2} aria-hidden="true" /> : <Copy size={13} strokeWidth={1.8} aria-hidden="true" />}
      <span>{copied ? "已复制" : "复制"}</span>
    </button>
  );
}

function ClientEditorModal({
  mode,
  client,
  initialAppId,
  apps,
  brandName,
  onClose,
  onSubmit,
}: {
  mode: "create" | "edit";
  client?: ClientSummary;
  initialAppId?: string;
  apps: { id: string; name: string; url: string; groupName: string }[];
  brandName: string;
  onClose: () => void;
  onSubmit: (input: ClientInput, appId?: string) => Promise<void>;
}) {
  const prefillApp = apps.find((a) => a.id === initialAppId);
  const [preset, setPreset] = useState<CallbackPreset>("custom");
  const [selectedAppId, setSelectedAppId] = useState(prefillApp?.id ?? "");
  const [name, setName] = useState(client?.name ?? prefillApp?.name ?? "");
  const [redirectUris, setRedirectUris] = useState<string[]>(() => {
    if (client) return client.redirectUris;
    if (prefillApp) {
      const suggested = suggestCallbackUrl(prefillApp.url);
      return suggested ? [suggested] : [];
    }
    return [];
  });
  const [uriInput, setUriInput] = useState("");
  const [postLogoutText, setPostLogoutText] = useState(client?.postLogoutRedirectUris.join("\n") ?? "");
  const [authMethod, setAuthMethod] = useState<ClientSummary["tokenEndpointAuthMethod"]>(
    client?.tokenEndpointAuthMethod ?? "client_secret_post",
  );
  const [skipConsent, setSkipConsent] = useState(client?.skipConsent ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function applyAppPrefill(appId: string) {
    setSelectedAppId(appId);
    const chosen = apps.find((a) => a.id === appId);
    if (!chosen) return;
    setName(chosen.name);
    const suggested = suggestCallbackUrl(chosen.url, preset);
    if (suggested) setRedirectUris([suggested]);
    setUriInput("");
    setError("");
  }

  function addUri(raw: string) {
    const candidates = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (candidates.length === 0) return;
    for (const candidate of candidates) {
      if (!isHttpUrl(candidate)) {
        setError("回调地址必须是完整的 HTTP 或 HTTPS 地址（例如 https://app.example.com/api/auth/callback）");
        return;
      }
    }
    setRedirectUris((current) => [...new Set([...current, ...candidates])]);
    setUriInput("");
    setError("");
  }

  function handleUriKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      addUri(uriInput);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const pending = uriInput.trim();
    const finalUris = pending ? [...new Set([...redirectUris, pending])] : redirectUris;
    if (!name.trim()) {
      setError("请填写客户端名称");
      return;
    }
    if (finalUris.length === 0) {
      setError("请至少添加一个回调地址（Redirect URI）");
      return;
    }
    for (const uri of finalUris) {
      if (!isHttpUrl(uri)) {
        setError(`回调地址格式不正确：${uri}`);
        return;
      }
    }
    const postLogoutRedirectUris = postLogoutText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    setBusy(true);
    setError("");
    try {
      await onSubmit({
        name: name.trim(),
        redirectUris: finalUris,
        postLogoutRedirectUris,
        tokenEndpointAuthMethod: authMethod,
        skipConsent,
      }, mode === "create" ? selectedAppId || undefined : undefined);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal onClose={() => { if (!busy) onClose(); }} className="editor-modal" labelledBy="oidc-client-modal-title">
      <form className="modal-shell" onSubmit={(event) => void submit(event)}>
        <div className="modal-head">
          <div>
            <h2 id="oidc-client-modal-title">{mode === "edit" ? "编辑 OIDC 客户端" : "注册 OIDC 客户端"}</h2>
            <p className="modal-sub">为自部署应用分配独立的 Client ID 与密钥，接入 {brandName} 单点登录</p>
          </div>
          <button type="button" className="icon-btn" aria-label="关闭" onClick={() => { if (!busy) onClose(); }}>
            <X size={15} strokeWidth={1.8} />
          </button>
        </div>

        <div className="modal-body">
          {mode === "create" && apps.length > 0 ? (
            <Field label="绑定导航项目（可选）">
              <select value={selectedAppId} onChange={(event) => applyAppPrefill(event.target.value)}>
                <option value="">独立注册客户端</option>
                {apps.map((app) => (
                  <option key={app.id} value={app.id}>
                    {app.groupName} / {app.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}

          <Field label="应用名称">
            <input
              value={name}
              maxLength={120}
              required
              autoFocus={mode === "create"}
              placeholder="例如：个人知识库 / Grafana"
              onChange={(event) => setName(event.target.value)}
            />
          </Field>

          {mode === "create" && <CallbackSelect value={preset} onChange={(value) => {
            const app = apps.find((item) => item.id === selectedAppId);
            if (app) setRedirectUris((uris) => uris.map((uri) =>
              uri === suggestCallbackUrl(app.url, preset) ? suggestCallbackUrl(app.url, value) : uri));
            setPreset(value);
            setAuthMethod(value === "proxy" ? "client_secret_basic" : "client_secret_post");
          }} />}
          <Field
            label="回调地址（Redirect URI）"
            hint="登录成功后回跳到业务应用的精确地址，按回车或点添加可登记多个（支持局域网 HTTP）。"
          >
            <div className="input-with-btn">
              <input
                value={uriInput}
                inputMode="url"
                spellCheck={false}
                placeholder={suggestCallbackUrl("https://app.example.com", preset)}
                onChange={(event) => {
                  setUriInput(event.target.value);
                  setError("");
                }}
                onKeyDown={handleUriKeyDown}
              />
              <button type="button" className="text-btn" onClick={() => addUri(uriInput)}>
                添加
              </button>
            </div>
            {redirectUris.length > 0 ? (
              <div className="uri-chip-list">
                {redirectUris.map((uri) => (
                  <span key={uri} className="uri-chip">
                    <code>{uri}</code>
                    <button
                      type="button"
                      aria-label={`移除 ${uri}`}
                      onClick={() => setRedirectUris((items) => items.filter((item) => item !== uri))}
                    >
                      <X size={12} strokeWidth={2} />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
          </Field>

          <div className="option-stack">
            <label className="option-row">
              <div>
                <strong>跳过授权确认页</strong>
                <span>受信任的自建应用可直接静默完成登录，不再提示确认授权</span>
              </div>
              <Switch checked={skipConsent} label="跳过授权确认" onChange={setSkipConsent} />
            </label>
          </div>

          <details open={Boolean(postLogoutText) || authMethod === "client_secret_basic" ? true : undefined}>
            <summary>高级协议选项（认证方式与登出回跳）</summary>
            <div className="oidc-advanced-body">
              <Field
                label="令牌端点验证方式"
                hint="大多数现代框架使用 client_secret_post；oauth2-proxy 等部分工具需要 client_secret_basic。"
              >
                <select
                  value={authMethod}
                  onChange={(event) => setAuthMethod(event.target.value as ClientSummary["tokenEndpointAuthMethod"])}
                >
                  <option value="client_secret_post">client_secret_post（推荐）</option>
                  <option value="client_secret_basic">client_secret_basic</option>
                </select>
              </Field>
              <Field label="登出后跳转地址（可选）" hint="每行一个完整地址，用于统一登出后返回业务应用。">
                <textarea
                  value={postLogoutText}
                  rows={2}
                  spellCheck={false}
                  placeholder="https://app.example.com/"
                  onChange={(event) => setPostLogoutText(event.target.value)}
                />
              </Field>
            </div>
          </details>

          {error ? <p className="form-error" role="alert">{error}</p> : null}
        </div>

        <div className="modal-foot">
          <span />
          <div className="actions">
            <button type="button" className="text-btn" disabled={busy} onClick={onClose}>取消</button>
            <button type="submit" className="inv-btn" disabled={busy}>
              {busy ? "正在保存…" : mode === "edit" ? "保存修改" : "注册并生成凭据"}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

function CredentialsModal({
  client,
  oidc,
  copiedKey,
  onCopy,
  onRotate,
  onClose,
}: {
  client: ClientSummary;
  oidc: PublicOidc;
  copiedKey: string;
  onCopy: (key: string, value: string, label?: string) => void;
  onRotate: () => void;
  onClose: () => void;
}) {
  const [secret, setSecret] = useState("");
  const [readError, setReadError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  function hide() {
    request.current?.abort();
    setSecret("");
  }
  async function withSecret(use: (value: string) => void) {
    if (secret) return use(secret);
    request.current?.abort();
    setReadError("");
    const current = new AbortController();
    request.current = current;
    try {
      const result = await apiSend<{ clientSecret: string }>(
        `${clientsPath}/${client.clientId}/secret`, "GET", undefined, undefined, current.signal,
      );
      if (!current.signal.aborted) use(result.clientSecret);
    } catch (error) {
      if (!current.signal.aborted) setReadError(error instanceof Error ? error.message : "无法读取密钥");
    }
  }
  const [activeTab, setActiveTab] = useState<SnippetTab>("env");
  const snippet = buildSnippet(activeTab, oidc, client, secret || "••••••••");

  return (
    <Modal onClose={onClose} className="editor-modal editor-modal-lg" labelledBy="oidc-creds-title">
      <div className="modal-shell">
        <div className="modal-head">
          <div>
            <h2 id="oidc-creds-title">「{client.name}」接入配置</h2>
            <p className="modal-sub">将以下凭据填入业务应用服务端环境变量，切勿把 Client Secret 暴露给浏览器前端</p>
          </div>
          <button type="button" className="icon-btn" aria-label="关闭" onClick={onClose}>
            <X size={15} strokeWidth={1.8} />
          </button>
        </div>

        <div className="modal-body">
          {readError && <p role="alert" className="form-error">{readError}</p>}
          <div className="creds-table">
            <div className="creds-row">
              <span className="creds-key">Client ID</span>
              <code className="creds-val">{client.clientId}</code>
              <CopyButton copied={copiedKey === "modal-cid"} onClick={() => onCopy("modal-cid", client.clientId)} />
            </div>

            <div className="creds-row">
              <span className="creds-key">Client Secret</span>
              <code className="creds-val">
                {secret || "••••••••••••••••••••••••••••••••"}
              </code>
              <div className="creds-btn-group">
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={secret ? "隐藏密钥" : "显示密钥"}
                  title={secret ? "隐藏密钥" : "显示密钥"}
                  onClick={() => secret ? hide() : void withSecret(setSecret)}
                >
                  {secret ? <EyeOff size={14} strokeWidth={1.8} /> : <Eye size={14} strokeWidth={1.8} />}
                </button>
                <CopyButton
                  copied={copiedKey === "modal-secret"}
                  onClick={() => void withSecret((value) => onCopy("modal-secret", value, "密钥"))}
                />
              </div>
            </div>

            {oidc.issuer ? (
              <div className="creds-row">
                <span className="creds-key">Issuer</span>
                <code className="creds-val">{oidc.issuer}</code>
                <CopyButton copied={copiedKey === "modal-issuer"} onClick={() => onCopy("modal-issuer", oidc.issuer!)} />
              </div>
            ) : null}
          </div>

          <div className="creds-snippet-section">
            <div className="oidc-section-head">
              <h3>快速接入模板</h3>
              <div className="seg-tabs" role="tablist" aria-label="选择接入框架">
                {snippetTabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tab.id}
                    className={activeTab === tab.id ? "seg-tab active" : "seg-tab"}
                    onClick={() => setActiveTab(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="code-block">
              <div className="code-head">
                <span>{snippetTabs.find((t) => t.id === activeTab)?.label}</span>
                {activeTab === "env" ? (
                  <button
                    type="button"
                    className="text-btn oidc-copy-btn"
                    onClick={() => void withSecret((value) =>
                      onCopy("modal-env", buildSnippet("env", oidc, client, value), "含密钥的 .env"))}
                  >
                    {copiedKey === "modal-env" ? (
                      <Check size={13} strokeWidth={2.2} aria-hidden="true" />
                    ) : (
                      <Copy size={13} strokeWidth={1.8} aria-hidden="true" />
                    )}
                    <span>{copiedKey === "modal-env" ? "已复制" : "复制含密钥的配置"}</span>
                  </button>
                ) : <CopyButton copied={copiedKey === `modal-code-${activeTab}`} onClick={() => onCopy(`modal-code-${activeTab}`, snippet)} />}
              </div>
              <pre className="code-mono">{snippet}</pre>
            </div>
          </div>
        </div>

        <div className="modal-foot">
          <button type="button" className="text-btn" onClick={() => { hide(); onRotate(); }}>
            <RefreshCw size={13} strokeWidth={1.8} aria-hidden="true" />
            轮换密钥
          </button>
          <div className="actions">
            <button type="button" className="inv-btn" onClick={onClose}>完成</button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
