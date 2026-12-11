import { test } from "node:test";
import assert from "node:assert/strict";
import { openPglite } from "../server/pglite.js";
import { createAdmin } from "../server/db.js";
import { createApp } from "../server/index.js";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { classifyPage, groupPages, pageRange } from "../server/doc-sort.js";

test("a combined joining PDF is split and each document filed under its own type", async (t) => {
  const db = await openPglite();
  await createAdmin(db, { name: "Admin", email: "admin@example.test", password: "Admin-password-123" });
  const { server } = createApp({ db });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(async () => {
          await db.close();
          resolve();
        });
        server.closeAllConnections();
      }),
  );
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const token = (
    await (await fetch(`${base}/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "admin@example.test", password: "Admin-password-123", native: true }) })).json()
  ).token;
  const call = async (path, body, method = body === undefined ? "GET" : "POST") => {
    const res = await fetch(base + path, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };

  // The candidate's documents, scanned into one PDF in no special order.
  const pages = [
    ["INCOME TAX DEPARTMENT", "GOVT. OF INDIA", "Permanent Account Number Card", "ABCDE1234F"],
    ["Government of India", "Asha Rao", "DOB: 01/01/1998", "1234 5678 9012", "Aadhaar - Aam Aadmi ka Adhikar"],
    ["Unique Identification Authority of India", "Address: 12 MG Road, Jaipur", "1234 5678 9012"],
    ["Central Board of Secondary Education", "Secondary School Examination 2013", "Marks Statement", "Roll No 1234567"],
    ["Central Board of Secondary Education", "Senior School Certificate Examination", "Higher Secondary 2015", "Marks obtained"],
    ["University of Rajasthan", "Bachelor of Commerce", "Degree awarded at the convocation 2018"],
    [],
    ["To whom it may concern", "This is to certify that Asha Rao was employed with us", "She was relieved on 30 June 2026.", "Relieving letter"],
    ["Shopping list: milk, bread, eggs"],
  ];
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = pdf.addPage([595, 842]);
    lines.forEach((l, i) => page.drawText(l, { x: 50, y: 780 - i * 24, size: 14, font }));
  }
  const combined = Buffer.from(await pdf.save());

  const job = (await call("/admin/openings", { title: "Sales Officer" })).data.id;
  const cid = (await call("/admin/candidates", { name: "Asha Rao", email: "asha@example.test", opening_id: job })).data.id;
  const up = await call(`/admin/candidates/${cid}/preboarding/bundle`, { name: "Asha all documents", mime: "application/pdf", data: combined.toString("base64") });
  assert.equal(up.status, 201, JSON.stringify(up.data));
  let pre;
  for (let i = 0; i < 100; i++) {
    pre = (await call(`/admin/candidates/${cid}/preboarding`)).data;
    if (pre.bundles[0].status !== "sorting") break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(pre.bundles[0].status, "done", pre.bundles[0].error);
  assert.equal(pre.bundles[0].pages, 9);
  const docs = pre.documents.map((d) => [d.name, d.kind, d.pages]);
  assert.deepEqual(docs, [
    ["PAN card", "pan", "1"],
    ["Aadhaar card", "id_proof", "2–3"],
    ["10th marksheet", "education", "4"],
    ["12th marksheet", "education", "5"],
    ["Degree and marksheets", "education", "6–7"],
    ["Experience / relieving letter", "experience", "8"],
    ["Not recognised", "other", "9"],
    ["Aadhaar card (address proof)", "address_proof", "2–3"],
  ]);
  // Each file holds only its own pages.
  const fileOf = async (id) => (await fetch(`${base}/admin/preboarding/documents/${id}/file`, { headers: { Authorization: `Bearer ${token}` } })).arrayBuffer();
  const aadhaar = pre.documents.find((d) => d.name === "Aadhaar card");
  assert.equal((await PDFDocument.load(await fileOf(aadhaar.id))).getPageCount(), 2);
  // A blank page after the degree is added to it, and HR is asked to check it.
  assert.match(pre.documents.find((d) => d.pages === "6–7").sort_note, /Page 7 had no readable text/);
  const unknown = pre.documents.find((d) => d.name === "Not recognised");
  assert.match(unknown.sort_note, /choose the right type/);

  // HR moves the unknown page; the note goes and the change is remembered as HR's.
  assert.equal((await call(`/admin/preboarding/documents/${unknown.id}`, { kind: "medical", name: "Medical certificate" }, "PATCH")).status, 200);
  const moved = (await call(`/admin/candidates/${cid}/preboarding`)).data.documents.find((d) => d.id === unknown.id);
  assert.deepEqual([moved.kind, moved.name, moved.sorted_by, moved.sort_note], ["medical", "Medical certificate", "hr", null]);
  assert.equal((await call(`/admin/preboarding/documents/${unknown.id}`, { kind: "photo" }, "PATCH")).status, 400, "a PDF is not a photograph");

  // The original stays available; the history says what happened.
  const orig = await fetch(`${base}/admin/preboarding/bundles/${pre.bundles[0].id}/file`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(orig.status, 200);
  assert.equal((await PDFDocument.load(await orig.arrayBuffer())).getPageCount(), 9);
  const c = (await call(`/admin/candidates/${cid}`)).data;
  assert.match(c.events.find((e) => e.kind === "documents_sorted").detail, /9 pages sorted into 6 documents, 1 not recognised/);

  // Not a PDF, or a broken one: refused, or failed with a plain reason.
  assert.equal((await call(`/admin/candidates/${cid}/preboarding/bundle`, { name: "x", mime: "application/pdf", data: Buffer.from("hello").toString("base64") })).status, 400);
  const broken = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.from("garbage")]);
  await call(`/admin/candidates/${cid}/preboarding/bundle`, { name: "broken", mime: "application/pdf", data: broken.toString("base64") });
  for (let i = 0; i < 50; i++) {
    pre = (await call(`/admin/candidates/${cid}/preboarding`)).data;
    if (pre.bundles[1].status !== "sorting") break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(pre.bundles[1].status, "failed");
  assert.match(pre.bundles[1].error, /could not be read/);
});

test("pages are recognised from their words; runs of pages become one document", () => {
  assert.equal(classifyPage("Salary Slip for May 2026 Basic HRA Net Pay 25,000").key, "payslip");
  assert.equal(classifyPage("STATE BANK OF INDIA Pay ... or bearer Rupees IFSC SBIN0001 CANCELLED").key, "cheque");
  assert.equal(classifyPage("FORM NO. 16 Certificate under section 203 of the Income-tax Act").key, "form16");
  assert.equal(classifyPage("Republic of India Passport No. K1234567 P<INDRAO<<ASHA").key, "passport");
  assert.equal(classifyPage("Higher Secondary Certificate Examination marks obtained").key, "class12");
  assert.equal(classifyPage("hello"), null);
  const g = groupPages([{ key: "payslip", kind: "experience", label: "Salary slips" }, { key: "payslip", kind: "experience", label: "Salary slips" }, null, { key: "pan", kind: "pan", label: "PAN card" }, null, { key: "payslip", kind: "experience", label: "Salary slips" }]);
  assert.deepEqual(g.map((x) => [x.label, x.pages]), [["Salary slips (1)", [1, 2, 3]], ["PAN card", [4]], ["Not recognised", [5]], ["Salary slips (2)", [6]]]);
  assert.equal(pageRange([1, 2, 3, 5, 7, 8]), "1–3, 5, 7–8");
});
