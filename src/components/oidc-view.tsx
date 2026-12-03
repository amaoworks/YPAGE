"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ConfirmDialog, type ConfirmState } from "@/components/admin/confirm-dialog";
import { usePortal } from "@/components/portal-context";
import { Field } from "@/components/ui/field";
import { apiSend, copyText } from "@/lib/client/api";
import type { OidcClient } from "@/lib/portal-types";
import { envTemplate, suggestCallbackUrl } from "@/lib/view";

const clientsPath = "/api/oidc/clients";
type ClientInput = Pick<OidcClient, "name" | "redirectUris" | "postLogoutRedirectUris" | "skipConsent" | "tokenEndpointAuthMethod">;

function ClientForm({ initial, submitLabel, onSubmit, onCancel }: {
  initial?: Partial<ClientInput>;
  submitLabel: string;
  onSubmit: (input: ClientInput) => Promise<void>;
  onCancel?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const urls = (name: string) => String(values.get(name) ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    setBusy(true);
    setError("");
    try {
      await onSubmit({
        name: String(values.get("name")),
        redirectUris: urls("redirectUris"),
        postLogoutRedirectUris: urls("postLogoutRedirectUris"),
        tokenEndpointAuthMethod: values.get("tokenEndpointAuthMethod") === "client_secret_basic" ? "client_secret_basic" : "client_secret_post",
        skipConsent: values.has("skipConsent"),
      });
      if (!onCancel) form.reset();
    } catch (error) {
      setError(error instanceof Error ? error.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="account-form" onSubmit={submit}>
      <Field label="名称">
        <input name="name" defaultValue={initial?.name} maxLength={120} required />
      </Field>
      <Field label="回调地址" hint="填写业务应用实际使用的回调地址，每行一个。">
        <textarea name="redirectUris" defaultValue={initial?.redirectUris?.join("\n")} rows={2} spellCheck={false} required />
      </Field>
      <details open={initial?.postLogoutRedirectUris?.length || initial?.skipConsent || initial?.tokenEndpointAuthMethod === "client_secret_basic" ? true : undefined}>
        <summary>更多设置</summary>
        <Field label="登出后跳转地址" hint="可选，每行一个。">
          <textarea name="postLogoutRedirectUris" defaultValue={initial?.postLogoutRedirectUris?.join("\n")} rows={2} spellCheck={false} />
        </Field>
        <Field label="令牌端点验证方式">
          <select name="tokenEndpointAuthMethod" defaultValue={initial?.tokenEndpointAuthMethod ?? "client_secret_post"}>
            <option value="client_secret_post">client_secret_post</option>
            <option value="client_secret_basic">client_secret_basic</option>
          </select>
        </Field>
        <label className="oidc-checkbox">
          <input type="checkbox" name="skipConsent" defaultChecked={initial?.skipConsent} />
          跳过授权确认
        </label>
      </details>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="actions">
        {onCancel ? <button type="button" className="text-btn" onClick={onCancel} disabled={busy}>取消</button> : null}
        <button type="submit" className="inv-btn" disabled={busy}>{busy ? "正在保存…" : submitLabel}</button>
      </div>
    </form>
  );
}

export function OidcView({ clients, initialAppId }: { clients: OidcClient[] | null; initialAppId?: string }) {
  const { data, notify } = usePortal();
  const apps = data.groups.flatMap((group) => group.apps.map((app) => ({ ...app, groupName: group.name })));
  const [selectedAppId, setSelectedAppId] = useState(initialAppId ?? "");
  const [registered, setRegistered] = useState(clients ?? []);
  const [editing, setEditing] = useState<string>();
  const [credentials, setCredentials] = useState<OidcClient>();
  const [confirm, setConfirm] = useState<ConfirmState>();
  const [copied, setCopied] = useState("");
  const credentialsPanel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (credentials) credentialsPanel.current?.focus();
  }, [credentials]);
  const selected = apps.find((app) => app.id === selectedAppId);
  const addresses: [string, string | null][] = [
    ["Issuer", data.oidc.issuer],
    ["Discovery", data.oidc.discoveryUrl],
    ["Scope", data.oidc.scope],
  ];

  async function copy(label: string, value: string) {
    try {
      await copyText(value);
      setCopied(label);
      window.setTimeout(() => setCopied((current) => current === label ? "" : current), 1500);
    } catch (error) {
      notify(error instanceof Error ? error.message : "复制失败", { tone: "error" });
    }
  }

  function edit(client: OidcClient, input: ClientInput) {
    return apiSend<{ client: OidcClient }>(`${clientsPath}/${client.clientId}`, "PUT", input).then(({ client: result }) => {
      setRegistered((items) => items.map((item) => item.clientId === result.clientId ? result : item));
      setCredentials((current) => current?.clientId === result.clientId ? result : current);
      setEditing(undefined);
    });
  }

  function remove(client: OidcClient) {
    setConfirm({
      title: "删除客户端？",
      body: `「${client.name}」的授权和令牌会立即撤销。`,
      label: "删除客户端",
      danger: true,
      async run() {
        await apiSend(`${clientsPath}/${client.clientId}`, "DELETE");
        setRegistered((items) => items.filter((item) => item.clientId !== client.clientId));
        if (credentials?.clientId === client.clientId) setCredentials(undefined);
      },
    });
  }

  function rotate(client: OidcClient) {
    setConfirm({
      title: "轮换客户端密钥？",
      body: `「${client.name}」的旧密钥、授权和令牌会立即失效。请在业务应用中更新密钥。`,
      label: "轮换密钥",
      async run() {
        const result = await apiSend<{ client: OidcClient }>(`${clientsPath}/${client.clientId}/secret`, "POST");
        setRegistered((items) => items.map((item) => item.clientId === result.client.clientId ? result.client : item));
        setCredentials(result.client);
      },
    });
  }

  return (
    <section className="panel">
      <div className="panel-head"><h1>{data.oidc.brandName} 接入</h1></div>
      <dl className="endpoint-list">
        {addresses.map(([label, value]) => (
          <div key={label} className="endpoint">
            <dt>{label}</dt><dd>{value ?? "未配置"}</dd>
            {value ? <button type="button" className="text-btn" onClick={() => void copy(label, value)}>{copied === label ? "已复制" : "复制"}</button> : null}
          </div>
        ))}
      </dl>
      {clients ? (
        <div className="oidc-management">
          {credentials ? (
            <section className="settings oidc-credentials" aria-live="polite" tabIndex={-1} ref={credentialsPanel}>
              <h2>「{credentials.name}」的接入凭据</h2>
              <p className="note">复制下方配置到业务应用的服务端环境变量。</p>
              <div className="code-block"><pre className="code-mono">{envTemplate(data.oidc, credentials)}</pre></div>
              <div className="actions">
                <button type="button" className="text-btn" onClick={() => setCredentials(undefined)}>关闭</button>
                <button type="button" className="inv-btn" onClick={() => void copy("credentials", envTemplate(data.oidc, credentials))}>
                  {copied === "credentials" ? "已复制" : "复制环境变量"}
                </button>
              </div>
            </section>
          ) : null}
          <section className="settings">
            <h2>注册客户端</h2>
            {apps.length ? <Field label="从导航项目预填">
              <select value={selected?.id ?? ""} onChange={(event) => setSelectedAppId(event.target.value)}>
                <option value="">手动填写</option>
                {apps.map((app) => <option key={app.id} value={app.id}>{app.groupName} / {app.name}</option>)}
              </select>
            </Field> : null}
            <ClientForm key={selected?.id ?? "new"} initial={selected ? {
              name: selected.name,
              redirectUris: [suggestCallbackUrl(selected.url)],
            } : undefined} submitLabel="注册" onSubmit={async (input) => {
              const { client: result } = await apiSend<{ client: OidcClient }>(clientsPath, "POST", input);
              setRegistered((items) => [result, ...items]);
              setCredentials(result);
              setSelectedAppId("");
            }} />
          </section>
          <section className="settings">
            <h2>已注册客户端</h2>
            {registered.length ? (
              <ul className="oidc-client-list">
                {registered.map((client) => (
                  <li key={client.clientId} className="oidc-client">
                    <h3>{client.name}</h3>
                    <code>{client.clientId}</code>
                    {editing === client.clientId ? (
                      <ClientForm initial={client} submitLabel="保存" onSubmit={(input) => edit(client, input)} onCancel={() => setEditing(undefined)} />
                    ) : (
                      <>
                        <ul>{client.redirectUris.map((uri) => <li key={uri}>{uri}</li>)}</ul>
                        <p className="note">{client.skipConsent ? "跳过授权确认" : "需要授权确认"} · {client.tokenEndpointAuthMethod}</p>
                        <div className="actions">
                          <button type="button" className="text-btn" onClick={() => setCredentials(client)}>查看凭据</button>
                          <button type="button" className="text-btn" onClick={() => setEditing(client.clientId)}>编辑</button>
                          <button type="button" className="text-btn" onClick={() => rotate(client)}>轮换密钥</button>
                          <button type="button" className="text-btn danger-btn" onClick={() => remove(client)}>删除</button>
                        </div>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            ) : <p className="note">还没有注册业务应用。</p>}
          </section>
        </div>
      ) : null}
      {confirm ? <ConfirmDialog confirm={confirm} onClose={() => setConfirm(undefined)} onError={(message) => notify(message, { tone: "error" })} /> : null}
    </section>
  );
}
