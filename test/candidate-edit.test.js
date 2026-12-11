import { test } from "node:test";
import assert from "node:assert/strict";
import { openPglite } from "../server/pglite.js";
import { createAdmin } from "../server/db.js";
import { createApp } from "../server/index.js";

test("HR can edit a candidate after adding them; the history notes what changed", async (t) => {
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

  const job = (await call("/admin/openings", { title: "Sales Officer" })).data.id;
  const other = (await call("/admin/openings", { title: "Branch Manager" })).data.id;
  const id = (await call("/admin/candidates", { name: "Asha Rao", email: "asha@exmaple.test", phone: "9876500000", opening_id: job, notes: "Met at the fair" })).data.id;

  // A typing mistake in the email, a new phone and the right opening.
  const r = await call(`/admin/candidates/${id}`, { name: "Asha Rao", email: "asha@example.test", phone: "9876511111", opening_id: other, source: "", notes: "Met at the fair", skills: "Sales, Tally", experience_years: 3 }, "PATCH");
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.changed, ["email", "phone", "opening", "skills", "experience"]);
  const c = (await call(`/admin/candidates/${id}`)).data;
  assert.equal(c.email, "asha@example.test");
  assert.equal(c.phone, "9876511111");
  assert.equal(c.opening_id, other);
  assert.deepEqual(JSON.parse(c.skills), ["sales", "tally"]);
  const ev = c.events.find((e) => e.kind === "details_edited");
  assert.equal(ev.detail, "Changed: email, phone, opening, skills, experience");
  assert.equal(ev.actor_name, "Admin");

  // Saving with nothing changed adds no history line.
  const again = await call(`/admin/candidates/${id}`, { name: "Asha Rao", email: "asha@example.test", phone: "9876511111", opening_id: other, notes: "Met at the fair" }, "PATCH");
  assert.deepEqual(again.data.changed, []);
  assert.equal((await call(`/admin/candidates/${id}`)).data.events.filter((e) => e.kind === "details_edited").length, 1);

  // Clearing a field works; a name cannot be cleared; a bad email is refused.
  assert.equal((await call(`/admin/candidates/${id}`, { notes: "" }, "PATCH")).status, 200);
  assert.equal((await call(`/admin/candidates/${id}`)).data.notes, null);
  assert.equal((await call(`/admin/candidates/${id}`, { name: "" }, "PATCH")).status, 400);
  assert.equal((await call(`/admin/candidates/${id}`, { email: "not-an-email" }, "PATCH")).status, 400);

  // Not the same person twice in one opening's pipeline.
  const ravi = (await call("/admin/candidates", { name: "Ravi", email: "ravi@example.test", opening_id: other })).data.id;
  const dup = await call(`/admin/candidates/${ravi}`, { email: "ASHA@example.test" }, "PATCH");
  assert.equal(dup.status, 409);
  assert.equal((await call(`/admin/candidates/${ravi}`)).data.email, "ravi@example.test");
});
