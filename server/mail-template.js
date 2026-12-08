// Branded HTML version of every email the HRMS sends. Each email is still written as plain text
// (so the text version stays exactly as before); this turns that text into a clean, company-
// branded page: the logo, the brand colour, a heading, tidy lists and detail tables, a button for
// the main link, and a standard footer.
//
// Mail programs differ a lot (Outlook on Windows draws HTML with Microsoft Word), so the layout
// uses only what all of them show the same way: tables for layout, styles written on each element,
// common fonts, a fixed 600-pixel column that shrinks on phones, and a button Outlook draws itself.
import { palette } from "./brand.js";

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const FONT = "'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const URL_ONLY = /^https?:\/\/\S+$/;
const BULLET = /^\s*[-•*]\s+/;
const PAIR = /^([A-Z][^:\n]{0,38}):\s+(\S.*)$/;
// Lines the old plain emails ended with; the footer and the portal button now say these.
const DROP = [/^This is an automatic message from the HRMS\.?( Please do not reply\.?)?$/i, /^Open the HR portal to see more\.?$/i];

/** The words on the button, from where the link goes. */
export function actionLabel(url) {
  const u = String(url);
  if (/[?&]reset=/.test(u)) return "Reset password";
  if (/\/test\.html/.test(u)) return "Start the test";
  if (/\/candidate-chat\.html/.test(u)) return "Open the chat";
  if (/\/join\.html/.test(u)) return "Complete your joining form";
  if (/\/alumni\.html/.test(u)) return "Open the alumni portal";
  if (/\/careers\.html\?[^#]*job=/.test(u)) return "View the job";
  if (/\/careers\.html\?[^#]*t=/.test(u)) return "Open your application";
  if (/\/careers\.html/.test(u)) return "View open jobs";
  if (/\/verify\.html/.test(u)) return "Verify the certificate";
  if (/\/api\/learning\/media\//.test(u)) return "Watch the video";
  if (/\.ics(\?|$)/.test(u)) return "Add to calendar";
  if (/meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|zoom\.us\/j|meet\.jit\.si/.test(u)) return "Join the interview";
  return "Open link";
}

// Web addresses inside a sentence become links.
const linkify = (text, color) =>
  esc(text).replace(
    /https?:\/\/[^\s<]+[^\s<.,;:!?)'"]/g,
    (u) => `<a href="${u}" style="color:${color};text-decoration:underline;word-break:break-all;">${u}</a>`,
  );

const headingBefore = (lines, i) => {
  const l = lines[i].trim();
  return i + 1 < lines.length && BULLET.test(lines[i + 1]) && l.length <= 70 && !/[.,:;]$/.test(l);
};

/** Splits the plain text into blocks: paragraphs, lists, detail tables, headings and buttons. */
export function blocks(text) {
  const out = [];
  const paras = String(text ?? "")
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((p) => p.split("\n").map((l) => l.trimEnd()).filter((l) => l.trim() && !DROP.some((d) => d.test(l.trim()))))
    .filter((p) => p.length);
  for (const lines of paras) {
    let i = 0;
    while (i < lines.length) {
      const line = lines[i].trim();
      if (URL_ONLY.test(line)) {
        out.push({ type: "button", url: line, label: actionLabel(line) });
        i++;
        continue;
      }
      if (BULLET.test(line)) {
        const items = [];
        while (i < lines.length && BULLET.test(lines[i])) items.push(lines[i++].replace(BULLET, ""));
        out.push({ type: "list", items });
        continue;
      }
      // Two or more "Label: value" lines in a row read best as a small table.
      let j = i;
      while (j < lines.length && PAIR.test(lines[j].trim()) && !URL_ONLY.test(lines[j].trim())) j++;
      if (j - i >= 2) {
        out.push({ type: "table", rows: lines.slice(i, j).map((l) => l.trim().match(PAIR).slice(1, 3)) });
        i = j;
        continue;
      }
      // A short line with no full stop, right before a list, is that list's heading.
      if (headingBefore(lines, i)) {
        out.push({ type: "heading", text: line });
        i++;
        continue;
      }
      // Otherwise a paragraph, up to the next link, list, heading or table.
      const para = [];
      while (i < lines.length) {
        const l = lines[i].trim();
        if (URL_ONLY.test(l) || BULLET.test(l)) break;
        if (para.length && headingBefore(lines, i)) break;
        if (para.length && PAIR.test(l) && i + 1 < lines.length && PAIR.test(lines[i + 1].trim())) break;
        para.push(l);
        i++;
      }
      out.push({ type: "para", lines: para });
    }
  }
  return out;
}

// A button every mail program shows: Outlook on Windows draws its own shape (VML); the rest use
// a coloured table cell with a link.
function button(url, label, color, fallback = true) {
  const width = Math.max(180, Math.min(420, label.length * 9 + 56));
  const href = esc(url);
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" style="margin:8px 0 6px 0;"><tr><td align="left">
<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${href}" style="height:44px;v-text-anchor:middle;width:${width}px;" arcsize="12%" stroke="f" fillcolor="${color}"><w:anchorlock/><center style="color:#ffffff;font-family:Arial,sans-serif;font-size:15px;font-weight:bold;">${esc(label)}</center></v:roundrect><![endif]-->
<!--[if !mso]><!-- --><a href="${href}" target="_blank" style="background-color:${color};border-radius:6px;color:#ffffff;display:inline-block;font-family:${FONT};font-size:15px;font-weight:bold;line-height:44px;text-align:center;text-decoration:none;padding:0 28px;mso-hide:all;">${esc(label)}</a><!--<![endif]-->
</td></tr></table>
${fallback ? `<p style="margin:0 0 18px 0;font-family:${FONT};font-size:12px;line-height:18px;color:#6b7280;">If the button does not work, copy this address into your browser:<br><a href="${href}" style="color:${color};word-break:break-all;">${esc(url)}</a></p>` : `<p style="margin:0 0 12px 0;font-size:1px;line-height:1px;">&nbsp;</p>`}`;
}

function renderBlock(b, v) {
  const p = `margin:0 0 16px 0;font-family:${FONT};font-size:15px;line-height:24px;color:#1f2937;`;
  if (b.type === "para") return `<p style="${p}">${b.lines.map((l) => linkify(l, v.primary)).join("<br>")}</p>`;
  if (b.type === "heading")
    return `<p style="margin:20px 0 8px 0;font-family:${FONT};font-size:13px;line-height:18px;font-weight:bold;letter-spacing:0.4px;text-transform:uppercase;color:${v.dark};">${esc(b.text)}</p>`;
  if (b.type === "button") return button(b.url, b.label, v.primary);
  if (b.type === "list")
    return `<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="margin:0 0 16px 0;">${b.items
      .map(
        (it) =>
          `<tr><td width="18" valign="top" style="font-family:${FONT};font-size:15px;line-height:24px;color:${v.primary};">&#8226;</td><td valign="top" style="font-family:${FONT};font-size:15px;line-height:24px;color:#1f2937;padding:0 0 4px 0;">${linkify(it, v.primary)}</td></tr>`,
      )
      .join("")}</table>`;
  if (b.type === "table")
    return `<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="margin:0 0 18px 0;border:1px solid #e5e7eb;border-radius:6px;border-collapse:separate;">${b.rows
      .map(
        ([k, val], i) =>
          `<tr><td width="38%" valign="top" bgcolor="${i % 2 ? "#ffffff" : v.softer}" style="background-color:${i % 2 ? "#ffffff" : v.softer};padding:10px 14px;font-family:${FONT};font-size:13px;line-height:20px;color:#6b7280;${i ? "border-top:1px solid #e5e7eb;" : ""}">${esc(k)}</td><td valign="top" bgcolor="${i % 2 ? "#ffffff" : v.softer}" style="background-color:${i % 2 ? "#ffffff" : v.softer};padding:10px 14px;font-family:${FONT};font-size:14px;line-height:20px;color:#111827;font-weight:bold;${i ? "border-top:1px solid #e5e7eb;" : ""}">${linkify(val, v.primary)}</td></tr>`,
      )
      .join("")}</table>`;
  return "";
}

/**
 * The HTML email. brand: { name, primary, accent, logoUrl, logoWidth, logoHeight, portalUrl }.
 * attachments: file names to list under the message.
 */
export function renderEmail({ subject, text, brand = {}, attachments = [], sentAt = new Date() }) {
  const v = palette(brand.primary, brand.accent);
  const company = brand.name || "HRMS";
  // Short alerts repeat the subject as their only sentence: the heading already says it.
  const same = (a, b) => a.replace(/[.\s]+$/, "").toLowerCase() === b.replace(/[.\s]+$/, "").toLowerCase();
  const list = blocks(text).filter((b, i) => !(i === 0 && b.type === "para" && b.lines.length === 1 && same(b.lines[0], String(subject ?? ""))));
  const first = list.find((b) => b.type === "para");
  const preview = (first ? first.lines.join(" ") : subject).slice(0, 140);
  const date = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" }).format(sentAt);
  // The logo, sized so Outlook (which ignores CSS sizes) draws it at the right size.
  const h = 44;
  const w = brand.logoWidth && brand.logoHeight ? Math.min(220, Math.round((brand.logoWidth / brand.logoHeight) * h)) : 116;
  const logo = brand.logoUrl
    ? `<img src="${esc(brand.logoUrl)}" width="${w}" height="${h}" alt="${esc(company)}" style="display:block;border:0;outline:none;text-decoration:none;height:${h}px;width:${w}px;max-width:${w}px;font-family:${FONT};font-size:16px;font-weight:bold;color:${v.primary};">`
    : `<span style="font-family:${FONT};font-size:18px;font-weight:bold;color:${v.primary};">${esc(company)}</span>`;
  const hasPortalButton = brand.portalUrl && !list.some((b) => b.type === "button");
  const files = attachments.filter(Boolean);
  return `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" lang="en">
<head>
<meta http-equiv="Content-Type" content="text/html; charset=UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no,address=no,email=no,date=no">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${esc(subject)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:AllowPNG/><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript>
<style>body,table,td,p,a,span{font-family:Arial,Helvetica,sans-serif !important;}</style><![endif]-->
<style>
body{margin:0;padding:0;width:100% !important;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}
table,td{border-collapse:collapse;mso-table-lspace:0pt;mso-table-rspace:0pt;}
img{-ms-interpolation-mode:bicubic;}
a[x-apple-data-detectors]{color:inherit !important;text-decoration:none !important;}
@media only screen and (max-width:620px){
.hrms-shell{width:100% !important;}
.hrms-pad{padding-left:20px !important;padding-right:20px !important;}
.hrms-h1{font-size:20px !important;line-height:28px !important;}
}
</style>
</head>
<body style="margin:0;padding:0;background-color:#f3f4f6;" bgcolor="#f3f4f6">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${esc(preview)}&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;</div>
<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" bgcolor="#f3f4f6" style="background-color:#f3f4f6;">
<tr><td align="center" style="padding:24px 12px;">
<!--[if mso]><table role="presentation" width="600" border="0" cellpadding="0" cellspacing="0" align="center"><tr><td><![endif]-->
<table role="presentation" class="hrms-shell" width="600" border="0" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px;">
<tr><td height="5" bgcolor="${v.primary}" style="background-color:${v.primary};height:5px;line-height:5px;font-size:5px;">&nbsp;</td></tr>
<tr><td bgcolor="#ffffff" class="hrms-pad" style="background-color:#ffffff;padding:22px 36px 18px 36px;border-left:1px solid #e5e7eb;border-right:1px solid #e5e7eb;">
<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0"><tr>
<td valign="middle" align="left">${logo}</td>
<td valign="middle" align="right" style="font-family:${FONT};font-size:12px;line-height:18px;color:#6b7280;">${esc(company)}<br>${esc(date)}</td>
</tr></table>
</td></tr>
<tr><td bgcolor="#ffffff" style="background-color:#ffffff;border-left:1px solid #e5e7eb;border-right:1px solid #e5e7eb;padding:0 36px;" class="hrms-pad"><table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0"><tr><td height="1" bgcolor="#e5e7eb" style="background-color:#e5e7eb;height:1px;line-height:1px;font-size:1px;">&nbsp;</td></tr></table></td></tr>
<tr><td bgcolor="#ffffff" class="hrms-pad" style="background-color:#ffffff;padding:28px 36px 12px 36px;border-left:1px solid #e5e7eb;border-right:1px solid #e5e7eb;">
<h1 class="hrms-h1" style="margin:0 0 20px 0;font-family:${FONT};font-size:22px;line-height:30px;font-weight:bold;color:#111827;">${esc(subject)}</h1>
${list.map((b) => renderBlock(b, v)).join("\n")}
${hasPortalButton ? button(brand.portalUrl, "Open the HR portal", v.primary, false) : ""}
${
  files.length
    ? `<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="margin:4px 0 18px 0;"><tr><td bgcolor="${v.softer}" style="background-color:${v.softer};border:1px dashed ${v.border};border-radius:6px;padding:12px 14px;font-family:${FONT};font-size:13px;line-height:20px;color:#374151;"><strong style="color:${v.dark};">Attached:</strong> ${files.map(esc).join(", ")}</td></tr></table>`
    : ""
}
</td></tr>
<tr><td bgcolor="#ffffff" style="background-color:#ffffff;border:1px solid #e5e7eb;border-top:0;height:12px;line-height:12px;font-size:12px;">&nbsp;</td></tr>
<tr><td class="hrms-pad" style="padding:20px 36px 8px 36px;font-family:${FONT};font-size:12px;line-height:18px;color:#6b7280;" align="center">
This is an automatic message from the ${esc(company)} HR system. Please do not reply to it; contact HR if you need help.${brand.portalUrl ? `<br><a href="${esc(brand.portalUrl)}" style="color:${v.primary};text-decoration:underline;">Open the HR portal</a>` : ""}
</td></tr>
<tr><td class="hrms-pad" style="padding:4px 36px 0 36px;font-family:${FONT};font-size:11px;line-height:16px;color:#9ca3af;" align="center">
This email and any attachments are confidential and meant only for the person they are addressed to. If you received it by mistake, please tell HR and delete it.<br>&copy; ${sentAt.getUTCFullYear()} ${esc(company)}
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;
}

/** Width and height of a PNG or JPEG, or null; so Outlook draws the logo at the right shape. */
export function imageSize(buf) {
  if (!buf || buf.length < 24) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) return null;
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      i += 2 + len;
    }
  }
  return null;
}
