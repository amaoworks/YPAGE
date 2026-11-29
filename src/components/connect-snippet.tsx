"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { copyText } from "@/lib/client/api";
import type { PublicOidc } from "@/lib/portal-types";
import {
  envTemplate,
  isHttpUrl,
  randomClientSecret,
  suggestCallbackUrl,
  suggestClientId,
  tinyauthClientTemplate,
} from "@/lib/view";
import { Field } from "@/components/ui/field";

export function ConnectSnippet({
  oidc,
  name,
  url,
  alreadyRegistered = false,
  showGuideLink = false,
  appId,
}: {
  oidc: PublicOidc;
  name: string;
  url: string;
  alreadyRegistered?: boolean;
  showGuideLink?: boolean;
  appId?: string;
}) {
  const [secret, setSecret] = useState<string | null>(() => (alreadyRegistered ? null : randomClientSecret()));
  const suggestedId = suggestClientId(name, url);
  const suggestedCallback = suggestCallbackUrl(url);
  const [clientId, setClientId] = useState(suggestedId);
  const [callback, setCallback] = useState(suggestedCallback);
  const [clientIdTouched, setClientIdTouched] = useState(false);
  const [callbackTouched, setCallbackTouched] = useState(false);
  const [copied, setCopied] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!clientIdTouched) setClientId(suggestedId);
  }, [suggestedId, clientIdTouched]);

  useEffect(() => {
    if (!callbackTouched) setCallback(suggestedCallback);
  }, [suggestedCallback, callbackTouched]);

  const callbackReady = isHttpUrl(callback.trim());
  const ready = Boolean(secret) && callbackReady && Boolean(clientId.trim());
  const template = envTemplate(oidc, { clientId, clientSecret: secret ?? "" });
  const clientYaml = tinyauthClientTemplate({
    name: name.trim() || "我的新项目",
    clientId,
    clientSecret: secret ?? "",
    redirectUri: callback.trim(),
  });
  const issuer = oidc.issuer ?? "未配置";
  const rows = [
    ["ISSUER", issuer],
    ["CLIENT ID", clientId],
    ["CLIENT SECRET", secret ?? "尚未生成"],
    ["SCOPE", oidc.scope],
  ];

  async function copy(label: string, value: string) {
    try {
      await copyText(value);
      setCopied(label);
      setError("");
      window.setTimeout(() => setCopied((current) => (current === label ? "" : current)), 1500);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "复制失败");
    }
  }

  return (
    <div className="connect-snippet">
      <p className="note">
        {alreadyRegistered
          ? "这个项目已经标了 SSO。密钥写在 Tinyauth 里，YPAGE 不保存，这里也不会显示原来的密钥。只有准备登记一个新客户端时，才生成新密钥。"
          : "这份密钥是现在生成的，YPAGE 不保存。保存项目只会打开 SSO 标记，不会把客户端写进 Tinyauth。请立刻把配置贴进 Tinyauth。"}
      </p>
      <Field label="Client ID" hint="按项目名称生成，可以改成对方项目里实际使用的 ID。">
        <input
          value={clientId}
          maxLength={120}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setClientIdTouched(true);
            setClientId(event.target.value);
          }}
        />
      </Field>
      <Field label="回调地址" hint="必须和对方项目实际使用的回调路径完全一致。">
        <input
          value={callback}
          maxLength={2048}
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://app.example.com/api/auth/callback"
          onChange={(event) => {
            setCallbackTouched(true);
            setCallback(event.target.value);
          }}
        />
      </Field>
      <dl className="endpoint-list">
        {rows.map(([label, value]) => (
          <div key={label} className="endpoint">
            <dt>{label}</dt>
            <dd>{value}</dd>
            <button
              type="button"
              className="text-btn"
              onClick={() => void copy(label, value)}
              disabled={!value || value === "未配置" || value === "尚未生成"}
            >
              {copied === label ? "已复制" : "复制"}
            </button>
          </div>
        ))}
      </dl>
      <div className="connect-actions">
        <button type="button" className="text-btn" onClick={() => setSecret(randomClientSecret())}>
          {secret ? "重新生成密钥" : "生成新密钥"}
        </button>
        {secret ? (
          <button type="button" className="inv-btn" onClick={() => void copy("env", template)} disabled={!ready}>
            {copied === "env" ? "已复制" : "复制环境变量"}
          </button>
        ) : null}
      </div>
      {secret && !callbackReady ? <p className="form-error">先填写一个 HTTP 或 HTTPS 回调地址，再复制配置。</p> : null}
      {secret ? (
        <>
          <div className="code-block">
            <div className="code-head">
              <span>环境变量</span>
              <button type="button" className="text-btn" onClick={() => void copy("env-block", template)} disabled={!ready}>
                {copied === "env-block" ? "已复制" : "复制"}
              </button>
            </div>
            <pre className="code-mono">{template}</pre>
          </div>
          <div className="code-block">
            <div className="code-head">
              <span>追加到 Tinyauth 的 oidc.clients</span>
              <button type="button" className="text-btn" onClick={() => void copy("yaml", clientYaml)} disabled={!ready}>
                {copied === "yaml" ? "已复制" : "复制 YAML"}
              </button>
            </div>
            <pre className="code-mono">{clientYaml}</pre>
          </div>
        </>
      ) : (
        <p className="note">生成密钥后，这里会出现可以复制的环境变量和 Tinyauth 片段。</p>
      )}
      {error ? <p className="form-error">{error}</p> : null}
      {showGuideLink ? (
        <p className="note">
          <Link href={appId ? `/oidc?app=${encodeURIComponent(appId)}` : "/oidc"}>查看完整接入步骤</Link>
        </p>
      ) : null}
    </div>
  );
}
