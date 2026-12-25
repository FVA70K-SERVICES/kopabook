import NavIcon from "../components/NavIcon.jsx";
import { useEffect, useState } from "react";

// The Chatbot Center. One center, two clear doors for every store:
// /app/chat          -> the doors
// /app/chat/ai       -> Ask Kopa AI (the shop's AI assistant)
// /app/chat/support  -> Kopa Support (the FVA70K team)
// Chatbot Center shows Ask Kopa and Support only (Fortune 2026-12-19:
// no admin in the center). Admin AI elsewhere is not surfaced here.
// The chat panel itself is the FVAChat widget; this page is the clean,
// linkable home for it and opens the panel on the right side.
export default function ChatPage({ side, session }) {
  const isGuest = !!(session && session.guest);
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine !== false);
  useEffect(() => {
    const on = () => setOnline(true); const off = () => setOnline(false);
    window.addEventListener("online", on); window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);
  const active = side === "ai" ? "ai" : side === "support" ? "support" : null;
  // The chat panel itself lives in the FVAChat widget (owned by round 5).
  // This page only tracks whether it has opened yet, so the support side
  // shows a clear opening state and a retry instead of silence.
  const [chatReady, setChatReady] = useState(false);
  const [chatWaited, setChatWaited] = useState(false);
  const [chatError, setChatError] = useState("");
  // Bump to restart the open wait (manual Open tap, Retry tap). The
  // effect below owns every open attempt, so a tap can never leave the
  // page waiting on a dead attempt.
  const [openAttempt, setOpenAttempt] = useState(0);

  // Ask Kopa AI open hardening (Nov 2026). The live failure was the
  // page sitting on "Opening chat..." forever with no retry: the old
  // poll called window.FVAChat.open() with no try/catch, so a throw
  // inside openChat killed the effect before any interval existed, and
  // the 6s window could expire before the idle-loaded widget script
  // arrived on a slow phone. Every open attempt is now guarded, a
  // throw counts as not-ready (never as opened), the page loads the
  // widget itself when the lazy loader has not delivered it yet, the
  // wait is 15s, and a failure always ends on a visible retry.
  const CHAT_WAIT_MS = 15000;
  const CHAT_POLL_MS = 300;

  function ensureChatScript() {
    try {
      if (window.FVAChat && window.FVAChat.open) return true;
      if (document.getElementById("fva-chat-loader")) return false;
      const s = document.createElement("script");
      s.id = "fva-chat-loader";
      s.src = "/fvachat.js";
      s.setAttribute("data-site-id", "kopabook");
      s.setAttribute("data-business", "Kopa Support");
      s.setAttribute("data-bot-name", "Kopa Bot");
      s.setAttribute("data-color", "#15803d");
      s.onerror = () => {
        setChatError("Chat could not load. Check your connection and try again.");
        setChatWaited(true);
      };
      document.body.appendChild(s);
      return false;
    } catch {
      return false;
    }
  }

  function panelOpen() {
    try {
      const w = document.getElementById("fva-chat-window");
      return !!(w && w.classList.contains("open"));
    } catch {
      return false;
    }
  }

  // One guarded open attempt: a throw inside the widget is not-ready,
  // never a dead page. openChat returns false when it caught its own
  // failure; an older cached widget returns undefined, so the panel's
  // own "open" class is the proof either way.
  function tryOpen() {
    try {
      if (window.FVAChat && window.FVAChat.open) {
        const ok = window.FVAChat.open(active);
        if (ok === false) return false;
        return panelOpen();
      }
      return false;
    } catch {
      return false;
    }
  }

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let timer = null;
    const startedAt = Date.now();
    const tick = () => {
      if (stopped) return;
      ensureChatScript();
      if (tryOpen()) { setChatReady(true); return; }
      if (Date.now() - startedAt >= CHAT_WAIT_MS) {
        setChatError("Chat did not open. Check your connection and try again.");
        setChatWaited(true);
        return;
      }
      timer = setTimeout(tick, CHAT_POLL_MS);
    };
    tick();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [active, openAttempt]);

  const openPanel = () => {
    setChatError("");
    setChatWaited(false);
    if (tryOpen()) { setChatReady(true); return; }
    // Widget not ready yet (still loading, or the last attempt threw):
    // restart the guarded wait instead of leaving the tap unanswered.
    setOpenAttempt((a) => a + 1);
  };

  if (isGuest) {
    return (
      <div>
        <div className="page-head"><h1>Chatbot Center</h1></div>
        <div className="card chat-lock-card">
          <div className="icon chat-door-icon"><NavIcon name="settings" /></div>
          <h3>Chat needs a free account</h3>
          <p className="hint">Guest mode covers the free book on this phone. Ask Kopa and Kopa Support are account features, so your records and support thread stay safe and scoped to your business. Create a free account and your guest records move up with you.</p>
          <p><a className="btn btn-primary" href="/register">Create free account</a></p>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="chat-hero">
        <span className="chat-hero-icon"><NavIcon name="messages" /></span>
        <div>
          <h1>Chatbot Center</h1>
          <p>Ask Kopa for your shop, or Kopa Support for help with KopaBook. Switching sides never loses the thread.</p>
          <div className="chat-hero-pills">
            <span>{online ? "Online" : "Offline, book still works"}</span>
            <span>Confirm before anything records</span>
            <span>Voice in Ask Kopa</span>
          </div>
        </div>
      </div>

      <div className="chat-door-grid">
        <a href="/app/chat/ai" className={"card chat-door-card" + (active === "ai" ? " active" : "")}>
          <div className="icon chat-door-icon"><NavIcon name="messages" /></div>
          <h3>Ask Kopa AI</h3>
          <p>
            Your shop assistant, fully automated. It answers from your own records,
            and on paid plans it records sales and expenses for you too.
          </p>
          <div className="chat-examples">
            <span>Record a sale</span>
            <span>Record an expense</span>
            <span>Today's sales</span>
            <span>Who owes me</span>
          </div>
          <span className="btn btn-primary btn-sm" style={{ marginTop: 14 }}>Open Ask Kopa AI</span>
        </a>

        <a href="/app/chat/support" className={"card chat-door-card" + (active === "support" ? " active" : "")}>
          <div className="icon chat-door-icon"><NavIcon name="customers" /></div>
          <h3>Kopa Support</h3>
          <p>
            Chat with the FVA70K team about KopaBook itself: pricing, features and problems. Quick platform answers first, then a real person, by hand, when you need one. Kopa Support cannot see or change your shop records. Support conversations are kept as a record for both sides, and you can read them back any time under Past support chats.
          </p>
          <span className="btn btn-secondary btn-sm" style={{ marginTop: 14 }}>Open Kopa Support</span>
        </a>

      </div>

      {!online && (
        <div className="card chat-offline" role="status" style={{ marginTop: 16 }}>
          <h3>You are offline</h3>
          <p className="hint">Chat needs connection. Your book still works offline, and records you add now stay on this phone until you are back online.</p>
        </div>
      )}

      <h2 className="chat-section-title">Quick actions</h2>
      <div className="chat-quick-grid">
        <a className="card chat-quick-card" href="/app/chat/ai"><span className="icon"><NavIcon name="sales" /></span><strong>Record a sale by chat</strong><span>Tell Ask Kopa, check the Confirm card, tap Confirm.</span></a>
        <a className="card chat-quick-card" href="/app/debts"><span className="icon"><NavIcon name="customers" /></span><strong>Check debtors</strong><span>Who owes you, and how much.</span></a>
        <a className="card chat-quick-card" href="/app/products"><span className="icon"><NavIcon name="products" /></span><strong>Low stock</strong><span>See products running low.</span></a>
        <a className="card chat-quick-card" href="/app/dashboard"><span className="icon"><NavIcon name="dashboard" /></span><strong>Today summary</strong><span>Sales, expenses and debts at a glance.</span></a>
        <a className="card chat-quick-card" href="/app/contracts"><span className="icon"><NavIcon name="contracts" /></span><strong>Create contract</strong><span>Plain templates, sign on phone, PDF copy.</span></a>
        <a className="card chat-quick-card" href="/app/projects"><span className="icon"><NavIcon name="projects" /></span><strong>Project status</strong><span>Progress, budget and project profit.</span></a>
      </div>

      <div className="card chat-confirm-note" style={{ marginTop: 16 }}>
        <h3>You stay in control</h3>
        <p className="hint">Chat only proposes. Nothing is recorded or changed until you tap Confirm on the card it shows you. Tap Cancel and nothing happens.</p>
        <div className="chat-confirm-example" aria-label="Example confirm card">
          <span className="chat-confirm-tag">Example card</span>
          <strong>Record this sale?</strong>
          <span>Item, quantity and amount from your message</span>
          <div><span className="chat-confirm-yes">Confirm</span><span className="chat-confirm-no">Cancel</span></div>
        </div>
        <h3 style={{ marginTop: 18 }}>History</h3>
        <p className="hint">Ask Kopa keeps the last 24 hours and clears on login. Kopa Support conversations are kept as a record for both sides, read them back under Past support chats inside Kopa Support. Voice input and spoken replies live inside Ask Kopa where your phone supports them.</p>
        <button className="btn btn-secondary btn-sm" type="button" onClick={() => { try { localStorage.removeItem("fva_chat_session_kopabook"); } catch {} try { if (window.FVAChat && window.FVAChat.close) window.FVAChat.close(); } catch {} setChatReady(false); }}>
          Clear Ask chat on this phone
        </button>
      </div>

      {active && (
        <div className="card" style={{ marginTop: 16 }}>
          <h3>{active === "ai" ? "Ask Kopa AI" : "Kopa Support"} is open</h3>
          <p className="hint">
            {active === "ai"
              ? "You are on the Ask Kopa AI side. It works with your shop records only."
              : "You are on the Kopa Support side. A person from the FVA70K team can join this same chat when you need one."}
          </p>
          {!chatReady && (
            <p className="hint" aria-live="polite">
              {chatWaited
                ? (chatError || "Chat did not open. Check your connection and try again.")
                : "Opening chat..."}
            </p>
          )}
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button className="btn btn-primary btn-sm" onClick={openPanel}>
              Open {active === "ai" ? "Ask Kopa AI" : "Kopa Support"}
            </button>
            {chatWaited && (
              <button className="btn btn-secondary btn-sm" onClick={openPanel}>
                Retry opening chat
              </button>
            )}
            <a className="btn btn-secondary btn-sm" href={active === "ai" ? "/app/chat/support" : "/app/chat/ai"}>
              Switch to {active === "ai" ? "Kopa Support" : "Ask Kopa AI"}
            </a>
            <a className="btn btn-secondary btn-sm" href="/app/chat">Back to chat home</a>
          </div>
        </div>
      )}


    </div>
  );
}
