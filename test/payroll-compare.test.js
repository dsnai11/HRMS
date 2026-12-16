import { test } from "node:test";
import assert from "node:assert/strict";
import { pfContributions, professionalTax } from "../server/payroll/engine.js";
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
