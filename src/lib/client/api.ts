export class RequestError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(
    message: string,
    status: number,
    code?: string,
  ) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

type ErrorDetail = {
  path?: (string | number)[];
  message?: string;
};

type ErrorBody = {
  error?: {
    code?: string;
    message?: string;
    details?: ErrorDetail[];
  };
};

const errorCodeMessages: Record<string, string> = {
  unauthorized: "登录已过期，正在重新登录…",
  forbidden: "没有权限执行此操作",
  not_found: "请求的资源不存在",
  invalid_input: "请求参数格式不正确",
  invalid_json: "请求体不是有效的 JSON",
  unsupported_media_type: "请求格式不受支持",
  payload_too_large: "提交的数据超过大小限制",
  duplicate_id: "提交的数据包含重复 ID",
  invalid_order: "排序位置无效，请刷新后重试",
  invalid_backup: "备份文件格式无效",
  internal_error: "服务器内部错误，请稍后重试",
  oidc_unavailable: "暂时无法连接到登录服务",
  invalid_oidc_state: "登录状态无效或已过期，请重新登录",
  oidc_login_failed: "登录验证失败，请重试",
};

const fieldLabels: Record<string, string> = {
  siteTitle: "站点标题",
  siteSubtitle: "副标题",
  passBrandName: "认证品牌",
  defaultTheme: "默认主题",
  showHealthStatus: "显示健康检查",
  healthCheckIntervalSec: "探测间隔",
  groupId: "分组",
  name: "名称",
  description: "描述",
  url: "地址 URL",
  icon: "图标",
  iconType: "图标类型",
  iconValue: "图标值",
  healthCheckUrl: "探测 URL",
  username: "用户名",
  password: "密码",
  email: "邮箱",
  site: "站点地址",
  issuer: "认证地址",
  redirectUris: "回调地址",
  postLogoutRedirectUris: "登出后跳转地址",
};

function hasChinese(text: string): boolean {
  return /[\u4e00-\u9fff]/.test(text);
}

export function formatApiError(payload: ErrorBody | null, fallback = "请求失败"): string {
  const err = payload?.error;
  if (!err) return fallback;
  const detail = err.details?.find((item) => item.message);
  if (detail?.message) {
    const rawKey = detail.path?.findLast((part) => typeof part === "string");
    const label = rawKey !== undefined ? fieldLabels[String(rawKey)] ?? String(rawKey) : "";
    if (hasChinese(detail.message)) {
      return label ? `${label}：${detail.message}` : detail.message;
    }
    return label ? `${label} 格式不正确` : errorCodeMessages[err.code ?? ""] ?? fallback;
  }
  if (err.message && hasChinese(err.message)) return err.message;
  if (err.code && errorCodeMessages[err.code]) return errorCodeMessages[err.code];
  return err.message || fallback;
}

let redirectingToLogin = false;

export function redirectToLogin(): void {
  if (typeof window === "undefined" || redirectingToLogin) return;
  if (window.location.pathname === "/setup") return;
  redirectingToLogin = true;
  const next = `${window.location.pathname}${window.location.search}`;
  window.location.assign(`/api/auth/login?next=${encodeURIComponent(next)}`);
}

export async function apiSend<T>(path: string, method: string, body?: unknown, headers?: Record<string, string>, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      cache: "no-store",
      signal,
      headers: body === undefined ? headers : { "Content-Type": "application/json", ...headers },
      body: body instanceof Blob ? body : JSON.stringify(body),
    });
  } catch {
    throw new RequestError("网络请求失败", 0);
  }

  if (response.status === 401) {
    redirectToLogin();
    throw new RequestError(errorCodeMessages.unauthorized, 401, "unauthorized");
  }

  if (response.status === 204) return undefined as T;
  const payload = (await response.json().catch(() => null)) as (T & ErrorBody) | null;
  if (!response.ok) {
    throw new RequestError(formatApiError(payload), response.status, payload?.error?.code);
  }
  return payload as T;
}

function filenameFrom(header: string | null, fallback: string): string {
  return /filename="([^"]+)"/.exec(header ?? "")?.[1] ?? fallback;
}

export async function apiDownload(path: string, fallbackFilename: string): Promise<void> {
  let response: Response;
  try {
    response = await fetch(path, { cache: "no-store" });
  } catch {
    throw new RequestError("网络请求失败", 0);
  }

  if (response.status === 401) {
    redirectToLogin();
    throw new RequestError(errorCodeMessages.unauthorized, 401, "unauthorized");
  }

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as ErrorBody | null;
    throw new RequestError(formatApiError(payload, "导出失败"), response.status, payload?.error?.code);
  }

  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filenameFrom(response.headers.get("Content-Disposition"), fallbackFilename);
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "true");
    area.style.position = "fixed";
    area.style.left = "-9999px";
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    if (!copied) throw new RequestError("复制失败", 0);
  }
}
