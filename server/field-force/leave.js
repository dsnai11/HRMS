// Field Force: automatic leave at the report time (BRD FR-07), when HR switches it on.
//
// Who: field staff on a working day who have not punched in, are not on leave or on duty,
// and gave no reason by any route (app, WhatsApp, IVR or AI call). Anyone who said they are
// on the way to a customer or market, or gave any other reason, is never marked. Existing
// leave (applied or approved, either half of the day) is checked first and left alone.
//
// How: a full-day leave request of the type HR chose (Leave Without Pay by default), approved
// at once, with the ledger entry a normal approval makes, so balances, payroll and the leave
// screens treat it like any other leave. HR can cancel it from the usual leave screen.
// If the person punches in later the same day, it is cancelled automatically.
import { leaveYearOf, localToUtcMs } from "../calendar.js";
import { companySettings, yearBalance } from "../leave-ledger.js";

const NOTE = "Marked automatically by Field Force: not punched in and no reason given by the report time.";

export async function markAutoLeave(app, companyId, day, people, times, at) {
  const { db } = app;
  const marked = [];
  const skipped = [];
  if (!times.auto_leave) return { marked, skipped };
  const candidates = people.filter((p) => p.status === "no_reply" && !p.reason);
  if (!candidates.length) return { marked, skipped };
  const type = times.auto_leave_type_id
    ? await db.prepare("SELECT * FROM leave_types WHERE id=? AND company_id=? AND active=1").get(times.auto_leave_type_id, companyId)
    : null;
  if (!type) {
    for (const p of candidates) skipped.push({ ...p, why: "No leave type chosen for automatic leave" });
    return { marked, skipped };
  }
  const settings = await companySettings(db, companyId);
  const year = leaveYearOf(day, settings.leaveYearStartMonth);
  for (const p of candidates) {
    const existing = await db.prepare("SELECT 1 FROM leave_days WHERE user_id=? AND day=? LIMIT 1").get(p.id, day);
    if (existing) {
      skipped.push({ ...p, why: "Already has leave for part of the day" });
      continue;
    }
    if (!type.unlimited) {
      const pendingDays = (
        await db
          .prepare("SELECT COALESCE(SUM(days),0) n FROM leave_requests WHERE user_id=? AND leave_type_id=? AND leave_year=? AND status='pending'")
          .get(p.id, type.id, year)
      ).n;
      if ((await yearBalance(db, p.id, type.id, year)) - pendingDays < 1 - 1e-9) {
        skipped.push({ ...p, why: `Not enough ${type.name} balance` });
        continue;
      }
    }
    try {
      const id = await app.transaction(async () => {
        const reqId = Number(
          (
            await db
              .prepare(
                `INSERT INTO leave_requests(company_id,user_id,leave_type_id,from_date,to_date,half_day,days,leave_year,reason,status,decided_by,decided_at,decision_note,created_at)
                 VALUES(?,?,?,?,?,NULL,1,?,?,'approved',NULL,?,?,?)`,
              )
              .run(companyId, p.id, type.id, day, day, year, "Not punched in, no reason (Field Force)", at, NOTE, at)
          ).lastInsertRowid,
        );
        for (const session of ["first", "second"])
          await db.prepare("INSERT INTO leave_days(request_id,user_id,day,session,paid) VALUES(?,?,?,?,?)").run(reqId, p.id, day, session, type.paid);
        await db
          .prepare(
            "INSERT INTO leave_ledger(company_id,user_id,leave_type_id,leave_year,kind,days,ref_id,note,created_by,created_at) VALUES(?,?,?,?,'used',-1,?,?,NULL,?)",
          )
          .run(companyId, p.id, type.id, year, reqId, "Field Force automatic leave", at);
        await db
          .prepare(
            `INSERT INTO ff_days(company_id,user_id,day,leave_request_id,leave_marked_at,leave_note) VALUES(?,?,?,?,?,?)
             ON CONFLICT (user_id,day) DO UPDATE SET leave_request_id=EXCLUDED.leave_request_id,leave_marked_at=EXCLUDED.leave_marked_at,leave_note=EXCLUDED.leave_note,leave_undone_at=NULL`,
          )
          .run(companyId, p.id, day, reqId, at, type.name);
        return reqId;
      });
      await app.audit(null, "ff_leave_marked", { employeeId: p.id, day, request: id, type: type.code }, companyId);
      await app.notify([p.id], {
        companyId,
        kind: "activation",
        title: `You have been marked on ${type.name} for today`,
        body: `You had not punched in or given a reason by ${times.report}. If you are working, punch in now and it will be removed automatically; otherwise speak to HR.`,
        link: "myattendance",
      });
      marked.push({ ...p, leave_type: type.name });
    } catch (e) {
      // A leave applied at the same moment wins (unique leave day); nothing is marked.
      skipped.push({ ...p, why: e?.code === "23505" ? "Already has leave for part of the day" : "Could not mark leave" });
    }
  }
  return { marked, skipped };
}

/** Removes today's automatic leave for anyone who has since punched in. */
export async function undoAutoLeave(app) {
  const { db, timezone } = app;
  const at = new Date(app.clock()).toISOString();
  const day = app.dayOf(at);
  const rows = await db
    .prepare(
      `SELECT f.company_id,f.user_id,f.leave_request_id,r.status,r.leave_type_id,r.leave_year,r.days FROM ff_days f JOIN leave_requests r ON r.id=f.leave_request_id
       WHERE f.day=? AND f.leave_undone_at IS NULL`,
    )
    .all(day);
  for (const r of rows) {
    if (r.status !== "approved") {
      // HR already cancelled it by hand.
      await db.prepare("UPDATE ff_days SET leave_undone_at=? WHERE user_id=? AND day=?").run(at, r.user_id, day);
      continue;
    }
    const punched = await db.prepare("SELECT 1 FROM shifts WHERE user_id=? AND in_at>=? LIMIT 1").get(r.user_id, new Date(localToUtcMs(day, "00:00", timezone)).toISOString());
    if (!punched) continue;
    await app.transaction(async () => {
      await db
        .prepare(
          "INSERT INTO leave_ledger(company_id,user_id,leave_type_id,leave_year,kind,days,ref_id,note,created_by,created_at) VALUES(?,?,?,?,'reversal',?,?,?,NULL,?)",
        )
        .run(r.company_id, r.user_id, r.leave_type_id, r.leave_year, r.days, r.leave_request_id, "Field Force: punched in later", at);
      await db.prepare("DELETE FROM leave_days WHERE request_id=?").run(r.leave_request_id);
      await db
        .prepare("UPDATE leave_requests SET status='cancelled',decided_at=?,decision_note=? WHERE id=?")
        .run(at, "Cancelled automatically: punched in later the same day.", r.leave_request_id);
      await db.prepare("UPDATE ff_days SET leave_undone_at=? WHERE user_id=? AND day=?").run(at, r.user_id, day);
    });
    await app.audit(null, "ff_leave_undone", { employeeId: r.user_id, day, request: r.leave_request_id }, r.company_id);
    await app.notify([r.user_id], { companyId: r.company_id, kind: "activation", title: "Today's automatic leave was removed: you punched in", link: "myattendance" });
  }
}
