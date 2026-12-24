// Deploy SealedQuoteTender to BSC testnet (chain 97) from DuoWallet.
// Simulates first (estimateGas); aborts on revert. Testnet only.
import { ethers } from "ethers";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { provider, duoWallet, loadArtifact } from "./lib.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { abi, bytecode } = loadArtifact(root);
const signer = await duoWallet();
console.log("deployer", signer.address);
console.log("balance tBNB", ethers.formatEther(await provider.getBalance(signer.address)));

const factory = new ethers.ContractFactory(abi, bytecode, signer);
const deployTx = await factory.getDeployTransaction();
const gas = await provider.estimateGas({ ...deployTx, from: signer.address });
console.log("simulated deploy gas", gas.toString());

const contract = await factory.deploy();
const receipt = await contract.deploymentTransaction().wait();
const address = await contract.getAddress();
console.log("DEPLOYED", address, "tx", receipt.hash, "gasUsed", receipt.gasUsed.toString());

fs.writeFileSync(
  path.join(root, "deployment.json"),
  JSON.stringify({ address, tx: receipt.hash, chainId: 97, deployedAt: new Date().toISOString() }, null, 2),
);
