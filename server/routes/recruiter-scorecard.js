import { HttpError, csvCell, isoDate } from "../http.js";

// Which recruiter hires the most, and how well: for each recruiter (the opening's recruiter, or
// whoever created the opening when none is set) the candidates, interviews, offers, hires, days to
// hire, and how many of their hires were still working 90 days after joining.
export function registerRecruiterScorecard(router, app) {
  const { db, clock } = app;
  const DAY = 86400000;

  async function scorecard(companyId, from, to) {
    const inRange = (iso) => iso && iso.slice(0, 10) >= from && iso.slice(0, 10) <= to;
    const rows = await db
      .prepare(
        `SELECT c.id,c.created_at,c.stage,c.user_id,COALESCE(o.recruiter_id,o.created_by) recruiter_id,
           EXISTS(SELECT 1 FROM interviews i WHERE i.candidate_id=c.id AND i.status<>'cancelled') interviewed,
           (SELECT MIN(e.created_at) FROM candidate_events e WHERE e.candidate_id=c.id AND e.kind='hired') hired_at,
           u.date_of_joining,u.exit_date,u.active
         FROM candidates c LEFT JOIN job_openings o ON o.id=c.opening_id LEFT JOIN users u ON u.id=c.user_id
         WHERE c.company_id=?`,
      )
      .all(companyId);
    const offers = await db
      .prepare(
        `SELECT f.status,f.created_at,COALESCE(o.recruiter_id,o.created_by) recruiter_id
         FROM offers f JOIN candidates c ON c.id=f.candidate_id LEFT JOIN job_openings o ON o.id=c.opening_id
         WHERE f.company_id=?`,
      )
      .all(companyId);
    const openings = await db
      .prepare("SELECT COALESCE(recruiter_id,created_by) recruiter_id,status FROM job_openings WHERE company_id=?")
      .all(companyId);
    const names = new Map(
      (await db.prepare("SELECT id,name,employee_code FROM users WHERE company_id=?").all(companyId)).map((u) => [u.id, u]),
    );
    const today = app.dayOf(new Date(clock()).toISOString());
    const by = new Map();
    const of = (id) => {
      const key = id ?? 0;
      if (!by.has(key))
        by.set(key, {
          recruiter_id: id ?? null,
          name: id ? (names.get(id)?.name ?? "Former user") : "Not set",
          code: id ? (names.get(id)?.employee_code ?? "") : "",
          open_openings: 0,
          candidates: 0,
          interviewed: 0,
          offers: 0,
          offers_accepted: 0,
          offers_decided: 0,
          hires: 0,
          days: [],
          due_90: 0,
          stayed_90: 0,
        });
      return by.get(key);
    };
    for (const o of openings) if (o.status === "open") of(o.recruiter_id).open_openings++;
    for (const r of rows) {
      if (inRange(r.created_at)) {
        const g = of(r.recruiter_id);
        g.candidates++;
        if (r.interviewed) g.interviewed++;
      }
      if (inRange(r.hired_at)) {
        const g = of(r.recruiter_id);
        g.hires++;
        g.days.push((Date.parse(r.hired_at) - Date.parse(r.created_at)) / DAY);
        // 90 days after joining: still here?
        const joined = r.date_of_joining || r.hired_at.slice(0, 10);
        const mark = new Date(Date.parse(joined) + 90 * DAY).toISOString().slice(0, 10);
        if (mark <= today) {
          g.due_90++;
          if (r.user_id && (!r.exit_date || r.exit_date > mark)) g.stayed_90++;
        }
      }
    }
    for (const f of offers)
      if (inRange(f.created_at)) {
        const g = of(f.recruiter_id);
        g.offers++;
        if (["accepted", "declined"].includes(f.status)) g.offers_decided++;
        if (f.status === "accepted") g.offers_accepted++;
      }
    const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
    return [...by.values()]
      .filter((g) => g.candidates || g.offers || g.hires || g.open_openings)
      .map(({ days, ...g }) => ({
        ...g,
        hire_rate: pct(g.hires, g.candidates),
        offer_acceptance: pct(g.offers_accepted, g.offers_decided),
        avg_days_to_hire: days.length ? Math.round(days.reduce((s, d) => s + d, 0) / days.length) : null,
        retention_90: pct(g.stayed_90, g.due_90),
      }))
      .sort((a, b) => b.hires - a.hires || b.offers_accepted - a.offers_accepted || b.candidates - a.candidates);
  }

  router.get("/api/admin/recruitment/recruiters", { perm: "recruitment.manage" }, async ({ companyId, query, res, headers, send }) => {
    const today = app.dayOf(new Date(clock()).toISOString());
    const from = isoDate(query.get("from") || `${today.slice(0, 4)}-01-01`, "From"),
      to = isoDate(query.get("to") || today, "To");
    if (from > to) throw new HttpError(400, "From must be before To.");
    const list = await scorecard(companyId, from, to);
    if (query.get("format") !== "csv") return send(200, { from, to, recruiters: list });
    const head = ["Recruiter", "Employee code", "Open openings", "Candidates", "Interviewed", "Offers made", "Offers accepted", "Offer acceptance %", "Hires", "Hire rate %", "Average days to hire", "Hires past 90 days", "Still working after 90 days", "Stayed 90 days %"];
    const body = list.map((g) => [g.name, g.code, g.open_openings, g.candidates, g.interviewed, g.offers, g.offers_accepted, g.offer_acceptance ?? "", g.hires, g.hire_rate ?? "", g.avg_days_to_hire ?? "", g.due_90, g.stayed_90, g.retention_90 ?? ""]);
    res.writeHead(200, {
      ...headers,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="Recruiter-scorecard-${from}-to-${to}.csv"`,
    });
    // The byte-order mark makes Excel read names in any language correctly.
    res.end("﻿" + [head, ...body].map((r) => r.map(csvCell).join(",")).join("\r\n"));
  });
}
