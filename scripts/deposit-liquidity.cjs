// Top up depth on the nearest cover strikes (devnet). depositLiquidity adds LP
// without moving the price.
const { Connection, PublicKey } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");
const fs = require("fs");

const kp = require("@solana/web3.js").Keypair.fromSecretKey(
  Uint8Array.from(JSON.parse(fs.readFileSync(__dirname + "/.devnet/builder.json", "utf8"))),
);

(async () => {
  const c = new Connection("https://api.devnet.solana.com", "confirmed");
  const provider = new AnchorProvider(c, new Wallet(kp), { commitment: "confirmed" });
  const cl = PmAmmClient.fromProvider(
    provider,
    new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"),
    new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"),
  );
  const plan = JSON.parse(process.argv[2] || "[]"); // [[marketId, usdc], ...]
  for (const [id, usdc] of plan) {
    try {
      const sig = await cl.send.depositLiquidity(cl.marketPda(id), usdc);
      console.log(`deposit ${usdc} -> market ${id}: ${sig}`);
    } catch (e) {
      console.log(`deposit failed for ${id}: ${(e.message || "").split("\n")[0]}`);
    }
    await new Promise((r) => setTimeout(r, 800));
  }
})();
