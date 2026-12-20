// GET /api/admin/me: the hidden admin page gate. Returns the caller's
// team role and the tabs that role may open. Non-team signed-in users
// get a plain 404 from the gate, signed-out gets 401. The server still
// enforces the role on every endpoint; this list only shapes the UI.
import { json, getAuthContext } from "../_utils";
import { requirePlatformAdmin, adminError } from "./overview";

const TABS = {
  founder: ["overview", "accounts", "businesses", "support", "manual", "payments",
    "crypto", "plans", "promotion", "apikeys", "announcements", "team",
    "audit", "system", "ai", "settings"],
  operations: ["overview", "accounts", "businesses", "manual", "payments"],
  support: ["businesses", "support"],
};

export async function onRequestGet(context) {
  try {
    const auth = await getAuthContext(context);
    const denied = await requirePlatformAdmin(context, auth, ["founder", "operations", "support"]);
    if (denied) return denied;
    return json({ ok: true, role: auth.platformRole, tabs: TABS[auth.platformRole] || [] });
  } catch {
    return adminError(context, "Could not load this page.", 500);
  }
}
