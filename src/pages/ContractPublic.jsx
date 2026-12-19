import { useEffect, useRef, useState } from "react";
import { documentLines, STATUS_LABELS } from "../lib/contracts";

// Drawn signature on phone or desktop. Pointer events cover touch,
// pen and mouse the same on Android and iPhone. No hover needed.
export function SignaturePad({ onChange }) {
  const ref = useRef(null);
  const drawing = useRef(false);
  const last = useRef(null);
  const [hasInk, setHasInk] = useState(false);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(300, Math.floor(rect.width * ratio));
    canvas.height = Math.floor(160 * ratio);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = "#14231a";
    ctx.lineWidth = 2.2 * ratio;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
  }, []);

  function point(e) {
    const canvas = ref.current;
    const rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) * (canvas.width / rect.width),
      y: (e.clientY - rect.top) * (canvas.height / rect.height),
    };
  }
  function start(e) {
    e.preventDefault();
    drawing.current = true;
    last.current = point(e);
    try { ref.current.setPointerCapture(e.pointerId); } catch {}
  }
  function move(e) {
    if (!drawing.current) return;
    e.preventDefault();
    const ctx = ref.current.getContext("2d");
    const p = point(e);
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last.current = p;
    if (!hasInk) setHasInk(true);
    onChange(ref.current.toDataURL("image/png"));
  }
  function end() {
    drawing.current = false;
    if (ref.current) onChange(ref.current.toDataURL("image/png"));
  }
  function clear() {
    const canvas = ref.current;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    setHasInk(false);
    onChange("");
  }
  return (
    <div>
      <canvas
        ref={ref}
        className="signature-pad"
        aria-label="Draw your signature"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      />
      <div className="contract-actions">
        <button type="button" className="btn btn-secondary btn-sm" onClick={clear}>
          Clear signature
        </button>
        <span className="contracts-note" style={{ margin: 0, alignSelf: "center" }}>
          {hasInk ? "Signature drawn." : "Draw with your finger, pen or mouse."}
        </span>
      </div>
    </div>
  );
}

export function ContractDocument({ contract }) {
  return (
    <div className="contract-doc">
      {documentLines(contract).map((line, i) => {
        if (line.kind === "title") return <h2 key={i}>{line.text}</h2>;
        if (line.kind === "head") return <h4 key={i}>{line.text}</h4>;
        const cls = line.kind === "party" ? "doc-party"
          : line.kind === "sign" ? "doc-sign"
          : line.kind === "note" ? "doc-note" : "";
        return <p key={i} className={cls}>{line.text}</p>;
      })}
      {contract.signature_data ? (
        <img className="contract-signature-img" src={contract.signature_data}
          alt="Drawn signature of the signing party" />
      ) : null}
      {contract.owner_signature_data ? (
        <img className="contract-signature-img" src={contract.owner_signature_data}
          alt="Drawn signature of the sending party" />
      ) : null}
    </div>
  );
}

// Public signing page. Works signed out, no KopaBook account needed.
// Raw fetch on purpose, so guest mode never intercepts it.
export function ContractPublicPage({ token }) {
  const [contract, setContract] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [agree, setAgree] = useState(false);
  const [signature, setSignature] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");

  useEffect(() => {
    fetch(`/api/contracts/public/${token}`)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.ok === false) throw new Error(data.message || "Could not open this contract.");
        setContract(data.contract);
        setName(data.contract.party_b_name || "");
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [token]);

  async function sign() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/contracts/public/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, agree, signatureData: signature }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) throw new Error(data.message || "Signing did not go through.");
      setContract(data.contract);
      setDone("Signed. Download your signed copy below and keep it safe outside KopaBook too.");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="contract-public">
      <p className="contracts-note">KopaBook contract. No account needed to read and sign.</p>
      {loading ? <p>Opening contract...</p> : null}
      {error ? <div className="alert alert-error">{error}</div> : null}
      {done ? <div className="alert alert-ok">{done}</div> : null}
      {contract ? (
        <>
          <span className={`contract-status ${contract.display_status}`}>
            {STATUS_LABELS[contract.display_status] || contract.display_status}
          </span>
          <ContractDocument contract={contract} />
          <div className="contract-actions contract-no-print">
            <a className="btn btn-secondary" href={`/api/contracts/public/${token}?format=pdf`}>
              Download PDF
            </a>
            <button type="button" className="btn btn-secondary" onClick={() => window.print()}>
              Print
            </button>
            {contract.verification_code ? (
              <a className="btn btn-secondary"
                href={`/verify-contract?code=${encodeURIComponent(contract.verification_code)}`}>
                Verify this copy
              </a>
            ) : null}
          </div>
          {contract.display_status === "sent" ? (
            <div className="card" style={{ marginTop: 18 }}>
              <h3>Sign this contract</h3>
              <p className="contracts-note">
                Read every line first. General template, not legal advice.
                Signing records your typed name, drawn signature and the time.
              </p>
              <div className="field">
                <label htmlFor="signer-name">Your full name</label>
                <input id="signer-name" value={name} autoComplete="name"
                  onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="field">
                <label>Your drawn signature</label>
                <SignaturePad onChange={setSignature} />
              </div>
              <label style={{ display: "flex", gap: 10, alignItems: "flex-start", minHeight: 44 }}>
                <input type="checkbox" checked={agree}
                  onChange={(e) => setAgree(e.target.checked)}
                  style={{ width: 22, height: 22, marginTop: 2 }} />
                <span>I have read this contract and I agree to it.</span>
              </label>
              <button type="button" className="btn btn-primary btn-block"
                disabled={busy || !name.trim() || !agree || !signature} onClick={sign}>
                {busy ? "Signing..." : "Sign contract"}
              </button>
            </div>
          ) : null}
          {contract.display_status === "signed" ? (
            <p className="contracts-note" style={{ marginTop: 16 }}>
              This contract is signed. Both parties keep their own copy.
              The verification code on the PDF can be checked any time,
              with no KopaBook account.
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

// Public verification. Confirms hash and signing time only, never
// the contents of the contract.
export function VerifyContractPage() {
  const initial = new URLSearchParams(window.location.search).get("code") || "";
  const [code, setCode] = useState(initial);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function check(value) {
    const use = String(value ?? code).trim();
    if (!use) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/contracts/verify?code=${encodeURIComponent(use)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) throw new Error(data.message || "Verification failed.");
      setResult(data);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => { if (initial) check(initial); }, []);

  return (
    <div className="contract-public">
      <h1 style={{ marginTop: 0 }}>Verify a signed contract</h1>
      <p className="contracts-note">
        Type the verification code printed on the signed PDF. This check
        confirms the document hash and signing time only. It never shows
        the contents of the contract, and no KopaBook account is needed.
      </p>
      <div className="field">
        <label htmlFor="verify-code">Verification code</label>
        <input id="verify-code" value={code} placeholder="KB-XXXX-XXXX-XXXX-XXXX"
          autoCapitalize="characters" autoCorrect="off"
          onChange={(e) => setCode(e.target.value)} />
      </div>
      <button type="button" className="btn btn-primary" disabled={busy || !code.trim()}
        onClick={() => check()}>
        {busy ? "Checking..." : "Check code"}
      </button>
      {error ? <div className="alert alert-error" style={{ marginTop: 16 }}>{error}</div> : null}
      {result ? (
        <div className={`alert ${result.verified ? "alert-ok" : "alert-error"}`}
          style={{ marginTop: 16 }}>
          <p style={{ margin: "0 0 6px", fontWeight: 700 }}>
            {result.verified ? "Verified signed contract" : "Not verified"}
          </p>
          <p style={{ margin: "0 0 6px" }}>{result.message}</p>
          {result.verified ? (
            <>
              <p style={{ margin: "0 0 6px" }}>Signed at: {result.signedAt} (UTC)</p>
              <p style={{ margin: 0, overflowWrap: "anywhere" }}>
                Document hash (SHA-256): {result.documentHash}
              </p>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
