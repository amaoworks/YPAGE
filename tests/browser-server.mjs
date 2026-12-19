import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { randomBytes } from "node:crypto";
import { SignJWT } from "jose";
import { chromium } from "playwright";

const host = "127.0.0.1";
async function listen(server) {
  server.listen(0, host);
  await once(server, "listening");
  return server.address().port;
}

export async function productionTest(test) {
  const cwd = mkdtempSync(join(tmpdir(), "ypage-browser-"));
  const service = http.createServer((_, res) => res.end("ok"));
  const key = join(cwd, "test.key");
  const cert = join(cwd, "test.crt");
  let proxy, browser, child;
  async function stop() {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill();
      await once(child, "exit");
    }
  }
  try {
    cpSync(".next/standalone", cwd, { recursive: true, verbatimSymlinks: true });
    cpSync(".next/static", join(cwd, ".next/static"), { recursive: true });
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert,
      "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1"], { stdio: "ignore" });
    let port;
    proxy = https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
      const upstream = http.request({ host, port, path: req.url, method: req.method, headers: {
        ...req.headers, "x-forwarded-host": req.headers.host, "x-forwarded-proto": "https",
      } }, (reply) => {
        res.writeHead(reply.statusCode, reply.headers);
        reply.pipe(res);
      });
      upstream.on("error", () => res.writeHead(502).end());
      req.pipe(upstream);
    });
    const baseURL = `https://${host}:${await listen(proxy)}`;
    const serviceURL = `http://${host}:${await listen(service)}`;
    const secret = randomBytes(32).toString("hex");
    async function start(managed) {
      const reserve = http.createServer();
      port = await listen(reserve);
      reserve.close();
      child = spawn(process.execPath, ["server.js"], {
        cwd, stdio: "inherit",
        env: {
          PATH: process.env.PATH, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1",
          HOSTNAME: host, PORT: String(port), YPAGE_MANAGED: String(managed),
          YPAGE_DB_PATH: join(cwd, managed ? "managed.db" : "external.db"),
          YPAGE_PUBLIC_URL: "", YPAGE_URL: baseURL, OIDC_ADMIN_SUB: "admin",
          OIDC_ISSUER: "https://issuer.example.org", SESSION_SECRET: secret,
        },
      });
      for (let i = 0; i < 100 && child.exitCode === null; i++) {
        const response = await fetch(`http://${host}:${port}/api/health`).catch(() => null);
        if (response?.ok) return;
        await delay(100);
      }
      throw new Error("Standalone server did not start");
    }
    browser = await chromium.launch();
    const context = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, locale: "zh-CN",
      viewport: { width: 1366, height: 900 }, hasTouch: true });
    context.setDefaultTimeout(8000);
    await start(false);
    // Isolate authorization from discovery by issuing local test sessions for this ephemeral server.
    for (const sub of ["member", "admin"]) {
      const value = await new SignJWT({ sub, name: sub }).setProtectedHeader({ alg: "HS256" })
        .setIssuer(baseURL).setAudience("ypage:session").setIssuedAt().setExpirationTime("5m")
        .sign(new TextEncoder().encode(secret));
      await context.addCookies([{ name: "ypage_session", url: baseURL, value }]);
      await checkPermissions(context.request, sub === "admin");
    }
    await context.clearCookies();
    await stop();
    await start(true);
    await test({ context, baseURL, serviceURL });
  } finally {
    await browser?.close();
    await stop();
    for (const server of [service, proxy]) {
      server?.closeAllConnections();
      server?.close();
    }
    rmSync(cwd, { recursive: true, force: true });
  }
}

export async function checkPermissions(api, admin) {
  const status = admin ? 200 : 403;
  const settings = await api.patch("/api/settings", { data: { siteTitle: "YPAGE" } });
  assert.equal(settings.status(), status);
  const backup = await api.get("/api/backup/export");
  assert.equal(backup.status(), status);
  const imported = await api.post("/api/backup/import?mode=merge", { data: await backup.json() });
  assert.equal(imported.status(), status);
}
