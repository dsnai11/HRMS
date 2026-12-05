import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { actionLabel, blocks, imageSize, renderEmail } from "../server/mail-template.js";
import { buildMessage } from "../server/smtp.js";

const team = [
  "Dear Asha Rao,",
  "",
  "Attendance of your team on 05/12/2026, as of 10:15:",
  "",
  "Late (2)",
  "- Ravi Kumar (E12), in at 10:02",
  "- Meena (E19), in at 10:11",
  "",
  "The attached spreadsheet has the detail.",
  "",
  "This is an automatic message from the HRMS. Please do not reply.",
].join("\n");

test("plain text becomes paragraphs, headed lists, tables and buttons", () => {
  assert.deepEqual(
    blocks(team).map((b) => b.type),
    ["para", "para", "heading", "list", "para"],
    "the old 'automatic message' line moves to the footer",
  );
  const reset = blocks("Open this link within one hour to choose a new password:\nhttps://hr.example/?reset=ab12\n\nIf you did not ask for this, ignore this email.");
  assert.deepEqual(reset[1], { type: "button", url: "https://hr.example/?reset=ab12", label: "Reset password" });
  const pairs = blocks("Interview details\nCandidate: Ravi\nRound: HR round\nWhen: 6 Dec 2026, 10:00");
  assert.equal(pairs[1].type, "table");
  assert.deepEqual(pairs[1].rows[2], ["When", "6 Dec 2026, 10:00"]);
});

test("button words follow where the link goes", () => {
  assert.equal(actionLabel("https://x/test.html?t=1"), "Start the test");
  assert.equal(actionLabel("https://x/join.html?t=1"), "Complete your joining form");
  assert.equal(actionLabel("https://x/careers.html?c=1&job=4"), "View the job");
  assert.equal(actionLabel("https://x/verify.html?no=C-1"), "Verify the certificate");
  assert.equal(actionLabel("https://x/elsewhere"), "Open link");
});

test("branded page: logo, brand colour, heading, footer; safe for every mail program", () => {
  const html = renderEmail({
    subject: "Team Attendance Details - 05/12/2026",
    text: team,
    brand: { name: "Laxmi India Finance", primary: "#1d4ed8", logoUrl: "https://hr.example/brand/logo.png", logoWidth: 360, logoHeight: 137, portalUrl: "https://hr.example" },
    attachments: ["Team-attendance.csv"],
    sentAt: new Date("2026-12-05T05:00:00Z"),
  });
  assert.match(html, /<img src="https:\/\/hr\.example\/brand\/logo\.png" width="116" height="44"/, "Outlook needs the logo size written out");
  assert.match(html, /bgcolor="#1d4ed8"/, "the company's own colour");
  assert.match(html, /Late \(2\)/);
  assert.match(html, /Ravi Kumar \(E12\), in at 10:02/);
  assert.match(html, /Attached:<\/strong> Team-attendance\.csv/);
  assert.match(html, /Open the HR portal<\/a>/, "a portal button when the text has no link of its own");
  assert.match(html, /5 December 2026/);
  assert.match(html, /confidential/);
  assert.doesNotMatch(html, /Please do not reply\.<\/p>/, "the old line is not repeated in the body");
  // What keeps the look the same everywhere: a fixed-width table layout and inline styles, with
  // Outlook's own sizing and no scripts, forms or outside style sheets.
  assert.match(html, /<!--\[if mso\]><table role="presentation" width="600"/);
  assert.match(html, /<o:PixelsPerInch>96<\/o:PixelsPerInch>/);
  assert.doesNotMatch(html, /<script|<form|<link |<div class|display:\s*flex|display:\s*grid/i);
});

test("names and text are escaped, so nothing in them can break or take over the email", () => {
  const html = renderEmail({ subject: "<b>Hi</b>", text: 'Name: <img src=x onerror=alert(1)>\nCode: "E1"', brand: { name: "A & B" } });
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /&lt;b&gt;Hi&lt;\/b&gt;/);
  assert.match(html, /A &amp; B/);
  assert.doesNotMatch(html, /<img /, "no logo address, so the company name is shown as text");
});

test("logo size is read from PNG and JPEG files", () => {
  assert.deepEqual(imageSize(readFileSync(new URL("../public/brand/logo.png", import.meta.url))), { width: 360, height: 137 });
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 0, 50, 0, 200, 3, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(imageSize(jpeg), { width: 200, height: 50 });
  assert.equal(imageSize(Buffer.from("not an image at all, no")), null);
});

test("message with attachments: text and HTML together, files alongside", () => {
  const m = buildMessage({ from: "HRMS <hrms@lifc.in>", to: "a@b.in", subject: "Payslip", text: "Hello", html: "<p>Hello</p>", replyTo: "hr@lifc.in", attachments: [{ filename: "Payslip.pdf", content: "JVBERi0=" }] });
  assert.match(m, /Content-Type: multipart\/mixed/);
  assert.match(m, /Content-Type: multipart\/alternative/);
  assert.ok(m.indexOf("text/plain") < m.indexOf("text/html"), "plain first, HTML last (the preferred one)");
  assert.match(m, /Reply-To: hr@lifc\.in/);
  assert.match(m, /X-Auto-Response-Suppress: All/);
  assert.match(m, /application\/pdf; name="Payslip.pdf"/);
  const plain = buildMessage({ from: "h@lifc.in", to: "a@b.in", subject: "S", text: "Hi" });
  assert.doesNotMatch(plain, /multipart/, "without HTML it is the same simple message as before");
});

test("a short alert whose text only repeats the subject shows it once, with the portal button", () => {
  const html = renderEmail({ subject: "Your leave request was approved", text: "Your leave request was approved\n\nOpen the HR portal to see more.", brand: { portalUrl: "https://hr.example" } });
  assert.equal(html.match(/Your leave request was approved/g).length, 3, "the title tag, the inbox preview line and the heading; not again in the body");
  assert.match(html, /Open the HR portal<\/a>/);
  assert.doesNotMatch(html, /If the button does not work/, "no copy-this-address line under the plain portal button");
});
