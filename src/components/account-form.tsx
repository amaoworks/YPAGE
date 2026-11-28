"use client";

import { useEffect, useState, type FormEvent } from "react";
import { apiSend } from "@/lib/client/api";

type Setup = { site?: string; issuer?: string; owner?: string; fixedSite: boolean; token: boolean };

export function AccountForm({ setup }: { setup?: Setup }) {
  const [site, setSite] = useState(setup?.site ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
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
    setMessage("");
    setBusy(true);
    try {
      if (setup) {
        const result = await apiSend<{ site: string }>("/api/setup", "POST", values);
        form.reset();
        setLogin(result.site);
        setMessage("管理员已创建，正在等待 YPAGE PASS 启动…");
        for (let i = 0; i < 30; i++) {
          if ((await apiSend<{ ready: boolean }>("/api/setup/status", "GET")).ready) {
            window.location.assign(result.site);
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
        setMessage("初始化已保存。YPAGE PASS 就绪后即可登录。");
      } else {
        const result = await apiSend<{ username: string }>("/api/directory/users", "POST", values);
        form.reset();
        setMessage("账号 " + result.username + " 已创建，可以立即登录。");
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "操作失败，请重试");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel account-panel">
      <h1>{setup ? "初始化 YPAGE" : "添加登录用户"}</h1>
      {setup && <p className="hint">填写站点的 HTTPS 地址，并创建第一个管理员账号。</p>}
      {!login && <form onSubmit={submit} className="account-form">
        {setup && <>
          <label className="field"><span>YPAGE 站点地址</span><input name="site" type="url" required value={site} readOnly={setup.fixedSite} placeholder="https://home.example.com" onChange={e => setSite(e.target.value)} /></label>
          {!setup.fixedSite && <details open={setup.issuer && setup.issuer !== setup.site ? true : undefined}>
            <summary>使用单独的认证域名</summary>
            <label className="field"><span>YPAGE PASS 地址（可选）</span><input name="issuer" type="url" defaultValue={setup.issuer !== setup.site ? setup.issuer : undefined} placeholder="https://pass.example.com" /></label>
          </details>}
          {setup.token && <label className="field"><span>初始化口令</span><input type="password" name="token" required autoComplete="off" /></label>}
        </>}
        <label className="field"><span>{setup ? "管理员用户名" : "用户名"}</span><input name="username" required maxLength={63} defaultValue={setup?.owner} autoCapitalize="none" autoComplete="off" /></label>
        <label className="field"><span>密码</span><input name="password" type="password" required minLength={8} maxLength={256} autoComplete="new-password" /></label>
        <label className="field"><span>邮箱（可选）</span><input name="email" type="email" autoComplete="off" /></label>
        <button className="inv-btn" disabled={busy}>{busy ? "正在保存…" : setup ? "完成初始化" : "创建账号"}</button>
      </form>}
      {message && <p role="status">{message}</p>}
      {login && <a className="text-btn" href={login}>进入 YPAGE</a>}
    </section>
  );
}
