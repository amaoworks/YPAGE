"use client";

import { useEffect, useMemo, useState } from "react";
import { copyText } from "@/lib/client/api";
import { usePortal } from "@/components/portal-context";
import { ConnectSnippet } from "@/components/connect-snippet";
import { Field } from "@/components/ui/field";

const registerCommands = [
  "docker compose cp ypage:/app/pass-config/tinyauth.yaml ./pass-clients.yaml",
  "# 在 oidc.clients 下追加生成的客户端，保留已有客户端",
  "docker compose exec -T ypage sh -c 'umask 077; cat > /app/pass-config/clients.tmp && mv /app/pass-config/clients.tmp /app/pass-config/tinyauth.yaml' < ./pass-clients.yaml",
  "docker compose restart tinyauth",
].join("\n");

export function OidcView({ initialAppId }: { initialAppId?: string }) {
  const { data, notify } = usePortal();
  const apps = useMemo(
    () => data.groups.flatMap((group) => group.apps.map((app) => ({ ...app, groupName: group.name }))),
    [data.groups],
  );
  const [selectedId, setSelectedId] = useState(() =>
    initialAppId && apps.some((app) => app.id === initialAppId) ? initialAppId : "",
  );
  const [customName, setCustomName] = useState("");
  const [customUrl, setCustomUrl] = useState("");
  const [copied, setCopied] = useState("");
  const selected = apps.find((app) => app.id === selectedId) ?? null;

  useEffect(() => {
    if (selectedId && !apps.some((app) => app.id === selectedId)) setSelectedId("");
  }, [apps, selectedId]);

  useEffect(() => {
    if (!initialAppId) return;
    document.getElementById("connect-for-app")?.scrollIntoView({ block: "start" });
  }, [initialAppId]);

  async function copy(label: string, value: string) {
    try {
      await copyText(value);
      setCopied(label);
      window.setTimeout(() => setCopied((current) => (current === label ? "" : current)), 1500);
    } catch (error) {
      notify(error instanceof Error ? error.message : "复制失败", { tone: "error" });
    }
  }

  const issuer = data.oidc.issuer ?? "未配置";
  const discovery = data.oidc.discoveryUrl ?? "未配置";
  const addresses = [
    ["ISSUER", issuer],
    ["DISCOVERY", discovery],
    ["SCOPE", data.oidc.scope],
  ];

  return (
    <section className="panel connect-guide">
      <div className="panel-head">
        <div>
          <h1>{data.oidc.brandName} 接入</h1>
          <p className="kicker">其他网站要用统一登录，按下面五步准备地址和凭据</p>
        </div>
      </div>

      <ol className="step-list">
        <li className="step">
          <p className="step-index">1</p>
          <h2>复制认证地址</h2>
          <p className="note">对方项目填 Issuer 即可。Discovery 用来自动发现登录和令牌地址，一般不用单独配置。</p>
          <dl className="endpoint-list">
            {addresses.map(([label, value]) => (
              <div key={label} className="endpoint">
                <dt>{label}</dt>
                <dd>{value}</dd>
                <button
                  type="button"
                  className="text-btn"
                  onClick={() => void copy(label, value)}
                  disabled={value === "未配置"}
                >
                  {copied === label ? "已复制" : "复制"}
                </button>
              </div>
            ))}
          </dl>
        </li>

        <li className="step" id="connect-for-app">
          <p className="step-index">2</p>
          <h2>生成这个项目的 Client ID、密钥和回调</h2>
          <p className="note">每个网站使用自己的 Client ID 和密钥。回调地址一般是对方域名加上它实际使用的回调路径。</p>
          <Field label="项目">
            <select value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
              <option value="">手动填写一个新项目</option>
              {apps.map((app) => (
                <option key={app.id} value={app.id}>{app.groupName} / {app.name}</option>
              ))}
            </select>
          </Field>
          {selected ? null : (
            <div className="connect-custom">
              <Field label="项目名称">
                <input
                  value={customName}
                  maxLength={120}
                  autoComplete="off"
                  placeholder="我的新项目"
                  onChange={(event) => setCustomName(event.target.value)}
                />
              </Field>
              <Field label="项目地址">
                <input
                  value={customUrl}
                  maxLength={2048}
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="https://app.example.com"
                  onChange={(event) => setCustomUrl(event.target.value)}
                />
              </Field>
            </div>
          )}
          <ConnectSnippet
            key={selected?.id ?? "custom"}
            oidc={data.oidc}
            name={selected?.name ?? customName}
            url={selected?.url ?? customUrl}
            alreadyRegistered={Boolean(selected?.ssoEnabled)}
          />
        </li>

        <li className="step">
          <p className="step-index">3</p>
          <h2>把四项填进对方项目</h2>
          <p className="note">Issuer、Client ID、Client Secret、Scope。Scope 使用 openid profile email groups。对方用 Discovery 就能找到其余端点。</p>
        </li>

        <li className="step">
          <p className="step-index">4</p>
          <h2>登记到 Tinyauth，然后重启</h2>
          <p className="note">
            把上一步的 YAML 追加到 oidc.clients。默认配置在容器里的 /app/pass-config/tinyauth.yaml。使用旧版 Compose 时，改为编辑 deploy/tinyauth/config.yaml。密钥只放在这份配置里。
          </p>
          <div className="code-block">
            <div className="code-head">
              <span>登记并重启</span>
              <button type="button" className="text-btn" onClick={() => void copy("commands", registerCommands)}>
                {copied === "commands" ? "已复制" : "复制"}
              </button>
            </div>
            <pre className="code-mono">{registerCommands}</pre>
          </div>
        </li>

        <li className="step">
          <p className="step-index">5</p>
          <h2>回到目录，打开「使用 {data.oidc.brandName}」</h2>
          <p className="note">
            在项目卡片上点编辑，或在添加时打开更多选项，打开「使用 {data.oidc.brandName}」。卡片会出现 SSO 标记，点标记可以回到这一页。对方网站第一次登录时会确认授权；这个浏览器里已经有 {data.oidc.brandName} 会话后，不用再输入密码。
          </p>
        </li>
      </ol>
    </section>
  );
}
