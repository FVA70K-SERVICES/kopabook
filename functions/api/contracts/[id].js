// /api/contracts/[id]: GET detail with append-only history, PATCH
// actions (update draft, send, owner sign, cancel, revoke link, link
// a recorded payment). No DELETE: contracts are cancelled, never
// silently deleted. Owner scoped through the session business.
import { audit, toSqliteDate } from "../_utils";
import { sendMail, sha256Hex, randomToken } from "../_mail";
import {
  json, contractContext, validateContractInput, validateLinks,
  insertEvent, shapeContract, validSignatureData, pdfResponse,
  computeDocumentHash, verificationCodeFromHash, SHARE_LINK_DAYS,
} from "./_lib";

async function loadOwned(db, businessId, id) {
  return db.prepare(`SELECT * FROM contracts WHERE id = ? AND business_id = ?`)
    .bind(id, businessId).first();
}
async function detail(db, contract) {
  const events = await db.prepare(
    `SELECT id, event_type, actor, detail, created_at FROM contract_events
     WHERE contract_id = ? ORDER BY id ASC`
  ).bind(contract.id).all();
  const links = await db.prepare(
    `SELECT id, source_type, source_id, amount_snapshot, created_at
     FROM contract_payment_links WHERE contract_id = ? ORDER BY id ASC`
  ).bind(contract.id).all();
  return {
    contract: shapeContract(contract),
    events: events.results || [],
    paymentLinks: links.results || [],
  };
}

export async function onRequestGet(context) {
  try {
    const { auth, db, error } = await contractContext(context);
    if (error) return error;
    const contract = await loadOwned(db, auth.business.id, Number(context.params.id));
    if (!contract) return json({ ok: false, message: "Contract not found." }, 404);
    const url = new URL(context.request.url);
    if (url.searchParams.get("format") === "pdf") return pdfResponse(contract);
    return json({ ok: true, ...(await detail(db, contract)) });
  } catch (e) {
    return json({ ok: false, message: "Could not load the contract." }, 500);
  }
}

export async function onRequestDelete() {
  return json({
    ok: false,
    message: "Contracts are never deleted. Cancel the contract instead so the history stays honest.",
  }, 405);
}

export async function onRequestPatch(context) {
  try {
    const { auth, db, error } = await contractContext(context);
    if (error) return error;
    const contract = await loadOwned(db, auth.business.id, Number(context.params.id));
    if (!contract) return json({ ok: false, message: "Contract not found." }, 404);
    const body = await context.request.json().catch(() => ({}));
    const action = String(body.action || "update");
    const now = toSqliteDate();
    const touch = `updated_at = ?`;

    if (action === "update") {
      if (contract.status !== "draft") {
        return json({ ok: false, message: "Only a draft can be edited. A sent or signed contract stays as the other party saw it." }, 409);
      }
      const { value, error: invalid } = validateContractInput(body, auth.business.currency);
      if (invalid) return json({ ok: false, message: invalid }, 400);
      const linkError = await validateLinks(db, auth.business.id, value);
      if (linkError) return json({ ok: false, message: linkError }, 400);
      await db.prepare(
        `UPDATE contracts SET template_key = ?, title = ?, party_a_name = ?,
          party_a_contact = ?, party_b_name = ?, party_b_contact = ?, scope = ?,
          terms = ?, amount = ?, currency = ?, start_date = ?, end_date = ?,
          payment_due_date = ?, renewal_date = ?, customer_id = ?, project_id = ?,
          ${touch} WHERE id = ? AND business_id = ?`
      ).bind(value.template_key, value.title, value.party_a_name, value.party_a_contact,
        value.party_b_name, value.party_b_contact, value.scope, value.terms,
        value.amount, value.currency, value.start_date, value.end_date,
        value.payment_due_date, value.renewal_date, value.customer_id,
        value.project_id, now, contract.id, auth.business.id).run();
      await insertEvent(db, contract, "edited", "owner", "");
    } else if (action === "send") {
      if (!["draft", "sent"].includes(contract.status)) {
        return json({ ok: false, message: "This contract cannot be sent in its current state." }, 409);
      }
      // Fresh unguessable token every send. Only its hash is stored,
      // so a database leak does not hand out live signing links, and
      // re-sending kills the old link.
      const token = randomToken(32);
      const expires = toSqliteDate(new Date(Date.now() + SHARE_LINK_DAYS * 86400000));
      await db.prepare(
        `UPDATE contracts SET status = 'sent', share_token_hash = ?,
          share_expires_at = ?, share_revoked_at = NULL, sent_at = ?, ${touch}
         WHERE id = ? AND business_id = ?`
      ).bind(await sha256Hex(token), expires, now, now, contract.id, auth.business.id).run();
      const origin = new URL(context.request.url).origin;
      const shareUrl = `${origin}/contract/${token}`;
      await insertEvent(db, contract, "sent", "owner", String(body.channel || "link").slice(0, 20));
      await audit(context, auth, "contract.send", "contract", contract.id, {});
      let emailSent = false;
      let emailNote = "";
      if (body.channel === "email") {
        const to = String(body.email || contract.party_b_contact || "").trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
          emailNote = "That email address does not look right. The signing link is ready to share another way.";
        } else {
          try {
            await sendMail(context.env, {
              to,
              subject: `Please read and sign: ${contract.title}`,
              text: `Hello ${contract.party_b_name},\n\n${contract.party_a_name} sent you a contract to read and sign. No KopaBook account is needed.\n\nOpen it here: ${shareUrl}\n\nThe link works for ${SHARE_LINK_DAYS} days. After signing you can download your own signed copy.\n\nKopaBook, the business book for Africa and the world.`,
              html: `<p>Hello ${contract.party_b_name},</p><p>${contract.party_a_name} sent you a contract to read and sign. No KopaBook account is needed.</p><p><a href="${shareUrl}">Open and sign the contract</a></p><p>The link works for ${SHARE_LINK_DAYS} days. After signing you can download your own signed copy.</p>`,
            });
            emailSent = true;
          } catch (e) {
            emailNote = "Email could not be sent from KopaBook right now. Share the signing link by WhatsApp or copy it instead.";
          }
        }
      }
      const fresh = await loadOwned(db, auth.business.id, contract.id);
      return json({ ok: true, shareUrl, shareExpiresAt: expires, emailSent, emailNote,
        ...(await detail(db, fresh)) });
    } else if (action === "revokeShare") {
      await db.prepare(
        `UPDATE contracts SET share_token_hash = NULL, share_revoked_at = ?, ${touch}
         WHERE id = ? AND business_id = ?`
      ).bind(now, now, contract.id, auth.business.id).run();
      await insertEvent(db, contract, "share_revoked", "owner", "");
    } else if (action === "ownerSign") {
      if (["signed", "cancelled"].includes(contract.status)) {
        return json({ ok: false, message: "This contract is already closed." }, 409);
      }
      const name = String(body.name || "").trim().slice(0, 160);
      if (!name) return json({ ok: false, message: "Type your full name to sign." }, 400);
      if (!validSignatureData(body.signatureData)) {
        return json({ ok: false, message: "Draw your signature in the box to sign." }, 400);
      }
      await db.prepare(
        `UPDATE contracts SET owner_signed_name = ?, owner_signature_data = ?,
          owner_signed_at = ?, ${touch} WHERE id = ? AND business_id = ?`
      ).bind(name, body.signatureData, now, now, contract.id, auth.business.id).run();
      await insertEvent(db, contract, "owner_signed", "owner", "");
    } else if (action === "cancel") {
      if (contract.status === "signed") {
        return json({ ok: false, message: "A signed contract cannot be cancelled here. Both parties keep their signed copy." }, 409);
      }
      await db.prepare(
        `UPDATE contracts SET status = 'cancelled', share_token_hash = NULL,
          share_revoked_at = ?, ${touch} WHERE id = ? AND business_id = ?`
      ).bind(now, now, contract.id, auth.business.id).run();
      await insertEvent(db, contract, "cancelled", "owner", "");
    } else if (action === "linkPayment") {
      const sourceType = body.sourceType === "project_transaction"
        ? "project_transaction" : "payment_record";
      const sourceId = Number(body.sourceId);
      if (!Number.isInteger(sourceId) || sourceId <= 0) {
        return json({ ok: false, message: "Choose a recorded payment to link." }, 400);
      }
      // The payment must be a real recorded payment in this business.
      // KopaBook records payments, it never takes the contract payment.
      const table = sourceType === "project_transaction" ? "project_transactions" : "payment_records";
      const payment = await db.prepare(
        `SELECT id, amount FROM ${table} WHERE id = ? AND business_id = ?`
      ).bind(sourceId, auth.business.id).first();
      if (!payment) return json({ ok: false, message: "That recorded payment is not in this business." }, 400);
      await db.prepare(
        `INSERT OR IGNORE INTO contract_payment_links
          (contract_id, business_id, source_type, source_id, amount_snapshot)
         VALUES (?, ?, ?, ?, ?)`
      ).bind(contract.id, auth.business.id, sourceType, sourceId, payment.amount).run();
      await insertEvent(db, contract, "payment_linked", "owner", sourceType);
    } else if (action === "unlinkPayment") {
      const linkId = Number(body.linkId);
      await db.prepare(
        `DELETE FROM contract_payment_links WHERE id = ? AND contract_id = ? AND business_id = ?`
      ).bind(linkId, contract.id, auth.business.id).run();
      await insertEvent(db, contract, "payment_unlinked", "owner", "");
    } else {
      return json({ ok: false, message: "Unknown contract action." }, 400);
    }

    // If both sides have now signed, close the document hash.
    let fresh = await loadOwned(db, auth.business.id, contract.id);
    if (fresh.signer_name && fresh.owner_signed_name && !fresh.document_hash) {
      const hash = await computeDocumentHash(fresh);
      await db.prepare(
        `UPDATE contracts SET document_hash = ?, verification_code = ? WHERE id = ?`
      ).bind(hash, verificationCodeFromHash(hash), contract.id).run();
      fresh = await loadOwned(db, auth.business.id, contract.id);
    }
    await audit(context, auth, `contract.${action}`, "contract", contract.id, {});
    return json({ ok: true, ...(await detail(db, fresh)) });
  } catch (e) {
    return json({ ok: false, message: "That contract action did not go through. Try again." }, 500);
  }
}
