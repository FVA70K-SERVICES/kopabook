// GET /api/auth/connect/pending — what the onboarding / link-confirm
// screens may show. Masked emails only; the sub never leaves the server.
import { json, getAuthContext } from "../../_utils.js";
import { readPending, maskEmail } from "../_connect.js";

export async function onRequestGet(context) {
  const row = await readPending(context.env.KOPABOOK_DB, context.request);
  if (!row) return json({ ok: false, message: "This sign-in step has expired. Please start again." }, 410);
  let localEmail = "";
  if (row.kind === "link") {
    const auth = await getAuthContext(context).catch(() => null);
    if (!auth || Number(auth.user.id) !== Number(row.user_id)) {
      return json({ ok: false, message: "Sign in to your KopaBook account first, then link FVA Connect." }, 401);
    }
    localEmail = maskEmail(auth.user.email);
  }
  return json({
    ok: true,
    kind: row.kind,
    name: row.name || "",
    email: row.kind === "onboard" ? (row.email || "") : maskEmail(row.email),
    connectEmail: maskEmail(row.email),
    localEmail,
    returnTo: row.return_to || "/app/dashboard",
  });
}
