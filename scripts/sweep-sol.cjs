// Sweep surplus devnet SOL from the demo wallets to the builder (rent+build budget).
//   node scripts/sweep-sol.cjs <leavePerWallet>
const fs = require("fs");
const { Connection, Keypair, PublicKey, SystemProgram, Transaction, LAMPORTS_PER_SOL } = require("@solana/web3.js");
const bs58 = require("bs58").default || require("bs58");

(async () => {
  const leave = Number(process.argv[2] || 0.006);
  const conn = new Connection("https://api.devnet.solana.com", "confirmed");
  const builder = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(__dirname + "/.devnet/builder.json", "utf8"))),
  );
  const pool = JSON.parse(fs.readFileSync(__dirname + "/../app/public/burner-pool.json", "utf8"));
  let moved = 0;
  for (const secret of pool.wallets) {
    const kp = Keypair.fromSecretKey(bs58.decode(secret));
    const bal = await conn.getBalance(kp.publicKey);
    const amount = Math.floor(bal - leave * LAMPORTS_PER_SOL - 5000);
    if (amount < 100000) {
      console.log(`${kp.publicKey.toBase58().slice(0, 6)} skip (${(bal / 1e9).toFixed(4)})`);
      continue;
    }
    try {
      const tx = new Transaction().add(
        SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: builder.publicKey, lamports: amount }),
      );
      const sig = await conn.sendTransaction(tx, [kp]);
      await conn.confirmTransaction(sig, "confirmed");
      moved += amount / 1e9;
      console.log(`${kp.publicKey.toBase58().slice(0, 6)} +${(amount / 1e9).toFixed(4)} SOL ${sig.slice(0, 10)}`);
    } catch (e) {
      console.log(`${kp.publicKey.toBase58().slice(0, 6)} failed: ${(e.message || "").split("\n")[0]}`);
    }
  }
  console.log(`moved ${moved.toFixed(4)} · builder ${((await conn.getBalance(builder.publicKey)) / 1e9).toFixed(4)} SOL`);
})();
