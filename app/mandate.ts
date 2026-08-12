import { isAddress, type Address } from "viem";

/* ── configuration ─────────────────────────────────────────────────────────
   Everything below comes from NEXT_PUBLIC_* environment variables. No
   addresses, URLs or keys are hardcoded. Reads must be literal member
   expressions so Next.js can inline them at build time. */

const trimSlash = (v: string) => v.replace(/\/+$/, "");

export const API_URL = trimSlash(process.env.NEXT_PUBLIC_MANDATE_API_URL ?? "");
export const CHAIN_ID = Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? "84532");
export const SETTLEMENT_ADDRESS = (process.env.NEXT_PUBLIC_SETTLEMENT_ADDRESS ?? "") as Address;
export const SELL_TOKEN_ADDRESS = (process.env.NEXT_PUBLIC_SELL_TOKEN_ADDRESS ?? "") as Address;
export const BUY_TOKEN_ADDRESS = (process.env.NEXT_PUBLIC_BUY_TOKEN_ADDRESS ?? "") as Address;
export const EXPLORER_URL = trimSlash(
  process.env.NEXT_PUBLIC_EXPLORER_URL ?? "https://sepolia.basescan.org",
);
export const WALLETCONNECT_PROJECT_ID = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID ?? "";
/* Optional. When unset the access form is labelled unavailable rather than
   pretending a request was stored. */
export const ACCESS_ENDPOINT = trimSlash(process.env.NEXT_PUBLIC_ACCESS_ENDPOINT ?? "");

/** Missing/invalid configuration, reported in the UI instead of failing silently. */
export function configErrors(): string[] {
  const out: string[] = [];
  if (!API_URL) out.push("NEXT_PUBLIC_MANDATE_API_URL");
  if (!Number.isInteger(CHAIN_ID) || CHAIN_ID <= 0) out.push("NEXT_PUBLIC_CHAIN_ID");
  if (!isAddress(SETTLEMENT_ADDRESS)) out.push("NEXT_PUBLIC_SETTLEMENT_ADDRESS");
  if (!isAddress(SELL_TOKEN_ADDRESS)) out.push("NEXT_PUBLIC_SELL_TOKEN_ADDRESS");
  if (!isAddress(BUY_TOKEN_ADDRESS)) out.push("NEXT_PUBLIC_BUY_TOKEN_ADDRESS");
  return out;
}

export const txUrl = (hash: string) => `${EXPLORER_URL}/tx/${hash}`;

/* ── API types ───────────────────────────────────────────────────────────── */

/** The quote's `intent` must be a complete EIP-712 payload the wallet can sign. */
export type TypedIntent = {
  domain: {
    name?: string;
    version?: string;
    chainId: number;
    verifyingContract: Address;
    salt?: `0x${string}`;
  };
  types: Record<string, readonly { name: string; type: string }[]>;
  primaryType: string;
  message: Record<string, unknown>;
};

export type Quote = {
  quoteId: string;
  chainId: number;
  settlement: Address;
  router: Address;
  expectedBuyAmount: string;
  minBuyAmount: string;
  /** Unix seconds. */
  expiresAt: number;
  intent: TypedIntent;
};

export type ExecuteResult = { txHash: `0x${string}`; status: string };

export type TxStatus = {
  hash: `0x${string}`;
  /** Server-reported lifecycle state. Anything unknown is treated as pending. */
  status: "pending" | "submitted" | "confirmed" | "reverted" | "expired" | string;
  blockNumber?: number;
};

/* ── errors ──────────────────────────────────────────────────────────────── */

export type FailureKind =
  | "api_unavailable"
  | "solver_unavailable"
  | "quote_expired"
  | "bad_response"
  | "request_failed";

export class MandateError extends Error {
  kind: FailureKind;
  constructor(kind: FailureKind, message: string) {
    super(message);
    this.kind = kind;
    this.name = "MandateError";
  }
}

/* ── client ──────────────────────────────────────────────────────────────── */

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  if (!API_URL) {
    throw new MandateError("api_unavailable", "Mandate API URL is not configured.");
  }
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    });
  } catch {
    throw new MandateError("api_unavailable", "Mandate API is unreachable.");
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    let detail = body.slice(0, 300);
    try {
      const parsed = JSON.parse(body) as { error?: string; message?: string };
      detail = parsed.error ?? parsed.message ?? detail;
    } catch {
      /* non-JSON error body — use the raw text */
    }
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new MandateError(
        "solver_unavailable",
        detail || "No solver route available for this pair right now.",
      );
    }
    if (res.status === 409 || res.status === 410) {
      throw new MandateError("quote_expired", detail || "Quote expired. Request a new one.");
    }
    throw new MandateError("request_failed", detail || `Request failed (${res.status}).`);
  }

  try {
    return (await res.json()) as T;
  } catch {
    throw new MandateError("bad_response", "Mandate API returned a malformed response.");
  }
}

export function requestQuote(body: {
  signer: Address;
  sellToken: Address;
  buyToken: Address;
  sellAmount: string;
  maxSlippageBps: number;
}) {
  return call<Quote>("/v1/quote", { method: "POST", body: JSON.stringify(body) });
}

export function requestExecute(body: {
  quoteId: string;
  intent: TypedIntent;
  signature: `0x${string}`;
}) {
  return call<ExecuteResult>("/v1/execute", { method: "POST", body: JSON.stringify(body) });
}

export function getTransaction(hash: string) {
  return call<TxStatus>(`/v1/transactions/${hash}`);
}

/* ── validation at the trust boundary ────────────────────────────────────── */

/** Rejects a quote that does not match the configured chain and settlement
 *  contract, or whose intent is not signable EIP-712 typed data. Runs before
 *  anything is put in front of the user's wallet. */
export function assertQuoteIsSignable(quote: Quote): asserts quote is Quote {
  const fail = (m: string) => {
    throw new MandateError("bad_response", m);
  };
  if (quote.chainId !== CHAIN_ID) fail(`Quote is for chain ${quote.chainId}, expected ${CHAIN_ID}.`);
  if (quote.settlement?.toLowerCase() !== SETTLEMENT_ADDRESS.toLowerCase()) {
    fail("Quote settlement contract does not match the configured settlement address.");
  }
  const intent = quote.intent;
  if (!intent || typeof intent !== "object") fail("Quote is missing an EIP-712 intent.");
  if (!intent.domain || !intent.types || !intent.primaryType || !intent.message) {
    fail("Quote intent is not a complete EIP-712 payload (domain, types, primaryType, message).");
  }
  if (intent.domain.chainId !== CHAIN_ID) fail("Intent domain is for a different chain.");
  if (intent.domain.verifyingContract?.toLowerCase() !== SETTLEMENT_ADDRESS.toLowerCase()) {
    fail("Intent verifying contract does not match the configured settlement address.");
  }
  if (!/^\d+$/.test(quote.minBuyAmount)) fail("Quote minBuyAmount is not a base-unit integer.");
  if (!/^\d+$/.test(quote.expectedBuyAmount)) {
    fail("Quote expectedBuyAmount is not a base-unit integer.");
  }
}
