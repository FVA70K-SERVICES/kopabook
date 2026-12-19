// Shared helpers for the Contracts API (2026-12-19).
// Contracts are account features. Guests never reach these endpoints:
// the guest client answers locally with a create-account prompt and
// these routes require a real session. The other party signs through
// an unguessable, expiring, revocable share link with no account.
// KopaBook records payments linked to a contract. It never takes,
// processes or collects contract payments.
import { json, getAuthContext, requireAuth, toSqliteDate } from "../_utils";
import { sha256Hex, randomToken } from "../_mail";
import { checkRateLimit } from "../_webhook_security";
import { getBusinessOwnerTier } from "../billing";

export { json, toSqliteDate, sha256Hex, randomToken };

export const TEMPLATE_KEYS = [
  "service", "supply", "rental", "employment", "partnership", "loan", "blank",
];
export const STATUSES = ["draft", "sent", "signed", "expired", "cancelled"];
// Labelled default, Fortune can overrule: free account, 2 active
// contracts. Paid plans unlimited. Active means draft, sent, or
// signed and not past its end date.
export const FREE_ACTIVE_LIMIT = 2;
export const SHARE_LINK_DAYS = 14;

const ensured = new WeakSet();
export async function ensureContractTables(db) {
  if (ensured.has(db)) return;
  const statements = [
    `CREATE TABLE IF NOT EXISTS contracts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id),
      created_by INTEGER REFERENCES users(id),
      template_key TEXT NOT NULL DEFAULT 'blank',
      title TEXT NOT NULL,
      party_a_name TEXT NOT NULL DEFAULT '',
      party_a_contact TEXT NOT NULL DEFAULT '',
      party_b_name TEXT NOT NULL DEFAULT '',
      party_b_contact TEXT NOT NULL DEFAULT '',
      scope TEXT NOT NULL DEFAULT '',
      terms TEXT NOT NULL DEFAULT '',
      amount REAL NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'NGN',
      start_date TEXT, end_date TEXT, payment_due_date TEXT, renewal_date TEXT,
      status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'sent', 'signed', 'expired', 'cancelled')),
      customer_id INTEGER REFERENCES customers(id),
      project_id INTEGER REFERENCES projects(id),
      share_token_hash TEXT, share_expires_at TEXT, share_revoked_at TEXT,
      sent_at TEXT,
      owner_signed_name TEXT, owner_signature_data TEXT, owner_signed_at TEXT,
      signer_name TEXT, signature_data TEXT, signed_at TEXT,
      document_hash TEXT, verification_code TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS contract_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      contract_id INTEGER NOT NULL REFERENCES contracts(id),
      business_id INTEGER NOT NULL REFERENCES businesses(id),
      event_type TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT 'owner',
      detail TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS contract_payment_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      contract_id INTEGER NOT NULL REFERENCES contracts(id),
      business_id INTEGER NOT NULL REFERENCES businesses(id),
      source_type TEXT NOT NULL CHECK (source_type IN ('payment_record', 'project_transaction')),
      source_id INTEGER NOT NULL,
      amount_snapshot REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(contract_id, source_type, source_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_contracts_business ON contracts(business_id, status, id)`,
    `CREATE INDEX IF NOT EXISTS idx_contracts_share_hash ON contracts(share_token_hash)`,
    `CREATE INDEX IF NOT EXISTS idx_contracts_verify_code ON contracts(verification_code)`,
    `CREATE INDEX IF NOT EXISTS idx_contract_events_contract ON contract_events(contract_id, id)`,
    `CREATE INDEX IF NOT EXISTS idx_contract_payment_links_contract ON contract_payment_links(contract_id)`,
  ];
  for (const sql of statements) await db.prepare(sql).run();
  ensured.add(db);
}

// Owner, partner and manager only. Contracts hold sensitive terms, so
// other staff roles do not see them. Labelled default.
export async function contractContext(context) {
  const auth = await getAuthContext(context);
  const denied = requireAuth(auth);
  if (denied) return { error: denied };
  if (!["owner", "partner", "manager"].includes(auth.business.role)) {
    return { error: json({ ok: false, message: "Contracts are for the owner, partner or manager. Ask the business owner if you need access." }, 403) };
  }
  const db = context.env.KOPABOOK_DB;
  await ensureContractTables(db);
  return { auth, db };
}

function cleanText(v, max) {
  return String(v ?? "").replace(/\u0000/g, "").trim().slice(0, max);
}
function cleanDate(v) {
  const s = String(v || "").slice(0, 10);
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return undefined;
  const d = new Date(s + "T00:00:00Z");
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return undefined;
  return s;
}

export function validateContractInput(body, businessCurrency) {
  const title = cleanText(body.title, 160);
  if (!title) return { error: "Give the contract a title." };
  const partyA = cleanText(body.partyAName, 160);
  const partyB = cleanText(body.partyBName, 160);
  if (!partyA || !partyB) return { error: "Both parties need a name." };
  const amount = Number(body.amount ?? 0);
  if (!Number.isFinite(amount) || amount < 0 || amount > 1e12) {
    return { error: "Amount must be a number, zero or more." };
  }
  let currency = String(body.currency || businessCurrency || "NGN").toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) currency = "NGN";
  const dates = {};
  for (const [key, field] of [["startDate", "start_date"], ["endDate", "end_date"],
    ["paymentDueDate", "payment_due_date"], ["renewalDate", "renewal_date"]]) {
    const v = cleanDate(body[key]);
    if (v === undefined) return { error: "One of the dates is not a real date." };
    dates[field] = v;
  }
  if (dates.start_date && dates.end_date && dates.end_date < dates.start_date) {
    return { error: "The end date is before the start date." };
  }
  const optId = (v) => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isInteger(n) && n > 0 ? n : undefined;
  };
  const customerId = optId(body.customerId);
  const projectId = optId(body.projectId);
  if (customerId === undefined || projectId === undefined) {
    return { error: "Linked customer or project is not valid." };
  }
  return {
    value: {
      template_key: TEMPLATE_KEYS.includes(body.templateKey) ? body.templateKey : "blank",
      title,
      party_a_name: partyA,
      party_a_contact: cleanText(body.partyAContact, 200),
      party_b_name: partyB,
      party_b_contact: cleanText(body.partyBContact, 200),
      scope: cleanText(body.scope, 4000),
      terms: cleanText(body.terms, 20000),
      amount: Math.round(amount * 100) / 100,
      currency,
      ...dates,
      customer_id: customerId,
      project_id: projectId,
    },
  };
}

// Linked customer and project must belong to this business. Fail closed.
export async function validateLinks(db, businessId, value) {
  if (value.customer_id) {
    const row = await db.prepare(`SELECT id FROM customers WHERE id = ? AND business_id = ?`)
      .bind(value.customer_id, businessId).first();
    if (!row) return "That customer is not in this business.";
  }
  if (value.project_id) {
    const row = await db.prepare(`SELECT id FROM projects WHERE id = ? AND business_id = ?`)
      .bind(value.project_id, businessId).first();
    if (!row) return "That project is not in this business.";
  }
  return null;
}

export function displayStatus(c, today) {
  const t = today || new Date().toISOString().slice(0, 10);
  if ((c.status === "sent" || c.status === "signed") && c.end_date && c.end_date < t) return "expired";
  return c.status;
}
export function isActive(c, today) {
  return ["draft", "sent", "signed"].includes(displayStatus(c, today));
}

export async function activeCount(db, businessId) {
  const rows = await db.prepare(
    `SELECT status, end_date FROM contracts WHERE business_id = ? AND status IN ('draft', 'sent', 'signed')`
  ).bind(businessId).all();
  return (rows.results || []).filter((r) => isActive(r)).length;
}

export async function contractUsage(db, businessId) {
  const { tier } = await getBusinessOwnerTier(db, businessId);
  const active = await activeCount(db, businessId);
  const limit = tier === "free" ? FREE_ACTIVE_LIMIT : null;
  return { tier, activeCount: active, limit, canCreate: limit === null || active < limit };
}

export async function insertEvent(db, contract, eventType, actor, detail) {
  // Append only. Detail is a short safe label, never contract contents.
  await db.prepare(
    `INSERT INTO contract_events (contract_id, business_id, event_type, actor, detail)
     VALUES (?, ?, ?, ?, ?)`
  ).bind(contract.id, contract.business_id, eventType, actor || "owner",
    String(detail || "").slice(0, 200)).run();
}

export function shapeContract(c, opts = {}) {
  if (!c) return null;
  const out = { ...c, display_status: displayStatus(c) };
  delete out.share_token_hash;
  if (opts.list) {
    delete out.signature_data;
    delete out.owner_signature_data;
    delete out.terms;
  }
  if (opts.publicView) {
    delete out.business_id;
    delete out.created_by;
    delete out.customer_id;
    delete out.project_id;
    delete out.owner_signature_data;
  }
  return out;
}

export function remindersFor(rows, today) {
  const t = today || new Date().toISOString().slice(0, 10);
  const dayMs = 86400000;
  const diff = (d) => Math.round((Date.parse(d + "T00:00:00Z") - Date.parse(t + "T00:00:00Z")) / dayMs);
  const out = [];
  for (const c of rows) {
    if (c.status === "cancelled") continue;
    const add = (kind, date, label) => out.push({ contractId: c.id, title: c.title, kind, date, label });
    if (c.payment_due_date && c.status !== "draft" && diff(c.payment_due_date) <= 14) {
      add("payment_due", c.payment_due_date,
        diff(c.payment_due_date) < 0 ? "Payment date has passed" : "Payment due soon");
    }
    if (c.renewal_date && diff(c.renewal_date) <= 30) {
      add("renewal", c.renewal_date,
        diff(c.renewal_date) < 0 ? "Renewal date has passed" : "Renewal coming up");
    }
    if (c.end_date && diff(c.end_date) <= 30 && c.status !== "draft") {
      add("expiry", c.end_date,
        diff(c.end_date) < 0 ? "Contract has ended" : "Contract ending soon");
    }
    if (c.status === "sent" && c.share_expires_at) {
      const d = String(c.share_expires_at).slice(0, 10);
      if (diff(d) <= 3) add("share_expiry", d, "Signing link expiring soon");
    }
  }
  return out.sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

// Canonical document text. The hash is computed over exactly this, so
// the signed copy can be verified outside KopaBook without exposing
// the contents on the public verify page.
export function documentText(c) {
  const money = `${c.currency} ${Number(c.amount || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  const lines = [
    c.title,
    "",
    `Between: ${c.party_a_name}${c.party_a_contact ? " (" + c.party_a_contact + ")" : ""}`,
    `And: ${c.party_b_name}${c.party_b_contact ? " (" + c.party_b_contact + ")" : ""}`,
    "",
    "What this agreement covers",
    c.scope || "As described in the terms below.",
    "",
    `Amount: ${money}`,
  ];
  if (c.start_date) lines.push(`Start date: ${c.start_date}`);
  if (c.end_date) lines.push(`End date: ${c.end_date}`);
  if (c.payment_due_date) lines.push(`Payment due date: ${c.payment_due_date}`);
  if (c.renewal_date) lines.push(`Renewal date: ${c.renewal_date}`);
  lines.push("", "Terms", c.terms || "No extra terms were added.", "");
  if (c.owner_signed_name) {
    lines.push(`Signed by ${c.owner_signed_name} on ${c.owner_signed_at || ""} (UTC)`);
  }
  if (c.signer_name) {
    lines.push(`Signed by ${c.signer_name} on ${c.signed_at || ""} (UTC)`);
  }
  lines.push(
    "",
    "General template, not legal advice. Both parties should read",
    "every line before signing and get their own advice if unsure.",
    "KopaBook records payments linked to this contract. KopaBook does",
    "not take, process or collect the contract payment."
  );
  return lines.join("\n");
}

export async function computeDocumentHash(c) {
  return sha256Hex(documentText(c));
}
export function verificationCodeFromHash(hash) {
  const h = String(hash || "").toUpperCase().slice(0, 16);
  return "KB-" + [h.slice(0, 4), h.slice(4, 8), h.slice(8, 12), h.slice(12, 16)].join("-");
}

// Drawn signature: PNG data URL from the phone canvas, size capped,
// magic bytes checked. Anything else fails closed.
export function validSignatureData(v) {
  const s = String(v || "");
  if (!s.startsWith("data:image/png;base64,")) return false;
  if (s.length > 300000) return false;
  try {
    const bin = atob(s.slice("data:image/png;base64,".length, "data:image/png;base64,".length + 16));
    const magic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    return magic.every((b, i) => bin.charCodeAt(i) === b);
  } catch {
    return false;
  }
}

async function clientKey(request) {
  const raw = request.headers.get("CF-Connecting-IP") ||
    String(request.headers.get("X-Forwarded-For") || "").split(",")[0].trim() || "unknown";
  return (await sha256Hex(raw)).slice(0, 24);
}
// Public endpoints are rate limited per client. Fail closed on error.
export async function publicRateOk(db, request, kind) {
  try {
    const key = `contract_${kind}_${await clientKey(request)}`;
    const max = kind === "sign" ? 10 : 60;
    return await checkRateLimit(db, key, max, 3600000);
  } catch {
    return false;
  }
}

export function csvCell(v) {
  let s = String(v ?? "");
  // Spreadsheet formula injection guard.
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}
export function contractsCsv(rows) {
  const head = ["id", "title", "template", "status", "party_a", "party_b", "amount",
    "currency", "start_date", "end_date", "payment_due_date", "renewal_date",
    "signed_at", "signer", "verification_code", "document_hash", "created_at"];
  const lines = [head.join(",")];
  for (const c of rows) {
    lines.push([c.id, c.title, c.template_key, displayStatus(c), c.party_a_name,
      c.party_b_name, c.amount, c.currency, c.start_date || "", c.end_date || "",
      c.payment_due_date || "", c.renewal_date || "", c.signed_at || "",
      c.signer_name || "", c.verification_code || "", c.document_hash || "",
      c.created_at].map(csvCell).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}

// Minimal dependency-free PDF writer. Plain text document, A4,
// Helvetica, wrapped lines, as many pages as needed. The drawn
// signature image stays in the app and on the signing page; the PDF
// carries typed names, signing times, the verification code and the
// full document hash so the copy stands on its own outside KopaBook.
function pdfEscape(s) {
  return String(s).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)")
    .replace(/[^\x20-\x7E]/g, "?");
}
function wrapLine(line, width) {
  if (line.length <= width) return [line];
  const words = line.split(/\s+/);
  const out = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > width && cur) { out.push(cur); cur = w; }
    else cur = (cur + " " + w).trim();
    while (cur.length > width) { out.push(cur.slice(0, width)); cur = cur.slice(width); }
  }
  if (cur) out.push(cur);
  return out;
}
export function buildContractPdf(c) {
  const raw = documentText(c).split("\n");
  if (c.verification_code) {
    raw.push("", `Verification code: ${c.verification_code}`,
      "Check this signed copy at kopabook.com/verify-contract");
  }
  if (c.document_hash) {
    raw.push(`Document hash (SHA-256): ${c.document_hash.slice(0, 32)}`,
      c.document_hash.slice(32));
  }
  const lines = [];
  for (const line of raw) lines.push(...wrapLine(line, 92));
  const perPage = 46;
  const pages = [];
  for (let i = 0; i < lines.length; i += perPage) pages.push(lines.slice(i, i + perPage));
  if (!pages.length) pages.push([""]);

  const objects = [];
  const add = (body) => { objects.push(body); return objects.length; };
  // 1 catalog, 2 pages, 3 font, then page and content pairs.
  const pageIds = pages.map((_, i) => 4 + i * 2);
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add(`<< /Type /Pages /Kids [${pageIds.map((id) => id + " 0 R").join(" ")}] /Count ${pages.length} >>`);
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  pages.forEach((pageLines, i) => {
    const contentId = 5 + i * 2;
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] ` +
      `/Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`);
    let stream = "BT /F1 11 Tf 48 794 Td 15 TL\n";
    pageLines.forEach((line, j) => {
      const size = i === 0 && j === 0 ? 16 : 11;
      stream += `/F1 ${size} Tf (${pdfEscape(line)}) Tj T*\n`;
    });
    stream += "ET";
    add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += String(offsets[i]).padStart(10, "0") + " 00000 n \n";
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}
export function pdfResponse(c) {
  const safe = String(c.title || "contract").replace(/[^a-z0-9]+/gi, "-").slice(0, 60) || "contract";
  return new Response(buildContractPdf(c), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${safe}.pdf"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
