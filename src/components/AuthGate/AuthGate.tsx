import { useState, useEffect, useRef } from "react";
import { TOTP, Secret } from "otpauth";
import "./AuthGate.css";

const TOTP_SECRET = "U2VG6AAWYWYRVXU32O3LNZREFSHRCXHV";

const totp = new TOTP({
  issuer: "Buildup Terminal",
  label: "Buildup Terminal",
  algorithm: "SHA1",
  digits: 6,
  period: 30,
  secret: Secret.fromBase32(TOTP_SECRET),
});

interface Props { children: React.ReactNode; }

export function AuthGate({ children }: Props) {
  const [authenticated, setAuthenticated] = useState(false);
  const [digits, setDigits] = useState("");
  const [error, setError] = useState("");
  const [shake, setShake] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setTimeout(() => inputRef.current?.focus(), 80);
  }, []);

  function handleInput(val: string) {
    const clean = val.replace(/\D/g, "").slice(0, 6);
    setDigits(clean);
    setError("");
    if (clean.length === 6) verify(clean);
  }

  function verify(code: string) {
    const delta = totp.validate({ token: code, window: 1 });
    if (delta !== null) {
      setAuthenticated(true);
    } else {
      setError("Invalid code — try again");
      setShake(true);
      setDigits("");
      setTimeout(() => { setShake(false); inputRef.current?.focus(); }, 600);
    }
  }

  if (authenticated) return <>{children}</>;

  return (
    <div className="ag-overlay">
      <div className={`ag-card ${shake ? "ag-shake" : ""}`}>
        <div className="ag-logo">Buildup Terminal</div>
        <div className="ag-title">Enter authenticator code</div>
        <div className="ag-sub">Open Google Authenticator and enter the 6-digit code for Buildup Terminal</div>

        <div className="ag-digits-row" onClick={() => inputRef.current?.focus()}>
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className={`ag-digit${digits.length === i ? " ag-digit-cursor" : ""}${digits[i] ? " ag-digit-filled" : ""}`}
            >
              {digits[i] ?? ""}
            </div>
          ))}
          <input
            ref={inputRef}
            className="ag-hidden"
            value={digits}
            onChange={(e) => handleInput(e.target.value)}
            inputMode="numeric"
            maxLength={6}
            autoFocus
          />
        </div>

        {error && <div className="ag-error">{error}</div>}
      </div>
    </div>
  );
}
