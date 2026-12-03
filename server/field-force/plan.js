// Field Force: the day plan (the BRD's daily To-Do). Each working morning field staff list
// where they will go today and why, in the phone app, by the company's "plan by" time
// (default 9:30). Whoever has not done it by then gets a reminder, and the 12:30 report
// lists them. The first time a plan is saved decides whether it was in on time; it can still
// be changed during the day.
import { HttpError, isoDate } from "../http.js";
import { clockOf, dayStatus, localTime, teamOf } from "./activation.js";

export const PURPOSES = {
  sourcing: "New business / sourcing",
  visit: "Customer visit",
  documents: "Document collection",
  market: "Market visit",
  follow_up: "Follow-up",
  other: "Other",
};
const MAX_ITEMS = 20;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export function cleanPlan(items) {
  if (!Array.isArray(items) || !items.length) throw new HttpError(400, "Add at least one place you will visit today.");
  if (items.length > MAX_ITEMS) throw new HttpError(400, `Up to ${MAX_ITEMS} places a day.`);
  return items.map((it, i) => {
    const place = String(it?.place ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
    if (!place) throw new HttpError(400, `Line ${i + 1}: write the customer or market.`);
    const purpose = PURPOSES[it?.purpose] ? it.purpose : "visit";
    const area = String(it?.area ?? "").replace(/\s+/g, " ").trim().slice(0, 120) || null;
    const time = it?.time && HHMM.test(it.time) ? it.time : null;
    return { place, area, purpose, time };
  });
}

/** The "update your day plan" reminder, once per person, after the plan-by time. */
export async function chasePlans(app, companyId, day, people, times, hhmm, at) {
  if (!times.plan_on || hhmm < times.plan_by || hhmm >= times.report) return [];
  const due = people.filter((p) => p.plan_status === "missing" && !p.plan_chased_at).map((p) => p.id);
  if (!due.length) return [];
  const ids = (
    await app.db
      .prepare(
        `INSERT INTO ff_days(company_id,user_id,day,plan_chased_at) VALUES ${due.map(() => "(?,?,?,?)").join(",")}
         ON CONFLICT (user_id,day) DO UPDATE SET plan_chased_at=EXCLUDED.plan_chased_at WHERE ff_days.plan_chased_at IS NULL
         RETURNING user_id`,
      )
      .all(...due.flatMap((id) => [companyId, id, day, at]))
  ).map((r) => r.user_id);
  if (ids.length)
    await app.notify(ids, {
      companyId,
      kind: "activation",
      title: "Please add today's day plan",
      body: `Your day plan was due by ${times.plan_by}. Open the app and list the customers or markets you will visit today.`,
      link: "myattendance",
    });
  return ids;
}

export function registerPlan(router, app) {
  const { db } = app;
  const today = () => app.dayOf(new Date(app.clock()).toISOString());

  async function mine(user, day) {
    const team = await teamOf(db, user.id);
    if (!team) return { field_team: null, plan_on: false };
    const times = await clockOf(db, user.company_id);
    const { people } = await dayStatus(app, user.company_id, day, { only: [user.id] });
    const p = people[0];
    return {
      field_team: team,
      day,
      plan_on: times.plan_on,
      plan_by: times.plan_by,
      status: p?.plan_status ?? null,
      items: p?.plan ?? [],
      saved_at: p?.plan_at ?? null,
      updated_at: p?.plan_updated_at ?? null,
      editable: day === today() && times.plan_on && Boolean(p?.plan_status),
      purposes: Object.entries(PURPOSES).map(([value, label]) => ({ value, label })),
    };
  }

  router.get("/api/field-force/plan", async ({ user, query, send }) =>
    send(200, await mine(user, query.get("date") ? isoDate(query.get("date"), "Date") : today())),
  );
  router.put("/api/field-force/plan", { lane: "self" }, async ({ user, body, send }) => {
    const day = today();
    const now = await mine(user, day);
    if (!now.field_team) throw new HttpError(403, "The day plan is for field staff.");
    if (!now.plan_on) throw new HttpError(409, "The day plan is not switched on for your company.");
    if (!now.editable) throw new HttpError(409, "No day plan is needed today (leave, on duty or not a working day).");
    const items = cleanPlan((await body()).items);
    const at = new Date(app.clock()).toISOString();
    await db
      .prepare(
        `INSERT INTO ff_plans(user_id,company_id,day,items,created_at,updated_at) VALUES(?,?,?,?,?,?)
         ON CONFLICT (user_id,day) DO UPDATE SET items=EXCLUDED.items,updated_at=EXCLUDED.updated_at`,
      )
      .run(user.id, user.company_id, day, JSON.stringify(items), at, at);
    await app.audit(user, "ff_plan_saved", { day, places: items.length, at: localTime(app.clock(), app.timezone) });
    return send(200, await mine(user, day));
  });
}
