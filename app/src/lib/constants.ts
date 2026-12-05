/**
 * Parachute constants: pm-AMM devnet program, the cover-market builder, and the
 * Pyth SOL/USD account the resolver reads.
 */
import { PublicKey } from "@solana/web3.js";

export const DEVNET_RPC = "https://api.devnet.solana.com";
// CORS-enabled read endpoints for mainnet (the public api.mainnet-beta host
// answers browsers with 403 under load). Read-only price lookups only.
export const MAINNET_RPC = "https://solana-rpc.publicnode.com";
export const MAINNET_RPC_FALLBACKS = [
  "https://solana-rpc.publicnode.com",
  "https://api.mainnet-beta.solana.com",
];

// pm-AMM (same program id on devnet and mainnet-beta; this app is devnet-only)
export const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
export const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"); // mUSDC, 6dp
export const FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";

// The wallet that creates and resolves cover markets (devnet burner, public key only)
export const BUILDER = new PublicKey("Q4ibdQbG6BXQaEcrKDknDph9sYsGkUFhzQK784KF947");

// Pyth SOL/USD PriceUpdateV2 on mainnet (owner: Pyth receiver). Read-only, no key.
export const PYTH_SOL_USD = new PublicKey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE");
export const PYTH_FEED_ID =
  "0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";

export const REPO_URL = "https://github.com/dorithesky/parachute";
export const SOLSCAN = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;
export const SOLSCAN_ACCOUNT = (addr: string) =>
  `https://solscan.io/account/${addr}?cluster=devnet`;

/** Maintenance margin rate assumed by the liquidation calculator (Phoenix-like). */
export const MMR = 0.005;

/** The app reads the market catalogue the keeper bot commits. */
export const CATALOG_URL = `${import.meta.env.BASE_URL}markets.json`;
