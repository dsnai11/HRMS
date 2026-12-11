import { PDFDocument } from "pdf-lib";
import { pdfText, pdfImages, ocrImages } from "./resume-parse.js";

// Sorts one PDF that holds all of a joiner's documents into separate files: PAN card, Aadhaar,
// marksheets, relieving letter and so on. Each page is read (scanned pages through OCR, on this
// server: nothing is sent elsewhere), recognised from the words printed on it, and pages that
// belong together are joined into one file. Pages it cannot place are kept together as
// "Not recognised" for HR to move.

export const MAX_BUNDLE_PAGES = 60;

// What each document looks like. `kind` is the document type the portal already uses;
// `label` names the file. Strong words score 3, supporting ones 1; the best score of 3 or
// more wins. `more` means the document often runs to more pages (a degree's marksheets,
// a bank statement), so an unreadable page right after it is taken as its next page.
const TYPES = [
  {
    key: "pan", kind: "pan", label: "PAN card",
    strong: [/income\s*tax\s*department/i, /permanent\s*account\s*number/i, /\bpan\s*card\b/i],
    weak: [/\b[A-Z]{5}[0-9]{4}[A-Z]\b/, /govt\.?\s*of\s*india/i],
  },
  {
    key: "aadhaar", kind: "id_proof", label: "Aadhaar card",
    strong: [/aadhaa?r/i, /unique\s*identification\s*authority/i, /\buidai\b/i, /आधार/],
    weak: [/\b\d{4}\s\d{4}\s\d{4}\b/, /government\s*of\s*india/i, /\bvid\b/i, /enrol?ment\s*no/i],
  },
  {
    key: "passport", kind: "id_proof", label: "Passport",
    strong: [/P<IND/, /republic\s*of\s*india/i, /passport\s*no/i, /\bpassport\b/i],
    weak: [/place\s*of\s*issue/i, /date\s*of\s*expiry/i, /nationality/i],
  },
  {
    key: "voter", kind: "id_proof", label: "Voter ID",
    strong: [/election\s*commission/i, /elector'?s?\s*photo\s*identity/i, /\belector\b/i],
    weak: [/epic/i],
  },
  {
    key: "licence", kind: "id_proof", label: "Driving licence",
    strong: [/driving\s*licen[cs]e/i, /transport\s*department/i],
    weak: [/\bdl\s*no\b/i, /valid\s*till/i, /\bcov\b/i],
  },
  {
    key: "address", kind: "address_proof", label: "Address proof",
    strong: [/electricity\s*bill/i, /rent\s*agreement/i, /water\s*bill/i, /gas\s*(bill|connection)/i, /telephone\s*bill/i, /consumer\s*(no|number)/i],
    weak: [/bill\s*date/i, /due\s*date/i, /units?\s*consumed/i],
  },
  {
    key: "class12", kind: "education", label: "12th marksheet",
    strong: [/senior\s*secondary/i, /higher\s*secondary/i, /class\s*xii\b/i, /\bintermediate\s*(examination|certificate)/i, /\b12th\b/i],
    weak: [/marks?\s*(obtained|statement|sheet)/i, /board\s*of/i, /\broll\s*no/i],
  },
  {
    key: "class10", kind: "education", label: "10th marksheet",
    strong: [/secondary\s*school\s*(examination|certificate)/i, /high\s*school/i, /class\s*x\b/i, /matriculation/i, /\b10th\b/i],
    weak: [/marks?\s*(obtained|statement|sheet)/i, /board\s*of/i, /\broll\s*no/i],
  },
  {
    key: "degree", kind: "education", label: "Degree and marksheets", more: true,
    strong: [/universit(y|ies)/i, /bachelor\s*of/i, /master\s*of/i, /\bdegree\b/i, /convocation/i, /grade\s*card/i, /\bsemester\b/i, /\bcgpa\b|\bsgpa\b/i, /provisional\s*certificate/i],
    weak: [/b\.?\s?com\b|b\.?\s?sc\b|b\.?\s?tech\b|\bmba\b|\bbba\b|\bbca\b|m\.?\s?com\b/i, /\bcredits?\b/i, /examination/i],
  },
  {
    key: "payslip", kind: "experience", label: "Salary slips", more: true,
    strong: [/salary\s*slip/i, /pay\s*-?\s*slip/i, /net\s*(pay|salary)/i, /gross\s*(earnings|salary)/i],
    weak: [/basic/i, /\bhra\b/i, /deductions?/i, /provident\s*fund|\bpf\b/i],
  },
  {
    key: "experience", kind: "experience", label: "Experience / relieving letter", more: true,
    strong: [/relieving\s*letter/i, /\brelieved\b/i, /experience\s*(certificate|letter)/i, /to\s*whom\s*it\s*may\s*concern/i, /appointment\s*letter|letter\s*of\s*appointment/i, /full\s*and\s*final/i],
    weak: [/was\s*(employed|working)/i, /worked\s*with\s*(us|our)/i, /designation/i, /date\s*of\s*joining/i, /we\s*wish\s*(him|her|them)/i],
  },
  {
    key: "form16", kind: "form16", label: "Form 16", more: true,
    strong: [/form\s*(no\.?)?\s*16\b/i, /section\s*203/i],
    weak: [/\btan\b/i, /assessment\s*year/i, /tds/i],
  },
  {
    key: "statement", kind: "bank", label: "Bank statement", more: true,
    strong: [/statement\s*of\s*account/i, /account\s*statement/i, /opening\s*balance/i, /closing\s*balance/i],
    weak: [/withdrawal/i, /deposit/i, /\bifsc\b/i],
  },
  {
    key: "cheque", kind: "bank", label: "Cancelled cheque / passbook",
    strong: [/cancel+ed/i, /\bcheque\b/i, /passbook/i, /or\s*bearer/i],
    weak: [/\bifsc\b/i, /a\/c\s*no|account\s*no/i, /\bmicr\b/i, /rupees/i],
  },
  {
    key: "esi", kind: "esi_card", label: "ESI card",
    strong: [/employees'?\s*state\s*insurance/i, /\besic\b/i, /pehchan/i],
    weak: [/insurance\s*no/i, /dispensary/i],
  },
  {
    key: "uan", kind: "other", label: "UAN / PF card",
    strong: [/universal\s*account\s*number/i, /\bepfo\b/i, /employees'?\s*provident\s*fund/i],
    weak: [/\buan\b/i, /member\s*id/i],
  },
  {
    key: "medical", kind: "medical", label: "Medical certificate",
    strong: [/medical\s*(certificate|fitness)/i, /fit\s*to\s*(join|work|resume)/i, /certificate\s*of\s*fitness/i],
    weak: [/\bdr\.?\s/i, /physician/i, /registration\s*no/i, /blood\s*group/i],
  },
  {
    key: "resume", kind: "other", label: "Resume", more: true,
    strong: [/curriculum\s*vitae/i, /\bresume\b/i, /career\s*objective/i],
    weak: [/work\s*experience/i, /key\s*skills/i, /declaration/i],
  },
];
const BY_KEY = Object.fromEntries(TYPES.map((t) => [t.key, t]));
export const SORT_LABELS = Object.fromEntries(TYPES.map((t) => [t.key, t.label]));

/** Which document a page of text is: { key, kind, label, score } or null when unsure. */
export function classifyPage(text) {
  const t = String(text || "");
  if (t.replace(/\s/g, "").length < 8) return null;
  let best = null;
  for (const type of TYPES) {
    let score = 0;
    for (const r of type.strong) if (r.test(t)) score += 3;
    for (const r of type.weak) if (r.test(t)) score += 1;
    if (score >= 3 && (!best || score > best.score)) best = { key: type.key, kind: type.kind, label: type.label, score };
  }
  // "Senior secondary" also says "secondary": a 12th marksheet is not a 10th one.
  if (best?.key === "class10" && /senior\s*secondary|higher\s*secondary|class\s*xii/i.test(t))
    best = { ...best, key: "class12", label: BY_KEY.class12.label };
  return best;
}

/**
 * Joins page results into documents. A result is a recognised page, `null` for a page with no
 * readable text (a blank or unreadable scan), or `UNKNOWN` for readable text of no known kind.
 * Runs of the same type join up; an unreadable page right after a long document is its next page.
 */
export const UNKNOWN = Object.freeze({ key: null });
export function groupPages(results) {
  const groups = [];
  results.forEach((r, i) => {
    const page = i + 1;
    const last = groups.at(-1);
    if (r?.key && last && last.key === r.key && last.pages.at(-1) === page - 1) {
      last.pages.push(page);
      return;
    }
    // A page with nothing recognisable right after a document that runs long: its next page.
    if (!r && last && last.key && BY_KEY[last.key].more && last.pages.at(-1) === page - 1) {
      last.pages.push(page);
      last.guessed.push(page);
      return;
    }
    if (!r?.key && last && !last.key && last.pages.at(-1) === page - 1) {
      last.pages.push(page);
      return;
    }
    groups.push(r?.key ? { key: r.key, kind: r.kind, label: r.label, pages: [page], guessed: [] } : { key: null, kind: "other", label: "Not recognised", pages: [page], guessed: [] });
  });
  // The same document type twice (two salary slips apart): number them so names stay clear.
  const seen = {};
  for (const g of groups) {
    const k = g.key ?? "none";
    seen[k] = (seen[k] ?? 0) + 1;
  }
  const count = {};
  for (const g of groups) {
    const k = g.key ?? "none";
    count[k] = (count[k] ?? 0) + 1;
    if (seen[k] > 1) g.label = `${g.label} (${count[k]})`;
  }
  return groups;
}

export const pageRange = (pages) => {
  const parts = [];
  for (let i = 0; i < pages.length; i++) {
    let j = i;
    while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++;
    parts.push(i === j ? `${pages[i]}` : `${pages[i]}–${pages[j]}`);
    i = j;
  }
  return parts.join(", ");
};

/**
 * Reads and sorts a combined PDF. Returns { pages, documents: [{ key, kind, label, pages, guessed, bytes }] }.
 * `readPage` can be swapped in tests.
 */
export async function sortBundle(bytes, { readPage = readPageText } = {}) {
  const src = await PDFDocument.load(bytes, { ignoreEncryption: false, updateMetadata: false });
  const total = src.getPageCount();
  if (!total) throw new Error("The PDF has no pages.");
  if (total > MAX_BUNDLE_PAGES) throw new Error(`The PDF has ${total} pages; up to ${MAX_BUNDLE_PAGES} can be sorted at once.`);
  const results = [];
  for (let i = 0; i < total; i++) {
    const single = await PDFDocument.create();
    const [p] = await single.copyPages(src, [i]);
    single.addPage(p);
    const one = Buffer.from(await single.save({ useObjectStreams: false }));
    const text = await readPage(one);
    results.push(classifyPage(text) ?? (String(text || "").replace(/\s/g, "").length >= 8 ? UNKNOWN : null));
  }
  const documents = [];
  for (const g of groupPages(results)) {
    const out = await PDFDocument.create();
    for (const p of await out.copyPages(src, g.pages.map((n) => n - 1))) out.addPage(p);
    documents.push({ ...g, bytes: Buffer.from(await out.save()) });
  }
  return { pages: total, documents };
}

// The text of one page; a scanned page (no text layer) goes through OCR.
async function readPageText(onePagePdf) {
  const text = await pdfText(onePagePdf).catch(() => "");
  if (text.replace(/\s/g, "").length >= 25) return text;
  const images = pdfImages(onePagePdf, 2);
  if (!images.length) return text;
  return ocrImages(images).catch(() => text);
}
