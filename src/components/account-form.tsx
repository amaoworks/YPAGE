"use client";

import { useEffect, useState, type FormEvent } from "react";
import { apiSend } from "@/lib/client/api";
import { Field } from "@/components/ui/field";

type SetupProps = {
  site?: string;
  issuer?: string;
  owner?: string;
  fixedSite: boolean;
  token: boolean;
};

type StatusMessage = {
  kind: "success" | "error" | "info";
  text: string;
};

export function AccountForm({
  setup,
  embedded = false,
  onCreated,
}: {
  setup?: SetupProps;
  embedded?: boolean;
  onCreated?: (username: string) => void;
}) {
  const [site, setSite] = useState(setup?.site ?? "");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<StatusMessage | null>(null);
  const [login, setLogin] = useState("");

  useEffect(() => {
    if (!setup) return;
    const current = window.location;
    if (!setup.site && current.protocol === "https:") setSite(current.origin);
  }, [setup]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    if (!values.email) delete values.email;
    if (!values.issuer) delete values.issuer;
    setStatus(null);
    setBusy(true);
    try {
      if (setup) {
        const result = await apiSend<{ site: string }>("/api/setup", "POST", values);
        form.reset();
        setLogin(result.site);
        setStatus({ kind: "info", text: "管理员已创建，正在等待 YPAGE PASS 启动…" });
        for (let i = 0; i < 30; i += 1) {
          if ((await apiSend<{ ready: boolean }>("/api/setup/status", "GET")).ready) {
            window.location.assign(result.site);
            return;
          }
          await new Promise((resolve) => window.setTimeout(resolve, 1000));
        }
        setStatus({ kind: "success", text: "初始化已保存。YPAGE PASS 就绪后即可登录。" });
      } else {
        const result = await apiSend<{ username: string }>("/api/directory/users", "POST", values);
        form.reset();
        setStatus({ kind: "success", text: `账号「${result.username}」已创建，可以立即登录。` });
        onCreated?.(result.username);
      }
    } catch (error) {
      setStatus({ kind: "error", text: error instanceof Error ? error.message : "操作失败，请重试" });
    } finally {
      setBusy(false);
    }
  }

  const content = (
    <>
      {setup ? (
        <>
          <h1>初始化 YPAGE</h1>
          <p className="hint">填写站点的 HTTPS 地址，并创建第一个管理员账号。</p>
        </>
      ) : (
        <div className="settings-head">
          <div>
            <h2>添加登录用户</h2>
            <p className="kicker">新用户可立即登录 YPAGE 及已接入 YPAGE PASS 的其他应用</p>
          </div>
        </div>
      )}
      {!login ? (
        <form onSubmit={submit} className="account-form">
          {setup ? (
            <>
              <Field label="YPAGE 站点地址">
                <input
                  name="site"
                  type="url"
                  required
                  value={site}
                  readOnly={setup.fixedSite}
                  placeholder="https://home.example.com"
                  onChange={(event) => setSite(event.target.value)}
                />
              </Field>
              {!setup.fixedSite ? (
                <details open={setup.issuer && setup.issuer !== setup.site ? true : undefined}>
                  <summary>使用单独的认证域名</summary>
                  <Field label="YPAGE PASS 地址（可选）">
                    <input
                      name="issuer"
                      type="url"
                      defaultValue={setup.issuer !== setup.site ? setup.issuer : undefined}
                      placeholder="https://pass.example.com"
                    />
                  </Field>
                </details>
              ) : null}
              {setup.token ? (
                <Field label="初始化口令">
                  <input type="password" name="token" required autoComplete="off" />
                </Field>
              ) : null}
            </>
          ) : null}
          <Field label={setup ? "管理员用户名" : "用户名"} hint="支持小写字母、数字、点、横线或下划线。">
            <input
              name="username"
              required
              maxLength={63}
              defaultValue={setup?.owner}
              autoCapitalize="none"
              autoComplete="off"
              placeholder="alice"
            />
          </Field>
          <Field label="密码" hint="至少 8 个字符。">
            <input
              name="password"
              type="password"
              required
              minLength={8}
              maxLength={256}
              autoComplete="new-password"
            />
          </Field>
          <Field label="邮箱（可选）">
            <input name="email" type="email" autoComplete="off" placeholder="alice@example.com" />
          </Field>
          {status ? (
            <p
              role="status"
              className={
                status.kind === "error"
                  ? "form-error"
                  : status.kind === "success"
                    ? "form-success"
                    : "hint"
              }
            >
              {status.text}
            </p>
          ) : null}
          <button type="submit" className="inv-btn" disabled={busy}>
            {busy ? "正在保存…" : setup ? "完成初始化" : "创建账号"}
          </button>
        </form>
      ) : (
        <>
          {status ? (
            <p
              role="status"
              className={status.kind === "error" ? "form-error" : "form-success"}
            >
              {status.text}
            </p>
          ) : null}
          <a className="text-btn" href={login}>进入 YPAGE</a>
        </>
      )}
    </>
  );

  if (embedded) return <div className="settings account-card">{content}</div>;
  return <section className="panel account-panel">{content}</section>;
}
