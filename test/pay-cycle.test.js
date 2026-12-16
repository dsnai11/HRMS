import { test } from "node:test";
import assert from "node:assert/strict";
import { payMonthOf, payPeriod } from "../server/calendar.js";

test("a 21st-to-20th pay period", () => {
  assert.deepEqual(payPeriod("2026-11", 21), { from: "2026-10-21", to: "2026-11-20" });
  assert.deepEqual(payPeriod("2027-01", 21), { from: "2026-12-21", to: "2027-01-20" });
  assert.deepEqual(payPeriod("2026-11"), { from: "2026-11-01", to: "2026-11-30" });
  assert.equal(payMonthOf("2026-11-20", 21), "2026-11");
  assert.equal(payMonthOf("2026-12-21", 21), "2027-01");
  assert.equal(payMonthOf("2026-11-25", 1), "2026-11");
});
