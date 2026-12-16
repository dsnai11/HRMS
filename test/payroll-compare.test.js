import { test } from "node:test";
import assert from "node:assert/strict";
import { computePayslip, pfContributions, professionalTax } from "../server/payroll/engine.js";
import { PT_PRESETS } from "../server/payroll/statutory.js";

test("PF can be held at a fixed ceiling, and follows the law otherwise", () => {
  assert.equal(pfContributions(40000, "2026-11").employee, 3000);
  assert.equal(pfContributions(40000, "2026-11", { ceiling: 15000 }).employee, 1800);
});

test("Madhya Pradesh professional tax slabs", () => {
  const slabs = PT_PRESETS["Madhya Pradesh"].map(([from_amount, to_amount, amount, gender, month]) => ({ from_amount, to_amount, amount, gender, month }));
  const tax = (gross, monthNumber = 11) => professionalTax(slabs, { gross, monthNumber });
  assert.deepEqual([tax(18000), tax(22000), tax(30000), tax(50000), tax(50000, 3)], [0, 125, 167, 208, 212]);
});

test("incentives can be left out of professional tax, and arrears can count for PF", () => {
  const slabs = [{ from_amount: 0, to_amount: 18750, amount: 0, month: null }, { from_amount: 18751, to_amount: null, amount: 125, month: null }];
  const slip = (excludeVariablePay) =>
    computePayslip({
      month: "2026-11",
      config: { pf: { enabled: true, restrictToCeiling: true, ceiling: 15000 }, esi: { enabled: false }, pt: { enabled: true, excludeVariablePay }, tds: { enabled: false } },
      lines: [{ code: "BASIC", name: "Basic", amount: 10000, is_basic: true }],
      attendance: { paid_days: 30 },
      adjustments: [{ kind: "earning", name: "Arrear", amount: 9000, pf_wage: true }],
      flags: { pf_applicable: true, pt_applicable: true },
      person: {},
      ptSlabs: slabs,
      ytd: {},
    });
  assert.equal(slip(true).professional_tax, 0);
  assert.equal(slip(false).professional_tax, 125);
  assert.equal(slip(true).pf.employee, 1800); // 12% of 19,000, held at 15,000
});
