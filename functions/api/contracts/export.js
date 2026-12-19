// /api/contracts/export: spreadsheet export of the contracts list.
// User data belongs to the user, export always available to the
// account. Owner scoped, same role gate as the rest of contracts.
import { contractContext, contractsCsv } from "./_lib";

export async function onRequestGet(context) {
  const { auth, db, error } = await contractContext(context);
  if (error) return error;
  const rows = await db.prepare(
    `SELECT * FROM contracts WHERE business_id = ? ORDER BY id ASC LIMIT 5000`
  ).bind(auth.business.id).all();
  return new Response(contractsCsv(rows.results || []), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="kopabook-contracts.csv"',
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
