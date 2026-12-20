// /api/projects/public/[token]: read-only project progress for a
// client or partner with NO KopaBook account. The token is
// unguessable, only its hash is stored, it expires, and the owner can
// revoke it at any time. There is no write path here at all. The
// response is an allowlist for this one project only: no other
// projects, no customers, no wider business totals, no receipt links,
// no contract contacts or terms. Views are logged as count and time
// only. Fail closed on every doubt.
import {
  json, ensureShareTables, shareLinkState, sha256Hex, toSqliteDate,
  publicViewRateOk, loadProjectBundle, publicProjectView,
  transactionsCsv, tasksCsv, csvResponse, projectPdfResponse, safeFilename,
} from "../_portability";

const PUBLIC_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};

export async function onRequestGet(context) {
  try {
    const db = context.env.KOPABOOK_DB;
    if (!(await publicViewRateOk(db, context.request))) {
      return json(
        { ok: false, message: "Too many tries. Wait a little and open the link again." },
        429, PUBLIC_HEADERS);
    }
    await ensureShareTables(db);
    const token = String(context.params.token || "");
    if (!/^[a-f0-9]{64}$/.test(token)) {
      return json(
        { ok: false, message: "This project link is not valid. Ask the sender for a fresh link." },
        404, PUBLIC_HEADERS);
    }
    const link = await db.prepare(
      `SELECT * FROM project_share_links WHERE token_hash = ? LIMIT 1`
    ).bind(await sha256Hex(token)).first();
    const state = shareLinkState(link);
    if (state !== "live") {
      const message = state === "revoked"
        ? "This project link was cancelled by the owner. Ask the sender for a fresh link."
        : state === "expired"
          ? "This project link has expired. Ask the sender for a fresh link."
          : "This project link is not valid. Ask the sender for a fresh link.";
      return json({ ok: false, message }, 404, PUBLIC_HEADERS);
    }
    const project = await db.prepare(
      `SELECT * FROM projects WHERE id = ? AND business_id = ?`
    ).bind(link.project_id, link.business_id).first();
    if (!project) {
      return json(
        { ok: false, message: "This project link is not valid. Ask the sender for a fresh link." },
        404, PUBLIC_HEADERS);
    }
    // Log the view: count and time only, never contents or client data.
    // A logging failure must not break the read-only view.
    try {
      const now = toSqliteDate();
      await db.prepare(
        `UPDATE project_share_links
         SET view_count = view_count + 1, last_viewed_at = ?
         WHERE id = ? AND revoked_at IS NULL AND expires_at >= ?`
      ).bind(now, link.id, now).run();
      await db.prepare(
        `INSERT INTO project_share_views (share_link_id, viewed_at) VALUES (?, ?)`
      ).bind(link.id, now).run();
    } catch { /* view logging is best effort */ }

    const bundle = await loadProjectBundle(db, project);
    const view = publicProjectView(bundle);
    const format = String(new URL(context.request.url).searchParams.get("format") || "");
    const safe = safeFilename(project.name, "project");
    if (format === "pdf") return projectPdfResponse(view);
    if (format === "csv") return csvResponse(transactionsCsv(view), `${safe}-project-records.csv`);
    if (format === "tasks-csv") return csvResponse(tasksCsv(view), `${safe}-project-tasks.csv`);
    return json(
      { ok: true, readOnly: true, expiresAt: link.expires_at, project: view },
      200, PUBLIC_HEADERS);
  } catch {
    return json(
      { ok: false, message: "Could not open this project. Try again." },
      500, PUBLIC_HEADERS);
  }
}

// Read-only means read-only: no write verbs on the public link.
export async function onRequestPost() {
  return json({ ok: false, message: "This project link is read only." }, 405, PUBLIC_HEADERS);
}
export async function onRequestPatch() {
  return json({ ok: false, message: "This project link is read only." }, 405, PUBLIC_HEADERS);
}
export async function onRequestDelete() {
  return json({ ok: false, message: "This project link is read only." }, 405, PUBLIC_HEADERS);
}
