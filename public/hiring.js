// An opening above the branch's sanctioned posts (Branch budgets) is saved only with a reason:
// the server explains the numbers, HR gives the reason, and the request is sent again.
async function withPostsReason(send) {
  try {
    return await send({});
  } catch (e) {
    if (e.code !== "over_sanctioned") throw e;
    const reason = window.prompt(`${e.message}\n\nReason for going above sanctioned posts:`);
    if (!reason?.trim()) throw new Error("Not saved: a reason is needed to go above sanctioned posts.");
    return await send({ over_sanction_reason: reason.trim() });
  }
}
// Reopening a job whose closing date has passed: the server says so, HR gives a new closing date
// (or leaves it empty for none), and the request is sent again.
async function withClosingDate(send) {
  try {
    return await send({});
  } catch (e) {
    if (e.code !== "closing_date_passed") throw e;
    const suggested = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const date = window.prompt(`${e.message}\n\nNew closing date (YYYY-MM-DD):`, suggested);
    if (date === null) throw new Error("Not reopened: the old closing date has passed.");
    return await send({ closing_date: date.trim() || null });
  }
}
// Hiring and exits: openings, candidates, onboarding, assets, exits; employee-side views.
let hiringTab = "openings";
// Recruiter's area (Recruitment menu) and HR's employee side (Administration → Onboarding & exits)
// are kept apart: recruiters see jobs and candidates, not employee records.
const RECRUIT_TABS = {
  dashboard: "Dashboard",
  openings: "Job openings",
  candidates: "Candidates",
  board: "Pipeline board",
  chats: "Chat inbox",
  insights: "Recruitment insights",
  templates: "Email templates",
  questions: "Question bank",
  credit: "Credit checks",
};
const PEOPLE_TABS = {
  onboarding: "Onboarding",
  assets: "Assets",
  exits: "Exits",
  changes: "Career changes",
};
const HIRING_TABS = { ...RECRUIT_TABS, ...PEOPLE_TABS };
// Menu pages that open the recruiter's area on a given tab.
const RECRUIT_PAGES = { recruitment: "dashboard", jobs: "openings", rcandidates: "candidates", rchats: "chats" };
const OPENING_STATUS = { open: "Open", on_hold: "On hold", closed: "Closed", filled: "Positions filled" };
let hiringPageShown = null;
const STAGE = {
  applied: "Applied",
  screening: "Screening",
  interview: "Interview",
  offer: "Offer",
  hired: "Hired",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};
const OFFER_STATUS = {
  draft: "Draft",
  sent: "Sent",
  accepted: "Accepted",
  declined: "Declined",
  withdrawn: "Withdrawn",
};
const EXIT_KIND = {
  resignation: "Resignation",
  termination: "Termination",
  retirement: "Retirement",
  end_of_contract: "End of contract",
  absconding: "Absconding",
  other: "Other",
};
const EXIT_STATUS = {
  pending: "Waiting for HR",
  accepted: "In progress",
  rejected: "Not accepted",
  withdrawn: "Withdrawn",
  completed: "Completed",
};
const OWNER = {
  hr: "HR",
  manager: "Manager",
  employee: "Employee",
  it: "IT",
  finance: "Finance",
  admin: "Admin",
};
const REC = {
  strong_yes: "Strong yes",
  yes: "Yes",
  no: "No",
  strong_no: "Strong no",
};
const peopleList = async () =>
  (await api("/admin/employees?limit=200&active=1")).items;
const personSel = (name, label, people, selected = "") =>
  sel(
    name,
    label,
    people.map((p) => [
      p.id,
      `${p.name}${p.employee_code ? ` (${p.employee_code})` : ""}`,
    ]),
    selected,
  );
const stagePill = (s) =>
  `<span class="pill ${["rejected", "withdrawn"].includes(s) ? "neutral" : ""}">${STAGE[s] ?? s}</span>`;

async function hiringPage(id) {
  const recruit = page !== "hiring";
  const tabs = recruit ? RECRUIT_TABS : PEOPLE_TABS;
  // Coming from the menu: open the tab the menu item names (or the area's first tab).
  if (page !== hiringPageShown || !tabs[hiringTab])
    hiringTab = recruit ? RECRUIT_PAGES[page] ?? "dashboard" : has("recruitment.manage") ? "onboarding" : "exits";
  hiringPageShown = page;
  const html = await hiringTabHtml(hiringTab);
  if (id !== renderId) return;
  document.querySelector("#content").innerHTML =
    (recruit
      ? heading("Recruitment", "Job openings, candidates, interviews and chats with candidates.")
      : heading("Onboarding & exits", "New joiners, joining checklists, company assets, exits and career changes.")) +
    `<div class="tabbar">${Object.entries(tabs)
      .filter(
        ([k]) =>
          (k !== "assets" || has("assets.manage")) &&
          (k !== "chats" || mayChat()) &&
          (k !== "credit" || has("credit.manage")),
      )
      .map(
        ([k, l]) =>
          `<button class="${k === hiringTab ? "" : "secondary"}" data-tab="${k}">${l}</button>`,
      )
      .join("")}</div><div id="tab">${html}</div>`;
  document
    .querySelectorAll("[data-tab]")
    .forEach(
      (b) => (b.onclick = () => ((hiringTab = b.dataset.tab), render())),
    );
  await hiringWire(hiringTab);
}

let dashFilter = {};
async function hiringTabHtml(tab) {
  if (tab === "dashboard") {
    const q = new URLSearchParams(Object.entries(dashFilter).filter(([, v]) => v));
    const [d, openings] = await Promise.all([api(`/admin/recruitment/dashboard?${q}`), api("/admin/openings")]);
    // Departments that have job openings (recruiters need no organisation rights for this).
    const departments = [...new Map(openings.filter((o) => o.department_id).map((o) => [o.department_id, { id: o.department_id, name: o.department_name }])).values()];
    const t = d.totals;
    const opt = (list, cur) => list.map(([v, l]) => `<option value="${esc(v)}" ${String(cur ?? "") === String(v) ? "selected" : ""}>${esc(l)}</option>`).join("");
    const tile = (label, n, note) => `<div class="stat"><div class="stat-label">${label}</div><div class="stat-value">${n}</div>${note ? `<small class="muted">${note}</small>` : ""}</div>`;
    return `<form id="dash-filter" class="card filters"><label>Position<select name="opening_id"><option value="">All positions</option>${opt(openings.map((o) => [o.id, o.title]), dashFilter.opening_id)}</select></label><label>Department<select name="department_id"><option value="">All departments</option>${opt(departments.map((x) => [x.id, x.name]), dashFilter.department_id)}</select></label><label>Job status<select name="status"><option value="">Any status</option>${opt(Object.entries(OPENING_STATUS), dashFilter.status)}</select></label><label>Applied from<input type="date" name="from" value="${esc(dashFilter.from || "")}"></label><label>Applied to<input type="date" name="to" value="${esc(dashFilter.to || "")}"></label><div class="actions"><button type="button" class="ghost" id="dash-clear">Clear filters</button></div></form>
    <div class="stats">${tile("Total applications", t.applications)}${tile("Under review", t.under_review, "Applied or screening")}${tile("Shortlisted", t.shortlisted, "In interviews")}${tile("Rejected", t.rejected, "Including withdrawn")}${tile("Selected", t.selected, "Offered or hired")}${tile("Total openings", t.openings, `${t.positions} ${t.positions === 1 ? "position" : "positions"}`)}</div>
    <div class="card"><h2>By job opening</h2>${
      d.openings.length
        ? `<div class="table-wrap"><table><thead><tr><th>Position</th><th>Department</th><th>Status</th><th>Positions</th><th>Applications</th><th>Under review</th><th>Shortlisted</th><th>Rejected</th><th>Selected</th></tr></thead><tbody>${d.openings
            .map(
              (o) =>
                `<tr><td>${esc(o.title)}<small>${esc(o.branch_name || "")}</small></td><td>${esc(o.department_name || "—")}</td><td><span class="pill ${o.status === "open" ? "" : "neutral"}">${OPENING_STATUS[o.status] ?? esc(o.status)}</span></td><td>${o.positions}</td><td>${o.applications}</td><td>${o.under_review}</td><td>${o.shortlisted}</td><td>${o.rejected}</td><td>${o.selected}${o.hired ? `<small>${o.hired} hired</small>` : ""}</td></tr>`,
            )
            .join("")}</tbody></table></div>`
        : empty("No job openings match", "Change the filters, or create an opening under Job openings.")
    }</div>`;
  }
  if (tab === "openings") {
    const [rows, summary] = await Promise.all([
      api("/admin/openings"),
      api("/admin/recruitment/summary"),
    ]);
    return `${requisitionsCard(rows)}${careersCard()}<div class="stats"><div class="stat"><div class="stat-label">Open positions</div><div class="stat-value">${summary.open_positions}</div></div>${["applied", "screening", "interview", "offer", "hired"].map((s) => `<div class="stat"><div class="stat-label">${STAGE[s]}</div><div class="stat-value">${summary.stages[s] ?? 0}</div></div>`).join("")}</div><div class="card"><div class="card-head"><div><h2>Job openings</h2></div><div class="actions"><button class="secondary" id="job-boards">Job boards</button> <button class="secondary" id="video-meet">Video interviews</button><button id="new-opening">New opening</button></div></div>${
      rows.length
        ? `<div class="table-wrap"><table><thead><tr><th>Title</th><th>Department</th><th>Positions</th><th>In process</th><th>Filled</th><th>Status</th><th></th></tr></thead><tbody>${rows.map((o) => `<tr><td>${esc(o.title)}<small>${esc(o.branch_name || "")}${o.hiring_manager_name ? ` · ${esc(o.hiring_manager_name)}` : ""}${o.recruiter_name ? ` · Recruiter: ${esc(o.recruiter_name)}` : ""}</small></td><td>${esc(o.department_name || "—")}</td><td>${o.positions}</td><td>${o.in_process}</td><td>${o.filled}</td><td><select data-opening-status="${o.id}" aria-label="Status of ${esc(o.title)}">${Object.entries(OPENING_STATUS).map(([v, l]) => `<option value="${v}" ${o.status === v ? "selected" : ""}>${l}</option>`).join("")}</select>${o.published ? ' <span class="pill">Public</span>' : ""}${o.approval_status === "pending_approval" ? ' <span class="pill neutral">Needs approval</span>' : ""}</td><td><button class="ghost" data-add-cand="${o.id}">Add candidate</button> <button class="ghost" data-opening-details="${o.id}">Details</button> <button class="ghost" data-posting="${o.id}">Posting text</button> <button class="ghost" data-apply-link="${o.id}" data-title="${esc(o.title)}" data-published="${o.published ? 1 : 0}" data-approved="${o.approval_status === "approved" ? 1 : 0}" data-status="${o.status}" data-closing="${esc(o.closing_date || "")}">Apply link</button> <button class="ghost" data-automation="${o.id}">Automation${o.auto_pipeline ? " ✓" : ""}</button> <button class="ghost danger" data-delete-opening="${o.id}" data-title="${esc(o.title)}">Delete</button>${o.published && o.status === "open" ? ` <button class="ghost" data-boards="${o.id}">Post to job boards</button>` : ""}</td></tr>`).join("")}</tbody></table></div>`
        : empty("No openings", "Create an opening, then add candidates to it.")
    }</div>`;
  }
  if (tab === "candidates") {
    const [rows, openings] = await Promise.all([
      api("/admin/candidates"),
      api("/admin/openings"),
    ]);
    hiringCache.openings = openings;
    return `<div class="card"><div class="card-head"><div><h2>Candidates</h2></div><button id="new-cand">Add candidate</button></div>${
      rows.length
        ? `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Phone</th><th>Email</th><th>Applied for</th><th>Department</th><th>Stage</th><th>Source</th><th>ATS score</th><th>Updated</th><th></th></tr></thead><tbody>${rows.map((c) => `<tr><td>${esc(c.name)}</td><td>${c.phone ? `<a href="tel:${esc(c.phone)}">${esc(c.phone)}</a>` : "—"}</td><td>${c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : "—"}</td><td>${esc(c.opening_title || "—")}</td><td>${esc(c.department_name || "—")}</td><td>${stagePill(c.stage)}</td><td>${esc(c.source || "—")}</td><td>${matchPill(c) || atsMissing(c)}</td><td>${fmtDate(c.updated_at.slice(0, 10))}</td><td><button class="secondary" data-cand="${c.id}">Open</button> <button class="ghost" data-edit-cand="${c.id}">Edit</button></td></tr>`).join("")}</tbody></table></div>`
        : empty("No candidates", "Add candidates as they apply.")
    }</div>`;
  }
  if (["board", "insights", "templates", "questions", "credit"].includes(tab))
    return await recruitTabHtml(tab);
  if (tab === "onboarding") {
    const [people, template, pipeline, probation] = await Promise.all([
      api("/admin/onboarding"),
      api("/admin/onboarding/template"),
      api("/admin/onboarding/joiners"),
      has("changes.manage") ? api("/admin/probation") : [],
    ]);
    const [owners, joiningDocs] = await Promise.all([
      api("/admin/onboarding/owners"),
      api("/admin/joining-documents"),
    ]);
    const spocs = await api("/admin/onboarding/spocs");
    return `${joiningSoonCard(pipeline.pending)}${readinessCard(pipeline.joined)}${probationCard(probation)}${spocCard(spocs)}${ownersCard(owners)}${joiningDocsCard(joiningDocs)}<div class="card"><h2>New joiners</h2>${
      people.length
        ? `<div class="table-wrap"><table><thead><tr><th>Employee</th><th>Joining</th><th>Progress</th><th>Overdue</th><th></th></tr></thead><tbody>${people.map((p) => `<tr><td>${esc(p.name)}<small>${esc(p.employee_code || "")}</small></td><td>${fmtDate(p.date_of_joining)}</td><td>${p.done || 0} of ${p.total}</td><td>${p.overdue ? `<span class="pill">${p.overdue}</span>` : "—"}</td><td><button class="secondary" data-onboard="${p.id}" data-name="${esc(p.name)}">Checklist</button></td></tr>`).join("")}</tbody></table></div>`
        : empty(
            "Nobody is onboarding",
            "A checklist is created when you hire a candidate.",
          )
    }</div><div class="card"><div class="card-head"><div><h2>Joining checklist</h2><p class="muted">The tasks created for every new joiner. ${template.length ? "Your company's own list is in use." : "The standard list is used until you set up your own."}</p></div><div class="actions">${template.length ? "" : '<button class="secondary" id="seed-template">Start from standard list</button>'}<button id="add-template">Add a task</button></div></div>${
      template.length
        ? `<div class="table-wrap"><table><thead><tr><th>Task</th><th>Who</th><th>Due after joining</th><th></th></tr></thead><tbody>${template.map((t) => `<tr><td>${esc(t.title)}</td><td>${OWNER[t.owner]}</td><td>${t.due_days} days</td><td><button class="ghost" data-del-template="${t.id}">Remove</button></td></tr>`).join("")}</tbody></table></div>`
        : ""
    }</div>`;
  }
  if (tab === "assets") {
    const rows = await api("/admin/assets");
    return `<div class="card"><div class="card-head"><div><h2>Company assets</h2><p class="muted">Laptops, phones, cards and other items issued to people.</p></div><button id="new-asset">Add an asset</button></div>${
      rows.length
        ? `<div class="table-wrap"><table><thead><tr><th>Asset</th><th>Tag</th><th>Status</th><th>With</th><th></th></tr></thead><tbody>${rows.map((a) => `<tr><td>${esc(a.name)}<small>${esc(a.category || "")}</small></td><td>${esc(a.tag)}</td><td><span class="pill ${a.status === "available" ? "" : "neutral"}">${esc(a.status)}</span></td><td>${esc(a.assigned_name || "—")}</td><td>${a.status === "available" ? `<button class="secondary" data-assign="${a.id}">Issue</button>` : a.status === "assigned" ? `<button class="secondary" data-return="${a.id}">Receive back</button>` : ""}</td></tr>`).join("")}</tbody></table></div>`
        : empty("No assets", "Add assets to track who has what.")
    }</div>`;
  }
  if (tab === "changes") return await changesHtml();
  if (tab === "chats") return await candidateChatsHtml();
  const rows = await api("/admin/exits");
  return `${await separationAdminHtml()}<div class="card"><div class="card-head"><div><h2>Exits</h2><p class="muted">Resignations and exits, with clearance and full and final settlement.</p></div><div class="actions"><button class="secondary" id="exit-settings">Settings</button><button id="new-exit">Start an exit</button></div></div>${
    rows.length
      ? `<div class="table-wrap"><table><thead><tr><th>Employee</th><th>Type</th><th>Notice given</th><th>Last day</th><th>Status</th><th></th></tr></thead><tbody>${rows.map((x) => `<tr><td>${esc(x.employee_name)}<small>${esc(x.employee_code || "")} · ${esc(x.department_name || "")}</small></td><td>${EXIT_KIND[x.kind]}</td><td>${fmtDate(x.notice_given_on)}</td><td>${x.last_working_day ? fmtDate(x.last_working_day) : "—"}</td><td><span class="pill ${["rejected", "withdrawn", "completed"].includes(x.status) ? "neutral" : ""}">${EXIT_STATUS[x.status]}</span></td><td><button class="secondary" data-exit="${x.id}">Open</button></td></tr>`).join("")}</tbody></table></div>`
      : empty(
          "No exits",
          "Resignations from employees and exits you start appear here.",
        )
  }</div>`;
}
const hiringCache = {};

// A search box above a table: rows that do not hold every word typed are hidden. It works
// on what is already on screen, so it answers as you type, and `store` keeps the words
// when the page redraws.
function tableSearch(card, store, placeholder) {
  const wrap = card?.querySelector(".table-wrap");
  if (!wrap) return;
  const rows = [...wrap.querySelectorAll("tbody tr")];
  const bar = document.createElement("div");
  bar.className = "pl-bar";
  bar.innerHTML = `<input type="search" class="pl-q" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}" autocomplete="off"><span class="muted pl-info" aria-live="polite"></span>`;
  wrap.before(bar);
  const input = bar.querySelector("input");
  const info = bar.querySelector(".pl-info");
  const text = rows.map((tr) => tr.textContent.toLowerCase());
  const apply = () => {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    store.q = input.value;
    let shown = 0;
    rows.forEach((tr, i) => {
      const hit = words.every((w) => text[i].includes(w));
      tr.hidden = !hit;
      if (hit) shown++;
    });
    info.textContent = words.length ? (shown ? `${shown} of ${rows.length}` : "No match") : `${rows.length} in all`;
  };
  input.value = store.q ?? "";
  input.oninput = apply;
  apply();
}
let candSearch = { q: "" };

async function hiringWire(tab) {
  const on = (s, fn) =>
    document.querySelector(s)?.addEventListener("click", fn);
  const each = (s, fn) =>
    document.querySelectorAll(s).forEach((b) => (b.onclick = () => fn(b)));
  if (["board", "insights", "templates", "questions", "credit"].includes(tab)) {
    await recruitWire(tab);
  } else if (tab === "dashboard") {
    const f = document.querySelector("#dash-filter");
    f.onchange = () => {
      dashFilter = Object.fromEntries([...new FormData(f)].filter(([, v]) => v));
      render();
    };
    on("#dash-clear", () => {
      dashFilter = {};
      render();
    });
  } else if (tab === "chats") {
    candidateChatsWire();
  } else if (tab === "openings") {
    recruitOpeningsWire();
    on("#new-opening", openingDialog);
    each("[data-delete-opening]", (b) =>
      busy(b, async () => {
        const id = b.dataset.deleteOpening;
        if (!confirm(`Delete the opening "${b.dataset.title}"? Its apply link stops working. This cannot be undone.`)) return;
        try {
          await api(`/admin/openings/${id}`, undefined, "DELETE");
        } catch (e) {
          if (e.code !== "opening_has_candidates") throw e;
          if (!confirm(`${e.message}\n\nDelete the opening and keep its candidates?`)) return;
          await api(`/admin/openings/${id}?candidates=keep`, undefined, "DELETE");
        }
        notice("Opening deleted.");
        render();
      }),
    );
    // Each job's status is set on its own: Open, On hold, Closed or Positions filled.
    document.querySelectorAll("[data-opening-status]").forEach(
      (s) =>
        (s.onchange = async () => {
          try {
            await withClosingDate((dated) =>
              withPostsReason((extra) => api(`/admin/openings/${s.dataset.openingStatus}`, { status: s.value, ...dated, ...extra }, "PATCH")),
            );
            notice(`Status: ${OPENING_STATUS[s.value]}.`);
          } catch (e) {
            notice(e.message, true);
          }
          render();
        }),
    );
    each("[data-add-cand]", (b) =>
      candidateDialogNew(Number(b.dataset.addCand)),
    );
    each("[data-automation]", (b) => automationDialog(Number(b.dataset.automation)));
    each("[data-boards]", (b) => busy(b, () => postToBoards(Number(b.dataset.boards))));
    on("#job-boards", () => jobBoardsDialog(activeCompany || me.company_id));
    on("#video-meet", videoMeetDialog);
  } else if (tab === "candidates") {
    tableSearch(document.querySelector("#content .card"), candSearch, "Search by name, phone, email, job, stage or source");
    on("#new-cand", () => candidateDialogNew(null));
    each("[data-cand]", (b) => candidateView(Number(b.dataset.cand)));
    each("[data-edit-cand]", (b) =>
      busy(b, async () => candidateEditDialog(await api(`/admin/candidates/${b.dataset.editCand}`), render)),
    );
    each("[data-ats-fix]", (b) => openingDetailsDialog(Number(b.dataset.atsFix)));
  } else if (tab === "onboarding") {
    on("#spoc-add", () =>
      dialog(
        "Add a contact for new joiners",
        `${input("area", "Department or area (HR, IT, Payroll…)", "", "required maxlength=80")}${input("name", "Name", "", "required maxlength=100")}${input("phone", "Phone", "", 'maxlength="20"')}${input("email", "Email", "", 'type="email"')}`,
        async (b) => {
          await api("/admin/onboarding/spocs", b);
          notice("Contact added.");
        },
      ),
    );
    each("[data-del-spoc]", (b) =>
      busy(b, async () => {
        await api(`/admin/onboarding/spocs/${b.dataset.delSpoc}`, undefined, "DELETE");
        render();
      }),
    );
    on("#appt-days", async () => {
      const d = await api("/admin/onboarding/spocs");
      dialog(
        "Appointment letter timing",
        `${input("days", "Days before the joining date (0 = only when HR sends it)", d.appointment_days_before, 'type="number" min="0" max="30" required')}<p class="muted full">Sent to the joiner's personal email once they have accepted the offer, with a link to accept it.</p>`,
        async (b) => {
          await api("/admin/onboarding/appointment-days", { days: Number(b.days) }, "PUT");
          notice("Saved.");
        },
      );
    });
    each("[data-pre-cand]", (b) => candidateView(Number(b.dataset.preCand)));
    onboardingPlusWire();
    probationWire();
    each("[data-onboard]", (b) =>
      onboardingDialog(Number(b.dataset.onboard), b.dataset.name),
    );
    on("#seed-template", async () => {
      await api("/admin/onboarding/template/seed-defaults", {});
      render();
    });
    on("#add-template", () =>
      dialog(
        "Add a checklist task",
        `${input("title", "Task", "", "required maxlength=120")}${sel("owner", "Who does it", Object.entries(OWNER))}${input("due_days", "Due after joining (days)", 0, 'type="number" min="0" max="365"')}`,
        async (b) => {
          await api("/admin/onboarding/template", {
            title: b.title,
            owner: b.owner,
            due_days: Number(b.due_days),
          });
          notice("Added.");
        },
      ),
    );
    each("[data-del-template]", async (b) => {
      await api(
        `/admin/onboarding/template/${b.dataset.delTemplate}`,
        undefined,
        "DELETE",
      );
      render();
    });
  } else if (tab === "assets") {
    on("#new-asset", () =>
      dialog(
        "Add an asset",
        `${input("name", "Name", "", "required maxlength=100")}${input("tag", "Asset tag", "", "required maxlength=40")}${input("category", "Category", "", "maxlength=40")}`,
        async (b) => {
          await api("/admin/assets", {
            name: b.name,
            tag: b.tag,
            category: b.category || undefined,
          });
          notice("Asset added.");
        },
      ),
    );
    each("[data-assign]", async (b) => {
      const people = await peopleList();
      dialog(
        "Issue asset",
        personSel("user_id", "Issue to", people),
        async (f) => {
          await api(`/admin/assets/${b.dataset.assign}/assign`, {
            user_id: Number(f.user_id),
          });
          notice("Issued.");
        },
      );
    });
    each("[data-return]", (b) =>
      busy(b, async () => {
        await api(`/admin/assets/${b.dataset.return}/return`, {});
        notice("Received back.");
        render();
      }),
    );
  } else if (tab === "changes") {
    changesWire();
  } else {
    on("#new-exit", startExitDialog);
    on("#exit-settings", exitSettingsDialog);
    each("[data-exit]", (b) => exitView(Number(b.dataset.exit)));
    separationAdminWire();
  }
}

async function openingDialog() {
  const [{ departments: deps, branches, designations: desigs }, people] =
    await Promise.all([api("/admin/org"), peopleList()]);
  dialog(
    "New opening",
    `${input("title", "Title", "", "required maxlength=100")}<label>Department<select name="department_id">${options(deps, null)}</select></label><label>Branch<select name="branch_id">${options(branches, null)}</select></label><label>Designation<select name="designation_id">${options(desigs, null)}</select></label>${input("positions", "Positions", 1, 'type="number" min="1" max="500"')}<label>Hiring manager<select name="hiring_manager_id">${options(people, null)}</select></label><label>Recruiter (credited with the hires)<select name="recruiter_id">${options(people, me.id)}</select></label>${sel("employment_type", "Employment type", Object.entries(EMPLOYMENT))}<label class="full">Job description (the ATS score compares resumes with this)<textarea name="description" rows="5" maxlength="4000" minlength="30" required placeholder="What the person will do, tools and knowledge needed"></textarea></label>${input("qualifications", "Qualification needed", "", 'maxlength=1000 placeholder="e.g. B.Com graduate"')}${input("min_experience_years", "Minimum experience (years)", "", 'type="number" min="0" max="60" step="0.5"')}<label class="full">Skills needed, separated by commas<input name="skills" maxlength="600" placeholder="e.g. Tally, GST, Excel"></label>${input("closing_date", "Last date to apply", "", 'type="date"')}<label class="check full"><input type="checkbox" name="published" checked> Create a public apply link (show on the careers page)</label>`,
    async (b) => {
      const body = {
        title: b.title,
        positions: Number(b.positions),
        employment_type: b.employment_type,
        description: b.description || undefined,
      };
      for (const k of [
        "department_id",
        "branch_id",
        "designation_id",
        "hiring_manager_id",
        "recruiter_id",
      ])
        if (b[k]) body[k] = Number(b[k]);
      if (b.qualifications) body.qualifications = b.qualifications;
      if (b.min_experience_years !== "") body.min_experience_years = Number(b.min_experience_years);
      if (b.skills) body.skills = b.skills;
      if (b.closing_date) body.closing_date = b.closing_date;
      body.published = "published" in b;
      const r = await withPostsReason((extra) => api("/admin/openings", { ...body, ...extra }));
      notice("Opening created.");
      if (body.published && r?.id) setTimeout(() => applyLinkDialog(r.id, b.title), 0);
    },
  );
}
async function candidateDialogNew(openingId) {
  const openings = (await api("/admin/openings")).filter(
    (o) => o.status === "open",
  );
  dialog(
    "Add a candidate",
    `${input("name", "Name", "", "required maxlength=100")}${input("email", "Email", "", 'type="email"')}${input("phone", "Phone")}<label>Opening<select name="opening_id"><option value="">— None —</option>${openings.map((o) => `<option value="${o.id}" ${o.id === openingId ? "selected" : ""}>${esc(o.title)}</option>`).join("")}</select></label>${input("source", "Source (referral, portal…)")}${input("expected_ctc", "Expected pay (₹ a year)", "", 'type="number" min="0"')}${input("notice_days", "Notice period (days)", "", 'type="number" min="0" max="365"')}<label class="full">Resume file you already have (PDF, Word or a photo, up to 3 MB)<input type="file" name="resume_file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"></label>${input("resume_url", "Resume link")}${input("qualification", "Qualification")}${input("experience_years", "Experience (years)", "", 'type="number" min="0" step="0.5"')}<label class="full">Skills, separated by commas<input name="skills" maxlength="600"></label><label class="full">Notes<input name="notes" maxlength="2000"></label><label class="check full"><input type="checkbox" name="approach"> <span>We are approaching this person: they have not applied<small>Their profile matches the opening. No "application received" email is sent${has("candidatechat.use") ? ", and a chat opens next with a ready approach message you can change and send" : ""}.</small></span></label>`,
    async (b) => {
      const body = {};
      const approach = b.approach === "on";
      delete b.approach;
      delete b.resume_file;
      const file = document.querySelector("dialog input[name=resume_file]").files[0];
      if (file) {
        const ext = file.name.split(".").pop().toLowerCase();
        if (!RESUME_MIME[ext]) throw new Error("Use a PDF, Word file or a photo for the resume.");
        if (file.size > 3 * 1024 * 1024) throw new Error("The resume is larger than 3 MB.");
        body.resume = { name: file.name, mime: RESUME_MIME[ext], data: await toB64(file) };
      }
      if (approach) body.approach = true;
      for (const [k, v] of Object.entries(b))
        if (v !== "")
          body[k] = [
            "opening_id",
            "expected_ctc",
            "notice_days",
            "experience_years",
          ].includes(k)
            ? Number(v)
            : v;
      const r = await api("/admin/candidates", body);
      const chatNote = r.chat_id ? " Their email includes a private chat link: the chat is under Hiring → Candidate chats." : "";
      notice((r.reading ? "Candidate added. The resume is a photo or scan: it is being read and the match score will update in a minute." : "Candidate added.") + chatNote);
      // Approaching someone: go straight on to the chat, with the approach message ready.
      if (approach && has("candidatechat.use") && body.email)
        setTimeout(async () => {
          const c = await api(`/admin/candidates/${r.id}`);
          newCandidateChatDialog(c, { starter: "approach" });
        }, 0);
    },
  );
}

// Correct a candidate's details after they were added: a typing mistake in the email, a new
// phone number, the right opening. Only what HR changes is saved; the history notes what changed.
async function candidateEditDialog(c, after) {
  const openings = (await api("/admin/openings")).filter(
    (o) => o.status === "open" || o.id === c.opening_id,
  );
  const v = (x) => (x == null ? "" : x);
  dialog(
    `Edit ${c.name}`,
    `${input("name", "Name", c.name, "required maxlength=100")}${input("email", "Email", v(c.email), 'type="email"')}${input("phone", "Phone", v(c.phone))}<label>Opening<select name="opening_id"><option value="">— None —</option>${openings.map((o) => `<option value="${o.id}" ${o.id === c.opening_id ? "selected" : ""}>${esc(o.title)}${o.status === "open" ? "" : " (closed)"}</option>`).join("")}</select></label>${input("source", "Source (referral, portal…)", v(c.source))}${input("expected_ctc", "Expected pay (₹ a year)", v(c.expected_ctc), 'type="number" min="0"')}${input("notice_days", "Notice period (days)", v(c.notice_days), 'type="number" min="0" max="365"')}${input("location", "City", v(c.location))}${input("resume_url", "Resume link", v(c.resume_url))}${input("qualification", "Qualification", v(c.qualification))}${input("experience_years", "Experience (years)", v(c.experience_years), 'type="number" min="0" step="0.5"')}<label class="full">Skills, separated by commas<input name="skills" value="${esc(JSON.parse(c.skills || "[]").join(", "))}" maxlength="600"></label><label class="full">Notes<input name="notes" value="${esc(v(c.notes))}" maxlength="2000"></label><p class="muted full">A changed email does not send anything on its own. To give the candidate their chat link at the new address, open the chat and choose Email the link again.</p>`,
    async (b) => {
      const body = {};
      for (const [k, val] of Object.entries(b))
        body[k] = ["opening_id", "expected_ctc", "notice_days", "experience_years"].includes(k)
          ? val === "" ? null : Number(val)
          : val;
      const r = await api(`/admin/candidates/${c.id}`, body, "PATCH");
      notice(r.changed?.length ? `Saved. Changed: ${r.changed.join(", ")}.` : "Nothing was changed.");
      await after?.();
    },
  );
}

// Ex-employee check: who they matched, how they left, and the HR decision so far.
const EXIT_KIND_SHORT = { resignation: "Resigned", termination: "Terminated", retirement: "Retired", end_of_contract: "Contract ended", other: "Left" };
function exEmployeeHtml(x) {
  if (!x || (!x.matches.length && !x.status)) return "";
  const m = x.matches[0];
  const who = m
    ? `<strong>${esc(m.name)}</strong>${m.employee_code ? ` (${esc(m.employee_code)})` : ""} · ${EXIT_KIND_SHORT[m.exit_kind] || "Left"}${m.left ? ` ${fmtDate(m.left)}` : ""}${m.reason ? ` · ${esc(m.reason)}` : ""}${m.would_rejoin == null ? "" : m.would_rejoin ? " · said they would rejoin" : " · said they would not rejoin"} <small>(matched on ${esc(m.matched_on.join(", "))})</small>${x.matches.length > 1 ? ` <small>and ${x.matches.length - 1} more</small>` : ""}`
    : "";
  if (x.status === "hold")
    return `<div class="callout warn"><strong>On hold: ex-employee</strong><p>${who}</p><p class="muted">Check their old records, then accept to continue hiring or reject to close the profile.</p><div class="actions"><button id="rehire-accept">Accept</button> <button class="ghost" id="rehire-reject">Reject</button></div></div>`;
  if (x.status === "rejected") return `<p><span class="pill danger">Ex-employee: rejected</span> ${who}</p>`;
  if (x.status) return `<p><span class="pill">Ex-employee: rehire ${x.status === "accepted" ? "accepted" : "confirmed"}</span> ${who}</p>`;
  return `<div class="callout warn"><strong>This is an ex-employee</strong><p>${who}</p></div>`;
}
function exEmployeePop(id, x, reopen) {
  const host = document.querySelector("dialog[open]");
  if (!host || !x.matches.length || x.status) return;
  const m = x.matches[0];
  const pop = document.createElement("div");
  pop.className = "rehire-pop";
  pop.setAttribute("role", "alertdialog");
  pop.innerHTML = `<div class="rehire-box"><h2>Ex-employee</h2><p><strong>${esc(m.name)}</strong>${m.employee_code ? ` (${esc(m.employee_code)})` : ""} worked here${m.joined ? ` from ${fmtDate(m.joined)}` : ""}${m.left ? ` to ${fmtDate(m.left)}` : ""}${m.exit_kind ? ` · ${EXIT_KIND_SHORT[m.exit_kind]}` : ""}.</p><p class="muted">Matched on ${esc(m.matched_on.join(", "))}. Check your records. Continue with this candidate?</p><div class="actions"><button id="rehire-yes">Yes, continue</button> <button class="secondary" id="rehire-no">No, put on hold</button></div></div>`;
  host.append(pop);
  const decide = (decision) => async () => {
    try {
      await api(`/admin/candidates/${id}/ex-employee`, { decision });
      notice(decision === "continue" ? "Noted. You can carry on." : "Profile put on hold.");
      pop.remove();
      await reopen();
      render();
    } catch (e) {
      notice(e.message, true);
    }
  };
  pop.querySelector("#rehire-yes").onclick = decide("continue");
  pop.querySelector("#rehire-no").onclick = decide("hold");
}
async function candidateView(id) {
  const c = await api(`/admin/candidates/${id}`);
  const ex = c.user_id ? null : await api(`/admin/candidates/${id}/ex-employee`).catch(() => null);
  const live = ["applied", "screening", "interview", "offer"].includes(c.stage);
  const offer = c.offers.find((o) =>
    ["draft", "sent", "accepted"].includes(o.status),
  );
  const files = await api(`/admin/candidates/${id}/files`);
  const credit = has("credit.manage")
    ? await api(`/admin/candidates/${id}/credit`)
    : null;
  const pre =
    !c.user_id && c.offers.some((o) => ["sent", "accepted"].includes(o.status))
      ? await api(`/admin/candidates/${id}/preboarding`)
      : null;
  const html = `<p class="muted">${esc(c.email || "")} ${esc(c.phone || "")} · ${esc(c.opening_title || "No opening")} · ${stagePill(c.stage)}${c.user_id ? " · now an employee" : ""}</p>${exEmployeeHtml(ex)}${c.match_detail ? atsHtml(c.match_score, c.match_detail, c.opening_min_score) : matchPill(c)}<div id="ai-panel"></div>${c.team_view ? `<p><span class="pill ${c.team_view === "shortlist" ? "" : "neutral"}">Team view: ${esc({ shortlist: "Shortlist", hold: "Keep on hold", not_suitable: "Not suitable" }[c.team_view])}</span>${c.team_view_note ? ` <small>${esc(c.team_view_note)}</small>` : ""}</p>` : ""} ${c.qualification ? `<small>${esc(c.qualification)}</small>` : ""} ${c.experience_years != null ? `<small>${c.experience_years} yrs experience</small>` : ""}${JSON.parse(c.skills || "[]").length ? `<p><strong>Skills:</strong> ${JSON.parse(c.skills).map(esc).join(", ")}</p>` : ""}${files.map((f) => `<button class="ghost" data-cfile="${f.id}">View ${esc(f.name)}</button>`).join(" ")} <button class="ghost" id="edit-cand">Edit details</button> <button class="ghost" id="edit-skills">Edit skills</button>${c.notes ? `<p>${esc(c.notes)}</p>` : ""}${c.resume_url ? `<p><a href="${esc(c.resume_url)}" target="_blank" rel="noopener noreferrer">Resume</a></p>` : ""}
    ${
      live
        ? `<div class="actions spaced">${["applied", "screening", "interview"]
            .filter((s) => s !== c.stage)
            .map(
              (s) =>
                `<button class="secondary" data-move="${s}">Move to ${STAGE[s]}</button>`,
            )
            .join(
              "",
            )}<button class="secondary" id="sched">Schedule interview</button>${offer ? "" : '<button class="secondary" id="new-offer">Make an offer</button>'}<button class="ghost" id="reject">Reject</button></div>`
        : ""
    }
    <h3>Interviews</h3>${c.interviews.length ? '<div class="actions"><button class="ghost" id="scorecard">Timeline and scorecard</button></div>' : ""}${c.interviews.length ? c.interviews.map((i) => `<div class="activity"><strong>${esc(i.round_name)}</strong> · ${esc(i.interviewer_name)} · ${new Date(i.scheduled_at).toLocaleString("en-IN")} · ${esc(i.status)}${i.rating ? `<br><small>${i.rating}/5 · ${REC[i.recommendation]} · ${esc(i.feedback || "")}</small>` : ""}${i.status === "scheduled" && (i.meeting_url || /^https?:\/\//.test(i.location || "")) ? ` <a class="button ghost" target="_blank" rel="noopener" href="${esc(i.meeting_url || i.location)}">Join</a>` : ""}${i.status === "scheduled" ? ` <button class="ghost" data-move-iv="${i.id}" data-at="${esc(i.scheduled_at)}">Move</button> <button class="ghost" data-cancel-iv="${i.id}">Cancel</button>` : ""}</div>`).join("") : '<p class="muted">None yet.</p>'}
    <h3>Offers</h3>${c.offers.length ? c.offers.map((o) => `<div class="activity"><strong>${esc(o.designation)}</strong> · ${o.monthly_gross === null ? "Pay visible to payroll" : `${inr(o.monthly_gross)} a month`} · joins ${fmtDate(o.joining_date)} · ${OFFER_STATUS[o.status]}<br>${o.status === "draft" ? `<button class="ghost" data-offer="${o.id}" data-st="sent">Mark as sent</button>` : ""}${o.status === "sent" ? `<button class="ghost" data-offer="${o.id}" data-st="accepted">Accepted</button><button class="ghost" data-offer="${o.id}" data-st="declined">Declined</button>` : ""}${["draft", "sent", "accepted"].includes(o.status) && !c.user_id ? `<button class="ghost" data-offer="${o.id}" data-st="withdrawn">Withdraw</button>` : ""} ${o.monthly_gross === null ? "" : `<a class="button secondary" href="/letter.html?type=offer&id=${o.id}" target="_blank" rel="noopener">Offer letter</a>`}</div>`).join("") : '<p class="muted">None yet.</p>'}
    ${pre ? preboardingPanel(pre) : ""}${credit && !c.user_id ? creditPanelHtml(credit) : ""}
    ${offer?.status === "accepted" && !c.user_id ? '<div class="actions spaced"><button id="hire">Hire and create the employee</button></div>' : ""}
    <h3>History</h3>${c.events.map((e) => `<div class="activity"><small>${time(e.created_at)} · ${esc(e.kind.replaceAll("_", " "))}${e.detail ? ` · ${esc(e.detail)}` : ""}${e.actor_name ? ` · ${esc(e.actor_name)}` : ""}</small></div>`).join("")}`;
  viewDialog(c.name, html + (await candidateChatsFor(id)));
  candidateChatsForWire(c);
  const reopen = () => candidateView(id);
  if (c.opening_id && !c.user_id) aiCandidatePanel(id, reopen).catch(() => {});
  if (ex) {
    exEmployeePop(id, ex, reopen);
    for (const [sel, decision] of [["#rehire-accept", "accept"], ["#rehire-reject", "reject"]])
      document.querySelector(`dialog ${sel}`)?.addEventListener("click", async () => {
        if (decision === "reject" && !confirm("Reject this profile? It will be closed.")) return;
        try {
          await api(`/admin/candidates/${id}/ex-employee`, { decision });
          notice(decision === "accept" ? "Accepted. Hiring can continue." : "Profile rejected.");
          await reopen();
          render();
        } catch (e) {
          notice(e.message, true);
        }
      });
  }
  const on = (s, fn) =>
    document.querySelector(`dialog ${s}`)?.addEventListener("click", fn);
  document.querySelectorAll("dialog [data-move]").forEach(
    (b) =>
      (b.onclick = () =>
        busy(b, async () => {
          await api(`/admin/candidates/${id}/stage`, { stage: b.dataset.move });
          await reopen();
          render();
        })),
  );
  document.querySelectorAll("dialog [data-cancel-iv]").forEach(
    (b) =>
      (b.onclick = () =>
        busy(b, async () => {
          if (!confirm("Cancel this interview round? The candidate, the panel, the hiring manager and HR are told, and the meeting is removed from calendars.")) return;
          const r = await api(
            `/admin/interviews/${b.dataset.cancelIv}`,
            { status: "cancelled" },
            "PATCH",
          );
          notice(r.meeting_problem || "Cancelled. Everyone involved has been told.", Boolean(r.meeting_problem));
          await reopen();
        })),
  );
  document.querySelectorAll("dialog [data-move-iv]").forEach(
    (b) =>
      (b.onclick = () => {
        const local = (iso) => {
          const d = new Date(iso);
          return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
        };
        dialog(
          "Move the interview",
          `${input("scheduled_at", "New date and time", local(b.dataset.at), 'type="datetime-local" required')}<p class="muted full">The whole panel round moves. The candidate, the panel, the hiring manager and HR get the new time and an updated calendar invite. A Google Meet link stays the same.</p>`,
          async (f) => {
            const r = await api(`/admin/interviews/${b.dataset.moveIv}`, { scheduled_at: new Date(f.scheduled_at).toISOString() }, "PATCH");
            notice(r.meeting_problem || "Moved. Everyone involved has the new time.", Boolean(r.meeting_problem));
            await reopen();
          },
        );
      }),
  );
  document.querySelectorAll("dialog [data-offer]").forEach(
    (b) =>
      (b.onclick = () =>
        busy(b, async () => {
          await api(`/admin/offers/${b.dataset.offer}/status`, {
            status: b.dataset.st,
          });
          await reopen();
          render();
        })),
  );
  wirePreboarding(id, pre, reopen);
  wireCredit(id, credit, reopen);
  document
    .querySelectorAll("dialog [data-cfile]")
    .forEach(
      (b) =>
        (b.onclick = () =>
          openFile(`/api/admin/candidate-files/${b.dataset.cfile}`)),
    );
  on("#edit-cand", () => candidateEditDialog(c, async () => { await reopen(); render(); }));
  on("#edit-skills", () =>
    dialog(
      "Skills and experience",
      `<label class="full">Skills, separated by commas<input name="skills" value="${esc(JSON.parse(c.skills || "[]").join(", "))}" maxlength="600"></label>${input("experience_years", "Experience (years)", c.experience_years ?? "", 'type="number" min="0" step="0.5"')}${input("qualification", "Qualification", c.qualification || "")}`,
      async (f) => {
        const r = await api(`/admin/candidates/${id}/rescore`, {
          skills: f.skills,
          experience_years:
            f.experience_years === "" ? null : Number(f.experience_years),
          qualification: f.qualification,
        });
        notice(
          r.match_score == null ? "Saved." : `Saved. Match ${r.match_score}%.`,
        );
      },
    ),
  );
  on("#reject", () =>
    dialog(
      "Close this candidate",
      `${sel("stage", "Outcome", [
        ["rejected", "Rejected"],
        ["withdrawn", "Withdrew"],
      ])}<label class="full">Reason<input name="reason" maxlength="300" required></label>`,
      async (b) => {
        await api(`/admin/candidates/${id}/stage`, b);
        notice("Updated.");
      },
    ),
  );
  on("#sched", () => interviewScheduleDialog(id, reopen));
  on("#scorecard", () => scorecardDialog(id));
  on("#new-offer", () =>
    dialog(
      "Make an offer",
      `${input("designation", "Designation", "", "required maxlength=100")}${input("monthly_gross", "Monthly gross (₹)", "", 'type="number" min="1" required')}${input("joining_date", "Joining date", "", 'type="date" required')}${input("valid_until", "Offer valid until", "", 'type="date"')}${input("probation_months", "Probation (months)", 6, 'type="number" min="0" max="24"')}<label class="full">Monthly salary breakup, one per line like <em>Basic: 24000</em> (leave empty for the standard split)<textarea name="breakup" rows="4"></textarea></label><label class="full">Note for the letter<input name="note" maxlength="1000"></label>`,
      async (b) => {
        await api(`/admin/candidates/${id}/offers`, {
          probation_months: Number(b.probation_months),
          breakup: b.breakup.trim()
            ? b.breakup
                .trim()
                .split("\n")
                .map((l) => {
                  const [name, amount] = l.split(":");
                  return {
                    name: (name || "").trim(),
                    monthly: Number((amount || "").replace(/[^0-9.]/g, "")),
                  };
                })
            : undefined,
          designation: b.designation,
          monthly_gross: Number(b.monthly_gross),
          joining_date: b.joining_date,
          valid_until: b.valid_until || undefined,
          note: b.note || undefined,
        });
        notice("Offer created. Open the letter to print it.");
        await reopen();
      },
    ),
  );
  on("#hire", async () => {
    const [org, people, next] = await Promise.all([
      api("/admin/org"),
      peopleList(),
      api("/admin/employees/next-code").catch(() => ({ employee_code: "" })),
    ]);
    const { departments: deps, branches, designations: desigs, workplaces: sites } = org;
    dialog(
      "Hire " + c.name,
      `${input("employee_code", "Employee code", next.employee_code || "", 'maxlength="30" required')}<p class="full muted">The next code in your series is filled in; change it if needed.</p>${input("email", "Login email", c.email || "", 'type="email" required')}${input("password", "Temporary password", "", 'type="password" minlength="10" required')}<label>Workplace (for punching)<select name="workplace_id">${options(sites, null)}</select></label><label>Department<select name="department_id">${options(deps, null)}</select></label><label>Branch<select name="branch_id">${options(branches, null)}</select></label><label>Designation<select name="designation_id">${options(desigs, null)}</select></label><label>Grade<select name="grade_id">${options(org.grades || [], null)}</select></label><label>Reporting manager<select name="manager_id">${options(people, null)}</select></label><label>Onboarding buddy<select name="buddy_id">${options(people, null)}</select></label><label class="full">Workstation details for the welcome email (desk, laptop…)<input name="workstation" maxlength="300"></label><label class="check full"><input type="checkbox" name="send_welcome" checked> Email a welcome message with the login details to the candidate</label><label class="full">Credit check override note (only if a high-risk result is accepted)<input name="credit_override_note" maxlength="300"></label>${sel(
        "gender",
        "Gender",
        [
          ["", "—"],
          ["male", "Male"],
          ["female", "Female"],
          ["other", "Other"],
        ],
      )}`,
      async (b) => {
        const body = { email: b.email, password: b.password, employee_code: b.employee_code.trim() };
        for (const k of [
          "workplace_id",
          "department_id",
          "branch_id",
          "designation_id",
          "grade_id",
          "manager_id",
          "buddy_id",
        ])
          if (b[k]) body[k] = Number(b[k]);
        if (b.gender) body.gender = b.gender;
        if (b.credit_override_note)
          body.credit_override_note = b.credit_override_note;
        if (b.workstation) body.workstation = b.workstation;
        body.send_welcome = "send_welcome" in b;
        const hired = await api(`/admin/candidates/${id}/hire`, body);
        notice(
          `Hired as ${hired.employee_code}. The onboarding checklist has been created; set their salary under Payroll.${hired.warning ? ` ${hired.warning}` : ""}`,
          Boolean(hired.warning),
        );
      },
    );
    // The designation's grades first, with a note when the grade does not fit.
    dgWireEmployeeForm(org);
  });
}

// ---- pre-boarding, joiners and probation --------------------------------------------------
const PRE_STATUS = {
  invited: "Invited",
  in_progress: "Filling in",
  submitted: "Submitted — review",
  verified: "Verified",
  changes_requested: "Changes requested",
};
async function openFile(url) {
  const res = await fetch(url, {
    headers: activeCompany ? { "X-Company-Id": String(activeCompany) } : {},
  });
  if (!res.ok)
    return notice(
      (await res.json()).error || "Could not open the document.",
      true,
    );
  const blobUrl = URL.createObjectURL(await res.blob());
  window.open(blobUrl, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
}
function joiningSoonCard(rows) {
  return `<div class="card"><div class="card-head"><div><h2>Joining soon</h2><p class="muted">Candidates with an offer out, and how complete their onboarding is (every mandatory step). Follow up with anyone below 100% before their joining date.</p></div></div>${
    rows.length
      ? `<div class="table-wrap"><table><thead><tr><th>Candidate</th><th>Complete</th><th>Joining</th><th>Offer</th><th>Joining details</th><th>Documents</th><th>Policies</th><th>Credit</th><th></th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r.name)}<small>${esc(r.designation)}</small></td><td><strong>${r.percent ?? 0}%</strong><progress class="pct-bar" value="${r.percent ?? 0}" max="100" aria-label="Onboarding complete">${r.percent ?? 0}%</progress>${r.missing?.length ? `<small>Missing: ${esc(r.missing.join(", "))}</small>` : ""}${r.appointment_sent ? `<small>Appointment letter: ${r.appointment_accepted ? "accepted" : "not accepted yet"}</small>` : ""}</td><td>${fmtDate(r.joining_date)}</td><td><span class="pill ${r.offer_status === "accepted" ? "" : "neutral"}">${OFFER_STATUS[r.offer_status]}</span></td><td>${r.preboarding_status ? `<span class="pill ${r.preboarding_status === "verified" ? "" : "neutral"}">${PRE_STATUS[r.preboarding_status]}</span>` : '<span class="muted">Not invited</span>'}</td><td>${r.docs ? `${r.docs_verified} of ${r.docs} verified` : "—"}</td><td>${r.agreements_required ? `${r.agreements_signed} of ${r.agreements_required} signed` : "—"}</td><td>${r.credit_risk ? `<span class="pill ${RISK_PILL[r.credit_risk]}">${{ low: "Low", medium: "Medium", high: "High" }[r.credit_risk]} risk</span>` : r.credit_consent ? "Consent given" : "—"}</td><td><button class="secondary" data-pre-cand="${r.candidate_id}">Open</button></td></tr>`).join("")}</tbody></table></div>`
      : empty("Nobody waiting to join", "Offers that are sent appear here.")
  }</div>`;
}
// Department contacts for new joiners, sent with the welcome mail on their joining day.
function spocCard(d) {
  return `<div class="card"><div class="card-head"><div><h2>Joining day: welcome mail and contacts (SPoCs)</h2><p class="muted">Every new joiner gets a welcome mail on their joining day (from 9 am) with this list, so they know whom to ask. The appointment letter goes out ${d.appointment_days_before ? `<strong>${d.appointment_days_before} days</strong> before joining` : "<strong>only when you send it</strong>"}; joiners must accept it before their first-day steps.</p></div><div class="actions"><button class="secondary" id="spoc-add">Add contact</button><button class="ghost" id="appt-days">Appointment letter timing</button></div></div>${
    d.spocs.length
      ? `<div class="table-wrap"><table><thead><tr><th>Department or area</th><th>Name</th><th>Phone</th><th>Email</th><th></th></tr></thead><tbody>${d.spocs.map((x) => `<tr><td>${esc(x.area)}</td><td>${esc(x.name)}</td><td>${esc(x.phone || "")}</td><td>${esc(x.email || "")}</td><td><button class="ghost" data-del-spoc="${x.id}">Remove</button></td></tr>`).join("")}</tbody></table></div>`
      : empty("No contacts yet", "Add one contact per department: HR, IT, payroll, admin and so on.")
  }</div>`;
}
function probationCard(rows) {
  if (!has("changes.manage")) return "";
  return `<div class="card"><div class="card-head"><div><h2>Probation reviews</h2><p class="muted">Due within 45 days or overdue. Confirming records a confirmation and ends probation.</p></div></div>${
    rows.length
      ? `<div class="table-wrap"><table><thead><tr><th>Employee</th><th>Manager</th><th>Probation ends</th><th></th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r.name)}<small>${esc(r.employee_code || "")} · joined ${fmtDate(r.date_of_joining)}</small>${lateTrainingNote(r.overdue_training)}</td><td>${esc(r.manager_name || "—")}</td><td>${fmtDate(r.probation_end_date)} ${r.overdue ? '<span class="pill">Overdue</span>' : ""}</td><td><button class="secondary" data-confirm="${r.user_id}">Confirm</button> <button class="ghost" data-extend="${r.user_id}" data-name="${esc(r.name)}">Extend</button></td></tr>`).join("")}</tbody></table></div>`
      : empty("No reviews due", "Nobody's probation ends in the next 45 days.")
  }</div>`;
}
function probationWire() {
  document.querySelectorAll("[data-confirm]").forEach(
    (b) =>
      (b.onclick = () =>
        busy(b, async () => {
          const ch = await api("/admin/changes", {
            user_id: Number(b.dataset.confirm),
            kind: "confirmation",
            effective_date: today(),
          });
          await api(`/admin/changes/${ch.id}/apply`, {});
          notice("Confirmed. The employee has been told.");
          render();
        })),
  );
  document.querySelectorAll("[data-extend]").forEach(
    (b) =>
      (b.onclick = () =>
        dialog(
          `Extend probation · ${b.dataset.name}`,
          sel(
            "extend_months",
            "Extend by",
            [1, 2, 3, 6].map((m) => [m, `${m} month${m > 1 ? "s" : ""}`]),
          ),
          async (f) => {
            await api(`/admin/employees/${b.dataset.extend}/probation`, {
              extend_months: Number(f.extend_months),
            });
            notice("Probation extended and the employee told.");
          },
        )),
  );
}
// Document types for joining papers (the employee documents page uses the same keys).
const PRE_KIND = {
  id_proof: "ID proof", address_proof: "Address proof", pan: "PAN card", education: "Education",
  experience: "Experience / salary slips", bank: "Bank proof", medical: "Medical", form16: "Form 16",
  photo: "Photograph", esi_card: "ESI card", hr_document: "HR document", other: "Other",
};
// One PDF with all the joiner's documents: the server cuts it into files by type.
const BUNDLE_BUTTON = '<button class="secondary" id="pre-bundle">Upload all documents as one PDF</button>';
function bundlesHtml(pre) {
  if (!pre.bundles?.length) return "";
  return `<div class="activity">${pre.bundles
    .map(
      (b) =>
        `<div><strong>${esc(b.name)}</strong> · ${
          b.status === "sorting"
            ? '<span class="pill neutral" id="pre-sorting">Sorting the pages…</span>'
            : b.status === "failed"
              ? `<span class="pill danger">Could not sort</span> <small>${esc(b.error || "")}</small>`
              : `<span class="pill">Sorted</span> <small>${b.pages} pages</small>`
        } <button class="ghost" data-pre-bundle="${b.id}">View original</button></div>`,
    )
    .join("")}</div>`;
}
function preboardingPanel(pre) {
  if (!pre.invited)
    return `<h3>Joining portal</h3><p class="muted">Send the candidate a private link to accept the offer, fill in their details and upload documents before day one. If they sent all their documents as one PDF, upload it here: each document is found and filed under its own type.</p><div class="actions spaced"><button class="secondary" id="pre-invite">Invite to the joining portal</button>${BUNDLE_BUTTON}</div>`;
  const f = pre.form;
  const rows = [
    ["Date of birth", f.date_of_birth && fmtDate(f.date_of_birth)],
    ["Gender", f.gender],
    ["Address", f.address],
    [
      "Emergency contact",
      f.emergency_name &&
        `${f.emergency_name} · ${f.emergency_phone || ""} ${f.emergency_relation ? `(${f.emergency_relation})` : ""}`,
    ],
    ["Relatives in the company", f.relatives_declared === "no" ? "None" : f.relatives_declared === "yes" ? (f.relatives ?? []).map((r) => `${r.name} (${r.relation}${r.employee_code ? `, ${r.employee_code}` : ""}${r.department ? `, ${r.department}` : ""})`).join("; ") || "Yes (details missing)" : ""],
    ["Experience", f.has_experience === "no" ? "Fresher" : f.has_experience === "yes" ? (f.employment ?? []).map((r) => `${r.employer}${r.role ? `, ${r.role}` : ""}`).join("; ") : ""],
    ["PAN", pre.sensitive.pan],
    ["UAN", pre.sensitive.uan],
    [
      "Bank",
      pre.sensitive.bank_account &&
        `${pre.sensitive.bank_name || ""} ${pre.sensitive.bank_account} · ${pre.sensitive.ifsc || ""}`,
    ],
  ].filter(([, v]) => v);
  const pr = pre.progress;
  const appt = pre.appointment ?? {};
  return `<h3>Joining portal</h3>${pr ? `<p><strong>${pr.percent}% complete</strong></p><progress class="pct-bar wide" value="${pr.percent}" max="100" aria-label="Onboarding complete">${pr.percent}%</progress>${pr.missing.length ? `<p class="muted">Missing: ${esc(pr.missing.join(", "))}</p>` : ""}` : ""}<p>Appointment letter: ${appt.accepted_at ? `<span class="pill">Accepted ${fmtDate(appt.accepted_at.slice(0, 10))}</span>` : appt.sent_at ? '<span class="pill neutral">Sent, not accepted yet</span>' : '<span class="pill neutral">Not sent yet</span> <small class="muted">It goes out by itself before the joining date</small>'} ${appt.accepted_at ? "" : `<button class="ghost" id="appt-send">${appt.sent_at ? "Send again" : "Send now"}</button>`}</p><p><span class="pill ${pre.status === "verified" ? "" : "neutral"}">${PRE_STATUS[pre.status]}</span> <small class="muted">${pre.last_opened_at ? `Last opened ${time(pre.last_opened_at)}` : "Not opened yet"} · link ${pre.expired ? "expired" : `valid to ${fmtDate(pre.expires_at.slice(0, 10))}`}</small></p>${pre.hr_note ? `<p class="muted">Sent back: ${esc(pre.hr_note)}</p>` : ""}${rows.map(([k, v]) => `<div class="activity"><small>${k}</small><br>${esc(v)}</div>`).join("")}${
    pre.documents.length
      ? `<div class="table-wrap"><table><thead><tr><th>Document</th><th>Type</th><th>Status</th><th></th></tr></thead><tbody>${pre.documents.map((d) => `<tr><td>${esc(d.name)}${d.pages ? `<small>${/[–,]/.test(d.pages) ? "Pages" : "Page"} ${esc(d.pages)} of the combined PDF${d.sorted_by === "auto" ? " · sorted automatically" : ""}</small>` : ""}${d.sort_note ? `<small class="warn-text">${esc(d.sort_note)}</small>` : ""}</td><td><select data-pre-kind="${d.id}" data-unnamed="${d.name.startsWith("Not recognised") ? 1 : 0}" aria-label="Type of ${esc(d.name)}">${Object.entries(PRE_KIND).map(([k, l]) => `<option value="${k}" ${k === d.kind ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></td><td><span class="pill ${d.verified ? "" : "neutral"}">${d.verified ? "Verified" : "Not verified"}</span></td><td><button class="secondary" data-pre-doc="${d.id}">View</button> <button class="ghost" data-pre-verify="${d.id}" data-on="${d.verified ? 0 : 1}">${d.verified ? "Unverify" : "Verify"}</button></td></tr>`).join("")}</tbody></table></div>`
      : '<p class="muted">No documents uploaded yet.</p>'
  }${bundlesHtml(pre)}<div class="actions spaced">${pre.status === "submitted" ? '<button id="pre-approve">Approve details</button><button class="secondary" id="pre-changes">Ask for changes</button>' : ""}${BUNDLE_BUTTON}<button class="ghost" id="pre-invite">Send a new link</button></div>`;
}
function wirePreboarding(id, pre, reopen) {
  if (!pre) return;
  const on = (s, fn) =>
    document.querySelector(`dialog ${s}`)?.addEventListener("click", fn);
  on("#appt-send", async () => {
    try {
      const r = await api(`/admin/candidates/${id}/appointment/send`, {});
      notice(r.emailed ? "Appointment letter emailed with a new joining link." : "Saved, but no email went out (no email address, or email is not set up). Share the joining link yourself.");
      await reopen();
    } catch (e) {
      notice(e.message, true);
    }
  });
  on("#pre-bundle", () =>
    dialog(
      "Upload all documents as one PDF",
      '<label class="full">The PDF the candidate sent (up to 20 MB, 60 pages)<input type="file" name="bundle" accept="application/pdf" required></label><p class="muted full">Each page is read, scanned pages too, on our own server. PAN, Aadhaar, passport, marksheets, degree, relieving letters, salary slips, cheque and the rest are cut out and filed under their own type. Pages it cannot place are kept as "Not recognised" for you to move. The original PDF is kept. The passport-size photo still has to be a separate JPG or PNG.</p>',
      async () => {
        const file = document.querySelector("dialog input[name=bundle]").files[0];
        if (!file) throw new Error("Choose the PDF first.");
        if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) throw new Error("Choose a PDF file.");
        if (file.size > 20 * 1024 * 1024) throw new Error("The PDF can be up to 20 MB.");
        await api(`/admin/candidates/${id}/preboarding/bundle`, {
          name: file.name.replace(/\.[^.]+$/, "").slice(0, 100) || "documents",
          mime: "application/pdf",
          data: await toB64(file),
        });
        notice("Uploaded. The pages are being sorted: this takes a few seconds a page.");
        setTimeout(() => reopen(), 300);
      },
    ),
  );
  // While a PDF is being sorted, look again every few seconds.
  if (pre.bundles?.some((b) => b.status === "sorting"))
    setTimeout(() => {
      if (document.querySelector("dialog[open] #pre-sorting")) reopen();
    }, 4000);
  document.querySelectorAll("dialog [data-pre-bundle]").forEach(
    (b) => (b.onclick = () => openFile(`/api/admin/preboarding/bundles/${b.dataset.preBundle}/file`)),
  );
  document.querySelectorAll("dialog [data-pre-kind]").forEach(
    (sel) =>
      (sel.onchange = async () => {
        try {
          // A page the server could not place takes the name of the type HR picks.
          await api(`/admin/preboarding/documents/${sel.dataset.preKind}`, { kind: sel.value, ...(sel.dataset.unnamed === "1" ? { name: PRE_KIND[sel.value] } : {}) }, "PATCH");
          notice(`Moved to ${PRE_KIND[sel.value]}.`);
          await reopen();
        } catch (e) {
          notice(e.message, true);
          await reopen();
        }
      }),
  );
  on("#pre-invite", async () => {
    const r = await api(`/admin/candidates/${id}/preboarding/invite`, {});
    viewDialog(
      "Joining link",
      `<p>${r.emailed ? "The link has been emailed to the candidate. " : "Email is not set up, so send this link to the candidate yourself. "}It is valid for 30 days, and a new link replaces the old one.</p><label class="full">Link<input id="join-link" readonly value="${esc(r.link)}"></label><div class="actions spaced"><button class="secondary" id="copy-link">Copy link</button></div>`,
    );
    document.querySelector("dialog #copy-link").onclick = async () => {
      document.querySelector("dialog #join-link").select();
      await navigator.clipboard?.writeText(r.link).catch(() => {});
      notice("Copied.");
    };
  });
  document
    .querySelectorAll("dialog [data-pre-doc]")
    .forEach(
      (b) =>
        (b.onclick = () =>
          openFile(
            `/api/admin/preboarding/documents/${b.dataset.preDoc}/file`,
          )),
    );
  document.querySelectorAll("dialog [data-pre-verify]").forEach(
    (b) =>
      (b.onclick = () =>
        busy(b, async () => {
          await api(
            `/admin/preboarding/documents/${b.dataset.preVerify}/verify`,
            {
              verified: b.dataset.on === "1",
            },
          );
          await reopen();
        })),
  );
  on("#pre-approve", async () => {
    try {
      await api(`/admin/candidates/${id}/preboarding/review`, {
        decision: "verified",
      });
      notice("Details approved.");
      await reopen();
    } catch (e) {
      notice(e.message, true);
    }
  });
  on("#pre-changes", () =>
    dialog(
      "Ask for changes",
      '<label class="full">What should the candidate correct?<input name="note" maxlength="500" required></label>',
      async (b) => {
        await api(`/admin/candidates/${id}/preboarding/review`, {
          decision: "changes_requested",
          note: b.note,
        });
        notice("Sent back to the candidate.");
      },
    ),
  );
}

async function onboardingDialog(userId, name) {
  const tasks = await api(`/admin/employees/${userId}/onboarding`);
  viewDialog(
    `Joining checklist · ${name}`,
    `${tasks.map((t) => `<label class="check"><input type="checkbox" data-task="${t.id}" ${t.done ? "checked" : ""}> ${esc(t.title)} <small>${OWNER[t.owner]} · due ${t.due_date ? fmtDate(t.due_date) : "—"}</small></label>`).join("")}<div class="actions"><button class="secondary" id="add-task">Add a task</button></div>`,
  );
  document.querySelectorAll("dialog [data-task]").forEach(
    (c) =>
      (c.onchange = async () => {
        await api(`/onboarding-tasks/${c.dataset.task}/done`, {
          done: c.checked,
        });
        render();
      }),
  );
  document.querySelector("dialog #add-task").onclick = () =>
    dialog(
      "Add a task",
      `${input("title", "Task", "", "required maxlength=120")}${sel("owner", "Who does it", Object.entries(OWNER))}${input("due_date", "Due date", "", 'type="date"')}`,
      async (b) => {
        await api(`/admin/employees/${userId}/onboarding`, {
          title: b.title,
          owner: b.owner,
          due_date: b.due_date || undefined,
        });
        await onboardingDialog(userId, name);
      },
    );
}

// ---- exits (HR) ------------------------------------------------------------------------------
async function startExitDialog() {
  const people = await peopleList();
  dialog(
    "Start an exit",
    `${personSel("user_id", "Employee", people)}${sel(
      "kind",
      "Type",
      Object.entries(EXIT_KIND).filter(([k]) => k !== "resignation"),
    )}${input("last_working_day", "Last working day", "", 'type="date" required')}${input("notice_given_on", "Notice date", today(), 'type="date"')}<label class="full">Reason<input name="reason" maxlength="500"></label>`,
    async (b) => {
      await api("/admin/exits", {
        user_id: Number(b.user_id),
        kind: b.kind,
        last_working_day: b.last_working_day,
        notice_given_on: b.notice_given_on || undefined,
        reason: b.reason || undefined,
      });
      notice("Exit started with a clearance checklist.");
    },
  );
}
// What the employee gave with the resignation, their exit interview, and a withdrawal request.
function exitExtrasHtml(x) {
  const kv = (l, v) => (v ? `<div class="kv"><span class="muted">${esc(l)}</span><strong>${esc(v)}</strong></div>` : "");
  const iv = x.interview;
  return `${kv("Reason", x.reason_label)}${x.early_release ? '<p><span class="pill warn">Early release asked</span></p>' : ""}${kv("Hand over to", x.handover_name)}${kv("Handover notes", x.handover_notes)}${kv("Personal email", x.personal_email)}${kv("Personal phone", x.personal_phone)}${
    x.letter_document_id ? `<p><button type="button" class="ghost" data-open-doc="${x.letter_document_id}">Open the resignation letter</button></p>` : ""
  }${
    iv
      ? `<h3>Exit interview (by the employee)</h3>${Object.entries(iv.ratings).map(([k, v]) => kv(k.replace(/_/g, " "), `${v} of 5`)).join("")}${Object.entries(iv.answers).map(([k, v]) => kv(k.replace(/_/g, " "), v)).join("")}${kv("Would rejoin", iv.would_rejoin == null ? null : iv.would_rejoin ? "Yes" : "No")}${kv("Would recommend", iv.would_recommend == null ? null : iv.would_recommend ? "Yes" : "No")}`
      : ""
  }${
    x.withdraw_requested_at && x.status === "accepted"
      ? `<div class="callout"><strong>Asks to withdraw the resignation</strong><p>${esc(x.withdraw_reason || "")}</p><div class="actions"><button class="secondary" id="wd-approve">Let them stay</button> <button class="ghost" id="wd-decline">Decline…</button></div></div>`
      : ""
  }`;
}
// Exit settings: when the settlement statement is mailed, how long the documents link works,
// and which documents ex-employees get by default.
async function exitSettingsDialog() {
  const st = await api("/admin/exit-settings");
  dialog(
    "Exit settings",
    `${input("fnf_mail_days", "Mail the settlement statement this many days after the last working day", st.fnf_mail_days, 'type="number" min="1" max="365" required')}${input("alumni_link_days", "The ex-employee's documents link works for (days)", st.alumni_link_days, 'type="number" min="1" max="730" required')}<p class="full muted">Documents ex-employees can download by default. You can change this for each exit.</p><div class="full">${Object.entries(st.choices)
      .map(([k, label]) => `<label class="check"><input type="checkbox" name="doc_${k}" ${st.alumni_default_docs.includes(k) ? "checked" : ""}> ${esc(label)}</label>`)
      .join("")}</div>`,
    async (b) => {
      await api(
        "/admin/exit-settings",
        {
          fnf_mail_days: Number(b.fnf_mail_days),
          alumni_link_days: Number(b.alumni_link_days),
          alumni_default_docs: Object.keys(st.choices).filter((k) => document.querySelector(`dialog [name="doc_${k}"]`)?.checked),
        },
        "PUT",
      );
      notice("Exit settings saved.");
    },
  );
}
async function exitView(id) {
  const x = await api(`/admin/exits/${id}`);
  const team =
    x.status === "accepted" && has("employees.read")
      ? await api(`/admin/employees/${x.user_id}/team`).catch(() => null)
      : null;
  const alumni =
    ["accepted", "completed"].includes(x.status) ? await api(`/admin/exits/${id}/alumni`).catch(() => null) : null;
  const alumniHtml = alumni
    ? `<h3>Ex-employee access</h3><p class="muted">After the exit, ${esc(x.employee_name)} gets a private link that shows only the documents ticked here. Nothing else in the HRMS is visible to them.${alumni.custom ? "" : " (Company default; change it under Exits → Settings.)"}</p><div class="alumni-docs">${Object.entries(alumni.choices)
        .map(([k, label]) => `<label class="check"><input type="checkbox" data-alumni-doc="${k}" ${alumni.docs.includes(k) ? "checked" : ""}> ${esc(label)}</label>`)
        .join("")}</div><div class="actions"><button class="secondary" id="alumni-save">Save documents</button>${x.status === "completed" ? `<button id="alumni-link">${alumni.link_active ? "Send a new link" : "Send the link"}</button>` : ""}</div><p class="muted">${alumni.link_active ? `Link works until ${fmtDate(alumni.link_expires_at.slice(0, 10))}. ` : ""}${alumni.fnf_mailed_at ? `Settlement statement mailed ${fmtDate(alumni.fnf_mailed_at.slice(0, 10))}.` : x.status === "completed" ? "The settlement statement is mailed automatically after the days set under Settings." : ""}</p>`
    : "";
  const teamHtml =
    team && (team.people.length || team.departments.length)
      ? `<h3>Team handover</h3><p class="muted">${esc(x.employee_name)} has ${team.people.length} direct ${team.people.length === 1 ? "report" : "reports"}${team.departments.length ? ` and heads ${esc(team.departments.join(", "))}` : ""}: ${team.people.slice(0, 12).map((p) => esc(p.name)).join(", ")}${team.people.length > 12 ? "…" : ""}. When the exit is completed they move to the person below, or to ${team.manager ? esc(team.manager.name) : "nobody"} (their manager) if left empty.</p><label>New manager's employee code<input id="team-to" maxlength="30" autocomplete="off" placeholder="${esc(team.manager?.employee_code || "")}"></label>`
      : "";
  const canPay = has("payroll.manage");
  let preview = null;
  if (x.status === "accepted" && !x.settlement && has("payroll.read"))
    preview = await api(`/admin/exits/${id}/settlement-preview`).catch(
      () => null,
    );
  const money = (l) =>
    `<div class="kv"><span>${esc(l.name)}${l.note ? `<small>${esc(l.note)}</small>` : ""}</span><strong>${l.kind === "deduction" ? "−" : ""}${inr(l.amount)}</strong></div>`;
  const html = `<p class="muted">${esc(x.employee_name)} · ${EXIT_KIND[x.kind]} · notice ${fmtDate(x.notice_given_on)} (${x.notice_days} days) · last day ${x.last_working_day ? fmtDate(x.last_working_day) : "to be set"} · <span class="pill">${EXIT_STATUS[x.status]}</span></p>${x.reason ? `<p>${esc(x.reason)}${x.requested_last_day ? ` (asked to leave on ${fmtDate(x.requested_last_day)})` : ""}</p>` : ""}${exitManagerViewHtml(x)}${exitExtrasHtml(x)}
  ${x.status === "pending" ? '<div class="actions"><button id="accept">Accept…</button> <button class="ghost" id="decline">Do not accept</button></div>' : ""}
  ${x.status === "accepted" ? `<h3>Clearance</h3>${x.clearance.map((c) => `<label class="check"><input type="checkbox" data-clear="${c.id}" ${c.cleared ? "checked" : ""}> ${esc(c.item)} <small>${esc(c.department)}</small></label>`).join("")}` : ""}
  ${x.status === "accepted" ? `<h3>Full and final settlement</h3>${x.settlement?.hidden ? `<p class="muted">Posted to the ${monthLabel(x.settlement.pay_in_month)} payroll. Amounts are visible to payroll staff only.</p>` : x.settlement ? `<p class="muted">Posted to the ${monthLabel(x.settlement.pay_in_month)} payroll, where tax and net pay are worked out.</p>${x.settlement.data.lines.map(money).join("")}${x.settlement.data.info.map((i) => `<p class="muted">${esc(i)}</p>`).join("")}${canPay ? '<div class="actions"><button class="ghost" id="void-settle">Void and redo</button></div>' : ""}` : preview ? `${preview.lines.map(money).join("") || '<p class="muted">No earnings or recoveries calculated.</p>'}${preview.info.map((i) => `<p class="muted">${esc(i)}</p>`).join("")}${canPay ? '<div class="actions"><button id="post-settle">Post to payroll…</button></div>' : ""}` : '<p class="muted">Payroll staff prepare the settlement.</p>'}` : ""}
  <!--team-->${x.status === "accepted" ? `<h3>Exit interview</h3><p class="muted">${x.interview_notes ? esc(x.interview_notes) : "Not recorded."}</p><div class="actions"><button class="secondary" id="interview">Record exit interview</button> <button class="secondary" id="change-lwd">Change last day</button> <button class="ghost" id="cancel-exit">Cancel exit</button> <button id="complete">Complete exit</button></div>` : ""}
  ${x.status === "completed" ? `<div class="actions spaced"><a class="button secondary" target="_blank" rel="noopener" href="/letter.html?type=exit&kind=relieving&id=${x.id}">Relieving letter</a> <a class="button secondary" target="_blank" rel="noopener" href="/letter.html?type=exit&kind=experience&id=${x.id}">Experience certificate</a> <button class="secondary" id="email-letters">Email both letters</button></div>${x.personal_email ? `<p class="muted">Personal email given at resignation: ${esc(x.personal_email)}. The letters are emailed there when the exit is completed (once email is set up).</p>` : ""}` : ""}`;
  viewDialog(`Exit · ${x.employee_name}`, html.replace("<!--team-->", teamHtml) + alumniHtml);
  const on = (s, fn) =>
    document.querySelector(`dialog ${s}`)?.addEventListener("click", fn);
  const reopen = () => exitView(id);
  const ticked = () => [...document.querySelectorAll("dialog [data-alumni-doc]:checked")].map((c) => c.dataset.alumniDoc);
  on("#alumni-save", async (e) =>
    busy(e.target, async () => {
      await api(`/admin/exits/${id}/alumni`, { docs: ticked() }, "PUT");
      notice("Saved. The link shows only these documents.");
    }).catch((err) => notice(err.message, true)),
  );
  on("#alumni-link", (e) =>
    !has("payroll.read")
      ? busy(e.target, async () => {
          await api(`/admin/exits/${id}/alumni`, { docs: ticked() }, "PUT");
          const r = await api(`/admin/exits/${id}/alumni/link`, {});
          notice(r.mailed ? `Link mailed to ${r.to}.` : "Email is not set up, so the link could not be sent.", !r.mailed);
        }).catch((err) => notice(err.message, true))
      : dialog(
      "Send the documents link",
      `<p class="full muted">A private link to download the ticked documents. Sending a new link stops the old one.</p>${input("to", "Send to (personal email)", x.personal_email || "", 'type="email" maxlength="150"')}`,
      async (b) => {
        await api(`/admin/exits/${id}/alumni`, { docs: ticked() }, "PUT");
        const r = await api(`/admin/exits/${id}/alumni/link`, b.to ? { to: b.to } : {});
        if (r.mailed) notice(`Link mailed to ${r.to}.`);
        else {
          notice("Email is not set up or no address was given. Copy the link and share it yourself.", true);
          prompt("Private link (copy it):", r.link);
        }
      },
    ),
  );
  // Relieving letter and experience certificate as PDFs to the leaver's personal email.
  on("#email-letters", () =>
    dialog(
      "Email the letters",
      `<p class="full muted">The relieving letter and experience certificate are sent as PDF attachments.</p>${input("to", "Send to", x.personal_email || "", 'type="email" maxlength="150" required')}`,
      async (b) => {
        const r = await api(`/admin/exits/${id}/letters/email`, { to: b.to });
        notice(`Letters emailed to ${r.to}.`);
      },
    ),
  );
  on("#wd-approve", async () => {
    try {
      await api(`/admin/exits/${id}/withdrawal`, { decision: "approved" });
      notice("Resignation withdrawn. The employee stays.");
      document.querySelector("dialog")?.remove();
      render();
    } catch (err) {
      notice(err.message, true);
    }
  });
  on("#wd-decline", () =>
    dialog("Decline the withdrawal", '<label class="full">Why<input name="note" maxlength="300" required></label>', async (b) => {
      await api(`/admin/exits/${id}/withdrawal`, { decision: "declined", note: b.note });
      notice("The employee has been told.");
    }),
  );
  document.querySelectorAll("dialog [data-open-doc]").forEach((b) => (b.onclick = () => openFile(`/api/documents/${b.dataset.openDoc}/file`)));
  document.querySelectorAll("dialog [data-clear]").forEach(
    (c) =>
      (c.onchange = async () => {
        try {
          await api(`/admin/exits/${id}/clearance/${c.dataset.clear}`, {
            cleared: c.checked,
          });
        } catch (e) {
          c.checked = !c.checked;
          notice(e.message, true);
        }
      }),
  );
  on("#accept", () =>
    dialog(
      "Accept resignation",
      `${input("last_working_day", "Last working day", addDaysStr(x.notice_given_on, x.notice_days), 'type="date" required')}<label class="check"><input type="checkbox" name="waive_notice"> Waive the notice shortfall</label><label class="full">Note<input name="note" maxlength="300"></label>`,
      async (b) => {
        await api(`/admin/exits/${id}/decide`, {
          decision: "accepted",
          last_working_day: b.last_working_day,
          waive_notice: "waive_notice" in b,
          note: b.note || undefined,
        });
        notice("Accepted.");
        await reopen();
      },
    ),
  );
  on("#decline", () =>
    dialog(
      "Do not accept",
      '<label class="full">Reason<input name="note" maxlength="300" required></label>',
      async (b) => {
        await api(`/admin/exits/${id}/decide`, {
          decision: "rejected",
          note: b.note,
        });
        notice("Updated.");
      },
    ),
  );
  on("#interview", () =>
    dialog(
      "Exit interview",
      `<label class="full">Notes<input name="notes" maxlength="3000" required value="${esc(x.interview_notes || "")}"></label>${input("reason", "Main reason for leaving", x.interview_reason || "")}${sel(
        "would_rejoin",
        "Would rejoin",
        [
          ["true", "Yes"],
          ["false", "No"],
        ],
      )}`,
      async (b) => {
        await api(`/admin/exits/${id}/interview`, {
          notes: b.notes,
          reason: b.reason || undefined,
          would_rejoin: b.would_rejoin === "true",
        });
        notice("Saved.");
        await reopen();
      },
    ),
  );
  on("#change-lwd", () =>
    dialog(
      "Change last working day",
      input(
        "last_working_day",
        "Last working day",
        x.last_working_day,
        'type="date" required',
      ),
      async (b) => {
        await api(
          `/admin/exits/${id}`,
          { last_working_day: b.last_working_day },
          "PATCH",
        );
        notice("Updated.");
        await reopen();
      },
    ),
  );
  on("#cancel-exit", async () => {
    if (!confirm("Cancel this exit?")) return;
    await api(`/admin/exits/${id}/cancel`, {});
    notice("Exit cancelled.");
    document.querySelector("dialog")?.remove();
    render();
  });
  on("#complete", async (e) =>
    busy(e.target, async () => {
      await api(`/admin/exits/${id}/complete`, {
        team_to_code: document.querySelector("dialog #team-to")?.value.trim() || "",
      });
      notice("Exit completed. The login is now closed.");
      document.querySelector("dialog")?.remove();
      render();
    }).catch((err) => notice(err.message, true)),
  );
  on("#void-settle", async () => {
    await api(`/admin/exits/${id}/settlement`, undefined, "DELETE");
    notice("Settlement voided.");
    await reopen();
  });
  on("#post-settle", () =>
    dialog(
      "Post settlement to payroll",
      `${input("pay_in_month", "Pay with the salary of", preview.pay_in_month, 'type="month" required')}<p class="full muted">Adds these lines as one-off earnings and deductions to that month's payroll. Remove them from the draft run if they need to change.</p>${input("extra_name", "Extra payment or recovery (optional)", "")}${input("extra_amount", "Amount (₹)", "", 'type="number" min="1"')}${sel(
        "extra_kind",
        "Type",
        [
          ["earning", "Payment"],
          ["deduction", "Recovery"],
        ],
      )}`,
      async (b) => {
        await api(`/admin/exits/${id}/settlement`, {
          pay_in_month: b.pay_in_month,
          extras:
            b.extra_name && b.extra_amount
              ? [
                  {
                    kind: b.extra_kind,
                    name: b.extra_name,
                    amount: Number(b.extra_amount),
                  },
                ]
              : [],
        });
        notice("Posted to payroll.");
        await reopen();
      },
    ),
  );
}
const addDaysStr = (d, n) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

// ---- employee: my employment (onboarding, assets, exit) -----------------------------------------
async function myEmploymentPage(id) {
  const [tasks, assets, exit, overview] = await Promise.all([
    api("/onboarding/mine"),
    api("/assets/mine"),
    api("/exit/mine"),
    api("/employment/overview"),
  ]);
  if (id !== renderId) return;
  const x = exit.exit;
  const live = x && ["pending", "accepted"].includes(x.status);
  document.querySelector("#content").innerHTML =
    heading(
      "My employment",
      "Your joining checklist, company items with you, and resignation.",
    ) +
    (overview.probation_end_date || overview.buddy
      ? `<div class="card"><h2>Settling in</h2>${overview.probation_end_date ? `<p>Your probation ends on <strong>${fmtDate(overview.probation_end_date)}</strong>. Your manager and HR will review it before then.</p>` : ""}${overview.buddy ? `<p>Your onboarding buddy is <strong>${esc(overview.buddy.name)}</strong>${overview.buddy.phone ? ` · ${esc(overview.buddy.phone)}` : ""}. Ask them anything.</p>` : ""}</div>`
      : "") +
    (tasks.length
      ? `<div class="card"><h2>Joining checklist</h2>${tasks.map((t) => `<label class="check"><input type="checkbox" data-task="${t.id}" ${t.done ? "checked" : ""} ${t.owner === "employee" ? "" : "disabled"}> ${esc(t.title)} <small>${OWNER[t.owner]}${t.due_date ? ` · due ${fmtDate(t.due_date)}` : ""}</small></label>`).join("")}</div>`
      : "") +
    `<div class="card"><h2>Company items with me</h2>${assets.length ? assets.map((a) => `<div class="activity"><strong>${esc(a.name)}</strong> · ${esc(a.tag)}<br><small>Since ${fmtDate(a.assigned_at.slice(0, 10))}</small></div>`).join("") : empty("Nothing issued", "Laptops, cards and other items issued to you will be listed here.")}</div>` +
    resignationCardHtml(exit);
  document.querySelectorAll("[data-task]:not([disabled])").forEach(
    (c) =>
      (c.onchange = async () => {
        await api(`/onboarding-tasks/${c.dataset.task}/done`, {
          done: c.checked,
        });
        notice("Updated.");
      }),
  );
  await myChangesCard(id);
  await myRosterCard(id);
  wireResignation(exit, colleaguesFor);
}
const colleaguesFor = () => api("/directory").catch(() => []);
// The resignation card: the form when there is none, otherwise where it stands step by step,
// the clearance checklist, the exit interview and withdrawal.
function resignationCardHtml(m) {
  const x = m.exit;
  const live = x && ["pending", "accepted"].includes(x.status);
  if (!live)
    return `<div class="card"><h2>Resignation</h2>${x ? `<p class="muted">Last exit: ${EXIT_STATUS[x.status]}.</p>` : ""}<p class="muted">Your notice period is ${m.notice_days} days. Your manager gives a view first, then HR confirms your last working day. You can withdraw until HR decides.</p><div class="actions"><button class="secondary" id="resign">Resign…</button></div></div>`;
  const accepted = x.status === "accepted";
  const cleared = (m.clearance ?? []).filter((c) => c.cleared).length,
    total = (m.clearance ?? []).length;
  const steps = [
    ["Resignation sent", fmtDate(x.notice_given_on), "done"],
    ["Manager's view", x.manager_view ? (x.manager_view === "accept" ? "Agreed" : "Would like you to stay") : "Waiting", x.manager_view || accepted ? "done" : "now"],
    ["HR decision", accepted ? `Last day ${fmtDate(x.last_working_day)}` : "Waiting", accepted ? "done" : x.manager_view ? "now" : "next"],
    ["Notice period", accepted ? (m.days_left ? `${m.days_left} day(s) left` : "Last day") : "", accepted ? (m.days_left ? "now" : "done") : "next"],
    ["Clearance", total ? `${cleared} of ${total} done` : "", accepted ? (total && cleared === total ? "done" : "now") : "next"],
    ["Exit interview", m.interview ? "Sent, thank you" : accepted ? "Waiting for you" : "", m.interview ? "done" : accepted ? "now" : "next"],
    ["Full & final", m.settlement ? `With the ${monthLabel(m.settlement.pay_in_month)} payroll` : "", m.settlement ? "done" : "next"],
  ];
  return `<div class="card"><div class="card-head"><div><h2>Resignation</h2><p class="muted">${accepted ? `Accepted. Last working day <strong>${fmtDate(x.last_working_day)}</strong>${m.shortfall ? ` · notice not served: ${m.shortfall} day(s), which may be recovered in the settlement` : ""}.` : `Sent on ${fmtDate(x.notice_given_on)}${x.early_release ? " · early release asked" : ""}.`}</p></div></div><ol class="exit-steps">${steps
    .map(([t, n, st]) => `<li class="${st}"><span class="exit-dot" aria-hidden="true"></span><div><strong>${esc(t)}</strong>${n ? `<small>${esc(n)}</small>` : ""}</div><span class="sr-only">${st === "done" ? "done" : st === "now" ? "in progress" : "to come"}</span></li>`)
    .join("")}</ol>${x.decision_note ? `<p class="muted">HR: ${esc(x.decision_note)}</p>` : ""}${
    accepted && total
      ? `<h3>Clearance</h3>${m.clearance.map((c) => `<div class="kv"><span>${esc(c.item)}<small>${esc(c.department)}</small></span><span class="pill ${c.cleared ? "" : "neutral"}">${c.cleared ? "Done" : "Pending"}</span></div>`).join("")}`
      : ""
  }<div class="actions">${accepted && !m.interview ? '<button id="exit-interview">Fill in the exit interview</button>' : ""}${
    x.initiated_by === "employee"
      ? x.withdraw_requested_at
        ? `<span class="muted">You asked to withdraw on ${fmtDate(x.withdraw_requested_at.slice(0, 10))}. HR will reply.</span>`
        : `<button class="ghost" id="withdraw">${accepted ? "Ask to withdraw…" : "Withdraw resignation"}</button>`
      : ""
  }</div></div>`;
}
function wireResignation(m, colleaguesFor) {
  const x = m.exit;
  document.querySelector("#resign")?.addEventListener("click", async () => {
    const people = (await colleaguesFor()).filter((p) => p.id !== me.id);
    const end = new Date(Date.now() + m.notice_days * 86400000).toISOString().slice(0, 10);
    dialog(
      "Resign",
      `<p class="full muted">If you resign today your ${m.notice_days}-day notice ends on ${fmtDate(end)}. A last day before that asks for early release; HR decides, and unserved notice may be recovered in your settlement.</p>${sel("reason_category", "Main reason", Object.entries(m.reasons))}<label class="full">In your words<textarea name="reason" rows="3" maxlength="1000" required></textarea></label>${input("requested_last_day", "Last working day you would like (optional)", "", `type="date" min="${today()}"`)}<label>Hand over to<select name="handover_to"><option value="">—</option>${people.map((p) => `<option value="${p.id}">${esc(p.name)}${p.employee_code ? ` (${esc(p.employee_code)})` : ""}</option>`).join("")}</select></label><label class="full">Handover notes (optional)<textarea name="handover_notes" rows="2" maxlength="2000"></textarea></label>${input("personal_email", "Personal email, for your relieving letter", "", 'type="email" maxlength="150"')}${input("personal_phone", "Personal phone (optional)", "", 'maxlength="20" inputmode="tel"')}<label class="full">Signed letter (optional; PDF, JPG or PNG up to 2 MB)<input type="file" name="letter" accept="application/pdf,image/jpeg,image/png"></label>`,
      async (b) => {
        let letter;
        const file = document.querySelector('dialog [name="letter"]')?.files[0];
        if (file) {
          if (file.size > 2 * 1024 * 1024) throw new Error("The letter can be up to 2 MB.");
          letter = (await api("/documents", { kind: "other", name: "Resignation letter", mime: file.type, data: await toB64(file) })).id;
        }
        if (!confirm("Submit your resignation? Your manager and HR are told straight away.")) throw new Error("Not sent.");
        await api("/exit/resign", {
          reason_category: b.reason_category,
          reason: b.reason,
          requested_last_day: b.requested_last_day || undefined,
          handover_to: b.handover_to ? Number(b.handover_to) : undefined,
          handover_notes: b.handover_notes || undefined,
          personal_email: b.personal_email || undefined,
          personal_phone: b.personal_phone || undefined,
          letter_document_id: letter,
        });
        notice("Your resignation has been sent to your manager and HR.");
      },
    );
  });
  document.querySelector("#withdraw")?.addEventListener("click", (e) => {
    if (x.status === "pending")
      return busy(e.currentTarget, async () => {
        if (!confirm("Withdraw your resignation?")) return;
        await api("/exit/withdraw", {});
        notice("Your resignation was withdrawn.");
        render();
      });
    dialog("Ask to withdraw your resignation", '<label class="full">Why would you like to stay?<textarea name="reason" rows="3" maxlength="500" required></textarea></label>', async (b) => {
      await api("/exit/withdraw", { reason: b.reason });
      notice("HR has your request.");
    });
  });
  document.querySelector("#exit-interview")?.addEventListener("click", () =>
    dialog(
      "Exit interview",
      `<p class="full muted">Your honest answers help the company improve. HR reads them; your manager does not. Rate at least three areas, 1 (poor) to 5 (excellent).</p>${Object.entries(m.areas)
        .map(([k, l]) => sel(`r_${k}`, l, [["", "—"], ...[1, 2, 3, 4, 5].map((n) => [String(n), `${n}`])]))
        .join("")}${Object.entries(m.questions)
        .map(([k, l]) => `<label class="full">${esc(l)}<textarea name="q_${k}" rows="2" maxlength="2000" ${k === "main_reason" ? "required" : ""}></textarea></label>`)
        .join("")}${sel("rejoin", "Would you work here again?", [["", "—"], ["yes", "Yes"], ["no", "No"]])}${sel("recommend", "Would you recommend us?", [["", "—"], ["yes", "Yes"], ["no", "No"]])}`,
      async (b) => {
        const ratings = Object.fromEntries(Object.keys(m.areas).filter((k) => b[`r_${k}`]).map((k) => [k, Number(b[`r_${k}`])]));
        const answers = Object.fromEntries(Object.keys(m.questions).filter((k) => b[`q_${k}`]).map((k) => [k, b[`q_${k}`]]));
        await api("/exit/interview", {
          ratings,
          answers,
          would_rejoin: b.rejoin ? b.rejoin === "yes" : undefined,
          would_recommend: b.recommend ? b.recommend === "yes" : undefined,
        });
        notice("Thank you for your feedback.");
      },
    ),
  );
}

// ---- approvals: interviews and onboarding tasks assigned to me -----------------------------------
// Joining tasks for the people responsible (shown on the Supervisor page). Interview feedback has
// its own page under Recruitment.
async function hiringApprovals(id) {
  const tasks = await api("/onboarding/assigned");
  if (id !== renderId || !tasks.length) return;
  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML = `<h2>Joining tasks for you</h2>${tasks.map((t) => `<label class="check"><input type="checkbox" data-mytask="${t.id}"> ${esc(t.title)} <small>${esc(t.employee_name)}${t.due_date ? ` · due ${fmtDate(t.due_date)}` : ""}</small></label>`).join("")}`;
  document.querySelector("#content").append(card);
  card.querySelectorAll("[data-mytask]").forEach(
    (c) =>
      (c.onchange = async () => {
        await api(`/onboarding-tasks/${c.dataset.mytask}/done`, {});
        notice("Done.");
        await loadMe();
      }),
  );
}
// Interview feedback: the interviews someone is on the panel for, feedback to give, and what they
// gave before. Submitted feedback goes to the job's recruiter straight away.
async function interviewFeedbackPage(id) {
  const iv = await api("/interviews/mine");
  if (id !== renderId) return;
  const due = iv.filter((i) => i.status === "scheduled");
  const done = iv.filter((i) => i.status === "completed");
  const when = (i) => new Date(i.scheduled_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
  const late = (i) => new Date(i.scheduled_at) < new Date();
  document.querySelector("#content").innerHTML =
    heading("Interview feedback", "Interviews you are on the panel for. Your feedback goes to the recruiter as soon as you submit it.") +
    `<div class="card"><h2>Feedback to give${due.length ? ` <span class="pill">${due.length}</span>` : ""}</h2>${
      due.length
        ? `<div class="table-wrap"><table><thead><tr><th>Candidate</th><th>Round</th><th>When</th><th></th></tr></thead><tbody>${due
            .map(
              (i) =>
                `<tr><td>${esc(i.candidate_name)}<small>${esc(i.opening_title || "")}</small></td><td>${esc(i.round_name)}</td><td>${when(i)}${late(i) ? '<small class="warn-text">Interview time has passed: feedback pending</small>' : ""}</td><td>${i.resume_url ? `<a href="${esc(i.resume_url)}" target="_blank" rel="noopener noreferrer">Resume</a> ` : ""}${i.meeting_url ? `<a href="${esc(i.meeting_url)}" target="_blank" rel="noopener noreferrer">Join meeting</a> ` : ""}<button class="secondary" data-feedback="${i.id}">Give feedback</button></td></tr>`,
            )
            .join("")}</tbody></table></div>`
        : empty("Nothing to do", "Interviews you are asked to take appear here, with a notice when one is booked.")
    }</div><div class="card"><h2>Feedback history</h2>${
      done.length
        ? `<div class="table-wrap"><table><thead><tr><th>Candidate</th><th>Round</th><th>Interview</th><th>Rating</th><th>Recommendation</th><th>Your notes</th></tr></thead><tbody>${done
            .map(
              (i) =>
                `<tr><td>${esc(i.candidate_name)}<small>${esc(i.opening_title || "")}</small></td><td>${esc(i.round_name)}</td><td>${when(i)}</td><td>${i.rating ? `${i.rating}/5` : "—"}</td><td>${i.recommendation ? `<span class="pill ${/no/.test(i.recommendation) ? "neutral" : ""}">${REC[i.recommendation]}</span>` : "—"}</td><td>${esc((i.feedback || "").slice(0, 160))}${(i.feedback || "").length > 160 ? "…" : ""}</td></tr>`,
            )
            .join("")}</tbody></table></div>`
        : empty("No feedback yet", "Feedback you submit is kept here.")
    }</div>`;
  document.querySelectorAll("[data-feedback]").forEach((b) => (b.onclick = () => interviewDialog(Number(b.dataset.feedback), () => render())));
}
