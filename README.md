# Mandate — Base Sepolia alpha

Front end for **Mandate**, a non-custodial execution layer. This build is an
**experimental Base Sepolia alpha. Testnet assets only. One pair and venue are
currently supported.**

What it does:

- connects a wallet (injected / EIP-6963 wallets, plus WalletConnect when a
  project id is configured) and enforces Base Sepolia
- takes an exact sell amount and a maximum slippage for one configured pair
- requests a quote from the Mandate API, and shows expected output, minimum
  output, venue/router, settlement contract and expiry before anything is signed
- reads the ERC-20 allowance and, when short, asks for an approval of exactly
  the sell amount (never unlimited)
- has the wallet sign the exact EIP-712 intent the API returned, relays it, and
  polls the transaction until it is confirmed, reverted or expired

What it does **not** do: rebalancing, portfolio management, autonomous agents,
multiple solvers, private/MEV-protected relaying, on-chain intent cancellation,
mainnet or any other chain. Private keys are never requested or handled.

## Built with

- [Next.js 15](https://nextjs.org/) and the App Router, [React 19](https://react.dev/), TypeScript
- [Wagmi](https://wagmi.sh/) + [Viem](https://viem.sh/) + WalletConnect
- [Three.js](https://threejs.org/) and [Framer Motion](https://motion.dev/) for the hero visuals

## Environment

Copy `.env.example` to `.env.local` and fill it in. Every value is public and
shipped to the browser; no secrets belong here.

| Variable | Required | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_MANDATE_API_URL` | yes | Base URL of the Mandate API |
| `NEXT_PUBLIC_CHAIN_ID` | yes | Must be `84532` (Base Sepolia) |
| `NEXT_PUBLIC_SETTLEMENT_ADDRESS` | yes | Settlement contract; approvals and the EIP-712 verifying contract are checked against it |
| `NEXT_PUBLIC_SELL_TOKEN_ADDRESS` | yes | ERC-20 sold |
| `NEXT_PUBLIC_BUY_TOKEN_ADDRESS` | yes | ERC-20 bought |
| `NEXT_PUBLIC_EXPLORER_URL` | yes | Block explorer, default `https://sepolia.basescan.org` |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | no | Enables the WalletConnect connector when set |
| `NEXT_PUBLIC_ACCESS_ENDPOINT` | no | `POST {"email"}` endpoint for invite requests. Unset ⇒ the access form is labelled unavailable rather than faking success |

With anything required missing or invalid, the trade panel says so and refuses
to run instead of failing silently.

## API contract

```text
POST /v1/quote              → { quoteId, chainId, settlement, router,
                                expectedBuyAmount, minBuyAmount, expiresAt, intent }
POST /v1/execute            → { txHash, status }
GET  /v1/transactions/:hash → { hash, status }
```

`intent` must be a complete EIP-712 payload — `{ domain, types, primaryType,
message }` — because the wallet signs it verbatim. Before signing, the
interface rejects any quote whose `chainId`, `settlement`, `intent.domain.chainId`
or `intent.domain.verifyingContract` does not match the configured values, and
any amount that is not a base-unit integer.

`GET /v1/transactions/:hash` should report `pending`, `confirmed`, `reverted` or
`expired`; anything else is treated as still pending.

## Run locally

Requirements: Node.js 22 or newer and npm.

```bash
npm ci
cp .env.example .env.local   # then fill it in
npm run dev
```

## Commands

```bash
npm run dev        # development server
npm run typecheck  # tsc --noEmit
npm test           # node:test — quote/intent validation
npm run build      # production build
npm run start      # serve the production build
```

## Project structure

```text
app/
├── access.tsx      # invite-request form (endpoint-backed or labelled unavailable)
├── fx.tsx          # hero visual effects
├── landing.html    # marketing markup, styles and scroll interactions
├── layout.tsx      # root layout, metadata, providers
├── mandate.ts      # env config, API client, quote/intent validation
├── page.tsx        # splices React islands into landing.html at slot comments
├── providers.tsx   # wagmi + react-query providers, Base Sepolia config
└── trade.tsx       # wallet, quote, approve, sign, relay, status tracking
tests/
└── mandate.test.ts # validation of API-supplied quotes and intents
```

## License

All rights reserved.
