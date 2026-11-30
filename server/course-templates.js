// Ready-made courses HR can add in one step (LMS → Manage courses → Ready-made course).
// HR can still edit the lessons and quiz afterwards, until someone starts the course.
// A lesson with video: true is filled with the video HR uploads when adding the course.

const AML_KYC = {
  key: "aml-kyc",
  title: "AML & KYC Awareness",
  category: "Compliance",
  hours: 1,
  mandatory: true,
  pass_mark: 70,
  max_attempts: 3,
  valid_months: 12,
  due_days: 15,
  description:
    "Anti-money laundering and Know Your Customer basics for everyone at Laxmi India Finance: what money laundering is, how KYC protects us, the warning signs to look for and how to report them. Watch the video, read the lessons, then pass the quiz (70%) to get your certificate.",
  lessons: [
    { title: "Watch: AML & KYC Awareness Training", kind: "video", video: true },
    {
      title: "What is money laundering?",
      kind: "text",
      body: `Money laundering is making money earned from crime look as if it came from a legal source. In India it is an offence under the Prevention of Money Laundering Act, 2002 (PMLA). Anyone who knowingly helps, hides or uses such money can be punished, not only the criminal who earned it.

Launderers usually go through three stages:

1. Placement: the "dirty" money first enters the financial system. Example: large cash deposits, or repaying a loan early with cash that has no clear source.

2. Layering: the money is moved again and again to hide where it came from. Example: transfers between many accounts, bank accounts in other people's names, loans taken and closed quickly.

3. Integration: the money comes back looking clean, often as property, a business or other assets. Example: buying a house or vehicle and showing it as a genuine purchase.

A lender like us can be used at any stage. A loan repaid with unexplained cash, a loan taken by a "front" borrower for someone else, or collateral bought with crime money all help a launderer. Terrorist financing works in a similar way but the money may even be legal; what matters is where it is going.`,
    },
    {
      title: "Why AML matters to us",
      kind: "text",
      body: `As a non-banking finance company (NBFC), Laxmi India Finance must follow the PMLA, the PML (Maintenance of Records) Rules, 2005 and the Reserve Bank of India's Master Direction on Know Your Customer (KYC). We report to the Financial Intelligence Unit - India (FIU-IND).

Our AML programme rests on four pillars:

- RBI guidelines: following the KYC and AML rules exactly, every time.
- Financial security: keeping crime money out of our loan book.
- Customer trust: genuine customers trust a company that is clean.
- Legal protection: failures can bring heavy penalties from RBI and FIU-IND, legal action against the company and the people involved, and lasting damage to our name.

Every employee has a part in this. The branch is where we first meet the customer, so branch staff, sales, credit, operations and collections are our first line of defence. Compliance and the Principal Officer are the second line, and audit checks both.`,
    },
    {
      title: "Know Your Customer (KYC)",
      kind: "text",
      body: `KYC means we know who our customer really is before and during the loan. It has three basic checks:

1. Verify identity: the customer is who they say they are.
2. Verify address: the customer lives where they say they live.
3. Understand the loan purpose: the reason for the loan makes sense for this customer's profile and income.

How we do it:

- Collect an Officially Valid Document (OVD): passport, driving licence, proof of possession of Aadhaar, voter ID card, NREGA job card signed by a State Government officer, or a letter from the National Population Register.
- Collect PAN (or Form 60 where the customer has no PAN).
- Match the documents with each other and with the person: name, photo, date of birth, address and signature must agree. See the originals and sign them as "original seen and verified".
- Aadhaar is sensitive: use only the ways the rules allow (such as offline verification or e-KYC), and mask the first 8 digits on any copy we keep. Never share or store a full Aadhaar number outside the approved system.
- Search and upload records in the Central KYC Records Registry (CKYC) as the process requires.
- Identify the beneficial owner: the real person who owns or controls the borrower, for example behind a firm or company.
- Risk-categorise every customer (low, medium, high) and apply enhanced due diligence to high-risk customers, such as politically exposed persons (PEPs) or customers with an unclear source of funds.
- Keep KYC up to date: re-KYC is done periodically (more often for high-risk customers) and whenever details change.

Records of KYC and transactions must be kept for at least five years after the relationship ends.

If documents look altered, details do not match, or the customer refuses to give information, do not process the loan. Raise it with your reporting manager.`,
    },
    {
      title: "Red flags: warning signs to watch for",
      kind: "text",
      body: `A red flag is not proof of a crime. It is a reason to look more closely and to report. Watch for:

At onboarding
- Fake, altered or mismatched documents (photo, name, date of birth or signature do not agree).
- Customer reluctant to give information, or gives an address that cannot be verified.
- Loan purpose that does not fit the customer's business, income or profile.
- Someone else clearly controls the customer, answers for them or pays for them (a "front" borrower).
- Several applications with the same phone number, address or documents.

During the loan
- Large cash transactions, or cash just below a reporting or legal limit, again and again.
- Loan repaid much earlier than expected with no clear source of money.
- Repayments from unrelated third parties or from many different accounts.
- Frequent changes of address, phone or bank account with no good reason.
- Requests to split transactions, avoid receipts or skip paperwork.

Other signs
- A customer, agent or colleague who offers money or gifts to skip checks.
- Pressure to approve quickly "without asking questions".
- Transfers to or from unknown people or places with no business reason.

Remember the legal cash rules: we must not take or give cash beyond the limits the law sets, and we always issue proper receipts for every rupee collected.`,
    },
    {
      title: "Reporting suspicious activity",
      kind: "text",
      body: `If something looks suspicious, report it immediately. Do not wait until you are sure; finding out is the Compliance Team's job.

The reporting path:
Employee → Branch / Reporting Manager → Compliance Team → Principal Officer (who reports to FIU-IND)

What to do
- Write down the facts: customer name, loan number, what you saw, when, and any documents.
- Report to your reporting manager the same day. If your manager is involved, or you are not comfortable, go straight to the Compliance Team.
- Keep the documents safe and keep the matter confidential.
- Cooperate fully if Compliance or investigators ask you questions.

What NOT to do
- Never tell the customer, or anyone outside the reporting path, that they are being reported or looked at. This is called "tipping off" and is itself an offence.
- Do not investigate on your own or confront the customer.
- Do not delay, change or destroy records.

What happens next
The Compliance Team reviews the case. Where needed, the Principal Officer files a Suspicious Transaction Report (STR) with FIU-IND within the time the rules set, and also files the required cash transaction reports. Reports made in good faith are protected, and the company does not allow anyone to be punished for raising a genuine concern.`,
    },
    {
      title: "Key points to remember",
      kind: "text",
      body: `- Money laundering hides crime money; it moves through placement, layering and integration.
- PMLA, the PML Rules and RBI's KYC Master Direction apply to us; we report through FIU-IND.
- KYC = verify identity, verify address and understand the loan purpose, every time.
- Match documents with each other and with the person, and see the originals.
- Mask Aadhaar and handle personal data carefully.
- Know the red flags: fake documents, large or unusual cash, unexplained early repayment, third-party payments, front borrowers.
- Report immediately: Employee → Branch / Reporting Manager → Compliance Team.
- Never tip off a customer.
- Keep records for at least five years after the relationship ends.

Together we protect our customers, our company and our country's financial system.

Now take the quiz. You need 70% to pass and receive your certificate.`,
    },
  ],
  questions: [
    {
      question: "What is money laundering?",
      options: [
        "Making money earned from crime look as if it came from a legal source",
        "Lending money without collateral",
        "Charging a high rate of interest",
        "Transferring money between your own accounts",
      ],
      correct: 0,
      explanation: "Laundering hides the criminal source of money so it can be used as if it were clean.",
    },
    {
      question: "Which Indian law makes money laundering an offence?",
      options: [
        "The Companies Act, 2013",
        "The Prevention of Money Laundering Act, 2002 (PMLA)",
        "The Negotiable Instruments Act, 1881",
        "The Consumer Protection Act, 2019",
      ],
      correct: 1,
      explanation: "The PMLA, with the PML (Maintenance of Records) Rules, 2005, is the main AML law in India.",
    },
    {
      question: "What are the three stages of money laundering, in order?",
      options: [
        "Integration, layering, placement",
        "Collection, transfer, withdrawal",
        "Placement, layering, integration",
        "Deposit, loan, repayment",
      ],
      correct: 2,
      explanation: "Money is first placed in the system, then layered to hide its source, then integrated back as clean assets.",
    },
    {
      question: "A customer moves money through many accounts in different names to hide where it came from. Which stage is this?",
      options: ["Placement", "Layering", "Integration", "Due diligence"],
      correct: 1,
      explanation: "Layering is the many transfers that make the money trail hard to follow.",
    },
    {
      question: "What are the three basic KYC checks for every customer?",
      options: [
        "Verify identity, verify address and understand the loan purpose",
        "Check credit score, salary and age",
        "Collect a photo, phone number and email",
        "Check the vehicle, the guarantor and the insurance",
      ],
      correct: 0,
      explanation: "Identity, address and a loan purpose that fits the customer's profile are the core of KYC.",
    },
    {
      question: "Which of these is an Officially Valid Document (OVD) for KYC?",
      options: ["Electricity bill only", "Office ID card", "Passport", "Ration shop receipt"],
      correct: 2,
      explanation: "OVDs include passport, driving licence, proof of possession of Aadhaar, voter ID, NREGA job card and the NPR letter.",
    },
    {
      question: "When keeping a copy of a customer's Aadhaar, what must you do?",
      options: [
        "Keep the full number visible for easy reference",
        "Mask the first 8 digits and use only approved verification methods",
        "Share it on WhatsApp with the credit team",
        "Write the number on the loan file cover",
      ],
      correct: 1,
      explanation: "Aadhaar must be masked and handled only through methods the rules allow.",
    },
    {
      question: "The photo on a customer's PAN card does not match the person in front of you. What should you do?",
      options: [
        "Process the loan if the address is correct",
        "Ask the customer to bring the money in cash instead",
        "Stop processing and raise it with your reporting manager",
        "Change the photo in the system yourself",
      ],
      correct: 2,
      explanation: "Mismatched documents are a red flag; do not proceed, and report it.",
    },
    {
      question: "Which of these is a red flag?",
      options: [
        "A customer repays EMIs on time from their own bank account",
        "A customer repays a large loan much earlier than expected with cash of no clear source",
        "A customer asks for a repayment schedule",
        "A customer updates their phone number with proof",
      ],
      correct: 1,
      explanation: "Unexplained early repayment, especially in cash, is a classic warning sign.",
    },
    {
      question: "A third person you do not know is regularly paying a customer's EMIs. What does this suggest?",
      options: [
        "Nothing; any payment is fine",
        "A possible front borrower or third-party funding, so it should be reported",
        "The customer has a good credit score",
        "The loan should be closed immediately without telling anyone",
      ],
      correct: 1,
      explanation: "Repayments from unrelated third parties are a red flag worth reporting to Compliance.",
    },
    {
      question: "What is the correct reporting path for suspicious activity?",
      options: [
        "Tell the customer first, then your manager",
        "Employee → Branch / Reporting Manager → Compliance Team",
        "Post it in the branch WhatsApp group",
        "Wait until the next audit",
      ],
      correct: 1,
      explanation: "Report through your branch or reporting manager to the Compliance Team; go straight to Compliance if needed.",
    },
    {
      question: "When should you report something that looks suspicious?",
      options: [
        "Only when you are completely sure it is a crime",
        "At the end of the financial year",
        "Immediately, on the same day",
        "Only if the amount is over ₹1 crore",
      ],
      correct: 2,
      explanation: "Report immediately; checking whether it is a crime is the Compliance Team's job.",
    },
    {
      question: "What is \"tipping off\"?",
      options: [
        "Telling a customer they are being reported or investigated, which is an offence",
        "Giving a customer a discount",
        "Reporting a case to Compliance",
        "Advising a customer about EMI dates",
      ],
      correct: 0,
      explanation: "Never tell a customer, or anyone outside the reporting path, about a report.",
    },
    {
      question: "Which body receives Suspicious Transaction Reports (STRs) in India?",
      options: [
        "The Income Tax ombudsman",
        "The Financial Intelligence Unit - India (FIU-IND)",
        "The local police station",
        "The customer's bank branch",
      ],
      correct: 1,
      explanation: "The Principal Officer files STRs and cash transaction reports with FIU-IND.",
    },
    {
      question: "How long must KYC and transaction records be kept?",
      options: [
        "Until the loan is approved",
        "One year",
        "At least five years after the relationship ends",
        "Only while the customer is active",
      ],
      correct: 2,
      explanation: "The PML Rules require records to be kept for at least five years.",
    },
  ],
};

export const COURSE_TEMPLATES = { [AML_KYC.key]: AML_KYC };
