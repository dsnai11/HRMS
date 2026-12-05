import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createRelay, relayedIp, relaySignature, shouldForward } from "../server/relay.js";
import { clientIp } from "../server/http.js";

const KEY = Buffer.alloc(32, 7).toString("base64");
const listen = (server) =>
  new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${server.address().port}`)));

test("relay forwards phone API calls and redirects browser pages", async (t) => {
  const seen = [];
  const upstream = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body, ip: relayedIp(req, { DATA_ENCRYPTION_KEY: KEY }) });
      res.writeHead(201, { "Content-Type": "application/json", "Set-Cookie": "s=1; HttpOnly" });
      res.end(JSON.stringify({ ok: true }));
    });
  });
  const target = await listen(upstream);
  const relay = createRelay(target, { env: { DATA_ENCRYPTION_KEY: KEY }, clientIp: () => "203.0.113.9" });
  const base = await listen(relay);
  t.after(() => {
    relay.close();
    upstream.close();
  });

  // Phone app: forwarded with its token, body and the signed caller IP.
  const r = await fetch(`${base}/api/attendance/punch?x=1`, {
    method: "POST",
    headers: { Authorization: "Bearer abc", "Content-Type": "application/json", "X-Relay-IP": "1.2.3.4" },
    body: JSON.stringify({ lat: 1 }),
  });
  assert.equal(r.status, 201);
  assert.deepEqual(await r.json(), { ok: true });
  assert.equal(r.headers.get("set-cookie"), "s=1; HttpOnly");
  assert.deepEqual(seen[0], { method: "POST", url: "/api/attendance/punch?x=1", auth: "Bearer abc", body: '{"lat":1}', ip: "203.0.113.9" });

  // Browser page and old email links: redirect to the same path on the new host.
  const page = await fetch(`${base}/test.html?t=tok`, { redirect: "manual" });
  assert.equal(page.status, 308);
  assert.equal(page.headers.get("location"), `${target}/test.html?t=tok`);
  const fromBrowser = await fetch(`${base}/api/me`, { redirect: "manual", headers: { Origin: base } });
  assert.equal(fromBrowser.status, 308);

  // Health is answered by the relay itself.
  const h = await (await fetch(`${base}/health`)).json();
  assert.equal(h.ok, true);
  assert.equal(seen.length, 1);
});

test("relay says so when the new host is down", async () => {
  const relay = createRelay("http://127.0.0.1:1", { env: {}, clientIp: () => "1.1.1.1" });
  const base = await listen(relay);
  const r = await fetch(`${base}/api/me`);
  assert.equal(r.status, 502);
  relay.close();
});

test("only a correctly signed relay IP is trusted", () => {
  const now = 1_800_000_000_000;
  const w = Math.floor(now / 300000);
  const env = { DATA_ENCRYPTION_KEY: KEY };
  const req = (ip, sig) => ({ headers: { "x-relay-ip": ip, "x-relay-sig": sig }, socket: { remoteAddress: "9.9.9.9" } });
  assert.equal(relayedIp(req("5.5.5.5", relaySignature(KEY, "5.5.5.5", w)), env, now), "5.5.5.5");
  assert.equal(relayedIp(req("5.5.5.5", relaySignature(KEY, "5.5.5.5", w - 1)), env, now), "5.5.5.5");
  assert.equal(relayedIp(req("5.5.5.5", relaySignature(KEY, "5.5.5.5", w - 2)), env, now), null);
  assert.equal(relayedIp(req("6.6.6.6", relaySignature(KEY, "5.5.5.5", w)), env, now), null);
  assert.equal(relayedIp(req("5.5.5.5", "bad"), env, now), null);
  assert.equal(relayedIp(req("5.5.5.5", relaySignature(KEY, "5.5.5.5", w)), {}, now), null);
  // A forged header without the key falls back to the normal address.
  assert.equal(clientIp(req("5.5.5.5", "forged"), { TRUST_PROXY_HOPS: "0" }), "9.9.9.9");
  assert.equal(shouldForward({ url: "/api/x", headers: {} }), true);
  assert.equal(shouldForward({ url: "/", headers: {} }), false);
  assert.equal(shouldForward({ url: "/api/x", headers: { origin: "https://a" } }), false);
});

test("keep-warm pings the old address straight away and then on a timer", async () => {
  const { keepWarm } = await import("../server/index.js");
  assert.equal(keepWarm(""), null, "off when not set");
  const calls = [];
  const timer = keepWarm("https://old.example.test/health", { every: 20, fetchImpl: async (u) => calls.push(u) });
  await new Promise((r) => setTimeout(r, 70));
  clearInterval(timer);
  assert.ok(calls.length >= 3, `pinged ${calls.length} times`);
  assert.equal(calls[0], "https://old.example.test/health");
});
