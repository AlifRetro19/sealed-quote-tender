// Shared helpers: BSC testnet provider, DuoWallet signer (keystore, never
// printed), Zama SDK instance per signer.
import { ethers } from "ethers";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ZamaSDK, bscTestnet } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/ethers";
import { node } from "@zama-fhe/sdk/node";

export const RPC = "https://bsc-testnet-rpc.publicnode.com";
export const provider = new ethers.JsonRpcProvider(RPC, 97);

export async function duoWallet() {
  const dir = path.join(os.homedir(), ".shared-wallet");
  const json = fs.readFileSync(path.join(dir, "keystore.json"), "utf8");
  const pass = fs.readFileSync(path.join(dir, "keystore.pass"), "utf8").trim();
  const wallet = await ethers.Wallet.fromEncryptedJson(json, pass);
  return wallet.connect(provider);
}

export function zamaSdk(signer) {
  const chain = { ...bscTestnet, network: RPC };
  return new ZamaSDK(
    createConfig({ chains: [chain], relayers: { [chain.id]: node() }, signer }),
  );
}

export function loadArtifact(root) {
  return JSON.parse(fs.readFileSync(path.join(root, "artifacts/SealedQuoteTender.json"), "utf8"));
}
