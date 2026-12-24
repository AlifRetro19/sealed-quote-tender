// Compile SealedQuoteTender.sol with solc-js, resolving @fhevm imports
// from node_modules. Writes artifacts/SealedQuoteTender.json {abi, bytecode}.
import solc from "solc";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const entry = "contracts/SealedQuoteTender.sol";

const input = {
  language: "Solidity",
  sources: { [entry]: { content: fs.readFileSync(path.join(root, entry), "utf8") } },
  settings: {
    optimizer: { enabled: true, runs: 200 },
    evmVersion: "cancun",
    outputSelection: { "*": { "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object"] } },
  },
};

function findImports(importPath) {
  const candidates = [
    path.join(root, "node_modules", importPath),
    path.join(root, importPath),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return { contents: fs.readFileSync(c, "utf8") };
  }
  // relative imports inside @fhevm/solidity (e.g. ../lib/FHE.sol)
  const base = path.join(root, "node_modules/@fhevm/solidity");
  for (const sub of ["config", "lib", ""]) {
    const c = path.normalize(path.join(base, sub, importPath));
    if (fs.existsSync(c)) return { contents: fs.readFileSync(c, "utf8") };
  }
  return { error: `File not found: ${importPath}` };
}

const output = JSON.parse(solc.compile(JSON.stringify(input), { import: findImports }));
let hasError = false;
for (const err of output.errors ?? []) {
  console.log(err.severity.toUpperCase(), err.formattedMessage);
  if (err.severity === "error") hasError = true;
}
if (hasError) process.exit(1);

const c = output.contracts[entry].SealedQuoteTender;
fs.mkdirSync(path.join(root, "artifacts"), { recursive: true });
fs.writeFileSync(
  path.join(root, "artifacts/SealedQuoteTender.json"),
  JSON.stringify({ abi: c.abi, bytecode: "0x" + c.evm.bytecode.object, deployedBytecode: "0x" + c.evm.deployedBytecode.object }, null, 2),
);
console.log("compiled ok, bytecode bytes:", c.evm.bytecode.object.length / 2);
