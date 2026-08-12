"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { erc20Abi, formatUnits, parseUnits, type Address } from "viem";
import {
  useConnect,
  useConnection,
  useConnectors,
  useDisconnect,
  useConfig,
  useReadContracts,
  useSwitchChain,
} from "wagmi";
import { readContract, signTypedData, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { CHAIN } from "./providers";
import {
  assertQuoteIsSignable,
  BUY_TOKEN_ADDRESS,
  CHAIN_ID,
  configErrors,
  getTransaction,
  MandateError,
  requestExecute,
  requestQuote,
  SELL_TOKEN_ADDRESS,
  SETTLEMENT_ADDRESS,
  txUrl,
  type Quote,
} from "./mandate";

type Phase = "idle" | "quoting" | "quoted" | "approving" | "signing" | "submitting" | "tracking";
type TxState = "pending" | "confirmed" | "reverted" | "expired";

const BUSY: Phase[] = ["quoting", "approving", "signing", "submitting"];

function isUserRejection(e: unknown): boolean {
  const s = e instanceof Error ? `${e.name} ${e.message}` : String(e);
  return /user rejected|user denied|request rejected|\b4001\b/i.test(s);
}

function readableError(e: unknown, fallback: string): string {
  if (e instanceof MandateError) return e.message;
  if (isUserRejection(e)) return "Wallet signature rejected.";
  if (e instanceof Error) return e.message.split("\n")[0] || fallback;
  return fallback;
}

export default function TradePanel() {
  const config = useConfig();
  const { address, chainId, status: connectionStatus } = useConnection();
  const connectors = useConnectors();
  const { connect, isPending: connecting, error: connectError } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain, isPending: switching } = useSwitchChain();

  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const [amount, setAmount] = useState("");
  const [slippageBps, setSlippageBps] = useState("50");
  const [phase, setPhase] = useState<Phase>("idle");
  const [quote, setQuote] = useState<Quote | null>(null);
  /* the amount the quote was issued for — approvals must match it, not a
     sell-amount field the user edited afterwards */
  const [quotedSell, setQuotedSell] = useState<{
    base: bigint;
    display: string;
    slippageBps: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [approvalHash, setApprovalHash] = useState<`0x${string}` | null>(null);
  const [txHash, setTxHash] = useState<`0x${string}` | null>(null);
  const [txState, setTxState] = useState<TxState | null>(null);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  const missingConfig = useMemo(configErrors, []);
  const wrongChainConfig = CHAIN_ID !== CHAIN.id;
  const configured = missingConfig.length === 0 && !wrongChainConfig;

  const connected = connectionStatus === "connected" && !!address;
  const wrongChain = connected && chainId !== CHAIN.id;
  const busy = BUSY.includes(phase);

  /* token metadata + balance, read straight from the configured ERC-20s */
  const { data: meta } = useReadContracts({
    contracts: [
      { address: SELL_TOKEN_ADDRESS, abi: erc20Abi, functionName: "decimals", chainId: CHAIN.id },
      { address: SELL_TOKEN_ADDRESS, abi: erc20Abi, functionName: "symbol", chainId: CHAIN.id },
      { address: BUY_TOKEN_ADDRESS, abi: erc20Abi, functionName: "decimals", chainId: CHAIN.id },
      { address: BUY_TOKEN_ADDRESS, abi: erc20Abi, functionName: "symbol", chainId: CHAIN.id },
    ],
    query: { enabled: configured },
  });
  const sellDecimals = meta?.[0]?.result as number | undefined;
  const sellSymbol = (meta?.[1]?.result as string | undefined) ?? "sell token";
  const buyDecimals = meta?.[2]?.result as number | undefined;
  const buySymbol = (meta?.[3]?.result as string | undefined) ?? "buy token";

  const { data: balanceData, refetch: refetchBalance } = useReadContracts({
    contracts: [
      {
        address: SELL_TOKEN_ADDRESS,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [(address ?? "0x") as Address],
        chainId: CHAIN.id,
      },
    ],
    query: { enabled: configured && connected },
  });
  const balance = balanceData?.[0]?.result as bigint | undefined;

  /* quote countdown */
  useEffect(() => {
    if (!quote) return;
    const t = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, [quote]);
  const secondsLeft = quote ? quote.expiresAt - nowSec : 0;
  const quoteExpired = !!quote && secondsLeft <= 0;

  /* transaction polling */
  useEffect(() => {
    if (!txHash || (txState && txState !== "pending")) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await getTransaction(txHash);
        if (cancelled) return;
        setTxState(
          res.status === "confirmed" || res.status === "reverted" || res.status === "expired"
            ? res.status
            : "pending",
        );
        if (res.status === "confirmed") void refetchBalance();
      } catch (e) {
        if (!cancelled) setNotice(readableError(e, "Could not read transaction status."));
      }
    };
    void poll();
    const t = setInterval(poll, 4000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [txHash, txState, refetchBalance]);

  const resetRun = () => {
    setError(null);
    setNotice(null);
    setTxHash(null);
    setTxState(null);
    setApprovalHash(null);
  };

  const sellAmountBase = useMemo(() => {
    if (sellDecimals === undefined || !amount.trim()) return null;
    try {
      const v = parseUnits(amount.trim(), sellDecimals);
      return v > 0n ? v : null;
    } catch {
      return null;
    }
  }, [amount, sellDecimals]);

  const slippageValid = /^\d+$/.test(slippageBps) && +slippageBps > 0 && +slippageBps <= 1000;

  const onQuote = useCallback(async () => {
    if (busy) return;
    resetRun();
    setQuote(null);
    setQuotedSell(null);
    if (!connected || !address) return setError("Connect a wallet first.");
    if (wrongChain) return setError(`Switch to ${CHAIN.name} before requesting a quote.`);
    if (!sellAmountBase) return setError("Enter a sell amount greater than zero.");
    if (balance !== undefined && sellAmountBase > balance) {
      return setError(`Sell amount exceeds your ${sellSymbol} balance.`);
    }
    if (!slippageValid) return setError("Max slippage must be between 1 and 1000 bps.");

    setPhase("quoting");
    try {
      const q = await requestQuote({
        signer: address,
        sellToken: SELL_TOKEN_ADDRESS,
        buyToken: BUY_TOKEN_ADDRESS,
        sellAmount: sellAmountBase.toString(),
        maxSlippageBps: Number(slippageBps),
      });
      assertQuoteIsSignable(q);
      setQuote(q);
      setQuotedSell({
        base: sellAmountBase,
        display: amount.trim(),
        slippageBps: Number(slippageBps),
      });
      setNowSec(Math.floor(Date.now() / 1000));
      setPhase("quoted");
    } catch (e) {
      setPhase("idle");
      setError(readableError(e, "Could not get a quote."));
    }
  }, [
    address,
    balance,
    busy,
    connected,
    sellAmountBase,
    sellSymbol,
    slippageBps,
    slippageValid,
    wrongChain,
  ]);

  const onExecute = useCallback(async () => {
    if (busy || !quote || !quotedSell || !address) return;
    if (quoteExpired) return setError("Quote expired. Request a new quote.");
    setError(null);
    setNotice(null);

    /* 1. allowance — approve the exact amount the intent needs, no more */
    try {
      setPhase("approving");
      const allowance = await readContract(config, {
        address: SELL_TOKEN_ADDRESS,
        abi: erc20Abi,
        functionName: "allowance",
        args: [address, SETTLEMENT_ADDRESS],
        chainId: CHAIN.id,
      });
      if (allowance < quotedSell.base) {
        const hash = await writeContract(config, {
          address: SELL_TOKEN_ADDRESS,
          abi: erc20Abi,
          functionName: "approve",
          args: [SETTLEMENT_ADDRESS, quotedSell.base],
          chainId: CHAIN.id,
        });
        setApprovalHash(hash);
        const receipt = await waitForTransactionReceipt(config, { hash, chainId: CHAIN.id });
        if (receipt.status !== "success") throw new Error("Approval transaction reverted.");
      }
    } catch (e) {
      setPhase("quoted");
      return setError(
        isUserRejection(e) ? "Approval rejected in wallet." : readableError(e, "Approval failed."),
      );
    }

    /* 2. sign the exact EIP-712 intent the API returned */
    let signature: `0x${string}`;
    try {
      setPhase("signing");
      if (Math.floor(Date.now() / 1000) >= quote.expiresAt) throw new MandateError("quote_expired", "Quote expired before signing. Request a new quote.");
      // The intent is typed data the API produced at runtime, so it cannot be
      // statically typed here; it is validated by assertQuoteIsSignable first.
      signature = await signTypedData(config, {
        account: address,
        domain: quote.intent.domain,
        types: quote.intent.types,
        primaryType: quote.intent.primaryType,
        message: quote.intent.message,
      } as unknown as Parameters<typeof signTypedData>[1]);
    } catch (e) {
      setPhase("quoted");
      return setError(readableError(e, "Signing failed."));
    }

    /* 3. relay to the Mandate API and track the real transaction */
    try {
      setPhase("submitting");
      const res = await requestExecute({ quoteId: quote.quoteId, intent: quote.intent, signature });
      if (!/^0x[0-9a-fA-F]{64}$/.test(res.txHash)) {
        throw new MandateError("bad_response", "API did not return a transaction hash.");
      }
      setTxHash(res.txHash);
      setTxState("pending");
      setPhase("tracking");
    } catch (e) {
      setPhase("quoted");
      setError(readableError(e, "Submission failed."));
    }
  }, [address, busy, config, quote, quoteExpired, quotedSell]);

  /* ── render ─────────────────────────────────────────────────────────── */

  const fmt = (v: string, decimals: number | undefined, symbol: string) =>
    decimals === undefined ? `${v} (base units)` : `${formatUnits(BigInt(v), decimals)} ${symbol}`;

  const short = (v: string) => `${v.slice(0, 10)}…${v.slice(-8)}`;

  return (
    <div className="wrap">
      <section className="section" id="execute">
        <div className="sec-head">
          <span className="kicker">Base Sepolia alpha</span>
          <h2 className="sec-title">
            Sign a limit intent. Mandate <em>relays</em> it.
          </h2>
          <p className="sec-lede">
            One configured pair, one configured venue, exact-input limit trades only. You approve the
            token and sign an EIP-712 intent in your own wallet; Mandate obtains a solver route and
            relays settlement. Mandate never asks for and never handles private keys.
          </p>
        </div>

        <div className="sim">
          {/* ── build ── */}
          <div className="sim-build">
            <p className="sim-h">
              <span className="i">Limit intent</span>
            </p>

            {!mounted ? (
              <p className="mono" style={{ color: "var(--mut)", fontSize: 12 }}>
                Loading wallet…
              </p>
            ) : !configured ? (
              <div className="mand-alert mand-alert-bad">
                <b>Not configured.</b>
                {wrongChainConfig && (
                  <span>
                    {" "}
                    This build supports {CHAIN.name} (chain {CHAIN.id}) only; NEXT_PUBLIC_CHAIN_ID is{" "}
                    {CHAIN_ID}.
                  </span>
                )}
                {missingConfig.length > 0 && <span> Missing: {missingConfig.join(", ")}.</span>}
              </div>
            ) : (
              <>
                <div className="fld">
                  <span>Wallet</span>
                  {connected ? (
                    <div className="mand-wallet">
                      <span className="mono">{short(address!)}</span>
                      <button type="button" className="chip" onClick={() => disconnect()}>
                        Disconnect
                      </button>
                    </div>
                  ) : (
                    <div className="chips">
                      {connectors.length === 0 && (
                        <span className="mono" style={{ color: "var(--mut)", fontSize: 12 }}>
                          No wallet connector available.
                        </span>
                      )}
                      {connectors.map((c) => (
                        <button
                          key={c.uid}
                          type="button"
                          className="chip"
                          disabled={connecting}
                          onClick={() => connect({ connector: c })}
                        >
                          {connecting ? "Connecting…" : c.name}
                        </button>
                      ))}
                    </div>
                  )}
                  {connectError && (
                    <p className="mand-err">{readableError(connectError, "Connection failed.")}</p>
                  )}
                </div>

                {wrongChain && (
                  <div className="mand-alert mand-alert-bad">
                    <b>Wrong network.</b> This alpha only runs on {CHAIN.name}.{" "}
                    <button
                      type="button"
                      className="chip"
                      disabled={switching}
                      onClick={() => switchChain({ chainId: CHAIN.id })}
                    >
                      {switching ? "Switching…" : `Switch to ${CHAIN.name}`}
                    </button>
                  </div>
                )}

                <div className="fld">
                  <span>Sell — fixed pair</span>
                  <div className="mand-token">
                    <input
                      className="mand-input"
                      inputMode="decimal"
                      placeholder="0.0"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      aria-label={`Amount of ${sellSymbol} to sell`}
                    />
                    <span className="mono">{sellSymbol}</span>
                  </div>
                  <p className="mand-sub mono">
                    {SELL_TOKEN_ADDRESS}
                    {balance !== undefined && sellDecimals !== undefined && (
                      <> · balance {formatUnits(balance, sellDecimals)}</>
                    )}
                  </p>
                </div>

                <div className="fld">
                  <span>Buy</span>
                  <div className="mand-token">
                    <span className="mono">{buySymbol}</span>
                  </div>
                  <p className="mand-sub mono">{BUY_TOKEN_ADDRESS}</p>
                </div>

                <div className="fld">
                  <span>Max slippage (bps)</span>
                  <div className="mand-token">
                    <input
                      className="mand-input"
                      inputMode="numeric"
                      value={slippageBps}
                      onChange={(e) => setSlippageBps(e.target.value)}
                      aria-label="Maximum slippage in basis points"
                    />
                    <span className="mono">
                      {slippageValid ? `${(Number(slippageBps) / 100).toFixed(2)}%` : "—"}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  className="sim-run-btn"
                  onClick={() => void onQuote()}
                  disabled={busy || !connected || wrongChain}
                >
                  {phase === "quoting" ? "Requesting quote…" : "Get quote"}
                  <span className="k">POST /v1/quote</span>
                </button>
                {error && <p className="mand-err">{error}</p>}
              </>
            )}
          </div>

          {/* ── run ── */}
          <div className="sim-run" id="sim-run">
            {!quote && !txHash ? (
              <div className="sim-idle">
                <span className="big">No quote requested</span>
                <span>Enter a sell amount and request a quote.</span>
                <span>Nothing is signed or submitted until you approve it in your wallet.</span>
              </div>
            ) : (
              <div className="pipe">
                {quote && (
                  <>
                    <div className={`pstep ${phase === "quoted" || txHash ? "on done" : "on"}`}>
                      <div className="marker">01</div>
                      <div>
                        <div className="lbl">Quote</div>
                        <div className="name">Solver route</div>
                        <div className="det">
                          venue/router {short(quote.router)} · quote {quote.quoteId}
                        </div>
                      </div>
                      <div className="num">{quoteExpired ? "expired" : `${secondsLeft}s`}</div>
                    </div>

                    <div className="receipt show" style={{ marginTop: 18 }}>
                      <div className="rh">Constraints — review before signing</div>
                      <div className="receipt-grid">
                        <div>
                          <div className="r-k">You sell</div>
                          <div className="r-v">
                            {quotedSell?.display} {sellSymbol}
                          </div>
                        </div>
                        <div>
                          <div className="r-k">Expected output</div>
                          <div className="r-v">
                            {fmt(quote.expectedBuyAmount, buyDecimals, buySymbol)}
                          </div>
                        </div>
                        <div>
                          <div className="r-k">Minimum output</div>
                          <div className="r-v">{fmt(quote.minBuyAmount, buyDecimals, buySymbol)}</div>
                        </div>
                        <div>
                          <div className="r-k">Max slippage</div>
                          <div className="r-v">{quotedSell?.slippageBps} bps</div>
                        </div>
                        <div>
                          <div className="r-k">Venue / router</div>
                          <div className="r-v">{quote.router}</div>
                        </div>
                        <div>
                          <div className="r-k">Settlement</div>
                          <div className="r-v">{quote.settlement}</div>
                        </div>
                        <div>
                          <div className="r-k">Chain</div>
                          <div className="r-v">
                            {CHAIN.name} · {quote.chainId}
                          </div>
                        </div>
                        <div>
                          <div className="r-k">Quote expires</div>
                          <div className="r-v">
                            {new Date(quote.expiresAt * 1000).toISOString().replace(".000Z", "Z")}
                          </div>
                        </div>
                      </div>
                    </div>

                    {quoteExpired ? (
                      <div className="mand-alert mand-alert-bad" style={{ marginTop: 16 }}>
                        <b>Quote expired.</b> Request a new quote before signing.
                      </div>
                    ) : (
                      !txHash && (
                        <button
                          type="button"
                          className="sim-run-btn"
                          style={{ marginTop: 16 }}
                          onClick={() => void onExecute()}
                          disabled={busy}
                        >
                          {phase === "approving"
                            ? "Checking allowance…"
                            : phase === "signing"
                              ? "Waiting for signature…"
                              : phase === "submitting"
                                ? "Relaying…"
                                : "Approve, sign & submit"}
                          <span className="k">EIP-712 · POST /v1/execute</span>
                        </button>
                      )
                    )}

                    {approvalHash && (
                      <p className="mand-sub mono" style={{ color: "var(--ink-mut)" }}>
                        Approval tx{" "}
                        <a href={txUrl(approvalHash)} target="_blank" rel="noopener noreferrer">
                          {short(approvalHash)}
                        </a>
                      </p>
                    )}
                  </>
                )}

                {txHash && (
                  <div className="receipt show" style={{ marginTop: 18 }}>
                    <div className="rh">
                      {txState === "confirmed"
                        ? "Confirmed on-chain"
                        : txState === "reverted"
                          ? "Reverted"
                          : txState === "expired"
                            ? "Expired before inclusion"
                            : "Pending — submitted, awaiting inclusion"}
                    </div>
                    <div className="receipt-grid">
                      <div>
                        <div className="r-k">Transaction</div>
                        <div className="r-v">
                          <a href={txUrl(txHash)} target="_blank" rel="noopener noreferrer">
                            {txHash}
                          </a>
                        </div>
                      </div>
                      <div>
                        <div className="r-k">Status</div>
                        <div className="r-v">{txState ?? "pending"}</div>
                      </div>
                    </div>
                  </div>
                )}

                {notice && <p className="mand-err">{notice}</p>}
                {error && <p className="mand-err">{error}</p>}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
