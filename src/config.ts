// Node's loader prints nothing (MCP clients surface stderr as server logs) and
// never overrides variables already set in the environment. A missing or
// unreadable .env is not fatal: configuration validation reports what is absent.
try {
  process.loadEnvFile();
} catch {
  // Start with the environment as it is.
}

export default {
  CUIT: process.env.AFIP_CUIT!,
  DEV_CERT_PATH: process.env.AFIP_DEV_CERT_PATH!,
  DEV_KEY_PATH: process.env.AFIP_DEV_KEY_PATH!,
  PROD_CERT_PATH: process.env.AFIP_PROD_CERT_PATH!,
  PROD_KEY_PATH: process.env.AFIP_PROD_KEY_PATH!,
  AFIP_PRODUCTION: process.env.AFIP_PRODUCTION === "true",
  /** Where the WSAA access ticket is stored. Defaults to ta-wsfe.json next to the certificate. */
  TA_CACHE_PATH: process.env.AFIP_TA_CACHE_PATH,
  /** Opt-in: OpenSSL security level 1 for ARCA's hosts, only if "dh key too small" appears. */
  TLS_LEGACY_CIPHERS: process.env.AFIP_TLS_LEGACY_CIPHERS === "true",
};
