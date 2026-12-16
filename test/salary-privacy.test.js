import { test } from "node:test";
import assert from "node:assert/strict";
import { openPglite } from "../server/pglite.js";
import { createAdmin } from "../server/db.js";
import { createApp } from "../server/index.js";

const PW = "Temporary-pass-123";

async function world(t) {
  const db = await openPglite();
  await createAdmin(db, { name: "Owner", email: "owner@example.test", password: "Owner-password-123", companyName: "Alpha Ltd" });
  const { server } = createApp({ db, clock: () => Date.parse("2026-11-05T10:00:00+05:30") });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => new Promise((resolve) => {
    server.close(async () => { await db.close(); resolve(); });
    server.closeAllConnections();
  }));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (path, body, token, method) => {
    const res = await fetch(base + path, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    return { status: res.status, data: /^[[{]/.test(text) ? JSON.parse(text) : text };
  };
  const signIn = async (email, password = PW) => {
    const r = await call("/login", { email, password, native: true, device: { id: `phone-${email.replace(/\W/g, "-")}`.padEnd(16, "0"), platform: "android", model: "T" } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data.token;
  };
  const owner = await signIn("owner@example.test", "Owner-password-123");
  const people = {};
  for (const [key, role] of [["hr", "hr"], ["pay", "payroll"], ["emp", "employee"]]) {
    const r = await call("/admin/employees", { name: key.toUpperCase(), email: `${key}@example.test`, password: PW, role }, owner);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    await db.prepare("UPDATE users SET must_change_password=0 WHERE id=?").run(r.data.id);
    people[key] = { id: r.data.id, token: await signIn(`${key}@example.test`) };
  }
  return { db, call, owner, hr: people.hr, pay: people.pay, emp: people.emp };
}

test("salaries are shown to payroll staff only", async (t) => {
  const { db, call, owner, hr, pay, emp } = await world(t);
  assert.equal((await call("/admin/payroll/components/seed-defaults", {}, pay.token)).status, 201);

  // HR keeps budgets and career changes, but not anyone's pay.
  assert.equal((await call("/admin/salary-allocation", undefined, hr.token)).status, 403);
  assert.equal((await call("/admin/salary-allocation/export", undefined, hr.token)).status, 403);
  const increment = { user_id: emp.id, kind: "increment", effective_date: "2026-11-01", monthly_gross: 43210 };
  assert.equal((await call("/admin/changes", increment, hr.token)).status, 403);

  const created = await call("/admin/changes", increment, owner);
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal((await call(`/admin/changes/${created.data.id}/apply`, {}, owner)).status, 200);
  const forHr = (await call("/admin/changes", undefined, hr.token)).data;
  assert.equal(forHr.length, 1);
  assert.doesNotMatch(JSON.stringify(forHr), /43210/);
  assert.match(JSON.stringify((await call("/admin/changes", undefined, owner)).data), /43210/);
  assert.equal((await call(`/admin/changes/${created.data.id}/letter`, undefined, hr.token)).status, 403);

  // The salary letter on the employee's file: theirs, and payroll's, not HR's.
  const letter = await db.prepare("SELECT id FROM documents WHERE user_id=? AND salary=1").get(emp.id);
  assert.ok(letter);
  const hrFile = (await call(`/documents?user_id=${emp.id}`, undefined, hr.token)).data;
  assert.equal(hrFile.filter((d) => d.id === letter.id).length, 0);
  assert.equal((await call(`/documents/${letter.id}/file`, undefined, hr.token)).status, 404);
  assert.equal((await call(`/documents/${letter.id}/file`, undefined, emp.token)).status, 200);
  assert.equal((await call(`/documents?user_id=${emp.id}`, undefined, owner)).data.filter((d) => d.id === letter.id).length, 1);

  // HR cannot take over a payroll login, or make themselves payroll.
  assert.equal((await call(`/admin/employees/${pay.id}`, { password: "Another-password-123" }, hr.token, "PATCH")).status, 403);
  assert.equal((await call(`/admin/employees/${hr.id}`, { role: "payroll" }, hr.token, "PATCH")).status, 403);
  assert.equal((await call("/admin/employees/temp-passwords", { ids: [pay.id] }, hr.token)).status, 403);
});
