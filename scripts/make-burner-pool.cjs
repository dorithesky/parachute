// Create the devnet demo-wallet pool: each visitor gets one wallet that already
// holds a little SOL for fees (the pm-AMM faucet supplies the mUSDC, but its SOL
// reserve is not always available). Devnet play money only — these secrets are
// public on purpose and hold nothing of value.
const fs = require("fs");
const path = require("path");
const {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  LAMPORTS_PER_SOL,
} = require("@solana/web3.js");

const COUNT = Number(process.env.COUNT || 10);
const SOL_EACH = Number(process.env.SOL_EACH || 0.015);
const OUT = path.resolve(__dirname, "..", "app", "public", "burner-pool.json");
const KEY = process.env.BUILDER_KEYPAIR
  ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(process.env.BUILDER_KEYPAIR)))
  : Keypair.fromSecretKey(
      Uint8Array.from(JSON.parse(fs.readFileSync(path.resolve(__dirname, ".devnet", "builder.json"), "utf8"))),
    );

(async () => {
  const conn = new Connection("https://api.devnet.solana.com", "confirmed");
  const wallets = [];
  for (let i = 0; i < COUNT; i++) {
    const kp = Keypair.generate();
    const tx = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: KEY.publicKey,
        toPubkey: kp.publicKey,
        lamports: Math.floor(SOL_EACH * LAMPORTS_PER_SOL),
      }),
    );
    try {
      const sig = await conn.sendTransaction(tx, [KEY]);
      await conn.confirmTransaction(sig, "confirmed");
      console.log(`wallet ${kp.publicKey.toBase58()} funded ${SOL_EACH} SOL · ${sig.slice(0, 8)}…`);
      wallets.push(kp.secretKey);
    } catch (e) {
      console.log(`funding failed: ${(e.message || "").split("\n")[0]}`);
      break;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  const bs58 = require("bs58").default || require("bs58");
  fs.writeFileSync(
    OUT,
    JSON.stringify({ note: "devnet demo wallets; public and worthless", wallets: wallets.map((w) => bs58.encode(Uint8Array.from(w))) }, null, 2) + "\n",
  );
  console.log(`${wallets.length} wallets -> ${OUT}`);
  console.log(`builder left ${(await conn.getBalance(KEY.publicKey)) / LAMPORTS_PER_SOL} SOL`);
})();
