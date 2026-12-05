// Read one swap tx (pre/post token balances) and append it to docs/covers.json.
const fs = require("fs");
const { Connection, PublicKey } = require("@solana/web3.js");

const SIG = process.argv[2];
const OWNER = process.argv[3];
const RECORD = process.argv[4] ? JSON.parse(process.argv[4]) : {};

(async () => {
  const conn = new Connection("https://api.devnet.solana.com", "confirmed");
  const tx = await conn.getTransaction(SIG, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
  if (!tx) throw new Error("tx not found");
  const keys = tx.transaction.message.staticAccountKeys.map((k) => k.toBase58());
  const pre = tx.meta.preTokenBalances || [];
  const post = tx.meta.postTokenBalances || [];
  const byIndex = new Map();
  for (const b of pre) byIndex.set(`${b.accountIndex}`, { pre: Number(b.uiTokenAmount.uiAmountString), mint: b.mint });
  const changes = [];
  for (const b of post) {
    const before = byIndex.get(`${b.accountIndex}`);
    const after = Number(b.uiTokenAmount.uiAmountString);
    const delta = after - (before ? before.pre : 0);
    if (Math.abs(delta) > 1e-9) {
      changes.push({ account: keys[b.accountIndex], owner: b.owner, mint: b.mint, delta: Number(delta.toFixed(6)) });
    }
  }
  const result = {
    sig: SIG,
    slot: tx.slot,
    err: tx.meta.err,
    fee: tx.meta.fee,
    owner: OWNER,
    changes,
    programIds: (tx.meta.logMessages || [])
      .filter((l) => /invoke \[1\]/.test(l))
      .map((l) => l.replace("Program ", "").replace(" invoke [1]", ""))
      .slice(0, 6),
  };
  console.log(JSON.stringify(result, null, 1));

  if (process.argv[4]) {
    const path = "docs/covers.json";
    const list = JSON.parse(fs.readFileSync(path, "utf8"));
    list.push({ ...RECORD, tx: SIG, verified: { slot: tx.slot, err: tx.meta.err, changes } });
    fs.writeFileSync(path, JSON.stringify(list, null, 2) + "\n");
    console.log(`covers.json now has ${list.length} records`);
  }
})().catch((e) => {
  console.error("FAIL", e.message);
  process.exit(1);
});
