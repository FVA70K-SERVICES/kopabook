import { useEffect, useState } from "react";
import { fmt } from "../lib/api";

// Public read-only project page. A client or partner opens the share
// link with no KopaBook account and sees this one project progress.
// There is no edit path here. The fetch goes straight to the public
// endpoint, never through the guest local client.
const TYPE_LABELS = {
  construction: "Construction",
  event: "Event",
  charity: "Charity / NGO",
  business: "Business venture",
  custom: "Custom",
};

function fmtDate(d) {
  if (!d) return "Not set";
  try {
    return new Date(String(d).length <= 10 ? d + "T00:00:00" : d)
      .toLocaleDateString();
  } catch { return String(d).slice(0, 10); }
}

export default function ProjectPublicPage({ token }) {
  const [view, setView] = useState(null);
  const [expiresAt, setExpiresAt] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    fetch(`/api/projects/public/${encodeURIComponent(token)}`)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.ok === false) {
          throw new Error(data.message || "Could not open this project.");
        }
        if (!live) return;
        setView(data.project);
        setExpiresAt(data.expiresAt || "");
      })
      .catch((e) => { if (live) setError(e.message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [token]);

  if (loading) {
    return (
      <div className="project-public">
        <p className="project-public-sub">Opening project...</p>
      </div>
    );
  }
  if (error || !view) {
    return (
      <div className="project-public">
        <p className="project-public-kicker">KopaBook project</p>
        <h1 style={{ marginTop: 8 }}>This link cannot be opened</h1>
        <div className="alert alert-error">{error || "This project link is not valid."}</div>
        <p className="project-public-sub">
          Ask the person who sent it for a fresh link. No KopaBook
          account is needed to view a shared project.
        </p>
      </div>
    );
  }

  const p = view.project;
  const t = view.totals || {};
  const cur = view.currency;
  const money = (n) => fmt(n, cur);
  const spentPct = p.budget > 0
    ? Math.min(100, Math.round(((t.expenses || 0) / p.budget) * 100)) : 0;
  const taskPct = t.tasksTotal > 0
    ? Math.round(((t.tasksDone || 0) / t.tasksTotal) * 100) : 0;
  const base = `/api/projects/public/${encodeURIComponent(token)}`;

  return (
    <div className="project-public">
      <header className="project-public-head">
        <p className="project-public-kicker">KopaBook project, read only</p>
        <h1>{p.name}</h1>
        <p className="project-public-sub">
          {view.businessName ? `Shared by ${view.businessName}. ` : ""}
          {TYPE_LABELS[p.type] || p.type} · {p.status === "completed" ? "Completed" : "Active"}
          {p.startDate ? ` · from ${fmtDate(p.startDate)}` : ""}
          {p.endDate ? ` to ${fmtDate(p.endDate)}` : ""}
        </p>
        {p.description ? <p>{p.description}</p> : null}
        <p className="project-public-sub">
          You can view progress and download a copy. You cannot change
          anything here, and no KopaBook account is needed.
          {expiresAt ? ` This link works until ${fmtDate(expiresAt)}.` : ""}
        </p>
      </header>

      <div className="project-public-grid">
        <div className="project-public-stat">
          <span>Budget</span><strong className="money">{money(t.budget)}</strong>
        </div>
        <div className="project-public-stat">
          <span>Income recorded</span><strong className="money">{money(t.income)}</strong>
        </div>
        <div className="project-public-stat">
          <span>Expenses recorded</span><strong className="money">{money(t.expenses)}</strong>
        </div>
        <div className="project-public-stat">
          <span>Profit</span><strong className="money">{money(t.profit)}</strong>
        </div>
        <div className="project-public-stat">
          <span>Budget remaining</span><strong className="money">{money(t.budgetRemaining)}</strong>
        </div>
        <div className="project-public-stat">
          <span>Tasks done</span>
          <strong>{t.tasksDone || 0} of {t.tasksTotal || 0}</strong>
        </div>
      </div>

      <section className="project-public-section" aria-label="Progress">
        <h2>Progress</h2>
        <p className="project-public-sub">
          Budget spent: {spentPct} percent. Tasks done: {taskPct} percent.
        </p>
        <div className="project-public-progress" role="progressbar"
          aria-valuenow={spentPct} aria-valuemin={0} aria-valuemax={100}
          aria-label="Budget spent">
          <div style={{ width: `${spentPct}%` }} />
        </div>
        <div className="project-public-progress" role="progressbar"
          aria-valuenow={taskPct} aria-valuemin={0} aria-valuemax={100}
          aria-label="Tasks done">
          <div style={{ width: `${taskPct}%` }} />
        </div>
      </section>

      <div className="project-public-actions no-print">
        <a className="btn btn-primary" href={`${base}?format=pdf`}>Download PDF report</a>
        <a className="btn btn-secondary" href={`${base}?format=csv`}>Records spreadsheet</a>
        <a className="btn btn-secondary" href={`${base}?format=tasks-csv`}>Tasks spreadsheet</a>
        <button type="button" className="btn btn-secondary"
          onClick={() => window.print()}>Print</button>
      </div>

      <section className="project-public-section" aria-label="Tasks">
        <h2>Tasks ({view.tasks.length})</h2>
        {view.tasks.length === 0 ? (
          <p className="project-public-sub">No tasks recorded yet.</p>
        ) : view.tasks.map((task, i) => (
          <div className="project-public-task" key={i}>
            <span className={"tick" + (task.status === "done" ? "" : " pending")}
              aria-hidden="true">{task.status === "done" ? "✓" : "•"}</span>
            <div>
              <strong>{task.title}</strong>
              <p>
                {task.status === "done" ? "Done" : "Pending"}
                {task.dueDate ? ` · due ${fmtDate(task.dueDate)}` : ""}
              </p>
              {task.description ? <p>{task.description}</p> : null}
            </div>
          </div>
        ))}
      </section>

      <section className="project-public-section" aria-label="Records">
        <h2>Records ({view.transactions.length})</h2>
        {view.transactions.length === 0 ? (
          <p className="project-public-sub">No income or expense records yet.</p>
        ) : (
          <div className="project-public-table-wrap">
            <table className="data">
              <thead>
                <tr><th>Date</th><th>Type</th><th>Category</th>
                  <th>Description</th><th>Recorded by</th><th>Amount</th></tr>
              </thead>
              <tbody>
                {view.transactions.map((x, i) => (
                  <tr key={i}>
                    <td>{fmtDate(x.createdAt)}</td>
                    <td>
                      <span className={x.kind === "income" ? "pill pill-green" : "pill pill-gray"}>
                        {x.kind === "income" ? "Money in" : "Money out"}
                      </span>
                    </td>
                    <td>{x.category || "Not set"}</td>
                    <td>{x.description}</td>
                    <td>{x.recordedBy || "Not set"}</td>
                    <td className="money">{money(x.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {view.team.length > 0 ? (
        <section className="project-public-section" aria-label="Team">
          <h2>Team</h2>
          {view.team.map((m, i) => (
            <p key={i} className="project-public-sub">
              <strong style={{ color: "var(--ink)" }}>{m.name || "Team member"}</strong>
              {" · "}{m.role === "viewer" ? "Viewer" : "Contributor"}
            </p>
          ))}
        </section>
      ) : null}

      {view.contracts.length > 0 ? (
        <section className="project-public-section" aria-label="Linked contracts">
          <h2>Linked contracts ({view.contracts.length})</h2>
          {view.contracts.map((c, i) => (
            <div className="project-public-task" key={i}>
              <div>
                <strong>{c.title}</strong>
                <p>
                  {c.partyA} and {c.partyB} · {fmt(c.amount, c.currency)}
                  {" · "}status {c.status}
                  {c.signedAt ? ` · signed ${fmtDate(c.signedAt)}` : ""}
                </p>
                {c.verificationCode ? (
                  <p>Verification code: {c.verificationCode}</p>
                ) : null}
              </div>
            </div>
          ))}
          {view.recordedPayments.length > 0 ? (
            <>
              <h3>Recorded payments on linked contracts</h3>
              {view.recordedPayments.map((pay, i) => (
                <p key={i} className="project-public-sub">
                  {fmtDate(pay.recordedAt)} · {money(pay.amount)}
                  {pay.method ? ` · by ${pay.method}` : ""}
                </p>
              ))}
            </>
          ) : null}
        </section>
      ) : null}

      <p className="project-public-foot">
        KopaBook records payments. KopaBook does not take, process or
        collect project or contract payments. Project files are not
        held in KopaBook today, so there are no attachments to
        download here. Report generated {fmtDate(view.generatedAt)}.
      </p>
    </div>
  );
}
