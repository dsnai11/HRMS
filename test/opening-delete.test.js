import { test } from "node:test";
import assert from "node:assert/strict";
import { openPglite } from "../server/pglite.js";
import { createAdmin } from "../server/db.js";
import { createApp } from "../server/index.js";

test("an opening can be deleted; its candidates are kept; one with offers or hires cannot be", async (t) => {
  const db = await openPglite();
  await createAdmin(db, { name: "Admin", email: "admin@example.test", password: "Admin-password-123" });
  const { server } = createApp({ db });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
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
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const token = (
    await (await fetch(`${base}/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "admin@example.test", password: "Admin-password-123", native: true }) })).json()
  ).token;
  const call = async (path, body, method = body === undefined ? "GET" : "POST") => {
    const res = await fetch(base + path, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };

  // No candidates: deleted at once.
  const empty = (await call("/admin/openings", { title: "Made by mistake" })).data.id;
  assert.equal((await call(`/admin/openings/${empty}`, undefined, "DELETE")).status, 200);
  assert.ok(!(await call("/admin/openings")).data.some((o) => o.id === empty));
  assert.equal((await call(`/admin/openings/${empty}`, undefined, "DELETE")).status, 400, "already gone");

  // With candidates: HR is asked first; the candidates stay, under no opening.
  const job = (await call("/admin/openings", { title: "Sales Officer" })).data.id;
  const cand = (await call("/admin/candidates", { name: "Asha", email: "asha@example.test", opening_id: job })).data.id;
  const ask = await call(`/admin/openings/${job}`, undefined, "DELETE");
  assert.equal(ask.status, 409);
  assert.equal(ask.data.code, "opening_has_candidates");
  const del = await call(`/admin/openings/${job}?candidates=keep`, undefined, "DELETE");
  assert.equal(del.status, 200);
  assert.equal(del.data.candidates_kept, 1);
  const c = (await call(`/admin/candidates/${cand}`)).data;
  assert.equal(c.opening_id, null);
  assert.ok(c.events.some((e) => e.kind === "opening_deleted"));

  // Someone was hired through it: it must be closed instead.
  const real = (await call("/admin/openings", { title: "Branch Manager" })).data.id;
  const hired = (await call("/admin/candidates", { name: "Ravi", email: "ravi@example.test", opening_id: real })).data.id;
  await db.prepare("UPDATE candidates SET stage='hired' WHERE id=?").run(hired);
  const refused = await call(`/admin/openings/${real}?candidates=keep`, undefined, "DELETE");
  assert.equal(refused.status, 409);
  assert.equal(refused.data.code, "opening_in_use");
  assert.match(refused.data.error, /Close it instead/);
});
