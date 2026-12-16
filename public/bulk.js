// Bulk loading from CSV: employees (Employees page) and salaries (Payroll → Salaries).
const PEOPLE_COLUMNS = [
  "employee_code",
  "name",
  "email",
  "phone",
  "gender",
  "date_of_birth",
  "date_of_joining",
  "employment_type",
  "department",
  "designation",
  "branch",
  "branch_state",
  "workplace",
  "manager_code",
];
const SALARY_COLUMNS = [
  "employee_code",
  "monthly_gross",
  "effective_from",
  "pf",
  "esi",
  "pt",
  "tax_regime",
];
const csvRows = async (file) => {
  const table = parseCsv(await file.text());
  const head = (table.shift() ?? []).map((h) =>
    h
      .trim()
      .toLowerCase()
      .replace(/[^a-z]+/g, "_")
      .replace(/^_|_$/g, ""),
  );
  return table.map((r) =>
    Object.fromEntries(head.map((h, i) => [h, (r[i] ?? "").trim()])),
  );
};
const sampleCsv = (name, columns, example) => {
  const url = URL.createObjectURL(
    new Blob(["﻿" + columns.join(",") + "\r\n" + example + "\r\n"], {
      type: "text/csv",
    }),
  );
  Object.assign(document.createElement("a"), {
    href: url,
    download: name,
  }).click();
  URL.revokeObjectURL(url);
};
const reportTable = (report, cols) =>
  report.length
    ? `<div class="table-wrap"><table><thead><tr><th>Line</th>${cols.map((c) => `<th>${c[1]}</th>`).join("")}<th>Result</th></tr></thead><tbody>${report
        .slice(0, 80)
        .map(
          (r) =>
            `<tr><td>${r.line}</td>${cols.map((c) => `<td>${esc(r[c[0]] ?? "")}</td>`).join("")}<td>${r.status === "failed" ? `<span class="pill neutral">${esc(r.reason || "failed")}</span>` : `<span class="pill">${esc(r.status)}</span>${r.reason ? `<small>${esc(r.reason)}</small>` : ""}`}</td></tr>`,
        )
        .join(
          "",
        )}</tbody></table></div>${report.length > 80 ? `<p class="muted">Showing the first 80 of ${report.length}.</p>` : ""}`
    : "";
// Sends rows in chunks (password hashing is slow), merging the results.
async function sendChunks(path, rows, extra, size, onProgress) {
  const merged = { report: [], credentials: [], created: 0, failed: 0, ok: 0 };
  for (let i = 0; i < rows.length; i += size) {
    const part = await api(path, { rows: rows.slice(i, i + size), ...extra });
    // Line numbers continue across chunks.
    part.report.forEach((r) => merged.report.push({ ...r, line: r.line + i }));
    merged.credentials.push(...(part.credentials ?? []));
    for (const k of [
      "created",
      "updated",
      "failed",
      "ok",
      "would_create",
      "would_update",
    ])
      merged[k] = (merged[k] ?? 0) + (part[k] ?? 0);
    onProgress?.(Math.min(i + size, rows.length), rows.length);
  }
  return merged;
}

async function importPeopleCard(id) {
  if (!has("employees.write") || id !== renderId) return;
  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML = `<div class="card-head"><div><h2>Import employees from a spreadsheet</h2><p class="muted">Save your sheet as CSV. Columns: ${PEOPLE_COLUMNS.join(", ")}. Only name and email are required. Departments, designations and branches are matched by name; workplaces must already exist. Each person gets a temporary password to hand over.</p></div><div class="actions"><button class="ghost" id="people-sample">Download a sample</button><button id="people-import">Choose a CSV file</button></div></div><input type="file" id="people-file" accept=".csv,text/csv" hidden>`;
  document.querySelector("#content").append(card);
  card.querySelector("#people-sample").onclick = () =>
    sampleCsv(
      "employees-sample.csv",
      PEOPLE_COLUMNS,
      "E1001,Anita Rao,anita@company.com,9876543210,female,1992-05-14,2025-04-01,full_time,Collections,Executive,Jaipur,Rajasthan,Jaipur office,",
    );
  const file = card.querySelector("#people-file");
  card.querySelector("#people-import").onclick = () => file.click();
  file.onchange = async () => {
    const f = file.files[0];
    file.value = "";
    if (!f) return;
    try {
      const rows = await csvRows(f);
      if (!rows.length) return notice("The file has no rows.", true);
      viewDialog(
        "Import options",
        `<p>${rows.length} rows in <strong>${esc(f.name)}</strong>.</p><label class="check"><input type="checkbox" id="create-missing" checked> Create departments, designations and branches that do not exist yet</label><label class="check"><input type="checkbox" id="update-existing"> Also update people who already exist (matched by employee code or email); new people in the file are still added. Only the columns you fill in change.</label><div class="actions"><button id="check-file">Check the file</button></div>`,
      );
      document.querySelector("dialog #check-file").onclick = (e) =>
        busy(e.target, async () => {
          const options = {
            create_missing: document.querySelector("dialog #create-missing")
              .checked,
            update_existing: document.querySelector("dialog #update-existing")
              .checked,
          };
          const dry = await sendChunks(
            "/admin/employees/import",
            rows,
            { ...options, dry_run: true },
            150,
          );
          const cols = [
            ["name", "Name"],
            ["email", "Email"],
          ];
          const total = dry.would_create + dry.would_update;
          viewDialog(
            "Check before importing",
            `<p><strong>${dry.would_create}</strong> people will be created${options.update_existing ? ` and <strong>${dry.would_update}</strong> updated` : ""}. <strong>${dry.failed}</strong> rows have problems and will be skipped.</p>${reportTable(dry.report, cols)}${total ? '<div class="actions"><button id="go-import">Import now</button></div>' : ""}`,
          );
          document
            .querySelector("dialog #go-import")
            ?.addEventListener("click", (e2) =>
              busy(e2.target, async () => {
                const done = await sendChunks(
                  "/admin/employees/import",
                  rows,
                  options,
                  100,
                  (n, t) => (e2.target.textContent = `Importing ${n} of ${t}…`),
                );
                const csv =
                  "\uFEFFemployee_code,name,email,temporary_password\r\n" +
                  done.credentials
                    .map((c) =>
                      [c.employee_code, c.name, c.email, c.temp_password]
                        .map(csvField)
                        .join(","),
                    )
                    .join("\r\n");
                viewDialog(
                  "Import finished",
                  `<p><strong>${done.created}</strong> created, <strong>${done.updated}</strong> updated, <strong>${done.failed}</strong> skipped.</p>${done.created ? '<div class="callout">The temporary passwords are shown only now. Download them and hand them to each person; they must change it at first sign-in.</div><div class="actions"><button id="dl-creds">Download passwords (CSV)</button></div>' : ""}${reportTable(
                    done.report.filter(
                      (r) => r.status === "failed" || r.reason,
                    ),
                    cols,
                  )}`,
                );
                document
                  .querySelector("dialog #dl-creds")
                  ?.addEventListener("click", () => {
                    const url = URL.createObjectURL(
                      new Blob([csv], { type: "text/csv" }),
                    );
                    Object.assign(document.createElement("a"), {
                      href: url,
                      download: "temporary-passwords.csv",
                    }).click();
                    URL.revokeObjectURL(url);
                  });
                render();
              }),
            );
        });
    } catch (e) {
      notice(e.message, true);
    }
  };
}
const csvField = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;

function importSalariesCard() {
  if (!has("payroll.manage")) return;
  const tab = document.querySelector("#tab");
  if (!tab || tab.querySelector("#salary-import-card")) return;
  const card = document.createElement("div");
  card.className = "card";
  card.id = "salary-import-card";
  card.innerHTML = `<div class="card-head"><div><h2>Import salaries</h2><p class="muted">CSV with: ${SALARY_COLUMNS.join(", ")}. Required: employee_code, monthly_gross, effective_from (YYYY-MM-DD). pf, esi and pt take yes or no; ESI defaults to yes at ₹21,000 or less. Tax regime is new unless you write old. Needs the salary structure to be set up first.</p></div><div class="actions"><button class="ghost" id="sal-sample">Download a sample</button><button id="sal-import">Choose a CSV file</button></div></div><input type="file" id="sal-file" accept=".csv,text/csv" hidden>`;
  tab.append(card);
  importCtcCard(tab);
  compareCard(tab);
  card.querySelector("#sal-sample").onclick = () =>
    sampleCsv(
      "salaries-sample.csv",
      SALARY_COLUMNS,
      "E1001,45000,2026-04-01,yes,no,yes,new",
    );
  const file = card.querySelector("#sal-file");
  card.querySelector("#sal-import").onclick = () => file.click();
  file.onchange = async () => {
    const f = file.files[0];
    file.value = "";
    if (!f) return;
    try {
      const rows = await csvRows(f);
      if (!rows.length) return notice("The file has no rows.", true);
      const dry = await sendChunks(
        "/admin/payroll/salaries/import",
        rows,
        { dry_run: true },
        300,
      );
      const cols = [["code", "Employee code"]];
      viewDialog(
        "Check before importing",
        `<p><strong>${dry.ok}</strong> salaries are ready to save. <strong>${dry.failed}</strong> rows have problems and will be skipped.</p>${reportTable(dry.report, cols)}${dry.ok ? '<div class="actions"><button id="go-sal">Save salaries</button></div>' : ""}`,
      );
      document.querySelector("dialog #go-sal")?.addEventListener("click", (e) =>
        busy(e.target, async () => {
          const done = await sendChunks(
            "/admin/payroll/salaries/import",
            rows,
            {},
            300,
          );
          document.querySelector("dialog")?.remove();
          notice(`${done.ok} salaries saved, ${done.failed} skipped.`);
          render();
        }),
      );
    } catch (e) {
      notice(e.message, true);
    }
  };
}

// Salaries straight from the old payroll's "Employee CTC Register" report (.xlsx). Only the
// employee code and the salary columns leave this computer; PAN, Aadhaar and the rest do not.
async function ctcRows(file) {
  for (const rows of await dgXlsxSheets(file)) {
    const at = rows.findIndex((r) => r.cells.includes("EMPLOYEE_CODE") && r.cells.includes("Basic"));
    if (at < 0) continue;
    const head = rows[at].cells;
    const first = head.indexOf("Basic");
    const last = head.indexOf("Net CTC");
    const code = head.indexOf("EMPLOYEE_CODE");
    const status = head.indexOf("Employee Status");
    return rows
      .slice(at + 1)
      .filter((r) => r.cells[code] && r.cells[status] !== "RELIEVED")
      .map((r) => ({
        employee_code: r.cells[code],
        amounts: Object.fromEntries(head.slice(first, last).map((name, i) => [name, r.cells[first + i] ?? ""])),
      }));
  }
  throw new Error("This is not the Employee CTC Register report (.xlsx).");
}
function importCtcCard(tab) {
  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML = `<div class="card-head"><div><h2>Import from the old payroll</h2><p class="muted">Choose the "Employee CTC Register" report (.xlsx). Yearly amounts are divided by 12, and each person keeps their own salary parts. Relieved employees are left out.</p></div><div class="actions"><label>Salaries apply from<input type="date" id="ctc-from" value="${today().slice(0, 8)}01"></label><button id="ctc-import">Choose the report</button></div></div><input type="file" id="ctc-file" accept=".xlsx" hidden>`;
  tab.append(card);
  const file = card.querySelector("#ctc-file");
  card.querySelector("#ctc-import").onclick = () => file.click();
  file.onchange = async () => {
    const f = file.files[0];
    file.value = "";
    if (!f) return;
    const extra = { effective_from: card.querySelector("#ctc-from").value };
    try {
      const rows = await ctcRows(f);
      const dry = await sendChunks("/admin/payroll/salaries/import-ctc", rows, { ...extra, dry_run: true }, 200);
      viewDialog(
        "Check before importing",
        `<p><strong>${dry.ok}</strong> salaries are ready to save. <strong>${dry.failed}</strong> people will be skipped.</p>${reportTable(dry.report, [["code", "Employee code"]])}${dry.ok ? '<div class="actions"><button id="go-ctc">Save salaries</button></div>' : ""}`,
      );
      document.querySelector("dialog #go-ctc")?.addEventListener("click", (e) =>
        busy(e.target, async () => {
          const done = await sendChunks("/admin/payroll/salaries/import-ctc", rows, extra, 100);
          document.querySelector("dialog")?.remove();
          notice(`${done.ok} salaries saved, ${done.failed} skipped.`);
          render();
        }),
      );
    } catch (e) {
      notice(e.message, true);
    }
  };
}

// Sets another payroll's month beside HRMS's own rules, from its "Employee Salary" report.
// Nothing is saved.
async function registerRows(file) {
  for (const rows of await dgXlsxSheets(file)) {
    const at = rows.findIndex((r) => r.cells.includes("EMPLOYEE_CODE") && r.cells.includes("Rate Earning"));
    if (at < 0) continue;
    const head = rows[at].cells.map((c) => c.trim());
    const col = (name) => head.indexOf(name);
    const rateCols = head.map((h, i) => [h, i]).filter(([h]) => h.endsWith("_rate"));
    const num = (r, name) => Number(String(r.cells[col(name)] ?? "").replaceAll(",", "")) || 0;
    // Earnings with no rate (incentives, arrears, fuel) are the month's variable pay.
    const rated = new Set(rateCols.map(([h]) => h.replace(/_rate$/, "")));
    const variable = head.slice(col("Rate Earning") + 1, col("Actual Earning")).filter((h) => !rated.has(h) && h !== "Arrear");
    const known = ["PF", "ESI", "Professional Tax"];
    return rows
      .slice(at + 1)
      .filter((r) => r.cells[col("EMPLOYEE_CODE")] && r.cells[col("State")] && num(r, "Rate Earning") > 0) // no state: the totals row
      .map((r) => ({
        employee_code: r.cells[col("EMPLOYEE_CODE")],
        state: r.cells[col("State")] ?? "",
        gender: r.cells[col("Gender")] ?? "",
        pay_days: num(r, "Pay Days"),
        rates: Object.fromEntries(rateCols.map(([h, i]) => [h.replace(/_rate$/, ""), r.cells[i] ?? ""])),
        variable: variable.reduce((sum, name) => sum + num(r, name), 0),
        arrear: col("Arrear") < 0 ? 0 : num(r, "Arrear"),
        other_deductions: num(r, "Total Deduction") - known.reduce((sum, name) => sum + num(r, name), 0),
        earnings: num(r, "Actual Earning"),
        pf: num(r, "PF"),
        esi: num(r, "ESI"),
        pt: num(r, "Professional Tax"),
        net: num(r, "Net Pay"),
        // Only the report "with Employer Contribution" has the company's share.
        ...(col("Employer PF Part") < 0
          ? {}
          : {
              employer_esi: num(r, "Employer ESI"),
              employer_pf: num(r, "Employer PF Part"),
              eps: num(r, "Employer EPS"),
              edli: num(r, "EDLI"),
              pf_admin: num(r, "PF Admin Charges"),
            }),
      }));
  }
  throw new Error("This is not the Employee Salary report (.xlsx).");
}
const COMPARE_PARTS = { earnings: "Earnings", pf: "PF", esi: "ESI", pt: "Professional tax", net: "Net pay", employer_esi: "Company ESI", employer_pf: "Company PF", eps: "Company pension (EPS)", edli: "EDLI insurance", pf_admin: "PF admin charges" };
function compareCard(tab) {
  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML = `<div class="card-head"><div><h2>Compare with the old payroll</h2><p class="muted">Choose its "Employee Salary" report (.xlsx) for one month, or "Salary Report With Employer Contribution" to check the company's share too. HRMS works the same month out with its own rules and lists the differences. Nothing is saved.</p></div><div class="actions"><label>Pay month<input type="month" id="cmp-month" value="${today().slice(0, 7)}"></label><button id="cmp-choose">Choose the report</button></div></div><input type="file" id="cmp-file" accept=".xlsx" hidden>`;
  tab.append(card);
  const file = card.querySelector("#cmp-file");
  card.querySelector("#cmp-choose").onclick = () => file.click();
  file.onchange = async () => {
    const f = file.files[0];
    file.value = "";
    if (!f) return;
    const month = card.querySelector("#cmp-month").value;
    try {
      const rows = await registerRows(f);
      const total = { compared: 0, different: 0, match: {}, differences: [], states: new Set() };
      for (let i = 0; i < rows.length; i += 400) {
        const part = await api("/admin/payroll/compare", { month, rows: rows.slice(i, i + 400) });
        total.compared += part.compared;
        total.different += part.different;
        for (const k of Object.keys(part.match)) total.match[k] = (total.match[k] ?? 0) + part.match[k];
        total.differences.push(...part.differences);
        part.statesWithoutSlabs.forEach((s) => total.states.add(s));
      }
      viewDialog(
        "Old payroll and HRMS, side by side",
        `<p><strong>${total.compared - total.different}</strong> of ${total.compared} people match on everything.</p>${Object.entries(COMPARE_PARTS)
          .filter(([k]) => k in total.match)
          .map(([k, label]) => `<div class="kv"><span>${label}</span><strong>${total.match[k]} of ${total.compared}</strong></div>`)
          .join("")}${total.states.size ? `<p class="muted">No professional tax slabs in HRMS for: ${esc([...total.states].join(", "))}.</p>` : ""}${
          total.differences.length
            ? `<div class="table-wrap"><table><thead><tr><th>Employee code</th><th>Differs in (old → HRMS)</th></tr></thead><tbody>${total.differences
                .slice(0, 100)
                .map((d) => `<tr><td>${esc(d.code)}</td><td>${d.off.map((p) => `${COMPARE_PARTS[p]} ${inr(d.theirs[p])} → ${inr(d.ours[p])}`).join("<br>")}</td></tr>`)
                .join("")}</tbody></table></div>`
            : ""
        }`,
      );
    } catch (e) {
      notice(e.message, true);
    }
  };
}
