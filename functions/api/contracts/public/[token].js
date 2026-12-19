// /api/contracts/public/[token]: the other party views and signs
// with NO KopaBook account. The token is unguessable, only its hash
// is stored, it expires, and the owner can revoke it. Signing is
// rate limited and fully validated. Fail closed on every doubt.
import { toSqliteDate } from "../../_utils";
import { sendMail, sha256Hex } from "../../_mail";
import {
  json, ensureContractTables, shapeContract, insertEvent,
  validSignatureData, pdfResponse, computeDocumentHash,
  verificationCodeFromHash, publicRateOk,
} from "../_lib";

async function loadByToken(context) {
  const db = context.env.KOPABOOK_DB;
  await ensureContractTables(db);
  const token = String(context.params.token || "");
  if (!/^[a-f0-9]{64}$/.test(token)) return { db, contract: null };
  const contract = await db.prepare(
    `SELECT * FROM contracts WHERE share_token_hash = ? LIMIT 1`
  ).bind(await sha256Hex(token)).first();
  return { db, contract };
}
function linkProblem(contract) {
  if (!contract) return "This signing link is not valid. Ask the sender for a fresh link.";
  if (contract.share_revoked_at) return "This signing link was cancelled by the sender.";
  if (contract.share_expires_at && contract.share_expires_at < toSqliteDate()
      && contract.status !== "signed") {
    return "This signing link has expired. Ask the sender for a fresh link.";
  }
  if (contract.status === "cancelled") return "This contract was cancelled by the sender.";
  if (contract.status === "draft") return "This contract is not ready to sign yet.";
  return null;
}

export async function onRequestGet(context) {
  try {
    const db = context.env.KOPABOOK_DB;
    if (!(await publicRateOk(db, context.request, "view"))) {
      return json({ ok: false, message: "Too many tries. Wait a little and open the link again." }, 429);
    }
    const { contract } = await loadByToken(context);
    const problem = linkProblem(contract);
    if (problem) return json({ ok: false, message: problem }, 404);
    const url = new URL(context.request.url);
    if (url.searchParams.get("format") === "pdf") return pdfResponse(contract);
    return json({ ok: true, contract: shapeContract(contract, { publicView: true }) });
  } catch (e) {
    return json({ ok: false, message: "Could not open this contract." }, 500);
  }
}

export async function onRequestPost(context) {
  try {
    const db = context.env.KOPABOOK_DB;
    if (!(await publicRateOk(db, context.request, "sign"))) {
      return json({ ok: false, message: "Too many signing tries. Wait a little and try again." }, 429);
    }
    const { contract } = await loadByToken(context);
    const problem = linkProblem(contract);
    if (problem) return json({ ok: false, message: problem }, 404);
    if (contract.status === "signed") {
      return json({ ok: false, message: "This contract is already signed. Download your signed copy below." }, 409);
    }
    const body = await context.request.json().catch(() => ({}));
    const name = String(body.name || "").trim().slice(0, 160);
    if (!name) return json({ ok: false, message: "Type your full name to sign." }, 400);
    if (body.agree !== true) {
      return json({ ok: false, message: "Tick the box to confirm you read and agree to this contract." }, 400);
    }
    if (!validSignatureData(body.signatureData)) {
      return json({ ok: false, message: "Draw your signature in the box to sign." }, 400);
    }
    const signedAt = toSqliteDate();
    const signed = { ...contract, signer_name: name, signed_at: signedAt };
    const hash = await computeDocumentHash(signed);
    const code = verificationCodeFromHash(hash);
    // One guarded update: a second signer racing the first changes
    // nothing because the status is no longer sent.
    const res = await db.prepare(
      `UPDATE contracts SET status = 'signed', signer_name = ?, signature_data = ?,
        signed_at = ?, document_hash = ?, verification_code = ?, updated_at = ?
       WHERE id = ? AND status = 'sent'`
    ).bind(name, body.signatureData, signedAt, hash, code, signedAt, contract.id).run();
    if (!res.meta || res.meta.changes !== 1) {
      return json({ ok: false, message: "This contract was just signed or changed. Open the link again." }, 409);
    }
    await insertEvent(db, contract, "signed", "signer", "");

    // Both parties get the final signed copy. The signer downloads it
    // right here; email copies are best effort and never undo signing.
    const origin = new URL(context.request.url).origin;
    const token = String(context.params.token || "");
    const copyUrl = `${origin}/contract/${token}`;
    const verifyUrl = `${origin}/verify-contract?code=${encodeURIComponent(code)}`;
    let emailedSigner = false;
    let emailedOwner = false;
    const mail = (to) => sendMail(context.env, {
      to,
      subject: `Signed copy: ${contract.title}`,
      text: `This contract is signed.\n\nYour signed copy: ${copyUrl}\nVerification code: ${code}\nCheck it any time: ${verifyUrl}\n\nKeep your copy outside KopaBook too. Download the PDF from the link above.`,
      html: `<p>This contract is signed.</p><p><a href="${copyUrl}">Open your signed copy</a> and download the PDF to keep.</p><p>Verification code: ${code}<br><a href="${verifyUrl}">Check this signed copy</a></p>`,
    });
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(contract.party_b_contact || "").trim())) {
      try { await mail(contract.party_b_contact.trim()); emailedSigner = true; } catch (e) {}
    }
    try {
      const owner = await db.prepare(
        `SELECT u.email FROM businesses b INNER JOIN users u ON u.id = b.owner_user_id
         WHERE b.id = ? LIMIT 1`
      ).bind(contract.business_id).first();
      if (owner && owner.email) { await mail(owner.email); emailedOwner = true; }
    } catch (e) {}

    const fresh = await db.prepare(`SELECT * FROM contracts WHERE id = ?`)
      .bind(contract.id).first();
    return json({
      ok: true,
      contract: shapeContract(fresh, { publicView: true }),
      emailedSigner, emailedOwner,
    });
  } catch (e) {
    return json({ ok: false, message: "Signing did not go through. Try again." }, 500);
  }
}
