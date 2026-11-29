export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { applyConfiguredPublicUrl } = await import("./lib/public-url");
    applyConfiguredPublicUrl();
    const { startOidcServer } = await import("./lib/oidc/provider");
    await startOidcServer();
  }
}
