const app = document.querySelector("#app");
// The security policy blocks style="" in markup, so per-element values (a bar's width,
// a photo's tilt) travel as data-css and are applied through the style API here.
function applyStyles(root = document) {
  root.querySelectorAll("[data-css]").forEach((el) => {
    for (const decl of el.dataset.css.split(";")) {
      const i = decl.indexOf(":");
      if (i > 0)
        el.style.setProperty(decl.slice(0, i).trim(), decl.slice(i + 1).trim());
    }
    el.removeAttribute("data-css");
  });
}
new MutationObserver(() => applyStyles()).observe(document.documentElement, {
  childList: true,
  subtree: true,
});
let config = { company: "Company", timezone: "Asia/Kolkata" },
  me,
  page = "overview",
  activeCompany = null,
  companies = [];
const has = (permission) => me?.permissions?.includes(permission);
// Sign-in returns only the user; the full picture (permissions, company) comes from /me.
async function loadMe() {
  const p = await api("/me");
  me = {
    ...p.user,
    permissions: p.permissions,
    is_manager: p.is_manager,
    hiring_team: p.hiring_team,
    // Has interviews to give feedback on (or has given some): sees Interview feedback.
    interviewer: Boolean(p.interviewer),
    approvals_pending: p.approvals_pending,
    company: p.company,
    // Company policy asks for two-factor login before anything else.
    needs_2fa: Boolean(p.needs_2fa),
    // Kinds of case (grievance, POSH, whistleblower) this person handles.
    case_kinds: p.case_kinds ?? [],
    stands_in: Boolean(p.stands_in),
    // A new joiner accepts the appointment letter before anything else on day one.
    appointment_pending: Boolean(p.appointment_pending),
  };
  companies = me.role === "super_admin" ? await api("/admin/companies") : [];
}
const landing = () => (has("attendance.read") ? "overview" : "mine");
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const initials = (name) =>
  esc(
    name
      .split(" ")
      .map((n) => n[0])
      .slice(0, 2)
      .join("")
      .toUpperCase(),
  );
const time = (value) =>
  value
    ? new Intl.DateTimeFormat("en-IN", {
        timeZone: config.timezone,
        hour: "2-digit",
        minute: "2-digit",
        day: "2-digit",
        month: "short",
      }).format(new Date(value))
    : "—";
const today = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: config.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
async function api(path, body, method = "POST") {
  const res = await fetch(`/api${path}`, {
    ...(body !== undefined || method !== "POST" ? { method } : {}),
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    headers: {
      "Content-Type": "application/json",
      ...(activeCompany ? { "X-Company-Id": String(activeCompany) } : {}),
    },
  });
  const data = await res.json();
  if (!res.ok) {
    if (res.status === 401 && path !== "/login") {
      me = null;
      activeCompany = null;
      login();
    }
    throw Object.assign(new Error(data.error || "Request failed."), {
      code: data.code,
    });
  }
  return data;
}
// Downloads go through fetch so the selected company is honoured.
async function download(path, filename) {
  const res = await fetch(`/api${path}`, {
    headers: activeCompany ? { "X-Company-Id": String(activeCompany) } : {},
  });
  if (!res.ok) throw new Error((await res.json()).error || "Download failed.");
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement("a"), {
    href: url,
    download: filename,
  });
  a.click();
  URL.revokeObjectURL(url);
}
let noticeTimer;
function notice(message, error = false) {
  const el = document.querySelector("#notice");
  el.textContent = message;
  el.className = error ? "error" : "";
  el.style.display = "block";
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => (el.style.display = "none"), 7000);
}
async function busy(button, fn) {
  button.disabled = true;
  try {
    await fn();
  } catch (e) {
    notice(e.message, true);
  } finally {
    button.disabled = false;
  }
}
const brand = (name = me?.company?.name || config.company) =>
  `<div class="brand" title="${esc(name)}"><img class="brand-logo" src="${esc(brandLogoSrc())}" alt=""><div class="brand-name">${esc(name)}</div></div>`;
// The company name stays on one line: a long name gets smaller text once the logo has loaded.
function fitBrandName(name) {
  name.style.fontSize = "";
  let size = parseFloat(getComputedStyle(name).fontSize);
  while (name.scrollWidth > name.clientWidth && size > 10) {
    size -= 0.5;
    name.style.fontSize = `${size}px`;
  }
}
document.addEventListener(
  "load",
  (e) => {
    if (e.target.classList?.contains("brand-logo")) e.target.parentElement.querySelectorAll(".brand-name").forEach(fitBrandName);
  },
  true,
);
window.addEventListener("resize", () => document.querySelectorAll(".brand-name").forEach(fitBrandName));
const empty = (title, description) =>
  `<div class="empty"><div class="empty-icon">◎</div><strong>${esc(title)}</strong>${esc(description)}</div>`;
function login() {
  if (config.setupRequired) return setup();
  app.innerHTML = `<div class="login"><section class="login-story">${brand()}<div><div class="eyebrow">${esc(config.company)}</div><h1>Your workplace, in one place</h1><p>Attendance, leave, pay and requests for everyone at ${esc(config.company)}.</p></div><footer class="muted">© ${new Date().getFullYear()}, ${esc(config.company)}</footer></section><section class="login-panel"><div class="login-theme">${themeToggle()}</div><h2>Sign In</h2><p class="muted">Use your company email and password.</p><form id="login"><label>Email address<input type="email" name="email" autocomplete="username" placeholder="you@company.com" required></label><label>Password<input type="password" name="password" autocomplete="current-password" required></label><button>Sign in →</button><a href="#" id="forgot" class="forgot">Forgot password?</a></form><div id="sso"></div><p class="login-footer">Employees: use the credentials provided by your administrator.<br>Location is requested only when you punch in or out.</p></section></div>`;
  wireThemeToggle();
  document.querySelector("#forgot")?.addEventListener("click", forgotDialog);
  // Google Workspace / Microsoft 365 sign-in, when the server has it set up.
  const ssoErrors = {
    no_account: "That account is not in the HRMS. Ask HR to add you with this email.",
    domain: "Use your company account.",
    office_only: "Your account has HR or admin rights, which can be used only from the office network.",
    expired: "The sign-in took too long or was opened in another browser. Try again.",
    cancelled: "Sign-in was cancelled.",
    failed: "The sign-in could not be checked. Try again.",
    not_set_up: "This sign-in option is not set up.",
  };
  const ssoError = new URLSearchParams(location.search).get("sso_error");
  if (ssoError) {
    notice(ssoErrors[ssoError] || "Sign-in failed.", true);
    history.replaceState(null, "", "/");
  }
  api("/sso/providers")
    .then((list) => {
      const box = document.querySelector("#sso");
      if (box && list.length)
        box.innerHTML = `<p class="muted sso-or">or</p>${list.map((p) => `<a class="button secondary sso-btn" href="/api/sso/${encodeURIComponent(p.id)}/start">Sign in with ${esc(p.label)}</a>`).join("")}`;
    })
    .catch(() => {});
  document.querySelector("#login").onsubmit = (e) => {
    e.preventDefault();
    busy(e.submitter, async () => {
      let data;
      try {
        data = await api("/login", Object.fromEntries(new FormData(e.target)));
      } catch (err) {
        if (err.code === "totp_required") {
          if (!e.target.code) {
            e.target
              .querySelector("button")
              .insertAdjacentHTML(
                "beforebegin",
                '<label>Authenticator code or recovery code<input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="12" required></label>',
              );
          }
          e.target.code.focus();
        }
        throw err;
      }
      me = data.user;
      await loadMe();
      page = landing();
      await render();
    });
  };
}
// Search box in the top bar: finds anyone in the company from any page. HR opens
// the person's 360° profile; everyone else sees what the directory shows.
function peopleSearch() {
  const box = document.querySelector("#people-q");
  const out = document.querySelector("#people-out");
  if (!box) return;
  let timer, found = [];
  const close = () => (out.hidden = true);
  box.oninput = () => {
    clearTimeout(timer);
    const q = box.value.trim();
    if (!q) return close();
    timer = setTimeout(async () => {
      found = await api(`/directory?q=${encodeURIComponent(q)}`).catch(() => []);
      if (box.value.trim() !== q) return;
      out.innerHTML = found.length
        ? found
            .slice(0, 12)
            .map(
              (p, i) =>
                `<button type="button" data-hit="${i}"><span class="avatar">${initials(p.name)}</span><span><strong>${esc(p.name)}</strong><small>${esc([p.designation_name, p.department_name, p.branch_name].filter(Boolean).join(" · ") || p.employee_code || "")}</small></span></button>`,
            )
            .join("") +
          (found.length > 12
            ? `<button type="button" data-all>See all ${found.length} in the directory →</button>`
            : "")
        : '<p class="muted">Nobody found.</p>';
      out.hidden = false;
      out.querySelectorAll("[data-hit]").forEach(
        (b) =>
          (b.onclick = () => {
            const p = found[Number(b.dataset.hit)];
            close();
            if (has("employees.read")) return profile360Dialog(p.id, p.name);
            viewDialog(
              p.name,
              `<p class="muted">${esc([p.designation_name, p.department_name].filter(Boolean).join(" · "))}</p>${[
                ["Employee code", p.employee_code],
                ["Branch", p.branch_name],
                ["Reports to", p.manager_name],
                ["Phone", p.phone],
                ["Email", p.email],
              ]
                .filter(([, v]) => v)
                .map(
                  ([k, v]) =>
                    `<div class="kv"><span>${k}</span><strong>${esc(v)}</strong></div>`,
                )
                .join(
                  "",
                )}${p.email || p.phone ? "" : '<p class="muted">Contact details are visible to HR and their manager.</p>'}`,
            );
          }),
      );
      out.querySelector("[data-all]")?.addEventListener("click", () => {
        close();
        page = "directory";
        render().then(() => {
          const q2 = document.querySelector("#dir-q");
          if (q2) {
            q2.value = q;
            q2.dispatchEvent(new Event("input"));
          }
        });
      });
    }, 250);
  };
  box.onkeydown = (e) => e.key === "Escape" && close();
  // The top bar is redrawn on every page; close clicks are wired once.
  if (peopleSearch.wired) return;
  peopleSearch.wired = true;
  document.addEventListener("click", (e) => {
    const list = document.querySelector("#people-out");
    if (list && !e.target.closest(".people-search")) list.hidden = true;
  });
}
function setup() {
  app.innerHTML = `<div class="login"><section class="login-story">${brand()}<div><div class="eyebrow">${esc(config.company)}</div><h1>Your workspace<br>starts here.</h1><p>Create your administrator account to add workplaces and employees.</p></div></section><section class="login-panel"><h2>Set up your workspace</h2><p class="muted">Use the private setup code provided with your deployment.</p><form id="setup"><label>Setup code<input type="password" name="setupToken" required autocomplete="off"></label><label>Your name<input name="name" required maxlength="150"></label><label>Administrator email<input name="email" type="email" required autocomplete="username"></label><label>Password (12+ characters)<input name="password" type="password" minlength="12" maxlength="128" required autocomplete="new-password"></label><button>Create administrator</button></form></section></div>`;
  document.querySelector("#setup").onsubmit = (e) => {
    e.preventDefault();
    busy(e.submitter, async () => {
      await api("/setup", Object.fromEntries(new FormData(e.target)));
      config.setupRequired = false;
      notice("Administrator created. Sign in to continue.");
      login();
    });
  };
}
// The menu, grouped the way Laxmi's earlier HR portal grouped it: Home, then
// Attendance, Leave, TDS, Employee and so on, each opening to its pages.
function navGroups() {
  const staff = me.role !== "super_admin";
  const approver = me.is_manager || me.stands_in || has("leave.approve") || me.approvals_pending;
  return [
    ["Home", "⌂", [staff && ["mine", "Home"]]],
    ["Overview", "◫", [has("attendance.read") && ["overview", "Overview"]]],
    [
      "Attendance",
      "▤",
      [
        staff && ["myattendance", "My Attendance"],
        me.is_manager && ["team", "Supervisor"],
        (me.is_manager || has("leave.approve")) && ["teamcal", "Team calendar"],
      ],
    ],
    [
      "Leave",
      "☼",
      [
        staff && ["timeoff", "My Leaves"],
        approver && [
          "approvals",
          me.approvals_pending
            ? `Supervisor (${me.approvals_pending})`
            : "Supervisor",
        ],
      ],
    ],
    ["TDS", "❒", [staff && ["payslips", "Payslips & Declarations"]]],
    [
      "Employee",
      "♙",
      [
        ["profile", "My Profile"],
        staff && ["myemployment", "My Employment"],
        ["directory", "Directory"],
        ["orgchart", "Org chart"],
      ],
    ],
    ["Documents", "▥", [["documents", "Documents"], ["policies", "Policies"]]],
    ["PMR", "★", [staff && ["performance", "Performance"]]],
    [
      "Recruitment",
      "✚",
      [
        // The recruiter's own area, apart from employee records (Onboarding & exits).
        has("recruitment.manage") && ["recruitment", "Recruiter dashboard"],
        has("recruitment.manage") && ["jobs", "Job openings"],
        has("recruitment.manage") && ["rcandidates", "Candidates"],
        staff && (me.interviewer || has("recruitment.manage")) && ["feedback", "Interview feedback"],
        has("recruitment.manage") && typeof mayChat === "function" && mayChat() && ["rchats", "Chat inbox"],
        staff && ["refer", "Refer A Candidate"],
        (me.is_manager || me.hiring_team) &&
          !has("recruitment.manage") && ["requisitions", "Requisitions & applicants"],
      ],
    ],
    // Learning: courses to take for every employee; building courses for anyone who manages them
    // (HR, admins and the platform owner), straight to the Manage courses tab.
    [
      "LMS",
      "✎",
      [
        staff && ["learning", "My Courses"],
        has("performance.manage") && ["lmsmanage", "Manage courses"],
      ],
    ],
    ["Reimbursement", "₹", [staff && ["myclaims", "My Claim"]]],
    [
      "Connect",
      "✆",
      [
        staff && ["chat", 'Messages<span id="chat-n" class="nav-n"></span>'],
        (staff || has("bot.manage")) && ["laxmi", "Ask Laxmi"],
        (me.permissions ?? []).length > 0 && ["hrguide", "HR Guide"],
        ["helpdesk", "Helpdesk"],
        staff && ["concerns", "Raise a concern"],
        staff && ["surveys", "Surveys"],
      ],
    ],
    // Field Force is a separate module: its menu appears only when the server has it on.
    [
      "Field Force",
      "⚑",
      config.features?.field_force
        ? [
            has("attendance.read") && ["fieldforce", "Activation"],
            me.is_manager && !has("attendance.read") && ["fieldforce", "My field team"],
          ]
        : [],
    ],
    [
      "Administration",
      "⚙",
      [
        has("insights.read") && ["commandcentre", "HR Command Centre"],
        has("insights.read") && ["insights", "Insights"],
        (has("employees.read") || has("attendance.read") || has("leave.read") || has("payroll.read")) && [
          "customreports",
          "Custom reports",
        ],
        has("employees.read") && ["employees", "Employees"],
        has("org.read") && ["organization", "Organization"],
        has("attendance.read") && ["attendance", "Attendance records"],
        has("attendance.read") && ["punchmap", "Punch map"],
        has("org.read") && ["workplaces", "Workplaces"],
        has("attendance.read") && ["muster", "Monthly muster"],
        has("leave.manage") && ["leaveadmin", "Leave & holidays"],
        has("payroll.read") && ["payroll", "Payroll"],
        has("budget.read") && ["budgets", "Branch budgets"],
        (has("recruitment.manage") || has("exit.manage")) && [
          "hiring",
          "Onboarding & exits",
        ],
        has("recruitment.manage") && ["rms", "RMS (resumes)"],
        has("devices.manage") && ["devices", "Devices"],
        has("roles.assign") && ["roles", "Roles & rights"],
        has("branding.manage") && ["branding", "Appearance & branding"],
        has("security.read") && ["security", "Security"],
        ((me.case_kinds ?? []).length > 0 || has("roles.assign")) && ["cases", "Cases"],
        has("surveys.manage") && ["surveyadmin", "Engagement surveys"],
        has("audit.read") && ["audit", "Activity log"],
      ],
    ],
  ]
    .map(([label, icon, items]) => [label, icon, items.filter(Boolean)])
    .filter(([, , items]) => items.length);
}
// Menu icons: one outline set (24 px grid, 1.8 stroke), drawn inline so the page needs
// nothing from outside. Decorative beside their labels, so hidden from screen readers.
const NAV_ICONS = {
  Home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>',
  Overview: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  Attendance: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  Leave: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  TDS: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  Employee: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  Documents: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  PMR: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  Recruitment: '<circle cx="10" cy="8" r="4"/><path d="M2 21a8 8 0 0 1 16 0"/><path d="M19 8v6M16 11h6"/>',
  LMS: '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5"/>',
  Reimbursement: '<path d="M6 4h12M6 9h12M9 4c6 0 6 10 0 10H6l8 7"/>',
  Connect: '<path d="M21 12a8 8 0 0 1-11.6 7.1L3 21l1.9-6.4A8 8 0 1 1 21 12z"/>',
  "Field Force": '<path d="M12 21s-7-6.1-7-11.5A7 7 0 0 1 19 9.5C19 14.9 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  Administration: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
};
const darkTheme = () => document.documentElement.dataset.theme !== "light";
// Day (red and white) or Night (dark command centre). Until someone picks, it follows the
// computer's or phone's own light/dark setting; a pick is remembered on this browser.
function themeToggle() {
  const dark = darkTheme();
  return `<div class="theme-switch" role="group" aria-label="Day or night look"><button type="button" data-theme-set="light" aria-pressed="${!dark}">${svgIcon("sun")}<span>Day</span></button><button type="button" data-theme-set="dark" aria-pressed="${dark}">${svgIcon("moon")}<span>Night</span></button></div>`;
}
function wireThemeToggle() {
  document.querySelectorAll("[data-theme-set]").forEach(
    (b) =>
      (b.onclick = () => {
        const next = b.dataset.themeSet;
        document.documentElement.dataset.theme = next;
        try {
          localStorage.setItem("hrms-theme", next);
        } catch {
          /* the switch still works for this visit */
        }
        document
          .querySelectorAll("[data-theme-set]")
          .forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.themeSet === next)));
      }),
  );
}
const svgIcon = (name, fallback = "") =>
  NAV_ICONS[name]
    ? `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${NAV_ICONS[name]}</svg>`
    : `<span aria-hidden="true">${fallback}</span>`;
// Set when the person picks a page from the menu, so focus moves to the new page's content.
let focusContent = false;

let navOpen = null;
// On phones the sidebar is a drawer opened from the top bar; it closes on a choice,
// on the backdrop and on Escape, and hands focus back to the menu button.
function wireMenuDrawer() {
  const layout = document.querySelector(".layout");
  const toggle = document.querySelector("#menu-toggle");
  const backdrop = document.querySelector("#nav-backdrop");
  const set = (open) => {
    layout.classList.toggle("nav-open", open);
    backdrop.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    document.body.classList.toggle("no-scroll", open);
    if (open) document.querySelector("#sidebar .nav button")?.focus();
  };
  toggle.onclick = () => set(!layout.classList.contains("nav-open"));
  backdrop.onclick = () => (set(false), toggle.focus());
  document.querySelector("#sidebar").onkeydown = (e) => {
    if (e.key === "Escape" && layout.classList.contains("nav-open")) {
      set(false);
      toggle.focus();
    }
  };
  document.body.classList.remove("no-scroll");
}
// Tables become stacked cards on phones (see styles.css): each cell is labelled with its
// column heading. Runs on every change to the page, so new tables and dialogs are covered.
function labelTables() {
  document.querySelectorAll("table").forEach((t) => {
    const heads = [...(t.tHead?.rows[0]?.cells ?? [])].flatMap((th) =>
      Array(th.colSpan || 1).fill(th.textContent.trim()),
    );
    if (!heads.length || t.classList.contains("table-keep")) return;
    t.classList.add("stackable");
    for (const body of [...t.tBodies, ...(t.tFoot ? [t.tFoot] : [])])
      for (const row of body.rows) {
        let i = 0;
        for (const cell of row.cells) {
          if (heads[i] && !cell.dataset.label) cell.dataset.label = heads[i];
          i += cell.colSpan || 1;
        }
      }
  });
}
// Mutation callbacks already come in batches, before the page is painted.
new MutationObserver(labelTables).observe(document.documentElement, { childList: true, subtree: true });
function shell() {
  const groups = navGroups();
  const current = groups.find(([, , items]) =>
    items.some(([id]) => id === page),
  )?.[0];
  if (navOpen === null || current !== navOpen) navOpen = current ?? null;
  const scope = activeCompany || me.company_id;
  const nav = groups
    .map(([label, icon, items]) =>
      items.length === 1 && ["Home", "Overview"].includes(label)
        ? `<button data-page="${items[0][0]}" class="${page === items[0][0] ? "selected" : ""}"${page === items[0][0] ? ' aria-current="page"' : ""}><span class="nav-icon">${svgIcon(label, icon)}</span>${items[0][1]}</button>`
        : `<button type="button" class="nav-group ${label === navOpen ? "open" : ""}" data-group="${esc(label)}" aria-expanded="${label === navOpen}"><span class="nav-icon">${svgIcon(label, icon)}</span>${esc(label)}<span class="chev" aria-hidden="true">›</span></button><div class="nav-sub" ${label === navOpen ? "" : "hidden"}>${items.map(([id, text]) => `<button data-page="${id}" class="${page === id ? "selected" : ""}"${page === id ? ' aria-current="page"' : ""}>${text}</button>`).join("")}</div>`,
    )
    .join("");
  const sub = [me.employee_code, me.designation].filter(Boolean);
  app.innerHTML = `<a class="skip-link" href="#content">Skip to main content</a><div class="layout"><aside class="sidebar" id="sidebar" aria-label="Main menu">${brand()}<nav class="nav">${nav}</nav><div class="sidebar-foot"><div class="drawer-theme">${themeToggle()}</div><strong>${esc(me.company?.name || config.company)}</strong>${esc(config.timezone)}</div></aside><div class="nav-backdrop" id="nav-backdrop" hidden></div><main class="main"><header class="topbar"><div class="topbar-left"><button type="button" class="ghost menu-toggle" id="menu-toggle" aria-label="Open menu" aria-controls="sidebar" aria-expanded="false">${svgIcon("menu")}</button>${me.role === "super_admin" ? "" : '<div class="people-search"><input id="people-q" type="search" placeholder="Search people" aria-label="Search people across the company" autocomplete="off"><div id="people-out" class="people-out" hidden></div></div>'}</div><div class="user">${companies.length > 1 ? `<select id="company" aria-label="Company">${companies.map((c) => `<option value="${c.id}" ${c.id === scope ? "selected" : ""}>${esc(c.name)}${c.active ? "" : " (inactive)"}</option>`).join("")}</select>` : ""}${themeToggle()}<button class="ghost bell" id="bell" aria-label="Notifications">${svgIcon("bell")}<span id="bell-n" class="bell-n"></span></button><div class="me-menu"><button type="button" class="me-button" id="me-button" aria-haspopup="true" aria-expanded="false">${avatarHtml(me)}<span class="me-text"><strong>${esc(sub[0] || me.name)}</strong><small>${esc(sub[1] || (sub[0] ? me.name : ""))}</small></span><span class="chev" aria-hidden="true">⌄</span></button><div class="me-drop" id="me-drop" hidden><div class="me-name">${esc(me.name)}</div><button type="button" data-page="profile">Personal Information</button><button type="button" id="password">Change Password</button><button type="button" id="logout">Log Out</button></div></div></div></header><section class="content" id="content" tabindex="-1"><div class="loading">Loading…</div></section><footer class="foot">© ${new Date().getFullYear()}, ${esc(me.company?.name || config.company)}</footer></main></div>`;
  document.querySelectorAll("[data-group]").forEach(
    (b) =>
      (b.onclick = () => {
        const opening = navOpen !== b.dataset.group;
        navOpen = opening ? b.dataset.group : "";
        document.querySelectorAll("[data-group]").forEach((g) => {
          const on = opening && g === b;
          g.classList.toggle("open", on);
          g.setAttribute("aria-expanded", on);
          g.nextElementSibling.hidden = !on;
        });
      }),
  );
  wireMenuDrawer();
  const drop = document.querySelector("#me-drop");
  document.querySelector("#me-button").onclick = (e) => {
    e.stopPropagation();
    drop.hidden = !drop.hidden;
    e.currentTarget.setAttribute("aria-expanded", !drop.hidden);
  };
  if (!shell.wired) {
    shell.wired = true;
    document.addEventListener("click", (e) => {
      const d = document.querySelector("#me-drop");
      if (d && !e.target.closest(".me-menu")) d.hidden = true;
    });
  }
  bellInit();
  wireThemeToggle();
  chatInit();
  peopleSearch();
  document.querySelector("#company")?.addEventListener("change", async (e) => {
    activeCompany =
      Number(e.target.value) === me.company_id ? null : Number(e.target.value);
    try {
      await loadMe();
    } catch (err) {
      notice(err.message, true);
    }
    await render();
  });
  document.querySelectorAll("[data-page]").forEach(
    (b) =>
      (b.onclick = async () => {
        page = b.dataset.page;
        focusContent = true;
        await render();
      }),
  );
  if (focusContent) {
    focusContent = false;
    document.querySelector("#content")?.focus();
  }
  document.querySelector("#logout").onclick = (e) =>
    busy(e.target, async () => {
      await api("/logout", {});
      me = null;
      activeCompany = null;
      login();
    });
  document.querySelector("#password").onclick = () => passwordDialog();
}
function heading(title, subtitle, action = "") {
  return `<div class="heading"><div><div class="eyebrow">People operations</div><h1>${esc(title)}</h1><p class="muted">${esc(subtitle)}</p></div>${action}</div>`;
}
const reasonLabels = {
  late_in: "late in",
  early_out: "left early",
  missed_out: "no punch-out",
};
function dayCell(s) {
  const reasons = JSON.parse(s.half_day_reasons || "[]")
    .map((r) => reasonLabels[r] || r)
    .join(", ");
  if (s.source === "od_punch")
    return `<span class="pill">OD</span><small>${esc(s.od_purpose || "")}${s.out_at ? " · waiting for approval" : " · on duty now"}</small>`;
  if (s.source === "od_rejected")
    return `<span class="pill">Absent</span><small>OD not approved</small>`;
  const origin = {
    regularized: "corrected",
    on_duty: s.od_purpose ? `on duty (OD punch): ${esc(s.od_purpose)}` : "on duty",
    work_from_home: "work from home",
  }[s.source];
  if (origin && s.day_type)
    return `<span class="pill ${s.day_type === "half_day" ? "" : "neutral"}">${s.day_type === "half_day" ? "Half day" : "Full day"}</span><small>${origin}</small>`;
  if (s.day_type === "half_day")
    return `<span class="pill">Half day</span><small>${esc(reasons)}${s.out_at ? "" : " · still working"}</small>`;
  if (s.day_type === "full_day")
    return `<span class="pill neutral">Full day</span>`;
  return s.required_out_at
    ? `<small>Out after ${time(s.required_out_at)} for a full day</small>`
    : "—";
}
// Long lists (thousands of people) are shown 100 at a time with a search box. The rows
// are already loaded; `wire` re-attaches the row buttons after every redraw.
function pagedList(el, rows, { head, row, text, wire, size = 100, label = "rows", placeholder = "Search name or code", state = { q: "", page: 0 } }) {
  let { q, page } = state;
  el.innerHTML = `<div class="pl-bar"><input type="search" class="pl-q" placeholder="${esc(placeholder)}" aria-label="Search"><span class="muted pl-info"></span><span class="spacer"></span><button type="button" class="ghost pl-prev">← Previous</button><button type="button" class="ghost pl-next">Next →</button></div><div class="pl-body"></div>`;
  const [input_, info, prev, next, body] = [".pl-q", ".pl-info", ".pl-prev", ".pl-next", ".pl-body"].map((s) => el.querySelector(s));
  const draw = () => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = words.length ? rows.filter((r) => words.every((w) => text(r).toLowerCase().includes(w))) : rows;
    const pages = Math.max(1, Math.ceil(shown.length / size));
    page = Math.min(page, pages - 1);
    body.innerHTML = shown.length
      ? `<div class="table-wrap"><table><thead>${head}</thead><tbody>${shown.slice(page * size, (page + 1) * size).map(row).join("")}</tbody></table></div>`
      : empty("Nothing found", words.length ? "No rows match the search." : "Nothing to show yet.");
    info.textContent = `${shown.length.toLocaleString("en-IN")} ${label}${pages > 1 ? ` · page ${page + 1} of ${pages}` : ""}`;
    prev.hidden = next.hidden = pages <= 1;
    prev.disabled = page === 0;
    next.disabled = page >= pages - 1;
    Object.assign(state, { q, page });
    wire?.(body);
  };
  input_.value = q;
  let timer;
  input_.oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(() => ((q = input_.value), (page = 0), draw()), 200);
  };
  prev.onclick = () => (page--, draw());
  next.onclick = () => (page++, draw());
  draw();
}
// The same bar for lists the server pages: `load(page, q)` resolves to { rows, total, page_size }.
async function serverPagedList(el, { load, render: draw, label = "rows", placeholder = "Search name or code" }) {
  let q = "",
    page = 0;
  el.innerHTML = `<div class="pl-bar"><input type="search" class="pl-q" placeholder="${esc(placeholder)}" aria-label="Search"><span class="muted pl-info"></span><span class="spacer"></span><button type="button" class="ghost pl-prev">← Previous</button><button type="button" class="ghost pl-next">Next →</button></div><div class="pl-body">Loading…</div>`;
  const [input_, info, prev, next, body] = [".pl-q", ".pl-info", ".pl-prev", ".pl-next", ".pl-body"].map((s) => el.querySelector(s));
  const go = async () => {
    const d = await load(page, q);
    const pages = Math.max(1, Math.ceil(d.total / d.page_size));
    body.innerHTML = draw(d.rows);
    info.textContent = `${d.total.toLocaleString("en-IN")} ${label}${pages > 1 ? ` · page ${page + 1} of ${pages}` : ""}`;
    prev.hidden = next.hidden = pages <= 1;
    prev.disabled = page === 0;
    next.disabled = page >= pages - 1;
  };
  let timer;
  input_.oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(() => ((q = input_.value), (page = 0), void go()), 300);
  };
  prev.onclick = () => (page--, void go());
  next.onclick = () => (page++, void go());
  await go();
}
function table(rows) {
  return rows.length
    ? `<div class="table-wrap"><table><thead><tr><th>Employee</th><th>Workplace</th><th>Punch in</th><th>Punch out</th><th>Hours</th><th>Status</th><th>Day</th><th>GPS records</th><th>Selfie</th></tr></thead><tbody>${rows.map((s) => `<tr><td><div class="person"><span class="avatar">${initials(s.employee_name || me.name)}</span><div>${esc(s.employee_name || me.name)}<small>${esc(s.email || me.email)}</small></div></div></td><td>${esc(s.workplace_name)}</td><td>${time(s.in_at)}</td><td>${time(s.out_at)}</td><td>${(((s.out_at ? Date.parse(s.out_at) : Date.now()) - Date.parse(s.in_at)) / 3600000).toFixed(2)}</td><td><span class="pill ${s.out_at ? "neutral" : ""}">${s.out_at ? "Completed" : "Working"}</span></td><td>${dayCell(s)}</td><td><a href="https://www.google.com/maps?q=${s.in_latitude},${s.in_longitude}" target="_blank" rel="noreferrer">In · ±${Math.round(s.in_accuracy)}m ↗</a>${s.out_at ? `<small><a href="https://www.google.com/maps?q=${s.out_latitude},${s.out_longitude}" target="_blank" rel="noreferrer">Out · ±${Math.round(s.out_accuracy)}m ↗</a></small>` : ""}</td><td>${Number(s.selfies) && has("attendance.read") && s.employee_name ? `<button class="ghost" data-selfie="${s.id}">View</button>` : "—"}</td></tr>`).join("")}</tbody></table></div>`
    : empty("No attendance records yet", "Recorded punches will appear here.");
}
let renderId = 0;
// A transfer waiting for the employee's acknowledgement pops up once per visit. "Remind me
// later" works twice; the third time it must be acknowledged.
let ackChecked = false;
async function transferAckCheck() {
  if (ackChecked || me.must_change_password || me.needs_2fa) return;
  ackChecked = true;
  const list = await api("/me/acknowledgements").catch(() => []);
  const a = list[0];
  if (!a) return;
  document.querySelector(".ack-pop")?.remove();
  const pop = document.createElement("div");
  pop.className = "rehire-pop ack-pop";
  pop.setAttribute("role", "alertdialog");
  pop.innerHTML = `<div class="rehire-box"><h2>You are being transferred</h2><p>From ${fmtDate(a.effective_date)}</p>${a.details.map((d) => `<p><strong>${esc(d)}</strong></p>`).join("")}${a.note ? `<p>${esc(a.note)}</p>` : ""}<p class="muted">${a.can_skip ? `You can choose "Remind me later" ${a.skips_left} more ${a.skips_left === 1 ? "time" : "times"}.` : "You have skipped this twice. Please acknowledge to continue."}</p><p class="error-text" id="ack-err"></p><div class="actions"><button id="ack-yes">I acknowledge</button>${a.can_skip ? '<button class="secondary" id="ack-later">Remind me later</button>' : ""}</div></div>`;
  document.body.append(pop);
  const act = (action) => async () => {
    try {
      await api(`/me/acknowledgements/${a.id}`, { action });
      pop.remove();
      if (action === "acknowledge") notice("Thank you. Your acknowledgement is recorded.");
      if (list.length > 1) {
        ackChecked = false;
        void transferAckCheck();
      }
    } catch (e) {
      pop.querySelector("#ack-err").textContent = e.message;
    }
  };
  pop.querySelector("#ack-yes").onclick = act("acknowledge");
  pop.querySelector("#ack-later")?.addEventListener("click", act("skip"));
}
// First day: the appointment letter, accepted by typing one's name, before anything else.
async function appointmentGate(id) {
  const d = await api("/my-appointment");
  if (id !== renderId) return;
  const l = d.letter;
  document.querySelector("#content").innerHTML =
    heading("Welcome! First, your appointment letter", "Please read it and accept it to continue with your first-day steps.") +
    `<div class="card"><div class="join-letter">${l ? l.paragraphs.map((p) => `<p>${esc(p)}</p>`).join("") + `<p><strong>${esc(l.signoff)}</strong></p>` : "<p>Your appointment letter is with HR. Please accept below to confirm your appointment.</p>"}</div><form id="appt-accept"><label>To accept, type your full name: <em>${esc(d.name)}</em><input name="full_name" autocomplete="name" required maxlength="100"></label><div class="actions spaced"><button type="submit">I accept my appointment letter</button></div></form></div>`;
  document.querySelector("#appt-accept").onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api("/my-appointment/accept", { full_name: e.target.full_name.value });
      me.appointment_pending = false;
      notice("Thank you. Welcome aboard!");
      page = landing();
      await render();
    } catch (err) {
      notice(err.message, true);
    }
  };
}
async function render() {
  const id = ++renderId;
  // Announcements are on the front page (older alerts still link to the old page).
  if (page === "announcements") page = landing();
  shell();
  void transferAckCheck();
  if (me.needs_2fa) {
    document.querySelector("#content").innerHTML = heading(
      "Turn on two-factor login",
      "Your company requires it for accounts with HR or admin rights. It takes a minute with an authenticator app on your phone.",
    );
    await twoFactorSetupCard(id, true);
    return;
  }
  if (me.appointment_pending && !me.must_change_password) {
    await appointmentGate(id);
    return;
  }
  if (me.must_change_password) {
    document.querySelector("#content").innerHTML =
      heading(
        "Set your password",
        "Change your temporary password to activate your account.",
      ) + '<button id="change-now">Change password</button>';
    document.querySelector("#change-now").onclick = () => passwordDialog(true);
    passwordDialog(true);
    return;
  }
  try {
    if (page === "mine") return await employeeView(id);
    if (page === "myattendance") return await myAttendancePage(id);
    if (page === "profile") return await profileView(id);
    if (page === "team") return await teamView(id);
    if (page === "timeoff") return await timeOffPage(id);
    if (page === "approvals") return await approvalsPage(id);
    if (page === "leaveadmin") return await leaveAdminPage(id);
    if (page === "muster") return await musterPage(id);
    if (page === "payroll") return await payrollPage(id);
    if (page === "payslips") return await payslipsPage(id);
    if (page === "myclaims") return await myClaimsPage(id);
    if (page === "myemployment") return await myEmploymentPage(id);
    if (page === "insights") return await insightsPage(id);
    if (page === "customreports") return await customReportsPage(id);
    if (page === "punchmap") return await punchMapPage(id);
    if (page === "fieldforce") return await fieldActivationPage(id);
    if (page === "concerns") return await concernsPage(id);
    if (page === "cases") return await casesPage(id);
    if (page === "surveys") return await surveysPage(id);
    if (page === "surveyadmin") return await surveyAdminPage(id);
    if (page === "performance") return await performancePage(id);
    if (page === "learning") return await learningPage(id);
    if (page === "lmsmanage") return await learningPage(id, "manage");
    if (page === "requisitions") return await requisitionsPage(id);
    if (page === "directory") return await directoryPage(id);
    if (page === "orgchart") return await orgChartPage(id);
    if (page === "teamcal") return await teamCalendarPage(id);
    if (page === "refer") return await referPage(id);
    if (page === "documents") return await documentsPage(id);
    if (page === "roles") return await rolesPage(id);
    if (page === "commandcentre") return await commandCentrePage(id);
    if (page === "rms") return await rmsPage(id);
    if (page === "helpdesk") return await helpdeskPage(id);
    if (page === "policies") return await policiesPage(id);
    if (page === "chat") return await chatPage(id);
    if (page === "laxmi") return await laxmiPage(id);
    if (page === "hrguide") return await hrGuidePage(id);
    if (page === "budgets") return await budgetsPage(id);
    if (page === "branding") return await brandingPage(id);
    if (["hiring", ...Object.keys(RECRUIT_PAGES)].includes(page)) return await hiringPage(id);
    if (page === "feedback") return await interviewFeedbackPage(id);
    if (page === "overview") {
      await hrDashboardPage(id);
    } else if (page === "employees") {
      await employeesPage(id);
      await importPeopleCard(id);
    } else if (page === "organization") {
      await organizationPage(id);
    } else if (page === "workplaces") {
      const sites = await api("/admin/workplaces");
      if (id !== renderId) return;
      document.querySelector("#content").innerHTML =
        heading(
          "Workplaces",
          "Define where your employees can begin and end their day.",
          has("workplaces.manage")
            ? '<button id="add">+ Add workplace</button>'
            : "",
        ) +
        `<div class="card">${sites.length ? sites.map((s) => `<div class="site"><h3>${esc(s.name)}</h3><p class="muted">${s.branch_name ? `${esc(s.branch_name)} · ` : ""}${s.latitude}, ${s.longitude} · Maximum GPS uncertainty ${s.max_accuracy} m</p><span class="pill">${s.radius} m allowed radius</span> <a href="https://www.google.com/maps?q=${s.latitude},${s.longitude}" target="_blank" rel="noreferrer">View on map ↗</a></div>`).join("") : empty("A place to start", "Add your office coordinates and the allowed attendance radius.")}</div><p class="muted">Workplace boundaries are fixed after creation. Add a new workplace to change a boundary, then reassign employees after their shifts end.</p>`;
      document
        .querySelector("#add")
        ?.addEventListener("click", () => workplaceDialog());
      await selfieSettingCard(id);
      await odPunchCard(id);
      await overtimeSettingsCard(id);
      await shiftPolicyCard(id);
      await rosterCard(id);
      await importCard(id);
    } else if (page === "attendance") {
      document.querySelector("#content").innerHTML =
        heading(
          "Attendance records",
          `Dates use ${config.timezone}. Records are grouped by punch-in date.`,
        ) +
        `<div class="card"><form class="filters" id="filters"><label>From<input type="date" name="from" value="${today()}" required></label><label>To<input type="date" name="to" value="${today()}" required></label><button>Apply filters</button><button type="button" class="secondary" id="export">↓ Export CSV</button></form></div><div class="card" id="records">Loading records…</div>`;
      let query = new URLSearchParams(
        new FormData(document.querySelector("#filters")),
      );
      const load = () =>
        serverPagedList(document.querySelector("#records"), {
          load: (p, q) => api(`/admin/attendance?${query}&page=${p}&q=${encodeURIComponent(q)}`),
          render: table,
          label: "records",
        });
      document.querySelector("#filters").onsubmit = (e) => {
        e.preventDefault();
        busy(e.submitter, async () => {
          query = new URLSearchParams(new FormData(e.target));
          await load();
        });
      };
      document.querySelector("#export").onclick = (e) =>
        busy(e.target, () =>
          download(`/admin/export?${query}`, "attendance.csv"),
        );
      await load();
    } else if (page === "devices") {
      const devices = await api("/admin/devices");
      if (id !== renderId) return;
      const pendingCount = devices.filter((d) => d.status === "pending").length;
      document.querySelector("#content").innerHTML =
        heading(
          "Registered phones",
          "Each employee can record attendance from one approved phone. Approve a phone only after confirming the employee just registered it.",
        ) +
        `<div class="card"><div class="card-head"><div><h2>Phones</h2><p class="muted">Approving a new phone replaces the employee's current one.</p></div><span class="pill ${pendingCount ? "" : "neutral"}">${pendingCount} awaiting approval</span></div><div id="dev-list"></div></div>`;
      pagedList(document.querySelector("#dev-list"), devices, {
        head: "<tr><th>Employee</th><th>Phone</th><th>Registered</th><th>Last used</th><th>Status</th><th></th></tr>",
        row: (d) =>
          `<tr><td>${esc(d.employee_name)}<br><small>${esc(d.employee_code || "")} · ${esc(d.email)}</small></td><td>${esc([d.platform, d.model].filter(Boolean).join(" · "))}</td><td>${time(d.registered_at)}</td><td>${time(d.last_seen_at)}</td><td><span class="pill ${d.status === "approved" ? "" : "neutral"}">${esc(d.status)}</span></td><td>${d.status !== "approved" ? `<button class="secondary" data-device="${d.id}" data-status="approved">Approve</button> ` : ""}${d.status !== "revoked" ? `<button class="ghost" data-device="${d.id}" data-status="revoked">Remove</button>` : ""}</td></tr>`,
        text: (d) => `${d.employee_name} ${d.employee_code || ""} ${d.email} ${d.status} ${d.model || ""}`,
        label: "phones",
        placeholder: "Search name, code, email or status (e.g. pending)",
        wire: (el) =>
          el.querySelectorAll("[data-device]").forEach(
            (b) =>
              (b.onclick = () =>
                busy(b, async () => {
                  await api(`/admin/devices/${b.dataset.device}`, { status: b.dataset.status }, "PATCH");
                  notice(b.dataset.status === "approved" ? "Phone approved." : "Phone removed.");
                  await render();
                })),
          ),
      });
    } else if (page === "security") {
      const events = await api("/admin/security-events");
      if (id !== renderId) return;
      setTimeout(() => void securityPolicyCard(id));
      const labels = {
        mock_location: "Mock location",
        emulator: "Emulator",
        rooted_device: "Rooted device",
        impossible_travel: "Impossible travel",
        repeated_exact_coordinates: "Identical coordinates",
        web_punch_blocked: "Web punch attempt",
        device_unknown: "Unknown phone",
        device_pending: "Unapproved phone",
        device_revoked: "Removed phone",
        outside_geofence: "Outside workplace",
        gps_accuracy: "Weak GPS",
        stale_location: "Stale location",
      };
      document.querySelector("#content").innerHTML =
        heading(
          "Security events",
          "Refused punch attempts and punches with warning signs. Review anything unusual with the employee.",
        ) +
        `<div class="card">${
          events.length
            ? `<div class="table-wrap"><table><thead><tr><th>When</th><th>Employee</th><th>Action</th><th>Result</th><th>Signals</th><th>Detail</th></tr></thead><tbody>${events
                .map(
                  (e) =>
                    `<tr><td>${time(e.created_at)}</td><td>${esc(e.employee_name)}</td><td>${esc(e.action ?? "—")}</td><td><span class="pill ${e.outcome === "accepted" ? "neutral" : ""}">${esc(e.outcome)}</span></td><td>${JSON.parse(
                      e.flags,
                    )
                      .map((f) => esc(labels[f] || f))
                      .join(
                        ", ",
                      )}</td><td><small>${esc(e.reason ?? "")}</small></td></tr>`,
                )
                .join("")}</tbody></table></div>`
            : empty("Nothing to review", "No refused or flagged punches yet.")
        }</div>`;
    } else {
      const [logs, store] = await Promise.all([
        api("/admin/audit"),
        api("/admin/storage"),
      ]);
      if (id !== renderId) return;
      const mb = (n) => (n / 1048576).toFixed(n >= 104857600 ? 0 : 1);
      document.querySelector("#content").innerHTML =
        heading(
          "Activity log",
          "Account, workplace and attendance events, newest first. Enter an employee code to see one employee's full history.",
        ) +
        `<div class="card"><h2>Storage</h2><p>${mb(store.database_bytes)} MB of ${mb(store.limit_bytes)} MB used (${store.percent}%)${store.percent >= 80 ? ' <span class="pill">Nearly full</span>' : ""}</p><p class="muted">${store.documents.count} documents (${mb(store.documents.bytes)} MB) · ${store.selfies.count} punch selfies (${mb(store.selfies.bytes)} MB, deleted after 90 days).</p></div>` +
        `<div class="card"><form id="audit-find" class="audit-find"><label>Employee code<input name="employee" placeholder="e.g. LIFC0123" autocomplete="off"></label><button type="submit">Show history</button><button type="button" class="secondary" id="audit-all" hidden>Show everyone</button></form><p class="muted" id="audit-who"></p><div id="audit-list"></div><p class="center"><button type="button" class="secondary" id="audit-more" hidden>Load older entries</button></p></div>`;
      auditLog(logs);
    }
  } catch (e) {
    notice(e.message, true);
    if (id === renderId && document.querySelector("#content"))
      document.querySelector("#content").innerHTML =
        '<p class="error-text">This view could not be loaded. Please refresh or sign in again.</p>';
  }
}
// The activity log list: each entry shows who did it and whom it was about, by name and
// employee code. Clicking a person opens that person's history.
function auditLog(first) {
  const list = document.querySelector("#audit-list");
  const more = document.querySelector("#audit-more");
  const who = document.querySelector("#audit-who");
  const all = document.querySelector("#audit-all");
  const form = document.querySelector("#audit-find");
  let employee = "";
  const person = (name, code, id) =>
    name
      ? `<a href="#" class="audit-person" data-pick="${esc(code || String(id))}">${esc(name)}${code ? ` <span class="muted">(${esc(code)})</span>` : ""}</a>`
      : "System";
  const row = (l) =>
    `<div class="activity"><strong>${person(l.actor_name, l.actor_code, l.actor_id)}</strong> · ${esc(l.action.replaceAll("_", " "))}${l.subject_id && l.subject_id !== l.actor_id ? ` · about ${person(l.subject_name, l.subject_code, l.subject_id)}` : ""}<br><small>${time(l.created_at)} · ${esc(l.detail)}</small></div>`;
  const show = (rows, append) => {
    list.insertAdjacentHTML(append ? "beforeend" : "afterbegin", rows.map(row).join(""));
    if (!append && !rows.length) list.innerHTML = empty("No events yet", "Activity will appear here.");
    more.hidden = rows.length < 100;
    more.dataset.before = rows.length ? rows[rows.length - 1].id : "";
  };
  const load = async (append) => {
    const q = new URLSearchParams();
    if (employee) q.set("employee", employee);
    if (append && more.dataset.before) q.set("before", more.dataset.before);
    const r = await api(`/admin/audit${q.size ? `?${q}` : ""}`);
    const rows = Array.isArray(r) ? r : r.entries;
    if (!append) list.innerHTML = "";
    who.textContent = r.employee
      ? `History of ${r.employee.name}${r.employee.employee_code ? ` (${r.employee.employee_code})` : ""}: what they did and what was done to their record.`
      : "";
    all.hidden = !employee;
    show(rows, append);
  };
  const pick = async (code) => {
    employee = code;
    form.employee.value = code;
    try {
      await load(false);
    } catch (e) {
      notice(e.message, true);
    }
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    pick(form.employee.value.trim());
  };
  all.onclick = () => pick("");
  more.onclick = () => load(true).catch((e) => notice(e.message, true));
  list.onclick = (e) => {
    const a = e.target.closest(".audit-person");
    if (!a) return;
    e.preventDefault();
    pick(a.dataset.pick);
  };
  show(first, false);
}
function dialog(title, fields, onSubmit, mandatory = false) {
  document.querySelector("dialog")?.remove();
  const d = document.createElement("dialog");
  d.innerHTML = `<h2>${esc(title)}</h2><form><div class="form-grid">${fields}</div><p class="error-text" id="form-error" role="alert"></p><div class="form-actions">${mandatory ? "" : '<button type="button" class="secondary" id="cancel">Cancel</button>'}<button type="submit">Save</button></div></form>`;
  document.body.append(d);
  d.showModal();
  d.querySelector("#cancel")?.addEventListener("click", () => d.remove());
  if (mandatory) d.oncancel = (e) => e.preventDefault();
  d.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    e.submitter.disabled = true;
    try {
      await onSubmit(Object.fromEntries(new FormData(e.target)));
      d.remove();
      await render();
    } catch (err) {
      d.querySelector("#form-error").textContent = err.message;
    } finally {
      e.submitter.disabled = false;
    }
  };
}
const EMPLOYMENT = {
  full_time: "Full time",
  part_time: "Part time",
  contract: "Contract",
  intern: "Intern",
  consultant: "Consultant",
};
const ROLE_LABELS = {
  super_admin: "Platform owner",
  admin: "Admin",
  hr: "HR",
  payroll: "Payroll",
  employee: "Employee",
  custom: "Custom role",
};
const roleLabel = (p) =>
  p.role === "custom"
    ? p.custom_role_name || ROLE_LABELS.custom
    : ROLE_LABELS[p.role] || p.role;
const assignable = () =>
  me.role === "super_admin"
    ? ["employee", "hr", "payroll", "admin", "super_admin"]
    : me.role === "admin"
      ? ["employee", "hr", "payroll", "admin"]
      : ["employee"];
// The role picker's choices: built-in roles, then the company's own roles as "custom:<id>".
const roleChoices = (roles, customRoles = []) => [
  ...roles.map((r) => [r, ROLE_LABELS[r]]),
  ...(roles.includes("admin")
    ? customRoles.map((r) => [`custom:${r.id}`, `${r.name} (custom)`])
    : []),
];
const options = (items, selected, blank = "— None —") =>
  `<option value="">${esc(blank)}</option>${items.map((o) => `<option value="${o.id}" ${o.id === selected ? "selected" : ""}>${esc(o.name)}${o.employee_code ? ` (${esc(o.employee_code)})` : ""}</option>`).join("")}`;
const input = (name, label, value = "", extra = "") =>
  `<label>${label}<input name="${name}" value="${esc(value)}" ${extra}></label>`;

// Temporary passwords for people who have not signed in yet: made new, shown once, downloadable.
async function tempPasswordsDialog() {
  const people = await api("/admin/employees/not-signed-in");
  if (!people.length) return notice("Everyone has signed in and chosen their own password.");
  dialog(
    "New temporary passwords",
    `<p class="full muted">For people who have not signed in yet. Each chosen person gets a new password, shown once on the next screen; their old one stops working. They sign in with their email and must choose their own password straight away.</p><div class="full check-grid">${people
      .map((p) => `<label class="check"><input type="checkbox" name="p" value="${p.id}" checked> ${esc(p.name)}<small>${esc(p.email)}${p.employee_code ? ` · ${esc(p.employee_code)}` : ""}</small></label>`)
      .join("")}</div>`,
    async () => {
      const ids = [...document.querySelectorAll('dialog [name="p"]')].filter((c) => c.checked).map((c) => Number(c.value));
      if (!ids.length) throw new Error("Choose at least one person.");
      const rows = await api("/admin/employees/temp-passwords", { ids });
      // After the dialog closes: the passwords, once, with a download.
      setTimeout(() => {
        viewDialog(
          "Temporary passwords",
          `<div class="callout">Shown only now. Download them and give each person their own privately.</div><div class="table-wrap"><table><thead><tr><th>Name</th><th>Email (username)</th><th>Temporary password</th></tr></thead><tbody>${rows
            .map((r) => `<tr><td>${esc(r.name)}<small>${esc(r.employee_code || "")}</small></td><td>${esc(r.email)}</td><td><code>${esc(r.temporary_password)}</code></td></tr>`)
            .join("")}</tbody></table></div><div class="actions"><button id="dl-temp">Download (CSV)</button></div>`,
        );
        document.querySelector("#dl-temp").onclick = () => {
          const url = URL.createObjectURL(
            new Blob(
              [
                "﻿employee_code,name,email,temporary_password\r\n" +
                  rows.map((r) => [r.employee_code ?? "", r.name, r.email, r.temporary_password].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\r\n"),
              ],
              { type: "text/csv" },
            ),
          );
          Object.assign(document.createElement("a"), { href: url, download: "temporary-passwords.csv" }).click();
          URL.revokeObjectURL(url);
        };
      }, 0);
    },
  );
}
async function employeesPage(id) {
  const org = await api("/admin/org");
  org.custom = await api("/custom-fields");
  org.roles = has("roles.assign") ? (await api("/admin/roles")).custom : [];
  if (id !== renderId) return;
  const limit = 25;
  let offset = 0;
  document.querySelector("#content").innerHTML =
    heading(
      "Your people",
      "Employee records, roles and reporting lines.",
      has("employees.write")
        ? '<div class="actions"><button class="secondary" id="temp-pw">New temporary passwords</button><button id="add">+ Add employee</button></div>'
        : "",
    ) +
    `<div class="card"><form class="filters" id="filters"><label>Search<input name="q" placeholder="Name, email or code"></label><label>Department<select name="department_id">${options(org.departments, null, "All")}</select></label><label>Branch<select name="branch_id">${options(org.branches, null, "All")}</select></label><label>Status<select name="active"><option value="1">Active</option><option value="0">Inactive</option><option value="">All</option></select></label><button>Search</button></form></div><div class="card" id="list">Loading…</div>`;
  const form = document.querySelector("#filters");
  const load = async () => {
    const params = new URLSearchParams();
    for (const [k, v] of new FormData(form)) if (v) params.set(k, v);
    params.set("limit", limit);
    params.set("offset", offset);
    const data = await api(`/admin/employees?${params}`);
    if (id !== renderId) return;
    const rows = data.items;
    document.querySelector("#list").innerHTML = rows.length
      ? `<div class="table-wrap"><table><thead><tr><th>Employee</th><th>Department</th><th>Reports to</th><th>Workplace</th><th>Role</th><th>Status</th><th></th></tr></thead><tbody>${rows.map((e) => `<tr><td><div class="person"><span class="avatar">${initials(e.name)}</span><div>${esc(e.name)}<small>${esc(e.employee_code || "")} · ${esc(e.email)}</small></div></div></td><td>${esc(e.department_name || "—")}<small>${esc(e.designation_name || "")}</small></td><td>${esc(e.manager_name || "—")}</td><td>${esc(e.workplace_name || "—")}</td><td>${esc(roleLabel(e))}</td><td><span class="pill ${e.active ? "" : "neutral"}">${e.active ? "Active" : "Inactive"}</span></td><td>${has("employees.write") ? `<button class="secondary" data-edit="${e.id}">Manage</button> <button class="ghost" data-p360="${e.id}" data-name="${esc(e.name)}">360°</button>` : ""}${has("employees.read") ? ` <button class="ghost" data-details="${e.id}" data-name="${esc(e.name)}">Details</button>` : ""}</td></tr>`).join("")}</tbody></table></div><div class="pager"><span class="muted">${offset + 1}–${offset + rows.length} of ${data.total}</span><button class="secondary" id="prev" ${offset ? "" : "disabled"}>← Previous</button><button class="secondary" id="next" ${offset + limit < data.total ? "" : "disabled"}>Next →</button></div>`
      : empty("No employees found", "Adjust the search or add an employee.");
    document
      .querySelector("#prev")
      ?.addEventListener("click", () =>
        busy(
          document.querySelector("#prev"),
          async () => ((offset -= limit), await load()),
        ),
      );
    document
      .querySelector("#next")
      ?.addEventListener("click", () =>
        busy(
          document.querySelector("#next"),
          async () => ((offset += limit), await load()),
        ),
      );
    document
      .querySelectorAll("[data-p360]")
      .forEach(
        (b) =>
          (b.onclick = () =>
            profile360Dialog(Number(b.dataset.p360), b.dataset.name)),
      );
    document.querySelectorAll("[data-details]").forEach(
      (b) =>
        (b.onclick = () =>
          busy(b, () =>
            employeeDetailsDialog(Number(b.dataset.details), b.dataset.name),
          )),
    );
    document
      .querySelectorAll("[data-edit]")
      .forEach(
        (b) =>
          (b.onclick = () =>
            busy(b, async () =>
              employeeDialog(
                org,
                await api(`/admin/employees/${b.dataset.edit}`),
              ),
            )),
      );
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    offset = 0;
    busy(e.submitter, load);
  };
  document
    .querySelector("#add")
    ?.addEventListener("click", () => employeeDialog(org));
  document.querySelector("#temp-pw")?.addEventListener("click", (e) => busy(e.currentTarget, tempPasswordsDialog));
  await load();
}

function employeeDialog(org, e) {
  const roles = assignable();
  const current =
    e?.role === "custom" ? `custom:${e.custom_role_id}` : e?.role || "employee";
  dialog(
    e ? "Manage employee" : "Add employee",
    `<div class="full"><strong>Account</strong></div>${e ? `<div class="full muted">${esc(e.email)}</div>${input("name", "Full name", e.name, 'maxlength="150" required')}` : `${input("name", "Full name", "", 'maxlength="150" required')}${input("email", "Email", "", 'type="email" required')}`}<label>${e ? "Reset password (optional)" : "Temporary password"}<input name="password" type="password" minlength="12" maxlength="128" autocomplete="new-password" ${e ? "" : "required"}></label>${roles.length > 1 && has("roles.assign") ? `<label>Role<select name="role">${roleChoices(roles, org.roles).map(([v, label]) => `<option value="${v}" ${v === current ? "selected" : ""}>${esc(label)}</option>`).join("")}</select></label>` : ""}${e ? `<label>Account status<select name="active"><option value="true" ${e.active ? "selected" : ""}>Active</option><option value="false" ${e.active ? "" : "selected"}>Inactive</option></select></label>` : ""}<div class="full"><strong>Job</strong></div>${input("employee_code", "Employee code", e?.employee_code || "", 'maxlength="30" placeholder="Auto-generated"')}<label>Employment type<select name="employment_type"><option value="">—</option>${Object.entries(
      EMPLOYMENT,
    )
      .map(
        ([k, v]) =>
          `<option value="${k}" ${k === e?.employment_type ? "selected" : ""}>${v}</option>`,
      )
      .join(
        "",
      )}</select></label><label>Department<select name="department_id">${options(org.departments, e?.department_id)}</select></label><label>Designation<select name="designation_id">${options(org.designations, e?.designation_id)}</select></label><label>Branch<select name="branch_id">${options(org.branches, e?.branch_id)}</select></label><label>Attendance workplace<select name="workplace_id">${options(org.workplaces, e?.workplace_id)}</select></label><label>Reports to<select name="manager_id">${options(
      org.managers.filter((m) => m.id !== e?.id),
      e?.manager_id,
    )}</select></label>${input("date_of_joining", "Date of joining", e?.date_of_joining || "", 'type="date"')}${input("division", "Division", e?.division || "", 'maxlength="80"')}${input("section", "Section", e?.section || "", 'maxlength="80"')}${input("employee_level", "Employee level", e?.employee_level || "", 'maxlength="40" placeholder="e.g. L3"')}${input("job_title_code", "Job title code", e?.job_title_code || "", 'maxlength="30"')}${orgExtraFields(org, e)}<div class="full"><strong>Personal</strong></div>${input("phone", "Phone", e?.phone || "", 'maxlength="20"')}${input("date_of_birth", "Date of birth", e?.date_of_birth || "", 'type="date"')}<label>Gender<select name="gender"><option value="">—</option>${["male", "female", "other"].map((g) => `<option value="${g}" ${g === e?.gender ? "selected" : ""}>${g[0].toUpperCase() + g.slice(1)}</option>`).join("")}</select></label>${input("address", "Address", e?.address || "", 'maxlength="300"')}<div class="full"><strong>Emergency contact</strong></div>${input("emergency_name", "Name", e?.emergency_name || "", 'maxlength="100"')}${input("emergency_phone", "Phone", e?.emergency_phone || "", 'maxlength="20"')}${input("emergency_relation", "Relation", e?.emergency_relation || "", 'maxlength="50"')}`,
    async (b) => {
      for (const k of [
        "department_id",
        "designation_id",
        "branch_id",
        "workplace_id",
        "manager_id",
        "grade_id",
        "cost_centre_id",
        "business_unit_id",
      ])
        b[k] = b[k] ? Number(b[k]) : null;
      b.custom = collectCustom(b);
      if (b.role?.startsWith("custom:")) {
        b.custom_role_id = Number(b.role.slice(7));
        b.role = "custom";
      }
      if (e) {
        b.active = b.active === "true";
        if (!b.team_to || b.active) delete b.team_to;
        if (!b.password) delete b.password;
        if (!b.employee_code) delete b.employee_code;
      } else if (!b.employee_code) delete b.employee_code;
      let saved;
      try {
        saved = await api(
          e ? `/admin/employees/${e.id}` : "/admin/employees",
          b,
          e ? "PATCH" : "POST",
        );
      } catch (err) {
        // Someone who used to work here: confirm before adding them again.
        if (err.code !== "ex_employee") throw err;
        if (!confirm(`${err.message}\n\nAdd them as a new employee anyway?`)) throw err;
        saved = await api("/admin/employees", { ...b, ex_employee_ok: true });
      }
      // A grade outside the designation's grades is saved, with a warning.
      if (saved?.warning) notice(saved.warning, true);
      else notice(e ? "Employee updated." : "Employee created.");
    },
  );
  dgWireEmployeeForm(org);
  if (e) employeeTeamSection(e);
}
// In "Manage employee": who reports to this person, a box to name who takes them over if the
// account is switched off, and a button to move the team right away.
async function employeeTeamSection(e) {
  const team = await api(`/admin/employees/${e.id}/team`).catch(() => null);
  const grid = document.querySelector("dialog .form-grid");
  if (!team || !grid || (!team.people.length && !team.departments.length)) return;
  const box = document.createElement("div");
  box.className = "full team-handover";
  box.innerHTML = `<strong>Team</strong><p class="muted">${team.people.length} direct ${team.people.length === 1 ? "report" : "reports"}${team.departments.length ? `, heads ${esc(team.departments.join(", "))}` : ""}: ${team.people.slice(0, 12).map((p) => esc(p.name)).join(", ")}${team.people.length > 12 ? "…" : ""}</p><div class="actions"><label>If switched off, hand the team to (employee code)<input name="team_to" maxlength="30" autocomplete="off" placeholder="${esc(team.manager?.employee_code || "their manager")}"></label>${has("employees.write") ? '<button type="button" class="secondary" id="move-team-now">Move team now…</button>' : ""}</div>`;
  grid.append(box);
  box.querySelector("#move-team-now")?.addEventListener("click", () => {
    const code = prompt(`Move all ${team.people.length} of ${e.name}'s direct reports${team.departments.length ? " and departments" : ""} to which employee code?`);
    if (!code?.trim()) return;
    api(`/admin/employees/${e.id}/move-team`, { to_code: code.trim() })
      .then((r) => {
        notice(`${r.people} ${r.people === 1 ? "person" : "people"} now report to ${r.to.name}${r.departments.length ? `; ${r.to.name} now heads ${r.departments.join(", ")}` : ""}.`);
        box.remove();
      })
      .catch((err) => notice(err.message, true));
  });
}

const ORG_TABS = {
  departments: {
    label: "Departments",
    noun: "department",
    columns: [["code", "Code"]],
    // Shown in the list; set with the Head button, not the edit form.
    shown: [["head_name", "Head"]],
  },
  designations: {
    label: "Designations",
    noun: "designation",
    columns: [],
    // Set with the Grades button or Import from sheet (designation-grades.js).
    shown: [["grade_names", "Grades"]],
  },
  grades: {
    label: "Grades",
    noun: "grade",
    columns: [
      ["level", "Level"],
      ["salary_min", "Pay from"],
      ["salary_max", "Pay up to"],
    ],
  },
  cost_centres: {
    label: "Cost centres",
    noun: "cost centre",
    columns: [["code", "Code"]],
  },
  business_units: {
    label: "Business units",
    noun: "business unit",
    columns: [["code", "Code"]],
  },
  customfields: { label: "Custom fields", special: true },
  terms: { label: "Terms", special: true },
  branches: {
    label: "Branches",
    noun: "branch",
    columns: [
      ["code", "Code"],
      ["city", "City"],
      ["state", "State"],
      ["zone", "Zone"],
      ["region", "Region"],
    ],
  },
};
let orgTab = "departments";
async function organizationPage(id) {
  const tabs = {
    ...ORG_TABS,
    ...(me.role === "super_admin"
      ? {
          companies: {
            label: "Companies",
            noun: "company",
            columns: [["code", "Code"]],
          },
        }
      : {}),
  };
  if (!tabs[orgTab]) orgTab = "departments";
  const spec = tabs[orgTab];
  if (spec.special) return await orgSpecialPage(id, tabs);
  const rows = await api(`/admin/${orgTab}`);
  if (id !== renderId) return;
  const manage =
    orgTab === "companies" ? has("companies.manage") : has("org.manage");
  document.querySelector("#content").innerHTML =
    heading(
      "Organization",
      "Companies, branches, departments and designations.",
      manage
        ? `${orgTab === "designations" ? '<button class="secondary" id="dg-import">Import from sheet</button> ' : ""}<button id="add">+ Add ${spec.noun}</button>`
        : "",
    ) +
    `<div class="tabbar">${Object.entries(tabs)
      .map(
        ([k, t]) =>
          `<button class="${k === orgTab ? "" : "secondary"}" data-tab="${k}">${t.label}</button>`,
      )
      .join(
        "",
      )}</div><div class="card">${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Name</th>${[...spec.columns, ...(spec.shown ?? [])].map(([, l]) => `<th>${l}</th>`).join("")}<th>Employees</th><th>Status</th><th></th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r.name)}</td>${[...spec.columns, ...(spec.shown ?? [])].map(([k]) => `<td>${esc(r[k] || "—")}</td>`).join("")}<td>${r.employees ?? 0}</td><td><span class="pill ${r.active ? "" : "neutral"}">${r.active ? "Active" : "Inactive"}</span></td><td>${manage ? `<button class="secondary" data-edit="${r.id}">Edit</button>${orgTab === "departments" ? ` <button class="ghost" data-head="${r.id}">Head</button>` : ""}${orgTab === "designations" ? ` <button class="ghost" data-grades="${r.id}">Grades</button>` : ""}` : ""}</td></tr>`).join("")}</tbody></table></div>` : empty(`No ${spec.label.toLowerCase()} yet`, "Add the first one to get started.")}</div>`;
  document
    .querySelectorAll("[data-tab]")
    .forEach((b) => (b.onclick = () => ((orgTab = b.dataset.tab), render())));
  const open = (row) => orgDialog(orgTab, spec, row);
  document.querySelector("#add")?.addEventListener("click", () => open());
  document.querySelector("#dg-import")?.addEventListener("click", dgImportDialog);
  document.querySelectorAll("[data-grades]").forEach((b) =>
    b.addEventListener("click", () =>
      busy(b, () => dgGradesDialog(rows.find((r) => r.id === Number(b.dataset.grades)))),
    ),
  );
  document.querySelectorAll("[data-head]").forEach((b) =>
    b.addEventListener("click", () => {
      const dept = rows.find((r) => r.id === Number(b.dataset.head));
      dialog(
        `Head of ${dept.name}`,
        `<p class="full muted">The head is the default reporting manager for the department: people added to it without a manager report to the head, and see them under Supervisor.</p><label class="full">Head<input id="head-q" placeholder="Type a name to search" autocomplete="off" value="${esc(dept.head_name || "")}"><input type="hidden" name="head_id" value="${dept.head_id ?? ""}"></label><div class="full" id="head-found"></div><label class="check full"><input type="checkbox" name="assign" value="1"> Also make everyone in ${esc(dept.name)} who has no manager report to the head</label>`,
        async (f) => {
          const r = await api(`/admin/departments/${dept.id}/head`, { head_id: f.head_id ? Number(f.head_id) : null, assign_unassigned: f.assign === "1" }, "PATCH");
          notice(r.moved ? `Head saved. ${r.moved} people now report to them.` : "Head saved.");
        },
      );
      const q = document.querySelector("dialog #head-q"),
        found = document.querySelector("dialog #head-found"),
        hidden = document.querySelector('dialog [name="head_id"]');
      let timer;
      q.oninput = () => {
        hidden.value = "";
        clearTimeout(timer);
        timer = setTimeout(async () => {
          if (q.value.trim().length < 2) return (found.innerHTML = "");
          const r = await api(`/admin/employees?q=${encodeURIComponent(q.value.trim())}&limit=8`);
          found.innerHTML = r.items
            .map((p) => `<button type="button" class="ghost" data-pick="${p.id}" data-name="${esc(p.name)}">${esc(p.name)}${p.designation_name ? ` · ${esc(p.designation_name)}` : ""}</button>`)
            .join(" ");
          found.querySelectorAll("[data-pick]").forEach(
            (x) =>
              (x.onclick = () => {
                hidden.value = x.dataset.pick;
                q.value = x.dataset.name;
                found.innerHTML = "";
              }),
          );
        }, 250);
      };
    }),
  );
  document
    .querySelectorAll("[data-edit]")
    .forEach(
      (b) =>
        (b.onclick = () =>
          open(rows.find((r) => r.id === Number(b.dataset.edit)))),
    );
}
function orgDialog(kind, spec, row) {
  const fields = {
    code: ["Code", 20],
    city: ["City", 80],
    state: ["State", 80],
    zone: ["Zone", 80],
    region: ["Region", 80],
    level: ["Level (1 is lowest)", 3],
    salary_min: ["Pay from (₹ a year)", 12],
    salary_max: ["Pay up to (₹ a year)", 12],
  };
  dialog(
    `${row ? "Edit" : "Add"} ${spec.noun}`,
    `${input("name", "Name", row?.name || "", 'maxlength="150" required')}${spec.columns.map(([k]) => (kind === "companies" && row && k === "code" ? "" : input(k, fields[k][0], row?.[k] ?? "", `${["level", "salary_min", "salary_max"].includes(k) ? 'type="number" min="0"' : `maxlength="${fields[k][1]}"`} ${kind === "companies" ? "required" : ""}`))).join("")}${kind === "branches" ? input("address", "Address", row?.address || "", 'maxlength="300"') : ""}${row ? `<label>Status<select name="active"><option value="true" ${row.active ? "selected" : ""}>Active</option><option value="false" ${row.active ? "" : "selected"}>Inactive</option></select></label>` : ""}`,
    async (b) => {
      if (row) b.active = b.active === "true";
      for (const k of ["level", "salary_min", "salary_max"])
        if (k in b) b[k] = b[k] === "" ? null : Number(b[k]);
      await api(
        `/admin/${kind}${row ? `/${row.id}` : ""}`,
        b,
        row ? "PATCH" : "POST",
      );
      if (kind === "companies") await loadMe();
      notice(`${spec.noun[0].toUpperCase() + spec.noun.slice(1)} saved.`);
    },
  );
}

async function profileView(id) {
  const p = await api("/profile");
  if (id !== renderId) return;
  const row = (label, value) =>
    `<div class="kv"><span class="muted">${label}</span><strong>${esc(value || "—")}</strong></div>`;
  document.querySelector("#content").innerHTML =
    heading(
      "My profile",
      "Your details as held by HR.",
      '<button class="secondary" id="edit">Edit contact details</button>',
    ) +
    `<div class="card"><h2>${esc(p.name)}</h2><p class="muted">${esc(p.designation_name || "")}${p.designation_name && p.department_name ? " · " : ""}${esc(p.department_name || "")}</p>${row("Employee code", p.employee_code)}${row("Email", p.email)}${row("Role", roleLabel({ ...p, custom_role_name: p.custom_role_name ?? me.role_name }))}${row("Reports to", p.manager_name)}${row("Branch", p.branch_name)}${row("Workplace", p.workplace_name)}${row("Division", p.division)}${row("Section", p.section)}${row("Employee level", p.employee_level)}${row("Job title code", p.job_title_code)}${row("Employment", EMPLOYMENT[p.employment_type])}${row("Date of joining", p.date_of_joining)}</div><div class="card"><h2>Contact</h2>${row("Phone", p.phone)}${row("Address", p.address)}${row("Emergency contact", [p.emergency_name, p.emergency_relation, p.emergency_phone].filter(Boolean).join(" · "))}</div><p class="muted">To change your name, email, department or other job details, contact HR.</p>`;
  await photoCard(id);
  await securityCard(id);
  await myDetailsCard(id);
  await bankCard(id);
  await profile360Card(id);
  document.querySelector("#edit").onclick = () =>
    dialog(
      "Edit contact details",
      `${input("phone", "Phone", p.phone || "", 'maxlength="20"')}${input("address", "Address", p.address || "", 'maxlength="300"')}${input("emergency_name", "Emergency contact name", p.emergency_name || "", 'maxlength="100"')}${input("emergency_phone", "Emergency contact phone", p.emergency_phone || "", 'maxlength="20"')}${input("emergency_relation", "Relation", p.emergency_relation || "", 'maxlength="50"')}`,
      async (b) => {
        await api("/profile", b, "PATCH");
        notice("Contact details updated.");
      },
    );
}

async function teamView(id) {
  const members = await api("/team/members");
  const separation = await teamSeparationHtml();
  if (id !== renderId) return;
  document.querySelector("#content").innerHTML =
    heading(
      "My team",
      "People who report to you, directly or through others.",
    ) +
    `<div class="card"><h2>Members</h2><div class="table-wrap"><table><thead><tr><th>Employee</th><th>Department</th><th>Relation</th><th>Status</th></tr></thead><tbody>${members.map((m) => `<tr><td>${esc(m.name)}<small>${esc(m.employee_code || "")} · ${esc(m.email)}</small></td><td>${esc(m.department_name || "—")}<small>${esc(m.designation_name || "")}</small></td><td>${m.direct ? "Direct report" : "Indirect"}</td><td><span class="pill ${m.active ? "" : "neutral"}">${m.active ? "Active" : "Inactive"}</span></td></tr>`).join("")}</tbody></table></div></div><div class="card"><form class="filters" id="filters"><label>From<input type="date" name="from" value="${today()}" required></label><label>To<input type="date" name="to" value="${today()}" required></label><button>Show attendance</button></form></div><div class="card" id="records">Loading…</div>${separation}`;
  teamSeparationWire(members);
  const load = async (query) => {
    const rows = await api(`/team/attendance?${query}`);
    if (id === renderId)
      document.querySelector("#records").innerHTML = table(rows);
  };
  document.querySelector("#filters").onsubmit = (e) => {
    e.preventDefault();
    busy(e.submitter, () => load(new URLSearchParams(new FormData(e.target))));
  };
  await load(new URLSearchParams({ from: today(), to: today() }));
}
function workplaceDialog() {
  dialog(
    "Add a workplace",
    '<label class="full">Workplace name<input name="name" maxlength="150" placeholder="Head office" required></label><label>Latitude<input name="latitude" type="number" step="any" min="-90" max="90" required></label><label>Longitude<input name="longitude" type="number" step="any" min="-180" max="180" required></label><button type="button" class="secondary full" id="use-location">Use my current location</button><label>Allowed radius (metres)<input name="radius" type="number" min="25" max="2000" value="150" required></label><label>Maximum GPS uncertainty (metres)<input name="max_accuracy" type="number" min="5" max="100" value="50" required></label><p class="muted full">Confirm the coordinates on a map before saving. The GPS uncertainty circle must fit within the allowed radius.</p>',
    async (b) => {
      for (const k of ["latitude", "longitude", "radius", "max_accuracy"])
        b[k] = Number(b[k]);
      await api("/admin/workplaces", b);
      notice("Workplace created.");
    },
  );
  document.querySelector("#use-location").onclick = (e) =>
    busy(e.target, async () => {
      const loc = await getLocation();
      document.querySelector("[name=latitude]").value = loc.latitude;
      document.querySelector("[name=longitude]").value = loc.longitude;
    });
}
function passwordDialog(mandatory = false) {
  dialog(
    "Change password",
    '<label class="full">Current password<input type="password" name="currentPassword" autocomplete="current-password" required></label><label class="full">New password<input type="password" name="newPassword" minlength="12" maxlength="128" autocomplete="new-password" required></label>',
    async (b) => {
      await api("/password", b);
      me.must_change_password = false;
      notice("Password changed.");
    },
    mandatory,
  );
}
function getLocation() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation)
      return reject(new Error("This device does not support location."));
    navigator.geolocation.getCurrentPosition(
      (p) =>
        resolve({
          latitude: p.coords.latitude,
          longitude: p.coords.longitude,
          accuracy: p.coords.accuracy,
          timestamp: p.timestamp,
        }),
      (e) =>
        reject(
          new Error(
            e.code === 1
              ? "Location permission is required to record attendance."
              : "Could not get a fresh GPS reading. Move outdoors and retry.",
          ),
        ),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    );
  });
}
// ---- Home: the page employees land on ----------------------------------------------------------
// Laid out like the company's previous HR portal: employee search on top, then cards for
// leave balance, announcements, holidays, birthdays, the org structure and today.
const dmy = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const LEAVE_DOTS = ["#222", "#c95bb8", "#d9303e", "#1e9be0", "#2f9d62", "#e08a1e", "#6b5bd6"];
const crumb = (text) => `<div class="crumb"><span>${esc(text)}</span></div>`;
const personRow = (p, right = "") =>
  `<div class="person-row"><span class="avatar">${initials(p.name)}</span><div><strong>${esc(p.name)}</strong><small>${esc(p.designation || "")}</small><small>${esc(p.branch || "")}</small></div>${right ? `<span class="when">${right}</span>` : ""}</div>`;

async function employeeView(id) {
  const year = Number(today().slice(0, 4));
  const [home, bal, profile, news] = await Promise.all([
    api("/home"),
    api("/leave/balances").catch(() => []),
    api("/me"),
    homeData(),
  ]);
  const holidays = await api(`/holidays?year=${year}`).catch(() => []);
  if (id !== renderId) return;
  const open = profile.openShift;
  const done = profile.todayShift;
  const counted = bal.filter((b) => !b.unlimited);
  const leaveCard = `<div class="card"><h2>My Leave Balance</h2><div class="lb-row"><span>Leave Summary For Year</span><strong>${year}</strong></div><div class="card-body">${
    bal.length
      ? bal
          .map(
            (b, i) =>
              `<div class="lb-row"><div data-css="color:${LEAVE_DOTS[i % LEAVE_DOTS.length]}"><span class="dot dot-current"></span><span class="lb-name">${esc(b.code ? `${b.code} (${b.name})` : b.name)}</span><small>${b.unlimited ? "No limit" : `${b.available} Leaves`}</small></div><span class="applied">${b.pending || 0} Applied</span></div>`,
          )
          .join("")
      : '<p class="muted">HR has not set up leave for you yet.</p>'
  }</div><div class="lb-total"><span>Total:</span><span>${counted.reduce((n, b) => n + Number(b.available || 0), 0)} Days</span></div></div>`;
  const manage = has("announcements.manage");
  const feed = [
    ...news.announcements.map(
      (a) =>
        `<div class="feed-item"><span class="feed-icon">📣</span><div><strong>${a.pinned ? "📌 " : ""}${esc(a.title)}</strong>${esc(a.body).replaceAll("\n", "<br>")}<small>${esc(a.author || "")} · ${time(a.created_at)}${manage ? ` · <button class="link" data-del="${a.id}">Remove</button>` : ""}</small></div></div>`,
    ),
    ...home.joiners.map(
      (j) =>
        `<div class="feed-item"><span class="feed-icon">👤</span><div><strong>New Employee</strong>${esc(j.name)}${j.employee_code ? ` (${esc(j.employee_code)})` : ""} has joined${j.department ? ` in ${esc(j.department)} department` : ""}<small>${fmtDate(j.date_of_joining)}</small></div></div>`,
    ),
  ];
  const announceCard = `<div class="card"><div class="card-head"><h2>Company Announcement</h2>${manage ? '<button class="secondary" id="post">Post</button>' : ""}</div><div class="card-body">${feed.length ? feed.join("") : '<p class="muted">No announcements yet.</p>'}</div></div>`;
  const holidayRows = (optional) => {
    const list = holidays.filter((h) => Boolean(h.optional) === optional);
    return list.length
      ? list
          .map(
            (h) =>
              `<div class="person-row"><span class="feed-icon">✦</span><div><strong>${esc(h.name)}</strong><small>${dmy(h.date)}</small></div><span class="when">${esc(h.branch || "")}<small>Branch</small></span></div>`,
          )
          .join("")
      : `<p class="muted">No ${optional ? "optional " : ""}holidays added for ${year}.</p>`;
  };
  const holidayCard = `<div class="card"><h2>Holiday List</h2><div class="tabs-line"><button type="button" class="on" data-hol="fixed">Fixed Holiday</button><button type="button" data-hol="optional">Optional Holiday</button></div><div class="card-body" id="hol-list">${holidayRows(false)}</div></div>`;
  const birthdayCard = `<div class="card"><h2>Birthdays 🎉</h2><div class="card-body">${
    home.birthdays.length
      ? home.birthdays
          .map((p) => personRow(p, `${p.day} ${MONTHS[home.month - 1]}`))
          .join("")
      : `<p class="muted">No birthdays in ${MONTHS[home.month - 1]}.</p>`
  }</div></div>`;
  const node = (p, cls = "") =>
    `<div class="org-node ${cls}"><strong>${esc(p.name)}</strong><small>${esc(p.designation || p.employee_code || "")}</small></div>`;
  const orgCard = `<div class="card"><h2>Organisation Structure</h2><div class="card-body"><div class="org-box">${home.org.manager ? `${node(home.org.manager)}<div class="org-line"></div>` : ""}${home.me ? node(home.me, "me") : ""}${home.org.reports.length ? `<div class="org-line"></div><div class="org-reports">${home.org.reports.map((p) => node(p)).join("")}</div>` : ""}</div><p class="muted center"><a href="#" id="see-org">Open the full org chart →</a></p></div></div>`;
  const todayCard = `<div class="card"><h2>Today</h2><div class="card-body"><span class="pill ${open ? "" : "neutral"}">${open ? "Working now" : done ? "Punched out" : "Not punched in"}</span><h3>${esc(open?.workplace_name || profile.workplace?.name || "No workplace assigned")}</h3><p class="muted">${open ? `Signed in at ${time(open.in_at)}.` : done ? `Worked ${time(done.in_at)} – ${time(done.out_at)}.` : "Attendance is marked from the company mobile app at your workplace."}</p><button class="secondary" data-page-go="myattendance">My Attendance →</button></div></div>`;
  document.querySelector("#content").innerHTML =
    crumb("Home") +
    `<div class="card"><h2>Employee Search</h2><form id="emp-search"><div class="search-row"><input name="code" placeholder="Code" aria-label="Employee code"><input name="name" placeholder="Name" aria-label="Name"></div><div class="actions"><button>Search</button></div></form><div id="emp-results"></div></div>` +
    `<div class="home-grid">${leaveCard}${announceCard}${holidayCard}${birthdayCard}${orgCard}${todayCard}</div>`;
  announcementsWire();
  await galleryCard(id);
  document.querySelectorAll("[data-hol]").forEach(
    (b) =>
      (b.onclick = () => {
        document
          .querySelectorAll("[data-hol]")
          .forEach((x) => x.classList.toggle("on", x === b));
        document.querySelector("#hol-list").innerHTML = holidayRows(
          b.dataset.hol === "optional",
        );
      }),
  );
  document.querySelector("#see-org").onclick = (e) => {
    e.preventDefault();
    page = "orgchart";
    render();
  };
  document.querySelector("[data-page-go]").onclick = (e) => {
    page = e.currentTarget.dataset.pageGo;
    render();
  };
  document.querySelector("#emp-search").onsubmit = (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const code = String(f.get("code")).trim().toLowerCase();
    const name = String(f.get("name")).trim().toLowerCase();
    if (!code && !name) return;
    busy(e.submitter, async () => {
      const rows = (
        await api(`/directory?q=${encodeURIComponent(code || name)}`)
      ).filter(
        (p) =>
          (!code || (p.employee_code || "").toLowerCase().includes(code)) &&
          (!name || p.name.toLowerCase().includes(name)),
      );
      document.querySelector("#emp-results").innerHTML = rows.length
        ? `<div class="table-wrap"><table><thead><tr><th>Code</th><th>Name</th><th>Designation</th><th>Department</th><th>Branch</th><th>Contact</th></tr></thead><tbody>${rows.map((p) => `<tr><td>${esc(p.employee_code || "—")}</td><td>${esc(p.name)}</td><td>${esc(p.designation_name || "—")}</td><td>${esc(p.department_name || "—")}</td><td>${esc(p.branch_name || "—")}</td><td>${p.phone ? `<a href="tel:${esc(p.phone)}">${esc(p.phone)}</a>` : ""}<small>${esc(p.email || "")}</small></td></tr>`).join("")}</tbody></table></div>`
        : '<p class="muted">Nobody found.</p>';
    });
  };
}

// ---- My Attendance: who I am, a live clock, and my day-by-day record ------------------------------
async function myAttendancePage(id) {
  const [home, profile, shifts] = await Promise.all([
    api("/home"),
    api("/me"),
    api("/shifts"),
  ]);
  if (id !== renderId) return;
  const p = home.me || {};
  const hhmm = (ms) =>
    `${String(Math.floor(ms / 3600000)).padStart(2, "0")}:${String(Math.floor((ms % 3600000) / 60000)).padStart(2, "0")}`;
  const status = (s) =>
    !s.out_at
      ? ["Working", "W"]
      : s.day_type === "half_day"
        ? ["Half Day", "HD"]
        : ["Present", "P"];
  let size = 10,
    pageNo = 0;
  const draw = () => {
    const rows = shifts.slice(pageNo * size, pageNo * size + size);
    const pages = Math.max(1, Math.ceil(shifts.length / size));
    document.querySelector("#att-table").innerHTML = shifts.length
      ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Workplace</th><th>Sign-In-Time</th><th>Sign-Out-Time</th><th>Present Hours (HH:MM)</th><th>Att. Status</th><th>Status</th></tr></thead><tbody>${rows
          .map((s) => {
            const [label, code] = status(s);
            return `<tr><td>${fmtDate(s.in_at.slice(0, 10))}</td><td>${esc(s.workplace_name || "—")}</td><td>${time(s.in_at)}</td><td>${s.out_at ? time(s.out_at) : "—"}</td><td>${s.out_at ? hhmm(Date.parse(s.out_at) - Date.parse(s.in_at)) : "—"}</td><td>${label}</td><td><span class="pill ${code === "P" ? "" : "neutral"}">${code}</span></td></tr>`;
          })
          .join(
            "",
          )}</tbody></table></div><div class="pager"><button class="secondary" id="att-prev" ${pageNo ? "" : "disabled"}>Prev</button><button class="secondary" id="att-next" ${pageNo + 1 < pages ? "" : "disabled"}>Next</button><span class="muted">Page ${pageNo + 1} of ${pages}</span><select id="att-size" aria-label="Rows per page">${[10, 20, 30, 40, 50].map((n) => `<option ${n === size ? "selected" : ""}>${n}</option>`).join("")}</select></div>`
      : empty("No attendance yet", "Your punches from the mobile app appear here.");
    document.querySelector("#att-prev")?.addEventListener("click", () => {
      pageNo -= 1;
      draw();
    });
    document.querySelector("#att-next")?.addEventListener("click", () => {
      pageNo += 1;
      draw();
    });
    document.querySelector("#att-size")?.addEventListener("change", (e) => {
      size = Number(e.target.value);
      pageNo = 0;
      draw();
    });
  };
  const open = profile.openShift;
  document.querySelector("#content").innerHTML =
    crumb("Attendance / My Attendance") +
    `<div class="card"><h2>Attendance Details</h2><div class="emp-strip"><span class="avatar">${initials(p.name || me.name)}</span><div><strong>${esc(p.name || me.name)}</strong></div><div>${esc(p.employee_code || "—")}<small>Employee Code</small></div><div>${esc(p.department || "—")}<small>Department</small></div><div>${esc(p.designation || "—")}<small>Designation</small></div><div>${esc(p.branch || profile.workplace?.name || "—")}<small>Location</small></div><div class="clock" id="att-clock"></div></div><p class="muted">${open ? `Already signed in at ${time(open.in_at)}.` : "Not signed in. Attendance is marked from the company mobile app."}</p></div><div class="card" id="att-table"></div>`;
  const tick = () => {
    const c = document.querySelector("#att-clock");
    if (!c) return clearInterval(timer);
    c.textContent = new Intl.DateTimeFormat("en-GB", {
      timeZone: config.timezone,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).format(new Date());
  };
  const timer = setInterval(tick, 1000);
  tick();
  draw();
  await overtimeCard(id);
}
// Start once every deferred script has run (they share this page's scope); an early
// start could use a function from a later script before it exists.
document.addEventListener("DOMContentLoaded", async () => {
  try {
    [config] = await Promise.all([api("/config"), loadBranding()]);
    if (resetFromLink()) return;
    await loadMe();
    // A page opened in its own window (a candidate chat popped out of the Chat inbox).
    const link = new URLSearchParams(location.search);
    page = DEEP_LINKS.has(link.get("open")) ? link.get("open") : landing();
    await render();
    if (link.get("chat") && typeof candidateChatDialog === "function") candidateChatDialog(Number(link.get("chat")));
  } catch {
    login();
  }
});
const DEEP_LINKS = new Set(["rchats", "rcandidates", "feedback", "jobs", "recruitment"]);
