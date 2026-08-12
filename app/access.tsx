"use client";

import { useState } from "react";
import { ACCESS_ENDPOINT } from "./mandate";

type State = "idle" | "sending" | "stored" | "error";

/** Invite request form. It only reports success when the configured endpoint
 *  actually accepted and stored the request. With no endpoint configured it
 *  says so rather than faking a confirmation. */
export default function AccessForm() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<State>("idle");
  const [error, setError] = useState<string | null>(null);

  const enabled = ACCESS_ENDPOINT.length > 0;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (state === "sending" || !enabled) return;
    setError(null);
    setState("sending");
    try {
      const res = await fetch(ACCESS_ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (!res.ok) throw new Error(`Request failed (${res.status}).`);
      setState("stored");
    } catch (err) {
      setState("error");
      setError(err instanceof Error ? err.message : "Request failed.");
    }
  }

  return (
    <section className="close" id="access">
      <div className="wrap">
        <h3>
          <span className="line">You decide.</span>
          <span className="line">You authorize.</span>
          <span className="line">
            Mandate <span className="g">relays</span>.
          </span>
        </h3>
        <p className="sub">
          Mandate is an invite-only alpha on Base Sepolia with strict per-transaction limits. Testnet
          assets only. Request an invite and we will get back to you.
        </p>

        {enabled ? (
          <form className="access" onSubmit={submit}>
            <input
              type="email"
              required
              placeholder="you@example.com"
              value={email}
              onChange={(ev) => setEmail(ev.target.value)}
              disabled={state === "sending" || state === "stored"}
              aria-label="Email address"
            />
            <button type="submit" disabled={state === "sending" || state === "stored"}>
              {state === "sending" ? "Sending…" : state === "stored" ? "Request stored" : "Request access"}
            </button>
          </form>
        ) : (
          <div className="access">
            <p className="mand-sub mono">
              Access requests are unavailable — no request endpoint is configured
              (NEXT_PUBLIC_ACCESS_ENDPOINT).
            </p>
          </div>
        )}

        {state === "stored" && (
          <p className="mand-sub mono">Stored. We will contact you if a slot opens.</p>
        )}
        {state === "error" && <p className="mand-err">Not stored — {error}</p>}

        <div className="close-foot">
          <span>Non-custodial</span>
          <span>EIP-712 signed intents</span>
          <span>Base Sepolia testnet</span>
          <span>One pair · one venue</span>
        </div>
      </div>
    </section>
  );
}
