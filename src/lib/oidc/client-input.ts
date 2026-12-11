import { z } from "zod";

export const clientIdParam = z.string().regex(/^app_[a-f0-9]{24}$/);

const callback = z.string().trim().min(1).max(2048).refine((value) => {
  const url = URL.parse(value);
  return /^https?:\/\//i.test(value) && url && ["http:", "https:"].includes(url.protocol) &&
    !url.username && !url.password && !value.includes("#") && !/[\\\s]/.test(value);
}, "请填写完整的 HTTP 或 HTTPS 回调地址，不能包含片段或凭据");

const callbacks = z.array(callback).max(20).transform((values) => [...new Set(values)]);
export const clientInput = z.strictObject({
  name: z.string().trim().min(1).max(120),
  redirectUris: callbacks.refine((values) => values.length > 0, "至少填写一个回调地址"),
  postLogoutRedirectUris: callbacks.default([]),
  tokenEndpointAuthMethod: z.enum(["client_secret_post", "client_secret_basic"]).default("client_secret_post"),
  skipConsent: z.boolean().default(false),
});

export type ClientInput = z.infer<typeof clientInput>;
