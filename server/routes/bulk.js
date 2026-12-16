import { randomInt } from "node:crypto";
import { HttpError } from "../http.js";
import { can } from "../rbac.js";

const WORDS = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const tempPassword = () =>
  Array.from({ length: 12 }, () => WORDS[randomInt(WORDS.length)]).join("");
const key = (v) =>
  String(v ?? "")
    .trim()
    .toLowerCase();
const isDate = (v) =>
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !Number.isNaN(Date.parse(v)) &&
  new Date(v).toISOString().slice(0, 10) === v;
const MAX_ROWS = 150; // password hashing is the slow part; the portal sends files in chunks of 100
const yes = (v, fallback) =>
  v === undefined || v === ""
    ? fallback
    : ["yes", "y", "true", "1"].includes(key(v));

// The salary columns of the "Employee CTC Register" report of the old payroll software, as
// [column, component code, component name]. Amounts there are for a year.
export const CTC_EARNINGS = [
  ["Basic", "BASIC", "Basic salary"],
  ["HRA", "HRA", "House rent allowance"],
  ["Statutory Bonus", "STATBONUS", "Statutory bonus"],
  ["LTA", "LTA", "Leave travel allowance"],
  ["Internet Reimbursement", "INTERNET", "Internet reimbursement"],
  ["Books and Periodic Allowance", "BOOKS", "Books and periodic allowance"],
  ["Conveyance Reimbursement", "CONVEYANCE", "Conveyance reimbursement"],
  ["Food Allowance", "FOOD", "Food allowance"],
  ["Uniform Allowance", "UNIFORM", "Uniform allowance"],
  ["Variable Pay", "VARIABLE", "Variable pay"],
  ["Personal Attendants", "ATTENDANT", "Personal attendants"],
  ["Special Allowance", "SPECIAL", "Special allowance"],
];
const amountOf = (v) => {
  const n = Number(String(v ?? "").replaceAll(",", "") || 0);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
};

// Loads people, departments and so on in bulk from a spreadsheet exported as CSV (the portal
// parses the file and sends rows). Both imports take dry_run to check without saving.
export function registerBulk(router, app) {
  const { db, clock } = app;
  const nowIso = () => new Date(clock()).toISOString();

  router.post(
    "/api/admin/employees/import",
    { perm: "employees.write" },
    async ({ user, companyId, body, send, audit }) => {
      const b = await body(2_000_000);
      if (!Array.isArray(b.rows) || !b.rows.length)
        throw new HttpError(400, "Add at least one row.");
      if (b.rows.length > MAX_ROWS)
        throw new HttpError(413, `Send at most ${MAX_ROWS} rows at a time.`);
      const dry = b.dry_run === true,
        createMissing = b.create_missing === true,
        update = b.update_existing === true;
      const lookup = async (table) =>
        new Map(
          (
            await db
              .prepare(`SELECT id,name FROM ${table} WHERE company_id=?`)
              .all(companyId)
          ).map((r) => [key(r.name), r.id]),
        );
      const orgs = {
        departments: await lookup("departments"),
        designations: await lookup("designations"),
        branches: await lookup("branches"),
      };
      const workplaces = await lookup("workplaces");
      const wanted = [
        ...new Set(b.rows.map((r) => key(r?.email)).filter(Boolean)),
      ];
      const people = await db
        .prepare(
          `SELECT id,employee_code,email,company_id FROM users WHERE company_id=? ${wanted.length ? `OR lower(email) IN (${wanted.map(() => "?").join(",")})` : ""}`,
        )
        .all(companyId, ...wanted);
      const codes = new Map(
        people
          .filter((p) => p.employee_code)
          .map((p) => [key(p.employee_code), p.id]),
      );
      const emails = new Set(people.map((p) => key(p.email)));
      const emailIds = new Map(
        people
          .filter((p) => p.company_id === companyId)
          .map((p) => [key(p.email), p.id]),
      );
      const touchedIds = new Set();
      const report = [],
        accepted = [],
        batchCodes = new Set(),
        batchEmails = new Set();

      b.rows.forEach((raw, i) => {
        const r = raw ?? {};
        const line = i + 1;
        const fail = (reason) =>
          report.push({
            line,
            name: r.name ?? "",
            email: r.email ?? "",
            status: "failed",
            reason,
          });
        const name = String(r.name ?? "").trim(),
          email = key(r.email);
        const code = String(r.employee_code ?? "").trim();
        let existingId = null;
        if (update) {
          // Update mode: the row names an existing person by code or email.
          const byCode = code ? codes.get(key(code)) : undefined;
          const byEmail = email ? emailIds.get(email) : undefined;
          if (byCode && byEmail && byCode !== byEmail)
            return fail("Employee code and email belong to different people");
          existingId = byCode ?? byEmail ?? null;
          if (existingId) {
            if (touchedIds.has(existingId))
              return fail("This person appears twice in the file");
            touchedIds.add(existingId);
          }
        }
        // A new person (always without update mode; in update mode, someone not found).
        if (!existingId) {
          if (!name) return fail("Name is missing");
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
            return fail("Email is missing or not valid");
          if (emails.has(email) || batchEmails.has(email))
            return fail("Email is already registered");
          if (code && (codes.has(key(code)) || batchCodes.has(key(code))))
            return fail("Employee code is already in use");
        }
        for (const k of ["date_of_birth", "date_of_joining"])
          if (r[k] && !isDate(r[k]))
            return fail(`${k.replaceAll("_", " ")} must be YYYY-MM-DD`);
        if (r.gender && !["male", "female", "other"].includes(key(r.gender)))
          return fail("Gender must be male, female or other");
        if (
          r.employment_type &&
          ![
            "full_time",
            "part_time",
            "contract",
            "intern",
            "consultant",
          ].includes(key(r.employment_type))
        )
          return fail(
            "Employment type must be full_time, part_time, contract, intern or consultant",
          );
        const refs = {};
        for (const [field, table] of [
          ["department", "departments"],
          ["designation", "designations"],
          ["branch", "branches"],
        ]) {
          const v = String(r[field] ?? "").trim();
          if (!v) continue;
          if (orgs[table].has(key(v))) refs[field] = v;
          else if (createMissing) refs[field] = v;
          else
            return fail(
              `Unknown ${field} "${v}" (tick "create missing" to add it)`,
            );
        }
        const wp = String(r.workplace ?? "").trim();
        if (wp && !workplaces.has(key(wp)))
          return fail(
            `Unknown workplace "${wp}" (workplaces need map coordinates, so add them first)`,
          );
        batchEmails.add(email);
        if (code && !existingId) batchCodes.add(key(code));
        accepted.push({ line, r, name, email, code, refs, wp, existingId });
      });
      // Reporting managers must exist, in the company or in this file.
      for (const a of accepted) {
        const m = String(a.r.manager_code ?? "").trim();
        if (m && !codes.has(key(m)) && !batchCodes.has(key(m))) {
          report.push({
            line: a.line,
            name: a.name,
            email: a.email,
            status: "failed",
            reason: `Manager code "${m}" not found`,
          });
          a.skip = true;
        }
      }
      const todo = accepted.filter((a) => !a.skip);
      if (dry)
        return send(200, {
          dry_run: true,
          would_create: todo.filter((a) => !a.existingId).length,
          would_update: todo.filter((a) => a.existingId).length,
          failed: report.length,
          report: report.slice(0, 300),
        });

      const credentials = [];
      const created = [];
      for (const a of todo) {
        try {
          const ensure = async (table, name) => {
            const id = orgs[table].get(key(name));
            if (id) return id;
            const made =
              table === "branches"
                ? Number(
                    (
                      await db
                        .prepare(
                          "INSERT INTO branches(company_id,name,state,created_at) VALUES(?,?,?,?)",
                        )
                        .run(
                          companyId,
                          name,
                          String(a.r.branch_state ?? "").trim() || null,
                          nowIso(),
                        )
                    ).lastInsertRowid,
                  )
                : Number(
                    (
                      await db
                        .prepare(
                          `INSERT INTO ${table}(company_id,name,created_at) VALUES(?,?,?)`,
                        )
                        .run(companyId, name, nowIso())
                    ).lastInsertRowid,
                  );
            orgs[table].set(key(name), made);
            return made;
          };
          const body2 = {
            name: a.name,
            email: a.email,
            password: tempPassword(),
            ...(a.code ? { employee_code: a.code } : {}),
            ...(a.r.phone ? { phone: String(a.r.phone).trim() } : {}),
            ...(a.r.gender ? { gender: key(a.r.gender) } : {}),
            ...(a.r.date_of_birth ? { date_of_birth: a.r.date_of_birth } : {}),
            ...(a.r.date_of_joining
              ? { date_of_joining: a.r.date_of_joining }
              : {}),
            ...(a.r.employment_type
              ? { employment_type: key(a.r.employment_type) }
              : {}),
          };
          if (a.refs.department)
            body2.department_id = await ensure(
              "departments",
              a.refs.department,
            );
          if (a.refs.designation)
            body2.designation_id = await ensure(
              "designations",
              a.refs.designation,
            );
          if (a.refs.branch)
            body2.branch_id = await ensure("branches", a.refs.branch);
          if (a.wp) body2.workplace_id = workplaces.get(key(a.wp));
          if (a.existingId) {
            // Update mode: only the columns the row actually fills in change.
            const cols = {};
            if (a.name) cols.name = a.name;
            for (const k of [
              "phone",
              "gender",
              "date_of_birth",
              "date_of_joining",
              "employment_type",
              "department_id",
              "designation_id",
              "branch_id",
              "workplace_id",
            ])
              if (body2[k] !== undefined) cols[k] = body2[k];
            const names = Object.keys(cols);
            if (names.length)
              await db
                .prepare(
                  `UPDATE users SET ${names.map((n) => `${n}=?`).join(",")} WHERE id=? AND company_id=?`,
                )
                .run(...names.map((n) => cols[n]), a.existingId, companyId);
            created.push({ id: a.existingId, a });
            report.push({
              line: a.line,
              name: a.name,
              email: a.email,
              status: "updated",
            });
            continue;
          }
          const id = await app.createEmployee(user, companyId, body2, audit);
          const row = await db
            .prepare("SELECT employee_code FROM users WHERE id=?")
            .get(id);
          codes.set(key(row.employee_code), id);
          created.push({ id, a });
          credentials.push({
            employee_code: row.employee_code,
            name: a.name,
            email: a.email,
            temp_password: body2.password,
          });
          report.push({
            line: a.line,
            name: a.name,
            email: a.email,
            status: "created",
          });
        } catch (e) {
          report.push({
            line: a.line,
            name: a.name,
            email: a.email,
            status: "failed",
            reason: e instanceof HttpError ? e.message : "Could not be created",
          });
        }
      }
      // Reporting lines, now that everyone in the file exists. A manager may not report back to the person.
      for (const { id, a } of created) {
        const m = String(a.r.manager_code ?? "").trim();
        if (!m) continue;
        const managerId = codes.get(key(m));
        if (!managerId || managerId === id) continue;
        let cursor = managerId,
          loops = false;
        for (let i = 0; cursor && i < 100; i++) {
          if (cursor === id) {
            loops = true;
            break;
          }
          cursor = (
            await db
              .prepare("SELECT manager_id FROM users WHERE id=?")
              .get(cursor)
          )?.manager_id;
        }
        if (loops)
          report.push({
            line: a.line,
            name: a.name,
            email: a.email,
            status: "created",
            reason:
              "Manager not set: it would make the reporting line circular",
          });
        else
          await db
            .prepare("UPDATE users SET manager_id=? WHERE id=?")
            .run(managerId, id);
      }
      const made = created.filter((c) => !c.a.existingId).length;
      await audit("employees_imported", {
        created: made,
        updated: created.length - made,
        failed: report.filter((r) => r.status === "failed").length,
      });
      return send(200, {
        dry_run: false,
        created: made,
        updated: created.length - made,
        failed: report.filter((r) => r.status === "failed").length,
        report: report.slice(0, 300),
        credentials,
      });
    },
  );

  router.post(
    "/api/admin/payroll/salaries/import",
    { perm: "payroll.manage" },
    async ({ user, companyId, body, send, audit }) => {
      const b = await body(1_000_000);
      if (!Array.isArray(b.rows) || !b.rows.length)
        throw new HttpError(400, "Add at least one row.");
      if (b.rows.length > MAX_ROWS * 2)
        throw new HttpError(
          413,
          `Send at most ${MAX_ROWS * 2} rows at a time.`,
        );
      const dry = b.dry_run === true;
      const comps = (
        await db
          .prepare(
            "SELECT COUNT(*) n FROM salary_components WHERE company_id=? AND active=1",
          )
          .get(companyId)
      ).n;
      if (!comps)
        throw new HttpError(
          409,
          "Set up the salary structure first (Payroll → Salary structure).",
        );
      const byCode = new Map(
        (
          await db
            .prepare(
              "SELECT id,employee_code,role FROM users WHERE company_id=? AND employee_code IS NOT NULL",
            )
            .all(companyId)
        ).map((u) => [key(u.employee_code), u]),
      );
      const report = [];
      let ok = 0;
      for (const [i, r] of b.rows.entries()) {
        const line = i + 1,
          code = String(r?.employee_code ?? "").trim();
        const fail = (reason) =>
          report.push({ line, code, status: "failed", reason });
        const person = byCode.get(key(code));
        if (!person) {
          fail("Unknown employee code");
          continue;
        }
        const gross = Number(r.monthly_gross);
        if (!(gross >= 1 && gross <= 10000000)) {
          fail("Monthly gross must be a number");
          continue;
        }
        if (!isDate(String(r.effective_from ?? ""))) {
          fail("Effective from must be YYYY-MM-DD");
          continue;
        }
        if (dry) {
          ok++;
          continue;
        }
        try {
          await app.setSalary(
            user,
            companyId,
            person.id,
            {
              effective_from: r.effective_from,
              monthly_gross: gross,
              pf_applicable: yes(r.pf, true),
              // ESI cover applies up to ₹21,000 a month; override with the esi column.
              esi_applicable: yes(r.esi, gross <= 21000),
              pt_applicable: yes(r.pt, true),
              tax_regime: key(r.tax_regime) === "old" ? "old" : "new",
              note: "Imported",
              ...(b.allow_arrears === true ? { arrears: true } : {}),
            },
            audit,
          );
          ok++;
          report.push({ line, code, status: "saved" });
        } catch (e) {
          fail(e instanceof HttpError ? e.message : "Could not be saved");
        }
      }
      if (!dry)
        await audit("salaries_imported", {
          saved: ok,
          failed: report.filter((r) => r.status === "failed").length,
        });
      return send(200, {
        dry_run: dry,
        ok,
        failed: report.filter((r) => r.status === "failed").length,
        report: report.slice(0, 300),
      });
    },
  );
  // Salaries from the old payroll's CTC register: each person keeps their own amounts.
  router.post(
    "/api/admin/payroll/salaries/import-ctc",
    { perm: "payroll.manage" },
    async ({ user, companyId, body, send, audit }) => {
      const b = await body(1_000_000);
      if (!Array.isArray(b.rows) || !b.rows.length) throw new HttpError(400, "Add at least one row.");
      if (b.rows.length > MAX_ROWS * 2) throw new HttpError(413, `Send at most ${MAX_ROWS * 2} rows at a time.`);
      const effective = String(b.effective_from ?? "");
      if (!isDate(effective)) throw new HttpError(400, "Effective from must be YYYY-MM-DD.");
      const dry = b.dry_run === true;

      const find = async () =>
        new Map(
          (await db.prepare("SELECT id,code,calc FROM salary_components WHERE company_id=?").all(companyId)).map((c) => [
            key(c.code),
            c,
          ]),
        );
      let components = await find();
      if (!dry) {
        // Add the parts the structure does not have yet. Basic, HRA and special allowance also
        // work out salaries typed in by hand, as in the default structure; the rest only
        // carry imported amounts, so they stay out of that calculation (inactive).
        const byHand = { BASIC: ["percent_of_gross", 50], HRA: ["percent_of_basic", 40], SPECIAL: ["balance", 0] };
        const fresh = components.size === 0;
        for (const [order, [, code, name]] of CTC_EARNINGS.entries()) {
          if (components.has(key(code))) continue;
          const [calc, value] = (fresh && byHand[code]) || ["fixed", 0];
          await db
            .prepare(
              "INSERT INTO salary_components(company_id,code,name,calc,value,is_basic,taxable,esi_wage,active,sort_order,created_at) VALUES(?,?,?,?,?,?,1,1,?,?,?)",
            )
            .run(companyId, code, name, calc, value, code === "BASIC" ? 1 : 0, fresh && byHand[code] ? 1 : 0, (order + 1) * 10, new Date(clock()).toISOString());
        }
        components = await find();
      }

      const people = new Map(
        (
          await db
            .prepare("SELECT id,employee_code,active FROM users WHERE company_id=? AND employee_code IS NOT NULL")
            .all(companyId)
        ).map((u) => [key(u.employee_code), u]),
      );
      const report = [];
      let ok = 0;
      for (const [i, r] of b.rows.entries()) {
        const line = i + 1,
          code = String(r?.employee_code ?? "").trim();
        const fail = (reason) => report.push({ line, code, status: "failed", reason });
        const person = people.get(key(code));
        if (!person) {
          fail("No employee with this code in HRMS");
          continue;
        }
        if (!person.active) {
          fail("Not an active employee in HRMS");
          continue;
        }
        const parts = CTC_EARNINGS.map(([column, componentCode, name]) => ({
          code: componentCode,
          name,
          amount: Math.round(amountOf(r.amounts?.[column]) / 12),
        }));
        if (parts.some((p) => Number.isNaN(p.amount))) {
          fail("An amount is not a number");
          continue;
        }
        const gross = parts.reduce((sum, p) => sum + p.amount, 0);
        if (!(gross >= 1 && gross <= 10000000)) {
          fail("No salary in the file");
          continue;
        }
        if (
          await db
            .prepare("SELECT 1 FROM employee_salaries WHERE user_id=? AND effective_from=?")
            .get(person.id, effective)
        ) {
          fail("Already has a salary from that date");
          continue;
        }
        if (dry) {
          ok++;
          continue;
        }
        try {
          await app.setSalary(
            user,
            companyId,
            person.id,
            {
              effective_from: effective,
              monthly_gross: gross,
              // The old payroll paid an employer share only for people it covered.
              pf_applicable: amountOf(r.amounts?.["Employer PF"]) > 0,
              esi_applicable: amountOf(r.amounts?.["Employer Contribution to ESI"]) > 0,
              pt_applicable: true,
              note: "Imported from the CTC register",
            },
            audit,
            parts
              .filter((p) => p.amount > 0)
              .map((p) => ({ ...p, component_id: components.get(key(p.code)).id })),
          );
          ok++;
          report.push({ line, code, status: "saved" });
        } catch (e) {
          fail(e instanceof HttpError ? e.message : "Could not be saved");
        }
      }
      if (!dry)
        await audit("salaries_imported", {
          saved: ok,
          failed: report.filter((r) => r.status === "failed").length,
          from: "ctc_register",
        });
      const failed = report.filter((r) => r.status === "failed");
      return send(200, { dry_run: dry, ok, failed: failed.length, report: failed.slice(0, 300) });
    },
  );
}
