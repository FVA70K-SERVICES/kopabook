// /api/contracts: GET list with reminders and plan usage, POST create.
// Account feature only. Guests get a create-account prompt locally and
// never reach this route. Nothing here is ever silently deleted.
import { audit } from "../_utils";
import {
  json, contractContext, validateContractInput, validateLinks,
  contractUsage, insertEvent, shapeContract, remindersFor,
} from "./_lib";

export async function onRequestGet(context) {
  try {
    const { auth, db, error } = await contractContext(context);
    if (error) return error;
    const b = auth.business.id;
    const rows = await db.prepare(
      `SELECT * FROM contracts WHERE business_id = ? ORDER BY id DESC LIMIT 500`
    ).bind(b).all();
    const contracts = rows.results || [];
    const customers = await db.prepare(
      `SELECT id, name FROM customers WHERE business_id = ? ORDER BY name ASC LIMIT 500`
    ).bind(b).all();
    const projects = await db.prepare(
      `SELECT id, name FROM projects WHERE business_id = ? ORDER BY id DESC LIMIT 500`
    ).bind(b).all();
    const payments = await db.prepare(
      `SELECT pr.id, pr.amount, pr.payment_method, pr.created_at, c.name AS customer_name
       FROM payment_records pr LEFT JOIN customers c ON c.id = pr.customer_id
       WHERE pr.business_id = ? ORDER BY pr.id DESC LIMIT 100`
    ).bind(b).all();
    return json({
      ok: true,
      contracts: contracts.map((c) => shapeContract(c, { list: true })),
      reminders: remindersFor(contracts),
      usage: await contractUsage(db, b),
      customers: customers.results || [],
      projects: projects.results || [],
      payments: payments.results || [],
      currency: auth.business.currency || "NGN",
    });
  } catch (e) {
    return json({ ok: false, message: "Could not load contracts." }, 500);
  }
}

export async function onRequestPost(context) {
  try {
    const { auth, db, error } = await contractContext(context);
    if (error) return error;
    const usage = await contractUsage(db, auth.business.id);
    if (!usage.canCreate) {
      return json({
        ok: false, upgradeRequired: true,
        message: `Free accounts hold ${usage.limit} active contracts. Upgrade for unlimited contracts, or cancel or finish one first.`,
      }, 403);
    }
    const body = await context.request.json().catch(() => ({}));
    const { value, error: invalid } = validateContractInput(body, auth.business.currency);
    if (invalid) return json({ ok: false, message: invalid }, 400);
    const linkError = await validateLinks(db, auth.business.id, value);
    if (linkError) return json({ ok: false, message: linkError }, 400);

    const res = await db.prepare(
      `INSERT INTO contracts (business_id, created_by, template_key, title,
        party_a_name, party_a_contact, party_b_name, party_b_contact, scope, terms,
        amount, currency, start_date, end_date, payment_due_date, renewal_date,
        customer_id, project_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(auth.business.id, auth.user.id, value.template_key, value.title,
      value.party_a_name, value.party_a_contact, value.party_b_name,
      value.party_b_contact, value.scope, value.terms, value.amount,
      value.currency, value.start_date, value.end_date, value.payment_due_date,
      value.renewal_date, value.customer_id, value.project_id).run();
    const id = res.meta.last_row_id;
    await insertEvent(db, { id, business_id: auth.business.id }, "created", "owner", value.template_key);
    await audit(context, auth, "contract.create", "contract", id, { template: value.template_key });
    const row = await db.prepare(`SELECT * FROM contracts WHERE id = ?`).bind(id).first();
    return json({ ok: true, contract: shapeContract(row) }, 201);
  } catch (e) {
    return json({ ok: false, message: "Could not create the contract." }, 500);
  }
}
