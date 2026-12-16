import { HttpError, integer, oneOf, string } from "../http.js";
import { requireOwned } from "../scope.js";
import { can } from "../rbac.js";
import { mayDecide } from "../approval.js";
import { readPrivate } from "./payroll-setup.js";

export const KINDS = [
  "id_proof",
  "address_proof",
  "pan",
  "education",
  "experience",
  "bank",
  "offer_letter",
  "medical",
  "form16",
  "photo",
  "esi_card",
  "hr_document",
  "transfer_letter",
  "pf_document",
  "other",
];
// Files HR gives to the employee (as opposed to proofs the employee hands in). They show under
// "HR documents" in the employee's app and portal.
export const HR_ISSUED = ["offer_letter", "form16", "esi_card", "hr_document", "transfer_letter"];
// Only HR adds these (an employee cannot upload their own transfer order or ESI card).
export const HR_ONLY = ["esi_card", "hr_document", "transfer_letter"];
// Folders on an employee's file, as HR sees it. Every type sits in exactly one folder.
export const FOLDERS = {
  kyc: { label: "KYC", kinds: ["id_proof", "address_proof", "pan", "photo", "bank"] },
  personal: { label: "Personal Documents", kinds: ["education", "experience", "medical", "other"] },
  pf: { label: "PF Document", kinds: ["pf_document"] },
  transfer: { label: "Transfer", kinds: ["transfer_letter"] },
  hr: { label: "HR letters & tax", kinds: ["offer_letter", "hr_document", "form16", "esi_card"] },
};
export const folderOf = (kind) => Object.keys(FOLDERS).find((f) => FOLDERS[f].kinds.includes(kind)) ?? "personal";
// HR keeps more on an employee's file than the employee uploads themselves.
const MAX_OWN = 30;
const MAX_FILE = 100;
export const TYPES = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
};
const MAX_BYTES = 2 * 1024 * 1024;

// A document that states a person's pay: the owner and payroll staff only.
export const salaryHidden = (user, d) =>
  d.user_id !== user.id && !can(user, "payroll.read") && (d.kind === "offer_letter" || Boolean(d.salary));

/** Validates an uploaded file body {mime,data}; returns the decoded bytes. */
export function checkFile(b) {
  const mime = oneOf(b.mime, "File type", Object.keys(TYPES));
  const data = string(b.data, "File", 3_000_000);
  if (!/^[A-Za-z0-9+/=]+$/.test(data))
    throw new HttpError(400, "The file is not valid.");
  const bytes = Buffer.from(data, "base64");
  if (bytes.length > MAX_BYTES)
    throw new HttpError(413, "Files can be up to 2 MB.");
  // The first bytes must match the declared type.
  const magic = {
    "application/pdf": "%PDF",
    "image/jpeg": "\xff\xd8\xff",
    "image/png": "\x89PNG",
  }[mime];
  if (bytes.subarray(0, magic.length).toString("latin1") !== magic)
    throw new HttpError(
      400,
      "The file does not look like a " + TYPES[mime].toUpperCase() + ".",
    );
  return { mime, data, bytes };
}

// Files are kept in the database as base64 text, so no separate file storage is needed;
// the limit keeps the database small. Large scans should be compressed before upload.
export function registerDocuments(router, app) {
  const { db, clock } = app;
  const nowIso = () => new Date(clock()).toISOString();
  const LIST =
    "SELECT d.id,d.user_id,d.salary,d.kind,d.name,d.mime,d.size,d.verified_at,d.created_at,v.name verified_by_name,up.name uploaded_by_name FROM documents d LEFT JOIN users v ON v.id=d.verified_by LEFT JOIN users up ON up.id=d.uploaded_by";
  const mayAccess = (user, ownerId) =>
    ownerId === user.id || can(user, "employees.write");

  router.get("/api/documents", async ({ user, query, send }) => {
    const target = query.get("user_id")
      ? integer(Number(query.get("user_id")))
      : user.id;
    if (!mayAccess(user, target))
      throw new HttpError(403, "You cannot see these documents.");
    const owner = await db
      .prepare("SELECT id FROM users WHERE id=? AND company_id=?")
      .get(target, user.company_id);
    if (!owner) throw new HttpError(404, "Employee not found.");
    return send(
      200,
      (
        await db
          .prepare(
            `${LIST} WHERE d.user_id=? AND d.deleted_at IS NULL ORDER BY d.id DESC`,
          )
          .all(target)
      )
        .filter((d) => !salaryHidden(user, d))
        .map((d) => ({ ...d, folder: folderOf(d.kind) })),
    );
  });
  router.post("/api/documents", async ({ user, body, send, audit }) => {
    const b = await body(3_000_000);
    const target = b.user_id ? integer(b.user_id) : user.id;
    if (!mayAccess(user, target))
      throw new HttpError(403, "You cannot add documents for this person.");
    const owner = await db
      .prepare("SELECT id FROM users WHERE id=? AND company_id=?")
      .get(target, user.company_id);
    if (!owner) throw new HttpError(404, "Employee not found.");
    const kind = oneOf(b.kind ?? "other", "Type", KINDS);
    // Only HR adds the files HR gives out (ESI card, letters and so on).
    if (HR_ONLY.includes(kind) && !can(user, "employees.write"))
      throw new HttpError(403, "Only HR can add this type of document.");
    const { mime, data, bytes } = checkFile(b);
    if (
      (
        await db
          .prepare(
            "SELECT COUNT(*) n FROM documents WHERE user_id=? AND deleted_at IS NULL",
          )
          .get(target)
      ).n >= (can(user, "employees.write") ? MAX_FILE : MAX_OWN)
    )
      throw new HttpError(
        409,
        `There are already ${can(user, "employees.write") ? MAX_FILE : MAX_OWN} documents on file. Remove one first.`,
      );
    const id = Number(
      (
        await db
          .prepare(
            "INSERT INTO documents(company_id,user_id,kind,name,mime,size,data,uploaded_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
          )
          .run(
            user.company_id,
            target,
            kind,
            string(b.name, "Name", 120).replace(/[\\/\r\n"]/g, "_"),
            mime,
            bytes.length,
            await app.blobs.put(data, "documents"),
            user.id,
            nowIso(),
          )
      ).lastInsertRowid,
    );
    await audit("document_uploaded", { id, employeeId: target });
    return send(201, { id });
  });
  // My ESI card: the ESI (IP) number payroll holds, masked except the last four digits, and the
  // e-Pehchan card HR uploaded, if any.
  router.get("/api/my-esi", async ({ user, send }) => {
    const ip = String((await readPrivate(app, user.id)).esi_ip ?? "");
    const card = await db
      .prepare(`${LIST} WHERE d.user_id=? AND d.kind='esi_card' AND d.deleted_at IS NULL ORDER BY d.id DESC LIMIT 1`)
      .get(user.id);
    return send(200, {
      esi_number: ip ? `${"•".repeat(Math.max(0, ip.length - 4))}${ip.slice(-4)}` : null,
      card: card ?? null,
    });
  });
  // Files HR has given me: letters, Form 16, ESI card and other HR documents.
  router.get("/api/my-hr-documents", async ({ user, send }) =>
    send(
      200,
      await db
        .prepare(
          `${LIST} WHERE d.user_id=? AND d.deleted_at IS NULL AND d.kind IN (${HR_ISSUED.map(() => "?").join(",")}) ORDER BY d.id DESC`,
        )
        .all(user.id, ...HR_ISSUED),
    ),
  );
  router.get(
    "/api/documents/:id/file",
    async ({ user, params, res, headers, audit }) => {
      const d = await requireOwned(
        db,
        "documents",
        integer(Number(params.id)),
        user.company_id,
        "document",
      );
      // Whoever may decide a leave request may also open its supporting document.
      const forLeave = async () => {
        const r = await db
          .prepare("SELECT user_id FROM leave_requests WHERE document_id=? AND company_id=?")
          .get(d.id, user.company_id);
        return r ? mayDecide(app, user, r.user_id) : false;
      };
      if (d.deleted_at || salaryHidden(user, d) || !(mayAccess(user, d.user_id) || (await forLeave())))
        throw new HttpError(404, "Document not found.");
      if (d.user_id !== user.id)
        await audit("document_viewed", { id: d.id, employeeId: d.user_id });
      res.writeHead(200, {
        ...headers,
        "Content-Type": d.mime,
        "Content-Disposition": `inline; filename="${d.name}.${TYPES[d.mime]}"`,
        "Cache-Control": "private, no-store",
      });
      res.end(await app.blobs.bytes(d.data));
    },
  );
  router.post(
    "/api/documents/:id/verify",
    { perm: "employees.write" },
    async ({ user, params, companyId, send, audit }) => {
      const d = await requireOwned(
        db,
        "documents",
        integer(Number(params.id)),
        companyId,
        "document",
      );
      await db
        .prepare("UPDATE documents SET verified_by=?,verified_at=? WHERE id=?")
        .run(user.id, nowIso(), d.id);
      await audit("document_verified", { id: d.id });
      return send(200, { ok: true });
    },
  );
  router.delete("/api/documents/:id", async ({ user, params, send, audit }) => {
    const d = await requireOwned(
      db,
      "documents",
      integer(Number(params.id)),
      user.company_id,
      "document",
    );
    // People can remove what they uploaded until HR verifies it; HR can always remove.
    const own =
      d.uploaded_by === user.id && !d.verified_at && d.user_id === user.id;
    if (!own && !can(user, "employees.write"))
      throw new HttpError(403, "You cannot remove this document.");
    await db
      .prepare("UPDATE documents SET deleted_at=?,data='' WHERE id=?")
      .run(nowIso(), d.id);
    await audit("document_removed", { id: d.id, employeeId: d.user_id });
    return send(200, { ok: true });
  });
  // Which required documents are missing, per person, for onboarding follow-up.
  router.get(
    "/api/admin/documents/missing",
    { perm: "employees.write" },
    async ({ companyId, query, send }) => {
      const need = (query.get("kinds") ?? "id_proof,address_proof,pan")
        .split(",")
        .filter((k) => KINDS.includes(k));
      const people = await db
        .prepare(
          "SELECT id,name,employee_code FROM users WHERE company_id=? AND active=1 AND role<>'super_admin' ORDER BY name",
        )
        .all(companyId);
      const have = await db
        .prepare(
          "SELECT user_id,kind FROM documents WHERE company_id=? AND deleted_at IS NULL",
        )
        .all(companyId);
      const by = new Map();
      for (const h of have)
        by.set(h.user_id, new Set([...(by.get(h.user_id) ?? []), h.kind]));
      return send(
        200,
        people
          .map((p) => ({
            ...p,
            missing: need.filter((k) => !by.get(p.id)?.has(k)),
          }))
          .filter((p) => p.missing.length),
      );
    },
  );
}
