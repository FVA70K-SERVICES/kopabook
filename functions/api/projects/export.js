// /api/projects/export?projectId=&format=pdf|csv|tasks-csv
// Project portability export for anyone who already has access to the
// project (business members and invited project members). The data
// belongs to the user: full PDF report, records spreadsheet and tasks
// spreadsheet, no lock-in. Guests never reach here: guest export is
// generated on the phone from the guest book, and this route requires
// a real session through projectAccessContext.
import { projectAccessContext, safeAudit } from "./_lib";
import {
  json, loadProjectBundle, transactionsCsv, tasksCsv, csvResponse,
  projectPdfResponse, safeFilename,
} from "./_portability";

export async function onRequestGet(context) {
  try {
    const url = new URL(context.request.url);
    const projectId = Number(url.searchParams.get("projectId")) || null;
    const format = String(url.searchParams.get("format") || "pdf");
    if (!["pdf", "csv", "tasks-csv"].includes(format)) {
      return json({ ok: false, message: "Choose PDF, records spreadsheet or tasks spreadsheet." }, 400);
    }
    const { auth, db, project, error } = await projectAccessContext(context, projectId);
    if (error) return error;
    const bundle = await loadProjectBundle(db, project);
    // Audit carries the action and format only, never project contents.
    await safeAudit(context, auth, "project.export", "project", project.id, { format });
    const safe = safeFilename(project.name, "project");
    if (format === "csv") {
      return csvResponse(
        transactionsCsv(bundle, { includeReceiptLinks: true }),
        `${safe}-project-records.csv`);
    }
    if (format === "tasks-csv") {
      return csvResponse(tasksCsv(bundle), `${safe}-project-tasks.csv`);
    }
    return projectPdfResponse(bundle, { includeReceiptLinks: true });
  } catch {
    return json({ ok: false, message: "Could not export this project. Try again." }, 500);
  }
}
