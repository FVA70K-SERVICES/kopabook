// /api/accounting-files — receipt and document attachments for
// Accounting Pro. Uploads are verified by magic bytes (never client
// MIME), stored in R2 under acct/<business>/, served business-scoped
// with sandbox + nosniff headers. Receipt OCR is an honest
// not-connected adapter: the photo is stored and the user confirms
// vendor/amount/date, which are saved beside it.
import { json, getAuthContext, requireAuth, audit, sniffUploadType,
  UPLOAD_FILE_TYPES, applyUploadServeHeaders } from "./_utils";

const MAX_BYTES = 3 * 1024 * 1024;
const canWrite = (auth) => ["owner", "partner", "manager", "accountant"].includes(auth.business.role);

export async function onRequestPost(context) {
  const auth = await getAuthContext(context);
  const denied = requireAuth(auth);
  if (denied) return denied;
  if (!canWrite(auth))
    return json({ ok: false, message: "Only the owner, partner, manager or accountant can attach documents." }, 403);
  const bucket = context.env.KOPABOOK_R2 || null;
  if (!bucket)
    return json({ ok: false, message: "File storage is not connected yet. Attachments need the R2 bucket bound as KOPABOOK_R2." }, 503);
  let form;
  try { form = await context.request.formData(); }
  catch { return json({ ok: false, message: "Bad upload." }, 400); }
  const file = form.get("file");
  if (!file || typeof file.arrayBuffer !== "function")
    return json({ ok: false, message: "Choose a receipt photo or PDF." }, 400);
  if (file.size > MAX_BYTES)
    return json({ ok: false, message: "File is too large. Maximum 3 MB." }, 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const sniffed = sniffUploadType(bytes);
  if (!sniffed || !UPLOAD_FILE_TYPES.has(sniffed.mime))
    return json({ ok: false, message: "Only JPG, PNG, WebP, GIF or PDF files are accepted." }, 415);
  const bid = auth.business.id;
  const docType = ["receipt", "invoice", "bill", "estimate", "expense"].includes(String(form.get("doc_type")))
    ? String(form.get("doc_type")) : "receipt";
  const docId = Number(form.get("doc_id")) || null;
  const key = `acct/${bid}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}${sniffed.ext}`;
  await bucket.put(key, bytes, { httpMetadata: { contentType: sniffed.mime } });
  const r = await context.env.KOPABOOK_DB.prepare(
    `INSERT INTO acct_attachments (business_id, doc_type, doc_id, file_key, file_name, mime, size_bytes, ocr_status, created_by)
     VALUES (?,?,?,?,?,?,?,'not_connected',?)`)
    .bind(bid, docType, docId, key, String(file.name || "receipt").slice(0, 160),
      sniffed.mime, bytes.length, auth.user.id).run();
  await audit(context, auth, "attachment_upload", "acct_attachment", r.meta.last_row_id, { docType });
  return json({ ok: true, id: r.meta.last_row_id, file_key: key,
    message: "Receipt stored. OCR is not connected yet, so confirm the vendor, amount and date below." });
}

export async function onRequestGet(context) {
  const auth = await getAuthContext(context);
  const denied = requireAuth(auth);
  if (denied) return denied;
  const bucket = context.env.KOPABOOK_R2 || null;
  if (!bucket) return json({ ok: false, message: "File storage is not connected yet." }, 503);
  const key = String(new URL(context.request.url).searchParams.get("key") || "");
  const parts = key.split("/");
  if (key.includes("..") || parts.length < 3 || parts[0] !== "acct"
      || parts[1] !== String(auth.business.id))
    return json({ ok: false, message: "File not found." }, 404);
  const obj = await bucket.get(key);
  if (!obj) return json({ ok: false, message: "File not found." }, 404);
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  applyUploadServeHeaders(headers);
  return new Response(obj.body, { headers });
}

export async function onRequestDelete(context) {
  const auth = await getAuthContext(context);
  const denied = requireAuth(auth);
  if (denied) return denied;
  if (!canWrite(auth)) return json({ ok: false, message: "Not allowed." }, 403);
  const id = Number(new URL(context.request.url).searchParams.get("id"));
  const row = await context.env.KOPABOOK_DB.prepare(
    "SELECT * FROM acct_attachments WHERE id=? AND business_id=?")
    .bind(id, auth.business.id).first();
  if (!row) return json({ ok: false, message: "Attachment not found." }, 404);
  const bucket = context.env.KOPABOOK_R2 || null;
  if (bucket) { try { await bucket.delete(row.file_key); } catch { /* row removal still proceeds */ } }
  await context.env.KOPABOOK_DB.prepare("DELETE FROM acct_attachments WHERE id=?").bind(id).run();
  await audit(context, auth, "attachment_delete", "acct_attachment", id, {});
  return json({ ok: true });
}
