import { randomBytes } from "node:crypto";
import { HttpError, clientIp, integer, number, oneOf, optionalString, string } from "../http.js";
import { tokenHash } from "../db.js";
import { requireOwned, staffWith } from "../scope.js";
import { decryptJson, encryptJson, encryptionKey, mask } from "../crypto-store.js";
import { can } from "../rbac.js";
import { openingTeam } from "./hiring-team.js";
import { candidateMail } from "./recruitment-plus.js";
import {
  SHORT_MARKS,
  aiInterviewKit,
  aiMakeTest,
  aiMarkShort,
  aiResumeScore,
  aiWriteJob,
  cleanTest,
  effectiveScore,
  publicTest,
  testTotal,
} from "../hiring-ai.js";

// The automated hiring flow (Hiring → job → Automation):
//   1. A resume arrives from any source (careers page, apply link, mailbox, job boards, import).
//   2. The AI reads it against the job description (when AI is set up); the score is
//      70% AI + 30% keyword ATS (hiring-ai.js effectiveScore).
//   3. At or above the job's benchmark (set by HR or the hiring manager) the candidate gets
//      an online screening test by email; below it they wait for HR, or are turned down.
//   4. The AI marks the test (HR marks written answers when no AI is set up). A pass moves
//      the candidate to Interview and tells the hiring manager and department head.
//   5. The manager interviews (with AI interview questions) and shortlists; HR is told to
//      make the offer, and the existing offer → joining portal → onboarding flow follows.
// runHiringPipeline does steps 2–4 and job-board posting; it runs every minute.

const TEST_DAYS = 3; // how long a test link stays open
const OCR_WAIT_MS = 15 * 60000; // give a scanned resume time to be read before scoring without it
const BELOW = ["hold", "reject"];
// Proctoring: a photo every SNAP_SECONDS; these events count as warnings. A pass with
// WARN_LIMIT or more warnings (or too few photos) waits for HR before going to the manager.
export const SNAP_SECONDS = 30;
const PROCTOR_EVENTS = {
  tab_hidden: "Left the test tab or window",
  fullscreen_exit: "Left full screen",
  camera_off: "Camera went off",
  paste: "Pasted text",
  copy: "Copied text",
  reload: "Reloaded the page",
  camera_on: "Camera back on",
  no_face: "No face in the photo",
};
const WARNING = new Set(["tab_hidden", "fullscreen_exit", "camera_off", "paste", "copy", "reload"]);
const WARN_LIMIT = 3;
const SNAP_DAYS = 90; // photos are deleted this long after the test

// Booking a time: the candidate picks a 30-minute start time from the job's hours over the
// next few days; the link opens OPEN_EARLY_MIN before it and closes GRACE_MIN after it.
const OPEN_EARLY_MIN = 5;
const GRACE_MIN = 15;
const MAX_RESCHEDULES = 2;
const zoneParts = (timezone, ms) =>
  Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: timezone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, Number(p.value)]),
  );
/** A wall-clock time in the company's time zone, as milliseconds since 1970 (UTC). */
function zoned(timezone, y, mo, d, h, mi) {
  const guess = Date.UTC(y, mo, d, h, mi);
  const g = zoneParts(timezone, guess);
  return guess - (Date.UTC(g.year, g.month - 1, g.day, g.hour, g.minute) - guess);
}
/** Start times a candidate may book: every 30 minutes in the job's hours, from an hour from now. */
export function testSlots(t, now, timezone) {
  const today = zoneParts(timezone, now);
  const out = [];
  for (let day = 0; day <= (t.slot_days ?? 3); day++)
    for (let m = (t.slot_from ?? 10) * 60; m < (t.slot_to ?? 18) * 60; m += 30) {
      const at = zoned(timezone, today.year, today.month - 1, today.day + day, Math.floor(m / 60), m % 60);
      if (at >= now + 3600000) out.push(new Date(at).toISOString());
    }
  return out;
}
export const slotText = (iso, timezone) =>
  new Date(iso).toLocaleString("en-IN", { timeZone: timezone, weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", hour12: true }) +
  " (India time)";
const appBase = () => (process.env.APP_URL || process.env.PUBLIC_URL || "").replace(/\/$/, "");
/** The candidate's test link, when the token was kept (encrypted); otherwise null. */
function testLink(t) {
  const key = encryptionKey();
  if (!key || !t.token_enc) return null;
  try {
    return `${appBase()}/test.html?t=${decryptJson(t.token_enc, key).token}`;
  } catch {
    return null;
  }
}

export async function runHiringPipeline(app, { limit = 5 } = {}) {
  const { db, clock } = app;
  const nowIso = () => new Date(clock()).toISOString();
  const now = clock();
  const done = { scored: 0, routed: 0, marked: 0, expired: 0, posted: 0 };
  const event = (id, kind, detail) =>
    db
      .prepare("INSERT INTO candidate_events(candidate_id,kind,detail,actor_id,created_at) VALUES(?,?,?,?,?)")
      .run(id, kind, String(detail).slice(0, 500), null, nowIso());
  const openingOf = (id) =>
    db.prepare("SELECT o.*,d.name department_name FROM job_openings o LEFT JOIN departments d ON d.id=o.department_id WHERE o.id=?").get(id);

  // 2. AI reads new resumes.
  if (app.ai.ready) {
    const waiting = await db
      .prepare(
        `SELECT c.* FROM candidates c JOIN job_openings o ON o.id=c.opening_id
         WHERE c.stage IN ('applied','screening','interview') AND c.ai_scored_at IS NULL AND c.ai_tries<3
           AND (c.resume_text IS NOT NULL OR c.created_at<?) ORDER BY c.id LIMIT ?`,
      )
      .all(new Date(now - OCR_WAIT_MS).toISOString(), limit);
    for (const c of waiting) {
      try {
        const r = await aiResumeScore(app.ai, await openingOf(c.opening_id), c);
        await db
          .prepare("UPDATE candidates SET ai_score=?,ai_summary=?,ai_scored_at=? WHERE id=?")
          .run(r.score, JSON.stringify(r), nowIso(), c.id);
        await event(c.id, "ai_score", `AI read the resume: ${r.score}% (${r.recommendation}). ${r.summary}`);
        done.scored++;
      } catch (e) {
        await db.prepare("UPDATE candidates SET ai_tries=ai_tries+1 WHERE id=?").run(c.id);
        console.error("AI resume score failed:", e.message);
      }
    }
  }

  // 3. The benchmark sends each new applicant on (only on jobs with automation switched on).
  const fresh = await db
    .prepare(
      `SELECT c.* FROM candidates c JOIN job_openings o ON o.id=c.opening_id
       WHERE c.stage='applied' AND c.pipeline IS NULL AND o.auto_pipeline=1 AND o.status='open'
         AND (c.rehire_status IS NULL OR c.rehire_status<>'hold')
       ORDER BY c.id LIMIT 50`,
    )
    .all();
  for (const c of fresh) {
    // Wait for the AI's read while it is still coming.
    if (app.ai.ready && !c.ai_scored_at && c.ai_tries < 3 && (c.resume_text || Date.parse(c.created_at) > now - OCR_WAIT_MS)) continue;
    const o = await openingOf(c.opening_id);
    const score = effectiveScore(c);
    const set = (p) => db.prepare("UPDATE candidates SET pipeline=?,pipeline_at=? WHERE id=?").run(p, nowIso(), c.id);
    if (score == null) {
      await set("review");
      await event(c.id, "pipeline", "No resume or job description to score; waiting for HR.");
    } else if (score >= o.min_score) {
      const sent = o.test_enabled ? await sendTest(app, c, o, null) : null;
      if (sent) {
        await event(c.id, "pipeline", `Score ${score}% meets the benchmark of ${o.min_score}%; screening test sent.`);
      } else {
        await toManager(app, c, o, `Score ${score}% meets the benchmark of ${o.min_score}%.`);
      }
    } else if (o.below_action === "reject") {
      await set("below");
      await app.moveCandidateStage(c, "rejected", `ATS score ${score}% is below the benchmark of ${o.min_score}%`, null, c.company_id);
    } else {
      await set("below");
      await event(c.id, "pipeline", `Score ${score}% is below the benchmark of ${o.min_score}%; kept for HR to look at.`);
    }
    done.routed++;
  }

  // A reminder about an hour before a booked test.
  const soon = await db
    .prepare(
      `SELECT t.*,c.name,c.email,c.company_id cc,c.opening_id,c.id cid FROM candidate_tests t JOIN candidates c ON c.id=t.candidate_id
       WHERE t.status='sent' AND t.booking=1 AND t.slot_at IS NOT NULL AND t.reminded_at IS NULL AND t.slot_at>? AND t.slot_at<=?`,
    )
    .all(nowIso(), new Date(now + 70 * 60000).toISOString());
  for (const t of soon) {
    await db.prepare("UPDATE candidate_tests SET reminded_at=? WHERE id=?").run(nowIso(), t.id);
    const c = await db.prepare("SELECT * FROM candidates WHERE id=?").get(t.candidate_id);
    await candidateMail(app, c, "test_reminder", {
      details: slotText(t.slot_at, app.timezone || "Asia/Kolkata"),
      link: testLink(t) || "(use the link in the earlier email)",
    });
  }

  // Tests whose link ran out, or whose time ran out after starting.
  const late = await db
    .prepare(
      `SELECT t.*,c.stage FROM candidate_tests t JOIN candidates c ON c.id=t.candidate_id
       WHERE (t.status='sent' AND t.expires_at<?) OR (t.status='started' AND t.started_at<?)`,
    )
    .all(nowIso(), new Date(now - 6 * 3600000).toISOString());
  for (const t of late) {
    // A started test is only abandoned when well past its time (submissions are accepted up to 2 minutes late).
    if (t.status === "started" && Date.parse(t.started_at) + (t.minutes + 2) * 60000 > now) continue;
    await db.prepare("UPDATE candidate_tests SET status='expired' WHERE id=?").run(t.id);
    await db.prepare("UPDATE candidates SET pipeline='test_expired',pipeline_at=? WHERE id=?").run(nowIso(), t.candidate_id);
    await event(t.candidate_id, "pipeline", "The screening test was not completed in time.");
    done.expired++;
  }

  // 4. Mark submitted tests that have written answers (needs AI; otherwise HR marks them).
  if (app.ai.ready) {
    const toMark = await db.prepare("SELECT * FROM candidate_tests WHERE status='submitted' ORDER BY id LIMIT ?").all(limit);
    for (const t of toMark) {
      try {
        const qs = JSON.parse(t.questions);
        const answers = JSON.parse(t.answers || "{}");
        const shorts = qs.map((q, i) => ({ ...q, i, answer: String(answers[i] ?? "") })).filter((q) => q.type === "short");
        const ai = await aiMarkShort(app.ai, await openingOf(t.opening_id), shorts);
        const marks = autoMarks(qs, answers);
        shorts.forEach((q, k) => (marks[q.i] = { mark: ai[k].mark, out_of: SHORT_MARKS, reason: ai[k].reason }));
        await finishTest(app, t, marks, "ai");
        done.marked++;
      } catch (e) {
        console.error("AI test marking failed:", e.message);
      }
    }
  }

  // Test photos are kept for SNAP_DAYS, then deleted.
  const old = await db
    .prepare("SELECT s.id,s.data FROM candidate_test_snaps s WHERE s.taken_at<? ORDER BY s.id LIMIT 200")
    .all(new Date(now - SNAP_DAYS * 86400000).toISOString());
  for (const p of old) {
    await app.blobs?.remove(p.data).catch(() => {});
    await db.prepare("DELETE FROM candidate_test_snaps WHERE id=?").run(p.id);
  }

  // Jobs posted to boards set to post automatically.
  done.posted = await autoPost(app);
  return done;
}

/** Multiple-choice marks; written answers are left null for the AI or HR. */
function autoMarks(qs, answers) {
  return qs.map((q, i) =>
    q.type === "mcq" ? { mark: Number(answers[i]) === q.correct ? 1 : 0, out_of: 1 } : { mark: null, out_of: SHORT_MARKS },
  );
}

/** Scores a marked test, records it, and moves the candidate on or turns them down. */
export async function finishTest(app, t, marks, by) {
  const { db, clock } = app;
  const at = new Date(clock()).toISOString();
  const got = marks.reduce((a, m) => a + (m.mark || 0), 0);
  const total = marks.reduce((a, m) => a + m.out_of, 0) || 1;
  const score = Math.round((got / total) * 100);
  const passed = score >= t.pass_mark;
  await db
    .prepare("UPDATE candidate_tests SET status='marked',marks=?,score=?,passed=?,marked_by=?,marked_at=? WHERE id=?")
    .run(JSON.stringify(marks), score, passed ? 1 : 0, by, at, t.id);
  const c = await db.prepare("SELECT * FROM candidates WHERE id=?").get(t.candidate_id);
  if (!c || !["applied", "screening"].includes(c.stage)) return { score, passed };
  const o = await db.prepare("SELECT * FROM job_openings WHERE id=?").get(t.opening_id);
  const review = passed ? await proctorConcern(db, t.id) : null;
  if (passed && review) {
    await db.prepare("UPDATE candidate_tests SET proctor_review='pending' WHERE id=?").run(t.id);
    await db.prepare("UPDATE candidates SET pipeline='proctor_review',pipeline_at=?,updated_at=? WHERE id=?").run(at, at, c.id);
    await db
      .prepare("INSERT INTO candidate_events(candidate_id,kind,detail,actor_id,created_at) VALUES(?,?,?,?,?)")
      .run(c.id, "pipeline", `Screening test ${score}% passed, but proctoring needs a look: ${review}`.slice(0, 500), null, at);
    const hr = (await staffWith(db, c.company_id, ["recruitment.manage"])).map((r) => r.id);
    if (hr.length)
      await app.notify(hr, { companyId: c.company_id, kind: "hiring", title: `Check the test of ${c.name}`, body: `Passed with ${score}%, but ${review}. Open the candidate to see the photos and decide.`, link: "rcandidates" });
  } else if (passed) await toManager(app, c, o, `Screening test ${score}% (pass mark ${t.pass_mark}%).`);
  else {
    await db.prepare("UPDATE candidates SET pipeline='test_failed',pipeline_at=? WHERE id=?").run(at, c.id);
    await app.moveCandidateStage(c, "rejected", `Screening test ${score}% is below the pass mark of ${t.pass_mark}%`, null, c.company_id);
  }
  return { score, passed };
}

/** Why a proctored test needs HR to look before it counts, or null when it was clean. */
export async function proctorConcern(db, testId) {
  const t = await db.prepare("SELECT * FROM candidate_tests WHERE id=?").get(testId);
  if (!t?.proctored) return null;
  const why = [];
  if (t.proctor_flags >= WARN_LIMIT) {
    const kinds = {};
    for (const e of JSON.parse(t.proctor_events || "[]")) if (WARNING.has(e.kind)) kinds[e.kind] = (kinds[e.kind] || 0) + 1;
    why.push(`${t.proctor_flags} warnings (${Object.entries(kinds).map(([k, n]) => `${PROCTOR_EVENTS[k].toLowerCase()} ×${n}`).join(", ")})`);
  }
  const snaps = Number((await db.prepare("SELECT COUNT(*) n FROM candidate_test_snaps WHERE test_id=?").get(t.id)).n);
  const secs = t.started_at && t.submitted_at ? (Date.parse(t.submitted_at) - Date.parse(t.started_at)) / 1000 : 0;
  const expected = Math.floor(secs / SNAP_SECONDS) + 1;
  if (snaps < Math.ceil(expected / 2)) why.push(`only ${snaps} camera photo${snaps === 1 ? "" : "s"} of about ${expected} expected`);
  return why.length ? why.join("; ") : null;
}

/** Into the interview stage, and the hiring manager and department head are told. */
async function toManager(app, c, o, why) {
  const { db, clock } = app;
  const at = new Date(clock()).toISOString();
  await db.prepare("UPDATE candidates SET stage='interview',pipeline='manager',pipeline_at=?,updated_at=? WHERE id=?").run(at, at, c.id);
  await db
    .prepare("INSERT INTO candidate_events(candidate_id,kind,detail,actor_id,created_at) VALUES(?,?,?,?,?)")
    .run(c.id, "stage_interview", `${why} Ready for the manager's interview.`.slice(0, 500), null, at);
  const team = await openingTeam(db, o.id);
  const hr = (await staffWith(db, c.company_id, ["recruitment.manage"])).map((r) => r.id);
  const score = effectiveScore(c);
  if (team.length)
    await app.notify(team, {
      companyId: c.company_id,
      kind: "hiring",
      title: `Ready for your interview: ${c.name} for ${o.title}`,
      body: `${why}${score != null ? ` ATS ${score}%.` : ""} Open Requisitions & applicants to see the resume, AI notes and interview questions.`,
      link: "requisitions",
    });
  if (hr.length)
    await app.notify(hr, { companyId: c.company_id, kind: "hiring", title: `${c.name} passed screening for ${o.title}`, body: why, link: "rcandidates" });
}

/** Sends the screening test (making the job's questions first if needed); null when there is no test to send. */
export async function sendTest(app, c, o, user) {
  const { db, clock } = app;
  const at = new Date(clock()).toISOString();
  let questions = o.test_questions ? JSON.parse(o.test_questions) : null;
  if (!questions?.length && app.ai.ready) {
    try {
      questions = await aiMakeTest(app.ai, o);
      await db.prepare("UPDATE job_openings SET test_questions=?,test_by='ai' WHERE id=?").run(JSON.stringify(questions), o.id);
    } catch (e) {
      console.error("AI test writing failed:", e.message);
      questions = null;
    }
  }
  if (!questions?.length) return null;
  const token = randomBytes(24).toString("base64url");
  const expires = new Date(clock() + TEST_DAYS * 86400000).toISOString();
  await db
    .prepare(
      "INSERT INTO candidate_tests(company_id,candidate_id,opening_id,token_hash,questions,minutes,pass_mark,sent_at,expires_at,proctored,booking,slot_days,slot_from,slot_to,token_enc) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    )
    .run(
      c.company_id,
      c.id,
      o.id,
      tokenHash(token),
      JSON.stringify(questions),
      o.test_minutes,
      o.test_pass,
      at,
      expires,
      o.test_proctored ? 1 : 0,
      o.test_booking ? 1 : 0,
      o.slot_days ?? 3,
      o.slot_from ?? 10,
      o.slot_to ?? 18,
      encryptionKey() ? encryptJson({ token }, encryptionKey()) : null,
    );
  await db.prepare("UPDATE candidates SET stage='screening',pipeline='test_sent',pipeline_at=?,updated_at=? WHERE id=?").run(at, at, c.id);
  if (user)
    await db
      .prepare("INSERT INTO candidate_events(candidate_id,kind,detail,actor_id,created_at) VALUES(?,?,?,?,?)")
      .run(c.id, "pipeline", `${user.name} sent the screening test.`, user.id, at);
  await candidateMail(app, c, "screening_test", {
    link: `${appBase()}/test.html?t=${token}`,
    details: `The test has ${questions.length} questions and takes ${o.test_minutes} minutes once you start. ${
      o.test_booking
        ? `First open the link and choose a time for the test (within ${TEST_DAYS} days). At that time, open the same link again to take it.`
        : `The link is open for ${TEST_DAYS} days.`
    }${o.test_proctored ? " It is a proctored test: use a laptop or phone with a camera, in a quiet room on your own. Your camera stays on and photos are taken during the test." : ""}`,
  });
  return { token, expires };
}

// ---- job boards -----------------------------------------------------------------------------------
const boardKey = () => {
  const k = encryptionKey();
  if (!k) throw new HttpError(409, "Set DATA_ENCRYPTION_KEY first: job-board passwords are stored encrypted.");
  return k;
};
/** The job as sent to a board: a plain JSON shape most posting APIs and tools such as Make or Zapier accept. */
export function boardPayload(o, company, base) {
  return {
    event: "job.published",
    company,
    job: {
      id: o.id,
      reference: `J${o.id}`,
      title: o.title,
      description: o.description || "",
      qualifications: o.qualifications || "",
      skills: JSON.parse(o.skills || "[]"),
      location: o.location || o.branch_name || "",
      department: o.department_name || "",
      employment_type: o.employment_type || "full_time",
      min_experience_years: o.min_experience_years ?? null,
      salary: o.salary_min || o.salary_max ? { currency: "INR", min: o.salary_min, max: o.salary_max, unit: "YEAR" } : null,
      positions: o.positions,
      closing_date: o.closing_date || null,
      apply_url: `${base}/careers.html?c=${o.company_id}&job=${o.id}`,
    },
  };
}
async function postToBoard(app, board, o) {
  const { db, clock } = app;
  const at = new Date(clock()).toISOString();
  const cfg = decryptJson(board.settings, boardKey());
  const company = (await db.prepare("SELECT name FROM companies WHERE id=?").get(o.company_id)).name;
  const base = (process.env.APP_URL || process.env.PUBLIC_URL || "").replace(/\/$/, "");
  let status = "posted";
  let ref = null;
  let error = null;
  try {
    const r = await (app.boardFetch ?? fetch)(cfg.url, {
      method: "POST",
      signal: AbortSignal.timeout(30000),
      headers: {
        "content-type": "application/json",
        ...(cfg.auth_header && cfg.auth_value ? { [cfg.auth_header]: cfg.auth_value } : {}),
      },
      body: JSON.stringify(boardPayload(o, company, base)),
    });
    const text = await r.text();
    if (!r.ok) throw new Error(`${board.name} answered ${r.status}: ${text.slice(0, 200)}`);
    try {
      const j = JSON.parse(text);
      ref = String(j.id ?? j.jobId ?? j.job_id ?? j.reference ?? "").slice(0, 120) || null;
    } catch {
      /* a reply that is not JSON is fine */
    }
  } catch (e) {
    status = "failed";
    error = String(e.message).slice(0, 300);
  }
  await db
    .prepare(
      "INSERT INTO job_board_posts(board_id,opening_id,status,external_ref,error,posted_at) VALUES(?,?,?,?,?,?) ON CONFLICT (board_id,opening_id) DO UPDATE SET status=excluded.status,external_ref=excluded.external_ref,error=excluded.error,posted_at=excluded.posted_at",
    )
    .run(board.id, o.id, status, ref, error, at);
  await db.prepare("UPDATE job_boards SET last_error=? WHERE id=?").run(error, board.id);
  return { board: board.name, status, error };
}
async function autoPost(app) {
  const { db } = app;
  const due = await db
    .prepare(
      `SELECT o.*,d.name department_name,b.name branch_name,jb.id board_id FROM job_openings o
       JOIN job_boards jb ON jb.company_id=o.company_id AND jb.active=1 AND jb.auto_post=1
       LEFT JOIN departments d ON d.id=o.department_id LEFT JOIN branches b ON b.id=o.branch_id
       WHERE o.status='open' AND o.published=1 AND o.approval_status='approved'
         AND NOT EXISTS (SELECT 1 FROM job_board_posts p WHERE p.board_id=jb.id AND p.opening_id=o.id)
       LIMIT 10`,
    )
    .all();
  let n = 0;
  for (const o of due) {
    const board = await db.prepare("SELECT * FROM job_boards WHERE id=?").get(o.board_id);
    if ((await postToBoard(app, board, o).catch(() => ({ status: "failed" }))).status === "posted") n++;
  }
  return n;
}

const xml = (s) =>
  String(s ?? "").replace(/[<>&'"]/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[ch]);

export function scheduleHiringPipeline(app, everyMs = 60000) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await runHiringPipeline(app);
    } catch (e) {
      console.error("Hiring automation failed:", e.message);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(run, everyMs);
  timer.unref();
}

export function registerAiHiring(router, app) {
  const { db, clock, rateLimit } = app;
  const nowIso = () => new Date(clock()).toISOString();
  const owned = (table, id, companyId, label) => requireOwned(db, table, integer(Number(id)), companyId, label);
  const needAi = () => {
    if (!app.ai.ready)
      throw new HttpError(409, "AI is not set up. Add AI_PROVIDER (local model or Claude) in Render → Environment; see the HR guide.");
  };
  const openingFull = (id) =>
    db.prepare("SELECT o.*,d.name department_name,b.name branch_name FROM job_openings o LEFT JOIN departments d ON d.id=o.department_id LEFT JOIN branches b ON b.id=o.branch_id WHERE o.id=?").get(id);
  // HR, or the hiring manager / requester / department head of that job.
  const mayRun = async (user, o) => can(user, "recruitment.manage") || (await openingTeam(db, o.id)).includes(user.id);

  router.get("/api/admin/ai/status", { perm: "recruitment.manage" }, async ({ send }) =>
    send(200, { ready: app.ai.ready, label: app.ai.label }),
  );

  // AI writes the advert from a title and a few notes (HR or a manager raising a requisition).
  router.post("/api/ai/write-job", { concurrent: true }, async ({ user, body, send }) => {
    needAi();
    rateLimit(`ai-job:${user.id}`, 20);
    const b = await body();
    const dept = b.department_id
      ? await db.prepare("SELECT name FROM departments WHERE id=? AND company_id=?").get(integer(Number(b.department_id)), user.company_id)
      : null;
    try {
      return send(
        200,
        await aiWriteJob(app.ai, {
          title: string(b.title, "Job title", 150),
          notes: optionalString(b.notes, "Notes", 2000),
          department: dept?.name,
          location: optionalString(b.location, "Location", 120),
          min_experience_years: b.min_experience_years === "" ? null : b.min_experience_years,
        }),
      );
    } catch (e) {
      throw new HttpError(502, `The AI could not write the advert just now (${e.message}). Try again.`);
    }
  });

  // ---- benchmark and test settings (HR, or the manager who owns the job) ----
  router.get("/api/hiring/openings/:id/automation", async ({ user, params, send }) => {
    const o = await owned("job_openings", params.id, user.company_id, "job");
    if (!(await mayRun(user, o))) throw new HttpError(404, "Job not found.");
    const by = o.benchmark_by ? await db.prepare("SELECT name FROM users WHERE id=?").get(o.benchmark_by) : null;
    const tests = await db
      .prepare(
        "SELECT status,COUNT(*) n,ROUND(AVG(score)) avg FROM candidate_tests WHERE opening_id=? GROUP BY status",
      )
      .all(o.id);
    return send(200, {
      id: o.id,
      title: o.title,
      auto_pipeline: o.auto_pipeline,
      min_score: o.min_score,
      below_action: o.below_action,
      test_enabled: o.test_enabled,
      test_pass: o.test_pass,
      test_minutes: o.test_minutes,
      test_proctored: o.test_proctored,
      test_booking: o.test_booking,
      slot_days: o.slot_days,
      slot_from: o.slot_from,
      slot_to: o.slot_to,
      test_by: o.test_by,
      questions: o.test_questions ? JSON.parse(o.test_questions) : [],
      benchmark_by: by?.name ?? null,
      ai: { ready: app.ai.ready, label: app.ai.label },
      tests,
    });
  });
  router.put("/api/hiring/openings/:id/automation", async ({ user, params, body, send, audit }) => {
    const o = await owned("job_openings", params.id, user.company_id, "job");
    if (!(await mayRun(user, o))) throw new HttpError(404, "Job not found.");
    const b = await body(200_000);
    const set = {
      auto_pipeline: b.auto_pipeline ? 1 : 0,
      min_score: Math.round(number(b.min_score, "ATS benchmark", 0, 100)),
      below_action: oneOf(b.below_action ?? "hold", "Below the benchmark", BELOW),
      test_enabled: b.test_enabled ? 1 : 0,
      test_pass: Math.round(number(b.test_pass ?? 60, "Test pass mark", 1, 100)),
      test_minutes: Math.round(number(b.test_minutes ?? 20, "Test time", 5, 120)),
      test_proctored: b.test_proctored === false ? 0 : 1,
      test_booking: b.test_booking === false ? 0 : 1,
      slot_days: Math.round(number(b.slot_days ?? 3, "Days to choose from", 1, 14)),
      slot_from: Math.round(number(b.slot_from ?? 10, "Earliest start hour", 0, 23)),
      slot_to: Math.round(number(b.slot_to ?? 18, "Latest end hour", 1, 24)),
      benchmark_by: user.id,
    };
    if (b.questions !== undefined) {
      try {
        set.test_questions = b.questions && b.questions.length ? JSON.stringify(cleanTest(b.questions)) : null;
      } catch (e) {
        throw new HttpError(400, e.message);
      }
      set.test_by = set.test_questions ? (b.test_by === "ai" ? "ai" : "hr") : null;
    }
    if (set.slot_to <= set.slot_from) throw new HttpError(400, "The test hours must end after they start.");
    const keys = Object.keys(set);
    await db.prepare(`UPDATE job_openings SET ${keys.map((k) => `${k}=?`).join(",")} WHERE id=?`).run(...keys.map((k) => set[k]), o.id);
    await audit("hiring_automation_saved", { id: o.id, min_score: set.min_score, auto: set.auto_pipeline });
    return send(200, { ok: true });
  });
  router.post("/api/hiring/openings/:id/test/generate", { concurrent: true }, async ({ user, params, send }) => {
    needAi();
    const o = await openingFull((await owned("job_openings", params.id, user.company_id, "job")).id);
    if (!(await mayRun(user, o))) throw new HttpError(404, "Job not found.");
    rateLimit(`ai-test:${user.id}`, 10);
    try {
      return send(200, { questions: await aiMakeTest(app.ai, o) });
    } catch (e) {
      throw new HttpError(502, `The AI could not write the test just now (${e.message}). Try again.`);
    }
  });

  // ---- per candidate (HR) ----
  router.post("/api/admin/candidates/:id/ai-score", { perm: "recruitment.manage", concurrent: true }, async ({ companyId, params, send }) => {
    needAi();
    const c = await owned("candidates", params.id, companyId, "candidate");
    if (!c.opening_id) throw new HttpError(409, "Link the candidate to a job first.");
    try {
      const r = await aiResumeScore(app.ai, await openingFull(c.opening_id), c);
      await db.prepare("UPDATE candidates SET ai_score=?,ai_summary=?,ai_scored_at=?,ai_tries=0 WHERE id=?").run(r.score, JSON.stringify(r), nowIso(), c.id);
      return send(200, { ...r, effective: effectiveScore({ ...c, ai_score: r.score }) });
    } catch (e) {
      throw new HttpError(502, `The AI could not read this resume just now (${e.message}).`);
    }
  });
  router.post("/api/admin/candidates/:id/test", { perm: "recruitment.manage", concurrent: true }, async ({ user, companyId, params, send, audit }) => {
    const c = await owned("candidates", params.id, companyId, "candidate");
    if (!["applied", "screening"].includes(c.stage)) throw new HttpError(409, "Only a candidate at Applied or Screening can be sent the test.");
    if (!c.email) throw new HttpError(409, "The candidate has no email address.");
    const o = await openingFull(c.opening_id);
    if (!o) throw new HttpError(409, "Link the candidate to a job first.");
    const r = await sendTest(app, c, o, user);
    if (!r) throw new HttpError(409, "This job has no test questions yet. Add them, or let the AI write them, under Automation.");
    await audit("screening_test_sent", { id: c.id });
    // The link is shown to HR once (it is stored only as a hash), to share by WhatsApp when email is down.
    return send(200, { ok: true, expires: r.expires, link: `${appBase()}/test.html?t=${r.token}` });
  });
  router.get("/api/admin/candidates/:id/ai", { perm: "recruitment.manage" }, async ({ companyId, params, send }) => {
    const c = await owned("candidates", params.id, companyId, "candidate");
    const tests = await db.prepare("SELECT * FROM candidate_tests WHERE candidate_id=? ORDER BY id DESC").all(c.id);
    return send(200, {
      ai_score: c.ai_score,
      ai_summary: c.ai_summary ? JSON.parse(c.ai_summary) : null,
      effective: effectiveScore(c),
      stage: c.stage,
      pipeline: c.pipeline,
      tests: await Promise.all(
        tests.map(async (t) =>
          testView(t, await db.prepare("SELECT id,taken_at FROM candidate_test_snaps WHERE test_id=? ORDER BY id").all(t.id)),
        ),
      ),
    });
  });
  // HR marks the written answers when no AI is set up (or to overrule the AI before it marks).
  router.post("/api/admin/tests/:id/mark", { perm: "recruitment.manage" }, async ({ user, companyId, params, body, send, audit }) => {
    const t = await owned("candidate_tests", params.id, companyId, "test");
    if (t.status !== "submitted") throw new HttpError(409, "Only a submitted, unmarked test can be marked.");
    const qs = JSON.parse(t.questions);
    const given = (await body()).marks || {};
    const marks = autoMarks(qs, JSON.parse(t.answers || "{}"));
    qs.forEach((q, i) => {
      if (q.type === "short") marks[i] = { mark: Math.round(number(given[i], `Mark for question ${i + 1}`, 0, SHORT_MARKS)), out_of: SHORT_MARKS, reason: `Marked by ${user.name}` };
    });
    const r = await finishTest(app, t, marks, "hr");
    await audit("screening_test_marked", { id: t.id, score: r.score });
    return send(200, r);
  });
  router.post("/api/admin/hiring/run-now", { perm: "recruitment.manage", concurrent: true }, async ({ send }) =>
    send(200, await runHiringPipeline(app)),
  );

  // ---- the hiring manager's interview kit ----
  router.post("/api/team-hiring/candidates/:id/interview-kit", { concurrent: true }, async ({ user, params, send }) => {
    needAi();
    const c = await db.prepare("SELECT * FROM candidates WHERE id=? AND company_id=?").get(integer(Number(params.id)), user.company_id);
    const o = c?.opening_id ? await openingFull(c.opening_id) : null;
    if (!o || !(await mayRun(user, o))) throw new HttpError(404, "Candidate not found.");
    rateLimit(`ai-kit:${user.id}`, 30);
    const t = await db.prepare("SELECT score,pass_mark FROM candidate_tests WHERE candidate_id=? AND status='marked' ORDER BY id DESC LIMIT 1").get(c.id);
    try {
      return send(200, await aiInterviewKit(app.ai, o, c, t ? `${t.score}% (pass mark ${t.pass_mark}%)` : null));
    } catch (e) {
      throw new HttpError(502, `The AI could not prepare questions just now (${e.message}).`);
    }
  });

  // ---- the candidate's test page (public, by the emailed link) ----
  const testByToken = async (token) => {
    const t = await db.prepare("SELECT * FROM candidate_tests WHERE token_hash=?").get(tokenHash(String(token)));
    if (!t) throw new HttpError(404, "This test link is not valid.");
    return t;
  };
  const tz = () => app.timezone || "Asia/Kolkata";
  const canChange = (t) => !t.slot_at || (t.reschedules < MAX_RESCHEDULES && clock() < Date.parse(t.slot_at) - 3600000);
  // What the booking part of the page needs: the booked time, whether it is open, and the free times.
  const bookingInfo = (t) => {
    const out = { booking: true, slot_at: t.slot_at, slot_text: t.slot_at ? slotText(t.slot_at, tz()) : null, book_by: t.slot_at ? null : t.expires_at };
    if (t.status !== "sent") return out;
    if (t.slot_at) {
      out.opens_in = Math.max(0, Math.round((Date.parse(t.slot_at) - OPEN_EARLY_MIN * 60000 - clock()) / 1000));
      out.open_minutes = OPEN_EARLY_MIN;
      out.grace_minutes = GRACE_MIN;
    }
    out.can_change = canChange(t);
    if (out.can_change)
      out.slots = testSlots(t, clock(), tz()).map((at) => ({
        at,
        day: new Date(at).toLocaleDateString("en-IN", { timeZone: tz(), weekday: "long", day: "numeric", month: "long" }),
        time: new Date(at).toLocaleTimeString("en-IN", { timeZone: tz(), hour: "numeric", minute: "2-digit", hour12: true }),
      }));
    return out;
  };
  const testInfo = async (t) => {
    const o = await db.prepare("SELECT title FROM job_openings WHERE id=?").get(t.opening_id);
    const co = await db.prepare("SELECT name FROM companies WHERE id=?").get(t.company_id);
    const qs = JSON.parse(t.questions);
    const left = t.started_at ? Math.max(0, Math.round((Date.parse(t.started_at) + t.minutes * 60000 - clock()) / 1000)) : null;
    return {
      company: co.name,
      position: o?.title ?? "",
      minutes: t.minutes,
      count: qs.length,
      status: t.status === "sent" && t.expires_at < nowIso() ? "expired" : t.status,
      expires_at: t.expires_at,
      seconds_left: left,
      proctored: Boolean(t.proctored),
      snap_seconds: SNAP_SECONDS,
      ...(t.booking ? bookingInfo(t) : {}),
      ...(t.status === "started" ? { questions: publicTest(qs) } : {}),
    };
  };
  router.get("/api/careers/test/:token", { public: true }, async ({ req, params, send }) => {
    rateLimit(`test:${clientIp(req)}`, 120);
    return send(200, await testInfo(await testByToken(params.token)));
  });
  router.post("/api/careers/test/:token/start", { public: true }, async ({ req, params, body, send }) => {
    rateLimit(`test:${clientIp(req)}`, 120);
    const t = await testByToken(params.token);
    if (t.status === "expired") throw new HttpError(410, "This test link has expired.");
    const b = await body();
    if (t.proctored && (b.consent !== true || b.camera !== true))
      throw new HttpError(400, "This test needs your camera on and your agreement to proctoring.");
    if (t.status === "sent" && t.booking) {
      if (!t.slot_at) throw new HttpError(409, "Choose a time for your test first.");
      if (clock() < Date.parse(t.slot_at) - OPEN_EARLY_MIN * 60000)
        throw new HttpError(409, `Your test opens ${OPEN_EARLY_MIN} minutes before ${slotText(t.slot_at, tz())}.`);
    }
    if (t.status === "sent") {
      if (t.expires_at < nowIso()) throw new HttpError(410, "This test link has expired.");
      await db.prepare("UPDATE candidate_tests SET status='started',started_at=?,consent_at=? WHERE id=? AND status='sent'").run(nowIso(), t.proctored ? nowIso() : null, t.id);
    } else if (t.status !== "started") throw new HttpError(409, "This test has already been completed.");
    else if (t.proctored) await proctorEvent(t, "reload");
    return send(200, await testInfo(await testByToken(params.token)));
  });
  // ---- proctoring: warnings and camera photos while the test is running ----
  async function proctorEvent(t, kind) {
    const events = JSON.parse(t.proctor_events || "[]");
    if (events.length >= 300) return;
    events.push({ kind, at: nowIso() });
    await db
      .prepare("UPDATE candidate_tests SET proctor_events=?,proctor_flags=proctor_flags+? WHERE id=?")
      .run(JSON.stringify(events), WARNING.has(kind) ? 1 : 0, t.id);
  }
  const running = (t) => {
    if (t.status !== "started" || !t.proctored) throw new HttpError(409, "This test is not running.");
    if (Date.parse(t.started_at) + (t.minutes + 2) * 60000 < clock()) throw new HttpError(410, "The time for this test has run out.");
  };
  router.post("/api/careers/test/:token/book", { public: true }, async ({ req, params, body, send }) => {
    rateLimit(`test-book:${clientIp(req)}`, 30);
    const t = await testByToken(params.token);
    if (!t.booking || t.status !== "sent") throw new HttpError(409, "This test cannot be booked now.");
    if (t.expires_at < nowIso()) throw new HttpError(410, "This test link has expired.");
    if (!canChange(t))
      throw new HttpError(409, t.reschedules >= MAX_RESCHEDULES ? "The time has already been changed twice." : "The time can no longer be changed (less than an hour to go).");
    const slot = String((await body()).slot || "");
    if (!testSlots(t, clock(), tz()).includes(slot)) throw new HttpError(400, "Choose one of the times shown.");
    const again = Boolean(t.slot_at);
    await db
      .prepare("UPDATE candidate_tests SET slot_at=?,booked_at=?,expires_at=?,reschedules=reschedules+?,reminded_at=NULL WHERE id=?")
      .run(slot, nowIso(), new Date(Date.parse(slot) + GRACE_MIN * 60000).toISOString(), again ? 1 : 0, t.id);
    const c = await db.prepare("SELECT * FROM candidates WHERE id=?").get(t.candidate_id);
    await db
      .prepare("INSERT INTO candidate_events(candidate_id,kind,detail,actor_id,created_at) VALUES(?,?,?,?,?)")
      .run(c.id, "pipeline", `${again ? "Changed the screening test time to" : "Booked the screening test for"} ${slotText(slot, tz())}.`, null, nowIso());
    await candidateMail(app, c, "test_booked", { details: slotText(slot, tz()), link: `${appBase()}/test.html?t=${params.token}` });
    return send(200, await testInfo(await testByToken(params.token)));
  });

  router.post("/api/careers/test/:token/event", { public: true }, async ({ req, params, body, send }) => {
    rateLimit(`test-ev:${clientIp(req)}`, 300);
    const t = await testByToken(params.token);
    running(t);
    await proctorEvent(t, oneOf((await body()).kind, "Event", Object.keys(PROCTOR_EVENTS)));
    return send(200, { ok: true });
  });
  router.post("/api/careers/test/:token/snap", { public: true }, async ({ req, params, body, send }) => {
    rateLimit(`test-snap:${clientIp(req)}`, 300);
    const t = await testByToken(params.token);
    running(t);
    const image = String((await body(400_000)).image || "");
    const bytes = Buffer.from(image, "base64");
    // A JPEG from the camera: starts FF D8, a few KB to 250 KB.
    if (bytes.length < 500 || bytes.length > 250_000 || bytes[0] !== 0xff || bytes[1] !== 0xd8)
      throw new HttpError(400, "That is not a camera photo.");
    const n = Number((await db.prepare("SELECT COUNT(*) n FROM candidate_test_snaps WHERE test_id=?").get(t.id)).n);
    if (n >= Math.ceil(((t.minutes + 2) * 60) / SNAP_SECONDS) + 10) return send(200, { ok: true, skipped: true });
    await db
      .prepare("INSERT INTO candidate_test_snaps(company_id,test_id,taken_at,data) VALUES(?,?,?,?)")
      .run(t.company_id, t.id, nowIso(), await app.blobs.put(bytes.toString("base64"), "test-photos"));
    return send(201, { ok: true });
  });

  router.post("/api/careers/test/:token/submit", { public: true }, async ({ req, params, body, send }) => {
    rateLimit(`test:${clientIp(req)}`, 120);
    const t = await testByToken(params.token);
    if (t.status === "expired") throw new HttpError(410, "The time for this test has run out.");
    if (t.status !== "started") throw new HttpError(409, t.status === "sent" ? "Start the test first." : "This test has already been completed.");
    // A small allowance for the network; after that the test counts as not completed.
    if (Date.parse(t.started_at) + (t.minutes + 2) * 60000 < clock()) {
      await db.prepare("UPDATE candidate_tests SET status='expired' WHERE id=?").run(t.id);
      throw new HttpError(410, "The time for this test has run out.");
    }
    const qs = JSON.parse(t.questions);
    const raw = (await body(100_000)).answers || {};
    const answers = {};
    qs.forEach((q, i) => {
      const v = raw[i];
      if (v === undefined || v === null || v === "") return;
      answers[i] = q.type === "mcq" ? Math.round(number(Number(v), `Answer ${i + 1}`, 0, q.options.length - 1)) : String(v).slice(0, 3000);
    });
    await db.prepare("UPDATE candidate_tests SET status='submitted',answers=?,submitted_at=? WHERE id=?").run(JSON.stringify(answers), nowIso(), t.id);
    // Only multiple choice: marked at once. Written answers wait for the AI (within a minute) or HR.
    if (!qs.some((q) => q.type === "short")) await finishTest(app, { ...t, status: "submitted" }, autoMarks(qs, answers), "auto");
    else if (!app.ai.ready) {
      const hr = (await staffWith(db, t.company_id, ["recruitment.manage"])).map((r) => r.id);
      const c = await db.prepare("SELECT name FROM candidates WHERE id=?").get(t.candidate_id);
      if (hr.length)
        await app.notify(hr, { companyId: t.company_id, kind: "hiring", title: `Screening test to mark: ${c.name}`, body: "The written answers need marking (no AI is set up).", link: "rcandidates" });
    }
    return send(200, { ok: true });
  });

  // ---- HR: proctoring photos and the decision on a flagged test ----
  router.get("/api/admin/test-photos/:id", { perm: "recruitment.manage" }, async ({ companyId, params, res, headers }) => {
    const p = await owned("candidate_test_snaps", params.id, companyId, "photo");
    const bytes = await app.blobs.bytes(p.data);
    res.writeHead(200, { ...headers, "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=3600" });
    res.end(bytes);
  });
  router.post("/api/admin/tests/:id/proctor-decision", { perm: "recruitment.manage" }, async ({ user, companyId, params, body, send, audit }) => {
    const t = await owned("candidate_tests", params.id, companyId, "test");
    if (t.proctor_review !== "pending") throw new HttpError(409, "This test is not waiting for a proctoring check.");
    const b = await body();
    const decision = oneOf(b.decision, "Decision", ["accept", "reject"]);
    const note = optionalString(b.note, "Note", 300);
    const c = await db.prepare("SELECT * FROM candidates WHERE id=?").get(t.candidate_id);
    await db.prepare("UPDATE candidate_tests SET proctor_review=? WHERE id=?").run(decision === "accept" ? "accepted" : "rejected", t.id);
    if (decision === "accept") {
      const o = await db.prepare("SELECT * FROM job_openings WHERE id=?").get(t.opening_id);
      await toManager(app, c, o, `Screening test ${t.score}%; proctoring checked by ${user.name}${note ? ` (${note})` : ""}.`);
    } else {
      await db.prepare("UPDATE candidates SET pipeline='test_failed',pipeline_at=? WHERE id=?").run(nowIso(), c.id);
      await app.moveCandidateStage(c, "rejected", note || "The screening test did not meet the proctoring rules", user, companyId);
    }
    await audit("screening_test_proctor_decision", { id: t.id, decision });
    return send(200, { ok: true });
  });

  // ---- job boards (HR) ----
  router.get("/api/admin/job-boards", { perm: "recruitment.manage" }, async ({ companyId, send }) => {
    const boards = await db.prepare("SELECT * FROM job_boards WHERE company_id=? ORDER BY id").all(companyId);
    const key = encryptionKey();
    return send(
      200,
      boards.map((b) => {
        let cfg = {};
        try {
          cfg = key ? decryptJson(b.settings, key) : {};
        } catch {
          /* unreadable settings show as blank */
        }
        return {
          id: b.id,
          name: b.name,
          active: b.active,
          auto_post: b.auto_post,
          last_error: b.last_error,
          url: cfg.url || "",
          auth_header: cfg.auth_header || "",
          auth_hint: cfg.auth_value ? mask(cfg.auth_value) : "",
        };
      }),
    );
  });
  const boardSettings = (b, old = {}) => {
    const url = string(b.url ?? old.url, "Posting address", 500);
    let u;
    try {
      u = new URL(url);
    } catch {
      throw new HttpError(400, "The posting address must be a web address.");
    }
    if (u.protocol !== "https:") throw new HttpError(400, "The posting address must start with https://.");
    return {
      url,
      auth_header: optionalString(b.auth_header ?? old.auth_header, "Header name", 60) || "",
      // A blank password keeps the saved one.
      auth_value: b.auth_value ? string(b.auth_value, "Key or token", 2000) : old.auth_value || "",
    };
  };
  router.post("/api/admin/job-boards", { perm: "recruitment.manage" }, async ({ user, companyId, body, send, audit }) => {
    const b = await body();
    const settings = encryptJson(boardSettings(b), boardKey());
    const id = Number(
      (
        await db
          .prepare("INSERT INTO job_boards(company_id,name,settings,active,auto_post,created_by,created_at) VALUES(?,?,?,?,?,?,?)")
          .run(companyId, string(b.name, "Board name", 60), settings, 1, b.auto_post ? 1 : 0, user.id, nowIso())
      ).lastInsertRowid,
    );
    await audit("job_board_added", { id });
    return send(201, { id });
  });
  router.patch("/api/admin/job-boards/:id", { perm: "recruitment.manage" }, async ({ companyId, params, body, send, audit }) => {
    const board = await owned("job_boards", params.id, companyId, "job board");
    const b = await body();
    const old = decryptJson(board.settings, boardKey());
    await db
      .prepare("UPDATE job_boards SET name=?,settings=?,active=?,auto_post=? WHERE id=?")
      .run(
        b.name !== undefined ? string(b.name, "Board name", 60) : board.name,
        encryptJson(boardSettings(b, old), boardKey()),
        b.active !== undefined ? (b.active ? 1 : 0) : board.active,
        b.auto_post !== undefined ? (b.auto_post ? 1 : 0) : board.auto_post,
        board.id,
      );
    await audit("job_board_changed", { id: board.id });
    return send(200, { ok: true });
  });
  router.delete("/api/admin/job-boards/:id", { perm: "recruitment.manage" }, async ({ companyId, params, send, audit }) => {
    const board = await owned("job_boards", params.id, companyId, "job board");
    await db.prepare("DELETE FROM job_boards WHERE id=?").run(board.id);
    await audit("job_board_removed", { id: board.id });
    return send(200, { ok: true });
  });
  router.post("/api/admin/openings/:id/post-to-boards", { perm: "recruitment.manage", concurrent: true }, async ({ companyId, params, send, audit }) => {
    const o = await openingFull((await owned("job_openings", params.id, companyId, "job")).id);
    if (o.status !== "open" || o.approval_status !== "approved") throw new HttpError(409, "Only an open, approved job can be posted.");
    const boards = await db.prepare("SELECT * FROM job_boards WHERE company_id=? AND active=1").all(companyId);
    if (!boards.length) throw new HttpError(409, "Add a job board first under Hiring → Job boards.");
    const results = [];
    for (const b of boards) results.push(await postToBoard(app, b, o));
    await audit("job_posted_to_boards", { id: o.id, boards: results.map((r) => `${r.board}:${r.status}`) });
    return send(200, { results });
  });
  router.get("/api/admin/openings/:id/board-posts", { perm: "recruitment.manage" }, async ({ companyId, params, send }) => {
    const o = await owned("job_openings", params.id, companyId, "job");
    return send(
      200,
      await db
        .prepare("SELECT p.status,p.external_ref,p.error,p.posted_at,b.name board FROM job_board_posts p JOIN job_boards b ON b.id=p.board_id WHERE p.opening_id=? ORDER BY b.name")
        .all(o.id),
    );
  });

  // ---- free job distribution: an XML feed (Indeed, Jooble, Adzuna, Careerjet and other aggregators read it) ----
  router.get("/api/careers/:companyId/jobs.xml", { public: true }, async ({ req, params, res, headers }) => {
    rateLimit(`feed:${clientIp(req)}`, 120);
    const co = await db.prepare("SELECT id,name FROM companies WHERE id=? AND active=1").get(integer(Number(params.companyId)));
    if (!co) throw new HttpError(404, "Not found.");
    const base = (process.env.APP_URL || process.env.PUBLIC_URL || `https://${req.headers.host}`).replace(/\/$/, "");
    const jobs = await db
      .prepare(
        `SELECT o.*,d.name department_name,b.name branch_name FROM job_openings o LEFT JOIN departments d ON d.id=o.department_id LEFT JOIN branches b ON b.id=o.branch_id
         WHERE o.company_id=? AND o.published=1 AND o.approval_status='approved' AND o.status='open' AND (o.closing_date IS NULL OR o.closing_date>=?) ORDER BY o.id DESC`,
      )
      .all(co.id, nowIso().slice(0, 10));
    const body = `<?xml version="1.0" encoding="utf-8"?>\n<source>\n<publisher>${xml(co.name)}</publisher>\n<publisherurl>${xml(`${base}/careers.html?c=${co.id}`)}</publisherurl>\n<lastBuildDate>${new Date(clock()).toUTCString()}</lastBuildDate>\n${jobs
      .map(
        (o) =>
          `<job>\n<title><![CDATA[${o.title}]]></title>\n<date>${new Date(o.created_at).toUTCString()}</date>\n<referencenumber>J${o.id}</referencenumber>\n<url>${xml(`${base}/careers.html?c=${co.id}&job=${o.id}`)}</url>\n<company><![CDATA[${co.name}]]></company>\n<city><![CDATA[${o.location || o.branch_name || ""}]]></city>\n<country>IN</country>\n<description><![CDATA[${String(o.description || "").replace(/]]>/g, "]]")}${o.qualifications ? `\n\nQualifications: ${o.qualifications}` : ""}]]></description>\n${o.salary_min || o.salary_max ? `<salary><![CDATA[INR ${o.salary_min ?? ""}${o.salary_max ? ` - ${o.salary_max}` : ""} per year]]></salary>\n` : ""}<jobtype>${xml(o.employment_type || "full_time")}</jobtype>\n<category><![CDATA[${o.department_name || ""}]]></category>\n<experience>${o.min_experience_years ?? ""}</experience>\n</job>`,
      )
      .join("\n")}\n</source>\n`;
    res.writeHead(200, { ...headers, "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=900" });
    res.end(body);
  });
}

/** A test as HR sees it: each question with the answer given and the mark. */
function testView(t, photos = []) {
  const qs = JSON.parse(t.questions);
  const answers = JSON.parse(t.answers || "{}");
  const marks = t.marks ? JSON.parse(t.marks) : null;
  return {
    id: t.id,
    status: t.status,
    score: t.score,
    passed: t.passed,
    pass_mark: t.pass_mark,
    marked_by: t.marked_by,
    sent_at: t.sent_at,
    submitted_at: t.submitted_at,
    started_at: t.started_at,
    slot_at: t.slot_at,
    total: testTotal(qs),
    proctored: Boolean(t.proctored),
    proctor_review: t.proctor_review,
    warnings: t.proctor_flags,
    events: JSON.parse(t.proctor_events || "[]").map((e) => ({ ...e, label: PROCTOR_EVENTS[e.kind] || e.kind, warning: WARNING.has(e.kind) })),
    photos,
    items: qs.map((q, i) => ({
      type: q.type,
      text: q.text,
      ...(q.type === "mcq" ? { options: q.options, correct: q.correct } : { rubric: q.rubric }),
      answer: answers[i] ?? null,
      mark: marks?.[i]?.mark ?? null,
      out_of: q.type === "short" ? SHORT_MARKS : 1,
      reason: marks?.[i]?.reason ?? null,
    })),
  };
}
