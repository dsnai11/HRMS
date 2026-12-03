import { test } from "node:test";
import assert from "node:assert/strict";
import { openPglite } from "../server/pglite.js";
import { createAdmin } from "../server/db.js";
import { createApp } from "../server/index.js";
import { runFieldForce } from "../server/field-force/index.js";

const IST = (local) => Date.parse(`${local}+05:30`);
const PW = "Temporary-pass-123";

// The rest of the Synoriq BRD: the day plan (To-Do) by 9:30, automatic leave at 12:30 with
// its checks, the report email to HR with the manager in copy, and the dashboard and log.
test("Field Force BRD: day plan, automatic leave, HR email with manager in Cc, dashboard and log", async (t) => {
  // Mail goes through a stand-in for Resend.
  const mails = [];
  const realFetch = globalThis.fetch;
  const saved = { ...process.env };
  Object.assign(process.env, { RESEND_API_KEY: "test-key", MAIL_FROM: "HR <hr@example.test>" });
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("api.resend.com")) {
      mails.push(JSON.parse(init.body));
      return new Response("{}", { status: 200 });
    }
    return realFetch(url, init);
  };
  let nowMs = IST("2026-11-09T07:00:00"); // a Monday
  const db = await openPglite();
  await createAdmin(db, { name: "Admin", email: "admin@example.test", password: "Admin-password-123" });
  await db.prepare("UPDATE companies SET attendance_start_date='2026-01-01'").run();
  const { server, app } = createApp({ db, clock: () => nowMs });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        globalThis.fetch = realFetch;
        for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
        Object.assign(process.env, saved);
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
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    return { status: res.status, data: res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text, headers: res.headers };
  };
  const login = async (email) =>
    (
      await call("/login", {
        email,
        password: PW,
        native: true,
        device: { id: `${email.split("@")[0]}-phone-000001`, platform: "android", model: "Pixel" },
      })
    ).data.token;
  const admin = (await call("/login", { email: "admin@example.test", password: "Admin-password-123", native: true })).data.token;
  const site = (await call("/admin/workplaces", { name: "HO", latitude: 26.9124, longitude: 75.7873, radius: 150, max_accuracy: 50 }, admin)).data.id;
  const person = async (name, extra = {}) => {
    const id = (
      await call("/admin/employees", { name, email: `${name.toLowerCase()}@example.test`, password: PW, workplace_id: site, ...extra }, admin)
    ).data.id;
    await db.prepare("UPDATE users SET must_change_password=0 WHERE id=?").run(id);
    return id;
  };
  const boss = await person("Boss");
  await person("Hema", { role: "hr" });
  const ids = {
    asha: await person("Asha", { manager_id: boss }), // plans on time, punches in
    bala: await person("Bala", { manager_id: boss }), // plans late, says "on the way"
    esha: await person("Esha", { manager_id: boss }), // no reply: marked on leave, then punches in
    farah: await person("Farah", { manager_id: boss }), // has a second-half leave already
    gopal: await person("Gopal", { manager_id: boss }), // no reply: marked on leave, stays
    dev: await person("Dev", { manager_id: boss }), // not field staff
  };
  await call("/field-force/staff", { team: "sales", user_ids: [ids.asha, ids.bala, ids.esha, ids.farah, ids.gopal] }, admin, "PATCH");
  await call("/admin/leave-types/seed-defaults", {}, admin);
  const types = (await call("/admin/leave-types", undefined, admin)).data;
  const lwp = (Array.isArray(types) ? types : types.types).find((x) => x.code === "LWP");
  assert.ok(lwp, "Leave Without Pay exists");
  const punch = (id, local) =>
    db
      .prepare("INSERT INTO shifts(user_id,workplace_id,workplace_name,site_latitude,site_longitude,radius,max_accuracy,in_at,in_latitude,in_longitude,in_accuracy) VALUES(?,?,?,0,0,100,50,?,0,0,10)")
      .run(id, site, "HO", new Date(IST(local)).toISOString());
  const at = async (local) => {
    nowMs = IST(local);
    await runFieldForce(app);
  };
  const notes = (id) => db.prepare("SELECT title,body FROM notifications WHERE user_id=? AND kind='activation' ORDER BY id").all(id);

  // Settings: automatic leave needs a leave type; the plan time sits between morning and report.
  assert.equal((await call("/field-force/settings", { on: true, auto_leave: true }, admin, "PATCH")).status, 400);
  assert.equal((await call("/field-force/settings", { on: true, auto_leave: true, auto_leave_type_id: 99999 }, admin, "PATCH")).status, 400);
  assert.equal((await call("/field-force/settings", { on: true, plan_on: true, plan_by: "08:00" }, admin, "PATCH")).status, 400);
  assert.equal((await call("/field-force/settings", { on: true, plan_on: true, plan_by: "13:00" }, admin, "PATCH")).status, 400);
  const clock = (await call("/field-force/settings", { on: true, plan_on: true, auto_leave: true, auto_leave_type_id: lwp.id }, admin, "PATCH")).data;
  assert.deepEqual(
    { plan_on: clock.plan_on, plan_by: clock.plan_by, auto_leave: clock.auto_leave, type: clock.auto_leave_type_id },
    { plan_on: true, plan_by: "09:30", auto_leave: true, type: lwp.id },
  );

  // Farah applied for leave in the afternoon earlier.
  const pl = (Array.isArray(types) ? types : types.types).find((x) => x.code === "CL");
  const req = await db
    .prepare(
      "INSERT INTO leave_requests(company_id,user_id,leave_type_id,from_date,to_date,half_day,days,leave_year,reason,status,created_at) VALUES(1,?,?,?,?,'second',0.5,2026,'x','approved',?)",
    )
    .run(ids.farah, pl.id, "2026-11-09", "2026-11-09", new Date().toISOString());
  await db.prepare("INSERT INTO leave_days(request_id,user_id,day,session,paid) VALUES(?,?,?,'second',1)").run(Number(req.lastInsertRowid), ids.farah, "2026-11-09");

  // Asha writes her day plan at 9:00 from the phone app.
  nowMs = IST("2026-11-09T09:00:00");
  const asha = await login("asha@example.test");
  let mine = (await call("/field-force/plan", undefined, asha)).data;
  assert.deepEqual({ on: mine.plan_on, by: mine.plan_by, status: mine.status, editable: mine.editable }, { on: true, by: "09:30", status: "waiting", editable: true });
  assert.equal(mine.purposes.length, 6);
  assert.equal((await call("/field-force/plan", { items: [] }, asha, "PUT")).status, 400, "at least one place");
  assert.equal((await call("/field-force/plan", { items: [{ place: "  " }] }, asha, "PUT")).status, 400, "a place is needed");
  mine = (
    await call(
      "/field-force/plan",
      { items: [{ place: "Sharma Traders", area: "Mansarovar", purpose: "sourcing", time: "10:30" }, { place: "Vaishali market", purpose: "market", time: "99:00" }] },
      asha,
      "PUT",
    )
  ).data;
  assert.equal(mine.status, "on_time");
  assert.deepEqual(mine.items[1], { place: "Vaishali market", area: null, purpose: "market", time: null });
  const dev = await login("dev@example.test");
  assert.equal((await call("/field-force/plan", { items: [{ place: "X" }] }, dev, "PUT")).status, 403, "not field staff");
  await punch(ids.asha, "2026-11-09T09:10:00");

  // 9:30: a reminder to everyone without a plan, once; Farah's plan is still needed (her
  // leave is only in the afternoon).
  await at("2026-11-09T09:30:00");
  await at("2026-11-09T09:45:00");
  for (const who of ["bala", "esha", "farah", "gopal"])
    assert.equal((await notes(ids[who])).filter((n) => /day plan/.test(n.title)).length, 1, who);
  assert.equal((await notes(ids.asha)).filter((n) => /day plan/.test(n.title)).length, 0);

  // Bala plans late and says he is on the way.
  nowMs = IST("2026-11-09T10:15:00");
  const bala = await login("bala@example.test");
  assert.equal((await call("/field-force/plan", { items: [{ place: "Gupta Kirana" }] }, bala, "PUT")).data.status, "late");
  // A later change keeps the first save time.
  nowMs = IST("2026-11-09T10:20:00");
  mine = (await call("/field-force/plan", { items: [{ place: "Gupta Kirana" }, { place: "Jain Store" }] }, bala, "PUT")).data;
  assert.equal(mine.status, "late");
  assert.equal(mine.saved_at, new Date(IST("2026-11-09T10:15:00")).toISOString());
  assert.equal(mine.items.length, 2);
  await call("/field-force/reason", { reason: "on_the_way" }, bala);

  // 12:30: Esha and Gopal (no reply) are marked on Leave Without Pay; Bala (on the way) and
  // Farah (already has leave that day) are not.
  await at("2026-11-09T12:30:00");
  const auto = await db
    .prepare("SELECT user_id,status,days,leave_type_id,decided_by FROM leave_requests WHERE leave_type_id=? ORDER BY user_id")
    .all(lwp.id);
  assert.deepEqual(
    auto.map((r) => [r.user_id, r.status, Number(r.days), r.decided_by]),
    [[ids.esha, "approved", 1, null], [ids.gopal, "approved", 1, null]],
  );
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM leave_days WHERE user_id=? AND day='2026-11-09'").get(ids.gopal)).n, 2);
  assert.equal(
    Number((await db.prepare("SELECT days FROM leave_ledger WHERE user_id=? AND kind='used'").get(ids.gopal)).days),
    -1,
  );
  assert.match((await notes(ids.gopal)).at(-1).title, /marked on Leave Without Pay for today/);
  assert.ok(await db.prepare("SELECT 1 FROM audit WHERE action='ff_leave_marked'").get());

  // The email: one for Boss's team, to HR with Boss in copy, naming who was and was not marked.
  for (let i = 0; i < 50 && !mails.length; i++) await new Promise((r) => setTimeout(r, 20));
  const out = await db.prepare("SELECT to_email,cc,subject,body FROM email_outbox WHERE subject LIKE 'Field activation%'").all();
  assert.equal(out.length, 1);
  assert.deepEqual([out[0].to_email, out[0].cc], ["hema@example.test", "boss@example.test"]);
  assert.match(out[0].subject, /Boss's team/);
  assert.match(out[0].body, /Marked on leave automatically \(Leave Without Pay\), not punched in and no reason \(2\): Esha \(E\d+\); Gopal \(E\d+\)\./);
  assert.match(out[0].body, /Not marked on leave: Farah \(Already has leave for part of the day\)/);
  assert.match(out[0].body, /Said they are on the way, not punched in yet \(1\): Bala \(E\d+\)/);
  assert.match(out[0].body, /No day plan by the plan time \(3\): Esha \(E\d+\); Farah \(E\d+\); Gopal \(E\d+\)/);
  assert.ok(mails.some((m) => Array.isArray(m.cc) && m.cc.includes("boss@example.test")), "Resend got the copy");

  // Esha punches in at 13:00: her automatic leave is taken off, the balance put back.
  await punch(ids.esha, "2026-11-09T13:00:00");
  await at("2026-11-09T13:01:00");
  const undone = await db.prepare("SELECT status FROM leave_requests WHERE user_id=? AND leave_type_id=?").get(ids.esha, lwp.id);
  assert.equal(undone.status, "cancelled");
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM leave_days WHERE user_id=? AND day='2026-11-09'").get(ids.esha)).n, 0);
  assert.equal(Number((await db.prepare("SELECT COALESCE(SUM(days),0) n FROM leave_ledger WHERE user_id=?").get(ids.esha)).n), 0);
  assert.match((await notes(ids.esha)).at(-1).title, /automatic leave was removed/);
  await at("2026-11-09T13:05:00");
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM leave_ledger WHERE user_id=?").get(ids.esha)).n, 2, "undone once");

  // The day: statuses, plans and the leave note.
  const day = (await call("/field-force/day?date=2026-11-09", undefined, admin)).data;
  const of = (id) => day.people.find((p) => p.id === id);
  assert.deepEqual(
    [of(ids.asha).plan_status, of(ids.bala).plan_status, of(ids.esha).status, of(ids.gopal).status, of(ids.gopal).auto_leave],
    ["on_time", "late", "late", "leave", true],
  );
  assert.equal(of(ids.esha).auto_leave, false);
  assert.ok(of(ids.esha).leave_undone_at);

  // Dashboard and log.
  const dash = await call("/field-force/dashboard?from=2026-11-09&to=2026-11-10", undefined, admin);
  assert.equal(dash.status, 200);
  const d0 = dash.data.days[0];
  assert.equal(d0.day, "2026-11-09");
  assert.equal(d0.working, 5);
  assert.equal(d0.auto_leave, 1);
  assert.equal(d0.plans.on_time, 1);
  assert.equal(d0.plans.late, 1);
  assert.equal(dash.data.days.length, 2);
  assert.equal((await call("/field-force/dashboard?from=2026-10-01&to=2026-11-10", undefined, admin)).status, 400, "31 days at most");
  assert.equal((await call("/field-force/dashboard", undefined, dev)).status, 403);
  const log = (await call("/field-force/log?from=2026-11-09&to=2026-11-09", undefined, admin)).data.rows;
  const ashaRow = log.find((r) => r.user_id === ids.asha);
  assert.equal(ashaRow.plan, "Day plan in on time");
  assert.equal(ashaRow.first_in, "09:10");
  assert.match(ashaRow.plan_places, /Sharma Traders, Mansarovar \(New business \/ sourcing\); Vaishali market \(Market visit\)/);
  assert.match(log.find((r) => r.user_id === ids.esha).leave, /Leave Without Pay marked 12:30, removed 13:01 \(punched in\)/);
  const csv = await call("/field-force/log?from=2026-11-09&to=2026-11-09&format=csv", undefined, admin);
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get("content-disposition"), /field-force-2026-11-09-to-2026-11-09\.csv/);
  assert.match(csv.data.split("\r\n")[0], /^"Date","Employee code","Name","Team"/);
  assert.equal(csv.data.split("\r\n").length, 6, "header and five field staff");
  assert.ok(await db.prepare("SELECT 1 FROM audit WHERE action='ff_log_exported'").get());
});
