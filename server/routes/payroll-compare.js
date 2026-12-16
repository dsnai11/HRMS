// Checks HRMS's pay rules against another payroll's month: each person's rates and paid days
// go through the same engine a run uses, and the results are set beside theirs. Nothing is
// saved, and nobody has to be an employee here.
import { HttpError } from "../http.js";
import { daysBetween, payPeriod } from "../calendar.js";
import { computePayslip } from "../payroll/engine.js";
import { loadConfig } from "./payroll-setup.js";

const amount = (v) => {
  const n = Number(String(v ?? "").replaceAll(",", "") || 0);
  return Number.isFinite(n) ? n : 0;
};
const PARTS = ["earnings", "pf", "esi", "pt", "net"];
// The company's own share, compared when the report carries it.
const EMPLOYER_PARTS = ["employer_esi", "employer_pf", "eps", "edli", "pf_admin"];

export function registerPayrollCompare(router, app) {
  const { db } = app;
  router.post("/api/admin/payroll/compare", { perm: "payroll.manage" }, async ({ companyId, body, send, audit }) => {
    const b = await body(1_000_000);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(b.month ?? "")) throw new HttpError(400, "Choose a month like 2026-11.");
    if (!Array.isArray(b.rows) || !b.rows.length || b.rows.length > 500)
      throw new HttpError(400, "Send between 1 and 500 rows at a time.");
    const config = { ...(await loadConfig(db, companyId)) };
    config.tds = { enabled: false }; // their income tax is taken as given
    const period = payPeriod(b.month, config.cycle.startDay);
    const periodDays = daysBetween(period.from, period.to) + 1;
    const slabs = await db.prepare("SELECT * FROM pt_slabs WHERE company_id=?").all(companyId);
    const components = new Map(
      (await db.prepare("SELECT name,is_basic,esi_wage FROM salary_components WHERE company_id=?").all(companyId)).map((c) => [
        c.name.toLowerCase(),
        c,
      ]),
    );
    const parts = b.rows[0]?.employer_pf === undefined ? PARTS : [...PARTS, ...EMPLOYER_PARTS];
    const match = Object.fromEntries(parts.map((p) => [p, 0]));
    const statesWithoutSlabs = new Set();
    const differences = [];
    for (const r of b.rows) {
      const lines = Object.entries(r.rates ?? {})
        .filter(([, v]) => amount(v))
        .map(([name, v]) => ({
          code: name,
          name,
          amount: amount(v),
          is_basic: /^basic/i.test(name),
          taxable: true,
          esi_wage: Boolean(components.get(name.toLowerCase())?.esi_wage ?? 1),
        }));
      const state = String(r.state ?? "").trim().toLowerCase();
      const mine = slabs.filter((s) => s.state.toLowerCase() === state);
      const theirs = Object.fromEntries(parts.map((p) => [p, amount(r[p])]));
      if (!mine.length && theirs.pt) statesWithoutSlabs.add(r.state);
      const slip = computePayslip({
        month: b.month,
        periodDays,
        config,
        lines,
        attendance: { paid_days: amount(r.pay_days) },
        adjustments: [
          { kind: "earning", name: "Variable pay", amount: amount(r.variable), taxable: true },
          // The old payroll takes PF on arrears in the month it pays them.
          { kind: "earning", name: "Arrear", amount: amount(r.arrear), taxable: true, pf_wage: true },
          // Deductions HRMS does not work out (insurance, advances, income tax) pass through.
          { kind: "deduction", name: "Other deductions", amount: amount(r.other_deductions), taxable: false },
        ],
        // Who is covered by PF and ESI is taken from their run.
        flags: { pf_applicable: theirs.pf > 0, esi_applicable: theirs.esi > 0, pt_applicable: true, eps_eligible: true },
        person: { gender: String(r.gender ?? "").toLowerCase() },
        ptSlabs: mine,
        ytd: {},
      });
      const ours = {
        earnings: slip.gross_earnings,
        pf: slip.pf?.employee ?? 0,
        esi: slip.esi?.employee ?? 0,
        pt: slip.professional_tax,
        net: slip.net_pay,
        employer_esi: slip.esi?.employer ?? 0,
        employer_pf: slip.pf?.employerEpf ?? 0,
        eps: slip.pf?.employerEps ?? 0,
        edli: slip.pf?.edli ?? 0,
        pf_admin: slip.pf?.admin ?? 0,
      };
      const off = parts.filter((p) => Math.abs(ours[p] - theirs[p]) > 1);
      for (const p of parts) if (!off.includes(p)) match[p]++;
      if (off.length) differences.push({ code: String(r.employee_code ?? ""), off, theirs, ours });
    }
    await audit("payroll_compared", { month: b.month, rows: b.rows.length, different: differences.length });
    send(200, {
      period,
      compared: b.rows.length,
      match,
      different: differences.length,
      statesWithoutSlabs: [...statesWithoutSlabs],
      differences: differences.slice(0, 100),
    });
  });
}
