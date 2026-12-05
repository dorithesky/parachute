/**
 * Build the cover-buy transaction step by step, so the UI can show each stage
 * of the same transaction honestly: quote → simulate → sign → send → confirm →
 * explorer link.
 *
 * This mirrors the SDK's `send.swap` (compute budget, ATA creates for the YES /
 * NO mints, the collateral and the fee recipients, then the swap) but stops
 * before signing so the caller can simulate first.
 */
import {
  ComputeBudgetProgram,
  PublicKey,
  Transaction,
  VersionedTransaction,
} from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { CU, PROTOCOL_DAO, type MarketAccount, type PmAmmClient, type SwapDirection } from "@pm-amm/sdk";

export interface SwapTxInput {
  market: PublicKey;
  account: MarketAccount;
  direction: SwapDirection;
  amountInMicro: number;
  minOutputMicro: number;
  owner: PublicKey;
}

export async function buildSwapTx(
  client: PmAmmClient,
  input: SwapTxInput,
): Promise<{ tx: Transaction; instructionCount: number }> {
  const { market, account, direction, amountInMicro, minOutputMicro, owner } = input;
  const yesMint = client.yesMint(market);
  const noMint = client.noMint(market);
  const collateral = account.collateralMint;
  const creator = account.authority;

  const ata = (mint: PublicKey, who: PublicKey) =>
    // The protocol DAO and a market authority are PDAs, so the owner may be off
    // the ed25519 curve — that is allowed for an associated token account.
    getAssociatedTokenAddressSync(mint, who, true);
  const createAta = (mint: PublicKey, who: PublicKey) =>
    createAssociatedTokenAccountIdempotentInstruction(owner, ata(mint, who), who, mint);

  const ixs = [ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY })];
  // The buyer's token accounts for both outcome mints and the collateral.
  ixs.push(createAta(yesMint, owner), createAta(noMint, owner), createAta(collateral, owner));
  // The program pays half of the 2% fee to the protocol DAO and half to the
  // market creator, so both need a collateral token account.
  ixs.push(createAta(collateral, PROTOCOL_DAO));
  if (!creator.equals(owner)) ixs.push(createAta(collateral, creator));

  ixs.push(
    await client.ix.swap({
      signer: owner,
      market,
      direction,
      amountIn: amountInMicro,
      minOutput: minOutputMicro,
      creatorAuthority: creator,
      collateralMint: collateral,
    }),
  );

  const { blockhash, lastValidBlockHeight } = await client.connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: owner, blockhash, lastValidBlockHeight }).add(...ixs);
  return { tx, instructionCount: ixs.length };
}

/**
 * Simulate without a signature. The legacy `Transaction` overload has no
 * sigVerify flag, so the same message is wrapped in a VersionedTransaction —
 * which is what the preview shows: the program's own verdict, logs and CUs,
 * before anything is signed.
 */
export async function simulateUnsigned(client: PmAmmClient, tx: Transaction) {
  const vtx = new VersionedTransaction(tx.compileMessage());
  const res = await client.connection.simulateTransaction(vtx, {
    sigVerify: false,
    replaceRecentBlockhash: true,
    commitment: "confirmed",
  });
  return {
    ok: !res.value.err,
    err: res.value.err,
    unitsConsumed: res.value.unitsConsumed ?? 0,
    logs: (res.value.logs ?? []).slice(-10),
  };
}
