// /api/projects/share: read-only share links for one project.
// Owner and partner only create, list and revoke links. A manager,
// staff member or invited project member cannot share the project
// onwards. The token is shown once at creation; only its SHA-256 hash
// is stored, so the link cannot be read back from the database and a
// lost link means making a fresh one. Guests never reach here: the
// guest client refuses this path locally with a create-account prompt
// and this route requires a real session.
import { projectAccessContext, safeAudit } from "./_lib";
import {
  json, ensureShareTables, shapeShareLink, shareLinkState,
  sha256Hex, randomToken, toSqliteDate,
  SHARE_LINK_DEFAULT_DAYS, SHARE_LINK_DAY_CHOICES, MAX_LIVE_LINKS,
} from "./_portability";

async function ownerContext(context, projectId) {
  const ctx = await projectAccessContext(context, projectId);
  if (ctx.error) return ctx;
  if (!ctx.access.isOwnerPartner) {
    return {
      error: json({
        ok: false,
        message: "Only the project owner can create or cancel share links.",
      }, 403),
    };
  }
  await ensureShareTables(ctx.db);
  return ctx;
}

export async function onRequestGet(context) {
  try {
    const projectId = Number(new URL(context.request.url).searchParams.get("projectId")) || null;
    const { db, project, error } = await ownerContext(context, projectId);
    if (error) return error;
    const rows = await db.prepare(
      `SELECT * FROM project_share_links
       WHERE project_id = ? AND business_id = ?
       ORDER BY id DESC LIMIT 50`
    ).bind(project.id, project.business_id).all();
    const now = toSqliteDate();
    return json({
      ok: true,
      links: (rows.results || []).map((l) => shapeShareLink(l, now)),
      defaultDays: SHARE_LINK_DEFAULT_DAYS,
      dayChoices: SHARE_LINK_DAY_CHOICES,
    });
  } catch {
    return json({ ok: false, message: "Could not load share links. Try again." }, 500);
  }
}

export async function onRequestPost(context) {
  try {
    const body = await context.request.json().catch(() => ({}));
    const projectId = Number(body.projectId) || null;
    const { auth, db, project, error } = await ownerContext(context, projectId);
    if (error) return error;
    const days = body.days === undefined ? SHARE_LINK_DEFAULT_DAYS : Number(body.days);
    if (!SHARE_LINK_DAY_CHOICES.includes(days)) {
      return json({ ok: false, message: "Choose a link life of 7, 30 or 90 days." }, 400);
    }
    const now = toSqliteDate();
    const live = await db.prepare(
      `SELECT COUNT(*) AS n FROM project_share_links
       WHERE project_id = ? AND business_id = ?
         AND revoked_at IS NULL AND expires_at >= ?`
    ).bind(project.id, project.business_id, now).first();
    if ((Number(live?.n) || 0) >= MAX_LIVE_LINKS) {
      return json({
        ok: false,
        message: `This project already has ${MAX_LIVE_LINKS} live share links. Cancel one before making another.`,
      }, 409);
    }
    const token = randomToken(32);
    const expiresAt = toSqliteDate(new Date(Date.now() + days * 86400000));
    const res = await db.prepare(
      `INSERT INTO project_share_links
         (project_id, business_id, token_hash, created_by, expires_at)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(project.id, project.business_id, await sha256Hex(token),
      auth.user.id, expiresAt).run();
    await safeAudit(context, auth, "project.share.create", "project", project.id, { days });
    const origin = new URL(context.request.url).origin;
    return json({
      ok: true,
      link: {
        id: res.meta.last_row_id,
        state: "live",
        expiresAt,
        viewCount: 0,
        lastViewedAt: null,
        createdAt: now,
      },
      shareUrl: `${origin}/project/${token}`,
    }, 201);
  } catch {
    return json({ ok: false, message: "Could not create the share link. Try again." }, 500);
  }
}

export async function onRequestDelete(context) {
  try {
    const url = new URL(context.request.url);
    const linkId = Number(url.searchParams.get("id")) || null;
    const projectId = Number(url.searchParams.get("projectId")) || null;
    if (!linkId) return json({ ok: false, message: "Share link id is required." }, 400);
    const { auth, db, project, error } = await ownerContext(context, projectId);
    if (error) return error;
    const link = await db.prepare(
      `SELECT * FROM project_share_links
       WHERE id = ? AND project_id = ? AND business_id = ?`
    ).bind(linkId, project.id, project.business_id).first();
    if (!link) return json({ ok: false, message: "Share link not found." }, 404);
    if (shareLinkState(link) !== "revoked") {
      await db.prepare(
        `UPDATE project_share_links SET revoked_at = ?
         WHERE id = ? AND project_id = ? AND business_id = ? AND revoked_at IS NULL`
      ).bind(toSqliteDate(), linkId, project.id, project.business_id).run();
    }
    await safeAudit(context, auth, "project.share.revoke", "project", project.id, {});
    return json({ ok: true });
  } catch {
    return json({ ok: false, message: "Could not cancel the share link. Try again." }, 500);
  }
}
