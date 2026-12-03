// Relay mode: when RELAY_TO is set (e.g. on the old Render service after the move to
// Railway), this server keeps no database and runs no jobs. It only passes traffic on to
// the new host, so nothing is lost while people still use the old address:
//
//   - API calls from the phone app, webhooks and scripts (no Origin header) are forwarded
//     as they are and the answer is streamed back. Installed phone apps keep working
//     until everyone has the version built with the new address.
//   - Everything else (browser pages, links in old emails, test and careers links) gets a
//     308 redirect to the same path on the new host.
//
// The caller's IP is passed on in X-Relay-IP, signed with DATA_ENCRYPTION_KEY (which both
// hosts share), so rate limits on the new host still see each phone separately.
import http from "node:http";
import https from "node:https";
import { createHmac, timingSafeEqual } from "node:crypto";

const HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-connection",
  "transfer-encoding",
  "te",
  "trailer",
  "upgrade",
  "host",
]);
const WINDOW_MS = 5 * 60_000;

export function relaySignature(key, ip, window) {
  return createHmac("sha256", key).update(`relay|${ip}|${window}`).digest("hex");
}

/** The caller's IP when a relay we trust signed it, else null. */
export function relayedIp(req, env = process.env, now = Date.now()) {
  const key = env.DATA_ENCRYPTION_KEY;
  const ip = req.headers["x-relay-ip"];
  const sig = req.headers["x-relay-sig"];
  if (!key || typeof ip !== "string" || typeof sig !== "string" || !ip || ip.length > 64) return null;
  const w = Math.floor(now / WINDOW_MS);
  for (const win of [w, w - 1]) {
    const want = Buffer.from(relaySignature(key, ip, win));
    const got = Buffer.from(sig);
    if (want.length === got.length && timingSafeEqual(want, got)) return ip;
  }
  return null;
}

/** True when the request should be forwarded rather than redirected. */
export function shouldForward(req) {
  const path = (req.url || "/").split("?")[0];
  return path.startsWith("/api/") && !req.headers.origin;
}

export function createRelay(target, { env = process.env, clientIp, now = () => Date.now() } = {}) {
  const base = new URL(target);
  const lib = base.protocol === "https:" ? https : http;
  const basePath = base.pathname.replace(/\/$/, "");
  return http.createServer((req, res) => {
    const url = req.url || "/";
    if (url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ ok: true, relay: base.origin }));
    }
    if (!shouldForward(req)) {
      res.writeHead(308, { Location: `${base.origin}${basePath}${url}`, "Cache-Control": "no-store" });
      return res.end();
    }
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) if (!HOP.has(k) && !k.startsWith("x-relay-")) headers[k] = v;
    headers.host = base.host;
    const ip = clientIp(req);
    if (ip && env.DATA_ENCRYPTION_KEY) {
      headers["x-relay-ip"] = ip;
      headers["x-relay-sig"] = relaySignature(env.DATA_ENCRYPTION_KEY, ip, Math.floor(now() / WINDOW_MS));
    }
    const out = lib.request(
      { protocol: base.protocol, hostname: base.hostname, port: base.port || undefined, method: req.method, path: `${basePath}${url}`, headers, timeout: 120_000 },
      (up) => {
        const h = {};
        for (const [k, v] of Object.entries(up.headers)) if (!HOP.has(k)) h[k] = v;
        res.writeHead(up.statusCode || 502, h);
        up.pipe(res);
      },
    );
    out.on("timeout", () => out.destroy(new Error("timeout")));
    out.on("error", () => {
      if (!res.headersSent) res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "The HRMS server could not be reached. Try again in a minute." }));
    });
    req.pipe(out);
  });
}
