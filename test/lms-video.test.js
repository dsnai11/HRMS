import { test } from "node:test";
import assert from "node:assert/strict";
import { openPglite } from "../server/pglite.js";
import { createAdmin } from "../server/db.js";
import { createApp } from "../server/index.js";

const PW = "Temporary-pass-123";
const secrets = new Map();

async function world(t) {
  let nowMs = Date.parse("2026-11-05T10:00:00+05:30");
  const db = await openPglite();
  await createAdmin(db, {
    name: "Owner",
    email: "owner@example.test",
    password: "Owner-password-123",
    companyName: "Alpha Ltd",
  });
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
  const call = async (path, body, token, method = "POST") => {
    const res = await fetch(base + path, {
      method: method !== "POST" ? method : body === undefined ? "GET" : "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    return {
      status: res.status,
      data:
        text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text,
    };
  };
  const signIn = async (email, password = PW) => {
    const id = `phone-${email.replace(/[^A-Za-z0-9]/g, "-")}`
      .padEnd(16, "0")
      .slice(0, 64);
    const r = await call("/login", {
      email,
      password,
      native: true,
      device: { id, platform: "android", model: "T", secret: secrets.get(id) },
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    if (r.data.deviceSecret) secrets.set(id, r.data.deviceSecret);
    return r.data.token;
  };
  const owner = await signIn("owner@example.test", "Owner-password-123");
  const site = (
    await call(
      "/admin/workplaces",
      {
        name: "Office",
        latitude: 26.9,
        longitude: 75.8,
        radius: 150,
        max_accuracy: 50,
      },
      owner,
    )
  ).data.id;
  const people = {};
  const add = async (key, extra = {}) => {
    const r = await call(
      "/admin/employees",
      {
        name: key.toUpperCase(),
        email: `${key}@example.test`,
        password: PW,
        workplace_id: site,
        date_of_joining: "2026-01-01",
        ...extra,
      },
      owner,
    );
    assert.equal(r.status, 201, JSON.stringify(r.data));
    await db
      .prepare("UPDATE users SET must_change_password=0 WHERE id=?")
      .run(r.data.id);
    people[key] = { id: r.data.id, token: await signIn(`${key}@example.test`) };
  };
  await add("hr", { role: "hr" });
  await add("pay", { role: "payroll" });
  await add("mgr");
  await add("emp");
  return {
    db,
    call,
    owner,
    people,
    site,
    add,
    signIn,
    app,
    setNow: (iso) => (nowMs = Date.parse(iso)),
  };
}

// A small fake MP4: "ftyp" at bytes 4–8, then filler, 3.4 parts long.
const PART = 1_572_864;
const video = Buffer.alloc(Math.round(PART * 3.4), 7);
video.write("\0\0\0\x18ftypmp42", 0, "latin1");

async function upload(call, hr, bytes = video) {
  const start = await call("/admin/learning/media", { name: "AML Training.mp4", mime: "video/mp4", size: bytes.length }, hr);
  assert.equal(start.status, 201, JSON.stringify(start.data));
  assert.equal(start.data.parts, 4);
  for (let seq = 0; seq < start.data.parts; seq++) {
    const r = await call(
      `/admin/learning/media/${start.data.id}/parts/${seq}`,
      { data: bytes.subarray(seq * PART, (seq + 1) * PART).toString("base64") },
      hr,
    );
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }
  return start.data.id;
}

test("a video is uploaded in parts, used by the ready-made AML course, and plays only by signed link", async (t) => {
  const w = await world(t);
  const { call, people } = w;
  const hr = people.hr.token;
  const emp = people.emp.token;

  // Only course managers upload; only MP4/WebM; the first part must really be a video.
  assert.equal((await call("/admin/learning/media", { name: "a.mp4", mime: "video/mp4", size: 10 }, emp)).status, 403);
  assert.equal((await call("/admin/learning/media", { name: "a.exe", mime: "application/x-msdownload", size: 10 }, hr)).status, 400);
  const fake = await call("/admin/learning/media", { name: "a.mp4", mime: "video/mp4", size: 20 }, hr);
  assert.equal(
    (await call(`/admin/learning/media/${fake.data.id}/parts/0`, { data: Buffer.alloc(20, 1).toString("base64") }, hr)).status,
    400,
  );

  const id = await upload(call, hr);
  // Not finished yet: a template cannot use it.
  const early = await call("/admin/learning-templates/aml-kyc", { media_id: id }, hr);
  assert.equal(early.status, 400);
  const done = await call(`/admin/learning/media/${id}/finish`, {}, hr);
  assert.equal(done.status, 200, JSON.stringify(done.data));
  assert.equal(done.data.body, `media:${id}`);

  const list = await call("/admin/learning-templates", undefined, hr);
  assert.equal(list.data[0].key, "aml-kyc");
  const made = await call("/admin/learning-templates/aml-kyc", { media_id: id }, hr);
  assert.equal(made.status, 201, JSON.stringify(made.data));
  assert.equal(made.data.lessons, 7);
  assert.equal(made.data.questions, 15);
  const cid = made.data.id;
  const admin = (await call(`/admin/learning/${cid}`, undefined, hr)).data;
  assert.equal(admin.lessons[0].body, `media:${id}`);
  assert.equal(admin.lessons[0].media_name, "AML Training.mp4");
  assert.equal(admin.mandatory, 1);
  assert.equal(admin.pass_mark, 70);

  // Another company's (or a made-up) video cannot be put in a lesson.
  const other = { lessons: [{ title: "x", kind: "video", body: "media:9999" }] };
  assert.equal((await call(`/admin/learning/${cid}/content`, other, hr, "PUT")).status, 400);

  assert.equal((await call(`/admin/learning/${cid}/assign`, { user_ids: [people.emp.id] }, hr)).data.assigned, 1);
  const rid = (await call("/trainings/mine", undefined, emp)).data[0].id;
  const view = (await call(`/learning/${rid}`, undefined, emp)).data;
  const lesson = view.lessons[0];
  assert.equal(lesson.uploaded, true);
  assert.match(lesson.body, new RegExp(`/api/learning/media/${id}\\?u=${people.emp.id}&e=\\d+&t=`));

  // Playing: the whole file, a range from the middle across parts, and the open-ended start.
  const path = lesson.body.slice(lesson.body.indexOf("/api/"));
  const origin = lesson.body.slice(0, lesson.body.indexOf("/api/"));
  const whole = await fetch(origin + path);
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get("content-type"), "video/mp4");
  assert.ok(Buffer.from(await whole.arrayBuffer()).equals(video));
  const from = PART - 10;
  const to = 2 * PART + 9;
  const part = await fetch(origin + path, { headers: { Range: `bytes=${from}-${to}` } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("content-range"), `bytes ${from}-${to}/${video.length}`);
  assert.ok(Buffer.from(await part.arrayBuffer()).equals(video.subarray(from, to + 1)));
  const open = await fetch(origin + path, { headers: { Range: "bytes=0-" } });
  assert.equal(open.status, 206);
  assert.equal(Number(open.headers.get("content-length")), 2 * PART);
  await open.arrayBuffer();
  const tail = await fetch(origin + path, { headers: { Range: "bytes=-100" } });
  assert.ok(Buffer.from(await tail.arrayBuffer()).equals(video.subarray(video.length - 100)));
  assert.equal((await fetch(origin + path, { headers: { Range: `bytes=${video.length}-` } })).status, 416);

  // A changed signature, another person's id, or an expired link does not play.
  assert.equal((await fetch(origin + path.replace(/t=./, "t=A"))).status, 404);
  assert.equal((await fetch(origin + path.replace(`u=${people.emp.id}`, `u=${people.hr.id}`))).status, 404);
  w.setNow("2026-11-06T10:00:00+05:30");
  assert.equal((await fetch(origin + path)).status, 403);

  // The learner finishes the lessons and passes the quiz; the certificate carries the score.
  // The uploaded video cannot be marked as watched until it has really been played.
  const vid = view.lessons[0];
  const skip = await call(`/learning/${rid}/lessons/${vid.id}/done`, {}, emp);
  assert.equal(skip.status, 409);
  assert.match(skip.data.error, /Watch the whole video/);
  w.setNow("2026-11-06T10:00:00+05:30");
  // Claiming the whole 10-minute video one second after starting is not believed.
  await call(`/learning/${rid}/lessons/${vid.id}/watch`, { seen: 600, duration: 600 }, emp);
  assert.equal((await call(`/learning/${rid}/lessons/${vid.id}/done`, {}, emp)).status, 409);
  // Played at normal speed for 5 minutes: half is not enough.
  w.setNow("2026-11-06T10:05:00+05:30");
  await call(`/learning/${rid}/lessons/${vid.id}/watch`, { seen: 300, duration: 600 }, emp);
  assert.equal((await call(`/learning/${rid}/lessons/${vid.id}/done`, {}, emp)).status, 409);
  // Played to the end.
  w.setNow("2026-11-06T10:10:30+05:30");
  assert.equal((await call(`/learning/${rid}/lessons/${vid.id}/watch`, { seen: 600, duration: 600 }, emp)).status, 200);
  assert.equal((await call(`/learning/${rid}/lessons/${vid.id}/done`, {}, emp)).status, 200);
  // The other lessons are text and need no watching.
  for (const l of view.lessons.slice(1)) await call(`/learning/${rid}/lessons/${l.id}/done`, {}, emp);
  const { COURSE_TEMPLATES } = await import("../server/course-templates.js");
  const answers = COURSE_TEMPLATES["aml-kyc"].questions.map((q, i) => (i < 12 ? q.correct : (q.correct + 1) % q.options.length));
  const quiz = await call(`/learning/${rid}/quiz`, { answers }, emp);
  assert.equal(quiz.data.score, 80);
  assert.equal(quiz.data.passed, true);
  const cert = await call(`/trainings/records/${rid}/certificate`, undefined, emp);
  assert.equal(cert.status, 200, JSON.stringify(cert.data));
  assert.equal(cert.data.certificate.score, 80);
  assert.match(cert.data.paragraphs[0], /with a score of 80%/);
});
