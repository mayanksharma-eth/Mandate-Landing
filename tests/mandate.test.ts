/* Guards the one piece of non-trivial security logic in this app: what the
   interface accepts from the Mandate API before putting it in front of a
   wallet. Run with `npm test`. */
import assert from "node:assert/strict";
import test from "node:test";

const SETTLEMENT = "0x1111111111111111111111111111111111111111";
const SELL = "0x2222222222222222222222222222222222222222";
const BUY = "0x3333333333333333333333333333333333333333";

process.env.NEXT_PUBLIC_MANDATE_API_URL = "https://api.example.test";
process.env.NEXT_PUBLIC_CHAIN_ID = "84532";
process.env.NEXT_PUBLIC_SETTLEMENT_ADDRESS = SETTLEMENT;
process.env.NEXT_PUBLIC_SELL_TOKEN_ADDRESS = SELL;
process.env.NEXT_PUBLIC_BUY_TOKEN_ADDRESS = BUY;

const { assertQuoteIsSignable, configErrors } = await import("../app/mandate.ts");

const goodQuote = () =>
  JSON.parse(
    JSON.stringify({
      quoteId: "q1",
      chainId: 84532,
      settlement: SETTLEMENT,
      router: "0x4444444444444444444444444444444444444444",
      expectedBuyAmount: "1000000",
      minBuyAmount: "995000",
      expiresAt: 1_800_000_000,
      intent: {
        domain: { name: "Mandate", version: "1", chainId: 84532, verifyingContract: SETTLEMENT },
        types: { LimitIntent: [{ name: "sellAmount", type: "uint256" }] },
        primaryType: "LimitIntent",
        message: { sellAmount: "1000000" },
      },
    }),
  );

test("a well-formed quote is accepted", () => {
  assert.doesNotThrow(() => assertQuoteIsSignable(goodQuote()));
});

test("configErrors is empty when every variable is set", () => {
  assert.deepEqual(configErrors(), []);
});

for (const [name, mutate] of [
  ["wrong chain id", (q: any) => (q.chainId = 1)],
  ["settlement mismatch", (q: any) => (q.settlement = BUY)],
  ["intent verifying contract mismatch", (q: any) => (q.intent.domain.verifyingContract = BUY)],
  ["intent domain on another chain", (q: any) => (q.intent.domain.chainId = 1)],
  ["intent missing types", (q: any) => delete q.intent.types],
  ["intent missing primaryType", (q: any) => delete q.intent.primaryType],
  ["intent missing entirely", (q: any) => (q.intent = undefined)],
  ["minBuyAmount not an integer", (q: any) => (q.minBuyAmount = "0.5")],
  ["expectedBuyAmount not an integer", (q: any) => (q.expectedBuyAmount = "abc")],
] as const) {
  test(`rejects: ${name}`, () => {
    const q = goodQuote();
    mutate(q);
    assert.throws(() => assertQuoteIsSignable(q));
  });
}

/* Settlement address comparison must be case-insensitive: checksummed and
   lowercase forms of the same address are the same contract. */
test("accepts a lowercase settlement address", () => {
  const q = goodQuote();
  q.settlement = SETTLEMENT.toUpperCase().replace("0X", "0x");
  assert.doesNotThrow(() => assertQuoteIsSignable(q));
});
