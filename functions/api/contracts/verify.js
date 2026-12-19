// /api/contracts/verify?code=KB-XXXX-XXXX-XXXX-XXXX
// Public verification of a signed copy, no account needed. Confirms
// only that the code matches a signed document, its hash and signing
// time. Contents, parties and amounts are never exposed here.
import { json, ensureContractTables, publicRateOk } from "./_lib";

export async function onRequestGet(context) {
  try {
    const db = context.env.KOPABOOK_DB;
    if (!(await publicRateOk(db, context.request, "verify"))) {
      return json({ ok: false, message: "Too many checks. Wait a little and try again." }, 429);
    }
    await ensureContractTables(db);
    const raw = new URL(context.request.url).searchParams.get("code") || "";
    const compact = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const match = compact.match(/^KB([A-F0-9]{16})$/);
    if (!match) {
      return json({ ok: true, verified: false,
        message: "That code does not look like a KopaBook verification code." });
    }
    const h = match[1];
    const code = `KB-${h.slice(0, 4)}-${h.slice(4, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}`;
    const row = await db.prepare(
      `SELECT status, signed_at, document_hash, verification_code
       FROM contracts WHERE verification_code = ? LIMIT 1`
    ).bind(code).first();
    if (!row || row.status !== "signed" || !row.document_hash) {
      return json({ ok: true, verified: false,
        message: "No signed contract matches that code." });
    }
    return json({
      ok: true,
      verified: true,
      verificationCode: row.verification_code,
      documentHash: row.document_hash,
      signedAt: row.signed_at,
      message: "This code matches a contract signed in KopaBook. The hash below is printed on the signed PDF.",
    });
  } catch (e) {
    return json({ ok: false, message: "Verification is not available right now." }, 500);
  }
}
