import { describe, expect, it } from "vitest";
import { ConfigurationError, assertConfig, findConfigIssues } from "./configValidation.js";

const devConfig = {
  CUIT: "20123456789",
  DEV_CERT_PATH: "./certs/dev/dev_certificado.crt",
  DEV_KEY_PATH: "./certs/dev/dev_private.key",
  PROD_CERT_PATH: undefined,
  PROD_KEY_PATH: undefined,
  AFIP_PRODUCTION: false,
};

describe("config validation", () => {
  it("accepts a development config with the CUIT, the certificate and the key", () => {
    expect(findConfigIssues(devConfig)).toEqual([]);
  });

  it("names every missing variable of the active environment", () => {
    expect(
      findConfigIssues({
        ...devConfig,
        CUIT: undefined,
        DEV_CERT_PATH: "",
        DEV_KEY_PATH: undefined,
      }),
    ).toEqual(["Falta AFIP_CUIT.", "Falta AFIP_DEV_CERT_PATH.", "Falta AFIP_DEV_KEY_PATH."]);
  });

  it("requires only the production paths in production, no third-party token", () => {
    expect(findConfigIssues({ ...devConfig, AFIP_PRODUCTION: true })).toEqual([
      "Falta AFIP_PROD_CERT_PATH.",
      "Falta AFIP_PROD_KEY_PATH.",
    ]);
  });

  it("rejects a CUIT that is not exactly 11 digits", () => {
    expect(findConfigIssues({ ...devConfig, CUIT: "20-12345678-9" })).toEqual([
      "AFIP_CUIT debe tener exactamente 11 dígitos, sin guiones.",
    ]);
  });

  it("throws a ConfigurationError carrying every issue", () => {
    let thrown: unknown;
    try {
      assertConfig({ ...devConfig, DEV_KEY_PATH: undefined });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(ConfigurationError);
    expect(thrown).toMatchObject({
      name: "ConfigurationError",
      code: "CONFIGURATION_ERROR",
      issues: ["Falta AFIP_DEV_KEY_PATH."],
      message: "ArcaMCP no está configurado correctamente: Falta AFIP_DEV_KEY_PATH.",
    });
  });
});
