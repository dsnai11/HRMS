import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openPglite } from "../server/pglite.js";
import { createAdmin } from "../server/db.js";
import { createApp } from "../server/index.js";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

async function world(t) {
  const db = await openPglite();
  await createAdmin(db, { name: "Admin", email: "admin@example.test", password: "Admin-password-123" });
  const { server, app } = createApp({ db });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(async () => {
          await db.close();
          resolve();
        });
        server.closeAllConnections();
      }),
  );
  const base = `http://127.0.0.1:${server.address().port}`;
  const token = (
    await (
      await fetch(`${base}/api/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "admin@example.test", password: "Admin-password-123", native: true }),
      })
    ).json()
  ).token;
  // A pretend OpenStreetMap that records what it was asked.
  const asked = [];
  let answer = 200;
  app.tileFetch = async (url, opts) => {
    asked.push({ url, headers: opts.headers });
    return answer === 200 ? new Response(PNG, { status: 200 }) : new Response("blocked", { status: answer });
  };
  const get = (path, auth = true) => fetch(base + path, { headers: auth ? { Authorization: `Bearer ${token}` } : {} });
  return { get, asked, setAnswer: (s) => (answer = s) };
}

test("map pictures come through the HRMS server, identified, and are fetched once", async (t) => {
  const prev = process.env.APP_URL;
  process.env.APP_URL = "https://hr.example.test/";
  t.after(() => (prev === undefined ? delete process.env.APP_URL : (process.env.APP_URL = prev)));
  const { get, asked, setAnswer } = await world(t);

  const r = await get("/api/map-tiles/5/22/14.png");
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "image/png");
  assert.match(r.headers.get("cache-control"), /max-age=604800/);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), PNG);
  assert.equal(asked[0].url, "https://tile.openstreetmap.org/5/22/14.png");
  // Says who is asking, as OpenStreetMap's usage policy requires.
  assert.match(asked[0].headers["User-Agent"], /HR portal \(https:\/\/hr\.example\.test\)/);
  assert.equal(asked[0].headers.Referer, "https://hr.example.test/");

  // The same picture again (or two people at once) is not fetched again.
  await Promise.all([get("/api/map-tiles/5/22/14.png"), get("/api/map-tiles/5/22/14.png")]);
  assert.equal(asked.length, 1);

  // Signed-in staff only: not an open relay.
  assert.equal((await get("/api/map-tiles/5/22/15.png", false)).status, 401);
  // Only real map squares.
  for (const bad of ["/api/map-tiles/20/0/0.png", "/api/map-tiles/2/4/0.png", "/api/map-tiles/2/0/-1.png", "/api/map-tiles/a/b/c.png"])
    assert.equal((await get(bad)).status, 404, bad);
  assert.equal(asked.length, 1, "nothing invalid reached OpenStreetMap");

  // If OpenStreetMap refuses, the map shows an empty square, not a broken page.
  setAnswer(403);
  const refused = await get("/api/map-tiles/6/44/28.png");
  assert.equal(refused.status, 502);
});

test("both maps use the server's map pictures, and the page allows no outside pictures", () => {
  for (const file of ["public/punchmap.js", "public/field-force.js"]) {
    const src = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    assert.match(src, /L\.tileLayer\("\/api\/map-tiles\/\{z\}\/\{x\}\/\{y\}\.png"/, file);
    assert.doesNotMatch(src, /tile\.openstreetmap\.org\/\{z\}/, file);
  }
});
