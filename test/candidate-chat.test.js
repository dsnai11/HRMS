import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { openPglite } from "../server/pglite.js";
import { createAdmin } from "../server/db.js";
import { createApp } from "../server/index.js";
import { checkMedia } from "../server/routes/candidate-chat.js";

const PW = "Temporary-pass-123";
const PDF = Buffer.from("%PDF-1.4\n%test\n").toString("base64");
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").toString("base64");
const WEBM = Buffer.from("1a45dfa39f4286810142f7810142f2", "hex").toString("base64");
const EXE = Buffer.from("MZ\x90\x00 not a pdf").toString("base64");

function useEnv(t, values) {
  const prev = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
  Object.assign(process.env, values);
  t.after(() => {
    for (const [k, v] of Object.entries(prev)) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  });
}

async function world(t) {
  let nowMs = Date.parse("2026-12-08T10:00:00+05:30");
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
  const call = async (path, body, token, method = "POST", extra = {}) => {
    const res = await fetch(`${root}/api${path}`, {
      method: method !== "POST" ? method : body === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, data: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text };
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
  // The standard Recruiter role (which carries "Chat with candidates").
  await call("/admin/roles/templates", { names: ["Recruiter"] }, owner);
  const roles = (await call("/admin/roles", undefined, owner)).data.custom;
  const recruiterRole = roles.find((r) => r.name === "Recruiter").id;
  const people = {};
  const add = async (key, extra = {}) => {
    const r = await call("/admin/employees", { name: key.toUpperCase(), email: `${key}@example.test`, password: PW, workplace_id: site, date_of_joining: "2026-01-01", ...extra }, owner);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    await db.prepare("UPDATE users SET must_change_password=0 WHERE id=?").run(r.data.id);
    people[key] = { id: r.data.id, token: await signIn(`${key}@example.test`) };
  };
  await add("rec", { role: "custom", custom_role_id: recruiterRole });
  await add("rec2", { role: "custom", custom_role_id: recruiterRole });
  await add("hr", { role: "hr" });
  await add("emp");
  const mails = [];
  app.notify.mail = async (...a) => (mails.push(a), true);
  return { db, app, root, call, owner, people, mails, setNow: (iso) => (nowMs = Date.parse(iso)) };
}

const linkIn = (mail) => mail[3].match(/https:\/\/hr\.example\.test\/candidate-chat\.html#([A-Za-z0-9_-]+)/)?.[1];

test("files in a candidate chat are checked by their real content", () => {
  assert.equal(checkMedia({ name: "pan.pdf", mime: "application/pdf", data: PDF }).mime, "application/pdf");
  assert.equal(checkMedia({ mime: "audio/webm;codecs=opus", data: WEBM }, { voice: true }).name, "Voice message.webm");
  assert.throws(() => checkMedia({ name: "x.pdf", mime: "application/pdf", data: EXE }), /does not look like a PDF/);
  assert.throws(() => checkMedia({ name: "x.exe", mime: "application/x-msdownload", data: EXE }), /cannot be sent/);
  assert.throws(() => checkMedia({ mime: "application/pdf", data: PDF }, { voice: true }), /voice recording type/);
  const big = Buffer.alloc(10 * 1024 * 1024 + 10, 0);
  big.write("%PDF");
  assert.throws(() => checkMedia({ name: "big.pdf", mime: "application/pdf", data: big.toString("base64") }), /up to 10 MB/);
});

test("a recruiter opens a chat, the candidate confirms who they are, and they exchange messages, voice and documents", async (t) => {
  useEnv(t, { APP_URL: "https://hr.example.test", DATA_ENCRYPTION_KEY: randomBytes(32).toString("base64") });
  const w = await world(t);
  const { call, people, mails, db, owner } = w;
  const rec = people.rec.token;

  const opening = (await call("/admin/openings", { title: "Credit Officer", location: "Jaipur" }, owner)).data.id;
  const cand = (await call("/admin/candidates", { name: "Riya Jain", email: "riya@example.test", phone: "+91 98290 12345", opening_id: opening }, owner)).data.id;
  const noMail = (await call("/admin/candidates", { name: "No Mail", opening_id: opening }, owner)).data.id;

  // Rights: ordinary HR and employees cannot use it; the Recruiter role can.
  assert.equal((await call(`/admin/candidates/${cand}/chats`, { topic: "Docs" }, people.hr.token)).status, 403);
  assert.equal((await call("/admin/candidate-chats", undefined, people.emp.token)).status, 403);
  assert.equal((await call("/admin/candidate-chats/unread", undefined, people.hr.token)).data.unread, 0);
  assert.equal((await call(`/admin/candidates/${noMail}/chats`, { topic: "Docs" }, rec)).status, 409);

  // Open the chat with a first message and a document list: the candidate gets one email with everything.
  mails.length = 0;
  const open = await call(
    `/admin/candidates/${cand}/chats`,
    { topic: "Documents for your application", message: "Hello Riya, please share these.", documents: ["PAN card", "Last 3 months' salary slips", "PAN card"] },
    rec,
  );
  assert.equal(open.status, 201, JSON.stringify(open.data));
  assert.equal(open.data.emailed, true);
  const chatId = open.data.id;
  assert.equal(mails.length, 1);
  const [, to, subject, body] = mails[0];
  assert.equal(to, "riya@example.test");
  assert.match(subject, /Alpha Ltd HR: Documents for your application/);
  assert.match(body, /REC from the Alpha Ltd HR team/);
  assert.match(body, /Your reference: C-\d{5}/);
  assert.match(body, /• PAN card\n• Last 3 months' salary slips/);
  assert.match(body, /last 4 digits of your mobile/);
  const token = linkIn(mails[0]);
  assert.ok(token, "the email carries the private link");
  assert.equal(open.data.link, `https://hr.example.test/candidate-chat.html#${token}`);
  // The link itself is not kept readable in the database.
  const row = await db.prepare("SELECT * FROM candidate_chats WHERE id=?").get(chatId);
  assert.ok(!JSON.stringify(row).includes(token));
  assert.equal(JSON.parse(row.identity).position, "Credit Officer");

  // Candidate side: without confirming, only a greeting; wrong digits count down.
  const pub = (path = "", body, key) => call(`/candidate-chat/${token}${path}`, body, null, "POST", key ? { "X-Chat-Device": key } : {});
  const first = await pub();
  assert.equal(first.status, 200);
  assert.equal(first.data.verified, false);
  assert.equal(first.data.name, "Riya");
  assert.equal(first.data.messages, undefined);
  assert.equal((await pub("/messages", { body: "hi" })).status, 401);
  const wrong = await pub("/verify", { last4: "0000" });
  assert.equal(wrong.status, 400);
  assert.match(wrong.data.error, /4 tries left/);
  const ok = await pub("/verify", { last4: "2345" });
  assert.equal(ok.status, 200);
  const key = ok.data.device;
  const view = (await pub("", undefined, key)).data;
  assert.equal(view.verified, true);
  assert.equal(view.ref.startsWith("C-"), true);
  assert.deepEqual(view.checklist, [
    { name: "PAN card", received: false },
    { name: "Last 3 months' salary slips", received: false },
  ]);
  assert.deepEqual(view.messages.map((m) => m.kind), ["text", "request"]);
  assert.equal(view.messages[0].author, "REC");
  assert.equal(view.messages[0].user_id, undefined, "staff ids are not shown to the candidate");
  assert.equal((await call("/admin/candidate-chats/" + chatId, undefined, rec)).data.candidate_seen_at !== null, true);

  // Candidate writes, sends a voice note and the PAN card against the list.
  mails.length = 0;
  assert.equal((await pub("/messages", { body: "Sure, sending now." }, key)).status, 201);
  assert.equal((await pub("/messages", { voice: { mime: "audio/webm;codecs=opus", data: WEBM, seconds: 7 } }, key)).status, 201);
  const pan = await pub("/messages", { file: { name: "pan.pdf", mime: "application/pdf", data: PDF }, for_item: "PAN card" }, key);
  assert.equal(pan.status, 201, JSON.stringify(pan.data));
  assert.equal((await pub("/messages", { file: { name: "x.pdf", mime: "application/pdf", data: PDF }, for_item: "Passport" }, key)).status, 400);
  assert.equal((await pub("/messages", { file: { name: "evil.pdf", mime: "application/pdf", data: EXE } }, key)).status, 400);
  // The recruiter: one portal alert and one email for the burst, not one per message.
  assert.equal(mails.length, 1);
  assert.equal(mails[0][1], "rec@example.test");
  assert.match(mails[0][2], /New message from candidate Riya Jain/);
  const bells = await db.prepare("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND kind='candidate_chat'").get(people.rec.id);
  assert.equal(Number(bells.n), 1);
  assert.equal((await call("/admin/candidate-chats/unread", undefined, rec)).data.unread, 3);

  // Recruiter's view: identity, checklist, messages; reading clears the count.
  const list = (await call("/admin/candidate-chats", undefined, rec)).data;
  assert.equal(list.length, 1);
  assert.equal(list[0].unread, 3);
  assert.equal(list[0].candidate.name, "Riya Jain");
  const chat = (await call(`/admin/candidate-chats/${chatId}`, undefined, rec)).data;
  assert.equal(chat.identity.phone, "+91 98290 12345");
  assert.ok(chat.verified_at);
  assert.deepEqual(chat.checklist.map((x) => x.received), [true, false]);
  const voice = chat.messages.find((m) => m.kind === "voice");
  assert.equal(voice.seconds, 7);
  assert.equal(voice.file.mime, "audio/webm");
  assert.equal((await call("/admin/candidate-chats/unread", undefined, rec)).data.unread, 0);

  // Files: the recruiter plays and opens them; the candidate only with their device key.
  const panMsg = chat.messages.find((m) => m.for_item === "PAN card");
  const file = await fetch(`${w.root}/api/admin/candidate-chats/files/${panMsg.id}`, { headers: { Authorization: `Bearer ${rec}` } });
  assert.equal(file.status, 200);
  assert.equal(file.headers.get("content-type"), "application/pdf");
  assert.equal((await fetch(`${w.root}/api/candidate-chat/${token}/files/${panMsg.id}`)).status, 401);
  assert.equal((await fetch(`${w.root}/api/candidate-chat/${token}/files/${panMsg.id}`, { headers: { "X-Chat-Device": key } })).status, 200);

  // Keep the PAN card with the candidate's files.
  const kept = await call(`/admin/candidate-chats/messages/${panMsg.id}/save`, {}, rec);
  assert.equal(kept.status, 201);
  const files = (await call(`/admin/candidates/${cand}/files`, undefined, owner)).data;
  assert.ok(files.some((f) => f.kind === "chat" && f.name === "PAN card - pan.pdf"));

  // Recruiter replies with a photo; the candidate is emailed once, not for every message.
  mails.length = 0;
  assert.equal((await call(`/admin/candidate-chats/${chatId}/messages`, { body: "Thanks, got it." }, rec)).status, 201);
  assert.equal((await call(`/admin/candidate-chats/${chatId}/messages`, { file: { name: "map.png", mime: "image/png", data: PNG }, body: "Office location" }, rec)).status, 201);
  assert.equal(mails.length, 0, "the invitation itself was the last email, under 15 minutes ago");
  w.setNow("2026-12-08T11:00:00+05:30");
  assert.equal((await call(`/admin/candidate-chats/${chatId}/messages`, { body: "Also your slips please." }, rec)).status, 201);
  assert.equal(mails.length, 1);
  assert.equal(mails[0][1], "riya@example.test");
  assert.match(mails[0][3], new RegExp(`candidate-chat\\.html#${token}`));

  // Other recruiters do not see it; ordinary HR does not either.
  assert.equal((await call(`/admin/candidate-chats/${chatId}`, undefined, people.rec2.token)).status, 404);
  assert.equal((await call("/admin/candidate-chats", undefined, people.rec2.token)).data.length, 0);
  // The administrator (sees all) can read and hand it over, but only to someone with the right.
  // (Two: this one, and the "Your application" chat opened when the owner added the candidate.)
  assert.equal((await call("/admin/candidate-chats", undefined, owner)).data.length, 2);
  assert.equal((await call(`/admin/candidate-chats/${chatId}`, { owner_id: people.hr.id }, owner, "PATCH")).status, 400);
  assert.equal((await call(`/admin/candidate-chats/${chatId}`, { owner_id: people.rec2.id }, owner, "PATCH")).status, 200);
  assert.equal((await call(`/admin/candidate-chats/${chatId}`, undefined, people.rec2.token)).status, 200);
  assert.equal((await call(`/admin/candidate-chats/${chatId}`, undefined, rec)).status, 404);

  // A recruiter can delete only their own message; the candidate sees it as deleted.
  const mine = (await call(`/admin/candidate-chats/${chatId}`, undefined, people.rec2.token)).data.messages.find((m) => m.body === "Thanks, got it.");
  assert.equal((await call(`/admin/candidate-chats/messages/${mine.id}`, undefined, people.rec2.token, "DELETE")).status, 403);

  // Closed: the candidate reads but cannot write; HR can open it again.
  assert.equal((await call(`/admin/candidate-chats/${chatId}/close`, {}, people.rec2.token)).status, 200);
  assert.equal((await pub("/messages", { body: "Hello?" }, key)).status, 409);
  const closed = (await pub("", undefined, key)).data;
  assert.equal(closed.status, "closed");
  assert.match(closed.messages.at(-1).body, /closed this chat/);
  assert.equal((await call(`/admin/candidate-chats/${chatId}/reopen`, {}, people.rec2.token)).status, 200);
  assert.equal((await pub("/messages", { body: "Hello again" }, key)).status, 201);

  // A new link: the old one stops working and the candidate confirms again.
  mails.length = 0;
  const nl = await call(`/admin/candidate-chats/${chatId}/resend`, { new_link: true }, people.rec2.token);
  assert.equal(nl.status, 200);
  const token2 = linkIn(mails[0]);
  assert.notEqual(token2, token);
  assert.equal((await call(`/candidate-chat/${token}`)).status, 404);
  assert.equal((await call(`/candidate-chat/${token2}`, undefined, null, "GET", { "X-Chat-Device": key })).data.verified, false);
  // The same link can be copied again.
  assert.equal((await call(`/admin/candidate-chats/${chatId}/link`, undefined, people.rec2.token)).data.link.endsWith(token2), true);

  // Five wrong tries lock the link.
  for (let i = 0; i < 5; i++) await call(`/candidate-chat/${token2}/verify`, { last4: "1111" });
  const locked = await call(`/candidate-chat/${token2}/verify`, { last4: "2345" });
  assert.equal(locked.status, 423);
  assert.equal((await call(`/candidate-chat/${token2}`)).data.locked, true);

  // HR can open several chats for one candidate.
  assert.equal((await call(`/admin/candidates/${cand}/chats`, { topic: "Joining documents" }, rec)).status, 201);
  assert.equal((await call(`/admin/candidate-chats?candidate_id=${cand}`, undefined, owner)).data.length, 3);
});

test("candidate chat rights can be given in custom roles and are not part of the plain HR role", async (t) => {
  const w = await world(t);
  const roles = (await w.call("/admin/roles", undefined, w.owner)).data;
  const keys = roles.permissions.map((p) => p.key);
  assert.ok(keys.includes("candidatechat.use") && keys.includes("candidatechat.oversee"));
  const hr = roles.built_in.find((r) => r.role === "hr");
  assert.ok(!hr.permissions.includes("candidatechat.use"));
  const admin = roles.built_in.find((r) => r.role === "admin");
  assert.ok(admin.permissions.includes("candidatechat.oversee"));
  // The microphone is allowed for voice messages and voice typing, on this site only.
  const res = await fetch(`${w.root}/candidate-chat.html`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("permissions-policy"), /microphone=\(self\)/);
  assert.match(res.headers.get("content-security-policy"), /media-src 'self' blob:/);
});

// Reads a live chat connection; events() lists what arrived, next(type) waits for one.
function listen(url, headers) {
  const ctrl = new AbortController();
  const got = [];
  const waiting = [];
  const ready = fetch(url, { headers, signal: ctrl.signal }).then(async (res) => {
    if (res.status !== 200) return res.status;
    (async () => {
      const dec = new TextDecoder();
      let buf = "";
      try {
        for await (const chunk of res.body) {
          buf += dec.decode(chunk, { stream: true });
          let cut;
          while ((cut = buf.indexOf("\n\n")) >= 0) {
            const line = buf.slice(0, cut);
            buf = buf.slice(cut + 2);
            if (!line.startsWith("data:")) continue;
            got.push(JSON.parse(line.slice(5)));
            for (const w of waiting.splice(0)) w();
          }
        }
      } catch {
        /* closed */
      }
    })();
    return 200;
  });
  const next = async (type, from = 0) => {
    const deadline = Date.now() + 3000;
    for (;;) {
      const hit = got.slice(from).find((e) => e.type === type);
      if (hit) return hit;
      if (Date.now() > deadline) throw new Error(`no ${type} event; got ${JSON.stringify(got)}`);
      await new Promise((r) => (waiting.push(r), setTimeout(r, 200)));
    }
  };
  return { ready, got, next, stop: () => ctrl.abort() };
}

test("candidate chat updates both sides as it happens: messages, seen, typing, deleted, closed", async (t) => {
  useEnv(t, { APP_URL: "https://hr.example.test", DATA_ENCRYPTION_KEY: randomBytes(32).toString("base64") });
  const { call, people, mails, root, owner } = await world(t);
  const rec = people.rec.token;
  const cand = (await call("/admin/candidates", { name: "Riya Jain", email: "riya@example.test", phone: "9829012345" }, owner)).data.id;
  mails.length = 0;
  const chatId = (await call(`/admin/candidates/${cand}/chats`, { topic: "Documents" }, rec)).data.id;
  const token = linkIn(mails[0]);
  const key = (await call(`/candidate-chat/${token}/verify`, { last4: "2345" })).data.device;
  const dev = { "X-Chat-Device": key };

  // Only the right people can listen.
  const stranger = listen(`${root}/api/candidate-chat/${token}/live`, {});
  assert.equal(await stranger.ready, 401, "a device that has not confirmed the mobile cannot listen");
  const otherRec = listen(`${root}/api/admin/candidate-chats/${chatId}/live`, { Authorization: `Bearer ${people.rec2.token}` });
  assert.equal(await otherRec.ready, 404, "another recruiter cannot listen to this chat");

  const staff = listen(`${root}/api/admin/candidate-chats/${chatId}/live`, { Authorization: `Bearer ${rec}` });
  const candidate = listen(`${root}/api/candidate-chat/${token}/live`, dev);
  assert.equal(await staff.ready, 200);
  assert.equal(await candidate.ready, 200);
  t.after(() => (staff.stop(), candidate.stop()));

  // Typing reaches only the other side.
  await call(`/candidate-chat/${token}/typing`, {}, null, "POST", dev);
  assert.equal((await staff.next("typing")).side, "candidate");
  await call(`/admin/candidate-chats/${chatId}/typing`, {}, rec);
  assert.equal((await candidate.next("typing")).side, "staff");
  assert.ok(!staff.got.some((e) => e.type === "typing" && e.side === "staff"), "nobody hears their own typing");

  // The candidate writes: the recruiter's window hears at once.
  const n = staff.got.length;
  const sent = (await call(`/candidate-chat/${token}/messages`, { body: "Sending my PAN now" }, null, "POST", dev)).data;
  assert.deepEqual(await staff.next("message", n), { type: "message", side: "candidate", id: sent.id });
  // The recruiter reads it: the candidate's window hears "seen".
  assert.equal((await call(`/admin/candidate-chats/${chatId}`, undefined, rec)).status, 200);
  assert.equal((await candidate.next("read")).id, sent.id);

  // The recruiter writes and then deletes a message.
  const c0 = candidate.got.length;
  const reply = (await call(`/admin/candidate-chats/${chatId}/messages`, { body: "Thanks!" }, rec)).data;
  assert.equal((await candidate.next("message", c0)).id, reply.id);
  await call(`/admin/candidate-chats/messages/${reply.id}`, undefined, rec, "DELETE");
  assert.equal((await candidate.next("deleted")).id, reply.id);

  // Closing tells both windows.
  await call(`/admin/candidate-chats/${chatId}/close`, {}, rec);
  assert.equal((await candidate.next("status")).status, "closed");
  assert.equal((await staff.next("status")).status, "closed");
});

test("HR approaches a new candidate: resume HR already has, no 'application received' email, an approach chat email", async (t) => {
  useEnv(t, { APP_URL: "https://hr.example.test", DATA_ENCRYPTION_KEY: randomBytes(32).toString("base64") });
  const { call, people, mails, owner, db } = await world(t);
  const opening = (await call("/admin/openings", { title: "Credit Officer", location: "Jaipur" }, owner)).data.id;

  // Added by HR with the resume they have, marked as approached: no acknowledgement email.
  mails.length = 0;
  const added = await call(
    "/admin/candidates",
    { name: "Kavya Rao", email: "kavya@example.test", phone: "9829054321", opening_id: opening, approach: true, resume: { name: "Kavya CV.pdf", mime: "application/pdf", data: PDF } },
    owner,
  );
  assert.equal(added.status, 201, JSON.stringify(added.data));
  const cand = added.data.id;
  assert.equal(mails.length, 0, "someone who has not applied is not thanked for applying");
  const c = (await call(`/admin/candidates/${cand}`, undefined, owner)).data;
  assert.equal(c.source, "Approached by HR");
  const files = (await call(`/admin/candidates/${cand}/files`, undefined, owner)).data;
  assert.deepEqual(files.map((f) => [f.kind, f.name]), [["resume", "Kavya CV.pdf"]]);
  // A file that is not what it says is refused.
  const fake = await call("/admin/candidates", { name: "Bad File", resume: { name: "cv.pdf", mime: "application/pdf", data: EXE } }, owner);
  assert.equal(fake.status, 400);

  // The recruiter opens the chat with the approach template: the email introduces the role.
  mails.length = 0;
  const open = await call(
    `/admin/candidates/${cand}/chats`,
    { topic: "An opportunity at Alpha Ltd: Credit Officer", message: "Hello Kavya, we came across your profile.", approach: true },
    people.rec.token,
  );
  assert.equal(open.status, 201, JSON.stringify(open.data));
  assert.equal(mails.length, 1);
  const [, to, subject, body] = mails[0];
  assert.equal(to, "kavya@example.test");
  assert.equal(subject, "Alpha Ltd: an opportunity as Credit Officer");
  assert.match(body, /We came across your profile and believe you could be a good fit for our opening for Credit Officer/);
  assert.match(body, /Message: Hello Kavya, we came across your profile\./);
  assert.match(body, /simply ignore this email/);
  assert.doesNotMatch(body, /your application/);
  assert.ok(linkIn(mails[0]), "the email carries the private chat link");
  // "Send link again" sends the same approach email.
  mails.length = 0;
  assert.equal((await call(`/admin/candidate-chats/${open.data.id}/resend`, {}, people.rec.token)).status, 200);
  assert.equal(mails[0][2], "Alpha Ltd: an opportunity as Credit Officer");
  const ev = await db.prepare("SELECT detail FROM candidate_events WHERE candidate_id=? AND kind='chat_opened'").get(cand);
  assert.match(ev.detail, /^Approached: /);

  // An ordinary candidate added by hand still gets the usual emails.
  mails.length = 0;
  const usual = (await call("/admin/candidates", { name: "Applied Person", email: "applied@example.test", opening_id: opening }, owner)).data.id;
  assert.match(mails[0][2], /We received your application/);
  mails.length = 0;
  await call(`/admin/candidates/${usual}/chats`, { topic: "Documents for your application" }, people.rec.token);
  assert.match(mails[0][2], /Alpha Ltd HR: Documents for your application/);
});

test("the phone app opens a chat file through a short-lived link, only for the chat's recruiter and overseers", async (t) => {
  useEnv(t, { APP_URL: "https://hr.example.test", DATA_ENCRYPTION_KEY: randomBytes(32).toString("base64") });
  const { call, root, people, owner } = await world(t);
  const rec = people.rec.token;
  const cand = (await call("/admin/candidates", { name: "Asha Rao", email: "asha@example.test", phone: "+91 98290 55555" }, owner)).data.id;
  const chatId = (await call(`/admin/candidates/${cand}/chats`, { topic: "Documents" }, rec)).data.id;
  const sent = await call(`/admin/candidate-chats/${chatId}/messages`, { file: { name: "offer.pdf", mime: "application/pdf", data: PDF } }, rec);
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  const id = sent.data.id;
  const text = await call(`/admin/candidate-chats/${chatId}/messages`, { body: "No file here" }, rec);

  // Another recruiter, plain HR and an employee cannot get a link; a message without a file has none.
  for (const who of [people.rec2.token, people.hr.token, people.emp.token])
    assert.equal((await call("/download-links", { kind: "candidate_chat_file", id }, who)).status, 404);
  assert.equal((await call("/download-links", { kind: "candidate_chat_file", id: text.data.id }, rec)).status, 404);

  // The chat's recruiter and an admin (who oversees all chats) can.
  for (const who of [rec, owner]) {
    const link = await call("/download-links", { kind: "candidate_chat_file", id }, who);
    assert.equal(link.status, 201, JSON.stringify(link.data));
    const res = await fetch(root + link.data.url);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "application/pdf");
    assert.match(res.headers.get("content-disposition") ?? "", /offer\.pdf/);
    assert.ok(!/offer\.pdf\.pdf/.test(res.headers.get("content-disposition") ?? ""));
  }

  // Once the message is deleted, no new link is given.
  assert.equal((await call(`/admin/candidate-chats/messages/${id}`, undefined, rec, "DELETE")).status, 200);
  assert.equal((await call("/download-links", { kind: "candidate_chat_file", id }, rec)).status, 404);
});

test("a candidate added by HR gets the chat link inside the 'application received' email", async (t) => {
  useEnv(t, { APP_URL: "https://hr.example.test", DATA_ENCRYPTION_KEY: randomBytes(32).toString("base64") });
  const { call, people, mails, db } = await world(t);
  await db.prepare("UPDATE companies SET name='Alpha Ltd.'").run();

  mails.length = 0;
  const added = await call("/admin/candidates", { name: "Kiran Shah", email: "kiran@example.test", phone: "+91 98290 77777" }, people.rec.token);
  assert.equal(added.status, 201, JSON.stringify(added.data));
  assert.ok(added.data.chat_id, "a chat was opened");
  assert.equal(mails.length, 1, "one email: the acknowledgement with the link, no separate invite");
  const [, to, subject, body] = mails[0];
  assert.equal(to, "kiran@example.test");
  assert.match(subject, /received your application/);
  assert.match(body, /chat privately with REC from our HR team/);
  assert.match(body, /last 4 digits of your mobile/);
  assert.doesNotMatch(body, /Ltd\.\./, "no double full stop after a company name ending in one");
  assert.doesNotMatch(body, /\n\n\n/);
  const token = linkIn(mails[0]);
  assert.ok(token);

  // The link opens that chat, and the recruiter sees it in their list.
  const open = await call(`/candidate-chat/${token}`);
  assert.equal(open.status, 200);
  assert.equal(open.data.name, "Kiran");
  const mine = (await call("/admin/candidate-chats?mine=1", undefined, people.rec.token)).data;
  assert.ok(mine.some((c) => c.id === added.data.chat_id && c.topic === "Your application"));

  // HR without the chat right: the plain acknowledgement, no chat.
  mails.length = 0;
  await db.prepare("UPDATE users SET role='hr' WHERE id=?").run(people.hr.id);
  const plain = await call("/admin/candidates", { name: "No Chat", email: "nochat@example.test" }, people.hr.token);
  assert.equal(plain.status, 201, JSON.stringify(plain.data));
  assert.equal(plain.data.chat_id, undefined);
  assert.equal(mails.length, 1);
  assert.doesNotMatch(mails[0][3], /candidate-chat\.html/);

  // A template HR edited before the link existed still gets it, before the sign-off.
  await db
    .prepare("INSERT INTO recruitment_templates(company_id,key,subject,body,enabled) VALUES((SELECT id FROM companies LIMIT 1),'acknowledgement','Thanks {{name}}','Dear {{name}},\n\nThanks for applying.\n\nRegards,\nHR',1)")
    .run()
    .catch?.(() => {});
  mails.length = 0;
  await call("/admin/candidates", { name: "Old Template", email: "old@example.test" }, people.rec.token);
  const old = mails[0][3];
  assert.match(old, /Thanks for applying\.\n\nIf you have a question[\s\S]*candidate-chat\.html#[\s\S]*\n\nRegards,\nHR$/);
});
