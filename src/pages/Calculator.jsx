import { useEffect, useState } from "react";

const HIST_KEY = "kopabook_calc_history";
const MEM_KEY = "kopabook_calc_memory";

function calc(a, b, op) {
  const x = parseFloat(a), y = parseFloat(b);
  if (Number.isNaN(x)) return "0";
  if (op === "+") return String(x + (Number.isNaN(y) ? 0 : y));
  if (op === "−") return String(x - (Number.isNaN(y) ? 0 : y));
  if (op === "×") return String(x * (Number.isNaN(y) ? 1 : y));
  if (op === "÷") {
    if (!y) return "Error";
    return String(x / y);
  }
  return String(x);
}

function pretty(s) {
  if (s === "Error" || s === "") return s || "0";
  const n = parseFloat(s);
  if (Number.isNaN(n)) return "0";
  const r = Math.round(n * 1e10) / 1e10;
  return String(r).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function loadJson(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v === null || v === undefined ? fallback : v;
  } catch { return fallback; }
}

const KEYS = [
  "C", "⌫", "%", "÷",
  "7", "8", "9", "×",
  "4", "5", "6", "−",
  "1", "2", "3", "+",
  "±", "0", ".", "=",
];

const MEM_KEYS = ["MC", "MR", "M+", "M−"];

export default function CalculatorPage() {
  const [display, setDisplay] = useState("0");
  const [acc, setAcc] = useState(null);
  const [op, setOp] = useState(null);
  const [fresh, setFresh] = useState(true);
  const [history, setHistory] = useState(() => loadJson(HIST_KEY, []));
  const [memory, setMemory] = useState(() => loadJson(MEM_KEY, 0));
  // Change-due helper
  const [total, setTotal] = useState("");
  const [given, setGiven] = useState("");

  useEffect(() => {
    try { localStorage.setItem(HIST_KEY, JSON.stringify(history.slice(0, 30))); } catch {}
  }, [history]);

  useEffect(() => {
    try { localStorage.setItem(MEM_KEY, JSON.stringify(memory)); } catch {}
  }, [memory]);

  function pushHistory(entry) {
    setHistory((h) => [entry, ...h].slice(0, 30));
  }

  function inputDigit(d) {
    if (fresh) { setDisplay(d === "." ? "0." : d); setFresh(false); return; }
    if (d === "." && display.includes(".")) return;
    if (display.replace(/[-.]/g, "").length >= 12) return;
    setDisplay(display === "0" && d !== "." ? d : display + d);
  }

  function press(k) {
    if (k === "C") {
      setDisplay("0"); setAcc(null); setOp(null); setFresh(true); return;
    }
    if (k === "⌫") {
      if (!fresh && display.length > 1) setDisplay(display.slice(0, -1));
      else { setDisplay("0"); setFresh(true); }
      return;
    }
    if (k === "±") {
      setDisplay(display.startsWith("-") ? display.slice(1) : (display === "0" ? "0" : "-" + display));
      return;
    }
    if (k === "%") { setDisplay(String(parseFloat(display || "0") / 100)); return; }
    if (["+", "−", "×", "÷"].includes(k)) {
      if (acc !== null && op && !fresh) {
        const r = calc(acc, display, op);
        setAcc(r); setDisplay("0");
      } else {
        setAcc(display);
      }
      setOp(k); setFresh(true); return;
    }
    if (k === "=") {
      if (acc !== null && op) {
        const r = calc(acc, display, op);
        pushHistory({ text: `${pretty(acc)} ${op} ${pretty(display)} = ${pretty(r)}`, value: r });
        setDisplay(r); setAcc(null); setOp(null); setFresh(true);
      }
      return;
    }
    inputDigit(k);
  }

  function pressMem(k) {
    const v = parseFloat(display || "0") || 0;
    if (k === "MC") setMemory(0);
    else if (k === "MR") { setDisplay(String(Math.round(memory * 1e10) / 1e10)); setFresh(true); }
    else if (k === "M+") setMemory((m) => Math.round((m + v) * 1e10) / 1e10);
    else if (k === "M−") setMemory((m) => Math.round((m - v) * 1e10) / 1e10);
  }

  function reuse(h) {
    setDisplay(h.value); setAcc(null); setOp(null); setFresh(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  const t = parseFloat(total), g = parseFloat(given);
  const change = !Number.isNaN(t) && !Number.isNaN(g) ? g - t : null;

  return (
    <div className="calc-page">
      <h2 className="calc-title">Calculator</h2>

      <div className="card calc-card">
        <div className="calc-display" aria-live="polite">
          <div className="calc-expr">{acc !== null && op ? `${pretty(acc)} ${op}` : "\u00a0"}</div>
          <div className="calc-result">{pretty(display)}</div>
        </div>

        <div className="calc-memrow">
          <span className={"calc-memval" + (memory !== 0 ? " on" : "")}>
            {memory !== 0 ? `M: ${pretty(String(memory))}` : "M: empty"}
          </span>
          {MEM_KEYS.map((k) => (
            <button key={k} type="button" className="calc-memkey" onClick={() => pressMem(k)}>{k}</button>
          ))}
        </div>

        <div className="calc-keypad">
          {KEYS.map((k) => {
            const isOp = ["÷", "×", "−", "+", "="].includes(k);
            const isUtil = ["C", "⌫", "%", "±"].includes(k);
            return (
              <button key={k} type="button" onClick={() => press(k)}
                className={"calc-key" + (isOp ? " op" : isUtil ? " util" : "")}
                aria-label={k === "⌫" ? "Delete last digit" : k === "C" ? "Clear" : k}>
                {k}
              </button>
            );
          })}
        </div>
      </div>

      <div className="card calc-card">
        <h4 className="calc-h">Change due</h4>
        <div className="calc-change-grid">
          <label className="calc-field">Total
            <input inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value.replace(/[^0-9.]/g, ""))}
              placeholder="0" />
          </label>
          <label className="calc-field">Given
            <input inputMode="decimal" value={given} onChange={(e) => setGiven(e.target.value.replace(/[^0-9.]/g, ""))}
              placeholder="0" />
          </label>
        </div>
        {change !== null && (
          <div className={"calc-change-out" + (change < 0 ? " short" : "")}>
            {change < 0 ? `Short by ${pretty(String(-change))}` : `Give back ${pretty(String(change))}`}
          </div>
        )}
      </div>

      <div className="card calc-card">
        <div className="calc-hist-head">
          <h4 className="calc-h">History</h4>
          {history.length > 0 && (
            <button className="btn btn-secondary btn-sm calc-clear" onClick={() => setHistory([])}>Clear</button>
          )}
        </div>
        {history.length === 0 ? (
          <p className="hint calc-hist-empty">Your past calculations will appear here, even after you close the app. Tap any result to use it again.</p>
        ) : (
          <div className="calc-hist">
            {history.map((h, i) => (
              <button key={i} type="button" onClick={() => reuse(h)} className="calc-hist-row"
                title="Tap to use this result">
                <span className="calc-hist-text">{h.text}</span>
                <span className="calc-hist-reuse" aria-hidden="true">↩</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
