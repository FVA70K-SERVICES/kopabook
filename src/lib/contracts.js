// Contract templates in plain language. General templates, not legal
// advice. Anybody in Nigeria, Africa and the world can use them, and
// every contract can leave KopaBook as PDF, print, link, email or
// WhatsApp. No em dash and no asterisk markdown in this copy.

export const CONTRACT_TEMPLATES = [
  {
    key: "service",
    label: "Service agreement",
    hint: "Work or a service one party will do for the other.",
    scope: "The service provider will do the work described here, in a careful and professional way, and finish by the agreed date.",
    terms: [
      "1. The work: the provider will do only the work described in this agreement. Extra work needs a new written agreement or an update both parties sign.",
      "2. Payment: the client will pay the amount in this agreement on or before the payment due date. Payment is made directly between the parties. KopaBook only records it.",
      "3. Changes: if the work must change, both parties agree the change and any new price in writing before the extra work starts.",
      "4. Ending early: either party can end this agreement with 7 days written notice. Work already done must still be paid for.",
      "5. Problems: both parties will first talk and try to settle any problem fairly before taking it further.",
    ].join("\n\n"),
  },
  {
    key: "supply",
    label: "Supply agreement",
    hint: "Goods one party will supply to the other.",
    scope: "The supplier will supply the goods described here, in the agreed quantity and quality, delivered to the agreed place.",
    terms: [
      "1. The goods: the supplier will deliver goods that match the description, quantity and quality in this agreement.",
      "2. Delivery: delivery happens on the agreed date. If delivery will be late, the supplier must say so early.",
      "3. Checking: the buyer will check the goods within 3 days of delivery and report any shortage or damage in writing.",
      "4. Payment: the buyer will pay the amount in this agreement on or before the payment due date, directly to the supplier. KopaBook only records it.",
      "5. Faulty goods: goods that do not match this agreement will be replaced or refunded by the supplier.",
    ].join("\n\n"),
  },
  {
    key: "rental",
    label: "Rental agreement",
    hint: "A house, shop, land or equipment rented out.",
    scope: "The owner rents the property or item described here to the tenant for the period in this agreement.",
    terms: [
      "1. Rent: the tenant will pay the amount in this agreement for each rental period, on or before the payment due date, directly to the owner. KopaBook only records it.",
      "2. Care: the tenant will keep the property or item in good condition and report damage early.",
      "3. No subletting: the tenant will not rent it out to another person without the owner agreeing in writing.",
      "4. Ending: either party can end this agreement at the end date, or earlier with 30 days written notice, unless both agree otherwise in writing.",
      "5. Return: at the end, the tenant returns the property or item in the condition it was received, fair wear aside.",
    ].join("\n\n"),
  },
  {
    key: "employment",
    label: "Employment offer",
    hint: "A job offer with pay, role and start date.",
    scope: "The employer offers the job described here, and the employee accepts it on the terms in this agreement.",
    terms: [
      "1. The job: the employee will do the duties of the role described here and follow lawful and reasonable instructions.",
      "2. Pay: the employer will pay the amount in this agreement for each pay period, directly to the employee. KopaBook only records it.",
      "3. Hours and place: work hours and work place are as described here. Changes need both parties to agree in writing.",
      "4. Notice: either party can end this agreement with the notice period written here, or pay in place of notice where the law allows.",
      "5. Honesty: both parties will act honestly. The employee will keep business information private during and after the job.",
    ].join("\n\n"),
  },
  {
    key: "partnership",
    label: "Partnership agreement",
    hint: "Two or more people running a business together.",
    scope: "The partners will run the business described here together and share work, costs and profit as agreed in this agreement.",
    terms: [
      "1. Contributions: each partner brings what is written here, in money, goods, skills or time.",
      "2. Sharing: profit and loss are shared in the proportions written here. If nothing is written, shares are equal.",
      "3. Decisions: big decisions, like borrowing money or selling business property, need all partners to agree in writing.",
      "4. Records: business money is recorded openly so every partner can see it. KopaBook records the money, it does not hold it.",
      "5. Leaving: a partner who wants to leave gives 60 days written notice. The partners then agree the value of that share fairly.",
    ].join("\n\n"),
  },
  {
    key: "loan",
    label: "Loan agreement",
    hint: "Money lent, with a clear repayment date.",
    scope: "The lender lends the amount in this agreement to the borrower, and the borrower promises to repay it in full.",
    terms: [
      "1. The loan: the lender gives the amount in this agreement to the borrower on the start date, directly between the parties. KopaBook only records it.",
      "2. Repayment: the borrower repays the full amount on or before the payment due date, in one payment or in the instalments written here.",
      "3. Interest: interest applies only if a rate is written here. If no rate is written, no interest is charged.",
      "4. Late payment: if repayment will be late, the borrower must tell the lender early and both agree a new date in writing.",
      "5. Proof: every repayment is recorded, and both parties keep their own copy of this agreement and the records.",
    ].join("\n\n"),
  },
  {
    key: "blank",
    label: "Blank contract",
    hint: "Start from an empty page and write your own terms.",
    scope: "",
    terms: "",
  },
];

export const STATUS_LABELS = {
  draft: "Draft",
  sent: "Sent, waiting to sign",
  signed: "Signed",
  expired: "Expired",
  cancelled: "Cancelled",
};

export function moneyText(amount, currency) {
  return `${currency || "NGN"} ${Number(amount || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

// Clean document preview, same shape as the PDF the server builds.
export function documentLines(c) {
  const lines = [
    { kind: "title", text: c.title || "Untitled contract" },
    { kind: "party", text: `Between: ${c.party_a_name || c.partyAName || ""}${(c.party_a_contact || c.partyAContact) ? " (" + (c.party_a_contact || c.partyAContact) + ")" : ""}` },
    { kind: "party", text: `And: ${c.party_b_name || c.partyBName || ""}${(c.party_b_contact || c.partyBContact) ? " (" + (c.party_b_contact || c.partyBContact) + ")" : ""}` },
    { kind: "head", text: "What this agreement covers" },
    { kind: "body", text: c.scope || "As described in the terms below." },
    { kind: "body", text: `Amount: ${moneyText(c.amount, c.currency)}` },
  ];
  const start = c.start_date || c.startDate;
  const end = c.end_date || c.endDate;
  const due = c.payment_due_date || c.paymentDueDate;
  const renewal = c.renewal_date || c.renewalDate;
  if (start) lines.push({ kind: "body", text: `Start date: ${start}` });
  if (end) lines.push({ kind: "body", text: `End date: ${end}` });
  if (due) lines.push({ kind: "body", text: `Payment due date: ${due}` });
  if (renewal) lines.push({ kind: "body", text: `Renewal date: ${renewal}` });
  lines.push({ kind: "head", text: "Terms" });
  lines.push({ kind: "body", text: c.terms || "No extra terms were added." });
  if (c.owner_signed_name) {
    lines.push({ kind: "sign", text: `Signed by ${c.owner_signed_name} on ${c.owner_signed_at || ""} (UTC)` });
  }
  if (c.signer_name) {
    lines.push({ kind: "sign", text: `Signed by ${c.signer_name} on ${c.signed_at || ""} (UTC)` });
  }
  lines.push({
    kind: "note",
    text: "General template, not legal advice. Both parties should read every line before signing and get their own advice if unsure. KopaBook records payments linked to this contract. KopaBook does not take, process or collect the contract payment.",
  });
  if (c.verification_code) {
    lines.push({ kind: "note", text: `Verification code: ${c.verification_code}. Check this signed copy at kopabook.com/verify-contract` });
  }
  if (c.document_hash) {
    lines.push({ kind: "note", text: `Document hash (SHA-256): ${c.document_hash}` });
  }
  return lines;
}
