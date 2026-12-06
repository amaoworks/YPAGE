export const oidcInternalOrigin = "http://127.0.0.1:3001";

export const oidcRoutes = {
  authorization: "/authorize",
  token: "/api/oidc/token",
  userinfo: "/api/oidc/userinfo",
  revocation: "/api/oidc/revocation",
  jwks: "/.well-known/jwks.json",
  end_session: "/logout",
};

const endpoints = new Set([
  ...Object.values(oidcRoutes),
  "/.well-known/openid-configuration",
  "/logout/confirm",
  "/logout/success",
]);

export const interactionPath = /^\/interaction\/([A-Za-z0-9_-]{16,128})$/;
export const interactionIconPath = /^\/interaction\/([A-Za-z0-9_-]{16,128})\/icon$/;
const resumePath = /^\/authorize\/[A-Za-z0-9_-]{16,128}$/;

export function isOidcEndpoint(path: string) {
  return endpoints.has(path) || resumePath.test(path);
}
