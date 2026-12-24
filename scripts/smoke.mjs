// End-to-end smoke test on BSC testnet against the deployed contract:
// tender (ceiling 1000) -> 3 encrypted quotes (800 / 500 / 700) ->
// vendor user-decrypts own quote -> close -> relayer public-decrypt ->
// finalize. Expected: vendor B (500) wins, pays Vickrey price 700.
import { ethers } from "ethers";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { provider, duoWallet, zamaSdk, loadArtifact } from "./lib.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { abi } = loadArtifact(root);
const { address } = JSON.parse(fs.readFileSync(path.join(root, "deployment.json"), "utf8"));
console.log("contract", address);

const duo = await duoWallet();
const contract = new ethers.Contract(address, abi, duo);

// Ephemeral vendor burners (testnet dust only), persisted for demo reuse.
const burnerFile = path.join(root, "vendor-burners.json");
let burners;
if (fs.existsSync(burnerFile)) {
  burners = JSON.parse(fs.readFileSync(burnerFile, "utf8")).map((k) => new ethers.Wallet(k, provider));
} else {
  burners = [ethers.Wallet.createRandom().connect(provider), ethers.Wallet.createRandom().connect(provider)];
  fs.writeFileSync(burnerFile, JSON.stringify(burners.map((b) => b.privateKey)), { mode: 0o600 });
}
const [vendorA, vendorB] = burners;
console.log("vendorA", vendorA.address, "vendorB", vendorB.address, "vendorC(duo)", duo.address);

for (const v of burners) {
  const bal = await provider.getBalance(v.address);
  if (bal < ethers.parseEther("0.002")) {
    const tx = await duo.sendTransaction({ to: v.address, value: ethers.parseEther("0.005") });
    await tx.wait();
    console.log("funded", v.address, tx.hash);
  }
}

const deadline = Math.floor(Date.now() / 1000) + 420;
const createTx = await contract.createTender("Smoke test tender", deadline, 1000);
const createReceipt = await createTx.wait();
const tenderId = (await contract.tenderCount()) - 1n;
console.log("tender id", tenderId.toString(), "deadline in 420s, tx", createReceipt.hash);

async function submitQuote(signer, price, label) {
  const sdk = zamaSdk(signer);
  const t0 = Date.now();
  const { encryptedValues, inputProof } = await sdk.encrypt({
    values: [{ value: BigInt(price), type: "euint64" }],
    contractAddress: address,
    userAddress: signer.address,
  });
  console.log(label, "encrypted in", Date.now() - t0, "ms");
  const c = contract.connect(signer);
  const tx = await c.submitQuote(tenderId, encryptedValues[0], inputProof);
  const r = await tx.wait();
  console.log(label, "quote", price, "tx", r.hash, "gasUsed", r.gasUsed.toString());
  return sdk;
}

const sdkA = await submitQuote(vendorA, 800, "A");
const sdkB = await submitQuote(vendorB, 500, "B");
await submitQuote(duo, 700, "C");

// Vendor B user-decrypts its own quote; vendor A must NOT decrypt B's.
const handleB = await contract.quoteHandle(tenderId, vendorB.address);
const t0 = Date.now();
const own = await sdkB.decryption.decryptValues([{ encryptedValue: handleB, contractAddress: address }]);
console.log("B user-decrypt own quote =", own[handleB].toString(), "in", Date.now() - t0, "ms");
try {
  const stolen = await sdkA.decryption.decryptValues([{ encryptedValue: handleB, contractAddress: address }]);
  console.log("!! A decrypted B quote:", stolen[handleB].toString());
} catch (e) {
  console.log("A cannot decrypt B quote (expected):", String(e.message ?? e).slice(0, 120));
}

// Wait for deadline, close, public-decrypt, finalize.
const waitMs = deadline * 1000 - Date.now() + 3000;
if (waitMs > 0) {
  console.log("waiting", Math.round(waitMs / 1000), "s for deadline...");
  await new Promise((r) => setTimeout(r, waitMs));
}
const closeTx = await contract.closeTender(tenderId);
console.log("closed tx", (await closeTx.wait()).hash);

const [idxHandle, secondHandle] = await contract.resultHandles(tenderId);
const sdk = zamaSdk(duo);
const t1 = Date.now();
const pub = await sdk.decryption.decryptPublicValues([idxHandle, secondHandle]);
console.log("public decrypt in", Date.now() - t1, "ms clearValues:", 
  Object.fromEntries(Object.entries(pub.clearValues).map(([k, v]) => [k.slice(0, 10), v.toString()])));

// Rate-limit probe: repeat public decrypt a few times back-to-back.
for (let i = 0; i < 3; i++) {
  const t = Date.now();
  await sdk.decryption.decryptPublicValues([idxHandle, secondHandle]);
  console.log("public decrypt repeat", i + 1, Date.now() - t, "ms");
}

const finTx = await contract.finalizeTender(tenderId, pub.abiEncodedClearValues, pub.decryptionProof);
const finReceipt = await finTx.wait();
console.log("finalized tx", finReceipt.hash, "gasUsed", finReceipt.gasUsed.toString());

const t = await contract.getTender(tenderId);
console.log("RESULT winner", t.winner, "winningPrice", t.winningPrice.toString(), "vendors", t.vendorCount.toString());
console.log(t.winner === vendorB.address && t.winningPrice === 700n ? "SMOKE PASS: B wins, pays 700 (Vickrey)" : "SMOKE MISMATCH!");

process.exit(0);
