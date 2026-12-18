import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigurationError } from "../../configValidation.js";
import * as fixtures from "./__fixtures__/soapResponses.js";
import { createThrowawayCertificate } from "./__fixtures__/throwawayCertificate.js";
import { ARCA_ENDPOINTS } from "./endpoints.js";
import {
  createArcaClient,
  getDefaultArcaClient,
  loadArcaSettings,
  ticketPathFor,
  type ArcaSettings,
} from "./client.js";
import type { SoapRequest } from "./transport.js";

const NOW = Date.parse("2026-12-18T12:00:00-03:00");
const EXPIRES = "2026-12-18T21:00:00.000-03:00";
const throwaway = createThrowawayCertificate();
const keyBody = throwaway.privateKeyPem.split("\n")[1];

let directory: string;

beforeEach(() => {
  directory = mkdtempSync(path.join(os.tmpdir(), "arcamcp-client-"));
});

afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

function settings(overrides: Partial<ArcaSettings> = {}): ArcaSettings {
  return {
    certificatePem: throwaway.certificatePem,
    privateKeyPem: throwaway.privateKeyPem,
    cuit: "20000000001",
    production: false,
    ticketPath: path.join(directory, "ta-wsfe.json"),
    legacyCiphers: false,
    ...overrides,
  };
}

/** A fake ARCA: WSAA always grants a ticket, WSFEv1 answers from a queue. */
function fakeArca(...wsfeAnswers: string[]) {
  const requests: SoapRequest[] = [];
  const transport = vi.fn(async (request: SoapRequest) => {
    requests.push(request);
    if (request.url.endsWith("/LoginCms")) {
      return { status: 200, body: fixtures.loginCmsSuccess(EXPIRES) };
    }
    const answer = wsfeAnswers.shift();
    if (answer === undefined) throw new Error("unexpected WSFEv1 request");
    return { status: 200, body: answer };
  });
  const logins = () => requests.filter((request) => request.url.endsWith("/LoginCms")).length;
  return { transport, requests, logins };
}

const quiet = { now: () => NOW, warn: vi.fn() };

describe("ARCA client wiring", () => {
  it("signs in once, stores the ticket and never sends the private key", async () => {
    const arca = fakeArca(fixtures.lastVoucher(7), fixtures.lastVoucher(7));
    const client = createArcaClient(settings(), { ...quiet, transport: arca.transport });

    await expect(client.getLastVoucher(3, 11)).resolves.toBe(7);
    await expect(client.getLastVoucher(3, 11)).resolves.toBe(7);

    expect(arca.logins()).toBe(1);
    expect(arca.requests.map((request) => request.url)).toEqual([
      ARCA_ENDPOINTS.homologacion.wsaa,
      ARCA_ENDPOINTS.homologacion.wsfe,
      ARCA_ENDPOINTS.homologacion.wsfe,
    ]);
    expect(existsSync(path.join(directory, "ta-wsfe.json"))).toBe(true);
    for (const request of arca.requests) {
      expect(request.body).not.toContain("PRIVATE KEY");
      expect(request.body).not.toContain(keyBody);
    }
  });

  it("reuses the stored ticket after a restart instead of asking WSAA again", async () => {
    const first = fakeArca(fixtures.lastVoucher(7));
    await createArcaClient(settings(), { ...quiet, transport: first.transport }).getLastVoucher(
      3,
      11,
    );

    const second = fakeArca(fixtures.lastVoucher(7));
    await createArcaClient(settings(), { ...quiet, transport: second.transport }).getLastVoucher(
      3,
      11,
    );

    expect(second.logins()).toBe(0);
  });

  it("asks for a new ticket after ARCA rejects the token", async () => {
    const arca = fakeArca(fixtures.badToken, fixtures.lastVoucher(7));
    const client = createArcaClient(settings(), { ...quiet, transport: arca.transport });

    await expect(client.getLastVoucher(3, 11)).rejects.toMatchObject({ code: 600 });
    await expect(client.getLastVoucher(3, 11)).resolves.toBe(7);

    expect(arca.logins()).toBe(2);
  });

  it("FEDummy works without a ticket", async () => {
    const arca = fakeArca(fixtures.dummyOk);
    const client = createArcaClient(settings(), { ...quiet, transport: arca.transport });

    await expect(client.getServerStatus()).resolves.toMatchObject({ AppServer: "OK" });
    expect(arca.logins()).toBe(0);
  });

  it("uses the production endpoints only when AFIP_PRODUCTION is true", async () => {
    const arca = fakeArca(fixtures.lastVoucher(1));
    const client = createArcaClient(settings({ production: true }), {
      ...quiet,
      transport: arca.transport,
    });

    await client.getLastVoucher(3, 11);

    expect(arca.requests.map((request) => request.url)).toEqual([
      ARCA_ENDPOINTS.produccion.wsaa,
      ARCA_ENDPOINTS.produccion.wsfe,
    ]);
  });
});

describe("ARCA settings", () => {
  const files = () => {
    const certPath = path.join(directory, "homo.crt");
    const keyPath = path.join(directory, "homo.key");
    writeFileSync(certPath, throwaway.certificatePem);
    writeFileSync(keyPath, throwaway.privateKeyPem);
    return { certPath, keyPath };
  };

  it("reads the active environment's files and keeps the ticket next to the certificate", () => {
    const { certPath, keyPath } = files();

    const loaded = loadArcaSettings({
      appConfig: {
        CUIT: "20000000001",
        DEV_CERT_PATH: certPath,
        DEV_KEY_PATH: keyPath,
        PROD_CERT_PATH: "",
        PROD_KEY_PATH: "",
        AFIP_PRODUCTION: false,
        TA_CACHE_PATH: undefined,
        TLS_LEGACY_CIPHERS: false,
      },
    });

    expect(loaded).toEqual({
      certificatePem: throwaway.certificatePem,
      privateKeyPem: throwaway.privateKeyPem,
      cuit: "20000000001",
      production: false,
      ticketPath: path.join(directory, "ta-wsfe.json"),
      legacyCiphers: false,
    });
  });

  it("honors AFIP_TA_CACHE_PATH", () => {
    expect(ticketPathFor("/certs/homo.crt", path.join(directory, "otro.json"))).toBe(
      path.join(directory, "otro.json"),
    );
    expect(ticketPathFor(path.join(directory, "homo.crt"), "  ")).toBe(
      path.join(directory, "ta-wsfe.json"),
    );
  });

  it("reports missing variables and unreadable files as a ConfigurationError", () => {
    expect(() =>
      loadArcaSettings({
        appConfig: {
          AFIP_PRODUCTION: false,
        } as never,
      }),
    ).toThrow(ConfigurationError);

    let thrown: unknown;
    try {
      loadArcaSettings({
        appConfig: {
          CUIT: "20000000001",
          DEV_CERT_PATH: path.join(directory, "no-existe.crt"),
          DEV_KEY_PATH: path.join(directory, "no-existe.key"),
          AFIP_PRODUCTION: false,
        } as never,
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({
      name: "ConfigurationError",
      issues: ["No se pudo leer el archivo indicado en AFIP_DEV_CERT_PATH (ENOENT)."],
    });
    expect(String((thrown as Error).message)).not.toContain(directory);
  });

  it("the default client fails cleanly without a certificate and keeps failing until fixed", () => {
    const appConfig = {
      CUIT: "20000000001",
      DEV_CERT_PATH: path.join(directory, "no-existe.crt"),
      DEV_KEY_PATH: path.join(directory, "no-existe.key"),
      AFIP_PRODUCTION: false,
    } as never;

    expect(() => getDefaultArcaClient({ appConfig })).toThrow(ConfigurationError);
    expect(() => getDefaultArcaClient({ appConfig })).toThrow(ConfigurationError);
  });

  it("the default client loads the certificate status with it", async () => {
    vi.resetModules();
    const fresh = await import("./client.js");
    const { certPath, keyPath } = files();
    const arca = fakeArca();

    fresh.getDefaultArcaClient({
      appConfig: {
        CUIT: "20000000001",
        DEV_CERT_PATH: certPath,
        DEV_KEY_PATH: keyPath,
        AFIP_PRODUCTION: false,
      } as never,
      transport: arca.transport,
    });

    expect(fresh.getDefaultCertificateStatus().getStatus().environment).toBe("development");
    expect(arca.transport).not.toHaveBeenCalled();
  });

  it("the default client rejects a file that is not a certificate", async () => {
    vi.resetModules();
    const fresh = await import("./client.js");
    const { keyPath } = files();
    const certPath = path.join(directory, "roto.crt");
    writeFileSync(certPath, "esto no es un certificado");

    expect(() =>
      fresh.getDefaultArcaClient({
        appConfig: {
          CUIT: "20000000001",
          DEV_CERT_PATH: certPath,
          DEV_KEY_PATH: keyPath,
          AFIP_PRODUCTION: false,
        } as never,
      }),
    ).toThrow("AFIP_DEV_CERT_PATH no es un certificado X.509 PEM válido");
  });
});
