import { test } from "node:test";
import assert from "node:assert/strict";
import { openPglite } from "../server/pglite.js";
import { createAdmin } from "../server/db.js";
import { createApp } from "../server/index.js";
import { staffWith } from "../server/scope.js";
import { hrApprovers } from "../server/approval-chain.js";

const PW = "Temporary-pass-123";

async function world(t) {
  const db = await openPglite();
  await createAdmin(db, {
    name: "Owner",
    email: "owner@example.test",
    password: "Owner-password-123",
    companyName: "Alpha Ltd",
  });
  let nowMs = Date.parse("2026-11-02T10:00:00+05:30");
  const { server, app } = createApp({ db, clock: () => nowMs });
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
  const call = async (path, body, token, method) => {
    const res = await fetch(base + path, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, data: await res.json() };
  };
  // Phone-style sign-in, as in the other tests.
  const signIn = async (email, password = PW) => {
    const r = await call("/login", { email, password, native: true, device: { id: `phone-${email.replace(/[^A-Za-z0-9]/g, "-")}`.padEnd(16, "0").slice(0, 64), platform: "android", model: "T" } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data.token;
  };
  const owner = await signIn("owner@example.test", "Owner-password-123");
  const add = async (key, extra = {}) => {
    const r = await call(
      "/admin/employees",
      { name: key.toUpperCase(), email: `${key}@example.test`, password: PW, ...extra },
      owner,
    );
    if (r.status !== 201) return r;
    await db.prepare("UPDATE users SET must_change_password=0 WHERE id=?").run(r.data.id);
    return { id: r.data.id, token: await signIn(`${key}@example.test`) };
  };
  return { db, call, owner, add, app, tick: (h) => (nowMs += h * 3600000) };
}


test("a company can change the rights of the built-in HR, Payroll and Employee roles", async (t) => {
  const { db, call, owner, add } = await world(t);
  const hr = await add("hr", { role: "hr" });
  const emp = await add("emp");
  const me = async (tok) => (await call("/me", undefined, tok)).data.permissions;

  // Standard: plain HR cannot chat with candidates.
  assert.ok(!(await me(hr.token)).includes("candidatechat.use"));
  assert.equal((await call("/admin/candidate-chats", undefined, hr.token)).status, 403);
  const list = (await call("/admin/roles", undefined, owner)).data;
  const hrRow = list.built_in.find((r) => r.role === "hr");
  assert.equal(hrRow.editable, true);
  assert.equal(hrRow.edited, false);
  assert.equal(list.built_in.find((r) => r.role === "admin").editable, false);

  // Add "Chat with candidates" to HR: every HR user has it from their next request.
  const changed = await call("/admin/roles/built-in/hr", { permissions: [...hrRow.permissions, "candidatechat.use"] }, owner, "PUT");
  assert.equal(changed.status, 200, JSON.stringify(changed.data));
  assert.ok((await me(hr.token)).includes("candidatechat.use"));
  assert.equal((await call("/admin/candidate-chats", undefined, hr.token)).status, 200);
  const after = (await call("/admin/roles", undefined, owner)).data.built_in.find((r) => r.role === "hr");
  assert.equal(after.edited, true);
  assert.ok(after.permissions.includes("candidatechat.use"));
  assert.ok(!after.standard.includes("candidatechat.use"));
  const log = await db.prepare("SELECT detail FROM audit WHERE action='builtin_role_changed'").get();
  assert.deepEqual(JSON.parse(log.detail).added, ["candidatechat.use"]);

  // Take leave approval away: HR can no longer approve, and is no longer asked to.
  assert.ok((await hrApprovers(db, 1)).includes(hr.id));
  const without = after.permissions.filter((p) => p !== "leave.approve");
  assert.equal((await call("/admin/roles/built-in/hr", { permissions: without }, owner, "PUT")).status, 200);
  assert.ok(!(await me(hr.token)).includes("leave.approve"));
  assert.ok(!(await hrApprovers(db, 1)).includes(hr.id));
  assert.ok((await staffWith(db, 1, ["candidatechat.use"])).some((u) => u.id === hr.id));

  // Employee can be given a right, which also makes them count as staff for notices.
  assert.equal((await call("/admin/employees", undefined, emp.token)).status, 403);
  assert.equal((await call("/admin/roles/built-in/employee", { permissions: ["employees.read"] }, owner, "PUT")).status, 200);
  assert.equal((await call("/admin/employees", undefined, emp.token)).status, 200);
  assert.ok((await staffWith(db, 1, ["employees.read"])).some((u) => u.id === emp.id));
  // ...and an empty list is allowed for Employee (back to its own records only).
  assert.equal((await call("/admin/roles/built-in/employee", { permissions: [] }, owner, "PUT")).status, 200);
  assert.equal((await call("/admin/employees", undefined, emp.token)).status, 403);

  // Administrator and unknown roles cannot be changed; unknown rights are refused; HR needs one right.
  assert.equal((await call("/admin/roles/built-in/admin", { permissions: ["employees.read"] }, owner, "PUT")).status, 400);
  assert.equal((await call("/admin/roles/built-in/super_admin", { permissions: [] }, owner, "PUT")).status, 400);
  assert.equal((await call("/admin/roles/built-in/hr", { permissions: ["roles.assign"] }, owner, "PUT")).status, 400);
  assert.equal((await call("/admin/roles/built-in/hr", { permissions: [] }, owner, "PUT")).status, 400);
  // HR people cannot change roles themselves.
  assert.equal((await call("/admin/roles/built-in/hr", { permissions: ["employees.read"] }, hr.token, "PUT")).status, 403);

  // Reset to standard.
  const reset = await call("/admin/roles/built-in/hr", undefined, owner, "DELETE");
  assert.equal(reset.status, 200);
  assert.ok(!(await me(hr.token)).includes("candidatechat.use"));
  assert.ok((await me(hr.token)).includes("leave.approve"));
  assert.equal((await call("/admin/roles", undefined, owner)).data.built_in.find((r) => r.role === "hr").edited, false);
  const resetLog = JSON.parse((await db.prepare("SELECT detail FROM audit WHERE action='builtin_role_reset'").get()).detail);
  assert.deepEqual(resetLog.removed, ["candidatechat.use"]);
  assert.deepEqual(resetLog.added, ["leave.approve"]);
});
