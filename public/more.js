// Documents, performance (goals, reviews, training), and account security.
const DOC_KIND = {
  id_proof: "ID proof",
  address_proof: "Address proof",
  pan: "PAN card",
  education: "Education",
  experience: "Experience letter",
  bank: "Bank proof",
  offer_letter: "Offer letter",
  medical: "Medical",
  form16: "Form 16",
  photo: "Photo",
  esi_card: "ESI card (e-Pehchan)",
  hr_document: "HR document (letter, certificate…)",
  transfer_letter: "Transfer letter / order",
  pf_document: "PF document (Form 11, nomination, UAN)",
  other: "Other",
};
// Folders on an employee's file (server/routes/documents.js has the same list).
const DOC_FOLDERS = {
  kyc: { label: "KYC", kinds: ["id_proof", "address_proof", "pan", "photo", "bank"] },
  personal: { label: "Personal Documents", kinds: ["education", "experience", "medical", "other"] },
  pf: { label: "PF Document", kinds: ["pf_document"] },
  transfer: { label: "Transfer", kinds: ["transfer_letter"] },
  hr: { label: "HR letters & tax", kinds: ["offer_letter", "hr_document", "form16", "esi_card"] },
};
// Standard file name for bulk uploads (server/routes/bulk-documents.js reads the same words).
const DOC_NAME_GUIDE = [
  ["KYC", "AADHAAR, PASSPORT, VOTERID", "ID proof"],
  ["KYC", "ADDRESS", "Address proof"],
  ["KYC", "PAN", "PAN card"],
  ["KYC", "PHOTO", "Photo"],
  ["KYC", "BANK, CHEQUE", "Bank proof"],
  ["Personal Documents", "EDU", "Education"],
  ["Personal Documents", "EXP, RELIEVING", "Experience letter"],
  ["Personal Documents", "MEDICAL", "Medical"],
  ["Personal Documents", "OTHER", "Other"],
  ["PF Document", "PF, UAN, FORM11", "PF document"],
  ["Transfer", "TRANSFER", "Transfer letter / order"],
  ["HR letters & tax", "OFFER, APPOINTMENT", "Offer / appointment letter"],
  ["HR letters & tax", "LETTER, HRDOC", "HR document"],
  ["HR letters & tax", "FORM16", "Form 16"],
  ["HR letters & tax", "ESI", "ESI card"],
];
function nameGuideHtml() {
  return `<p>Name each file <code>EMPLOYEECODE_TYPE_anything.pdf</code>. The employee code comes first, then one type word, then anything you like (or nothing). Upper or lower case both work.</p><p class="muted">Examples: <code>LIFC0101_PAN.pdf</code> · <code>LIFC0101_AADHAAR.jpg</code> · <code>LIFC0101_TRANSFER_Jaipur-to-Ajmer.pdf</code> · <code>LIFC0101_PF_Form11.pdf</code></p><div class="table-wrap"><table><thead><tr><th>Folder</th><th>Type word</th><th>Saved as</th></tr></thead><tbody>${DOC_NAME_GUIDE.map(([f, w, l]) => `<tr><td>${esc(f)}</td><td><code>${esc(w)}</code></td><td>${esc(l)}</td></tr>`).join("")}</tbody></table></div><p class="muted">PDF, JPG or PNG, up to 2 MB each. A file without a type word gets the type you choose on the page.</p>`;
}
// The naming guide as a spreadsheet (CSV opens in Excel), to share with branches.
function downloadNameGuide() {
  const rows = [["Folder", "Type word to use in the file name", "Saved as", "Example file name"], ...DOC_NAME_GUIDE.map(([f, w, l]) => [f, w, l, `LIFC0101_${w.split(", ")[0]}.pdf`])];
  const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = "document-file-name-format.csv";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
const REVIEW_STATUS = {
  pending_self: "Waiting for self-review",
  pending_manager: "Waiting for manager",
  completed: "Complete",
};
const kb = (n) =>
  n >= 1048576
    ? `${(n / 1048576).toFixed(1)} MB`
    : `${Math.max(1, Math.round(n / 1024))} KB`;
const readAsBase64 = (file) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(new Error("The file could not be read."));
    r.readAsDataURL(file);
  });

// ---- documents ---------------------------------------------------------------------------------
async function openDocument(id) {
  const res = await fetch(`/api/documents/${id}/file`, {
    headers: activeCompany ? { "X-Company-Id": String(activeCompany) } : {},
  });
  if (!res.ok)
    return notice(
      (await res.json()).error || "Could not open the document.",
      true,
    );
  const url = URL.createObjectURL(await res.blob());
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
function docTable(rows, { canVerify, canDelete }) {
  return rows.length
    ? `<div class="table-wrap"><table><thead><tr><th>Document</th><th>Type</th><th>Size</th><th>Added</th><th>Status</th><th></th></tr></thead><tbody>${rows.map((d) => `<tr><td>${esc(d.name)}</td><td>${DOC_KIND[d.kind]}</td><td>${kb(d.size)}</td><td>${fmtDate(d.created_at.slice(0, 10))}</td><td>${d.verified_at ? `<span class="pill">Verified${d.verified_by_name ? ` by ${esc(d.verified_by_name)}` : ""}</span>` : '<span class="pill neutral">Not verified</span>'}</td><td><button class="secondary" data-open-doc="${d.id}">View</button>${canVerify && !d.verified_at ? ` <button class="ghost" data-verify-doc="${d.id}">Verify</button>` : ""}${canDelete(d) ? ` <button class="ghost" data-del-doc="${d.id}">Remove</button>` : ""}</td></tr>`).join("")}</tbody></table></div>`
    : empty("No documents", "Uploaded documents appear here.");
}
function wireDocs(scope, reload) {
  scope
    .querySelectorAll("[data-open-doc]")
    .forEach((b) => (b.onclick = () => openDocument(b.dataset.openDoc)));
  scope.querySelectorAll("[data-verify-doc]").forEach(
    (b) =>
      (b.onclick = () =>
        busy(b, async () => {
          await api(`/documents/${b.dataset.verifyDoc}/verify`, {});
          reload();
        })),
  );
  scope.querySelectorAll("[data-del-doc]").forEach(
    (b) =>
      (b.onclick = () =>
        busy(b, async () => {
          if (!confirm("Remove this document?")) return;
          await api(`/documents/${b.dataset.delDoc}`, undefined, "DELETE");
          reload();
        })),
  );
}
function uploadDialog(userId, kinds = Object.keys(DOC_KIND)) {
  dialog(
    "Add a document",
    `${sel("kind", "Type", kinds.map((k) => [k, DOC_KIND[k]]))}${input("name", "Name", "", "required maxlength=120")}<label class="full">File (PDF, JPG or PNG, up to 2 MB)<input type="file" name="file" accept="application/pdf,image/jpeg,image/png" required></label>`,
    async (b) => {
      const file = document.querySelector("dialog input[type=file]").files[0];
      if (!file) throw new Error("Choose a file.");
      if (file.size > 2 * 1024 * 1024)
        throw new Error("Files can be up to 2 MB.");
      await api("/documents", {
        user_id: userId,
        kind: b.kind,
        name: b.name,
        mime: file.type,
        data: await readAsBase64(file),
      });
      notice("Document added.");
    },
  );
}
// ---- bulk upload: many files, each matched to one employee by the code or PAN in its name ----------
const BULK_DOC_KINDS = { hr_document: "HR document (letter, certificate…)", esi_card: "ESI card", offer_letter: "Offer / appointment letter" };
function bulkDocsHtml() {
  return `<div class="card" id="bulk-docs"><div class="card-head"><div><h2>Upload documents for many employees</h2><p class="muted"><strong>Standard format:</strong> name each file <code>EMPLOYEECODE_TYPE.pdf</code> (for example <code>LIFC0101_PAN.pdf</code>, <code>LIFC0101_TRANSFER.pdf</code>) and both the employee and the folder are filled in for you. Choose all the files at once. Each file goes to one employee, found by the <strong>employee code</strong> in its name (for example <code>LIFC0101.pdf</code>, <code>LIFC0101_ESI.pdf</code> or <code>Ravi LIFC0101 increment.pdf</code>) , the PAN, or the ESI number (ESIC certificates can be uploaded as downloaded, e.g. <code>1234567890.pdf</code>). You check the list before anything is saved. Each employee sees only their own file, under Documents and HR documents in the app.</p></div><div class="actions"><button type="button" class="secondary" id="name-guide">File name format</button><button type="button" class="ghost" id="name-guide-csv">Download format (Excel)</button></div></div>
  <form id="bulk-form" class="form-grid"><label>Type, when the file name has none<select name="kind">${Object.entries(BULK_DOC_KINDS).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join("")}${Object.entries(DOC_KIND).filter(([k]) => !BULK_DOC_KINDS[k]).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join("")}</select></label>${input("title", "Title shown to employees (optional)", "", 'maxlength=120 placeholder="e.g. Increment letter 2026 (else the file name)"')}<label class="full">Files (PDF, JPG or PNG, up to 2 MB each)<input type="file" name="files" multiple accept="application/pdf,image/jpeg,image/png" required></label><label class="check full"><input type="checkbox" name="notify" checked> Tell each employee on the app when HR gives them a letter, ESI card or transfer order</label><div class="actions full"><button type="submit">Match files to employees</button></div></form><div id="bulk-review"></div></div>`;
}
function bulkDocsWire() {
  const form = document.querySelector("#bulk-form");
  if (!form) return;
  const box = document.querySelector("#bulk-review");
  document.querySelector("#name-guide").onclick = () => viewDialog("File name format for bulk upload", nameGuideHtml());
  document.querySelector("#name-guide-csv").onclick = downloadNameGuide;
  form.onsubmit = (e) => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const files = [...form.files.files];
      if (!files.length) return;
      const { matches, people } = await api("/admin/documents/match", { files: files.map((f) => f.name) });
      const opts = (sel) => `<option value="">— Choose the employee —</option>${people.map((p) => `<option value="${p.id}" ${p.id === sel ? "selected" : ""}>${esc(p.name)}${p.employee_code ? ` (${esc(p.employee_code)})` : ""}</option>`).join("")}`;
      const rows = files.map((f, i) => ({ f, m: matches[i] }));
      const unmatched = rows.filter((r) => !r.m.user).length;
      const kindOpts = (k) => Object.entries(DOC_KIND).map(([v, l]) => `<option value="${v}" ${v === k ? "selected" : ""}>${esc(l)}</option>`).join("");
      box.innerHTML = `<h3>Check before uploading</h3><p class="muted">${rows.length - unmatched} of ${rows.length} matched automatically.${unmatched ? ` Choose the employee for the ${unmatched} marked in red, or leave them out.` : ""} The type comes from the file name where it has one.</p><div class="table-wrap"><table><thead><tr><th>File</th><th>Employee</th><th>Type</th><th>Status</th></tr></thead><tbody>${rows
        .map(
          (r, i) =>
            `<tr class="${r.m.user ? "" : "bulk-miss"}"><td>${esc(r.f.name)}<small>${Math.ceil(r.f.size / 1024)} KB${r.f.size > 2 * 1024 * 1024 ? " · too large (2 MB limit)" : ""}</small></td><td><select data-bulk-who="${i}" aria-label="Employee for ${esc(r.f.name)}">${opts(r.m.user?.id)}</select>${r.m.by ? `<small>matched by ${{ pan: "PAN", esi: "ESI number", code: "employee code" }[r.m.by]}</small>` : ""}</td><td><select data-bulk-kind="${i}" aria-label="Type for ${esc(r.f.name)}">${kindOpts(r.m.kind || form.kind.value)}</select>${r.m.kind ? "<small>from the file name</small>" : ""}</td><td data-bulk-state="${i}">${r.f.size > 2 * 1024 * 1024 ? '<span class="pill danger">Too large</span>' : r.m.user ? '<span class="pill neutral">Ready</span>' : '<span class="pill danger">No match</span>'}</td></tr>`,
        )
        .join("")}</tbody></table></div><div class="actions spaced"><button id="bulk-go">Upload</button><button class="ghost" id="bulk-cancel">Cancel</button></div>`;
      const count = () => {
        const n = rows.filter((r, i) => box.querySelector(`[data-bulk-who="${i}"]`).value && r.f.size <= 2 * 1024 * 1024).length;
        box.querySelector("#bulk-go").textContent = `Upload ${n} ${n === 1 ? "file" : "files"}`;
        box.querySelector("#bulk-go").disabled = !n;
      };
      box.querySelectorAll("[data-bulk-who]").forEach((s) => (s.onchange = count));
      count();
      box.querySelector("#bulk-cancel").onclick = () => (box.innerHTML = "");
      box.querySelector("#bulk-go").onclick = (ev) =>
        busy(ev.target, async () => {
          let ok = 0, failed = 0;
          for (const [i, r] of rows.entries()) {
            const who = box.querySelector(`[data-bulk-who="${i}"]`).value;
            const cell = box.querySelector(`[data-bulk-state="${i}"]`);
            if (!who || r.f.size > 2 * 1024 * 1024) {
              cell.innerHTML = '<span class="pill neutral">Left out</span>';
              continue;
            }
            cell.innerHTML = '<span class="pill neutral">Uploading…</span>';
            try {
              const res = await api("/admin/documents/bulk", {
                user_id: Number(who),
                kind: box.querySelector(`[data-bulk-kind="${i}"]`).value,
                title: form.title.value.trim() || undefined,
                file_name: r.f.name,
                mime: r.f.type,
                data: await toB64(r.f),
                notify: form.notify.checked,
              });
              cell.innerHTML = `<span class="pill">Saved for ${esc(res.employee)}</span>`;
              ok++;
            } catch (err) {
              cell.innerHTML = `<span class="pill danger">${esc(err.message)}</span>`;
              failed++;
            }
          }
          box.querySelector("#bulk-go").remove();
          notice(`${ok} uploaded${failed ? `, ${failed} failed` : ""}.`, Boolean(failed));
        });
    });
  };
}

// One employee's documents in folders, with search, a type filter, view, verify, upload and remove.
function employeeFileWire() {
  const q = document.querySelector("#who-q");
  const list = document.querySelector("#who-list");
  const box = document.querySelector("#theirs");
  let found = [];
  let person = null;
  let folder = "all";
  let rows = [];
  const label = (p) => `${p.employee_code || "—"} · ${p.name}`;
  const draw = () => {
    const term = box.querySelector("#doc-q")?.value.trim().toLowerCase() ?? "";
    const kind = box.querySelector("#doc-kind")?.value ?? "";
    const shown = rows.filter(
      (d) => (folder === "all" || d.folder === folder) && (!kind || d.kind === kind) && (!term || `${d.name} ${DOC_KIND[d.kind]}`.toLowerCase().includes(term)),
    );
    const count = (f) => rows.filter((d) => f === "all" || d.folder === f).length;
    box.querySelector("#doc-tabs").innerHTML = [["all", "All"], ...Object.entries(DOC_FOLDERS).map(([k, v]) => [k, v.label])]
      .map(([k, l]) => `<button type="button" class="${folder === k ? "" : "ghost"}" data-folder="${k}" aria-pressed="${folder === k}">${esc(l)} <small>${count(k)}</small></button>`)
      .join("");
    box.querySelector("#doc-list").innerHTML = shown.length
      ? `<div class="table-wrap"><table><thead><tr><th>Category</th><th>File name</th><th>Type</th><th>Uploaded on</th><th>Status</th><th></th></tr></thead><tbody>${shown
          .map(
            (d) =>
              `<tr><td>${esc(DOC_FOLDERS[d.folder]?.label ?? "")}</td><td>${esc(d.name)}<small>${kb(d.size)}${d.uploaded_by_name ? ` · by ${esc(d.uploaded_by_name)}` : ""}</small></td><td>${esc(DOC_KIND[d.kind] ?? d.kind)}</td><td>${fmtDate(d.created_at.slice(0, 10))}</td><td>${d.verified_at ? `<span class="pill">Verified${d.verified_by_name ? ` by ${esc(d.verified_by_name)}` : ""}</span>` : '<span class="pill neutral">Not verified</span>'}</td><td><button class="secondary" data-open-doc="${d.id}">View</button>${d.verified_at ? "" : ` <button class="ghost" data-verify-doc="${d.id}">Verify</button>`} <button class="ghost" data-del-doc="${d.id}">Delete</button></td></tr>`,
          )
          .join("")}</tbody></table></div>`
      : empty(rows.length ? "Nothing matches" : "No documents yet", rows.length ? "Try another folder, type or search." : "Upload the first document for this employee.");
    box.querySelectorAll("[data-folder]").forEach(
      (b) =>
        (b.onclick = () => {
          folder = b.dataset.folder;
          box.querySelector("#doc-kind").innerHTML = kindOptions();
          draw();
        }),
    );
    wireDocs(box.querySelector("#doc-list"), load);
  };
  const kindOptions = () =>
    `<option value="">All types</option>${(folder === "all" ? Object.keys(DOC_KIND) : DOC_FOLDERS[folder].kinds).map((k) => `<option value="${k}">${esc(DOC_KIND[k])}</option>`).join("")}`;
  async function load() {
    rows = await api(`/documents?user_id=${person.id}`);
    draw();
  }
  async function open(p) {
    person = p;
    folder = "all";
    box.innerHTML = `<div class="kv"><span class="muted">Employee ID</span><strong>${esc(p.employee_code || "—")}</strong></div><div class="kv"><span class="muted">Name</span><strong>${esc(p.name)}</strong></div><div class="actions spaced doc-tabs" id="doc-tabs" role="group" aria-label="Folders"></div><div class="form-grid"><label>Search<input id="doc-q" type="search" placeholder="File name or type"></label><label>Type<select id="doc-kind">${kindOptions()}</select></label></div><div class="actions"><button id="add-for">Upload</button></div><div id="doc-list"></div>`;
    box.querySelector("#doc-q").oninput = draw;
    box.querySelector("#doc-kind").onchange = draw;
    box.querySelector("#add-for").onclick = () => uploadDialog(p.id, folder === "all" ? Object.keys(DOC_KIND) : DOC_FOLDERS[folder].kinds);
    await load();
  }
  let timer;
  q.oninput = () => {
    clearTimeout(timer);
    const pick = found.find((p) => label(p) === q.value);
    if (pick) return void open(pick).catch((e) => notice(e.message, true));
    timer = setTimeout(async () => {
      const term = q.value.trim();
      if (term.length < 2) return;
      found = (await api(`/admin/employees?limit=20&active=1&q=${encodeURIComponent(term)}`)).items;
      list.innerHTML = found.map((p) => `<option value="${esc(label(p))}"></option>`).join("");
      // One match for a full code: open it straight away.
      if (found.length === 1 && (found[0].employee_code || "").toLowerCase() === term.toLowerCase()) {
        q.value = label(found[0]);
        open(found[0]).catch((e) => notice(e.message, true));
      }
    }, 250);
  };
}
async function documentsPage(id) {
  const manage = has("employees.write");
  const mine = await api("/documents");
  if (id !== renderId) return;
  document.querySelector("#content").innerHTML =
    heading(
      "Documents",
      "Your identity, address and other documents kept with HR.",
      '<button id="add-doc">Add a document</button>',
    ) +
    `<div class="card"><h2>My documents</h2><div id="mine">${docTable(mine, { canVerify: false, canDelete: (d) => !d.verified_at && !["esi_card", "hr_document", "form16", "offer_letter", "transfer_letter"].includes(d.kind) })}</div></div>` +
    (manage ? bulkDocsHtml() : "") +
    (manage
      ? '<div class="card" id="emp-docs"><div class="card-head"><div><h2>Employee documents</h2><p class="muted">One employee\'s complete file, in folders: KYC, Personal Documents, PF Document, Transfer, and HR letters & tax.</p></div><div class="actions"><button class="ghost" id="missing">Who is missing documents</button></div></div><div class="form-grid"><label>Find the employee (name or employee ID)<input id="who-q" list="who-list" autocomplete="off" placeholder="Type a name or code, e.g. LIFC0101"></label><datalist id="who-list"></datalist></div><div id="theirs"></div></div>'
      : "");
  // Employees add their own papers; letters, ESI cards and transfer orders come from HR.
  document.querySelector("#add-doc").onclick = () =>
    uploadDialog(undefined, Object.keys(DOC_KIND).filter((k) => manage || !["esi_card", "hr_document", "transfer_letter", "offer_letter", "form16"].includes(k)));
  wireDocs(document.querySelector("#mine"), () => render());
  await lettersCard(id);
  await hrDocumentsCard(id);
  if (!manage) return;
  bulkDocsWire();
  employeeFileWire();
  document.querySelector("#missing").onclick = async () => {
    const rows = await api("/admin/documents/missing");
    viewDialog(
      "Missing ID, address and PAN documents",
      rows.length
        ? rows
            .map(
              (p) =>
                `<div class="activity">${esc(p.name)} <small>${esc(p.employee_code || "")} · ${p.missing.map((k) => DOC_KIND[k]).join(", ")}</small></div>`,
            )
            .join("")
        : empty("All on file", "Everyone has the required documents."),
    );
  };
}

// ---- account security (on My profile) ---------------------------------------------------------------
async function securityCard(id) {
  const [tf, sessions] = await Promise.all([api("/2fa"), api("/sessions")]);
  if (id !== renderId) return;
  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML = `<h2>Sign-in security</h2><div class="kv"><span class="muted">Two-factor login (browser)</span><strong>${tf.enabled ? `On · ${tf.recovery_codes_left} recovery codes left` : "Off"}</strong></div>${tf.available ? `<div class="actions">${tf.enabled ? '<button class="ghost" id="tf-off">Turn off</button>' : '<button class="secondary" id="tf-on">Turn on with an authenticator app</button>'}</div>` : '<p class="muted">Not available until the server has DATA_ENCRYPTION_KEY set.</p>'}<h3>Where you are signed in</h3>${sessions.map((s) => `<div class="activity"><strong>${s.current ? "This browser" : "Another sign-in"}</strong> · ${esc(s.ip || "")}<br><small>${esc((s.agent || "").slice(0, 90))} · ${s.created_at ? time(s.created_at) : ""}</small>${s.current ? "" : ` <button class="ghost" data-rev="${s.id}">Sign out</button>`}</div>`).join("")}${sessions.length > 1 ? '<div class="actions"><button class="secondary" id="rev-others">Sign out everywhere else</button></div>' : ""}`;
  document.querySelector("#content").append(card);
  card.querySelectorAll("[data-rev]").forEach(
    (b) =>
      (b.onclick = () =>
        busy(b, async () => {
          await api(`/sessions/${b.dataset.rev}`, undefined, "DELETE");
          render();
        })),
  );
  card.querySelector("#rev-others")?.addEventListener("click", (e) =>
    busy(e.target, async () => {
      await api("/sessions/revoke-others", {});
      notice("Signed out everywhere else.");
      render();
    }),
  );
  card.querySelector("#tf-off")?.addEventListener("click", () =>
    dialog(
      "Turn off two-factor login",
      input("password", "Your password", "", 'type="password" required'),
      async (b) => {
        await api("/2fa/disable", { password: b.password });
        notice("Two-factor login is off.");
      },
    ),
  );
  card.querySelector("#tf-on")?.addEventListener("click", () => twoFactorDialog());
}

// Turning on two-factor login: a key for the authenticator app, then one code to confirm.
// `required` is the screen shown when the company policy asks for it before anything else.
async function twoFactorSetupCard(id, required) {
  const tf = await api("/2fa");
  if (id !== renderId) return;
  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML = tf.available
    ? `<p>Install Google Authenticator, Microsoft Authenticator or Authy, then press the button.</p><div class="actions"><button id="tf-start">Set up now</button>${required ? '<button class="ghost" id="tf-signout">Sign out</button>' : ""}</div>`
    : '<p class="muted">Two-factor login is not available until the server has DATA_ENCRYPTION_KEY set. Ask your administrator.</p>';
  document.querySelector("#content").append(card);
  card.querySelector("#tf-start")?.addEventListener("click", () =>
    twoFactorDialog(async () => {
      me.needs_2fa = false;
      await render();
    }),
  );
  card.querySelector("#tf-signout")?.addEventListener("click", async () => {
    await api("/logout", {}).catch(() => {});
    location.reload();
  });
}
async function twoFactorDialog(after) {
  {
    const s = await api("/2fa/setup", {});
    dialog(
      "Turn on two-factor login",
      `<p class="full muted">In your authenticator app (Google Authenticator, Microsoft Authenticator, Authy) add an account with this key. Choose "time based".</p><div class="full"><code class="secret">${esc(s.secret.match(/.{1,4}/g).join(" "))}</code></div>${input("code", "Code from the app", "", 'inputmode="numeric" maxlength="6" required')}`,
      async (b) => {
        const r = await api("/2fa/enable", { code: b.code });
        viewDialog(
          "Save your recovery codes",
          `<p>Each code works once if you lose your phone. They will not be shown again.</p><div class="codes">${r.recovery_codes.map((c) => `<code>${c}</code>`).join(" ")}</div>`,
        );
        if (after) document.querySelector("dialog #close")?.addEventListener("click", () => void after());
      },
    );
  }
}

// ---- company security policy (Administration > Security) -------------------------------------------
async function securityPolicyCard(id) {
  const p = await api("/admin/security-policy");
  if (id !== renderId) return;
  const edit = has("roles.assign");
  const card = document.createElement("div");
  card.className = "card";
  const dis = edit ? "" : "disabled";
  card.innerHTML = `<h2>Security policy</h2><p class="muted">"Staff" means anyone with HR or admin rights. Plain employees and the phone app are not affected by the office-address rule.</p>
    <form id="sp-form" class="form-grid">
      <label class="full">Office addresses for staff on the web portal (one per line; a single address or a range like 203.0.113.0/24). Empty means anywhere.
        <textarea name="ips" rows="4" ${dis} placeholder="203.0.113.10&#10;198.51.100.0/24">${esc(p.staff_ip_allowlist.join("\n"))}</textarea></label>
      <p class="full muted">Your address now: <strong>${esc(p.your_ip || "unknown")}</strong>. It must be in the list, or you could not save it.</p>
      ${input("idle", "Sign browsers out after this many idle minutes (0 = off)", p.idle_minutes, `type="number" min="0" max="720" ${dis}`)}
      ${input("pwdays", "Passwords expire after this many days (0 = never)", p.password_max_days, `type="number" min="0" max="365" ${dis}`)}
      <label class="check full"><input type="checkbox" name="tfa" ${p.require_staff_2fa ? "checked" : ""} ${dis} ${p.two_factor_available ? "" : "disabled"}> Require two-factor login for staff on the web portal${p.two_factor_available ? "" : " (needs DATA_ENCRYPTION_KEY on the server)"}</label>
      ${edit ? '<div class="actions full"><button>Save policy</button></div>' : ""}
    </form>`;
  document.querySelector("#content").append(card);
  card.querySelector("#sp-form").onsubmit = (e) => {
    e.preventDefault();
    const f = e.target;
    busy(e.submitter, async () => {
      await api(
        "/admin/security-policy",
        {
          staff_ip_allowlist: f.ips.value.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean),
          idle_minutes: Number(f.idle.value || 0),
          password_max_days: Number(f.pwdays.value || 0),
          require_staff_2fa: f.tfa.checked,
        },
        "PATCH",
      );
      notice("Security policy saved.");
    });
  };
}

// ---- performance ---------------------------------------------------------------------------------------
let perfTab = "mine";
const perfCache = {};
async function performancePage(id) {
  const manage = has("performance.manage");
  const tabs = {
    mine: "My goals & reviews",
    ...(me.is_manager ? { team: "My team's reviews" } : {}),
    feedback: "Feedback",
    multirater: "360° feedback",
    ...(manage ? { cycles: "Review cycles", competencies: "Competencies", kras: "KRAs" } : {}),
  };
  if (!tabs[perfTab]) perfTab = "mine";
  const html = await perfHtml(perfTab);
  if (id !== renderId) return;
  document.querySelector("#content").innerHTML =
    heading("Performance", "Goals, reviews and feedback.") +
    `<div class="tabbar">${Object.entries(tabs)
      .map(
        ([k, l]) =>
          `<button class="${k === perfTab ? "" : "secondary"}" data-tab="${k}">${l}</button>`,
      )
      .join("")}</div><div id="tab">${html}</div>`;
  document
    .querySelectorAll("[data-tab]")
    .forEach((b) => (b.onclick = () => ((perfTab = b.dataset.tab), render())));
  perfWire(perfTab);
}
const goalRows = (goals, mine) =>
  goals.length
    ? `<div class="table-wrap"><table><thead><tr><th>Goal</th><th>Weight</th><th>Due</th><th>Progress</th><th></th></tr></thead><tbody>${goals.map((g) => `<tr><td>${esc(g.title)}${g.description ? `<small>${esc(g.description)}</small>` : ""}</td><td>${g.weight}%</td><td>${g.due_date ? fmtDate(g.due_date) : "—"}</td><td><span class="pill ${g.status === "active" ? "neutral" : ""}">${g.status === "done" ? "Done" : g.status === "dropped" ? "Dropped" : `${g.progress}%`}</span></td><td>${g.status === "active" ? `<button class="secondary" data-progress="${g.id}" data-now="${g.progress}">Update</button> ` : ""}<button class="ghost" data-goal-history="${g.id}">History</button></td></tr>`).join("")}</tbody></table></div>`
    : empty(
        "No goals",
        mine ? "Add a goal, or ask your manager to set some." : "No goals yet.",
      );
async function perfHtml(tab) {
  if (tab === "multirater") return multiRaterHtml();
  if (tab === "mine") {
    const [goals, reviews] = await Promise.all([
      api("/goals"),
      api("/reviews/mine"),
    ]);
    return `<div class="card"><div class="card-head"><div><h2>My goals</h2></div><button id="new-goal">Add a goal</button></div>${goalRows(goals, true)}</div><div class="card"><h2>My reviews</h2>${reviews.length ? reviews.map((r) => `<div class="activity"><strong>${esc(r.cycle_name)}</strong> · ${PHASE[r.phase] || ""} · <span class="pill ${r.status === "completed" ? "" : "neutral"}">${REVIEW_STATUS[r.status]}</span>${r.self_rating ? `<br><small>Your rating ${r.self_rating}/5 · ${esc(r.self_comment || "")}</small>` : r.self_comment ? `<br><small>${esc(r.self_comment)}</small>` : ""}${r.manager_rating ? `<br><small>Manager rating ${r.manager_rating}/5 · ${esc(r.manager_comment || "")}</small>` : r.status === "completed" ? "<br><small>Your manager's rating will be shared by HR.</small>" : ""}${r.status === "pending_self" && r.cycle_status === "open" ? ` <button data-self="${r.id}" data-phase="${r.phase}">${r.phase === "mid_year" ? "Write check-in" : "Write self-review"}</button>` : ""} <button class="ghost" data-comp-view="${r.id}" data-name="${esc(r.cycle_name)}">Competencies</button></div>`).join("") : empty("No reviews", "Reviews appear when HR starts a cycle.")}</div>`;
  }
  if (tab === "team") {
    const rows = await api("/reviews/team");
    return `<div class="card"><h2>Reviews waiting for you</h2>${rows.length ? rows.map((r) => `<div class="activity"><strong>${esc(r.employee_name)}</strong> · ${esc(r.cycle_name)} · ${PHASE[r.phase] || ""}${lateTrainingNote(r.overdue_training)}<br><small>${r.self_rating ? `Self-rating ${r.self_rating}/5 · ` : ""}${esc(r.self_comment || "")}</small> <button data-mgr="${r.id}" data-phase="${r.phase}" data-name="${esc(r.employee_name)}">Review</button> <button class="ghost" data-goals-of="${r.user_id}" data-name="${esc(r.employee_name)}">See goals</button></div>`).join("") : empty("Nothing waiting", "Self-reviews from your team appear here.")}</div>`;
  }
  if (tab === "feedback") {
    const [got, given] = await Promise.all([
      api("/feedback/received"),
      api("/feedback/given"),
    ]);
    const fb = (f, who) =>
      `<div class="activity"><strong>${esc(who)}</strong> · <span class="pill ${f.kind === "improve" ? "neutral" : ""}">${{ praise: "Praise", improve: "To improve", note: "Note" }[f.kind]}</span>${f.shared ? "" : ' <span class="pill neutral">Private</span>'}<br>${esc(f.body)}<br><small>${time(f.created_at)}</small></div>`;
    return `<div class="card"><div class="card-head"><div><h2>Feedback for me</h2></div><button id="give-fb">Give feedback</button></div>${got.length ? got.map((f) => fb(f, f.from_name)).join("") : empty("Nothing yet", "Feedback from colleagues and managers appears here.")}</div><div class="card"><h2>Feedback I gave</h2>${given.length ? given.map((f) => fb(f, `To ${f.to_name}`)).join("") : empty("Nothing yet", "Recognise a colleague or help them improve.")}</div>`;
  }
  if (tab === "kras") {
    const [rows, org] = await Promise.all([
      api("/admin/kras"),
      api("/admin/org"),
    ]);
    perfCache.org = org;
    return `<div class="card"><div class="card-head"><div><h2>KRAs by designation</h2><p class="muted">Key result areas for a role. Apply them to someone to create their goals.</p></div><div class="actions"><button class="secondary" id="apply-kra">Apply to an employee</button><button id="new-kra">Add a KRA</button></div></div>${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Designation</th><th>KRA</th><th>Weight</th><th></th></tr></thead><tbody>${rows.map((k) => `<tr><td>${esc(k.designation_name)}</td><td>${esc(k.title)}${k.description ? `<small>${esc(k.description)}</small>` : ""}</td><td>${k.weight}%</td><td><button class="ghost" data-del-kra="${k.id}">Remove</button></td></tr>`).join("")}</tbody></table></div>` : empty("No KRAs", "Add the key result areas for each designation.")}</div>`;
  }
  if (tab === "training") {
    const rows = await api("/trainings/mine");
    return `<div class="card"><h2>My training</h2>${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Course</th><th>Hours</th><th>Due</th><th>Status</th><th></th></tr></thead><tbody>${rows.map((t) => `<tr><td>${esc(t.title)}${t.mandatory ? ' <span class="pill">Mandatory</span>' : ""}</td><td>${t.hours}</td><td>${t.due_date ? fmtDate(t.due_date) : "—"}</td><td><span class="pill ${t.status === "completed" ? "" : "neutral"}">${t.status === "completed" ? `Done ${fmtDate(t.completed_on)}${t.score != null ? ` · ${t.score}%` : ""}` : "To do"}</span></td><td>${t.status === "assigned" && !t.mandatory ? `<button class="secondary" data-done-train="${t.id}">Mark done</button>` : t.status === "assigned" ? "<small>Confirmed by your manager or HR</small>" : ""}</td></tr>`).join("")}</tbody></table></div>` : empty("No training", "Courses assigned to you appear here.")}</div>`;
  }
  if (tab === "competencies") return competenciesHtml();
  if (tab === "cycles") {
    const rows = await api("/admin/review-cycles");
    return `<div class="card"><div class="card-head"><div><h2>Review cycles</h2><p class="muted">Starting a cycle opens a self-review for every active employee.</p></div><button id="new-cycle">Start a cycle</button></div>${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Cycle</th><th>Phase</th><th>Period</th><th>Completed</th><th>Status</th><th></th></tr></thead><tbody>${rows.map((c) => `<tr><td>${esc(c.name)}</td><td>${PHASE[c.phase]}</td><td>${fmtDate(c.start_date)} – ${fmtDate(c.end_date)}</td><td>${c.completed} of ${c.reviews}</td><td><span class="pill ${c.status === "open" ? "" : "neutral"}">${c.status}</span></td><td><button class="secondary" data-cycle="${c.id}" data-name="${esc(c.name)}">Open</button></td></tr>`).join("")}</tbody></table></div>` : empty("No cycles", "Start the first review cycle.")}</div>`;
  }
  const rows = await api("/admin/trainings");
  return `<div class="card"><div class="card-head"><div><h2>Training</h2></div><button id="new-training">Assign training</button></div>${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Course</th><th>Hours</th><th>Due</th><th>Completed</th><th></th></tr></thead><tbody>${rows.map((t) => `<tr><td>${esc(t.title)}${t.mandatory ? ' <span class="pill">Mandatory</span>' : ""}</td><td>${t.hours}</td><td>${t.due_date ? fmtDate(t.due_date) : "—"}</td><td>${t.completed} of ${t.assigned}</td><td><button class="secondary" data-train="${t.id}" data-name="${esc(t.title)}">Records</button></td></tr>`).join("")}</tbody></table></div>` : empty("No training", "Assign a course to everyone or to selected people.")}</div>`;
}
function perfWire(tab) {
  if (tab === "multirater") return multiRaterWire();
  if (tab === "competencies") return competenciesWire();
  const on = (s, fn) =>
    document.querySelector(s)?.addEventListener("click", fn);
  const each = (s, fn) =>
    document.querySelectorAll(s).forEach((b) => (b.onclick = () => fn(b)));
  each("[data-progress]", (b) =>
    dialog(
      "Update progress",
      input(
        "progress",
        "Progress (%)",
        b.dataset.now,
        'type="number" min="0" max="100" required',
      ),
      async (f) => {
        await api(
          `/goals/${b.dataset.progress}`,
          { progress: Number(f.progress) },
          "PATCH",
        );
        notice("Updated.");
      },
    ),
  );
  on("#new-goal", () =>
    dialog(
      "Add a goal",
      `${input("title", "Goal", "", "required maxlength=150")}<label class="full">Details<input name="description" maxlength="1000"></label>${input("weight", "Weight (%)", 20, 'type="number" min="0" max="100"')}${input("due_date", "Due date", "", 'type="date"')}`,
      async (b) => {
        await api("/goals", {
          title: b.title,
          description: b.description || undefined,
          weight: Number(b.weight),
          due_date: b.due_date || undefined,
        });
        notice("Goal added.");
      },
    ),
  );
  each("[data-goal-history]", (b) => goalHistoryDialog(b.dataset.goalHistory));
  each("[data-comp-view]", (b) =>
    competencyResultsDialog(b.dataset.compView, `Competencies · ${b.dataset.name}`),
  );
  each("[data-self]", async (b) =>
    dialog(
      b.dataset.phase === "mid_year" ? "Mid-year check-in" : "Self-review",
      `${phaseRatingSel(b.dataset.phase)}<label class="full">${b.dataset.phase === "mid_year" ? "Progress so far, and help you need" : "How did the period go?"}<textarea name="comment" rows="5" maxlength="2000" required></textarea></label>${await competencyFields(b.dataset.self, "self")}`,
      async (f) => {
        await saveCompetencies(b.dataset.self, f);
        await api(`/reviews/${b.dataset.self}/self`, {
          rating: f.rating ? Number(f.rating) : undefined,
          comment: f.comment,
        });
        notice("Sent to your manager.");
        await loadMe();
      },
    ),
  );
  each("[data-mgr]", async (b) =>
    dialog(
      `${b.dataset.phase === "mid_year" ? "Check-in" : "Review"} of ${b.dataset.name}`,
      `${phaseRatingSel(b.dataset.phase)}<label class="full">Your assessment<textarea name="comment" rows="5" maxlength="2000" required></textarea></label>${await competencyFields(b.dataset.mgr, "manager")}`,
      async (f) => {
        await saveCompetencies(b.dataset.mgr, f);
        await api(`/reviews/${b.dataset.mgr}/manager`, {
          rating: f.rating ? Number(f.rating) : undefined,
          comment: f.comment,
        });
        notice("Review saved. HR will release the result.");
      },
    ),
  );
  each("[data-goals-of]", async (b) => {
    const goals = await api(`/goals?user_id=${b.dataset.goalsOf}`);
    viewDialog(`${b.dataset.name}'s goals`, goalRows(goals, false));
  });
  on("#give-fb", async () => {
    const people = (await api("/directory")).filter((p) => p.id !== me.id);
    dialog(
      "Give feedback",
      `<label>To<select name="to_user">${people.map((p) => `<option value="${p.id}">${esc(p.name)}${p.designation_name ? ` (${esc(p.designation_name)})` : ""}</option>`).join("")}</select></label>${sel(
        "kind",
        "Type",
        [
          ["praise", "Praise"],
          ["improve", "Something to improve"],
          ["note", "Note"],
        ],
      )}<label class="full">Feedback<textarea name="body" rows="4" maxlength="1500" required></textarea></label><label class="check"><input type="checkbox" name="private"> Private: only their managers and HR see it, not them</label>`,
      async (b) => {
        await api("/feedback", {
          to_user: Number(b.to_user),
          kind: b.kind,
          body: b.body,
          shared: !("private" in b),
        });
        notice("Sent.");
      },
    );
  });
  on("#new-kra", () =>
    dialog(
      "Add a KRA",
      `<label>Designation<select name="designation_id">${options(perfCache.org.designations, null, "—")}</select></label>${input("title", "Key result area", "", "required maxlength=150")}<label class="full">Details<input name="description" maxlength="1000"></label>${input("weight", "Weight (%)", 20, 'type="number" min="0" max="100"')}`,
      async (b) => {
        if (!b.designation_id) throw new Error("Choose a designation.");
        await api("/admin/kras", {
          designation_id: Number(b.designation_id),
          title: b.title,
          description: b.description || undefined,
          weight: Number(b.weight),
        });
        notice("Added.");
      },
    ),
  );
  each("[data-del-kra]", (b) =>
    busy(b, async () => {
      await api(`/admin/kras/${b.dataset.delKra}`, undefined, "DELETE");
      render();
    }),
  );
  on("#apply-kra", async () => {
    const people = (await api("/admin/employees?limit=200&active=1")).items;
  bulkDocsWire();
    dialog(
      "Apply KRAs",
      `<label>Employee<select name="user_id">${people.map((p) => `<option value="${p.id}">${esc(p.name)}${p.designation_name ? ` (${esc(p.designation_name)})` : ""}</option>`).join("")}</select></label><p class="full muted">Creates goals from the KRAs of their designation, skipping any they already have.</p>`,
      async (b) => {
        const r = await api(`/admin/employees/${b.user_id}/apply-kras`, {});
        notice(`${r.added} goal(s) created, ${r.skipped} already existed.`);
      },
    );
  });
  each("[data-done-train]", (b) =>
    busy(b, async () => {
      await api(`/trainings/records/${b.dataset.doneTrain}/complete`, {});
      render();
    }),
  );
  on("#new-cycle", () =>
    dialog(
      "Start a review cycle",
      `${sel("phase", "Phase", Object.entries(PHASE), "year_end")}${input("name", "Name", `FY ${taxYearStart()}-${String(taxYearStart() + 1).slice(2)}`, "required maxlength=80")}${input("start_date", "Period start", `${taxYearStart()}-04-01`, 'type="date" required')}${input("end_date", "Period end", `${taxYearStart() + 1}-03-31`, 'type="date" required')}`,
      async (b) => {
        const r = await api("/admin/review-cycles", b);
        notice(`Started for ${r.reviews} people.`);
      },
    ),
  );
  each("[data-cycle]", async (b) => {
    const rows = await api(`/admin/review-cycles/${b.dataset.cycle}/reviews`);
    viewDialog(
      `${b.dataset.name} reviews`,
      `<div id="cycle-list"></div><div class="actions"><button class="ghost" id="close-cycle">Close this cycle</button></div>`,
    );
    pagedList(document.querySelector("dialog #cycle-list"), rows, {
      head: "<tr><th>Employee</th><th>Manager</th><th>Self</th><th>Manager rating</th><th>Status</th><th></th></tr>",
      row: (r) =>
        `<tr><td>${esc(r.employee_name)}<small>${esc(r.employee_code || "")}</small>${lateTrainingNote(r.overdue_training)}</td><td>${esc(r.manager_name || "—")}</td><td>${r.self_rating ?? "—"}</td><td>${r.own && !r.released ? '<span class="muted">hidden until released</span>' : (r.manager_rating ?? "—")}</td><td>${REVIEW_STATUS[r.status]}${r.released ? " · released" : ""}</td><td>${r.status === "completed" && !r.released ? (r.own ? '<span class="muted">Your own: someone else releases it</span>' : `<button class="ghost" data-release="${r.id}">Release</button>`) : ""}</td></tr>`,
      text: (r) => `${r.employee_name} ${r.employee_code || ""} ${r.manager_name || ""} ${REVIEW_STATUS[r.status]}${r.released ? " released" : ""}`,
      label: "reviews",
      placeholder: "Search name, manager or status",
      wire: (el) =>
        el.querySelectorAll("[data-release]").forEach(
          (x) =>
            (x.onclick = () =>
              busy(x, async () => {
                await api(`/admin/reviews/${x.dataset.release}/release`, {});
                const r = rows.find((y) => y.id === Number(x.dataset.release));
                if (r) r.released = 1;
                x.remove();
              })),
        ),
    });
    document.querySelector("dialog #close-cycle").onclick = async () => {
      await api(`/admin/review-cycles/${b.dataset.cycle}/close`, {});
      document.querySelector("dialog")?.remove();
      render();
    };
  });
  on("#new-training", () =>
    dialog(
      "Assign training",
      `${input("title", "Course", "", "required maxlength=150")}${input("hours", "Hours", 1, 'type="number" min="0.25" step="0.25"')}${input("due_date", "Due date", "", 'type="date"')}<label class="check"><input type="checkbox" name="mandatory"> Mandatory (completion confirmed by manager or HR)</label><p class="full muted">Assigned to everyone in the company.</p>`,
      async (b) => {
        const r = await api("/admin/trainings", {
          title: b.title,
          hours: Number(b.hours),
          due_date: b.due_date || undefined,
          mandatory: "mandatory" in b,
        });
        notice(`Assigned to ${r.assigned} people.`);
      },
    ),
  );
  each("[data-train]", async (b) => {
    const rows = await api(`/admin/trainings/${b.dataset.train}/records`);
    viewDialog(
      b.dataset.name,
      `<div class="table-wrap"><table><thead><tr><th>Employee</th><th>Status</th><th></th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r.employee_name)}</td><td>${r.status === "completed" ? `Done ${fmtDate(r.completed_on)}` : "To do"}</td><td>${r.status === "assigned" ? `<button class="ghost" data-confirm="${r.id}">Mark done</button>` : ""}</td></tr>`).join("")}</tbody></table></div>`,
    );
    document.querySelectorAll("dialog [data-confirm]").forEach(
      (x) =>
        (x.onclick = () =>
          busy(x, async () => {
            await api(`/trainings/records/${x.dataset.confirm}/complete`, {});
            x.remove();
          })),
    );
  });
}

// ---- 360° feedback rounds -------------------------------------------------------------------------
// Answer for colleagues, read your own results once a round closes, and (HR) run rounds.
// Answers are anonymous: results show averages by group, never names.
const ABOUT = {
  self: "Yourself",
  manager: "Someone in your team",
  report: "Your manager",
  peer: "A colleague",
};
let mrCache = {};
const resultTable = (r) =>
  `<div class="table-wrap"><table><thead><tr><th>Statement</th>${r.groups.map((g) => `<th>${esc(g.label)}<small>${g.hidden ? `fewer than ${r.min_group} answers, hidden` : `${g.answered} answer(s)`}</small></th>`).join("")}</tr></thead><tbody>${r.questions
    .map(
      (q) =>
        `<tr><td>${esc(q.text)}</td>${r.groups.map((g) => `<td>${q[g.key] ?? "—"}</td>`).join("")}</tr>`,
    )
    .join(
      "",
    )}</tbody></table></div>${r.comments.length ? `<h3>Comments</h3>${r.comments.map((c) => `<p class="callout">${esc(c)}</p>`).join("")}` : ""}`;
async function multiRaterHtml() {
  const manage = has("performance.manage");
  const [tasks, results, rounds] = await Promise.all([
    api("/feedback/tasks"),
    api("/feedback/results"),
    manage ? api("/admin/feedback-rounds") : [],
  ]);
  mrCache = { tasks, rounds };
  const open = tasks.filter((x) => !x.submitted_at && x.status === "open");
  return (
    `<div class="card"><h2>Feedback to give</h2><p class="muted">Rate each statement from 1 (rarely) to 5 (always). Your answers are anonymous: people see only averages, and small groups are hidden.</p>${
      open.length
        ? `<div class="table-wrap"><table><thead><tr><th>About</th><th>Round</th><th>Answer by</th><th></th></tr></thead><tbody>${open.map((x) => `<tr><td>${esc(x.subject_name)}<small>${esc(ABOUT[x.relation])}</small></td><td>${esc(x.round_name)}</td><td>${fmtDate(x.closes_on)}</td><td><button data-answer="${x.id}">Give feedback</button></td></tr>`).join("")}</tbody></table></div>`
        : empty("Nothing to answer", "Requests for feedback appear here.")
    }</div>` +
    `<div class="card"><h2>My 360° results</h2>${
      results.length
        ? results.map((r) => `<h3>${esc(r.name)}</h3>${resultTable(r)}`).join("")
        : empty(
            "No results yet",
            "Your results appear here when a round you were part of closes.",
          )
    }</div>` +
    (manage
      ? `<div class="card"><div class="card-head"><div><h2>360° rounds</h2><p class="muted">Each person is rated by themselves, their manager, their team and up to the chosen number of peers.</p></div><button id="mr-new">Start a round</button></div>${
          rounds.length
            ? `<div class="table-wrap"><table><thead><tr><th>Round</th><th>People</th><th>Answered</th><th>Closes</th><th>Status</th><th></th></tr></thead><tbody>${rounds.map((r) => `<tr><td>${esc(r.name)}</td><td>${r.subjects}</td><td>${r.submitted} of ${r.requests}</td><td>${fmtDate(r.closes_on)}</td><td><span class="pill ${r.status === "open" ? "" : "neutral"}">${esc(r.status)}</span></td><td>${r.status === "open" ? `<button class="secondary" data-mr-close="${r.id}">Close and share results</button> ` : ""}<button class="ghost" data-mr-results="${r.id}">Results</button></td></tr>`).join("")}</tbody></table></div>`
            : empty("No rounds yet", "Start one to collect anonymous feedback.")
        }</div>`
      : "")
  );
}
function multiRaterWire() {
  document.querySelectorAll("[data-answer]").forEach(
    (b) =>
      (b.onclick = () => {
        const x = mrCache.tasks.find((t) => t.id === Number(b.dataset.answer));
        const words = ["Rarely", "Sometimes", "Often", "Usually", "Always"];
        dialog(
          `Feedback about ${x.subject_name}`,
          `<p class="full muted">${esc(x.round_name)} · anonymous</p>${x.questions
            .map(
              (q, i) =>
                `<label class="full">${esc(q)}<select name="q${i}" required><option value="">Choose…</option>${[1, 2, 3, 4, 5].map((n) => `<option value="${n}">${n} · ${words[n - 1]}</option>`).join("")}</select></label>`,
            )
            .join(
              "",
            )}<label class="full">Comment (optional, shown without your name)<textarea name="comment" rows="3" maxlength="1000"></textarea></label>`,
          async (f) => {
            await api(`/feedback/tasks/${x.id}`, {
              ratings: x.questions.map((_, i) => Number(f[`q${i}`])),
              comment: f.comment || null,
            });
            notice("Thank you. Your feedback was saved anonymously.");
          },
        );
      }),
  );
  document.querySelector("#mr-new")?.addEventListener("click", async () => {
    const [people, questions] = await Promise.all([
      api("/directory"),
      api("/feedback/default-questions"),
    ]);
    dialog(
      "Start a 360° round",
      `${input("name", "Round name", "", 'required maxlength="100" placeholder="e.g. Annual 2026"')}${input("closes_on", "Answers close on", "", 'type="date" required')}${input("peers", "Peers per person", 3, 'type="number" min="0" max="8"')}<label class="full">Statements to rate (one per line)<textarea name="questions" rows="6">${esc(questions.join("\n"))}</textarea></label><div class="full"><strong>People to get feedback</strong><div class="check-grid">${people.map((p) => `<label class="check"><input type="checkbox" name="s:${p.id}"> ${esc(p.name)}</label>`).join("")}</div></div>`,
      async (f) => {
        await api("/admin/feedback-rounds", {
          name: f.name,
          closes_on: f.closes_on,
          peers: Number(f.peers),
          questions: f.questions
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean),
          subject_ids: Object.keys(f)
            .filter((k) => k.startsWith("s:"))
            .map((k) => Number(k.slice(2))),
        });
        notice("Round started. Everyone asked has been told.");
      },
    );
  });
  document.querySelectorAll("[data-mr-close]").forEach(
    (b) =>
      (b.onclick = () =>
        busy(b, async () => {
          if (
            !confirm(
              "Close this round? People then see their results and no more answers are taken.",
            )
          )
            return;
          await api(`/admin/feedback-rounds/${b.dataset.mrClose}/close`, {});
          notice("Closed. Each person has been told their results are ready.");
          await render();
        })),
  );
  document.querySelectorAll("[data-mr-results]").forEach(
    (b) =>
      (b.onclick = () =>
        busy(b, async () => {
          const d = await api(
            `/admin/feedback-rounds/${b.dataset.mrResults}/results`,
          );
          viewDialog(
            `${d.round.name} · results`,
            d.people
              .map(
                (p) =>
                  `<h3>${esc(p.name)} <small class="muted">${p.responses} answer(s)</small></h3>${resultTable(p)}`,
              )
              .join("") ||
              empty("No answers yet", "Results appear as people answer."),
          );
        })),
  );
}
