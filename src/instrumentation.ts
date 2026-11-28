export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { migratePublicUrl } = await import("./lib/public-url");
    migratePublicUrl();
  }
}
