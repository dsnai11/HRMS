import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { openPglite } from "../server/pglite.js";
import { createAdmin } from "../server/db.js";
import { createApp } from "../server/index.js";

const PW = "Temporary-pass-123";
const ENV = {
  DATA_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  GOOGLE_CLIENT_ID: "client-123.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "test-secret",
  APP_URL: "https://hr.example.test",
};

function useEnv(t, values) {
  const prev = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
  Object.assign(process.env, values);
  t.after(() => {
    for (const [k, v] of Object.entries(prev)) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  });
}

async function world(t) {
  let nowMs = Date.parse("2026-11-05T10:00:00+05:30");
  const db = await openPglite();
  await createAdmin(db, { name: "Owner", email: "owner@example.test", password: "Owner-password-123", companyName: "Alpha Ltd" });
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
  const root = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, body, token, method = "POST") => {
    const res = await fetch(`${root}/api${path}`, {
      method: method !== "POST" ? method : body === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    return { status: res.status, data: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text };
  };
  const secrets = new Map();
  const signIn = async (email, password = PW) => {
    const id = `phone-${email.replace(/[^A-Za-z0-9]/g, "-")}`.padEnd(16, "0").slice(0, 64);
    const r = await call("/login", { email, password, native: true, device: { id, platform: "android", model: "T", secret: secrets.get(id) } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    if (r.data.deviceSecret) secrets.set(id, r.data.deviceSecret);
    return r.data.token;
  };
  const owner = await signIn("owner@example.test", "Owner-password-123");
  const site = (await call("/admin/workplaces", { name: "Office", latitude: 26.9, longitude: 75.8, radius: 150, max_accuracy: 50 }, owner)).data.id;
  const people = {};
  const add = async (key, extra = {}) => {
    const r = await call("/admin/employees", { name: key.toUpperCase(), email: `${key}@example.test`, password: PW, workplace_id: site, date_of_joining: "2026-01-01", ...extra }, owner);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    await db.prepare("UPDATE users SET must_change_password=0 WHERE id=?").run(r.data.id);
    people[key] = { id: r.data.id, token: await signIn(`${key}@example.test`) };
  };
  await add("hr", { role: "hr" });
  await add("hr2", { role: "hr" });
  await add("mgr");
  await add("emp");
  const mails = [];
  app.notify.mail = async (...a) => (mails.push(a), true);
  return { db, app, root, call, owner, people, mails, setNow: (iso) => (nowMs = Date.parse(iso)) };
}

// A pretend Google: answers sign-in and calendar calls, and records them.
function fakeGoogle(app) {
  const calls = [];
  let fail = null;
  app.googleFetch = async (url, opts = {}) => {
    const body = opts.body instanceof URLSearchParams ? Object.fromEntries(opts.body) : opts.body ? JSON.parse(opts.body) : null;
    calls.push({ url: String(url), method: opts.method ?? "GET", body, auth: opts.headers?.Authorization });
    const json = (status, x) => new Response(JSON.stringify(x), { status, headers: { "Content-Type": "application/json" } });
    if (String(url).startsWith("https://oauth2.googleapis.com/token")) {
      if (body.grant_type === "authorization_code") {
        const idToken = ["x", Buffer.from(JSON.stringify({ email: "hr@alpha.test" })).toString("base64url"), "y"].join(".");
        return json(200, { access_token: "at-1", expires_in: 3600, refresh_token: "rt-secret-1", scope: "openid email https://www.googleapis.com/auth/calendar.events", id_token: idToken });
      }
      return json(200, { access_token: "at-2", expires_in: 3600 });
    }
    if (String(url).startsWith("https://oauth2.googleapis.com/revoke")) return json(200, {});
    if (fail) return json(fail, { error: { message: "Request had invalid credentials." } });
    if (opts.method === "POST") return json(200, { id: "ev-1", hangoutLink: "https://meet.google.com/abc-defg-hij" });
    if (opts.method === "PATCH") return json(200, { id: "ev-1" });
    if (opts.method === "DELETE") return new Response(null, { status: 204 });
    return json(404, {});
  };
  return { calls, failWith: (s) => (fail = s) };
}

const icsOf = (m) => Buffer.from(m[4][0].content, "base64").toString();

test("video interviews get a Google Meet link sent to the candidate, panel, hiring manager and HR; moves, reminders and cancels follow", async (t) => {
  useEnv(t, ENV);
  const w = await world(t);
  const { call, people, mails, db, app } = w;
  const hr = people.hr.token;
  const google = fakeGoogle(app);

  // Only HR sees the settings; the server is ready but nothing is connected yet.
  assert.equal((await call("/admin/meetings", undefined, people.emp.token)).status, 403);
  let m = (await call("/admin/meetings", undefined, hr)).data;
  assert.equal(m.ready, true);
  assert.deepEqual(m.missing, []);
  assert.equal(m.connected, false);
  assert.equal(m.redirect_uri, "https://hr.example.test/api/admin/meetings/google/callback");

  const opening = (await call("/admin/openings", { title: "Credit Officer", hiring_manager_id: people.mgr.id }, hr)).data.id;
  const cand = (await call("/admin/candidates", { name: "Riya Jain", email: "riya@example.test", opening_id: opening }, hr)).data.id;
  const book = (at, extra = {}) =>
    call(`/admin/candidates/${cand}/interviews`, { round_name: "Round 1", interviewer_ids: [people.emp.id], scheduled_at: at, mode: "video", duration_minutes: 45, ...extra }, hr);

  // Not connected: still booked, with a clear message why there is no link.
  const early = await book(new Date(Date.parse("2026-11-06T11:00:00+05:30")).toISOString());
  assert.equal(early.status, 201, JSON.stringify(early.data));
  assert.match(early.data.meeting_problem, /Google Meet is not connected/);
  assert.equal(early.data.meeting_url ?? null, null);
  await call(`/admin/interviews/${early.data.ids[0]}`, { status: "cancelled" }, hr, "PATCH");

  // Connecting: Google's page, then back with a one-time code.
  const start = await call("/admin/meetings/google/start", {}, hr);
  assert.equal(start.status, 200);
  const url = new URL(start.data.url);
  assert.equal(url.host, "accounts.google.com");
  assert.equal(url.searchParams.get("client_id"), ENV.GOOGLE_CLIENT_ID);
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.match(url.searchParams.get("scope"), /calendar\.events/);
  const state = url.searchParams.get("state");
  // A made-up code is refused.
  const forged = await fetch(`${w.root}/api/admin/meetings/google/callback?state=nope&code=x`);
  assert.equal(forged.status, 400);
  const back = await fetch(`${w.root}/api/admin/meetings/google/callback?state=${state}&code=code-1`);
  assert.equal(back.status, 200);
  assert.match(await back.text(), /Google Meet connected/);
  // The same code cannot be used twice.
  assert.equal((await fetch(`${w.root}/api/admin/meetings/google/callback?state=${state}&code=code-1`)).status, 400);
  const row = await db.prepare("SELECT * FROM meeting_settings").get();
  assert.ok(row.token_enc && !row.token_enc.includes("rt-secret-1"), "the Google sign-in is kept encrypted");
  m = (await call("/admin/meetings", undefined, hr)).data;
  assert.equal(m.connected, true);
  assert.equal(m.account_email, "hr@alpha.test");

  // A copy address for HR's shared mailbox.
  assert.equal((await call("/admin/meetings", { copy_email: "not-an-email" }, hr, "PUT")).status, 400);
  assert.equal((await call("/admin/meetings", { copy_email: "hr-desk@alpha.test" }, hr, "PUT")).status, 200);

  // Booking a video round with no link: a Meet link is made and sent to everyone.
  mails.length = 0;
  const when = new Date(Date.parse("2026-11-10T11:00:00+05:30")).toISOString();
  const r = await book(when);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.meeting_url, "https://meet.google.com/abc-defg-hij");
  assert.equal(r.data.meeting_problem, undefined);
  const created = google.calls.find((c) => c.method === "POST" && c.url.includes("/calendar/v3/"));
  assert.match(created.url, /conferenceDataVersion=1/);
  assert.match(created.url, /sendUpdates=none/, "Google sends nothing itself; the HRMS sends its own mail");
  assert.equal(created.auth, "Bearer at-2");
  assert.deepEqual(
    created.body.attendees.map((a) => a.email).sort(),
    ["emp@example.test", "hr-desk@alpha.test", "hr@example.test", "mgr@example.test", "riya@example.test"],
  );
  assert.equal(created.body.conferenceData.createRequest.conferenceSolutionKey.type, "hangoutsMeet");
  const iv = await db.prepare("SELECT * FROM interviews WHERE id=?").get(r.data.ids[0]);
  assert.equal(iv.meeting_url, "https://meet.google.com/abc-defg-hij");
  assert.equal(iv.calendar_event_id, "ev-1");
  const to = mails.map((x) => x[1]).sort();
  assert.deepEqual(to, ["emp@example.test", "hr-desk@alpha.test", "hr@example.test", "mgr@example.test", "riya@example.test"]);
  for (const x of mails) {
    assert.match(x[3], /https:\/\/meet\.google\.com\/abc-defg-hij/, `link in the mail to ${x[1]}`);
    assert.equal(x[4]?.[0]?.filename, "interview.ics", `calendar invite for ${x[1]}`);
    assert.match(icsOf(x), /URL:https:\/\/meet\.google\.com\/abc-defg-hij/);
    assert.match(icsOf(x), /SEQUENCE:0/);
  }
  // The portal bell too, for the panel, the hiring manager and HR.
  const bells = await db.prepare("SELECT DISTINCT user_id FROM notifications WHERE title LIKE 'Interview scheduled%'").all();
  assert.deepEqual(bells.map((b) => b.user_id).sort((a, b) => a - b), [people.hr.id, people.mgr.id, people.emp.id].sort((a, b) => a - b));

  // Moved: the same link, new time, everyone told with an updated invite.
  mails.length = 0;
  const later = new Date(Date.parse("2026-11-10T15:00:00+05:30")).toISOString();
  const mv = await call(`/admin/interviews/${r.data.ids[0]}`, { scheduled_at: later }, hr, "PATCH");
  assert.equal(mv.status, 200, JSON.stringify(mv.data));
  const patch = google.calls.find((c) => c.method === "PATCH");
  assert.match(patch.url, /events\/ev-1/);
  assert.equal(patch.body.start.dateTime, later);
  assert.equal(mails.length, 5);
  assert.match(mails[0][2], /^Interview moved/);
  assert.match(icsOf(mails[0]), /SEQUENCE:1/);
  assert.match(icsOf(mails[0]), /DTSTART:20261110T093000Z/);

  // Reminder about an hour before: once only, with the link.
  mails.length = 0;
  w.setNow("2026-11-10T14:05:00+05:30");
  await app.sendInterviewReminders();
  assert.equal(mails.length, 5);
  assert.match(mails[0][2], /^Reminder/);
  assert.ok(mails.every((x) => x[3].includes("https://meet.google.com/abc-defg-hij")));
  await app.sendInterviewReminders();
  assert.equal(mails.length, 5, "no second reminder");

  // Cancelled: the Google event is removed and everyone's calendar entry goes away.
  mails.length = 0;
  const cx = await call(`/admin/interviews/${r.data.ids[0]}`, { status: "cancelled" }, hr, "PATCH");
  assert.equal(cx.status, 200);
  assert.ok(google.calls.some((c) => c.method === "DELETE" && c.url.includes("events/ev-1")));
  assert.equal(mails.length, 5);
  assert.match(mails[0][2], /^Interview cancelled/);
  assert.equal(mails[0][4][0].filename, "interview-cancelled.ics");
  assert.match(icsOf(mails[0]), /METHOD:CANCEL/);
  assert.match(icsOf(mails[0]), /STATUS:CANCELLED/);
  assert.match(icsOf(mails[0]), /SEQUENCE:2/);

  // Google refuses (sign-in withdrawn): the round is still booked, HR is told why.
  w.setNow("2026-11-11T10:00:00+05:30");
  google.failWith(401);
  const broken = await book(new Date(Date.parse("2026-11-12T11:00:00+05:30")).toISOString());
  assert.equal(broken.status, 201);
  assert.match(broken.data.meeting_problem, /could not be made.*Connect Google Meet again/);
  assert.match((await call("/admin/meetings", undefined, hr)).data.last_error, /Connect Google Meet again/);

  // A typed-in link is used as it is: no Google call.
  google.failWith(null);
  const before = google.calls.length;
  const typed = await book(new Date(Date.parse("2026-11-13T11:00:00+05:30")).toISOString(), { location: "https://teams.example/x" });
  assert.equal(typed.status, 201);
  assert.equal(google.calls.length, before);

  // Disconnecting withdraws the access at Google too.
  assert.equal((await call("/admin/meetings/google", undefined, hr, "DELETE")).status, 200);
  assert.ok(google.calls.some((c) => c.url.startsWith("https://oauth2.googleapis.com/revoke")));
  assert.equal((await call("/admin/meetings", undefined, hr)).data.connected, false);
});

test("Google Meet setup says what the server still needs", async (t) => {
  useEnv(t, { ...ENV, GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" });
  const w = await world(t);
  const hr = w.people.hr.token;
  const m = (await w.call("/admin/meetings", undefined, hr)).data;
  assert.equal(m.ready, false);
  assert.deepEqual(m.missing, ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]);
  assert.equal((await w.call("/admin/meetings/google/start", {}, hr)).status, 409);
});

test("each opening has a recruiter, and the scorecard shows who hires the most", async (t) => {
  const w = await world(t);
  const { call, people, db } = w;
  const hr = people.hr.token;

  // The creator is the recruiter unless another is chosen; it can be changed later.
  const a = (await call("/admin/openings", { title: "Credit Officer" }, hr)).data.id;
  const b = (await call("/admin/openings", { title: "Branch Manager", recruiter_id: people.hr2.id }, hr)).data.id;
  const list = (await call("/admin/openings", undefined, hr)).data;
  assert.equal(list.find((o) => o.id === a).recruiter_id, people.hr.id);
  assert.equal(list.find((o) => o.id === a).recruiter_name, "HR");
  assert.equal(list.find((o) => o.id === b).recruiter_name, "HR2");
  assert.equal((await call("/admin/openings", { title: "X", recruiter_id: 999999 }, hr)).status, 400);

  // Candidates: HR's opening gets 2 (one hired), HR2's gets 3 (two hired).
  const cand = async (name, opening) => (await call("/admin/candidates", { name, email: `${name}@example.test`, opening_id: opening }, hr)).data.id;
  const hire = (id, at) =>
    db.prepare("INSERT INTO candidate_events(candidate_id,kind,detail,actor_id,created_at) VALUES(?,?,?,?,?)").run(id, "hired", null, people.hr.id, at);
  const c1 = await cand("c1", a);
  await cand("c2", a);
  const c3 = await cand("c3", b);
  const c4 = await cand("c4", b);
  await cand("c5", b);
  await hire(c1, "2026-11-15T10:00:00.000Z");
  await hire(c3, "2026-11-25T10:00:00.000Z");
  await hire(c4, "2026-11-20T10:00:00.000Z");

  assert.equal((await call("/admin/recruitment/recruiters", undefined, people.emp.token)).status, 403);
  const sc = (await call("/admin/recruitment/recruiters?from=2026-11-01&to=2026-11-30", undefined, hr)).data;
  assert.equal(sc.from, "2026-11-01");
  assert.deepEqual(
    sc.recruiters.map((r) => [r.name, r.candidates, r.hires, r.hire_rate, r.open_openings]),
    [
      ["HR2", 3, 2, 66.7, 1],
      ["HR", 2, 1, 50, 1],
    ],
  );
  assert.equal(sc.recruiters[1].avg_days_to_hire, 10);

  // A date range with nothing in it.
  const none = (await call("/admin/recruitment/recruiters?from=2026-12-01&to=2026-12-31", undefined, hr)).data;
  assert.deepEqual(none.recruiters.map((r) => [r.name, r.hires]), [["HR", 0], ["HR2", 0]]);
  assert.equal((await call("/admin/recruitment/recruiters?from=2026-12-31&to=2026-12-01", undefined, hr)).status, 400);

  // For Excel.
  const csv = await fetch(`${w.root}/api/admin/recruitment/recruiters?from=2026-11-01&to=2026-11-30&format=csv`, { headers: { Authorization: `Bearer ${hr}` } });
  assert.match(csv.headers.get("content-disposition"), /Recruiter-scorecard-2026-11-01-to-2026-11-30\.csv/);
  const lines = (await csv.text()).replace(/^﻿/, "").split("\r\n");
  assert.match(lines[0], /^"?Recruiter"?,/);
  assert.match(lines[1], /^"?HR2"?,/);
  assert.equal(lines.length, 3);
});
