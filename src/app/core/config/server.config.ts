import fs from 'fs';

export interface ServerConfig {
  ssl: boolean;
  sslOptions: {
    key: Buffer | null;
    cert: Buffer | null;
  };
  /** Express's `trust proxy` setting: `false` (no proxy), `true`, a hop count, or a list of IPs / subnets. */
  trustProxy: boolean | number | string;
}

/**
 * Parse `TRUST_PROXY` into a value for Express's `trust proxy` setting: empty → `false`, `true` / `false` → that
 * boolean, digits → a hop count, anything else (an IP, a subnet or a comma-separated list) → as is.
 *
 * @param {string | undefined} value - The raw `TRUST_PROXY` value.
 * @returns {boolean | number | string} The `trust proxy` value.
 */
const parseTrustProxy = (value: string | undefined): boolean | number | string => {
  const trimmed = value?.trim() ?? '';
  if (trimmed === '' || trimmed === 'false') {
    return false;
  }
  if (trimmed === 'true') {
    return true;
  }
  return /^\d+$/.test(trimmed) ? Number(trimmed) : trimmed;
};

/**
 * Build the server configuration from the environment: whether SSL is on, the key and certificate read from
 * `SSL_KEY_PATH` / `SSL_CERT_PATH`, and the reverse proxies to trust (`TRUST_PROXY`).
 *
 * @returns {ServerConfig} The server configuration.
 * @throws {Error} when an SSL key or certificate file cannot be read.
 */
export const serverConfig = (): ServerConfig => {
  return {
    ssl: process.env.SSL_ENABLED === 'true',
    sslOptions: {
      key: process.env.SSL_KEY_PATH ? fs.readFileSync(process.env.SSL_KEY_PATH) : null,
      cert: process.env.SSL_CERT_PATH ? fs.readFileSync(process.env.SSL_CERT_PATH) : null,
    },
    trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  };
};
