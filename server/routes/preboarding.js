import { randomBytes } from "node:crypto";
import {
  HttpError,
  clientIp,
  integer,
  isoDate,
  oneOf,
  optionalString,
  string,
} from "../http.js";
import { tokenHash } from "../db.js";
import { requireOwned, staffWith } from "../scope.js";
import { offerLetter } from "../letters.js";
import {
  decryptJson,
  encryptJson,
  encryptionKey,
  mask,
} from "../crypto-store.js";
import { KINDS, TYPES, checkFile } from "./documents.js";
import { cleanPrivate } from "./payroll-setup.js";
import { DEFAULT_CONSENT } from "../credit.js";
import { loadCreditSettings } from "./credit.js";
import { agreementsFor } from "./onboarding-plus.js";
import { sortBundle, pageRange } from "../doc-sort.js";
import { joiningProgress, joinerAppointmentLetter, sendAppointmentLetter } from "../onboarding-journey.js";

const LINK_DAYS = 30;
const MAX_DOCS = 12;
// One PDF with all the documents, sorted by the server (see doc-sort.js).
const MAX_BUNDLE_BYTES = 20 * 1024 * 1024;
const MAX_BUNDLES = 5;
const EDITABLE = ["invited", "in_progress", "changes_requested"];
const GENDERS = ["male", "female", "other"];
const SENSITIVE = ["pan", "uan", "esi_ip", "bank_account"];
const phoneOk = /^[0-9+()\-\s]{7,20}$/;

const text = (v, label, max) => {
  const s = optionalString(v, label, max);
  return s === null || s === "" ? null : s;
};
const phone = (v, label) => {
  const s = text(v, label, 20);
  if (s !== null && !phoneOk.test(s))
    throw new HttpError(400, `${label} must be a valid phone number.`);
  return s;
};
const rows = (v, label, shape) => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > 6)
    throw new HttpError(400, `${label}: add up to 6 entries.`);
  return v.map((r) => {
    const out = {};
    for (const [k, [l, max]] of Object.entries(shape))
      out[k] = text(r?.[k], l, max);
    return out;
  });
};

/** Checks the editable (non-secret) part of the form; only fields that are present are changed. */
export function cleanForm(b, base = {}) {
  const f = { ...base };
  if (b.date_of_birth !== undefined) {
    f.date_of_birth = b.date_of_birth
      ? isoDate(b.date_of_birth, "Date of birth")
      : null;
    if (
      f.date_of_birth &&
      f.date_of_birth > new Date().toISOString().slice(0, 10)
    )
      throw new HttpError(400, "Date of birth cannot be in the future.");
  }
  if (b.gender !== undefined)
    f.gender = b.gender ? oneOf(b.gender, "Gender", GENDERS) : null;
  if (b.phone !== undefined) f.phone = phone(b.phone, "Phone");
  if (b.address !== undefined) f.address = text(b.address, "Address", 300);
  if (b.emergency_name !== undefined)
    f.emergency_name = text(b.emergency_name, "Emergency contact name", 100);
  if (b.emergency_phone !== undefined)
    f.emergency_phone = phone(b.emergency_phone, "Emergency contact phone");
  if (b.emergency_relation !== undefined)
    f.emergency_relation = text(
      b.emergency_relation,
      "Emergency contact relation",
      50,
    );
  if (b.education !== undefined)
    f.education = rows(b.education, "Education", {
      degree: ["Degree", 100],
      institute: ["Institute", 120],
      year: ["Year", 4],
      score: ["Score", 20],
    });
  // Compliance: does the joiner have relatives working in the company? Mandatory before submit.
  if (b.relatives_declared !== undefined)
    f.relatives_declared = b.relatives_declared ? oneOf(b.relatives_declared, "Relatives in the company", ["yes", "no"]) : null;
  if (b.relatives !== undefined)
    f.relatives = rows(b.relatives, "Relatives", {
      name: ["Relative's name", 100],
      relation: ["Relation", 50],
      employee_code: ["Their employee code", 30],
      department: ["Their department or branch", 100],
    });
  // Experience: "no" for a fresher skips the previous-employment questions.
  if (b.has_experience !== undefined)
    f.has_experience = b.has_experience ? oneOf(b.has_experience, "Experience", ["yes", "no"]) : null;
  if (b.employment !== undefined)
    f.employment = rows(b.employment, "Previous employment", {
      employer: ["Employer", 120],
      role: ["Role", 100],
      from: ["From", 10],
      to: ["To", 10],
      reason: ["Reason for leaving", 200],
    });
  return f;
}

/** Issues (or re-issues) the candidate's private joining link; returns the link and its expiry. */
export async function createInvite(app, actorId, companyId, candidate) {
  const { db, clock } = app;
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(clock() + LINK_DAYS * 86400000).toISOString();
  const existing = await db
    .prepare("SELECT id FROM preboarding WHERE candidate_id=?")
    .get(candidate.id);
  if (existing)
    await db
      .prepare("UPDATE preboarding SET token_hash=?,expires_at=? WHERE id=?")
      .run(tokenHash(token), expires, existing.id);
  else
    await db
      .prepare(
        "INSERT INTO preboarding(company_id,candidate_id,token_hash,expires_at,created_by,created_at) VALUES(?,?,?,?,?,?)",
      )
      .run(
        companyId,
        candidate.id,
        tokenHash(token),
        expires,
        actorId,
        new Date(clock()).toISOString(),
      );
  const base = (process.env.APP_URL || process.env.PUBLIC_URL || "").replace(
    /\/$/,
    "",
  );
  return { link: `${base}/join.html?t=${token}`, expires };
}

export function registerPreboarding(router, app) {
  const { db, transaction, clock, rateLimit } = app;
  const nowIso = () => new Date(clock()).toISOString();
  const today = () => app.dayOf(nowIso());
  const openRate = (req) => rateLimit(`join:${clientIp(req)}`, 300);

  const hrIds = async (companyId) =>
    (
      await staffWith(db, companyId, ["recruitment.manage", "employees.write"])
    ).map((r) => r.id);

  async function creditInfo(p) {
    const s = await loadCreditSettings(db, p.company_id);
    if (!s.enabled) return null;
    const given = await db
      .prepare(
        "SELECT given_at FROM credit_consents WHERE candidate_id=? ORDER BY id DESC LIMIT 1",
      )
      .get(p.candidate_id);
    return {
      text: s.consent_text || DEFAULT_CONSENT,
      given_at: given?.given_at ?? null,
    };
  }
  async function byToken(token) {
    if (typeof token !== "string" || token.length < 20 || token.length > 100)
      throw new HttpError(404, "This link is not valid.");
    const p = await db
      .prepare("SELECT * FROM preboarding WHERE token_hash=?")
      .get(tokenHash(token));
    if (!p) throw new HttpError(404, "This link is not valid.");
    if (p.expires_at < nowIso())
      throw new HttpError(410, "This link has expired. Ask HR for a new one.");
    const candidate = await db
      .prepare("SELECT * FROM candidates WHERE id=?")
      .get(p.candidate_id);
    if (candidate.stage === "hired")
      throw new HttpError(
        410,
        "You have already joined. Please sign in to the HR portal.",
      );
    if (["rejected", "withdrawn"].includes(candidate.stage))
      throw new HttpError(410, "This link is no longer active.");
    const offer = await db
      .prepare(
        "SELECT * FROM offers WHERE candidate_id=? AND status IN ('sent','accepted') ORDER BY id DESC",
      )
      .get(candidate.id);
    return { p, candidate, offer };
  }
  const readSensitive = (p) => {
    const key = encryptionKey();
    return p.sensitive && key ? decryptJson(p.sensitive, key) : {};
  };
  const maskedSensitive = (p) =>
    Object.fromEntries(
      Object.entries(readSensitive(p)).map(([k, v]) => [
        k,
        SENSITIVE.includes(k) ? mask(v) : v,
      ]),
    );
  const docsOf = (id) =>
    db
      .prepare(
        "SELECT id,kind,name,mime,size,verified,created_at,bundle_id,pages,sorted_by,sort_note FROM preboarding_documents WHERE preboarding_id=? ORDER BY id",
      )
      .all(id);
  // How complete the joiner is: every mandatory step (see onboarding-journey.js).
  const progressFor = async (p, offer) =>
    joiningProgress({
      p,
      offer,
      docs: p ? await docsOf(p.id) : [],
      agreements: await agreementsFor(db, p?.company_id ?? offer?.company_id, p?.candidate_id ?? offer?.candidate_id),
      sensitive: p ? readSensitive(p) : {},
    });
  const bundlesOf = async (id) => {
    const list = await db
      .prepare("SELECT id,name,size,pages,status,error,created_at,finished_at FROM preboarding_bundles WHERE preboarding_id=? ORDER BY id")
      .all(id);
    // A server restart stops a sort half way: start it again.
    for (const b of list) if (b.status === "sorting" && !sorting.has(b.id)) queueSort(b.id);
    return list;
  };
  // ---- sorting a combined PDF, one at a time (OCR is heavy), in the background ----
  const sorting = new Set();
  let sortChain = Promise.resolve();
  function queueSort(bundleId) {
    if (sorting.has(bundleId)) return sortChain;
    sorting.add(bundleId);
    sortChain = sortChain
      .then(() => runSort(bundleId))
      .catch((e) => console.error("Sorting joining PDF:", e.message))
      .finally(() => sorting.delete(bundleId));
    return sortChain;
  }
  app.sortJoiningBundle = queueSort;
  async function runSort(bundleId) {
    const b = await db.prepare("SELECT * FROM preboarding_bundles WHERE id=?").get(bundleId);
    if (!b || b.status !== "sorting") return;
    const p = await db.prepare("SELECT * FROM preboarding WHERE id=?").get(b.preboarding_id);
    let result;
    try {
      result = await sortBundle(await app.blobs.bytes(b.data));
    } catch (e) {
      const msg = /encrypt/i.test(e.message)
        ? "The PDF is password-protected. Save it without a password and upload it again."
        : /pages/.test(e.message)
          ? e.message
          : "The PDF could not be read. Upload the documents one by one instead.";
      await db.prepare("UPDATE preboarding_bundles SET status='failed',error=?,finished_at=? WHERE id=?").run(msg, nowIso(), b.id);
      return;
    }
    await transaction(async () => {
      const put = async (doc, kind, name, note) =>
        db
          .prepare(
            "INSERT INTO preboarding_documents(preboarding_id,kind,name,mime,size,data,created_at,bundle_id,pages,sorted_by,sort_note) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
          )
          .run(p.id, kind, name, "application/pdf", doc.bytes.length, await app.blobs.put(doc.bytes.toString("base64"), "joining"), nowIso(), b.id, pageRange(doc.pages), "auto", note);
      for (const doc of result.documents) {
        const note = !doc.key
          ? "Not recognised: choose the right type"
          : doc.guessed.length
            ? `Page ${pageRange(doc.guessed)} had no readable text and was added as the next page: check it`
            : null;
        await put(doc, doc.kind, doc.label, note);
      }
      // Aadhaar is also the usual address proof: file a copy there if nothing else was given.
      const aadhaar = result.documents.find((d) => d.key === "aadhaar");
      const hasAddress = (await db.prepare("SELECT 1 x FROM preboarding_documents WHERE preboarding_id=? AND kind='address_proof'").get(p.id));
      if (aadhaar && !hasAddress) await put(aadhaar, "address_proof", "Aadhaar card (address proof)", null);
      await db.prepare("UPDATE preboarding_bundles SET status='done',pages=?,finished_at=? WHERE id=?").run(result.pages, nowIso(), b.id);
      const known = result.documents.filter((d) => d.key).length;
      const unknown = result.documents.length - known;
      await db
        .prepare("INSERT INTO candidate_events(candidate_id,kind,detail,actor_id,created_at) VALUES(?,?,?,?,?)")
        .run(p.candidate_id, "documents_sorted", `${b.name}: ${result.pages} pages sorted into ${known} documents${unknown ? `, ${unknown} not recognised` : ""}`, b.uploaded_by, nowIso());
    });
  }
  // Checks an uploaded combined PDF and stores it for sorting.
  async function addBundle(p, b, uploadedBy) {
    if (b.mime !== "application/pdf") throw new HttpError(400, "Upload the combined documents as one PDF.");
    const data = string(b.data, "File", 28_000_000);
    if (!/^[A-Za-z0-9+/=]+$/.test(data)) throw new HttpError(400, "The file is not valid.");
    const bytes = Buffer.from(data, "base64");
    if (bytes.length > MAX_BUNDLE_BYTES) throw new HttpError(413, "The PDF can be up to 20 MB.");
    if (bytes.subarray(0, 4).toString("latin1") !== "%PDF") throw new HttpError(400, "The file is not a PDF.");
    if (Number((await db.prepare("SELECT COUNT(*) n FROM preboarding_bundles WHERE preboarding_id=?").get(p.id)).n) >= MAX_BUNDLES)
      throw new HttpError(409, `Up to ${MAX_BUNDLES} combined PDFs can be uploaded. Upload any others one by one.`);
    const id = Number(
      (
        await db
          .prepare("INSERT INTO preboarding_bundles(preboarding_id,name,size,data,uploaded_by,created_at) VALUES(?,?,?,?,?,?)")
          .run(p.id, string(b.name || "documents", "Name", 120).replace(/[\\/\r\n"]/g, "_"), bytes.length, await app.blobs.put(data, "joining"), uploadedBy, nowIso())
      ).lastInsertRowid,
    );
    queueSort(id);
    return id;
  }
  const markProgress = (p) =>
    p.status === "invited"
      ? db
          .prepare("UPDATE preboarding SET status='in_progress' WHERE id=?")
          .run(p.id)
      : null;

  // ---- candidate side: no login, the link is the credential ---------------------------------
  router.get(
    "/api/join/:token",
    { public: true },
    async ({ req, params, send }) => {
      openRate(req);
      const { p, candidate, offer } = await byToken(params.token);
      await db
        .prepare("UPDATE preboarding SET last_opened_at=? WHERE id=?")
        .run(nowIso(), p.id);
      const company = await db
        .prepare("SELECT name FROM companies WHERE id=?")
        .get(p.company_id);
      return send(200, {
        company: company.name,
        name: candidate.name,
        status: p.status,
        hr_note: p.hr_note,
        editable: EDITABLE.includes(p.status),
        encryption_configured: Boolean(encryptionKey()),
        offer: offer
          ? {
              status: offer.status,
              designation: offer.designation,
              joining_date: offer.joining_date,
              valid_until: offer.valid_until,
              letter: offerLetter({
                company: company.name,
                candidate,
                offer,
                today: today(),
              }),
            }
          : null,
        form: JSON.parse(p.form),
        sensitive: maskedSensitive(p),
        documents: await docsOf(p.id),
        bundles: await bundlesOf(p.id),
        progress: await progressFor(p, offer),
        appointment: p.appointment_sent_at
          ? { sent_at: p.appointment_sent_at, accepted_at: p.appointment_accepted_at, letter: (await joinerAppointmentLetter(app, p))?.letter ?? null }
          : null,
        // Joiners upload their own papers; letters and transfer orders come from HR.
        doc_kinds: KINDS.filter((k) => !["offer_letter", "transfer_letter", "hr_document"].includes(k)),
        credit: await creditInfo(p),
        agreements: (await agreementsFor(db, p.company_id, p.candidate_id)).map(
          (a) => ({
            id: a.id,
            title: a.title,
            body: a.body,
            kind: a.kind,
            required: Boolean(a.required),
            signed_at: a.given_at,
          }),
        ),
      });
    },
  );
  router.post(
    "/api/join/:token/accept",
    { public: true },
    async ({ req, params, body, send, audit }) => {
      openRate(req);
      const { p, candidate, offer } = await byToken(params.token);
      if (!offer || offer.status !== "sent")
        throw new HttpError(409, "There is no offer waiting for your reply.");
      if (offer.valid_until && offer.valid_until < today())
        throw new HttpError(409, "This offer has expired. Please contact HR.");
      const norm = (s) => s.trim().replace(/\s+/g, " ").toLowerCase();
      const typed = string((await body()).full_name, "Full name", 100);
      if (norm(typed) !== norm(candidate.name))
        throw new HttpError(
          400,
          "Type your full name exactly as it appears at the top of the letter.",
        );
      await transaction(async () => {
        await db
          .prepare(
            "UPDATE offers SET status='accepted',decided_at=?,accepted_name=?,accepted_ip=? WHERE id=?",
          )
          .run(nowIso(), typed.trim(), clientIp(req), offer.id);
        await db
          .prepare(
            "INSERT INTO candidate_events(candidate_id,kind,detail,actor_id,created_at) VALUES(?,?,?,?,?)",
          )
          .run(
            candidate.id,
            "offer_accepted",
            "Accepted online",
            null,
            nowIso(),
          );
      });
      await app.notify(await hrIds(p.company_id), {
        companyId: p.company_id,
        kind: "hiring",
        title: `${candidate.name} accepted the offer`,
        link: "hiring",
        email: true,
      });
      return send(200, { ok: true });
    },
  );
  router.post(
    "/api/join/:token/decline",
    { public: true },
    async ({ req, params, body, send }) => {
      openRate(req);
      const { p, candidate, offer } = await byToken(params.token);
      if (!offer || offer.status !== "sent")
        throw new HttpError(409, "There is no offer waiting for your reply.");
      const reason = text((await body()).reason, "Reason", 300);
      await transaction(async () => {
        await db
          .prepare(
            "UPDATE offers SET status='declined',decided_at=? WHERE id=?",
          )
          .run(nowIso(), offer.id);
        await db
          .prepare(
            "UPDATE candidates SET stage='rejected',closed_reason=?,updated_at=? WHERE id=?",
          )
          .run(
            reason ? `Declined the offer: ${reason}` : "Declined the offer",
            nowIso(),
            candidate.id,
          );
        await db
          .prepare(
            "INSERT INTO candidate_events(candidate_id,kind,detail,actor_id,created_at) VALUES(?,?,?,?,?)",
          )
          .run(candidate.id, "offer_declined", reason, null, nowIso());
      });
      await app.notify(await hrIds(p.company_id), {
        companyId: p.company_id,
        kind: "hiring",
        title: `${candidate.name} declined the offer`,
        link: "hiring",
        email: true,
      });
      return send(200, { ok: true });
    },
  );
  router.post(
    "/api/join/:token/agreements/:id/acknowledge",
    { public: true },
    async ({ req, params, body, send }) => {
      openRate(req);
      const { p, candidate } = await byToken(params.token);
      const doc = (await agreementsFor(db, p.company_id, p.candidate_id)).find(
        (d) => d.id === Number(params.id),
      );
      if (!doc) throw new HttpError(404, "Document not found.");
      if (doc.given_at) return send(200, { ok: true });
      const b = await body();
      const norm = (x) => x.trim().replace(/\s+/g, " ").toLowerCase();
      if (b.agree !== true)
        throw new HttpError(400, "Tick the box to confirm.");
      if (norm(string(b.full_name, "Full name", 100)) !== norm(candidate.name))
        throw new HttpError(
          400,
          "Type your full name exactly as shown to confirm.",
        );
      await db
        .prepare(
          "INSERT INTO joining_acks(document_id,candidate_id,title,text_snapshot,given_name,given_ip,given_at) VALUES(?,?,?,?,?,?,?)",
        )
        .run(
          doc.id,
          candidate.id,
          doc.title,
          doc.body,
          b.full_name.trim(),
          clientIp(req),
          nowIso(),
        );
      await app.audit(
        null,
        "joining_document_signed",
        { candidateId: candidate.id, documentId: doc.id },
        p.company_id,
      );
      return send(200, { ok: true });
    },
  );
  router.put(
    "/api/join/:token/form",
    { public: true },
    async ({ req, params, body, send }) => {
      openRate(req);
      const { p } = await byToken(params.token);
      if (!EDITABLE.includes(p.status))
        throw new HttpError(
          409,
          "Your details are with HR. Please wait for their reply.",
        );
      const b = await body(64_000);
      const form = cleanForm(b, JSON.parse(p.form));
      let sensitive = p.sensitive;
      const wantsSecret = Object.keys(b).some((k) =>
        [
          "pan",
          "uan",
          "esi_ip",
          "bank_account",
          "ifsc",
          "bank_name",
          "account_holder",
        ].includes(k),
      );
      if (wantsSecret) {
        const key = encryptionKey();
        if (!key)
          throw new HttpError(
            503,
            "Bank and ID numbers cannot be saved online yet. Please give them to HR directly.",
          );
        // A masked value sent back unchanged (••••1234) means "keep what is stored".
        const incoming = Object.fromEntries(
          Object.entries(b).filter(
            ([, v]) => typeof v !== "string" || !v.includes("•"),
          ),
        );
        sensitive = encryptJson(cleanPrivate(incoming, readSensitive(p)), key);
      }
      await db
        .prepare("UPDATE preboarding SET form=?,sensitive=? WHERE id=?")
        .run(JSON.stringify(form), sensitive ?? null, p.id);
      await markProgress(p);
      return send(200, { ok: true });
    },
  );
  router.post(
    "/api/join/:token/documents",
    { public: true },
    async ({ req, params, body, send }) => {
      openRate(req);
      const { p } = await byToken(params.token);
      if (!EDITABLE.includes(p.status))
        throw new HttpError(
          409,
          "Your details are with HR. Please wait for their reply.",
        );
      const b = await body(3_000_000);
      const { mime, data, bytes } = checkFile(b);
      const kind = oneOf(
        b.kind ?? "other",
        "Type",
        KINDS.filter((k) => k !== "offer_letter"),
      );
      if (
        (
          await db
            .prepare(
              "SELECT COUNT(*) n FROM preboarding_documents WHERE preboarding_id=? AND bundle_id IS NULL",
            )
            .get(p.id)
        ).n >= MAX_DOCS
      )
        throw new HttpError(
          409,
          `You can upload up to ${MAX_DOCS} files. Remove one first.`,
        );
      const id = Number(
        (
          await db
            .prepare(
              "INSERT INTO preboarding_documents(preboarding_id,kind,name,mime,size,data,created_at) VALUES(?,?,?,?,?,?,?)",
            )
            .run(
              p.id,
              kind,
              string(b.name, "Name", 120).replace(/[\\/\r\n"]/g, "_"),
              mime,
              bytes.length,
              await app.blobs.put(data, "joining"),
              nowIso(),
            )
        ).lastInsertRowid,
      );
      await markProgress(p);
      return send(201, { id });
    },
  );
  // The joiner reads the appointment letter and accepts it by typing their name.
  router.post(
    "/api/join/:token/appointment/accept",
    { public: true },
    async ({ req, params, body, send }) => {
      openRate(req);
      const { p, candidate } = await byToken(params.token);
      if (!p.appointment_sent_at) throw new HttpError(409, "Your appointment letter has not been sent yet.");
      if (p.appointment_accepted_at) return send(200, { ok: true });
      const name = string((await body()).full_name, "Full name", 100);
      if (name.trim().toLowerCase().replace(/\s+/g, " ") !== candidate.name.trim().toLowerCase().replace(/\s+/g, " "))
        throw new HttpError(400, `Type your full name exactly as shown: ${candidate.name}.`);
      await db
        .prepare("UPDATE preboarding SET appointment_accepted_at=?,appointment_accepted_name=?,appointment_accepted_ip=? WHERE id=?")
        .run(nowIso(), name, clientIp(req), p.id);
      await db
        .prepare("INSERT INTO candidate_events(candidate_id,kind,detail,actor_id,created_at) VALUES(?,?,?,?,?)")
        .run(candidate.id, "appointment_accepted", `Accepted as "${name}"`, null, nowIso());
      // Already hired (the letter went out late): the first-day block lifts too.
      if (candidate.user_id)
        await db.prepare("UPDATE users SET appointment_accepted_at=? WHERE id=?").run(nowIso(), candidate.user_id);
      await app.notify(await hrIds(p.company_id), {
        companyId: p.company_id,
        kind: "hiring",
        title: `${candidate.name} accepted the appointment letter`,
        link: "hiring",
      });
      return send(200, { ok: true });
    },
  );
  router.post(
    "/api/join/:token/bundle",
    { public: true },
    async ({ req, params, body, send }) => {
      openRate(req);
      const { p } = await byToken(params.token);
      if (!EDITABLE.includes(p.status))
        throw new HttpError(409, "Your details are with HR. Please wait for their reply.");
      const id = await addBundle(p, await body(28_000_000), null);
      await markProgress(p);
      return send(201, { id });
    },
  );
  router.delete(
    "/api/join/:token/documents/:id",
    { public: true },
    async ({ req, params, send }) => {
      openRate(req);
      const { p } = await byToken(params.token);
      if (!EDITABLE.includes(p.status))
        throw new HttpError(
          409,
          "Your details are with HR. Please wait for their reply.",
        );
      await db
        .prepare(
          "DELETE FROM preboarding_documents WHERE id=? AND preboarding_id=?",
        )
        .run(integer(Number(params.id)), p.id);
      return send(200, { ok: true });
    },
  );
  router.post(
    "/api/join/:token/submit",
    { public: true },
    async ({ req, params, send }) => {
      openRate(req);
      const { p, candidate, offer } = await byToken(params.token);
      if (!EDITABLE.includes(p.status))
        throw new HttpError(409, "Your details have already been submitted.");
      if (!offer || offer.status !== "accepted")
        throw new HttpError(
          409,
          "Please accept the offer before submitting your details.",
        );
      const form = JSON.parse(p.form);
      const missing = [];
      for (const [k, l] of [
        ["date_of_birth", "date of birth"],
        ["address", "address"],
        ["emergency_name", "emergency contact name"],
        ["emergency_phone", "emergency contact phone"],
      ])
        if (!form[k]) missing.push(l);
      if (encryptionKey()) {
        const s = readSensitive(p);
        for (const [k, l] of [
          ["bank_account", "bank account number"],
          ["ifsc", "IFSC"],
          ["account_holder", "account holder name"],
        ])
          if (!s[k]) missing.push(l);
      }
      for (const a of await agreementsFor(db, p.company_id, p.candidate_id))
        if (a.required && !a.given_at) missing.push(`sign "${a.title}"`);
      if (!["yes", "no"].includes(form.relatives_declared))
        missing.push("answer whether any relative works in the company");
      else if (form.relatives_declared === "yes" && !(form.relatives ?? []).some((r) => r.name && r.relation))
        missing.push("give your relative's name and relation");
      if (!["yes", "no"].includes(form.has_experience)) missing.push("answer whether you have work experience");
      else if (form.has_experience === "yes" && !(form.employment ?? []).some((r) => r.employer))
        missing.push("add your previous employment");
      const kinds = (await docsOf(p.id)).map((d) => d.kind);
      for (const [k, l] of [
        ["id_proof", "an ID proof"],
        ["address_proof", "an address proof"],
        ["photo", "a passport-size photograph"],
      ])
        if (!kinds.includes(k)) missing.push(`upload ${l}`);
      for (const d of await docsOf(p.id))
        if (d.kind === "photo" && !["image/jpeg", "image/png"].includes(d.mime))
          missing.push("upload the photograph as a JPG or PNG");
      if (missing.length)
        throw new HttpError(400, `Still needed: ${missing.join(", ")}.`);
      await db
        .prepare(
          "UPDATE preboarding SET status='submitted',submitted_at=?,hr_note=NULL WHERE id=?",
        )
        .run(nowIso(), p.id);
      await app.notify(await hrIds(p.company_id), {
        companyId: p.company_id,
        kind: "hiring",
        title: `${candidate.name} submitted joining details`,
        link: "hiring",
        email: true,
      });
      return send(200, { ok: true });
    },
  );
  router.get(
    "/api/join/:token/documents/:id/file",
    { public: true },
    async ({ req, params, res, headers }) => {
      openRate(req);
      const { p } = await byToken(params.token);
      const d = await db
        .prepare(
          "SELECT * FROM preboarding_documents WHERE id=? AND preboarding_id=?",
        )
        .get(integer(Number(params.id)), p.id);
      if (!d) throw new HttpError(404, "Document not found.");
      res.writeHead(200, {
        ...headers,
        "Content-Type": d.mime,
        "Content-Disposition": `inline; filename="${d.name}.${TYPES[d.mime]}"`,
        "Cache-Control": "private, no-store",
      });
      res.end(await app.blobs.bytes(d.data));
    },
  );

  // ---- HR side ------------------------------------------------------------------------------
  router.post(
    "/api/admin/candidates/:id/preboarding/invite",
    { perm: "recruitment.manage" },
    async ({ user, params, companyId, send, audit }) => {
      const c = await requireOwned(
        db,
        "candidates",
        integer(Number(params.id)),
        companyId,
        "candidate",
      );
      if (c.stage === "hired")
        throw new HttpError(409, "This candidate has already joined.");
      if (c.rehire_status === "hold")
        throw new HttpError(409, "This profile is on hold as an ex-employee. Accept or reject it first.");
      const offer = await db
        .prepare(
          "SELECT * FROM offers WHERE candidate_id=? AND status IN ('sent','accepted') ORDER BY id DESC",
        )
        .get(c.id);
      if (!offer)
        throw new HttpError(
          409,
          "Mark the offer as sent before inviting the candidate to the joining portal.",
        );
      const { link, expires } = await createInvite(app, user.id, companyId, c);
      const company = await db
        .prepare("SELECT name FROM companies WHERE id=?")
        .get(companyId);
      const emailed = c.email
        ? await app.notify.mail(
            companyId,
            c.email,
            `Your offer from ${company.name}`,
            `Dear ${c.name},\n\nCongratulations. Please use the secure link below to read your offer, accept it and share your joining details:\n\n${link}\n\nThe link is valid for ${LINK_DAYS} days and is meant only for you.\n\n${company.name}`,
            undefined,
            { outsider: true },
          )
        : false;
      await audit("preboarding_invited", { candidateId: c.id });
      return send(201, { link, emailed, expires_at: expires });
    },
  );
  router.get(
    "/api/admin/candidates/:id/preboarding",
    { perm: "recruitment.manage" },
    async ({ params, companyId, send }) => {
      const c = await requireOwned(
        db,
        "candidates",
        integer(Number(params.id)),
        companyId,
        "candidate",
      );
      const p = await db
        .prepare("SELECT * FROM preboarding WHERE candidate_id=?")
        .get(c.id);
      if (!p) return send(200, { invited: false });
      return send(200, {
        invited: true,
        id: p.id,
        status: p.status,
        expires_at: p.expires_at,
        expired: p.expires_at < nowIso(),
        submitted_at: p.submitted_at,
        last_opened_at: p.last_opened_at,
        hr_note: p.hr_note,
        form: JSON.parse(p.form),
        sensitive: maskedSensitive(p),
        documents: await docsOf(p.id),
        bundles: await bundlesOf(p.id),
        progress: await progressFor(p, await db.prepare("SELECT * FROM offers WHERE candidate_id=? AND status IN ('sent','accepted') ORDER BY id DESC").get(c.id)),
        appointment: { sent_at: p.appointment_sent_at, accepted_at: p.appointment_accepted_at, accepted_name: p.appointment_accepted_name },
      });
    },
  );
  const ownedDoc = async (id, companyId) => {
    const d = await db
      .prepare(
        "SELECT d.*,p.company_id FROM preboarding_documents d JOIN preboarding p ON p.id=d.preboarding_id WHERE d.id=?",
      )
      .get(integer(Number(id)));
    if (!d || d.company_id !== companyId)
      throw new HttpError(404, "Document not found.");
    return d;
  };
  router.get(
    "/api/admin/preboarding/documents/:id/file",
    { perm: "recruitment.manage" },
    async ({ params, companyId, res, headers, audit }) => {
      const d = await ownedDoc(params.id, companyId);
      await audit("preboarding_document_viewed", { id: d.id });
      res.writeHead(200, {
        ...headers,
        "Content-Type": d.mime,
        "Content-Disposition": `inline; filename="${d.name}.${TYPES[d.mime]}"`,
        "Cache-Control": "private, no-store",
      });
      res.end(await app.blobs.bytes(d.data));
    },
  );
  // HR has the joiner's documents as one PDF (often by email): the server sorts it the same way.
  router.post(
    "/api/admin/candidates/:id/preboarding/bundle",
    { perm: "recruitment.manage" },
    async ({ user, params, companyId, body, send, audit }) => {
      const c = await requireOwned(db, "candidates", integer(Number(params.id)), companyId, "candidate");
      if (c.stage === "hired") throw new HttpError(409, "This candidate has already joined.");
      // No joining-portal record yet: make one without emailing anything.
      if (!(await db.prepare("SELECT id FROM preboarding WHERE candidate_id=?").get(c.id)))
        await createInvite(app, user.id, companyId, c);
      const p = await db.prepare("SELECT * FROM preboarding WHERE candidate_id=?").get(c.id);
      const id = await addBundle(p, await body(28_000_000), user.id);
      await audit("preboarding_bundle_uploaded", { candidateId: c.id, bundleId: id });
      return send(201, { id });
    },
  );
  router.get(
    "/api/admin/preboarding/bundles/:id/file",
    { perm: "recruitment.manage" },
    async ({ params, companyId, res, headers, audit }) => {
      const b = await db
        .prepare("SELECT b.*,p.company_id FROM preboarding_bundles b JOIN preboarding p ON p.id=b.preboarding_id WHERE b.id=?")
        .get(integer(Number(params.id)));
      if (!b || b.company_id !== companyId) throw new HttpError(404, "File not found.");
      await audit("preboarding_bundle_viewed", { id: b.id });
      res.writeHead(200, {
        ...headers,
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${b.name}.pdf"`,
        "Cache-Control": "private, no-store",
      });
      res.end(await app.blobs.bytes(b.data));
    },
  );
  // HR corrects a sorted file: another type, or a clearer name.
  router.patch(
    "/api/admin/preboarding/documents/:id",
    { perm: "recruitment.manage" },
    async ({ params, companyId, body, send, audit }) => {
      const d = await ownedDoc(params.id, companyId);
      const b = await body();
      const kind = b.kind === undefined ? d.kind : oneOf(b.kind, "Type", KINDS.filter((k) => k !== "offer_letter"));
      const name = b.name === undefined ? d.name : string(b.name, "Name", 120).replace(/[\\/\r\n"]/g, "_");
      if (kind === "photo" && !["image/jpeg", "image/png"].includes(d.mime))
        throw new HttpError(400, "The photograph has to be a JPG or PNG picture.");
      await db
        .prepare("UPDATE preboarding_documents SET kind=?,name=?,sort_note=CASE WHEN sorted_by='auto' THEN NULL ELSE sort_note END,sorted_by=CASE WHEN sorted_by='auto' THEN 'hr' ELSE sorted_by END WHERE id=?")
        .run(kind, name, d.id);
      await audit("preboarding_document_changed", { id: d.id, kind, from: d.kind });
      return send(200, { ok: true });
    },
  );
  router.post(
    "/api/admin/preboarding/documents/:id/verify",
    { perm: "recruitment.manage" },
    async ({ params, companyId, body, send, audit }) => {
      const d = await ownedDoc(params.id, companyId);
      const verified = (await body()).verified === false ? 0 : 1;
      await db
        .prepare("UPDATE preboarding_documents SET verified=?,sort_note=CASE WHEN ?=1 THEN NULL ELSE sort_note END WHERE id=?")
        .run(verified, verified, d.id);
      await audit("preboarding_document_verified", { id: d.id, verified });
      return send(200, { ok: true });
    },
  );
  router.post(
    "/api/admin/candidates/:id/preboarding/review",
    { perm: "recruitment.manage" },
    async ({ user, params, companyId, body, send, audit }) => {
      const c = await requireOwned(
        db,
        "candidates",
        integer(Number(params.id)),
        companyId,
        "candidate",
      );
      const p = await db
        .prepare("SELECT * FROM preboarding WHERE candidate_id=?")
        .get(c.id);
      if (!p || p.status !== "submitted")
        throw new HttpError(409, "There is nothing waiting for review.");
      const b = await body();
      const decision = oneOf(b.decision, "Decision", [
        "verified",
        "changes_requested",
      ]);
      const note = text(b.note, "Note", 500);
      if (decision === "changes_requested" && !note)
        throw new HttpError(400, "Tell the candidate what to correct.");
      if (decision === "verified") {
        const bad = await db
          .prepare(
            "SELECT COUNT(*) n FROM preboarding_documents WHERE preboarding_id=? AND verified=0 AND kind IN ('id_proof','address_proof')",
          )
          .get(p.id);
        if (bad.n > 0)
          throw new HttpError(
            409,
            "Verify the ID and address proofs before approving.",
          );
      }
      await db
        .prepare(
          "UPDATE preboarding SET status=?,hr_note=?,verified_by=?,verified_at=? WHERE id=?",
        )
        .run(decision, note, user.id, nowIso(), p.id);
      await audit("preboarding_reviewed", { candidateId: c.id, decision });
      if (decision === "changes_requested" && c.email) {
        await app.notify.mail(
          companyId,
          c.email,
          "Please update your joining details",
          `Dear ${c.name},\n\nHR needs a correction in your joining details:\n\n${note}\n\nPlease open your joining link again to update and resubmit.`,
          undefined,
          { outsider: true },
        );
      }
      return send(200, { ok: true });
    },
  );
  // Everyone due to join or recently joined, with how far their onboarding has got.
  router.post(
    "/api/admin/candidates/:id/appointment/send",
    { perm: "recruitment.manage" },
    async ({ user, params, companyId, send, audit }) => {
      const c = await requireOwned(db, "candidates", integer(Number(params.id)), companyId, "candidate");
      const p = await db.prepare("SELECT * FROM preboarding WHERE candidate_id=?").get(c.id);
      if (!p) throw new HttpError(409, "Invite the candidate to the joining portal first.");
      const r = await sendAppointmentLetter(app, p, user.id);
      if (!r.sent) throw new HttpError(409, r.reason);
      await audit("appointment_letter_sent", { candidateId: c.id });
      return send(200, r);
    },
  );
  // The signed-in new joiner's own appointment letter (first day, if not accepted before).
  const myAppointment = async (user) => {
    const c = await db.prepare("SELECT id FROM candidates WHERE user_id=? ORDER BY id DESC").get(user.id);
    const p = c ? await db.prepare("SELECT * FROM preboarding WHERE candidate_id=?").get(c.id) : null;
    return p ? { p, a: await joinerAppointmentLetter(app, p, { employeeCode: user.employee_code }) } : { p: null, a: null };
  };
  router.get("/api/my-appointment", async ({ user, send }) => {
    const { a } = await myAppointment(user);
    return send(200, {
      required: Boolean(user.appointment_required),
      accepted_at: user.appointment_accepted_at,
      name: user.name,
      letter: a?.letter ?? null,
    });
  });
  router.post("/api/my-appointment/accept", async ({ req, user, body, send, audit }) => {
    if (!user.appointment_required || user.appointment_accepted_at) return send(200, { ok: true });
    const name = string((await body()).full_name, "Full name", 100);
    const norm = (v) => v.trim().toLowerCase().replace(/\s+/g, " ");
    if (norm(name) !== norm(user.name)) throw new HttpError(400, `Type your full name exactly as shown: ${user.name}.`);
    const at = nowIso();
    await db.prepare("UPDATE users SET appointment_accepted_at=? WHERE id=?").run(at, user.id);
    const { p } = await myAppointment(user);
    if (p && !p.appointment_accepted_at)
      await db
        .prepare("UPDATE preboarding SET appointment_sent_at=COALESCE(appointment_sent_at,?),appointment_accepted_at=?,appointment_accepted_name=?,appointment_accepted_ip=? WHERE id=?")
        .run(at, at, name, clientIp(req), p.id);
    await audit("appointment_accepted", { userId: user.id });
    return send(200, { ok: true });
  });
  // Department contacts (SPoCs) sent to every joiner with the joining-day welcome mail.
  router.get("/api/admin/onboarding/spocs", { perm: "recruitment.manage" }, async ({ companyId, send }) =>
    send(200, {
      spocs: await db.prepare("SELECT * FROM onboarding_spocs WHERE company_id=? ORDER BY sort,id").all(companyId),
      appointment_days_before: (await db.prepare("SELECT appointment_days_before n FROM companies WHERE id=?").get(companyId)).n,
    }),
  );
  router.post("/api/admin/onboarding/spocs", { perm: "recruitment.manage" }, async ({ companyId, body, send, audit }) => {
    const b = await body();
    const email = text(b.email, "Email", 254);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "Enter a valid email.");
    const n = Number((await db.prepare("SELECT COUNT(*) n FROM onboarding_spocs WHERE company_id=?").get(companyId)).n);
    if (n >= 40) throw new HttpError(409, "Up to 40 contacts.");
    const id = Number(
      (
        await db
          .prepare("INSERT INTO onboarding_spocs(company_id,area,name,email,phone,sort,created_at) VALUES(?,?,?,?,?,?,?)")
          .run(companyId, string(b.area, "Department or area", 80), string(b.name, "Name", 100), email, phone(b.phone, "Phone"), n, nowIso())
      ).lastInsertRowid,
    );
    await audit("onboarding_spoc_added", { id });
    return send(201, { id });
  });
  router.delete("/api/admin/onboarding/spocs/:id", { perm: "recruitment.manage" }, async ({ params, companyId, send, audit }) => {
    await db.prepare("DELETE FROM onboarding_spocs WHERE id=? AND company_id=?").run(integer(Number(params.id)), companyId);
    await audit("onboarding_spoc_removed", { id: Number(params.id) });
    return send(200, { ok: true });
  });
  router.put("/api/admin/onboarding/appointment-days", { perm: "recruitment.manage" }, async ({ companyId, body, send, audit }) => {
    const n = Number((await body()).days);
    if (!Number.isInteger(n) || n < 0 || n > 30) throw new HttpError(400, "Choose 0 to 30 days.");
    await db.prepare("UPDATE companies SET appointment_days_before=? WHERE id=?").run(n, companyId);
    await audit("appointment_days_changed", { days: n });
    return send(200, { ok: true });
  });
  router.get(
    "/api/admin/onboarding/joiners",
    { perm: "recruitment.manage" },
    async ({ companyId, send }) => {
      const pending = await db
        .prepare(
          `SELECT c.id candidate_id,c.name,o.designation,o.joining_date,o.status offer_status,p.status preboarding_status,
             (SELECT COUNT(*) FROM preboarding_documents d WHERE d.preboarding_id=p.id) docs,
             (SELECT COUNT(*) FROM preboarding_documents d WHERE d.preboarding_id=p.id AND d.verified=1) docs_verified,
             (SELECT COUNT(*) FROM joining_documents j WHERE j.company_id=c.company_id AND j.active=1 AND j.required=1) agreements_required,
             (SELECT COUNT(*) FROM joining_acks a JOIN joining_documents j ON j.id=a.document_id WHERE a.candidate_id=c.id AND j.active=1 AND j.required=1) agreements_signed,
             (SELECT k.risk FROM credit_checks k WHERE k.candidate_id=c.id AND k.status IN ('completed','manual') ORDER BY k.id DESC LIMIT 1) credit_risk,
             (SELECT 1 FROM credit_consents x WHERE x.candidate_id=c.id LIMIT 1) credit_consent
           FROM candidates c JOIN offers o ON o.candidate_id=c.id AND o.status IN ('sent','accepted')
           LEFT JOIN preboarding p ON p.candidate_id=c.id
           WHERE c.company_id=? AND c.stage='offer' ORDER BY o.joining_date`,
        )
        .all(companyId);
      const joined = await db
        .prepare(
          `SELECT u.id user_id,u.name,u.employee_code,u.date_of_joining,u.probation_end_date,b.name buddy_name,
             (SELECT COUNT(*) FROM onboarding_tasks t WHERE t.user_id=u.id) tasks,
             (SELECT COUNT(*) FROM onboarding_tasks t WHERE t.user_id=u.id AND t.done=1) tasks_done,
             (SELECT COUNT(*) FROM documents d WHERE d.user_id=u.id AND d.deleted_at IS NULL) docs,
             (SELECT COUNT(*) FROM documents d WHERE d.user_id=u.id AND d.deleted_at IS NULL AND d.verified_at IS NOT NULL) docs_verified,
             (SELECT COUNT(*) FROM joining_acks a WHERE a.user_id=u.id) policies_signed,
             (SELECT COUNT(*) FROM assets x WHERE x.assigned_to=u.id AND x.status='assigned') assets,
             (SELECT COUNT(*) FROM training_records r WHERE r.user_id=u.id) trainings,
             (SELECT COUNT(*) FROM training_records r WHERE r.user_id=u.id AND r.status='completed') trainings_done
           FROM users u LEFT JOIN users b ON b.id=u.buddy_id
           WHERE u.company_id=? AND u.active=1 AND u.date_of_joining>=? ORDER BY u.date_of_joining DESC LIMIT 100`,
        )
        .all(companyId, addDays(today(), -60));
      // Completion of every mandatory step, so the onboarding team can follow up before day one.
      for (const row of pending) {
        const p = await db.prepare("SELECT * FROM preboarding WHERE candidate_id=?").get(row.candidate_id);
        const offer = await db.prepare("SELECT * FROM offers WHERE candidate_id=? AND status IN ('sent','accepted') ORDER BY id DESC").get(row.candidate_id);
        const pr = await progressFor(p, { ...offer, company_id: companyId });
        row.percent = pr.percent;
        row.missing = pr.missing;
        row.appointment_accepted = Boolean(p?.appointment_accepted_at);
        row.appointment_sent = Boolean(p?.appointment_sent_at);
      }
      return send(200, { pending, joined });
    },
  );
  function addDays(d, n) {
    const x = new Date(`${d}T00:00:00Z`);
    x.setUTCDate(x.getUTCDate() + n);
    return x.toISOString().slice(0, 10);
  }
}

/** Reads a candidate's pre-boarding data for the hire step: profile fields, secrets and files. */
export async function preboardingForHire(app, candidateId) {
  const p = await app.db
    .prepare("SELECT * FROM preboarding WHERE candidate_id=?")
    .get(candidateId);
  if (!p) return null;
  const key = encryptionKey();
  return {
    id: p.id,
    status: p.status,
    form: JSON.parse(p.form),
    sensitive: p.sensitive && key ? decryptJson(p.sensitive, key) : {},
    documents: await app.db
      .prepare(
        "SELECT * FROM preboarding_documents WHERE preboarding_id=? ORDER BY id",
      )
      .all(p.id),
  };
}
