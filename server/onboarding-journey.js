import { appointmentLetter } from "./letters.js";
import { textPdf } from "./text-pdf.js";
import { candidateMail } from "./routes/recruitment-plus.js";
import { createInvite } from "./routes/preboarding.js";
import { encryptionKey } from "./crypto-store.js";

// The joiner's onboarding journey, from offer to first day:
//  - how complete each joiner is (every mandatory step, as a percentage);
//  - the appointment letter, mailed a few days before joining, which they must accept;
//  - the welcome mail on the joining day itself, with the company's list of contacts (SPoCs).

/**
 * Every mandatory step and whether it is done. `p` is the preboarding row (or null), `offer`
 * the offer, `docs` its documents, `agreements` the company's joining documents with given_at.
 */
export function joiningProgress({ p, offer, docs = [], agreements = [], sensitive = {} }) {
  const f = p ? JSON.parse(p.form || "{}") : {};
  const has = (k) => docs.some((d) => d.kind === k);
  const steps = [
    ["offer", "Accept the offer", offer?.status === "accepted"],
    ["details", "Personal details", Boolean(f.date_of_birth && f.gender && f.phone && f.address && f.emergency_name && f.emergency_phone)],
    ["relatives", "Relatives in the company", f.relatives_declared === "no" || (f.relatives_declared === "yes" && (f.relatives ?? []).some((r) => r.name && r.relation))],
    ["experience", "Experience", f.has_experience === "no" || (f.has_experience === "yes" && (f.employment ?? []).some((r) => r.employer))],
    ...(encryptionKey() ? [["bank", "Bank details", Boolean(sensitive.account_holder && sensitive.bank_account && sensitive.ifsc)]] : []),
    ...(agreements.some((a) => a.required) ? [["sign", "Sign joining documents", agreements.every((a) => !a.required || a.given_at)]] : []),
    ["id_proof", "ID proof", has("id_proof")],
    ["address_proof", "Address proof", has("address_proof")],
    ["photo", "Photograph for the ID card", docs.some((d) => d.kind === "photo" && ["image/jpeg", "image/png"].includes(d.mime))],
    ["submitted", "Submit to HR", ["submitted", "verified"].includes(p?.status)],
    // Counted once the letter has gone out, so a joiner can reach 100% before it is due.
    ...(p?.appointment_sent_at ? [["appointment", "Accept the appointment letter", Boolean(p.appointment_accepted_at)]] : []),
  ].map(([key, label, done]) => ({ key, label, done: Boolean(done) }));
  const done = steps.filter((s) => s.done).length;
  return { percent: Math.round((done / steps.length) * 100), steps, missing: steps.filter((s) => !s.done).map((s) => s.label) };
}

/** The appointment letter as the joiner sees it before their first day. */
export async function joinerAppointmentLetter(app, p, { employeeCode = null } = {}) {
  const { db } = app;
  const c = await db.prepare("SELECT * FROM candidates WHERE id=?").get(p.candidate_id);
  const o = await db.prepare("SELECT * FROM offers WHERE candidate_id=? AND status IN ('sent','accepted') ORDER BY id DESC").get(c.id);
  if (!o) return null;
  const company = await db.prepare("SELECT name FROM companies WHERE id=?").get(c.company_id);
  const addMonths = (d, n) => {
    const x = new Date(`${d}T00:00:00Z`);
    x.setUTCMonth(x.getUTCMonth() + n);
    return x.toISOString().slice(0, 10);
  };
  return {
    candidate: c,
    offer: o,
    company: company.name,
    letter: appointmentLetter({
      company: company.name,
      person: { name: c.name, designation_name: o.designation, employee_code: employeeCode },
      joined: o.joining_date,
      probationEnd: o.probation_months > 0 ? addMonths(o.joining_date, o.probation_months) : null,
      gross: o.monthly_gross,
      today: app.dayOf(new Date(app.clock()).toISOString()),
    }),
  };
}

/** Mails the appointment letter (PDF) with a fresh private link where the joiner accepts it. */
export async function sendAppointmentLetter(app, p, actorId) {
  const { db } = app;
  const a = await joinerAppointmentLetter(app, p);
  if (!a) return { sent: false, reason: "There is no offer for this candidate." };
  if (a.offer.status !== "accepted") return { sent: false, reason: "The candidate has not accepted the offer yet." };
  // A new link replaces the earlier one; the email says so.
  const { link } = await createInvite(app, actorId, a.candidate.company_id, a.candidate);
  const emailed = await candidateMail(
    app,
    a.candidate,
    "appointment_letter",
    { link, joining_date: a.offer.joining_date, position: a.offer.designation },
    [{ filename: "Appointment-letter.pdf", content: textPdf({ heading: a.company, ...a.letter }).toString("base64") }],
  );
  await db.prepare("UPDATE preboarding SET appointment_sent_at=COALESCE(appointment_sent_at,?) WHERE id=?").run(new Date(app.clock()).toISOString(), p.id);
  await db
    .prepare("INSERT INTO candidate_events(candidate_id,kind,detail,actor_id,created_at) VALUES(?,?,?,?,?)")
    .run(a.candidate.id, "appointment_sent", emailed ? `Emailed to ${a.candidate.email}` : "Not emailed (no email or mail not set up)", actorId ?? null, new Date(app.clock()).toISOString());
  return { sent: true, emailed: Boolean(emailed), link };
}

const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** Appointment letters due: accepted offers joining within the company's number of days. */
export async function sendDueAppointmentLetters(app) {
  const { db } = app;
  const today = app.dayOf(new Date(app.clock()).toISOString());
  let sent = 0;
  for (const co of await db.prepare("SELECT id,appointment_days_before n FROM companies WHERE appointment_days_before>0").all()) {
    const due = await db
      .prepare(
        `SELECT p.* FROM preboarding p JOIN candidates c ON c.id=p.candidate_id
           JOIN offers o ON o.candidate_id=c.id AND o.status='accepted'
         WHERE p.company_id=? AND p.appointment_sent_at IS NULL AND c.stage='offer'
           AND o.joining_date>=? AND o.joining_date<=?`,
      )
      .all(co.id, today, addDays(today, co.n));
    for (const p of due) if ((await sendAppointmentLetter(app, p, null)).sent) sent++;
  }
  return sent;
}

/** The SPoC list as plain lines for an email. */
export async function spocLines(db, companyId) {
  const rows = await db.prepare("SELECT * FROM onboarding_spocs WHERE company_id=? ORDER BY sort,id").all(companyId);
  return rows.map((r) => `${r.area}: ${r.name}${r.phone ? `, ${r.phone}` : ""}${r.email ? `, ${r.email}` : ""}`).join("\n");
}

/** Welcome mails for people whose joining day is today (from 9 am company time). */
export async function sendJoiningDayWelcomes(app) {
  const { db } = app;
  const now = new Date(app.clock()).toISOString();
  const today = app.dayOf(now);
  // The company's local hour (India by default).
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: process.env.REPORT_TIMEZONE || "Asia/Kolkata" }).format(new Date(app.clock())));
  if (hour < 9) return 0;
  let sent = 0;
  const due = await db
    .prepare(
      `SELECT u.*,m.name manager_name,m.email manager_email,b.name buddy_name FROM users u
         LEFT JOIN users m ON m.id=u.manager_id LEFT JOIN users b ON b.id=u.buddy_id
       WHERE u.welcome_due=1 AND u.welcome_sent_at IS NULL AND u.active=1 AND u.date_of_joining<=?`,
    )
    .all(today);
  for (const u of due) {
    // Mark first, so a slow mail server never sends it twice.
    const claimed = await db.prepare("UPDATE users SET welcome_sent_at=? WHERE id=? AND welcome_sent_at IS NULL").run(now, u.id);
    if (!claimed.changes) continue;
    const spocs = await spocLines(db, u.company_id);
    const base = (process.env.APP_URL || process.env.PUBLIC_URL || "").replace(/\/$/, "");
    const cand = await db.prepare("SELECT id,opening_id FROM candidates WHERE user_id=? ORDER BY id DESC").get(u.id);
    const to = [u.personal_email, u.email].filter((e, i, all) => e && all.findIndex((x) => x?.toLowerCase() === e.toLowerCase()) === i);
    for (const email of to)
      await candidateMail(app, { id: cand?.id ?? null, company_id: u.company_id, name: u.name, email, opening_id: cand?.opening_id ?? null }, "joining_welcome", {
        joining_date: u.date_of_joining,
        login_url: base || "your HR portal address",
        login_email: u.email,
        manager: u.manager_name ?? "to be confirmed",
        manager_email: u.manager_email ?? "",
        buddy: u.buddy_name ?? "to be confirmed",
        spocs: spocs || "HR will share the contacts for each department with you.",
      });
    sent++;
  }
  return sent;
}

export function scheduleOnboardingJourney(app) {
  const run = async () => {
    await sendDueAppointmentLetters(app).catch((e) => console.error("Appointment letters:", e.message));
    await sendJoiningDayWelcomes(app).catch((e) => console.error("Joining-day welcome:", e.message));
  };
  void run();
  setInterval(run, 30 * 60000).unref();
}
