/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    // better-sqlite3 ships a native .node binding — keep it external to the
    // server bundle instead of letting webpack try to parse it. (This
    // moved to a top-level `serverExternalPackages` key in Next 15+; on
    // 14.2.x it's still under `experimental`.)
    serverComponentsExternalPackages: ['better-sqlite3'],
    // This Pi's OS (Raspbian) is a 32-bit (armhf) userland despite the 64-bit
    // kernel — `uname -m` says aarch64 but `node` itself is armv7. Next.js
    // dropped prebuilt native SWC binaries for armv7 after 13.2.x, so on
    // supported-but-binary-missing platforms it needs to be told explicitly
    // to use the WASM build of SWC instead (it only auto-picks wasm-first for
    // a short hardcoded list, and only when this flag is on).
    useWasmBinary: true,
  },
};

export default nextConfig;
