import "./polyfills";

// Dynamically imported so the Buffer polyfill above is in place before the
// pm-AMM SDK (and Anchor's BN) is evaluated.
import("./bootstrap").then((m) => m.mount());
