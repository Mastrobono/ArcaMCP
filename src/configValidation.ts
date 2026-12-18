import { z } from "zod";

/**
 * Raw configuration values as read from the environment. Kept separate from
 * `config.ts` so validation can run against any source (tests, CLI, server).
 */
export interface ConfigValues {
  CUIT?: string;
  DEV_CERT_PATH?: string;
  DEV_KEY_PATH?: string;
  PROD_CERT_PATH?: string;
  PROD_KEY_PATH?: string;
  AFIP_PRODUCTION: boolean;
  TA_CACHE_PATH?: string;
  TLS_LEGACY_CIPHERS?: boolean;
}


export class ConfigurationError extends Error {
  readonly code = "CONFIGURATION_ERROR";

  constructor(readonly issues: string[]) {
    super(`ArcaMCP no está configurado correctamente: ${issues.join(" ")}`);
    this.name = "ConfigurationError";
  }
}

const required = (variable: string, detail = "") =>
  z
    .string({
      error: (issue) => (issue.input === undefined ? `Falta ${variable}${detail}.` : undefined),
    })
    .trim()
    .min(1, `Falta ${variable}${detail}.`);

const cuit = required("AFIP_CUIT").pipe(
  z.string().regex(/^\d{11}$/, "AFIP_CUIT debe tener exactamente 11 dígitos, sin guiones."),
);

/** What the MCP server needs to talk to ARCA in the active environment. */
function schemaFor(values: ConfigValues) {
  if (values.AFIP_PRODUCTION) {
    return z.object({
      CUIT: cuit,
      PROD_CERT_PATH: required("AFIP_PROD_CERT_PATH"),
      PROD_KEY_PATH: required("AFIP_PROD_KEY_PATH"),
    });
  }

  return z.object({
    CUIT: cuit,
    DEV_CERT_PATH: required("AFIP_DEV_CERT_PATH"),
    DEV_KEY_PATH: required("AFIP_DEV_KEY_PATH"),
  });
}

/** Returns one human-readable issue per invalid or missing variable, in declaration order. */
export function findConfigIssues(values: ConfigValues): string[] {
  const result = schemaFor(values).safeParse(values);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
}

export function assertConfig(values: ConfigValues): void {
  const issues = findConfigIssues(values);
  if (issues.length > 0) {
    throw new ConfigurationError(issues);
  }
}
