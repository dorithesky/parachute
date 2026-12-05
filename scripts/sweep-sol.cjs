/**
 * Sweep surplus devnet SOL from the demo (burner) wallets back to the builder.
 *
 * Usage:
 *   node scripts/sweep-sol.cjs --keepTop 3 --leave 0.005
 *   node scripts/sweep-sol.cjs 0.006           # legacy: leave 0.006 in every wallet
 *
 * `--keepTop N` keeps the N richest wallets at `--leave` SOL (they stay in the
 * visitor pool: one cover-token ATA costs 0.000754 and a swap fee 0.000005) and
 * sweeps every other wallet to zero. Those zeroed wallets cannot transact, so
 * they drop out of the visitor pool — the 0.0312 SOL that slot A needs comes
 * from exactly this: 7 spare wallets x ~0.005 minus 7 fees.
 */
const fs = require("fs");
const {
  Connection,
  Keypair,
  SystemProgram,
  Transaction,
  LAMPORTS_PER_SOL,
} = require("@solana/web3.js");
const bs58 = require("bs58").default || require("bs58");

function argValue(flag, fallback) {
  const i = process.argv.indexOf(flag);
  if (i < 0) return fallback;
  const v = Number(process.argv[i + 1]);
  return Number.isFinite(v) ? v : fallback;
}

(async () => {
  const positional = process.argv.slice(2).find((a) => !a.startsWith("--") && /^[0-9.]+$/.test(a));
  const leave = argValue("--leave", positional ? Number(positional) : 0.006);
  const keepTop = argValue("--keepTop", 0);
  const dryRun = process.argv.includes("--dry");
  const conn = new Connection("https://api.devnet.solana.com", "confirmed");
  const builder = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(__dirname + "/.devnet/builder.json", "utf8"))),
  );
  const pool = JSON.parse(fs.readFileSync(__dirname + "/../app/public/burner-pool.json", "utf8"));

  const rows = [];
  for (const secret of pool.wallets) {
    const kp = Keypair.fromSecretKey(bs58.decode(secret));
    const bal = await conn.getBalance(kp.publicKey);
    rows.push({ kp, bal });
  }
  // Richest first, so --keepTop protects the wallets that can actually buy.
  rows.sort((a, b) => b.bal - a.bal);
  const keep = new Set(rows.slice(0, Math.max(0, keepTop)).map((r) => r.kp.publicKey.toBase58()));

  console.log(
    `${rows.length} demo wallets · keepTop ${keepTop} · leave ${leave} SOL · builder before ${(
      (await conn.getBalance(builder.publicKey)) / LAMPORTS_PER_SOL
    ).toFixed(6)}`,
  );
  let moved = 0;
  for (const { kp, bal } of rows) {
    const tag = kp.publicKey.toBase58().slice(0, 6);
    if (keep.has(kp.publicKey.toBase58())) {
      console.log(`${tag} keep (${(bal / LAMPORTS_PER_SOL).toFixed(6)})`);
      continue;
    }
    // Kept wallets keep `leave`; every other wallet is emptied but for the fee.
    const amount = keep.has(kp.publicKey.toBase58())
      ? Math.floor(bal - leave * LAMPORTS_PER_SOL - 5000)
      : bal - 5000;
    if (amount < 100000) {
      console.log(`${tag} skip (${(bal / LAMPORTS_PER_SOL).toFixed(4)})`);
      continue;
    }
    if (dryRun) {
      console.log(`${tag} would move ${(amount / LAMPORTS_PER_SOL).toFixed(6)}`);
      moved += amount;
      continue;
    }
    try {
      const tx = new Transaction().add(
        SystemProgram.transfer({
          fromPubkey: kp.publicKey,
          toPubkey: builder.publicKey,
          lamports: amount,
        }),
      );
      const sig = await conn.sendTransaction(tx, [kp]);
      await conn.confirmTransaction(sig, "confirmed");
      moved += amount;
      console.log(`${tag} +${(amount / LAMPORTS_PER_SOL).toFixed(6)} SOL ${sig.slice(0, 10)}`);
    } catch (e) {
      console.log(`${tag} failed: ${(e.message || "").split("\n")[0]}`);
    }
  }
  console.log(
    `moved ${(moved / LAMPORTS_PER_SOL).toFixed(6)} · builder ${(
      (await conn.getBalance(builder.publicKey)) / LAMPORTS_PER_SOL
    ).toFixed(6)} SOL`,
  );
})();
