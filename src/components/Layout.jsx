import { useEffect, useState } from "react";
import { getCachedList, setCachedList } from "../lib/listCache";
import { api, nav } from "../lib/api";
import { modulesForType, NAV_MODULES, NAV_GROUPS, MOBILE_PRIORITY, modulesForRole } from "../lib/businessTypes";
import BusinessSwitcher from "./BusinessSwitcher";
import SyncStatus from "./SyncStatus.jsx";
import ThemeToggle from "./ThemeToggle.jsx";
import UsageMeter, { UpgradeNudge } from "./UsageMeter.jsx";
import Logo from "./Logo.jsx";
import NavIcon from "./NavIcon.jsx";
import { GuestBanner } from "./GuestMode.jsx";
import AnnouncementBanner from "./AnnouncementBanner.jsx";

const ALL_LINKS = [
  { to: "/app/dashboard", label: "Dashboard", icon: "dashboard" },
  { to: "/app/sales", label: "Sales", icon: "sales" },
  { to: "/app/services", label: "Services", icon: "services" },
  { to: "/app/products", label: "Products", icon: "products" },
  { to: "/app/suppliers", label: "Suppliers", icon: "suppliers" },
  { to: "/app/import", label: "Import", icon: "import" },
  { to: "/app/expenses", label: "Expenses", icon: "expenses" },
  { to: "/app/customers", label: "Customers", icon: "customers" },
  { to: "/app/hotels", label: "Hotels", icon: "hotels" },
  { to: "/app/debts", label: "Debts", icon: "debts" },
  { to: "/app/projects", label: "Projects", icon: "projects" },
  { to: "/app/contracts", label: "Contracts", icon: "contracts" },
  { to: "/app/messages", label: "Messages", icon: "messages" },
  { to: "/app/reports", label: "Reports", icon: "reports" },
  { to: "/app/accounting", label: "Accounting", icon: "reports" },
  { to: "/app/staff", label: "Staff", icon: "staff" },
  { to: "/app/activity", label: "Activity", icon: "activity" },
  { to: "/app/history", label: "History", icon: "history" },
  { to: "/app/notebook", label: "Notebook", icon: "notebook" },
  { to: "/app/calculator", label: "Calculator", icon: "calculator" },
  { to: "/app/settings", label: "Settings", icon: "settings" },
];

export default function Layout({ session, children }) {
  const [open, setOpen] = useState(false);
  // Cached first paint for the billing chip: the sidebar renders
  // with the last known plan instead of waiting on a fresh fetch.
  const [billing, setBilling] = useState(() => { const c = getCachedList("billing", session?.business?.id); return c ? c.data : null; });
  const [displayName, setDisplayName] = useState(session.user?.fullName || "");

  // Refresh the sidebar name when the profile is saved in Settings (no reload).
  useEffect(() => {
    const handler = (e) => { if (e.detail?.fullName) setDisplayName(e.detail.fullName); };
    window.addEventListener("kopabook:profile-updated", handler);
    return () => window.removeEventListener("kopabook:profile-updated", handler);
  }, []);
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem("kopabook-sidebar") === "collapsed"; } catch { return false; }
  });
  const [promoDismissed, setPromoDismissed] = useState(() => {
    try { return !!localStorage.getItem("kb_promo_banner_dismissed_pro-free-month"); } catch { return false; }
  });

  function dismissPromo() {
    setPromoDismissed(true);
    try { localStorage.setItem("kb_promo_banner_dismissed_pro-free-month", "1"); } catch {}
  }
  const path = window.location.pathname;

  // Each organization type only sees the service modules that fit it.
  // Projects is the one universal module: modulesForType guarantees it
  // for every business type (stores included).
  const orgModules = modulesForType(session?.business?.business_type);
  const LINKS = ALL_LINKS.filter((l) => orgModules.includes(NAV_MODULES[l.to]));
  // Staff see only their role's workspace; owners and partners see everything.
  const roleModules = modulesForRole(session.business?.role);
  // Guest mode: core book only. Chat, staff, hotels, suppliers, import
  // and messages need an account, so they are not offered to guests.
  const GUEST_MODULES = ["dashboard", "sales", "services", "products", "expenses",
    "customers", "debts", "projects", "reports", "history", "notebook", "calculator", "settings"];
  const VISIBLE = session.guest
    ? LINKS.filter((l) => GUEST_MODULES.includes(NAV_MODULES[l.to]))
    : roleModules ? LINKS.filter((l) => roleModules.includes(NAV_MODULES[l.to])) : LINKS;
  const linkByModule = Object.fromEntries(VISIBLE.map((l) => [NAV_MODULES[l.to], l]));

  // Sidebar groups, skipping empty ones for this org type.
  const groups = NAV_GROUPS
    .map((g) => ({ label: g.label, links: g.modules.map((m) => linkByModule[m]).filter(Boolean) }))
    .filter((g) => g.links.length > 0);

  // Mobile bottom bar: top priority modules for this org + a More drawer button.
  const mobileLinks = [...VISIBLE]
    .sort((a, b) => MOBILE_PRIORITY.indexOf(NAV_MODULES[a.to]) - MOBILE_PRIORITY.indexOf(NAV_MODULES[b.to]))
    .slice(0, 3);

  useEffect(() => {
    api.get("/api/billing").then((d) => { setBilling(d); setCachedList("billing", session?.business?.id, d); }).catch(() => {});
  }, []);

  // Marks the signed-in app so the chat widget can sit clear of the
  // mobile bottom bar.
  useEffect(() => {
    document.body.classList.add("kb-in-app");
    return () => document.body.classList.remove("kb-in-app");
  }, []);

  async function logout() {
    try { await api.logout(); } finally { nav("/login"); }
  }

  function toggleCollapse() {
    const next = !collapsed;
    setCollapsed(next);
    try { localStorage.setItem("kopabook-sidebar", next ? "collapsed" : "open"); } catch {}
  }

  const navCls = (to) => (path === to || path.startsWith(to + "/") ? "active" : "");

  // Escape closes the mobile drawer.
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open ]);

  return (
    <div className="app">
      <aside className={"sidebar" + (open ? " open" : "") + (collapsed ? " collapsed" : "")}>
        {open && (
          <button
            onClick={() => setOpen(false)}
            aria-label="Close menu"
            title="Close menu"
            style={{
              position: "absolute",
              top: 10,
              right: 10,
              background: "rgba(255,255,255,0.08)",
              border: "0",
              borderRadius: 8,
              width: 30,
              height: 30,
              cursor: "pointer",
              color: "#d7e3da",
              fontSize: 16,
              lineHeight: 1,
              zIndex: 101,
            }}
          >
            ✕
          </button>
        )}
        <div className="brand-row">
          <div className="brand">{collapsed ? "K" : <Logo />}</div>
          <button className="collapse-btn" onClick={toggleCollapse}
            aria-label={collapsed ? "Expand menu" : "Hide menu"}
            title={collapsed ? "Expand menu" : "Hide menu"}>
            {collapsed ? "»" : "«"}
          </button>
        </div>
        <BusinessSwitcher session={session} collapsed={collapsed} />
        {(<nav className="snav chat-entry-nav">
          <div className="nav-group">
            <div className="nav-group-label">Chat</div>
            <a href="/app/chat/ai" className="ask-ai-entry" title="Ask Kopa AI">
              <span className="nico"><NavIcon name="messages" /></span><span className="lbl">Ask Kopa AI</span>
            </a>
            <a href="/app/chat/support" className={navCls("/app/chat/support")} title="Kopa Support">
              <span className="nico"><NavIcon name="messages" /></span><span className="lbl">Kopa Support</span>
            </a>
            <a href="/app/chat" className={path === "/app/chat" ? "active" : ""} title="Chatbot Center">
              <span className="nico"><NavIcon name="dashboard" /></span><span className="lbl">Chatbot Center</span>
            </a>
          </div>
        </nav>)}
        <nav className="snav">
          {groups.map((g, gi) => (
            <div key={gi} className="nav-group">
              {g.label && <div className="nav-group-label">{g.label}</div>}
              {g.links.map((l) => (
                <a key={l.to} href={l.to} className={navCls(l.to)} title={l.label}>
                  <span className="nico"><NavIcon name={l.icon} /></span><span className="lbl">{l.label}</span>
                </a>
              ))}
            </div>
          ))}
        </nav>
        <nav className="snav">
          <div className="nav-group">
            <div className="nav-group-label">FVA70K</div>
            <a href="https://office.fva70k.com" target="_blank" rel="noopener" title="Open FVA 365 Office (opens in a new tab)">
              <span className="nico">🏢</span><span className="lbl">FVA 365 Office ↗</span>
            </a>
          </div>
        </nav>
        {/* No admin entry in user accounts. Admin is a separate hidden team surface. */}
        <div className="user">
          <div className="uinfo">
            <div>{displayName}</div>
            <div style={{ color: "#9fb3a6" }}>{session.business?.role}</div>
          </div>
          <button onClick={logout}>Log out</button>
        </div>
      </aside>

      {open && (
        <div
          onClick={() => setOpen(false)}
          aria-hidden="true"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,.4)",
            zIndex: 99,
          }}
        />
      )}

      <div className="main">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "10px 0" }}>
          <button className="menu-btn" onClick={() => setOpen(!open)}>☰ Menu</button>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <ThemeToggle />
            <SyncStatus />
            <button
              onClick={logout}
              title="Sign out"
              aria-label="Sign out"
              style={{
                background: "transparent",
                border: "1px solid var(--border)",
                borderRadius: 8,
                padding: "6px 10px",
                cursor: "pointer",
                color: "inherit",
                fontSize: 13,
              }}
            >
              ⎋ Sign out
            </button>
          </div>
        </div>
        {!session.guest && billing && billing.promo && billing.promo.available && !promoDismissed && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              flexWrap: "wrap",
              padding: "8px 12px",
              marginBottom: 10,
              border: "1px solid var(--brand)",
              borderRadius: 8,
              background: "var(--bg-soft, #f8fafc)",
              fontSize: 13,
            }}
          >
            <span style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", minWidth: 0 }}>
              <span>Pro is free for one month. No card needed.</span>
              <a href="/app/settings" style={{ color: "var(--brand)", fontWeight: 600 }}>Claim it in Settings</a>
            </span>
            <button
              type="button"
              onClick={dismissPromo}
              aria-label="Dismiss promotion"
              title="Dismiss promotion"
              style={{
                background: "transparent",
                border: "1px solid var(--border)",
                borderRadius: 8,
                width: 28,
                height: 28,
                padding: 0,
                cursor: "pointer",
                color: "inherit",
                fontSize: 16,
                lineHeight: 1,
                flexShrink: 0,
              }}
            >
              ×
            </button>
          </div>
        )}
        {!session.guest && billing && (
          <UpgradeNudge
            tier={billing.tier}
            salesThisWeek={billing.usage?.salesThisWeek || 0}
            salesLimit={billing.limits?.salesPerWeek}
          />
        )}
        {session.guest && <GuestBanner />}
        {!session.guest && <AnnouncementBanner />}
        {children}
      </div>

      {!path.startsWith("/app/chat") && (
        <a href="/app/chat" className="ask-kopa-fab" aria-label={session.guest ? "Ask Kopa, chat needs a free account" : "Ask Kopa chatbot center"}>
          <span className="ask-kopa-fab-icon"><NavIcon name="messages" /></span>
          <span>Ask Kopa</span>
          {session.guest && <span className="ask-kopa-fab-lock" aria-hidden="true">Free account</span>}
        </a>
      )}

      <nav className="mobilebar">
        {mobileLinks.map((l) => (
          <a key={l.to} href={l.to} className={navCls(l.to)}>
            <span className="mi"><NavIcon name={l.icon} /></span>
            {l.label}
          </a>
        ))}
        <a href="/app/chat" className={"mobile-chat" + (path.startsWith("/app/chat") ? " active" : "")} aria-label="Chat, Ask Kopa and Kopa Support">
          <span className="mi"><NavIcon name="messages" /></span>
          Chat
        </a>
        <button className="more-btn" onClick={() => setOpen(true)} aria-label="More menu">
          <span className="mi">☰</span>
          More
        </button>
      </nav>
    </div>
  );
}
