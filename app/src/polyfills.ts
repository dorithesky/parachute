import { Buffer } from "buffer";
// Must run before any Solana/pm-AMM module is evaluated: the SDK uses Buffer at
// import time through Anchor's BN.
(globalThis as any).Buffer = (globalThis as any).Buffer ?? Buffer;
