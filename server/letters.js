// Plain-text letter bodies, rendered and printed by the portal's letter page.
const inr = (n) =>
  `Rs. ${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(n)}`;
const longDate = (d) =>
  new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${d}T00:00:00Z`));

/** Basic 50% of gross, HRA 50% of basic, the rest special allowance. */
export function defaultBreakup(gross) {
  const basic = Math.round(gross * 0.5);
  const hra = Math.round(basic * 0.5);
  return [
    { name: "Basic", monthly: basic },
    { name: "House rent allowance", monthly: hra },
    { name: "Special allowance", monthly: gross - basic - hra },
  ];
}

export function offerLetter({ company, candidate, offer, today }) {
  return {
    title: "Offer of employment",
    date: longDate(today),
    to: candidate.name,
    paragraphs: [
      `Dear ${candidate.name},`,
      `We are pleased to offer you the position of ${offer.designation} at ${company}. This offer is subject to verification of your documents and references.`,
      `Your monthly gross salary will be ${inr(offer.monthly_gross)} (${inr(offer.monthly_gross * 12)} a year), with statutory deductions as applicable. The detailed breakup is shared with your first payslip.`,
      `Monthly salary breakup: ${(offer.ctc_breakup ? JSON.parse(offer.ctc_breakup) : defaultBreakup(offer.monthly_gross)).map((c) => `${c.name} ${inr(c.monthly)} (${inr(c.monthly * 12)} a year)`).join("; ")}.`,
      `Your date of joining will be ${longDate(offer.joining_date)}.${offer.valid_until ? ` This offer is valid until ${longDate(offer.valid_until)}.` : ""}`,
      ...(offer.note ? [offer.note] : []),
      "Please confirm your acceptance in the manner communicated by HR. We look forward to welcoming you.",
    ],
    signoff: `For ${company}`,
  };
}

export function appointmentLetter({
  company,
  person,
  joined,
  probationEnd,
  gross,
  manager,
  today,
}) {
  const where = [person.designation_name, person.department_name]
    .filter(Boolean)
    .join(", ");
  return {
    title: "Appointment letter",
    date: longDate(today),
    to: person.name,
    paragraphs: [
      `Dear ${person.name},`,
      `We confirm your appointment with ${company}${where ? ` as ${where}` : ""}, with effect from ${longDate(joined)}. ${person.employee_code ? `Your employee code is ${person.employee_code}.` : "Your employee code will be given to you on your first day."}`,
      ...(gross
        ? [
            `Your monthly gross salary is ${inr(gross)} (${inr(gross * 12)} a year), with statutory deductions as applicable.`,
          ]
        : []),
      ...(probationEnd
        ? [
            `You will be on probation until ${longDate(probationEnd)}. Your services will be confirmed in writing after a satisfactory review.`,
          ]
        : []),
      ...(manager ? [`You will report to ${manager}.`] : []),
      "Your appointment is subject to the company's policies, as updated from time to time, and to the verification of the documents and details you have provided.",
      "We welcome you and look forward to a long and happy association.",
    ],
    signoff: `For ${company}`,
  };
}

export function exitLetter(kind, { company, person, joined, lastDay, today }) {
  const where = `${person.designation_name ? `${person.designation_name}` : "an employee"}${person.department_name ? `, ${person.department_name}` : ""}`;
  if (kind === "relieving")
    return {
      title: "Relieving letter",
      date: longDate(today),
      to: person.name,
      paragraphs: [
        `This is to confirm that ${person.name} (employee code ${person.employee_code ?? "—"}) was employed with ${company} as ${where} from ${longDate(joined)} and has been relieved from duties at the close of business on ${longDate(lastDay)}.`,
        "All dues have been settled as per the company's records. We thank them for their contribution and wish them well.",
      ],
      signoff: `For ${company}`,
    };
  return {
    title: "Experience certificate",
    date: longDate(today),
    to: "Whom it may concern",
    paragraphs: [
      `This is to certify that ${person.name} (employee code ${person.employee_code ?? "—"}) worked with ${company} as ${where} from ${longDate(joined)} to ${longDate(lastDay)}.`,
      "During this period their conduct was found satisfactory. We wish them success in their future endeavours.",
    ],
    signoff: `For ${company}`,
  };
}

const KIND_TITLE = {
  promotion: "Promotion letter",
  transfer: "Transfer letter",
  increment: "Salary revision letter",
  confirmation: "Confirmation letter",
};
export function changeLetter({ company, person, change, names, today }) {
  const lines = [`Dear ${person.name},`];
  const at = `with effect from ${longDate(change.effective_date)}`;
  if (change.kind === "promotion")
    lines.push(
      `We are pleased to inform you that you have been promoted${names.designation ? ` to ${names.designation}` : ""}${names.department ? ` in ${names.department}` : ""}, ${at}.`,
    );
  else if (change.kind === "transfer")
    lines.push(
      `You are transferred${names.branch ? ` to ${names.branch}` : ""}${names.department ? `, ${names.department}` : ""}${names.manager ? `, reporting to ${names.manager}` : ""}, ${at}.`,
    );
  else if (change.kind === "increment")
    lines.push(
      `Your monthly gross salary is revised to ${inr(change.monthly_gross)} (${inr(change.monthly_gross * 12)} a year), ${at}.`,
    );
  else
    lines.push(
      `We are pleased to confirm your services as a permanent employee of ${company}, ${at}.`,
    );
  if (change.note) lines.push(change.note);
  lines.push("All other terms of your employment remain unchanged.");
  return {
    title: KIND_TITLE[change.kind],
    date: longDate(today),
    to: person.name,
    paragraphs: lines,
    signoff: `For ${company}`,
  };
}
