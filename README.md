# SealedQuote Tender — confidential procurement, Vickrey pricing

BNB Privacy Hackathon · Zama track (Confidential Onchain Finance) · BSC testnet

Public tenders leak every vendor's price to every competitor. Losing bids
become free market intelligence, vendors pad quotes, and the buyer overpays.
**SealedQuote Tender** runs the whole procurement on FHE ciphertexts with
the Zama Protocol: vendors submit encrypted quotes, the contract ranks them
without ever decrypting, and at the end only two facts become public — who
won, and the Vickrey price (the second-lowest quote) they pay. Every losing
quote stays encrypted forever. Not even the buyer can read it.

## How it works

1. **Buyer opens a tender** — title, deadline, and a public ceiling
   (maximum acceptable price).
2. **Vendors submit encrypted quotes** (`externalEuint64` + input proof,
   encrypted in the browser with `@zama-fhe/sdk`). One quote per address.
   Inside the FHE domain each quote is floored at 1 and clamped to the
   ceiling, so out-of-range input cannot break the auction invariant.
3. **Ranking on ciphertexts** — the contract keeps `lowest`, `second`
   (euint64) and `lowestIdx` (euint32) updated incrementally with
   `FHE.lt` + `FHE.select`. Ties keep the earliest vendor. No decryption
   happens during bidding; BscScan shows only handles.
4. **Close** — after the deadline anyone can close. Only `lowestIdx` and
   `second` are made publicly decryptable.
5. **Finalize** — the relayer public-decrypts those two handles; anyone
   submits the result and the contract verifies KMS signatures on-chain
   (`FHE.checkSignatures`) before publishing winner + Vickrey price.
6. **Vendor self-check** — each vendor holds an ACL grant on its own quote
   and can user-decrypt it at any time (EIP-712). Nobody else can — the
   demo shows a competitor's decrypt attempt failing.

With fewer than two vendors the winner pays the ceiling.

## Why Vickrey, why this is not the BlindAuction example

Zama's official BlindAuction is a first-price, highest-bid auction where
the winner pays its own bid via ERC-7984 transfer. SealedQuote Tender is
the procurement mirror image:

- **Reverse direction** — lowest quote wins, like real supplier tenders.
- **Second-price (Vickrey)** — the winner pays the second-lowest quote,
  which makes honest quoting the dominant strategy and gives the public a
  fairness proof (the price) without exposing any losing quote.
- **Ceiling + clamp** — budget enforcement inside FHE; quotes above the
  ceiling are clamped, never revealed.
- **No token transfer** — the award is publication of winner + price,
  matching off-chain procurement where payment settles via invoice.
- **Losing quotes are never decrypted by anyone**, including the buyer —
  the confidentiality property that makes vendors quote honestly.

## Stack

- Contract: `contracts/SealedQuoteTender.sol` (~200 lines),
  `@fhevm/solidity@0.14.9` (`ZamaBscConfig`), Solidity 0.8.28, Cancun.
- Frontend: static app, `@zama-fhe/sdk@3.9.2` `web()` relayer, `bscTestnet`
  preset (chain 97, relayer `https://relayer.testnet.zama.org`).
- Deployed on BSC testnet: `0x713837dffe220Fc5CCC66EbA4891C7e766cCbb50`
  ([BscScan testnet](https://testnet.bscscan.com/address/0x713837dffe220Fc5CCC66EbA4891C7e766cCbb50))

`submitQuote` costs ≈829k HCU (4.1% of the 20M HCU/tx limit on BSC testnet),
so ranking stays cheap as vendor count grows — cost per quote is constant,
independent of how many vendors already quoted.

## Run locally

```bash
npm install
node scripts/compile.mjs      # solc-js -> artifacts/
node scripts/test-logic.mjs   # plaintext mirror of the ranking invariant
node scripts/deploy.mjs       # deploy to BSC testnet (needs tBNB)
node scripts/smoke.mjs        # full E2E: 3 quotes -> close -> finalize
```

## Honest limits

- Quotes are self-reported inputs: FHE guarantees confidentiality and
  correct ranking, not that a vendor can deliver at its quoted price.
  Award still needs off-chain contracting.
- One quote per address; Sybil resistance is out of scope (a buyer would
  gate vendor addresses in production).
- Prices are `euint64` units chosen by the buyer (e.g. cents).
