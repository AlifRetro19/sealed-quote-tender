// Mirror of the on-chain FHE invariant (plaintext): lowest/second/lowestIdx
// updated incrementally with ceiling clamp + zero floor + strict lt.
// Validates the algorithm the ciphertext circuit implements.
import assert from "node:assert";

function runTender(ceiling, quotes) {
  let lowest = ceiling, second = ceiling, lowestIdx = 0;
  quotes.forEach((raw, idx) => {
    let q = Math.max(raw, 1);
    q = Math.min(q, ceiling);
    const isNewLowest = q < lowest;
    second = isNewLowest ? lowest : Math.min(second, q);
    lowest = isNewLowest ? q : lowest;
    lowestIdx = isNewLowest ? idx : lowestIdx;
  });
  return { winnerIdx: lowestIdx, price: second, lowest };
}

// 3 vendors: winner is lowest, pays second-lowest
assert.deepEqual(runTender(1000, [800, 500, 700]), { winnerIdx: 1, price: 700, lowest: 500 });
// order shuffled
assert.deepEqual(runTender(1000, [700, 800, 500]), { winnerIdx: 2, price: 700, lowest: 500 });
// descending quotes
assert.deepEqual(runTender(1000, [900, 700, 500, 300]), { winnerIdx: 3, price: 500, lowest: 300 });
// tie at lowest: earliest wins, pays tied price
assert.deepEqual(runTender(1000, [500, 500, 800]), { winnerIdx: 0, price: 500, lowest: 500 });
// single vendor pays ceiling
assert.deepEqual(runTender(1000, [500]), { winnerIdx: 0, price: 1000, lowest: 500 });
// quote above ceiling clamped; still can win at ceiling
assert.deepEqual(runTender(1000, [5000, 900]), { winnerIdx: 1, price: 1000, lowest: 900 });
assert.deepEqual(runTender(1000, [5000]), { winnerIdx: 0, price: 1000, lowest: 1000 });
// zero quote floored to 1
assert.deepEqual(runTender(1000, [0, 500]), { winnerIdx: 0, price: 500, lowest: 1 });
// all at ceiling: earliest wins, pays ceiling
assert.deepEqual(runTender(1000, [1000, 1000]), { winnerIdx: 0, price: 1000, lowest: 1000 });
// random cross-check vs naive sort
for (let i = 0; i < 5000; i++) {
  const ceiling = 100 + Math.floor(Math.random() * 10000);
  const n = 1 + Math.floor(Math.random() * 8);
  const quotes = Array.from({ length: n }, () => Math.floor(Math.random() * ceiling * 1.5));
  const clamped = quotes.map((q) => Math.min(Math.max(q, 1), ceiling));
  const sorted = [...clamped].sort((a, b) => a - b);
  const expected = {
    winnerIdx: clamped.indexOf(sorted[0]),
    price: n >= 2 ? sorted[1] : ceiling,
    lowest: sorted[0],
  };
  assert.deepEqual(runTender(ceiling, quotes), expected, `case ${i}: ceiling=${ceiling} quotes=${quotes}`);
}
console.log("mirror logic tests: ALL PASS (9 fixed + 5000 random)");
