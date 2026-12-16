import { createHash, randomBytes } from "node:crypto";
import {
  HttpError,
  clientIp,
  integer,
  isoDate,
  number,
  oneOf,
  optionalId,
  optionalString,
  password,
  string,
} from "../http.js";
import { passwordHash } from "../db.js";
import { branchScope, requireOwned, staffWith } from "../scope.js";
import { can } from "../rbac.js";
import { changeLetter } from "../letters.js";
import { textPdf } from "../text-pdf.js";

const sha = (s) => createHash("sha256").update(s).digest("hex");
const CHANGE_KINDS = ["promotion", "transfer", "increment", "confirmation"];

export function registerPeople(router, app) {
  const { db, transaction, clock, rateLimit } = app;
  const nowIso = () => new Date(clock()).toISOString();
  const today = () => app.dayOf(nowIso());
  const owned = (table, id, companyId, label) =>
    requireOwned(db, table, integer(Number(id)), companyId, label);

  // ---- directory -----------------------------------------------------------------------------
  // Headcount and the choices for the directory's filters.
  router.get("/api/directory/summary", async ({ user, send }) => {
    const total = await db
      .prepare("SELECT COUNT(*) n FROM users WHERE company_id=? AND active=1 AND role<>'super_admin'")
      .get(user.company_id);
    const options = (table, column) =>
      db
        .prepare(
          `SELECT DISTINCT t.id,t.name FROM ${table} t JOIN users u ON u.${column}=t.id WHERE u.company_id=? AND u.active=1 AND u.role<>'super_admin' ORDER BY t.name`,
        )
        .all(user.company_id);
    return send(200, {
      total: Number(total.n),
      departments: await options("departments", "department_id"),
      branches: await options("branches", "branch_id"),
    });
  });
  router.get("/api/directory", async ({ user, query, send }) => {
    const where = ["u.company_id=?", "u.active=1", "u.role<>'super_admin'"],
      params = [user.company_id];
    const q = query.get("q")?.trim().toLowerCase();
    if (q)
      (where.push(
        "(lower(u.name) LIKE ? OR lower(u.employee_code) LIKE ? OR lower(g.name) LIKE ? OR lower(d.name) LIKE ?)",
      ),
        params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`));
    for (const key of ["department_id", "branch_id"])
      if (query.get(key))
        (where.push(`u.${key}=?`),
          params.push(integer(Number(query.get(key)))));
    const rows = await db
      .prepare(
        `SELECT u.id,u.name,u.employee_code,u.email,u.phone,u.manager_id,g.name designation_name,d.name department_name,b.name branch_name,m.name manager_name
           FROM users u LEFT JOIN designations g ON g.id=u.designation_id LEFT JOIN departments d ON d.id=u.department_id
           LEFT JOIN branches b ON b.id=u.branch_id LEFT JOIN users m ON m.id=u.manager_id
           WHERE ${where.join(" AND ")} ORDER BY u.name LIMIT 200`,
      )
      .all(...params);
    // Contact details are for HR, the person's manager chain and the person themselves.
    const seeAll = can(user, "employees.read");
    return send(
      200,
      rows.map(({ manager_id, ...p }) =>
        seeAll ||
        p.id === user.id ||
        manager_id === user.id ||
        p.id === user.manager_id
          ? p
          : { ...p, email: null, phone: null },
      ),
    );
  });

  // ---- referrals -----------------------------------------------------------------------------
  router.get("/api/openings/open", async ({ user, send }) =>
    send(
      200,
      await db
        .prepare(
          "SELECT o.id,o.title,o.positions,d.name department_name,b.name branch_name FROM job_openings o LEFT JOIN departments d ON d.id=o.department_id LEFT JOIN branches b ON b.id=o.branch_id WHERE o.company_id=? AND o.status='open' ORDER BY o.title",
        )
        .all(user.company_id),
    ),
  );
  router.get("/api/referrals", async ({ user, send }) =>
    send(
      200,
      await db
        .prepare(
          "SELECT c.id,c.name,c.stage,c.created_at,o.title opening_title FROM candidates c LEFT JOIN job_openings o ON o.id=c.opening_id WHERE c.referred_by=? ORDER BY c.id DESC",
        )
        .all(user.id),
    ),
  );
  router.post("/api/referrals", async ({ user, body, send, audit }) => {
    const b = await body();
    const name = string(b.name, "Name", 100);
    const email = optionalString(b.email, "Email", 254);
    const phone = optionalString(b.phone, "Phone", 20);
    if (!email && !phone)
      throw new HttpError(
        400,
        "Give an email or a phone number so HR can reach them.",
      );
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      throw new HttpError(400, "Enter a valid email.");
    if (phone && !/^[0-9+()\-\s]{7,20}$/.test(phone))
      throw new HttpError(400, "Phone must be a valid number.");
    const opening = optionalId(b.opening_id, "Opening");
    if (opening) {
      const o = await owned(
        "job_openings",
        opening,
        user.company_id,
        "opening",
      );
      if (o.status !== "open")
        throw new HttpError(409, "That opening is closed.");
    }
    if (
      email &&
      (await db
        .prepare(
          "SELECT id FROM candidates WHERE company_id=? AND lower(email)=? AND stage IN ('applied','screening','interview','offer')",
        )
        .get(user.company_id, email.toLowerCase()))
    )
      throw new HttpError(409, "This person is already being considered.");
    const id = await transaction(async () => {
      const id = Number(
        (
          await db
            .prepare(
              "INSERT INTO candidates(company_id,opening_id,name,email,phone,source,notes,referred_by,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            )
            .run(
              user.company_id,
              opening,
              name,
              email,
              phone,
              `Referral by ${user.name}`,
              optionalString(b.note, "Note", 1000),
              user.id,
              user.id,
              nowIso(),
              nowIso(),
            )
        ).lastInsertRowid,
      );
      await db
        .prepare(
          "INSERT INTO candidate_events(candidate_id,kind,detail,actor_id,created_at) VALUES(?,?,?,?,?)",
        )
        .run(id, "added", `Referred by ${user.name}`, user.id, nowIso());
      await audit("referral_submitted", { id });
      return id;
    });
    const hr = await staffWith(db, user.company_id, ["recruitment.manage"]);
    await app.notify(
      hr.map((h) => h.id),
      {
        companyId: user.company_id,
        kind: "referral",
        title: `${user.name} referred ${name}`,
        link: "hiring",
      },
    );
    return send(201, { id });
  });

  // ---- promotions, transfers, increments, confirmations ------------------------------------------
  const CHANGE = `SELECT c.*,u.name employee_name,u.employee_code,g.name designation_name,d.name department_name,b.name branch_name,m.name manager_name
    FROM employee_changes c JOIN users u ON u.id=c.user_id LEFT JOIN designations g ON g.id=c.designation_id LEFT JOIN departments d ON d.id=c.department_id
    LEFT JOIN branches b ON b.id=c.branch_id LEFT JOIN users m ON m.id=c.manager_id`;
  async function applyChange(c, actor, audit) {
    const person = await db
      .prepare("SELECT * FROM users WHERE id=?")
      .get(c.user_id);
    if (c.status !== "pending")
      throw new HttpError(409, `This change is already ${c.status}.`);
    if (c.effective_date > today())
      throw new HttpError(409, `It takes effect on ${c.effective_date}.`);
    if (c.kind === "increment" && !can(actor, "payroll.manage"))
      throw new HttpError(
        403,
        "Salary revisions are applied by payroll or an administrator.",
      );
    const sets = {};
    for (const k of [
      "designation_id",
      "department_id",
      "branch_id",
      "manager_id",
      "workplace_id",
    ])
      if (c[k]) sets[k] = c[k];
    if (c.manager_id === c.user_id)
      throw new HttpError(400, "A person cannot report to themselves.");
    await transaction(async () => {
      const previous = Object.fromEntries(
        Object.keys(sets).map((k) => [k, person[k]]),
      );
      if (Object.keys(sets).length)
        await db
          .prepare(
            `UPDATE users SET ${Object.keys(sets)
              .map((k) => `${k}=?`)
              .join(",")} WHERE id=?`,
          )
          .run(...Object.values(sets), person.id);
      if (c.kind === "confirmation")
        await db
          .prepare(
            "UPDATE users SET probation_end_date=NULL,probation_notified_on=NULL WHERE id=?",
          )
          .run(person.id);
      if (c.kind === "increment") {
        const prev = await db
          .prepare(
            "SELECT * FROM employee_salaries WHERE user_id=? ORDER BY effective_from DESC LIMIT 1",
          )
          .get(person.id);
        if (prev) previous.monthly_gross = prev.monthly_gross;
        // Keep the person's existing statutory settings; only the gross changes.
        await app.setSalary(
          actor,
          c.company_id,
          person.id,
          {
            effective_from: c.effective_date,
            monthly_gross: c.monthly_gross,
            note: c.note ?? "Increment",
            ...(prev
              ? {
                  pf_applicable: Boolean(prev.pf_applicable),
                  esi_applicable:
                    Boolean(prev.esi_applicable) && c.monthly_gross <= 21000,
                  pt_applicable: Boolean(prev.pt_applicable),
                  eps_eligible: Boolean(prev.eps_eligible),
                  tax_regime: prev.tax_regime,
                  declared_deductions: prev.declared_deductions,
                }
              : {}),
            arrears: true,
          },
          audit,
        );
      }
      await db
        .prepare(
          "UPDATE employee_changes SET status='applied',applied_at=?,previous=? WHERE id=?",
        )
        .run(nowIso(), JSON.stringify(previous), c.id);
      await audit("employee_change_applied", {
        id: c.id,
        kind: c.kind,
        employeeId: person.id,
      });
    });
    await app.notify([person.id], {
      companyId: c.company_id,
      kind: "career",
      title: {
        promotion: "You have been promoted",
        transfer: "Your transfer has taken effect",
        increment: "Your salary revision has taken effect",
        confirmation: "You have been confirmed",
      }[c.kind],
      link: "myemployment",
      email: true,
    });
    await sendChangeLetter(c, person).catch((e) => console.error("Change letter mail failed:", e.message));
  }
  // Once a change is approved and applied, its letter (promotion, transfer, increment or
  // confirmation) is mailed to the employee as a PDF and kept under their HR documents.
  async function sendChangeLetter(c, person) {
    const company = await db.prepare("SELECT name FROM companies WHERE id=?").get(c.company_id);
    const names = await db
      .prepare(
        `SELECT g.name designation,d.name department,b.name branch,m.name manager FROM employee_changes c
         LEFT JOIN designations g ON g.id=c.designation_id LEFT JOIN departments d ON d.id=c.department_id
         LEFT JOIN branches b ON b.id=c.branch_id LEFT JOIN users m ON m.id=c.manager_id WHERE c.id=?`,
      )
      .get(c.id);
    const letter = changeLetter({ company: company.name, person: { name: person.name }, change: c, names, today: app.dayOf(nowIso()) });
    const pdf = textPdf({ heading: company.name, ...letter });
    const file = `${letter.title} ${c.effective_date}`.replace(/[\\/\r\n"]/g, "_").slice(0, 120);
    await db
      .prepare("INSERT INTO documents(company_id,user_id,kind,name,mime,size,data,uploaded_by,created_at,salary) VALUES(?,?,'hr_document',?,'application/pdf',?,?,NULL,?,?)")
      .run(c.company_id, person.id, file, pdf.length, await app.blobs.put(pdf.toString("base64"), "documents"), nowIso(), c.kind === "increment" ? 1 : 0);
    const to = (await db.prepare("SELECT email FROM users WHERE id=?").get(person.id))?.email;
    if (to)
      await app.notify.mail(
        c.company_id,
        to,
        `${company.name}: ${letter.title}`,
        `Dear ${person.name},\n\nPlease find attached your ${letter.title.toLowerCase()}. It is also kept in the HR app under Profile → HR documents.\n\n${company.name}, HR`,
        [{ filename: `${letter.title.replace(/\s+/g, "-")}.pdf`, content: pdf.toString("base64") }],
      );
  }
  // ---- transfer acknowledgement ------------------------------------------------------------------
  const MAX_SKIPS = 2;
  const ackView = async (c) => {
    const n = await db
      .prepare(
        `SELECT g.name designation,d.name department,b.name branch,m.name manager,w.name workplace FROM employee_changes c
         LEFT JOIN designations g ON g.id=c.designation_id LEFT JOIN departments d ON d.id=c.department_id
         LEFT JOIN branches b ON b.id=c.branch_id LEFT JOIN users m ON m.id=c.manager_id
         LEFT JOIN workplaces w ON w.id=c.workplace_id WHERE c.id=?`,
      )
      .get(c.id);
    const to = [n.branch && `Branch: ${n.branch}`, n.department && `Department: ${n.department}`, n.workplace && `Workplace: ${n.workplace}`, n.manager && `Reporting to: ${n.manager}`].filter(Boolean);
    return {
      id: c.id,
      kind: c.kind,
      effective_date: c.effective_date,
      details: to,
      note: c.note,
      skips: c.ack_skips,
      skips_left: Math.max(0, MAX_SKIPS - c.ack_skips),
      can_skip: c.ack_skips < MAX_SKIPS,
    };
  };
  // Transfers waiting for my acknowledgement (the app and portal show these as a popup).
  router.get("/api/me/acknowledgements", async ({ user, send }) => {
    const rows = await db
      .prepare("SELECT * FROM employee_changes WHERE user_id=? AND kind='transfer' AND status IN ('pending','applied') AND acknowledged_at IS NULL ORDER BY id")
      .all(user.id);
    const out = [];
    for (const c of rows) out.push(await ackView(c));
    return send(200, out);
  });
  router.post("/api/me/acknowledgements/:id", async ({ user, params, body, send, audit }) => {
    const c = await db
      .prepare("SELECT * FROM employee_changes WHERE id=? AND user_id=? AND kind='transfer' AND status IN ('pending','applied')")
      .get(Number(params.id), user.id);
    if (!c) throw new HttpError(404, "Transfer not found.");
    if (c.acknowledged_at) return send(200, { acknowledged_at: c.acknowledged_at });
    const action = oneOf((await body()).action, "Action", ["skip", "acknowledge"]);
    if (action === "skip") {
      if (c.ack_skips >= MAX_SKIPS)
        throw new HttpError(409, "You have already skipped twice. Please acknowledge the transfer.");
      const log = [...JSON.parse(c.ack_skip_log || "[]"), nowIso()];
      await db.prepare("UPDATE employee_changes SET ack_skips=ack_skips+1,ack_skip_log=? WHERE id=?").run(JSON.stringify(log), c.id);
      await audit("transfer_ack_skipped", { id: c.id, employeeId: user.id, skips: c.ack_skips + 1 });
      return send(200, { skips: c.ack_skips + 1, skips_left: MAX_SKIPS - c.ack_skips - 1 });
    }
    await db.prepare("UPDATE employee_changes SET acknowledged_at=? WHERE id=?").run(nowIso(), c.id);
    await audit("transfer_acknowledged", { id: c.id, employeeId: user.id, skips: c.ack_skips });
    return send(200, { acknowledged_at: nowIso(), skips: c.ack_skips });
  });
  router.get(
    "/api/admin/changes",
    { perm: "changes.manage" },
    async ({ user, companyId, query, send }) => {
      const status = query.get("status");
      const rows = await db
          .prepare(
            `${CHANGE} WHERE c.company_id=? ${status ? "AND c.status=?" : ""} ORDER BY c.effective_date DESC,c.id DESC LIMIT 300`,
          )
          .all(
            ...(status
              ? [
                  companyId,
                  oneOf(status, "Status", ["pending", "applied", "cancelled"]),
                ]
              : [companyId]),
        );
      if (can(user, "payroll.read")) return send(200, rows);
      // Pay before and after an increment is for payroll only.
      return send(
        200,
        rows.map(({ monthly_gross, previous, ...row }) => {
          const before = previous ? JSON.parse(previous) : null;
          if (before) delete before.monthly_gross;
          return { ...row, previous: before && JSON.stringify(before) };
        }),
      );
    },
  );
  router.post(
    "/api/admin/changes",
    { perm: "changes.manage" },
    async ({ user, companyId, body, send, audit }) => {
      const b = await body();
      const person = await owned("users", b.user_id, companyId, "employee");
      if (person.role === "super_admin" || !person.active)
        throw new HttpError(400, "Choose an active employee.");
      const kind = oneOf(b.kind, "Type", CHANGE_KINDS);
      if (kind === "increment" && !can(user, "payroll.manage"))
        throw new HttpError(403, "Only payroll staff can record a salary increment.");
      const effective = isoDate(b.effective_date, "Effective date");
      if (!effective) throw new HttpError(400, "Effective date is required.");
      const ref = async (table, key, label) => {
        const v = optionalId(b[key], label);
        if (v) await owned(table, v, companyId, label);
        return v;
      };
      const f = {
        designation_id: await ref(
          "designations",
          "designation_id",
          "designation",
        ),
        department_id: await ref("departments", "department_id", "department"),
        branch_id: await ref("branches", "branch_id", "branch"),
        manager_id: await ref("users", "manager_id", "manager"),
        workplace_id: await ref("workplaces", "workplace_id", "workplace"),
      };
      const gross =
        b.monthly_gross === undefined ||
        b.monthly_gross === null ||
        b.monthly_gross === ""
          ? null
          : Math.round(number(b.monthly_gross, "Monthly gross", 1, 100000000));
      if (kind === "promotion" && !f.designation_id)
        throw new HttpError(400, "Choose the new designation.");
      if (
        kind === "transfer" &&
        !(f.branch_id || f.department_id || f.manager_id || f.workplace_id)
      )
        throw new HttpError(
          400,
          "Choose what changes: branch, department, manager or workplace.",
        );
      if (kind === "increment" && !gross)
        throw new HttpError(400, "Enter the new monthly gross.");
      if (f.manager_id === person.id)
        throw new HttpError(400, "A person cannot report to themselves.");
      const id = await transaction(async () => {
        const id = Number(
          (
            await db
              .prepare(
                "INSERT INTO employee_changes(company_id,user_id,kind,effective_date,designation_id,department_id,branch_id,manager_id,workplace_id,monthly_gross,note,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
              )
              .run(
                companyId,
                person.id,
                kind,
                effective,
                f.designation_id,
                f.department_id,
                f.branch_id,
                f.manager_id,
                f.workplace_id,
                kind === "increment" ? gross : null,
                optionalString(b.note, "Note", 500),
                user.id,
                nowIso(),
              )
          ).lastInsertRowid,
        );
        await audit("employee_change_created", {
          id,
          kind,
          employeeId: person.id,
          effective,
        });
        return id;
      });
      // A transfer pops up on the employee's phone (push) and asks to be acknowledged.
      if (kind === "transfer")
        await app.notify([person.id], {
          companyId,
          kind: "transfer",
          title: "Transfer: please acknowledge",
          body: `You are being transferred from ${effective}. Open the HR app to see the details and acknowledge.`,
          link: "transfer-ack",
        });
      return send(201, { id });
    },
  );
  router.post(
    "/api/admin/changes/:id/apply",
    { perm: "changes.manage" },
    async ({ user, params, companyId, send, audit }) => {
      const c = await owned("employee_changes", params.id, companyId, "change");
      await applyChange(c, user, audit);
      return send(200, { ok: true });
    },
  );
  router.post(
    "/api/admin/changes/:id/cancel",
    { perm: "changes.manage" },
    async ({ params, companyId, send, audit }) => {
      const c = await owned("employee_changes", params.id, companyId, "change");
      if (c.status !== "pending")
        throw new HttpError(409, `This change is already ${c.status}.`);
      await db
        .prepare("UPDATE employee_changes SET status='cancelled' WHERE id=?")
        .run(c.id);
      await audit("employee_change_cancelled", { id: c.id });
      return send(200, { ok: true });
    },
  );
  router.get(
    "/api/admin/changes/:id/letter",
    { perm: "changes.manage" },
    async ({ user, params, companyId, send }) => {
      const c = await owned("employee_changes", params.id, companyId, "change");
      if (c.kind === "increment" && !can(user, "payroll.read"))
        throw new HttpError(403, "Salary letters are visible to payroll staff only.");
      const row = await db.prepare(`${CHANGE} WHERE c.id=?`).get(c.id);
      const company = await db
        .prepare("SELECT name FROM companies WHERE id=?")
        .get(companyId);
      return send(200, {
        company: company.name,
        ...changeLetter({
          company: company.name,
          person: { name: row.employee_name },
          change: c,
          names: {
            designation: row.designation_name,
            department: row.department_name,
            branch: row.branch_name,
            manager: row.manager_name,
          },
          today: today(),
        }),
      });
    },
  );
  router.get("/api/my-changes", async ({ user, send }) =>
    send(
      200,
      await db
        .prepare(
          `${CHANGE} WHERE c.user_id=? AND c.status='applied' ORDER BY c.effective_date DESC`,
        )
        .all(user.id),
    ),
  );

  // ---- self-service password reset --------------------------------------------------------------------
  // Always answers the same way, so it cannot be used to find out who has an account.
  router.post(
    "/api/forgot-password",
    { public: true },
    async ({ req, body, send }) => {
      rateLimit(`forgot:${clientIp(req)}`, 20);
      const mail = string((await body()).email, "Email", 254).toLowerCase();
      rateLimit(`forgot-email:${mail}`, 3);
      const u = await db
        .prepare(
          "SELECT u.* FROM users u JOIN companies c ON c.id=u.company_id WHERE u.email=? AND u.active=1 AND c.active=1",
        )
        .get(mail);
      if (u && process.env.APP_URL) {
        const token = randomBytes(32).toString("hex");
        await db
          .prepare(
            "INSERT INTO password_resets(user_id,token_hash,expires_at,created_at) VALUES(?,?,?,?)",
          )
          .run(u.id, sha(token), Date.now() + 3600000, nowIso());
        await app.notify([u.id], {
          companyId: u.company_id,
          kind: "password",
          inApp: false,
          email: true,
          title: "Reset your HRMS password",
          body: `Open this link within one hour to choose a new password:\n${process.env.APP_URL.replace(/\/$/, "")}/?reset=${token}\n\nIf you did not ask for this, ignore this email.`,
        });
      }
      return send(200, {
        ok: true,
        message:
          "If that address has an account and email is set up, a reset link has been sent. Otherwise ask HR to reset your password.",
      });
    },
  );
  router.post(
    "/api/reset-password",
    { public: true },
    async ({ req, body, send }) => {
      rateLimit(`reset:${clientIp(req)}`, 20);
      const b = await body();
      const pw = password(b.password);
      const row = await db
        .prepare("SELECT * FROM password_resets WHERE token_hash=?")
        .get(sha(String(b.token ?? "")));
      if (!row || row.used_at || row.expires_at < Date.now())
        throw new HttpError(
          400,
          "This reset link is invalid or has expired. Ask for a new one.",
        );
      await transaction(async () => {
        await db
          .prepare(
            "UPDATE users SET password_hash=?,must_change_password=0,password_changed_at=? WHERE id=?",
          )
          .run(passwordHash(pw), nowIso(), row.user_id);
        await db
          .prepare("UPDATE password_resets SET used_at=? WHERE id=?")
          .run(nowIso(), row.id);
        await db
          .prepare("DELETE FROM sessions WHERE user_id=?")
          .run(row.user_id);
        const u = await db
          .prepare("SELECT * FROM users WHERE id=?")
          .get(row.user_id);
        await app.audit(u, "password_reset", {});
      });
      return send(200, { ok: true });
    },
  );

  // ---- selfie evidence and its setting --------------------------------------------------------------------
  router.get(
    "/api/admin/attendance-settings",
    { perm: "attendance.read" },
    async ({ companyId, send }) =>
      send(
        200,
        await db
          .prepare(
            "SELECT require_selfie,require_biometric,min_app_version,od_everyone FROM companies WHERE id=?",
          )
          .get(companyId),
      ),
  );
  router.patch(
    "/api/admin/attendance-settings",
    { perm: "org.manage" },
    async ({ companyId, body, send, audit }) => {
      const b = await body();
      const row = await db
        .prepare(
          "SELECT require_selfie,require_biometric,min_app_version,od_everyone FROM companies WHERE id=?",
        )
        .get(companyId);
      const min =
        b.min_app_version === undefined
          ? row.min_app_version
          : b.min_app_version
            ? String(b.min_app_version).trim()
            : null;
      if (min && !/^\d+(\.\d+){0,2}$/.test(min))
        throw new HttpError(400, "Version must look like 1.2.0.");
      await db
        .prepare(
          "UPDATE companies SET require_selfie=?,require_biometric=?,min_app_version=?,od_everyone=? WHERE id=?",
        )
        .run(
          b.require_selfie === undefined
            ? row.require_selfie
            : b.require_selfie
              ? 1
              : 0,
          b.require_biometric === undefined
            ? row.require_biometric
            : b.require_biometric
              ? 1
              : 0,
          min,
          b.od_everyone === undefined ? row.od_everyone : b.od_everyone ? 1 : 0,
          companyId,
        );
      await audit("attendance_settings_updated", {
        require_selfie: b.require_selfie ?? null,
        require_biometric: b.require_biometric ?? null,
        min_app_version: min,
      });
      return send(200, { ok: true });
    },
  );
  // ---- OD punch: who may punch on duty away from their workplace ------------------------------------
  router.get(
    "/api/admin/od-punch",
    { perm: "attendance.read" },
    async ({ user, companyId, query, send }) => {
      const scope = branchScope(user);
      // Without ?q: the people allowed. With ?q: up to 20 others matching, to add.
      const words = String(query.get("q") ?? "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5);
      const rows = await db
        .prepare(
          `SELECT u.id,u.name,u.employee_code,b.name branch_name,u.od_punch FROM users u LEFT JOIN branches b ON b.id=u.branch_id
           WHERE u.company_id=? AND u.active=1 AND u.role<>'super_admin' AND u.od_punch=?${words.map(() => " AND LOWER(CONCAT_WS(' ',u.name,u.employee_code,b.name)) LIKE ?").join("")}${scope.sql}
           ORDER BY u.name,u.id${words.length ? " LIMIT 20" : ""}`,
        )
        .all(companyId, words.length ? 0 : 1, ...words.map((w) => `%${w}%`), ...scope.params);
      return send(200, rows.map((p) => ({ ...p, od_punch: Boolean(p.od_punch) })));
    },
  );
  router.patch(
    "/api/admin/od-punch",
    { perm: "employees.write" },
    async ({ user, companyId, body, send, audit }) => {
      const b = await body();
      if (typeof b.allowed !== "boolean")
        throw new HttpError(400, "Allowed must be true or false.");
      if (!Array.isArray(b.user_ids) || !b.user_ids.length || b.user_ids.length > 500)
        throw new HttpError(400, "Choose 1 to 500 people.");
      const ids = [...new Set(b.user_ids.map((v) => integer(Number(v))))];
      const scope = branchScope(user);
      const found = await db
        .prepare(
          `SELECT u.id FROM users u WHERE u.company_id=? AND u.id IN (${ids.map(() => "?").join(",")})${scope.sql}`,
        )
        .all(companyId, ...ids, ...scope.params);
      if (found.length !== ids.length)
        throw new HttpError(404, "Employee not found.");
      await db
        .prepare(
          `UPDATE users SET od_punch=? WHERE company_id=? AND id IN (${ids.map(() => "?").join(",")})`,
        )
        .run(b.allowed ? 1 : 0, companyId, ...ids);
      await audit(b.allowed ? "od_punch_allowed" : "od_punch_removed", { userIds: ids });
      return send(200, { ok: true });
    },
  );
  router.get(
    "/api/admin/shifts/:id/selfie",
    { perm: "attendance.read" },
    async ({ params, companyId, query, res, headers, audit }) => {
      const kind = oneOf(query.get("kind") ?? "in", "Kind", ["in", "out"]);
      const row = await db
        .prepare(
          "SELECT p.data,s.user_id FROM punch_photos p JOIN shifts s ON s.id=p.shift_id JOIN users u ON u.id=s.user_id WHERE p.shift_id=? AND p.kind=? AND u.company_id=?",
        )
        .get(integer(Number(params.id)), kind, companyId);
      if (!row) throw new HttpError(404, "No selfie for this punch.");
      await audit("selfie_viewed", {
        shiftId: Number(params.id),
        employeeId: row.user_id,
      });
      res.writeHead(200, {
        ...headers,
        "Content-Type": "image/jpeg",
        "Cache-Control": "private, no-store",
      });
      res.end(await app.blobs.bytes(row.data));
    },
  );

  // ---- my tax statement (Form 130 data for the employee) ----------------------------------------------------
  router.get("/api/my/tax-statement", async ({ user, query, send }) => {
    const year = Number(query.get("year"));
    if (!Number.isInteger(year) || year < 2020 || year > 2100)
      throw new HttpError(
        400,
        "Choose the financial year it starts in, like 2026.",
      );
    const rows = await db
      .prepare(
        `SELECT r.month,i.gross,i.taxable_earnings,i.tds,i.pt,i.net,i.data FROM payroll_items i JOIN payroll_runs r ON r.id=i.run_id
         WHERE i.user_id=? AND r.status IN ('approved','paid') AND r.month>=? AND r.month<=? ORDER BY r.month`,
      )
      .all(user.id, `${year}-04`, `${year + 1}-03`);
    const months = rows.map((r) => ({
      month: r.month,
      gross: r.gross,
      taxable: r.taxable_earnings,
      tds: r.tds,
      pt: r.pt,
      net: r.net,
      pf: (JSON.parse(r.data).deductions ?? [])
        .filter((d) => d.code === "PF")
        .reduce((s, d) => s + d.amount, 0),
    }));
    const opening = await db
      .prepare("SELECT * FROM payroll_opening WHERE user_id=? AND tax_year=?")
      .get(user.id, year);
    const sum = (k) => months.reduce((s, m) => s + m[k], 0);
    return send(200, {
      year,
      months,
      opening: opening
        ? {
            taxable_income: opening.taxable_income,
            tds: opening.tds_deducted,
            pt: opening.pt_deducted,
          }
        : null,
      totals: {
        gross: sum("gross"),
        taxable: sum("taxable") + (opening?.taxable_income ?? 0),
        tds: sum("tds") + (opening?.tds_deducted ?? 0),
        pt: sum("pt") + (opening?.pt_deducted ?? 0),
        pf: sum("pf"),
      },
    });
  });
}
