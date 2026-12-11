const box = document.querySelector("#join");
const token = new URLSearchParams(location.search).get("t") || "";
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const KIND = {
  id_proof: "ID proof (Aadhaar, passport…)",
  address_proof: "Address proof",
  pan: "PAN card",
  education: "Education certificate",
  experience: "Experience / relieving letter",
  bank: "Cancelled cheque / passbook",
  photo: "Passport-size photograph (needed; JPG or PNG)",
  medical: "Medical certificate",
  form16: "Form 16",
  esi_card: "ESI card",
  other: "Other",
};
const fmt = (d) =>
  d
    ? new Intl.DateTimeFormat("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      }).format(new Date(`${d}T00:00:00Z`))
    : "";
let data = null;

async function call(path, body, method) {
  const res = await fetch(`/api/join/${encodeURIComponent(token)}${path}`, {
    ...(body !== undefined || method ? { method: method || "POST" } : {}),
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    headers: { "Content-Type": "application/json" },
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok)
    throw Object.assign(new Error(out.error || "Something went wrong."), {
      status: res.status,
    });
  return out;
}
function say(text, bad = false) {
  const el = box.querySelector("#msg");
  if (!el) return;
  el.textContent = text;
  el.className = bad ? "error-text" : "muted";
  el.scrollIntoView({ block: "nearest" });
}
function rows(kind, list, n, fields) {
  return Array.from({ length: n }, (_, i) => {
    const r = list[i] || {};
    return `<div class="join-rows ${kind}">${fields
      .map(
        ([k, l, attrs = ""]) =>
          `<label>${l}<input name="${kind}_${k}_${i}" value="${esc(r[k])}" ${attrs}></label>`,
      )
      .join("")}</div>`;
  }).join("");
}
function yesNo(name, value, ro) {
  return `<div class="join-yesno" role="radiogroup">${[["yes", "Yes"], ["no", "No"]]
    .map(([v, l]) => `<label class="check"><input type="radio" name="${name}" value="${v}" ${value === v ? "checked" : ""} ${ro}> ${l}</label>`)
    .join("")}</div>`;
}
// How complete the joiner is, with what is still missing.
function progressHtml(pr) {
  if (!pr) return "";
  return `<div class="card join-progress"><div class="join-progress-head"><strong>Your onboarding is ${pr.percent}% complete</strong></div><progress class="join-bar" value="${pr.percent}" max="100" aria-label="Onboarding complete">${pr.percent}%</progress>${
    pr.missing.length ? `<p class="muted">Still to do: ${pr.missing.map(esc).join(", ")}.</p>` : '<p class="muted">Everything is done. Thank you.</p>'
  }</div>`;
}
function steps(d) {
  const accepted = d.offer?.status === "accepted";
  const sent = ["submitted", "verified"].includes(d.status);
  return `<ul class="join-steps"><li class="done">1 · Offer</li><li class="${accepted ? "done" : ""}">2 · Accept</li><li class="${sent ? "done" : ""}">3 · Your details</li><li class="${d.status === "verified" ? "done" : ""}">4 · Verified</li></ul>`;
}

function draw() {
  const d = data;
  document.title = `${d.company} · Joining portal`;
  const o = d.offer;
  const f = d.form;
  const s = d.sensitive;
  let html = `<header><img class="page-logo" src="/brand/logo.png" alt=""><p class="eyebrow">${esc(d.company)}</p><h1>Welcome, ${esc(d.name)}</h1></header>${steps(d)}<p id="msg" class="muted" role="status"></p>${progressHtml(d.progress)}`;
  if (!o) {
    box.innerHTML =
      html +
      `<div class="card"><p>Your offer is not available right now. Please contact HR.</p></div>`;
    return;
  }
  html += `<div class="card"><h2>Your offer</h2><p class="muted">${esc(o.designation)} · joining ${fmt(o.joining_date)}</p><div class="join-letter">${o.letter.paragraphs.map((p) => `<p>${esc(p)}</p>`).join("")}<p><strong>${esc(o.letter.signoff)}</strong></p></div>`;
  if (o.status === "sent")
    html += `<form id="accept"><label>To accept, type your full name: <em>${esc(d.name)}</em><input name="full_name" autocomplete="name" required maxlength="100"></label><div class="actions spaced"><button type="submit">I accept this offer</button><button type="button" class="ghost" id="decline">I want to decline</button></div></form><form id="decline-form" hidden><label>Reason (optional)<input name="reason" maxlength="300"></label><div class="actions spaced"><button type="submit" class="secondary">Confirm decline</button></div></form>`;
  else html += `<div class="join-ok">You accepted this offer. Thank you.</div>`;
  html += `</div>`;
  if (d.credit)
    html += `<form id="consent" class="card"><h2>Credit check consent</h2>${
      d.credit.given_at
        ? `<div class="join-ok">Your consent was recorded on ${fmt(d.credit.given_at.slice(0, 10))}. Thank you.</div>`
        : `<p class="prewrap">${esc(d.credit.text)}</p><label class="check"><input type="checkbox" name="agree" required> I have read this and I agree</label><label>Type your full name: <em>${esc(d.name)}</em><input name="full_name" required maxlength="100" autocomplete="name"></label><div class="actions spaced"><button type="submit">Give my consent</button></div>`
    }</form>`;
  if (o.status !== "accepted") {
    box.innerHTML = html;
    wire();
    return;
  }
  if (d.appointment?.letter)
    html += `<div class="card" id="appointment-card"><h2>Your appointment letter</h2><div class="join-letter">${d.appointment.letter.paragraphs.map((p) => `<p>${esc(p)}</p>`).join("")}<p><strong>${esc(d.appointment.letter.signoff)}</strong></p></div>${
      d.appointment.accepted_at
        ? `<div class="join-ok">You accepted your appointment letter on ${fmt(d.appointment.accepted_at.slice(0, 10))}.</div>`
        : `<form id="appointment"><p class="muted">Please accept it before your first day: you can continue on your first day only after accepting it.</p><label>To accept, type your full name: <em>${esc(d.name)}</em><input name="full_name" autocomplete="name" required maxlength="100"></label><div class="actions spaced"><button type="submit">I accept my appointment letter</button></div></form>`
    }</div>`;
  if (d.status === "verified")
    html += `<div class="join-ok">HR has verified your details. We look forward to seeing you on ${fmt(o.joining_date)}. Your login will be shared by HR.</div>`;
  else if (d.status === "submitted")
    html += `<div class="join-ok">Your details are with HR for review. We will email you if anything needs correcting.</div>`;
  if (d.status === "changes_requested" && d.hr_note)
    html += `<div class="join-note"><strong>HR asked for a correction:</strong> ${esc(d.hr_note)}</div>`;
  if (d.agreements?.length)
    html += `<div class="card"><h2>Documents to sign</h2><p class="muted">Read each one, then type your full name to sign it.</p>${d.agreements
      .map(
        (a) =>
          `<form class="agreement" data-agreement="${a.id}"><h3>${esc(a.title)}${a.required ? "" : " (optional)"}</h3><p class="prewrap agreement-text">${esc(a.body)}</p>${
            a.signed_at
              ? `<div class="join-ok">Signed on ${fmt(a.signed_at.slice(0, 10))}.</div>`
              : `<label class="check"><input type="checkbox" name="agree" required> I have read and agree</label><label>Type your full name: <em>${esc(d.name)}</em><input name="full_name" required maxlength="100" autocomplete="name"></label><div class="actions spaced"><button type="submit">Sign</button></div>`
          }</form>`,
      )
      .join("")}</div>`;
  const ro = d.editable ? "" : "disabled";
  html += `<form id="details" class="card"><h2>Your details</h2><div class="form-grid">
    <label>Date of birth<input type="date" name="date_of_birth" value="${esc(f.date_of_birth)}" ${ro}></label>
    <label>Gender<select name="gender" ${ro}>${[
      ["", "—"],
      ["male", "Male"],
      ["female", "Female"],
      ["other", "Other"],
    ]
      .map(
        ([v, l]) =>
          `<option value="${v}" ${f.gender === v ? "selected" : ""}>${l}</option>`,
      )
      .join("")}</select></label>
    <label>Mobile<input name="phone" value="${esc(f.phone)}" maxlength="20" inputmode="tel" ${ro}></label>
    <label class="full">Current address<input name="address" value="${esc(f.address)}" maxlength="300" ${ro}></label>
    <label>Emergency contact name<input name="emergency_name" value="${esc(f.emergency_name)}" maxlength="100" ${ro}></label>
    <label>Emergency contact phone<input name="emergency_phone" value="${esc(f.emergency_phone)}" maxlength="20" inputmode="tel" ${ro}></label>
    <label>Relation<input name="emergency_relation" value="${esc(f.emergency_relation)}" maxlength="50" ${ro}></label>
  </div>
  <h2>Education</h2>${rows("edu", f.education || [], 3, [
    ["degree", "Degree"],
    ["institute", "Institute"],
    ["year", "Year", 'maxlength="4" inputmode="numeric"'],
    ["score", "Score"],
  ]).replaceAll("<input ", `<input ${ro} `)}
  <h2>Relatives in the company <small>(required)</small></h2><p class="muted">Does any relative of yours (family or in-laws) work at ${esc(d.company)} now?</p>${yesNo("relatives_declared", f.relatives_declared, ro)}
  <div id="relatives-rows" ${f.relatives_declared === "yes" ? "" : "hidden"}>${rows("rel", f.relatives || [], 2, [
    ["name", "Relative's name"],
    ["relation", "Relation"],
    ["employee_code", "Employee code"],
    ["department", "Branch or dept."],
  ]).replaceAll("<input ", `<input ${ro} `)}</div>
  <h2>Experience <small>(required)</small></h2><p class="muted">Have you worked before?</p>${yesNo("has_experience", f.has_experience, ro)}
  <div id="experience-rows" ${f.has_experience === "yes" ? "" : "hidden"}><h3>Previous employment</h3>${rows("job", f.employment || [], 3, [
    ["employer", "Employer"],
    ["role", "Role"],
    ["from", "From", 'type="month"'],
    ["to", "To", 'type="month"'],
  ]).replaceAll("<input ", `<input ${ro} `)}</div>`;
  if (d.encryption_configured)
    html += `<h2>Bank and ID numbers</h2><p class="muted">These are stored encrypted and shown only to authorised payroll staff.</p><div class="form-grid">
    <label>PAN<input name="pan" value="${esc(s.pan)}" maxlength="10" autocapitalize="characters" ${ro}></label>
    <label>UAN (if you have one)<input name="uan" value="${esc(s.uan)}" maxlength="12" inputmode="numeric" ${ro}></label>
    <label>Account holder name<input name="account_holder" value="${esc(s.account_holder)}" maxlength="100" ${ro}></label>
    <label>Bank name<input name="bank_name" value="${esc(s.bank_name)}" maxlength="60" ${ro}></label>
    <label>Account number<input name="bank_account" value="${esc(s.bank_account)}" maxlength="20" inputmode="numeric" ${ro}></label>
    <label>IFSC<input name="ifsc" value="${esc(s.ifsc)}" maxlength="11" autocapitalize="characters" ${ro}></label></div>`;
  const photo = d.documents.find((x) => x.kind === "photo");
  html += `<h2>Photograph for your ID card <small>(required)</small></h2><p class="muted">A clear passport-size photo, face in front, plain background. JPG or PNG up to 2 MB. Your ID card is made from it, and you cannot submit without it.</p>${
    photo
      ? `<div class="join-ok">Photo uploaded: ${esc(photo.name)}.${d.editable ? ' <button type="button" class="ghost" data-del="' + photo.id + '">Replace</button>' : ""}</div>`
      : d.editable
        ? `<div class="form-grid"><label>Photo<input type="file" id="photo-file" accept="image/jpeg,image/png"></label></div><div class="actions"><button type="button" class="secondary" id="photo-add">Upload photo</button></div>`
        : ""
  }`;
  html += `<h2>Documents</h2><p class="muted">PDF, JPG or PNG up to 2 MB each. An ID proof and an address proof are required.</p>${
    d.documents.length
      ? d.documents
          .map(
            (x) =>
              `<div class="join-doc"><span>${esc(x.name)}${(KIND[x.kind] || x.kind).toLowerCase().startsWith(x.name.toLowerCase().split(" (")[0]) ? "" : ` · ${esc(KIND[x.kind] || x.kind)}`}${x.pages ? ` · ${/[–,]/.test(x.pages) ? "pages" : "page"} ${esc(x.pages)} of your PDF` : ""}${x.verified ? " · verified" : ""}</span>${d.editable ? `<button type="button" class="ghost" data-del="${x.id}">Remove</button>` : ""}</div>`,
          )
          .join("")
      : ""
  }`;
  html += (d.bundles || [])
    .map(
      (b) =>
        `<p class="muted">${esc(b.name)}: ${
          b.status === "sorting"
            ? '<strong id="sorting">sorting the pages…</strong>'
            : b.status === "failed"
              ? `could not be sorted. ${esc(b.error || "")}`
              : `${b.pages} pages, sorted into the documents above. Remove any that are wrong.`
        }</p>`,
    )
    .join("");
  if (d.editable)
    html += `<h3>All your documents in one PDF?</h3><p class="muted">Upload it here (up to 20 MB). We find each document in it, such as PAN, Aadhaar, marksheets and relieving letter, and file it for you. Upload your photograph separately as a JPG or PNG.</p><div class="form-grid"><label>Combined PDF<input type="file" id="bundle-file" accept="application/pdf"></label></div><div class="actions"><button type="button" class="secondary" id="bundle-add">Upload and sort</button></div><h3>Or one document at a time</h3>`;
  if (d.editable)
    html += `<div class="form-grid"><label>Document type<select id="doc-kind">${d.doc_kinds.map((k) => `<option value="${k}">${esc(KIND[k] || k)}</option>`).join("")}</select></label><label>File<input type="file" id="doc-file" accept="application/pdf,image/jpeg,image/png"></label></div><div class="actions"><button type="button" class="secondary" id="doc-add">Upload document</button></div>`;
  if (d.editable)
    html += `<div class="actions spaced"><button type="button" class="secondary" id="save">Save and continue later</button><button type="submit">Submit to HR</button></div>`;
  html += `</form>`;
  box.innerHTML = html;
  wire();
}

function collect() {
  const form = box.querySelector("#details");
  const g = (n) => form.elements[n]?.value.trim() ?? "";
  const out = {};
  for (const k of [
    "date_of_birth",
    "gender",
    "phone",
    "address",
    "emergency_name",
    "emergency_phone",
    "emergency_relation",
  ])
    out[k] = g(k);
  out.education = [0, 1, 2]
    .map((i) => ({
      degree: g(`edu_degree_${i}`),
      institute: g(`edu_institute_${i}`),
      year: g(`edu_year_${i}`),
      score: g(`edu_score_${i}`),
    }))
    .filter((r) => Object.values(r).some(Boolean));
  const pick = (n) => form.querySelector(`input[name=${n}]:checked`)?.value ?? "";
  out.relatives_declared = pick("relatives_declared");
  out.relatives =
    out.relatives_declared === "yes"
      ? [0, 1]
          .map((i) => ({
            name: g(`rel_name_${i}`),
            relation: g(`rel_relation_${i}`),
            employee_code: g(`rel_employee_code_${i}`),
            department: g(`rel_department_${i}`),
          }))
          .filter((r) => Object.values(r).some(Boolean))
      : [];
  out.has_experience = pick("has_experience");
  out.employment = [0, 1, 2]
    .map((i) => ({
      employer: g(`job_employer_${i}`),
      role: g(`job_role_${i}`),
      from: g(`job_from_${i}`),
      to: g(`job_to_${i}`),
    }))
    .filter((r) => Object.values(r).some(Boolean));
  // A fresher has no previous employment to keep.
  if (out.has_experience === "no") out.employment = [];
  if (data.encryption_configured)
    for (const k of [
      "pan",
      "uan",
      "account_holder",
      "bank_name",
      "bank_account",
      "ifsc",
    ])
      out[k] = g(k);
  return out;
}
async function saveForm() {
  await call("/form", collect(), "PUT");
}
const toBase64 = (file) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(new Error("The file could not be read."));
    r.readAsDataURL(file);
  });
async function reload(message) {
  data = await call("", undefined, "GET");
  draw();
  if (message) say(message);
}
function guard(button, fn) {
  return async (e) => {
    e?.preventDefault();
    if (button) button.disabled = true;
    try {
      await fn();
    } catch (err) {
      say(err.message, true);
    } finally {
      if (button) button.disabled = false;
    }
  };
}
function wire() {
  const accept = box.querySelector("#accept");
  if (accept)
    accept.onsubmit = guard(
      accept.querySelector("button[type=submit]"),
      async () => {
        await call("/accept", { full_name: accept.elements.full_name.value });
        await reload("Offer accepted. Please fill in your details below.");
      },
    );
  const appt = box.querySelector("#appointment");
  if (appt)
    appt.onsubmit = guard(appt.querySelector("button[type=submit]"), async () => {
      await call("/appointment/accept", { full_name: appt.elements.full_name.value });
      await reload("Appointment letter accepted. Thank you.");
    });
  for (const [name, id] of [["relatives_declared", "#relatives-rows"], ["has_experience", "#experience-rows"]])
    box.querySelectorAll(`input[name=${name}]`).forEach((r) =>
      r.addEventListener("change", () => {
        box.querySelector(id).hidden = r.value !== "yes";
      }),
    );
  box.querySelector("#photo-add")?.addEventListener(
    "click",
    guard(box.querySelector("#photo-add"), async () => {
      const file = box.querySelector("#photo-file").files[0];
      if (!file) throw new Error("Choose your photo first.");
      if (!["image/jpeg", "image/png"].includes(file.type)) throw new Error("Use a JPG or PNG photo.");
      if (file.size > 2 * 1024 * 1024) throw new Error("The photo can be up to 2 MB.");
      await saveForm();
      await call("/documents", { kind: "photo", name: "ID card photo", mime: file.type, data: await toBase64(file) });
      await reload("Photo uploaded.");
    }),
  );
  box.querySelector("#decline")?.addEventListener("click", () => {
    box.querySelector("#decline-form").hidden = false;
  });
  const dec = box.querySelector("#decline-form");
  if (dec)
    dec.onsubmit = guard(dec.querySelector("button"), async () => {
      await call("/decline", { reason: dec.elements.reason.value });
      box.innerHTML = `<div class="card"><h2>Offer declined</h2><p>Thank you for letting us know. We wish you the best.</p></div>`;
    });
  const consent = box.querySelector("#consent");
  if (consent && consent.elements.agree)
    consent.onsubmit = guard(
      consent.querySelector("button[type=submit]"),
      async () => {
        await call("/credit-consent", {
          full_name: consent.elements.full_name.value,
          agree: consent.elements.agree.checked,
        });
        await reload("Consent recorded. Thank you.");
      },
    );
  box.querySelectorAll(".agreement").forEach((f) => {
    if (!f.elements.agree) return;
    f.onsubmit = guard(f.querySelector("button[type=submit]"), async () => {
      await call(`/agreements/${f.dataset.agreement}/acknowledge`, {
        full_name: f.elements.full_name.value,
        agree: f.elements.agree.checked,
      });
      await reload("Signed. Thank you.");
    });
  });
  const details = box.querySelector("#details");
  if (!details) return;
  box.querySelector("#save")?.addEventListener(
    "click",
    guard(box.querySelector("#save"), async () => {
      await saveForm();
      await reload("Saved. You can come back to this link any time.");
    }),
  );
  details.onsubmit = guard(
    details.querySelector("button[type=submit]"),
    async () => {
      await saveForm();
      await call("/submit", {});
      await reload("Submitted to HR. Thank you.");
    },
  );
  box.querySelector("#doc-add")?.addEventListener(
    "click",
    guard(box.querySelector("#doc-add"), async () => {
      const file = box.querySelector("#doc-file").files[0];
      if (!file) throw new Error("Choose a file first.");
      if (file.size > 2 * 1024 * 1024)
        throw new Error("Files can be up to 2 MB.");
      if (!["application/pdf", "image/jpeg", "image/png"].includes(file.type))
        throw new Error("Use a PDF, JPG or PNG file.");
      // The photograph becomes the profile photo, so it has to be a picture.
      if (box.querySelector("#doc-kind").value === "photo" && !["image/jpeg", "image/png"].includes(file.type))
        throw new Error("Upload the photograph as a JPG or PNG.");
      // Keep what has been typed so far; the page redraws after an upload.
      await saveForm();
      await call("/documents", {
        kind: box.querySelector("#doc-kind").value,
        name: file.name.replace(/\.[^.]+$/, "").slice(0, 100) || "document",
        mime: file.type,
        data: await toBase64(file),
      });
      await reload("Uploaded.");
    }),
  );
  box.querySelector("#bundle-add")?.addEventListener(
    "click",
    guard(box.querySelector("#bundle-add"), async () => {
      const file = box.querySelector("#bundle-file").files[0];
      if (!file) throw new Error("Choose the PDF first.");
      if (file.type !== "application/pdf") throw new Error("Choose a PDF file.");
      if (file.size > 20 * 1024 * 1024) throw new Error("The PDF can be up to 20 MB.");
      await saveForm();
      await call("/bundle", {
        name: file.name.replace(/\.[^.]+$/, "").slice(0, 100) || "documents",
        mime: "application/pdf",
        data: await toBase64(file),
      });
      await reload("Uploaded. Your documents are being sorted: this takes a few seconds a page.");
    }),
  );
  // While a PDF is being sorted, look again every few seconds (what was typed is saved first).
  if (box.querySelector("#sorting"))
    setTimeout(async () => {
      if (!box.querySelector("#sorting")) return;
      // A half-filled form that cannot be saved yet is not wiped by a redraw.
      if (data.editable && !(await saveForm().then(() => true, () => false))) return;
      await reload();
    }, 4000);
  box.querySelectorAll("[data-del]").forEach((b) => {
    b.onclick = guard(b, async () => {
      await saveForm();
      await call(`/documents/${b.dataset.del}`, undefined, "DELETE");
      await reload("Removed.");
    });
  });
}

(async () => {
  try {
    data = await call("", undefined, "GET");
    draw();
  } catch (e) {
    box.innerHTML = `<div class="card"><h2>${e.status === 410 ? "This link is closed" : "Link not valid"}</h2><p>${esc(e.message)}</p></div>`;
  }
})();
