// Field Force: the BRD's dashboard and audit trail (sections 4 and 6). Read-only; HR and
// branch-scoped staff with attendance.read see their own people.
//   GET /api/field-force/dashboard?from=&to=   day-by-day counts over up to 31 days
//   GET /api/field-force/log?from=&to=&user_id=&format=csv   one row per person per day
import { HttpError, csvCell, isoDate, oneOf, optionalId } from "../http.js";
import { daysBetween, eachDay } from "../calendar.js";
import { branchScope } from "../scope.js";
import { PLAN_STATUS, REASONS, STATUS, TEAMS, dayStatus, summary } from "./activation.js";
import { PURPOSES } from "./plan.js";

const MAX_DAYS = 31;
const CHANNELS = ["whatsapp", "ivr", "ai"];

function contactCounts(people) {
  const out = Object.fromEntries(CHANNELS.map((c) => [c, { sent: 0, delivered: 0, read: 0, answered: 0, no_answer: 0, failed: 0, skipped: 0 }]));
  for (const p of people)
    for (const c of p.contacts) {
      const box = out[c.channel];
      if (!box) continue;
      box[c.status] = (box[c.status] ?? 0) + 1;
      if (c.delivered_at) box.delivered++;
      if (c.read_at) box.read++;
    }
  return out;
}

const fmtTime = (iso, tz) =>
  iso ? new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso)) : "";

export function registerDashboard(router, app) {
  const { db } = app;
  const today = () => app.dayOf(new Date(app.clock()).toISOString());
  const range = (query) => {
    const to = query.get("to") ? isoDate(query.get("to"), "To") : today();
    const from = query.get("from") ? isoDate(query.get("from"), "From") : to;
    if (from > to) throw new HttpError(400, "From must be on or before To.");
    if (daysBetween(from, to) >= MAX_DAYS) throw new HttpError(400, `Choose up to ${MAX_DAYS} days.`);
    return { from, to };
  };
  const filters = (user, query) => ({
    team: query.get("team") ? oneOf(query.get("team"), "Team", Object.keys(TEAMS)) : null,
    branchId: optionalId(query.get("branch_id") ? Number(query.get("branch_id")) : null, "Branch"),
    scope: branchScope(user),
  });

  router.get("/api/field-force/dashboard", { perm: "attendance.read" }, async ({ user, companyId, query, send }) => {
    const { from, to } = range(query);
    const f = filters(user, query);
    const days = [];
    for (const day of eachDay(from, to)) {
      const { people } = await dayStatus(app, companyId, day, f);
      const working = people.filter((p) => p.status !== "off");
      days.push({ day, ...summary(people), working: working.length, contacts: contactCounts(people) });
    }
    const alerts = await db
      .prepare(
        `SELECT a.day,a.kind,a.level,COUNT(*) n FROM ff_alerts a JOIN users u ON u.id=a.user_id
         WHERE a.company_id=? AND a.day>=? AND a.day<=?${f.scope.sql}
         GROUP BY a.day,a.kind,a.level`,
      )
      .all(companyId, from, to, ...(f.scope.params ?? []));
    for (const d of days) {
      const mine = alerts.filter((a) => a.day === d.day);
      d.alerts = {
        no_movement: mine.filter((a) => a.kind === "no_movement").reduce((s, a) => s + Number(a.n), 0),
        no_signal: mine.filter((a) => a.kind === "no_signal").reduce((s, a) => s + Number(a.n), 0),
        to_manager: mine.filter((a) => a.level === "manager").reduce((s, a) => s + Number(a.n), 0),
      };
    }
    return send(200, { from, to, days, labels: { status: STATUS, reasons: REASONS, plans: PLAN_STATUS } });
  });

  router.get("/api/field-force/log", { perm: "attendance.read" }, async ({ user, companyId, query, send, res, audit }) => {
    const { from, to } = range(query);
    const f = filters(user, query);
    const only = query.get("user_id") ? [Number(query.get("user_id"))] : null;
    const tz = app.timezone;
    const rows = [];
    for (const day of eachDay(from, to)) {
      const { people } = await dayStatus(app, companyId, day, { ...f, only });
      const ids = people.map((p) => p.id);
      const alerts = ids.length
        ? await db
            .prepare(`SELECT user_id,kind,level,at FROM ff_alerts WHERE day=? AND user_id IN (${ids.map(() => "?").join(",")}) ORDER BY at`)
            .all(day, ...ids)
        : [];
      for (const p of people) {
        if (p.status === "off") continue;
        rows.push({
          day,
          user_id: p.id,
          employee_code: p.employee_code,
          name: p.name,
          team: TEAMS[p.field_team],
          branch: p.branch_name,
          manager: p.manager_name,
          status: STATUS[p.status],
          first_in: fmtTime(p.first_in, tz),
          plan: p.plan_status ? PLAN_STATUS[p.plan_status] : "",
          plan_at: fmtTime(p.plan_at, tz),
          plan_places: p.plan.map((it) => `${it.place}${it.area ? `, ${it.area}` : ""} (${PURPOSES[it.purpose]})`).join("; "),
          reason: p.reason ? REASONS[p.reason] : "",
          reason_via: p.reason_via ?? "",
          reason_at: fmtTime(p.reason_at, tz),
          nudged_at: fmtTime(p.nudged_at, tz),
          reminded_at: fmtTime(p.reminded_at, tz),
          contacts: p.contacts
            .map(
              (c) =>
                `${fmtTime(c.created_at, tz)} ${c.channel}/${c.step}: ${c.status}${c.read_at ? " (read)" : c.delivered_at ? " (delivered)" : ""}${c.reason ? ` → ${REASONS[c.reason] ?? c.reason}` : ""}`,
            )
            .join("; "),
          alerts: alerts
            .filter((a) => a.user_id === p.id)
            .map((a) => `${fmtTime(a.at, tz)} ${a.kind === "no_movement" ? "no movement" : "no location"}${a.level === "manager" ? " → manager" : ""}`)
            .join("; "),
          leave: p.leave_marked_at
            ? `${p.leave_note ?? "Leave"} marked ${fmtTime(p.leave_marked_at, tz)}${p.leave_undone_at ? `, removed ${fmtTime(p.leave_undone_at, tz)} (punched in)` : ""}`
            : "",
        });
      }
    }
    if (query.get("format") !== "csv") return send(200, { from, to, rows });
    await audit("ff_log_exported", { from, to, rows: rows.length });
    const head = ["Date", "Employee code", "Name", "Team", "Branch", "Manager", "Status", "First punch", "Day plan", "Plan saved", "Places", "Reason", "Reason via", "Reason at", "Morning message", "Reminder", "Messages and calls", "Movement alerts", "Leave"];
    const keys = ["day", "employee_code", "name", "team", "branch", "manager", "status", "first_in", "plan", "plan_at", "plan_places", "reason", "reason_via", "reason_at", "nudged_at", "reminded_at", "contacts", "alerts", "leave"];
    const csv = [head, ...rows.map((r) => keys.map((k) => r[k] ?? ""))].map((r) => r.map(csvCell).join(",")).join("\r\n");
    res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="field-force-${from}-to-${to}.csv"` });
    return res.end(csv);
  });
}

