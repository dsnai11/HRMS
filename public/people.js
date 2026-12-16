// Directory, referrals, career changes, selfie evidence, tax statement, password reset.
const CHANGE_KIND = {
  promotion: "Promotion",
  transfer: "Transfer",
  increment: "Increment",
  confirmation: "Confirmation",
};

// ---- directory ---------------------------------------------------------------------------------
async function directoryPage(id) {
  const rows = await api("/directory");
  if (id !== renderId) return;
  document.querySelector("#content").innerHTML =
    heading("Directory", "Find colleagues and their contact details.") +
    `<div class="card"><input id="dir-q" type="search" placeholder="Search by name, code, designation or department" aria-label="Search"><div id="dir-list"></div></div>`;
  const draw = (list) => {
    const box = document.querySelector("#dir-list");
    if (!box) return; // the person moved to another page while the search ran
    box.innerHTML = list.length
      ? `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Designation</th><th>Department</th><th>Branch</th><th>Contact</th></tr></thead><tbody>${list.map((p) => `<tr><td><div class="person"><span class="avatar">${initials(p.name)}</span><div>${esc(p.name)}<small>${esc(p.employee_code || "")}</small></div></div></td><td>${esc(p.designation_name || "—")}</td><td>${esc(p.department_name || "—")}</td><td>${esc(p.branch_name || "—")}</td><td>${p.phone ? `<a href="tel:${esc(p.phone)}">${esc(p.phone)}</a>` : ""}<small>${esc(p.email ?? "")}</small>${p.email || p.phone ? "" : '<small class="muted">Visible to HR and their manager</small>'}</td></tr>`).join("")}</tbody></table></div>`
      : empty("Nobody found", "Try a different search.");
  };
  draw(rows);
  let timer;
  document.querySelector("#dir-q").oninput = (e) => {
    clearTimeout(timer);
    timer = setTimeout(
      async () =>
        draw(await api(`/directory?q=${encodeURIComponent(e.target.value)}`)),
      250,
    );
  };
}

// ---- roles and rights (administrators) -------------------------------------------------------------
// Built-in roles are shown for reference; custom roles get exactly the rights ticked.
async function rolesPage(id) {
  const [data, org] = await Promise.all([api("/admin/roles"), api("/admin/org")]);
  if (id !== renderId) return;
  const branchName = new Map(org.branches.map((b) => [b.id, b.name]));
  const where = (ids) =>
    ids?.length
      ? ids.map((x) => esc(branchName.get(x) || "?")).join(", ")
      : "All branches";
  const label = new Map(data.permissions.map((p) => [p.key, p.label]));
  const rights = (list) =>
    list.length
      ? list
          .filter((k) => label.has(k))
          .map((k) => esc(label.get(k)))
          .join(" · ")
      : "Their own records only";
  document.querySelector("#content").innerHTML =
    heading(
      "Roles & rights",
      "Decide what each kind of user can see and do. Give someone a role when you add them, or later from Employees → Manage.",
      '<div class="actions"><button class="secondary" id="add-member">+ Add HR team member</button><button class="secondary" id="add-standard">+ Standard HR roles</button><button id="new-role">+ New role</button></div>',
    ) +
    `<div class="card"><div class="card-head"><div><h2>Your roles</h2><p class="muted">Roles you made, with the rights you chose. A change applies straight away.</p></div></div>${
      data.custom.length
        ? `<div class="table-wrap"><table><thead><tr><th>Role</th><th>People</th><th>Branches</th><th>Rights</th><th></th></tr></thead><tbody>${data.custom
            .map(
              (r) =>
                `<tr><td><strong>${esc(r.name)}</strong>${r.description ? `<small>${esc(r.description)}</small>` : ""}</td><td>${r.members}</td><td><small>${where(r.branch_ids)}</small></td><td class="rights-cell"><small>${rights(r.permissions)}</small></td><td><button class="secondary" data-role-edit="${r.id}">Edit</button> <button class="ghost" data-role-del="${r.id}">Delete</button></td></tr>`,
            )
            .join("")}</tbody></table></div>`
        : empty(
            "No roles of your own yet",
            "Make one, for example \"HR Executive\" who can manage leave and attendance but not payroll.",
          )
    }</div><div class="card"><h2>Built-in roles</h2><p class="muted">You can change what HR, Payroll and Employee can do. A change applies to everyone with that role at once. Administrators always keep every right. Anyone with people reporting to them also gets their team's approvals.</p><div class="table-wrap"><table><thead><tr><th>Role</th><th>People</th><th>Rights</th><th></th></tr></thead><tbody>${data.built_in
      .map(
        (r) =>
          `<tr><td><strong>${esc(ROLE_LABELS[r.role])}</strong>${r.edited ? ' <span class="pill">Changed</span>' : ""}</td><td>${r.members}</td><td class="rights-cell"><small>${r.role === "admin" ? "Everything, including roles and rights" : rights(r.permissions)}</small></td><td>${r.editable ? `<button class="secondary" data-builtin-edit="${r.role}">Edit</button>${r.edited ? ` <button class="ghost" data-builtin-reset="${r.role}">Reset to standard</button>` : ""}` : '<small class="muted">Fixed</small>'}</td></tr>`,
      )
      .join("")}</tbody></table></div></div>`;
  const groups = [...new Set(data.permissions.map((p) => p.group))];
  // Tick-boxes for every right, grouped, with the given ones ticked.
  const permChecks = (have) =>
    groups
      .map(
        (g) =>
          `<div class="full"><strong>${esc(g)}</strong><div class="check-grid">${data.permissions
            .filter((p) => p.group === g)
            .map(
              (p) =>
                `<label class="check"><input type="checkbox" name="perm:${p.key}" ${have.includes(p.key) ? "checked" : ""}> ${esc(p.label)}</label>`,
            )
            .join("")}</div></div>`,
      )
      .join("");
  const ticked = (f) =>
    Object.keys(f)
      .filter((k) => k.startsWith("perm:"))
      .map((k) => k.slice(5));
  const roleDialog = (
    r = { name: "", description: "", permissions: [], branch_ids: [] },
  ) =>
    dialog(
      r.id ? `Edit ${r.name}` : "New role",
      `${input("name", "Role name", r.name, 'required maxlength="60" placeholder="e.g. HR Executive"')}${input("description", "What is it for? (optional)", r.description, 'maxlength="300"')}<p class="full muted">Every role can see the organisation lists (departments, branches, workplaces), and a right to change something includes seeing it.</p>${
        org.branches.length
          ? `<div class="full"><strong>Limit to branches</strong><p class="muted">Tick branches to show people in the role only those branches' employees, attendance, leave and approvals. Leave all unticked for the whole company.</p><div class="check-grid">${org.branches
              .map(
                (b) =>
                  `<label class="check"><input type="checkbox" name="branch:${b.id}" ${r.branch_ids?.includes(b.id) ? "checked" : ""}> ${esc(b.name)}</label>`,
              )
              .join("")}</div></div>`
          : ""
      }${permChecks(r.permissions)}`,
      async (f) => {
        const body = {
          name: f.name,
          description: f.description,
          permissions: ticked(f),
          branch_ids: Object.keys(f)
            .filter((k) => k.startsWith("branch:"))
            .map((k) => Number(k.slice(7))),
        };
        if (r.id) await api(`/admin/roles/${r.id}`, body, "PATCH");
        else await api("/admin/roles", body);
        notice(r.id ? "Role updated." : "Role created.");
      },
    );
  document.querySelector("#new-role").onclick = () => roleDialog();
  // Built-in roles: the same tick-boxes, applied to everyone with the role.
  document.querySelectorAll("[data-builtin-edit]").forEach(
    (b) =>
      (b.onclick = () => {
        const r = data.built_in.find((x) => x.role === b.dataset.builtinEdit);
        const name = ROLE_LABELS[r.role];
        dialog(
          `Edit the ${name} role`,
          `<p class="full callout"><strong>This changes ${r.members} ${r.members === 1 ? "person" : "people"} at once.</strong> Everyone with the ${esc(name)} role gets exactly the rights ticked here from their next click. For example, ticking “Chat with candidates” gives it to every ${esc(name)} user. To give a right to only some people, make a role of your own instead.</p><p class="full muted">A right to change something includes seeing it. Reset to standard at any time to undo.</p>${permChecks(r.permissions)}`,
          async (f) => {
            const list = ticked(f);
            const gone = r.permissions.filter((p) => !list.includes(p)).length;
            if (gone && !confirm(`Take ${gone} right(s) away from everyone with the ${name} role?`))
              throw new Error("Nothing was changed. Tick the rights back on, or press Save again to confirm.");
            await api(`/admin/roles/built-in/${r.role}`, { permissions: list }, "PUT");
            notice(`${name} role updated.`);
          },
        );
      }),
  );
  document.querySelectorAll("[data-builtin-reset]").forEach(
    (b) =>
      (b.onclick = () =>
        busy(b, async () => {
          const name = ROLE_LABELS[b.dataset.builtinReset];
          if (!confirm(`Put the ${name} role back to its standard rights? This applies to everyone with it.`)) return;
          await api(`/admin/roles/built-in/${b.dataset.builtinReset}`, undefined, "DELETE");
          notice(`${name} role is back to standard.`);
          await render();
        })),
  );
  // Ready-made HR roles: tick the ones the company needs, then adjust them like any role.
  document.querySelector("#add-standard").onclick = (e) =>
    busy(e.target, async () => {
      const templates = await api("/admin/roles/templates");
      const have = new Set(data.custom.map((r) => r.name.toLowerCase()));
      dialog(
        "Add standard HR roles",
        `<p class="full muted">Each becomes one of your roles. Change its rights or limit it to branches afterwards; give it to people from the employee form.</p>${templates
          .map(
            (t) =>
              `<label class="check full"><input type="checkbox" name="t:${esc(t.name)}" ${have.has(t.name.toLowerCase()) ? "disabled" : "checked"}><span><strong>${esc(t.name)}</strong>${have.has(t.name.toLowerCase()) ? " (already added)" : ""}<small>${esc(t.description)}</small><small>${rights(t.permissions)}</small></span></label>`,
          )
          .join("")}`,
        async (f) => {
          const names = Object.keys(f)
            .filter((k) => k.startsWith("t:"))
            .map((k) => k.slice(2));
          if (!names.length) throw new Error("Tick at least one role.");
          const r = await api("/admin/roles/templates", { names });
          notice(`${r.created} role(s) added.`);
        },
      );
    });
  document.querySelectorAll("[data-role-edit]").forEach(
    (b) =>
      (b.onclick = () =>
        roleDialog(data.custom.find((r) => r.id === Number(b.dataset.roleEdit)))),
  );
  document.querySelectorAll("[data-role-del]").forEach(
    (b) =>
      (b.onclick = () =>
        busy(b, async () => {
          const r = data.custom.find((x) => x.id === Number(b.dataset.roleDel));
          if (!confirm(`Delete the role ${r.name}?`)) return;
          await api(`/admin/roles/${r.id}`, undefined, "DELETE");
          notice("Role deleted.");
          await render();
        })),
  );
  // Opens the ordinary employee form; pick HR, Payroll or one of your roles there.
  document.querySelector("#add-member").onclick = (e) =>
    busy(e.target, async () => {
      const org = await api("/admin/org");
      org.custom = await api("/custom-fields");
      org.roles = data.custom;
      employeeDialog(org);
      const pick = document.querySelector('dialog select[name="role"]');
      if (pick) pick.value = "hr";
    });
}

// ---- referrals ---------------------------------------------------------------------------------
async function referPage(id) {
  const [openings, mine] = await Promise.all([
    api("/openings/open"),
    api("/referrals"),
  ]);
  if (id !== renderId) return;
  document.querySelector("#content").innerHTML =
    heading(
      "Refer a candidate",
      "Know someone who would be a good fit? Send their details to HR.",
      '<button id="new-ref">Refer someone</button>',
    ) +
    `<div class="card"><h2>Open positions</h2>${openings.length ? openings.map((o) => `<div class="activity"><strong>${esc(o.title)}</strong> · ${o.positions} position(s)<br><small>${esc([o.department_name, o.branch_name].filter(Boolean).join(" · ") || "")}</small></div>`).join("") : empty("No open positions", "HR has no openings right now. You can still refer someone.")}</div><div class="card"><h2>My referrals</h2>${mine.length ? `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Position</th><th>Status</th></tr></thead><tbody>${mine.map((r) => `<tr><td>${esc(r.name)}</td><td>${esc(r.opening_title || "—")}</td><td>${stagePill(r.stage)}</td></tr>`).join("")}</tbody></table></div>` : empty("No referrals yet", "People you refer and where they are in the process appear here.")}</div>`;
  document.querySelector("#new-ref").onclick = () =>
    dialog(
      "Refer someone",
      `${input("name", "Name", "", "required maxlength=100")}${input("email", "Email", "", 'type="email"')}${input("phone", "Phone")}<label>Position<select name="opening_id"><option value="">— Any —</option>${openings.map((o) => `<option value="${o.id}">${esc(o.title)}</option>`).join("")}</select></label><label class="full">Why are they a good fit?<input name="note" maxlength="1000"></label>`,
      async (b) => {
        const body = { name: b.name, note: b.note || undefined };
        if (b.email) body.email = b.email;
        if (b.phone) body.phone = b.phone;
        if (b.opening_id) body.opening_id = Number(b.opening_id);
        await api("/referrals", body);
        notice("Thank you. HR has been told.");
      },
    );
}

// ---- career changes (HR tab) -----------------------------------------------------------------------
async function changesHtml() {
  const rows = await api("/admin/changes");
  return `<div class="card"><div class="card-head"><div><h2>Promotions, transfers and increments</h2><p class="muted">A change takes effect on its date. Apply it when due; the profile and salary update and the employee is told.</p></div><button id="new-change">New change</button></div>${
    rows.length
      ? `<div class="table-wrap"><table><thead><tr><th>Employee</th><th>Type</th><th>Effective</th><th>Details</th><th>Status</th><th></th></tr></thead><tbody>${rows.map((c) => `<tr><td>${esc(c.employee_name)}<small>${esc(c.employee_code || "")}</small></td><td>${CHANGE_KIND[c.kind]}${c.kind === "transfer" && c.status !== "cancelled" ? `<small>${c.acknowledged_at ? `Acknowledged ${fmtDate(c.acknowledged_at.slice(0, 10))}` : "Not yet acknowledged"}${c.ack_skips ? ` · skipped ${c.ack_skips} ${c.ack_skips === 1 ? "time" : "times"}` : ""}</small>` : ""}</td><td>${fmtDate(c.effective_date)}</td><td>${[c.designation_name, c.department_name, c.branch_name, c.manager_name && `reports to ${c.manager_name}`, c.monthly_gross && `${inr(c.monthly_gross)} a month`].filter(Boolean).map(esc).join(" · ") || "—"}</td><td><span class="pill ${c.status === "pending" ? "" : "neutral"}">${c.status}</span></td><td>${c.status === "pending" ? `<button class="secondary" data-apply-change="${c.id}" ${c.effective_date > today() ? 'disabled title="Not due yet"' : ""}>Apply</button> <button class="ghost" data-cancel-change="${c.id}">Cancel</button>` : ""} ${c.kind === "increment" && !has("payroll.read") ? "" : `<a class="button secondary" target="_blank" rel="noopener" href="/letter.html?type=change&id=${c.id}">Letter</a>`}</td></tr>`).join("")}</tbody></table></div>`
      : empty(
          "No changes",
          "Record a promotion, transfer, increment or confirmation.",
        )
  }</div>`;
}
function changesWire() {
  document.querySelectorAll("[data-apply-change]").forEach(
    (b) =>
      (b.onclick = () =>
        busy(b, async () => {
          await api(`/admin/changes/${b.dataset.applyChange}/apply`, {});
          notice("Applied.");
          render();
        })),
  );
  document.querySelectorAll("[data-cancel-change]").forEach(
    (b) =>
      (b.onclick = () =>
        busy(b, async () => {
          await api(`/admin/changes/${b.dataset.cancelChange}/cancel`, {});
          render();
        })),
  );
  document.querySelector("#new-change")?.addEventListener("click", async () => {
    const [{ departments, branches, designations, workplaces }, people] =
      await Promise.all([api("/admin/org"), peopleList()]);
    const pick = (name, label, list) =>
      `<label>${label}<select name="${name}">${options(list, null, "— No change —")}</select></label>`;
    dialog(
      "New change",
      `${personSel("user_id", "Employee", people)}${sel("kind", "Type", Object.entries(CHANGE_KIND).filter(([k]) => k !== "increment" || has("payroll.manage")))}${input("effective_date", "Effective date", today(), 'type="date" required')}${pick("designation_id", "New designation (promotion)", designations)}${pick("department_id", "New department", departments)}${pick("branch_id", "New branch", branches)}${pick("manager_id", "New reporting manager", people)}${pick("workplace_id", "New workplace (for punching)", workplaces)}${has("payroll.manage") ? input("monthly_gross", "New monthly gross, ₹ (increment)", "", 'type="number" min="1"') : ""}<label class="full">Note for the letter<input name="note" maxlength="500"></label>`,
      async (b) => {
        const body = {
          user_id: Number(b.user_id),
          kind: b.kind,
          effective_date: b.effective_date,
          note: b.note || undefined,
        };
        for (const k of [
          "designation_id",
          "department_id",
          "branch_id",
          "manager_id",
          "workplace_id",
        ])
          if (b[k]) body[k] = Number(b[k]);
        if (b.monthly_gross) body.monthly_gross = Number(b.monthly_gross);
        await api("/admin/changes", body);
        notice("Recorded.");
      },
    );
  });
}
async function myChangesCard(id) {
  const rows = await api("/my-changes");
  if (id !== renderId || !rows.length) return;
  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML = `<h2>My career history</h2>${rows.map((c) => `<div class="activity"><strong>${CHANGE_KIND[c.kind]}</strong> · ${fmtDate(c.effective_date)}<br><small>${[c.designation_name, c.department_name, c.branch_name, c.monthly_gross && "salary revised"].filter(Boolean).map(esc).join(" · ")}</small></div>`).join("")}`;
  document.querySelector("#content").append(card);
}

// ---- selfie evidence -----------------------------------------------------------------------------------
document.addEventListener("click", async (e) => {
  const b = e.target.closest?.("[data-selfie]");
  if (!b) return;
  const shift = b.dataset.selfie;
  const images = [];
  for (const kind of ["in", "out"]) {
    const res = await fetch(`/api/admin/shifts/${shift}/selfie?kind=${kind}`, {
      headers: activeCompany ? { "X-Company-Id": String(activeCompany) } : {},
    });
    if (res.ok) images.push([kind, URL.createObjectURL(await res.blob())]);
  }
  viewDialog(
    "Punch selfies",
    images.length
      ? `<div class="selfies">${images.map(([k, u]) => `<figure><img src="${u}" alt="Selfie at punch ${k}"><figcaption>Punch ${k}</figcaption></figure>`).join("")}</div>`
      : empty("No selfie", "No selfie was taken for this shift."),
  );
});
// ---- OD punch: who may punch in and out on duty, away from their workplace -----------------------------
async function odPunchCard(id) {
  if (!has("attendance.read")) return;
  const [allowed, settings] = await Promise.all([api("/admin/od-punch"), api("/admin/attendance-settings")]);
  if (id !== renderId) return;
  const who = (p) => `${esc(p.name)}${p.employee_code ? ` (${esc(p.employee_code)})` : ""}`;
  const editable = has("employees.write");
  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML = `<h2>OD punch (on duty)</h2><p class="muted">These people get <strong>OD Punch In</strong> and <strong>OD Punch Out</strong> in the phone app. They can punch from anywhere: the time, GPS location and selfie are kept, and the day goes to their manager for approval. Approved, it counts as a full day on duty; rejected, it does not count. During a normal day they can also tap <strong>OD Out</strong> when they leave the office on work and <strong>OD In</strong> when they are back; each trip goes to their manager.</p>${
    has("org.manage")
      ? `<label class="check"><input type="checkbox" id="od-everyone" ${settings.od_everyone ? "checked" : ""}> Everyone can use OD (otherwise only the people listed below)</label>`
      : ""
  }${
    editable
      ? `<div class="actions"><label>Add people<input type="search" id="od-q" placeholder="Search name, code or branch" autocomplete="off"></label></div><div id="od-found"></div>`
      : ""
  }<h3>Allowed (${allowed.length})</h3><div id="od-allowed"></div>`;
  document.querySelector("#content").append(card);
  const save = (ids, allowedNow) =>
    api("/admin/od-punch", { user_ids: ids, allowed: allowedNow }, "PATCH");
  card.querySelector("#od-everyone")?.addEventListener("change", async (e) => {
    await api("/admin/attendance-settings", { od_everyone: e.target.checked }, "PATCH");
    notice(e.target.checked ? "Everyone can now use OD." : "Only the people listed can use OD.");
  });
  pagedList(card.querySelector("#od-allowed"), allowed, {
    head: "<tr><th>Employee</th><th>Branch</th><th></th></tr>",
    row: (p) => `<tr><td>${who(p)}</td><td>${esc(p.branch_name || "—")}</td><td>${editable ? `<button class="ghost" data-od-remove="${p.id}">Remove</button>` : ""}</td></tr>`,
    text: (p) => `${p.name} ${p.employee_code || ""} ${p.branch_name || ""}`,
    label: "people",
    wire: (el) =>
      el.querySelectorAll("[data-od-remove]").forEach((b) =>
        b.addEventListener("click", () =>
          busy(b, async () => {
            await save([Number(b.dataset.odRemove)], false);
            await render();
          }),
        ),
      ),
  });
  const q = card.querySelector("#od-q");
  let timer;
  q?.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const found = card.querySelector("#od-found");
      if (!q.value.trim()) return (found.innerHTML = "");
      const rows = await api(`/admin/od-punch?q=${encodeURIComponent(q.value.trim())}`);
      found.innerHTML = rows.length
        ? `<div class="cr-saved">${rows.map((p) => `<span class="cr-chip">${who(p)}${p.branch_name ? `<small>${esc(p.branch_name)}</small>` : ""}<button type="button" class="secondary" data-od-add="${p.id}">Allow</button></span>`).join("")}</div>`
        : '<p class="muted">Nobody else matches.</p>';
      found.querySelectorAll("[data-od-add]").forEach((b) =>
        b.addEventListener("click", () =>
          busy(b, async () => {
            await save([Number(b.dataset.odAdd)], true);
            notice("OD punch allowed. They see it after refreshing the app.");
            await render();
          }),
        ),
      );
    }, 250);
  });
}
async function selfieSettingCard(id) {
  if (!has("org.manage")) return;
  const s = await api("/admin/attendance-settings");
  if (id !== renderId) return;
  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML = `<h2>Selfie and fingerprint at punch</h2><p class="muted">When on, the phone app asks for a selfie with every punch, and HR can see it in Attendance records. It helps against someone punching for a colleague.</p><label class="check"><input type="checkbox" id="selfie-on" ${s.require_selfie ? "checked" : ""}> Require a selfie to punch in and out</label><label class="check"><input type="checkbox" id="bio-on" ${s.require_biometric ? "checked" : ""}> Require the phone's fingerprint or face check before every punch</label><div class="actions"><label>Oldest app version allowed to punch<input id="min-version" value="${esc(s.min_app_version || "")}" placeholder="e.g. 1.2.0 (blank = any)" maxlength="12"></label><button class="secondary" id="min-save">Save</button></div>`;
  document.querySelector("#content").append(card);
  card.querySelector("#min-save").onclick = () =>
    busy(card.querySelector("#min-save"), async () => {
      await api(
        "/admin/attendance-settings",
        {
          min_app_version:
            card.querySelector("#min-version").value.trim() || null,
        },
        "PATCH",
      );
      notice("Saved. Phones on an older version can no longer punch.");
    });
  card.querySelector("#bio-on").onchange = async (e) => {
    await api(
      "/admin/attendance-settings",
      { require_biometric: e.target.checked },
      "PATCH",
    );
    notice(
      e.target.checked
        ? "Fingerprint or face check is now required to punch. Phones need the latest app and a fingerprint or face lock set up."
        : "Fingerprint or face check is no longer required to punch.",
    );
  };
  card.querySelector("#selfie-on").onchange = async (e) => {
    await api(
      "/admin/attendance-settings",
      { require_selfie: e.target.checked },
      "PATCH",
    );
    notice(
      e.target.checked
        ? "Selfies are now required. Phones need the latest app."
        : "Selfies are no longer required.",
    );
  };
}

// ---- tax statement on the payslips page ------------------------------------------------------------------
async function taxStatementCard(id) {
  if (id !== renderId) return;
  const card = document.createElement("div");
  card.className = "card";
  const y = taxYearStart();
  card.innerHTML = `<div class="card-head"><div><h2>Annual tax statement</h2><p class="muted">Your salary, tax deducted and provident fund for a financial year, from approved payroll. For your tax return (Form 130/Form 16 comes from your employer's filing).</p></div><div class="actions"><select id="tax-year">${[y, y - 1, y - 2].map((v) => `<option value="${v}">${v}-${String(v + 1).slice(2)}</option>`).join("")}</select><button class="secondary" id="tax-show">Show</button></div></div>`;
  document.querySelector("#content").append(card);
  card.querySelector("#tax-show").onclick = async () => {
    const d = await api(
      `/my/tax-statement?year=${card.querySelector("#tax-year").value}`,
    );
    viewDialog(
      `Tax statement ${d.year}-${String(d.year + 1).slice(2)}`,
      d.months.length
        ? `<div class="table-wrap"><table><thead><tr><th>Month</th><th>Gross</th><th>Taxable</th><th>PF</th><th>PT</th><th>Tax deducted</th></tr></thead><tbody>${d.months.map((m) => `<tr><td>${monthLabel(m.month)}</td><td>${inr(m.gross)}</td><td>${inr(m.taxable)}</td><td>${inr(m.pf)}</td><td>${inr(m.pt)}</td><td>${inr(m.tds)}</td></tr>`).join("")}</tbody><tfoot><tr><td>Total${d.opening ? " (with earlier employer or opening balance)" : ""}</td><td>${inr(d.totals.gross)}</td><td>${inr(d.totals.taxable)}</td><td>${inr(d.totals.pf)}</td><td>${inr(d.totals.pt)}</td><td>${inr(d.totals.tds)}</td></tr></tfoot></table></div>`
        : empty("No payroll yet", "Nothing approved for that year."),
    );
  };
}

// ---- forgot / reset password ----------------------------------------------------------------------------------
function forgotDialog(e) {
  e?.preventDefault();
  dialog(
    "Forgot your password?",
    `<p class="full muted">Enter your work email. If email is set up, you will get a link to choose a new password. Otherwise ask HR to reset it.</p>${input("email", "Email address", "", 'type="email" required')}`,
    async (b) => {
      const r = await api("/forgot-password", { email: b.email });
      notice(r.message);
    },
  );
}
function resetFromLink() {
  const token = new URLSearchParams(location.search).get("reset");
  if (!token) return false;
  app.innerHTML = `<div class="login"><section class="login-story">${brand()}<div><h1>Choose a new password</h1><p>Use at least 10 characters.</p></div></section><section class="login-panel"><form id="reset"><label>New password<input type="password" name="password" minlength="10" autocomplete="new-password" required></label><button>Save password</button></form></section></div>`;
  document.querySelector("#reset").onsubmit = (e) => {
    e.preventDefault();
    busy(e.submitter, async () => {
      await api("/reset-password", {
        token,
        password: new FormData(e.target).get("password"),
      });
      history.replaceState(null, "", "/");
      notice("Password changed. Sign in with your new password.");
      login();
    });
  };
  return true;
}

// ---- shift policies (Workplaces page) -----------------------------------------------------------------
async function shiftPolicyCard(id) {
  if (!has("org.read")) return;
  const rows = await api("/admin/shift-policies");
  if (id !== renderId) return;
  const manage = has("org.manage");
  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML = `<div class="card-head"><div><h2>Shift rules</h2><p class="muted">Punch in by the start time plus grace, work the full hours and not before the earliest punch-out, or the day is a half day. A rule on a roster day beats an employee rule, which beats their department, then their branch, then the company default; with none, the server default (9:30, 15 minutes, 9 hours, 6:30 pm) applies.</p></div>${manage ? '<div class="actions"><button class="secondary" id="seed-shifts">Add standard shifts</button><button class="secondary" id="assign-policy">Assign</button><button id="new-policy">New rule</button></div>' : ""}</div>${
    rows.length
      ? `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Type</th><th>Start</th><th>Grace</th><th>Hours</th><th>Earliest out</th><th>Used by</th><th></th></tr></thead><tbody>${rows.map((p) => `<tr><td>${esc(p.name)}${p.is_default ? ' <span class="pill">Company default</span>' : ""}</td><td>${esc(p.kind || "fixed")}</td><td>${p.start_time}</td><td>${p.grace_minutes} min</td><td>${p.hours}</td><td>${p.earliest_out}</td><td>${p.employees} people · ${p.departments ?? 0} departments · ${p.branches} branches</td><td>${manage ? `<button class="ghost" data-edit-policy="${p.id}">Edit</button> <button class="ghost" data-del-policy="${p.id}">Remove</button>` : ""}</td></tr>`).join("")}</tbody></table></div>`
      : empty(
          "Using the server default",
          "Add a rule to change the times for a branch, a person or everyone.",
        )
  }`;
  document.querySelector("#content").append(card);
  const fieldsHtml = (p = {}) =>
    `${input("name", "Name", p.name || "", "required maxlength=60")}${input("start_time", "Start time", p.start_time || "09:30", 'type="time" required')}${input("grace_minutes", "Grace (minutes)", p.grace_minutes ?? 15, 'type="number" min="0" max="240"')}${input("hours", "Shift hours", p.hours ?? 9, 'type="number" min="1" max="16" step="0.5"')}${input("earliest_out", "Earliest punch-out", p.earliest_out || "18:30", 'type="time" required')}${sel(
      "kind",
      "Type",
      [
        ["fixed", "Fixed"],
        ["flexible", "Flexible"],
        ["rotational", "Rotational"],
        ["night", "Night"],
      ],
      p.kind || "fixed",
    )}`;
  const body = (b) => ({
    name: b.name,
    start_time: b.start_time,
    grace_minutes: Number(b.grace_minutes),
    hours: Number(b.hours),
    earliest_out: b.earliest_out,
    kind: b.kind,
  });
  card.querySelector("#new-policy")?.addEventListener("click", () =>
    dialog("New shift rule", fieldsHtml(), async (b) => {
      await api("/admin/shift-policies", body(b));
      notice("Saved.");
    }),
  );
  card.querySelectorAll("[data-edit-policy]").forEach(
    (b) =>
      (b.onclick = () => {
        const p = rows.find((x) => x.id === Number(b.dataset.editPolicy));
        dialog(`Edit ${p.name}`, fieldsHtml(p), async (f) => {
          await api(`/admin/shift-policies/${p.id}`, body(f), "PATCH");
          notice("Saved. It applies to punches from now on.");
        });
      }),
  );
  card.querySelectorAll("[data-del-policy]").forEach(
    (b) =>
      (b.onclick = async () => {
        if (
          !confirm(
            "Remove this rule? People using it go back to the next level.",
          )
        )
          return;
        await api(
          `/admin/shift-policies/${b.dataset.delPolicy}`,
          undefined,
          "DELETE",
        );
        render();
      }),
  );
  card.querySelector("#seed-shifts")?.addEventListener("click", async () => {
    const r = await api("/admin/shift-policies/seed-templates", {});
    notice(
      r.added
        ? `${r.added} shift rules added (fixed, flexible, rotational morning and afternoon, night).`
        : "The standard shifts are already there.",
    );
    render();
  });
  card.querySelector("#assign-policy")?.addEventListener("click", async () => {
    const [org, people] = await Promise.all([api("/admin/org"), peopleList()]);
    dialog(
      "Assign a shift rule",
      `${sel("target", "Applies to", [
        ["company", "Whole company (default)"],
        ["branch", "One branch"],
        ["department", "One department"],
        ["employee", "One employee"],
      ])}<label>Branch<select name="branch">${options(org.branches, null, "—")}</select></label><label>Department<select name="department">${options(org.departments, null, "—")}</select></label><label>Employee<select name="employee">${options(people, null, "—")}</select></label>${sel("policy_id", "Rule", [["", "Remove the rule (use the next level)"], ...rows.map((p) => [p.id, p.name])])}`,
      async (b) => {
        const target = b.target;
        const body2 = {
          target,
          policy_id: b.policy_id ? Number(b.policy_id) : null,
        };
        if (target === "branch") body2.id = Number(b.branch);
        if (target === "department") body2.id = Number(b.department);
        if (target === "employee") body2.id = Number(b.employee);
        if (target !== "company" && !body2.id)
          throw new Error("Choose who it applies to.");
        await api("/admin/shift-policies/assign", body2);
        notice("Assigned.");
      },
    );
  });
}

// ---- attendance import (biometric or another system) ---------------------------------------------------------
function parseCsv(text) {
  const rows = [];
  let row = [],
    cell = "",
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') ((cell += '"'), i++);
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") (row.push(cell), (cell = ""));
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}
async function importCard(id) {
  if (!has("attendance.import")) return;
  if (id !== renderId) return;
  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML = `<div class="card-head"><div><h2>Import attendance</h2><p class="muted">Bring in attendance from a biometric machine or another system. Use a CSV with the columns employee_code, date (YYYY-MM-DD), in_time and out_time (HH:MM). Days that already have attendance are skipped; late and early rules apply as usual.</p></div><button id="import-csv">Choose a CSV file</button></div><input type="file" id="import-file" accept=".csv,text/csv" hidden>`;
  document.querySelector("#content").append(card);
  const file = card.querySelector("#import-file");
  card.querySelector("#import-csv").onclick = () => file.click();
  file.onchange = async () => {
    const f = file.files[0];
    if (!f) return;
    const table = parseCsv(await f.text());
    const head =
      table.shift()?.map((h) =>
        h
          .trim()
          .toLowerCase()
          .replace(/[^a-z]+/g, "_"),
      ) ?? [];
    const col = (...names) => head.findIndex((h) => names.includes(h));
    const [ci, di, ii, oi] = [
      col("employee_code", "code", "emp_code"),
      col("date"),
      col("in_time", "in", "punch_in"),
      col("out_time", "out", "punch_out"),
    ];
    if ([ci, di, ii, oi].some((x) => x < 0))
      return notice(
        "The first row must have the columns employee_code, date, in_time and out_time.",
        true,
      );
    const rows = table.map((r) => ({
      employee_code: (r[ci] || "").trim(),
      date: (r[di] || "").trim(),
      in_time: (r[ii] || "").trim().slice(0, 5),
      out_time: (r[oi] || "").trim().slice(0, 5),
    }));
    try {
      const dry = await api("/admin/attendance/import", {
        rows,
        dry_run: true,
        source: f.name.slice(0, 40),
      });
      viewDialog(
        "Check before importing",
        `<p>${dry.would_import} row(s) will be imported and ${dry.skipped} skipped.</p>${
          dry.report.length
            ? `<div class="table-wrap"><table><thead><tr><th>Line</th><th>Employee</th><th>Date</th><th>Why skipped</th></tr></thead><tbody>${dry.report
                .slice(0, 50)
                .map(
                  (r) =>
                    `<tr><td>${r.line}</td><td>${esc(r.code)}</td><td>${esc(r.date)}</td><td>${esc(r.reason)}</td></tr>`,
                )
                .join("")}</tbody></table></div>`
            : ""
        }${dry.would_import ? '<div class="actions"><button id="confirm-import">Import now</button></div>' : ""}`,
      );
      document
        .querySelector("dialog #confirm-import")
        ?.addEventListener("click", (e) =>
          busy(e.target, async () => {
            const done = await api("/admin/attendance/import", {
              rows,
              source: f.name.slice(0, 40),
            });
            document.querySelector("dialog")?.remove();
            notice(`Imported ${done.imported} day(s).`);
          }),
        );
    } catch (e) {
      notice(e.message, true);
    }
    file.value = "";
  };
}

// ---- roster ---------------------------------------------------------------------------------------------------
const ROSTER_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const mondayOf = (d) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return x.toISOString().slice(0, 10);
};
const addDaysTo = (d, n) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
async function rosterCard(id) {
  if (!has("org.read")) return;
  const card = document.createElement("div");
  card.className = "card";
  document.querySelector("#content").append(card);
  let start = mondayOf(today());
  const draw = async () => {
    const days = Array.from({ length: 7 }, (_, i) => addDaysTo(start, i));
    const [rows, policies] = await Promise.all([
      api(`/admin/roster?from=${days[0]}&to=${days[6]}`),
      api("/admin/shift-policies"),
    ]);
    if (id !== renderId) return;
    const people = [
      ...new Map(rows.map((r) => [r.user_id, r.employee_name])).entries(),
    ];
    const cell = (uid, d) => {
      const r = rows.find((x) => x.user_id === uid && x.date === d);
      return r
        ? r.off
          ? '<span class="pill neutral">Off</span>'
          : esc(r.policy_name || "")
        : "—";
    };
    card.innerHTML = `<div class="card-head"><div><h2>Roster</h2><p class="muted">Give people a different shift, or a rest day, on particular dates. It beats their standing shift rule and the weekly off. A rostered working day on a Sunday counts as a working day.</p></div>${has("org.manage") ? '<button id="set-roster">Set roster</button>' : ""}</div><div class="actions"><button class="ghost" id="r-prev">← Previous week</button><strong>${fmtDate(days[0])} – ${fmtDate(days[6])}</strong><button class="ghost" id="r-next">Next week →</button></div>${people.length ? `<div class="table-wrap"><table><thead><tr><th>Employee</th>${days.map((d) => `<th>${ROSTER_DAYS[new Date(`${d}T00:00:00Z`).getUTCDay()]} ${d.slice(8)}</th>`).join("")}</tr></thead><tbody>${people.map(([uid, name]) => `<tr><td>${esc(name)}</td>${days.map((d) => `<td>${cell(uid, d)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : empty("Nothing rostered this week", "People follow their standing shift rule and the company's weekly off.")}`;
    card.querySelector("#r-prev").onclick = () => (
      (start = addDaysTo(start, -7)),
      draw()
    );
    card.querySelector("#r-next").onclick = () => (
      (start = addDaysTo(start, 7)),
      draw()
    );
    card.querySelector("#set-roster")?.addEventListener("click", async () => {
      const staff = (await api("/admin/employees?limit=200&active=1")).items;
      dialog(
        "Set roster",
        `<div class="full"><div class="check-grid">${staff.map((p) => `<label class="check"><input type="checkbox" name="u${p.id}"> ${esc(p.name)}</label>`).join("")}</div></div>${input("from", "From", days[0], 'type="date" required')}${input("to", "To", days[6], 'type="date" required')}${sel(
          "what",
          "Set to",
          [
            ["policy", "A shift rule"],
            ["off", "Rest day"],
            ["clear", "Clear the roster"],
          ],
        )}${sel(
          "policy_id",
          "Shift rule",
          policies.map((p) => [
            p.id,
            `${p.name} (${p.start_time}–${p.earliest_out})`,
          ]),
        )}<div class="full"><span class="label">Only on these days (none = every day)</span><div class="actions">${ROSTER_DAYS.map((n, i) => `<label class="check"><input type="checkbox" name="d${i}"> ${n}</label>`).join("")}</div></div>`,
        async (b) => {
          const user_ids = staff
            .filter((p) => `u${p.id}` in b)
            .map((p) => p.id);
          if (!user_ids.length)
            throw new Error("Choose at least one employee.");
          const body = { user_ids, from: b.from, to: b.to };
          const weekdays = ROSTER_DAYS.map((_, i) => i).filter(
            (i) => `d${i}` in b,
          );
          if (weekdays.length) body.weekdays = weekdays;
          if (b.what === "off") body.off = true;
          else if (b.what === "policy") {
            if (!b.policy_id) throw new Error("Add a shift rule first.");
            body.policy_id = Number(b.policy_id);
          }
          const r = await api("/admin/roster", body);
          notice(`Updated ${r.days} day(s) for ${r.people} people.`);
        },
      );
    });
  };
  await draw();
}
async function myRosterCard(id) {
  const rows = await api("/my-roster");
  if (id !== renderId || !rows.length) return;
  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML = `<h2>My roster, next two weeks</h2>${rows.map((r) => `<div class="activity"><strong>${fmtDate(r.date)}</strong> · ${r.off ? "Rest day" : `${esc(r.policy_name || "")} (${r.start_time}–${r.earliest_out})`}</div>`).join("")}`;
  document.querySelector("#content").append(card);
}

// ---- extra profile sections: personal, medical, nominees, insurance -------------------------------
// The employee edits the first three; insurance is recorded by HR. `path` is
// "/profile/details" for oneself, or "/admin/employees/<id>/details" for HR.
const MARITAL = { single: "Single", married: "Married", divorced: "Divorced", widowed: "Widowed" };
function detailsHtml(d, hr) {
  const row = (label, value) =>
    `<div class="kv"><span class="muted">${label}</span><strong>${esc(value ?? "—") || "—"}</strong></div>`;
  const p = d.personal,
    m = d.medical;
  return `<div class="grid-two"><div class="card"><div class="card-head"><h2>Personal information</h2><button class="secondary" data-edit-details="personal">Edit</button></div>${row("Father's name", p.father_name)}${row("Blood group", p.blood_group)}${row("Marital status", MARITAL[p.marital_status])}${row("Children", p.children)}${row("Nationality", p.nationality)}${row("Personal email", p.personal_email)}</div><div class="card"><div class="card-head"><h2>Medical information</h2><button class="secondary" data-edit-details="medical">Edit</button></div>${row("Allergies", m.allergies)}${row("Medical conditions", m.conditions)}${row("Family doctor", m.doctor)}<p class="muted">Seen only by you and HR, for emergencies.</p></div></div><div class="grid-two"><div class="card"><div class="card-head"><h2>Nominees</h2><button class="secondary" data-edit-details="nominees">Edit</button></div>${
    d.nominees.length
      ? d.nominees
          .map(
            (n) =>
              `<div class="kv"><span>${esc(n.name)}<small>${esc([n.relation, n.date_of_birth && fmtDate(n.date_of_birth)].filter(Boolean).join(" · "))}</small></span><strong>${n.share}%</strong></div>`,
          )
          .join("")
      : '<p class="muted">No nominees recorded. Nominees receive benefits such as PF, gratuity and insurance.</p>'
  }</div><div class="card"><div class="card-head"><h2>Insurance</h2>${hr ? '<button class="secondary" data-edit-details="insurance">Edit</button>' : ""}</div>${
    d.insurance.length
      ? d.insurance
          .map(
            (i) =>
              `<div class="kv"><span>${esc(i.provider || "Policy")} <span class="pill neutral">${esc(i.type)}</span><small>${esc([i.policy_no && `No. ${i.policy_no}`, i.covers, i.valid_till && `valid till ${fmtDate(i.valid_till)}`].filter(Boolean).join(" · "))}</small></span><strong>${i.sum_insured ? inr(i.sum_insured) : ""}</strong></div>`,
          )
          .join("")
      : `<p class="muted">${hr ? "No policies recorded." : "HR records the insurance cover provided to you."}</p>`
  }</div></div>`;
}
function detailsWire(root, d, path, hr) {
  const save = async (body) => {
    await api(path, body, "PUT");
    notice("Saved.");
  };
  const lines = (list, fields) =>
    list.map((x) => fields.map((k) => x[k] ?? "").join(", ")).join("\n");
  const forms = {
    personal: () =>
      dialog(
        "Personal information",
        `${input("father_name", "Father's name", d.personal.father_name ?? "", 'maxlength="100"')}<label>Blood group<select name="blood_group"><option value="">—</option>${d.options.blood_groups.map((b) => `<option ${d.personal.blood_group === b ? "selected" : ""}>${b}</option>`).join("")}</select></label><label>Marital status<select name="marital_status"><option value="">—</option>${Object.entries(MARITAL).map(([k, v]) => `<option value="${k}" ${d.personal.marital_status === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>${input("children", "Number of children", d.personal.children ?? "", 'type="number" min="0" max="20"')}${input("nationality", "Nationality", d.personal.nationality ?? "Indian", 'maxlength="50"')}${input("personal_email", "Personal email", d.personal.personal_email ?? "", 'type="email"')}`,
        (f) =>
          save({
            personal: { ...f, children: f.children === "" ? null : Number(f.children) },
          }),
      ),
    medical: () =>
      dialog(
        "Medical information",
        `${input("allergies", "Allergies", d.medical.allergies ?? "", 'maxlength="300"')}${input("conditions", "Medical conditions", d.medical.conditions ?? "", 'maxlength="300"')}${input("doctor", "Family doctor and phone", d.medical.doctor ?? "", 'maxlength="150"')}`,
        (f) => save({ medical: f }),
      ),
    nominees: () =>
      dialog(
        "Nominees",
        `<label class="full">One per line: name, relation, date of birth (YYYY-MM-DD), share %<textarea name="list" rows="5" placeholder="Sunita Devi, Mother, 1965-04-12, 100">${esc(lines(d.nominees, ["name", "relation", "date_of_birth", "share"]))}</textarea></label><p class="full muted">Shares must add up to 100%.</p>`,
        (f) =>
          save({
            nominees: f.list
              .split("\n")
              .map((l) => l.split(",").map((x) => x.trim()))
              .filter((x) => x[0])
              .map(([name, relation, date_of_birth, share]) => ({
                name,
                relation: relation || null,
                date_of_birth: date_of_birth || null,
                share: Number(share || 100),
              })),
          }),
      ),
    insurance: () =>
      dialog(
        "Insurance",
        `<label class="full">One per line: type (health, life, accident, other), insurer, policy number, sum insured, valid till (YYYY-MM-DD), who is covered<textarea name="list" rows="5" placeholder="health, Star Health, P123456, 500000, 2027-03-31, Self, spouse and two children">${esc(lines(d.insurance, ["type", "provider", "policy_no", "sum_insured", "valid_till", "covers"]))}</textarea></label>`,
        (f) =>
          save({
            insurance: f.list
              .split("\n")
              .map((l) => l.split(",").map((x) => x.trim()))
              .filter((x) => x[0])
              .map(([type, provider, policy_no, sum, valid_till, ...covers]) => ({
                type: type.toLowerCase(),
                provider: provider || null,
                policy_no: policy_no || null,
                sum_insured: sum ? Number(sum) : null,
                valid_till: valid_till || null,
                covers: covers.join(", ") || null,
              })),
          }),
      ),
  };
  root.querySelectorAll("[data-edit-details]").forEach(
    (b) => (b.onclick = () => (b.dataset.editDetails !== "insurance" || hr) && forms[b.dataset.editDetails]()),
  );
}
async function myDetailsCard(id) {
  const d = await api("/profile/details");
  if (id !== renderId) return;
  const box = document.createElement("div");
  box.innerHTML = detailsHtml(d, false);
  document.querySelector("#content").append(box);
  detailsWire(box, d, "/profile/details", false);
}
async function employeeDetailsDialog(userId, name) {
  const d = await api(`/admin/employees/${userId}/details`);
  viewDialog(`${name} · details`, `<div id="emp-details">${detailsHtml(d, has("employees.write"))}</div>`);
  const box = document.querySelector("#emp-details");
  if (!has("employees.write"))
    box.querySelectorAll("[data-edit-details]").forEach((b) => b.remove());
  detailsWire(box, d, `/admin/employees/${userId}/details`, has("employees.write"));
}
