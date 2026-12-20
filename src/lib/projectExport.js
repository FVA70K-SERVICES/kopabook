// Project export generated on this device (2026-12-20).
// Guest projects live on the phone, so guest PDF and spreadsheet
// exports are built here from the records already on the phone.
// Nothing guest is sent to the server to make an export. Signed-in
// accounts use the server export endpoints instead, which carry the
// linked contracts and recorded payments as well.

function moneyText(currency, n) {
  const v = Number(n) || 0;
  return `${currency || "NGN"} ${v.toLocaleString("en-US", {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  })}`;
}
function csvCell(v) {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}
export function safeProjectFilename(name) {
  const s = String(name || "").replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "").slice(0, 60);
  return s || "project";
}

// Normalise the detail screen data (guest book shapes and server
// shapes both land here) into one export bundle.
export function localProjectBundle({ project, transactions, milestones, businessName, currency }) {
  const tx = (transactions || []).map((t) => ({
    kind: t.kind === "income" ? "income" : "expense",
    amount: Number(t.amount) || 0,
    category: t.category || "",
    description: t.description || t.note || "",
    receiptUrl: t.receipt_url || t.receiptUrl || null,
    recordedBy: t.recorded_by_name || t.recordedBy || "",
    createdAt: t.created_at || t.createdAt || "",
  })).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  const tasks = (milestones || []).map((t) => ({
    title: t.title || "",
    description: t.description || "",
    dueDate: t.due_date || t.dueDate || null,
    status: t.status === "done" ? "done" : "pending",
    createdAt: t.created_at || t.createdAt || "",
  }));
  const income = tx.filter((t) => t.kind === "income").reduce((a, t) => a + t.amount, 0);
  const expenses = tx.filter((t) => t.kind !== "income").reduce((a, t) => a + t.amount, 0);
  const budget = Number(project?.budget) || 0;
  return {
    generatedAt: new Date().toISOString(),
    businessName: businessName || "",
    currency: /^[A-Z]{3}$/.test(String(currency || "")) ? currency : "NGN",
    project: {
      name: project?.name || "Project",
      type: project?.type || "custom",
      description: project?.description || "",
      budget,
      startDate: project?.start_date || project?.startDate || null,
      endDate: project?.end_date || project?.endDate || null,
      status: project?.status || "active",
    },
    totals: {
      budget, income, expenses,
      profit: income - expenses,
      balance: income - expenses,
      budgetRemaining: budget - expenses,
      tasksTotal: tasks.length,
      tasksDone: tasks.filter((t) => t.status === "done").length,
    },
    transactions: tx,
    tasks,
  };
}

export function localTransactionsCsv(bundle) {
  const lines = [["date", "kind", "category", "description", "amount",
    "currency", "recorded_by", "receipt_link"].join(",")];
  for (const t of bundle.transactions) {
    lines.push([t.createdAt, t.kind, t.category, t.description, t.amount,
      bundle.currency, t.recordedBy, t.receiptUrl || ""].map(csvCell).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}
export function localTasksCsv(bundle) {
  const lines = [["task", "description", "status", "due_date", "created_at"].join(",")];
  for (const t of bundle.tasks) {
    lines.push([t.title, t.description, t.status, t.dueDate || "",
      t.createdAt].map(csvCell).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}

export function localReportLines(bundle) {
  const cur = bundle.currency;
  const m = (n) => moneyText(cur, n);
  const p = bundle.project;
  const t = bundle.totals;
  const lines = [
    `Project report: ${p.name}`,
    "",
    bundle.businessName ? `Business: ${bundle.businessName}` : "",
    `Type: ${p.type}`,
    `Status: ${p.status === "completed" ? "Completed" : "Active"}`,
    p.startDate ? `Start date: ${p.startDate}` : "",
    p.endDate ? `End date: ${p.endDate}` : "",
    p.description ? `About: ${p.description}` : "",
    `Generated: ${bundle.generatedAt.slice(0, 19).replace("T", " ")} UTC`,
    "Exported from guest mode on this phone. No account was needed",
    "and nothing was sent to a server to make this file.",
    "",
    "Overview",
    `Budget: ${m(t.budget)}`,
    `Income recorded: ${m(t.income)}`,
    `Expenses recorded: ${m(t.expenses)}`,
    `Profit (income less expenses): ${m(t.profit)}`,
    `Budget remaining: ${m(t.budgetRemaining)}`,
    `Tasks: ${t.tasksDone} of ${t.tasksTotal} done`,
    "",
    `Tasks (${bundle.tasks.length})`,
  ];
  if (!bundle.tasks.length) lines.push("No tasks recorded.");
  for (const task of bundle.tasks) {
    lines.push(`- [${task.status === "done" ? "Done" : "Pending"}] ${task.title}` +
      (task.dueDate ? ` (due ${task.dueDate})` : ""));
    if (task.description) lines.push(`  ${task.description}`);
  }
  lines.push("", `Records (${bundle.transactions.length})`);
  if (!bundle.transactions.length) lines.push("No income or expense records yet.");
  for (const tx of bundle.transactions) {
    lines.push(
      `${String(tx.createdAt || "").slice(0, 10)}  ${tx.kind === "income" ? "In " : "Out"}  ` +
      `${m(tx.amount)}  ${tx.category ? tx.category + ": " : ""}${tx.description}`);
    if (tx.receiptUrl) lines.push(`  Receipt link: ${tx.receiptUrl}`);
  }
  lines.push(
    "",
    "Team, linked contracts and recorded payments live in a KopaBook",
    "account, so a guest export does not carry them. Create a free",
    "account and the guest records move up with you.",
    "",
    "Project files: KopaBook projects do not hold uploaded file",
    "attachments today, so there are no project files to download.",
    "",
    "KopaBook records payments. KopaBook does not take, process or",
    "collect project payments. This report belongs to the person who",
    "kept the records and can be kept outside KopaBook."
  );
  return lines;
}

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
export function localProjectPdf(bundle) {
  const lines = [];
  for (const line of localReportLines(bundle)) lines.push(...wrapLine(line, 92));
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

export function downloadBytes(bytes, filename, type) {
  const blob = new Blob([bytes], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
export function downloadText(text, filename, type) {
  downloadBytes(new TextEncoder().encode(text), filename, type);
}
