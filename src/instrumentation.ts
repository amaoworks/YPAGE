export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { migratePublicUrl, renameLegacyPassTitle } = await import("./lib/public-url");
    renameLegacyPassTitle();
    migratePublicUrl();
  }
}
