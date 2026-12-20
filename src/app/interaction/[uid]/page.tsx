import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { Field } from "@/components/ui/field";
import { PasswordInput } from "@/components/ui/password-input";
import { getSettings } from "@/lib/db/store";
import { installation } from "@/lib/installation";
import { interactionPath, oidcInternalOrigin } from "@/lib/oidc/paths";
import type { OidcInteraction } from "@/lib/portal-types";

export const metadata = { title: "登录与授权" };

const permissions = new Map<string, string>(Object.entries({
  openid: "确认你的账号身份",
  profile: "读取用户名",
  email: "读取邮箱",
  groups: "读取所属用户组",
  offline_access: "在离线时继续访问已授权的信息",
  name: "读取显示名称",
  preferred_username: "读取用户名",
}));

export default async function InteractionPage({ params, searchParams }: {
  params: Promise<{ uid: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const [route, query, request] = await Promise.all([params, searchParams, headers()]);
  const setup = installation();
  const path = `/interaction/${route.uid}`;
  if (!setup?.ready || request.get("host")?.toLowerCase() !== new URL(setup.issuer).host || !interactionPath.test(path)) notFound();
  const response = await fetch(new URL(path, oidcInternalOrigin), {
    headers: { cookie: request.get("cookie") ?? "" },
    cache: "no-store",
    signal: AbortSignal.timeout(4000),
  });
  const brand = getSettings().passBrandName;
  if (response.status === 410) {
    return <main className="setup-page"><section className="panel account-panel">
      <div className="auth-mark" aria-hidden="true">
        <span className="logo-sq">{(brand.trim()[0] || "Y").toUpperCase()}</span>
        <span className="auth-mark-label">{brand}</span>
      </div>
      <h1>认证请求已过期</h1>
      <p className="hint">请返回原应用，重新发起登录。</p>
      <div className="auth-actions">
        <a className="inv-btn auth-submit" href={`${setup.site}/api/auth/login`}>重新登录门户</a>
      </div>
    </section></main>;
  }
  if (!response.ok) throw new Error("Failed to read the YPASS interaction");
  const interaction: OidcInteraction = await response.json();
  const login = interaction.prompt === "login";
  const requestedPermissions = new Set([...interaction.scopes, ...interaction.claims].map((item) => permissions.get(item) ?? item));

  return (
    <main className="setup-page">
      <section className="panel account-panel" aria-labelledby="interaction-title">
        <div className="auth-mark" aria-hidden="true">
          <span className="logo-sq">{(brand.trim()[0] || "Y").toUpperCase()}</span>
          <span className="auth-mark-label">{brand} · SINGLE SIGN-ON</span>
        </div>
        <h1 id="interaction-title">{login ? `登录 ${brand}` : "确认授权"}</h1>
        {login ? <p className="hint">登录后继续前往「{interaction.clientName}」</p> : null}
        <form className="account-form" method="post" action={path}>
          {login ? <>
            <Field label="用户名">
              <input name="username" required maxLength={63} autoFocus autoCapitalize="none" autoComplete="username" />
            </Field>
            <Field label="密码">
              <PasswordInput name="password" required maxLength={256} autoComplete="current-password" />
            </Field>
            {query.error === "credentials" ? <p className="form-error" role="alert">用户名或密码不正确。</p> : null}
            {query.error === "rate_limit" ? <p className="form-error" role="alert">尝试次数过多，请稍后再试。</p> : null}
          </> : <>
            <div className="consent-app">
              <img src={`${path}/icon`} alt="" width={40} height={40} className="consent-app-icon" />
              <div>
                <strong>{interaction.clientName}</strong>
                <span className="domain" dir="ltr">{new URL(interaction.clientOrigin).host}</span>
              </div>
            </div>
            <div className="consent-account">
              <span className="hint">当前账号</span>
              <strong>{interaction.account.username}</strong>
              {interaction.account.email ? <span className="hint">{interaction.account.email}</span> : null}
            </div>
            {requestedPermissions.size > 0 ? <div className="consent-permissions">
              <p className="hint">此应用请求以下权限</p>
              <ul className="consent-list">{[...requestedPermissions].map((item) => <li key={item}>{item}</li>)}</ul>
            </div> : null}
          </>}
          <div className="auth-actions">
            <button className="inv-btn auth-submit" name="action" value={login ? "login" : "consent"}>
              {login ? "登录" : "同意授权"}
            </button>
            <button className="text-btn auth-cancel" name="action" value="cancel" formNoValidate>
              取消
            </button>
          </div>
        </form>
      </section>
    </main>
  );
}
