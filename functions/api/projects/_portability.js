// Shared helpers for project portability (2026-12-20).
// Fortune rule: a project must not be stuck inside KopaBook. The owner
// can export the full project as PDF and spreadsheet, print it, and
// share a read-only link a client or partner can open with no KopaBook
// account. The link token is unguessable, only its hash is stored, it
// expires, and the owner can revoke it at any time. The public view is
// an allowlist: this one project only, never other projects, customers
// or wider business totals. KopaBook records payments linked to a
// project or contract. It never takes, processes or collects them.
import { json, toSqliteDate } from "../_utils";
import { sha256Hex, randomToken } from "../_mail";
import { checkRateLimit } from "../_webhook_security";
import { projectTotals } from "./_lib";

export { json, toSqliteDate, sha256Hex, randomToken };

// Labelled defaults, Fortune can overrule: a share link lives 30 days
// unless the owner picks 7 or 90, and a project can hold 10 live links.
export const SHARE_LINK_DEFAULT_DAYS = 30;
export const SHARE_LINK_DAY_CHOICES = [7, 30, 90];
export const MAX_LIVE_LINKS = 10;
export const PUBLIC_VIEW_RATE_PER_HOUR = 60;

const ensured = new WeakSet();
export async function ensureShareTables(db) {
  if (ensured.has(db)) return;
  const statements = [
    `CREATE TABLE IF NOT EXISTS project_share_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id),
      business_id INTEGER NOT NULL REFERENCES businesses(id),
      token_hash TEXT NOT NULL UNIQUE,
      created_by INTEGER REFERENCES users(id),
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      view_count INTEGER NOT NULL DEFAULT 0,
      last_viewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    // Views are logged as count and time only. No contents, no client
    // address, nothing about what was on the page.
    `CREATE TABLE IF NOT EXISTS project_share_views (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      share_link_id INTEGER NOT NULL REFERENCES project_share_links(id),
      viewed_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_pshare_token ON project_share_links(token_hash)`,
    `CREATE INDEX IF NOT EXISTS idx_pshare_project ON project_share_links(project_id, revoked_at)`,
    `CREATE INDEX IF NOT EXISTS idx_pshare_views_link ON project_share_views(share_link_id, viewed_at)`,
  ];
  for (const sql of statements) await db.prepare(sql).run();
  ensured.add(db);
}

async function clientKey(request) {
  const raw = request.headers.get("CF-Connecting-IP") ||
    String(request.headers.get("X-Forwarded-For") || "").split(",")[0].trim() || "unknown";
  return (await sha256Hex(raw)).slice(0, 24);
}
// Public view is rate limited per client. Fail closed on error, the
// same pattern as the contract signing link.
export async function publicViewRateOk(db, request) {
  try {
    const key = `project_share_view_${await clientKey(request)}`;
    return await checkRateLimit(db, key, PUBLIC_VIEW_RATE_PER_HOUR, 3600000);
  } catch {
    return false;
  }
}

export function shareLinkState(link, nowSql) {
  if (!link) return "invalid";
  if (link.revoked_at) return "revoked";
  if (link.expires_at && link.expires_at < (nowSql || toSqliteDate())) return "expired";
  return "live";
}
export function shapeShareLink(link, nowSql) {
  return {
    id: link.id,
    state: shareLinkState(link, nowSql),
    expiresAt: link.expires_at,
    revokedAt: link.revoked_at || null,
    viewCount: Number(link.view_count) || 0,
    lastViewedAt: link.last_viewed_at || null,
    createdAt: link.created_at,
  };
}

// Load everything that belongs to one project. Every query is bound to
// the project id, and linked contracts and recorded payments are bound
// to the project business as well, so nothing from another business or
// another project can ride along.
export async function loadProjectBundle(db, project) {
  const totals = await projectTotals(db, project.id);
  const budget = Number(project.budget) || 0;
  const transactions = await db.prepare(
    `SELECT t.id, t.kind, t.amount, t.category, t.description, t.receipt_url,
            t.created_at, u.full_name AS recorded_by_name
     FROM project_transactions t
     LEFT JOIN users u ON u.id = t.recorded_by
     WHERE t.project_id = ? AND t.business_id = ?
     ORDER BY t.created_at ASC, t.id ASC LIMIT 10000`
  ).bind(project.id, project.business_id).all();
  const tasks = await db.prepare(
    `SELECT id, title, description, due_date, status, created_at
     FROM project_milestones WHERE project_id = ? AND business_id = ?
     ORDER BY id ASC LIMIT 5000`
  ).bind(project.id, project.business_id).all();
  // Team: invited project members by name and role only here. Email
  // addresses stay inside the signed-in app.
  const team = await db.prepare(
    `SELECT pm.role, pm.joined_at, u.full_name
     FROM project_members pm
     INNER JOIN users u ON u.id = pm.user_id
     WHERE pm.project_id = ? AND pm.business_id = ?
     ORDER BY pm.id ASC LIMIT 1000`
  ).bind(project.id, project.business_id).all();
  const business = await db.prepare(
    `SELECT name, currency FROM businesses WHERE id = ?`
  ).bind(project.business_id).first();

  // Linked contracts. The contracts tables arrive with migration 0067
  // and are created by the contracts API if absent, so a missing table
  // here means no contracts exist yet, not an error to leak.
  let contracts = [];
  let recordedPayments = [];
  try {
    const rows = await db.prepare(
      `SELECT id, title, template_key, status, party_a_name, party_b_name,
              amount, currency, start_date, end_date, payment_due_date,
              signed_at, verification_code
       FROM contracts WHERE project_id = ? AND business_id = ?
       ORDER BY id ASC LIMIT 1000`
    ).bind(project.id, project.business_id).all();
    contracts = rows.results || [];
    if (contracts.length) {
      const links = await db.prepare(
        `SELECT l.contract_id, l.source_type, l.source_id, l.amount_snapshot,
                l.created_at, p.payment_method, p.created_at AS payment_created_at
         FROM contract_payment_links l
         LEFT JOIN payment_records p
           ON l.source_type = 'payment_record' AND p.id = l.source_id
              AND p.business_id = l.business_id
         WHERE l.business_id = ?
           AND l.contract_id IN (SELECT id FROM contracts
                                 WHERE project_id = ? AND business_id = ?)
         ORDER BY l.id ASC LIMIT 5000`
      ).bind(project.business_id, project.id, project.business_id).all();
      recordedPayments = (links.results || []).map((l) => ({
        contractId: l.contract_id,
        sourceType: l.source_type,
        amount: Number(l.amount_snapshot) || 0,
        method: l.payment_method || "",
        recordedAt: l.payment_created_at || l.created_at,
      }));
    }
  } catch {
    contracts = [];
    recordedPayments = [];
  }

  const income = totals.totalIncome;
  const expenses = totals.totalExpense;
  return {
    generatedAt: new Date().toISOString(),
    businessName: business?.name || "",
    currency: /^[A-Z]{3}$/.test(String(business?.currency || "")) ? business.currency : "NGN",
    project: {
      id: project.id,
      name: project.name,
      type: project.type,
      description: project.description || "",
      budget,
      startDate: project.start_date || null,
      endDate: project.end_date || null,
      status: project.status,
      createdAt: project.created_at,
    },
    totals: {
      budget,
      income,
      expenses,
      profit: income - expenses,
      balance: totals.balance,
      budgetRemaining: budget - expenses,
      tasksTotal: totals.milestonesTotal,
      tasksDone: totals.milestonesDone,
    },
    transactions: (transactions.results || []).map((t) => ({
      id: t.id,
      kind: t.kind,
      amount: Number(t.amount) || 0,
      category: t.category || "",
      description: t.description || "",
      receiptUrl: t.receipt_url || null,
      recordedBy: t.recorded_by_name || "",
      createdAt: t.created_at,
    })),
    tasks: tasks.results || [],
    team: (team.results || []).map((m) => ({
      name: m.full_name || "",
      role: m.role,
      joinedAt: m.joined_at,
    })),
    contracts: contracts.map((c) => ({
      id: c.id,
      title: c.title,
      template: c.template_key,
      status: c.status,
      partyA: c.party_a_name || "",
      partyB: c.party_b_name || "",
      amount: Number(c.amount) || 0,
      currency: c.currency || "NGN",
      startDate: c.start_date || null,
      endDate: c.end_date || null,
      paymentDueDate: c.payment_due_date || null,
      signedAt: c.signed_at || null,
      verificationCode: c.verification_code || null,
    })),
    recordedPayments,
    // Honest attachments position: projects have no file upload in
    // KopaBook today. A record can carry a receipt link where one was
    // recorded; there is nothing else to download and the export says
    // so instead of faking a files section.
    attachments: {
      supported: false,
      receiptLinks: (transactions.results || [])
        .filter((t) => t.receipt_url)
        .map((t) => ({ transactionId: t.id, url: t.receipt_url })),
    },
  };
}

// The public share view. Allowlist shaping on top of the bundle:
// no business id, no project id internals beyond the name, no receipt
// links, no contract contacts or terms, no team emails, no customer
// data, no other project and no wider business totals.
export function publicProjectView(bundle) {
  return {
    generatedAt: bundle.generatedAt,
    businessName: bundle.businessName,
    currency: bundle.currency,
    project: {
      name: bundle.project.name,
      type: bundle.project.type,
      description: bundle.project.description,
      budget: bundle.project.budget,
      startDate: bundle.project.startDate,
      endDate: bundle.project.endDate,
      status: bundle.project.status,
    },
    totals: bundle.totals,
    transactions: bundle.transactions.map((t) => ({
      kind: t.kind,
      amount: t.amount,
      category: t.category,
      description: t.description,
      recordedBy: t.recordedBy,
      createdAt: t.createdAt,
    })),
    tasks: bundle.tasks.map((t) => ({
      title: t.title,
      description: t.description || "",
      dueDate: t.due_date || null,
      status: t.status,
    })),
    team: bundle.team.map((m) => ({ name: m.name, role: m.role })),
    contracts: bundle.contracts.map((c) => ({
      title: c.title,
      status: c.status,
      partyA: c.partyA,
      partyB: c.partyB,
      amount: c.amount,
      currency: c.currency,
      startDate: c.startDate,
      endDate: c.endDate,
      paymentDueDate: c.paymentDueDate,
      signedAt: c.signedAt,
      verificationCode: c.verificationCode,
    })),
    recordedPayments: bundle.recordedPayments.map((p) => ({
      amount: p.amount,
      method: p.method,
      recordedAt: p.recordedAt,
    })),
  };
}

export function moneyText(currency, n) {
  const v = Number(n) || 0;
  return `${currency} ${v.toLocaleString("en-US", {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  })}`;
}

export function csvCell(v) {
  let s = String(v ?? "");
  // Spreadsheet formula injection guard, same as contracts export.
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}
export function transactionsCsv(bundle, opts = {}) {
  const head = ["date", "kind", "category", "description", "amount",
    "currency", "recorded_by"];
  if (opts.includeReceiptLinks) head.push("receipt_link");
  const lines = [head.join(",")];
  for (const t of bundle.transactions) {
    const row = [t.createdAt, t.kind, t.category, t.description, t.amount,
      bundle.currency, t.recordedBy];
    if (opts.includeReceiptLinks) row.push(t.receiptUrl || "");
    lines.push(row.map(csvCell).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}
export function tasksCsv(bundle) {
  const head = ["task", "description", "status", "due_date", "created_at"];
  const lines = [head.join(",")];
  for (const t of bundle.tasks) {
    lines.push([t.title, t.description || "", t.status, t.due_date || "",
      t.created_at || ""].map(csvCell).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}
export function csvResponse(csv, filename) {
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}
export function safeFilename(name, fallback) {
  const s = String(name || "").replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "").slice(0, 60);
  return s || fallback;
}

// Plain text report lines shared by the PDF. Works for the owner
// export and the public share copy; the caller decides the bundle.
export function projectReportLines(view, opts = {}) {
  const cur = view.currency || "NGN";
  const m = (n) => moneyText(cur, n);
  const p = view.project;
  const t = view.totals;
  const lines = [
    `Project report: ${p.name}`,
    "",
    view.businessName ? `Business: ${view.businessName}` : "",
    `Type: ${p.type || "custom"}`,
    `Status: ${p.status === "completed" ? "Completed" : "Active"}`,
    p.startDate ? `Start date: ${p.startDate}` : "",
    p.endDate ? `End date: ${p.endDate}` : "",
    p.description ? `About: ${p.description}` : "",
    `Generated: ${String(view.generatedAt || "").slice(0, 19).replace("T", " ")} UTC`,
    "",
    "Overview",
    `Budget: ${m(t.budget)}`,
    `Income recorded: ${m(t.income)}`,
    `Expenses recorded: ${m(t.expenses)}`,
    `Profit (income less expenses): ${m(t.profit)}`,
    `Budget remaining: ${m(t.budgetRemaining)}`,
    `Tasks: ${t.tasksDone} of ${t.tasksTotal} done`,
    "",
    `Tasks (${view.tasks.length})`,
  ];
  if (!view.tasks.length) lines.push("No tasks recorded.");
  for (const task of view.tasks) {
    lines.push(`- [${task.status === "done" ? "Done" : "Pending"}] ${task.title}` +
      (task.dueDate || task.due_date ? ` (due ${task.dueDate || task.due_date})` : ""));
    if (task.description) lines.push(`  ${task.description}`);
  }
  lines.push("", `Team (${view.team.length})`);
  if (!view.team.length) lines.push("No invited team members recorded.");
  for (const member of view.team) {
    lines.push(`- ${member.name || "Team member"} (${member.role})`);
  }
  lines.push("", `Records (${view.transactions.length})`);
  if (!view.transactions.length) lines.push("No income or expense records yet.");
  for (const tx of view.transactions) {
    lines.push(
      `${String(tx.createdAt || "").slice(0, 10)}  ${tx.kind === "income" ? "In " : "Out"}  ` +
      `${m(tx.amount)}  ${tx.category ? tx.category + ": " : ""}${tx.description}` +
      (tx.recordedBy ? `  (recorded by ${tx.recordedBy})` : ""));
    if (opts.includeReceiptLinks && tx.receiptUrl) {
      lines.push(`  Receipt link: ${tx.receiptUrl}`);
    }
  }
  lines.push("", `Linked contracts (${view.contracts.length})`);
  if (!view.contracts.length) lines.push("No contracts linked to this project.");
  for (const c of view.contracts) {
    lines.push(`- ${c.title}: ${c.partyA} and ${c.partyB}, ` +
      `${moneyText(c.currency, c.amount)}, status ${c.status}` +
      (c.signedAt ? `, signed ${String(c.signedAt).slice(0, 10)}` : "") +
      (c.verificationCode ? `, verification code ${c.verificationCode}` : ""));
  }
  lines.push("", `Recorded payments on linked contracts (${view.recordedPayments.length})`);
  if (!view.recordedPayments.length) lines.push("No recorded payments linked yet.");
  for (const pay of view.recordedPayments) {
    lines.push(`- ${String(pay.recordedAt || "").slice(0, 10)}  ${m(pay.amount)}` +
      (pay.method ? `  by ${pay.method}` : ""));
  }
  lines.push(
    "",
    "Project files: KopaBook projects do not hold uploaded file",
    "attachments today, so there are no project files to download.",
    "Receipt links recorded on a record are listed with that record",
    "in the owner export where one exists.",
    "",
    "KopaBook records payments. KopaBook does not take, process or",
    "collect project or contract payments. This report belongs to",
    "the business that kept the records and can be kept outside",
    "KopaBook."
  );
  return lines;
}

// Minimal dependency-free PDF writer, same approach as the contracts
// PDF: A4, Helvetica, wrapped lines, as many pages as needed.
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
export function buildProjectPdf(view, opts = {}) {
  const raw = projectReportLines(view, opts);
  const lines = [];
  for (const line of raw) lines.push(...wrapLine(line, 92));
  const perPage = 46;
  const pages = [];
  for (let i = 0; i < lines.length; i += perPage) pages.push(lines.slice(i, i + perPage));
  if (!pages.length) pages.push([""]);

  const objects = [];
  const add = (body) => { objects.push(body); return objects.length; };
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
export function projectPdfResponse(view, opts = {}) {
  const safe = safeFilename(view.project.name, "project");
  return new Response(buildProjectPdf(view, opts), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${safe}-project-report.pdf"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}
