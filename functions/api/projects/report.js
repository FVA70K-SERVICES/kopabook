// /api/projects/report: GET the full accountability summary for a
// project, for the printable report. Project details, totals with
// profit, per-category breakdowns, all transactions, tasks, team,
// linked contracts and their recorded payments.
// Project members (invitees) see ONLY the invited project.
import { json, projectAccessContext } from "./_lib";
import { loadProjectBundle } from "./_portability";

export async function onRequestGet(context) {
  try {
    const projectId = Number(new URL(context.request.url).searchParams.get("projectId")) || null;
    const { auth, db, project, error } = await projectAccessContext(context, projectId);
    if (error) return error;

    const bundle = await loadProjectBundle(db, project);
    const byCategory = await db
      .prepare(
        `SELECT kind, category, COUNT(*) AS count, COALESCE(SUM(amount), 0) AS total
         FROM project_transactions WHERE project_id = ?
         GROUP BY kind, category ORDER BY kind, total DESC`
      )
      .bind(project.id)
      .all();

    return json({
      ok: true,
      generatedAt: bundle.generatedAt,
      businessName: bundle.businessName,
      currency: bundle.currency,
      generatedBy: auth.user.full_name || auth.user.name || "",
      project,
      totals: {
        totalIncome: bundle.totals.income,
        totalExpense: bundle.totals.expenses,
        balance: bundle.totals.balance,
        profit: bundle.totals.profit,
        budgetRemaining: bundle.totals.budgetRemaining,
        milestonesTotal: bundle.totals.tasksTotal,
        milestonesDone: bundle.totals.tasksDone,
      },
      byCategory: byCategory.results || [],
      transactions: bundle.transactions.map((t) => ({
        id: t.id, kind: t.kind, amount: t.amount, category: t.category,
        description: t.description, receipt_url: t.receiptUrl,
        created_at: t.createdAt, recorded_by_name: t.recordedBy,
      })),
      milestones: bundle.tasks,
      team: bundle.team,
      contracts: bundle.contracts,
      recordedPayments: bundle.recordedPayments,
      attachments: bundle.attachments,
    });
  } catch {
    return json({ ok: false, message: "Could not build report." }, 500);
  }
}
