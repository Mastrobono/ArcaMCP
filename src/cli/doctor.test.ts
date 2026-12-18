import fs from "fs";
import os from "os";
import path from "path";
import { X509Certificate } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import type { ConfigValues } from "../configValidation.js";
import type { DoctorDependencies } from "./doctor.js";
import { runDoctor } from "./doctor.js";
import {
  otherPrivateKey,
  testCertificate,
  testPrivateKey,
} from "./__fixtures__/testCertificates.js";

const DAY_MS = 24 * 60 * 60 * 1000;

const tempDirectories: string[] = [];

afterEach(() => {
  for (const directory of tempDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

function productionConfig(overrides: Partial<ConfigValues> = {}): ConfigValues {
  return {
    CUIT: "20123456789",
    PROD_CERT_PATH: "./certs/prod/certificado.crt",
    PROD_KEY_PATH: "./certs/prod/clave.key",
    AFIP_PRODUCTION: true,
    ...overrides,
  };
}

function developmentConfig(overrides: Partial<ConfigValues> = {}): ConfigValues {
  return {
    CUIT: "20123456789",
    DEV_CERT_PATH: "./certs/dev/certificado.crt",
    DEV_KEY_PATH: "./certs/dev/clave.key",
    AFIP_PRODUCTION: false,
    ...overrides,
  };
}

function createFakeClient() {
  return {
    getServerStatus: vi.fn(async (): Promise<Record<string, unknown>> => ({
      AppServer: "OK",
      DbServer: "OK",
      AuthServer: "OK",
    })),
    getVoucherTypes: vi.fn(async (): Promise<unknown[]> => [{ Id: 11, Desc: "Factura C" }]),
    getSalesPoints: vi.fn(async (): Promise<unknown[]> => [{ Nro: 1 }, { Nro: 2 }]),
    createVoucher: vi.fn(async () => {
      throw new Error("doctor no debe emitir");
    }),
  };
}

function writeCertificates(
  directory: string,
  environment: "prod" | "dev",
  contents: { cert?: string; key?: string } = {},
) {
  const base = path.join(directory, "certs", environment);
  fs.mkdirSync(base, { recursive: true });
  fs.writeFileSync(path.join(base, "certificado.crt"), contents.cert ?? testCertificate);
  fs.writeFileSync(path.join(base, "clave.key"), contents.key ?? testPrivateKey);
}

function createHarness(options: { config?: ConfigValues; now?: () => number } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "arcamcp-doctor-"));
  tempDirectories.push(directory);
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const client = createFakeClient();
  const createClient = vi.fn(() => client);
  const dependencies: DoctorDependencies = {
    config: options.config ?? productionConfig(),
    cwd: directory,
    stdout: (text) => stdoutChunks.push(text),
    stderr: (text) => stderrChunks.push(text),
    createClient,
    ...(options.now ? { now: options.now } : {}),
  };

  return {
    directory,
    client,
    createClient: createClient as unknown as Mock,
    dependencies,
    run: (overrides: Partial<DoctorDependencies> = {}) =>
      runDoctor({ ...dependencies, ...overrides }),
    get stdout() {
      return stdoutChunks.join("");
    },
    get stderr() {
      return stderrChunks.join("");
    },
    get output() {
      return [...stdoutChunks, ...stderrChunks].join("");
    },
  };
}

describe("runDoctor", () => {
  it("reports a healthy production setup and runs the three read-only remote checks", async () => {
    const harness = createHarness();
    writeCertificates(harness.directory, "prod");

    const exitCode = await harness.run();

    expect(exitCode).toBe(0);
    expect(harness.output).not.toContain("✖");
    expect(harness.stdout).toContain("✔ Ambiente: producción");
    expect(harness.stdout).toContain(`no hay .env en ${harness.directory}`);
    expect(harness.stdout).toContain("✔ Configuración completa.");
    expect(harness.stdout).toContain(
      `✔ Certificado y clave legibles: ${path.join(harness.directory, "certs/prod/certificado.crt")}`,
    );
    expect(harness.stdout).toContain("✔ Certificado válido hasta");
    expect(harness.stdout).toContain("✔ La clave privada corresponde al certificado.");
    expect(harness.stdout).toContain("✔ WSFEv1 responde (FEDummy");
    expect(harness.stdout).toContain("✔ WSAA entregó el ticket de acceso y wsfe está autorizado.");
    expect(harness.stdout).toContain("✔ Puntos de venta: 2 disponibles.");
    expect(harness.stdout).toContain("Resumen: 0 errores y 0 advertencias.");
    expect(harness.createClient).toHaveBeenCalledTimes(1);
    expect(harness.createClient).toHaveBeenCalledWith({
      certificatePem: testCertificate,
      privateKeyPem: testPrivateKey,
      cuit: "20123456789",
      production: true,
      ticketPath: path.join(harness.directory, "certs", "prod", "ta-wsfe.json"),
      legacyCiphers: false,
    });
    expect(harness.client.getServerStatus).toHaveBeenCalledTimes(1);
    expect(harness.client.getVoucherTypes).toHaveBeenCalledTimes(1);
    expect(harness.client.getSalesPoints).toHaveBeenCalledTimes(1);
  });

  it("tells the user when a .env file is present", async () => {
    const harness = createHarness();
    writeCertificates(harness.directory, "prod");
    fs.writeFileSync(path.join(harness.directory, ".env"), "AFIP_CUIT=20123456789\n");

    const exitCode = await harness.run();

    expect(exitCode).toBe(0);
    expect(harness.stdout).toContain(`encontrado en ${path.join(harness.directory, ".env")}`);
  });

  it("lists every missing server variable without reading certificates or creating a client", async () => {
    const harness = createHarness({ config: { AFIP_PRODUCTION: true } });

    const exitCode = await harness.run();

    expect(exitCode).toBe(1);
    expect(harness.stdout).toContain("✖ Falta AFIP_CUIT.");
    expect(harness.stdout).toContain("✖ Falta AFIP_PROD_CERT_PATH.");
    expect(harness.stdout).toContain("✖ Falta AFIP_PROD_KEY_PATH.");
    expect(harness.stdout.match(/✖/g)).toHaveLength(3);
    expect(harness.stdout.match(/⚠/g)).toHaveLength(1);
    expect(harness.createClient).not.toHaveBeenCalled();
    // No file was read: neither the readable-files check nor a read error appeared.
    expect(harness.output).not.toContain("Certificado y clave legibles");
    expect(harness.output).not.toContain("No se pudo leer");
    expect(harness.stderr).toContain("WSASS");
    expect(harness.output).not.toContain("setup");
  });

  it("flags an unreadable certificate path with the variable name and the error code", async () => {
    const harness = createHarness();
    writeCertificates(harness.directory, "prod");
    fs.rmSync(path.join(harness.directory, "certs/prod/certificado.crt"));

    const exitCode = await harness.run();

    expect(exitCode).toBe(1);
    expect(harness.stdout).toContain("✖ No se pudo leer AFIP_PROD_CERT_PATH");
    expect(harness.stdout).toContain("ENOENT");
    expect(harness.createClient).not.toHaveBeenCalled();
  });

  it("flags a file that is not a valid X.509 PEM certificate", async () => {
    const harness = createHarness();
    writeCertificates(harness.directory, "prod", { cert: "esto no es un certificado" });

    const exitCode = await harness.run();

    expect(exitCode).toBe(1);
    expect(harness.stdout).toContain(
      "✖ El archivo AFIP_PROD_CERT_PATH no es un certificado X.509 PEM válido.",
    );
    expect(harness.createClient).not.toHaveBeenCalled();
  });

  it("flags a private key that does not match the certificate and skips remote checks", async () => {
    const harness = createHarness();
    writeCertificates(harness.directory, "prod", { key: otherPrivateKey });

    const exitCode = await harness.run();

    expect(exitCode).toBe(1);
    expect(harness.stdout).toContain("✖ La clave privada no corresponde al certificado.");
    expect(harness.stdout).toContain("⚠ No se chequean los servicios remotos");
    expect(harness.createClient).not.toHaveBeenCalled();
  });

  it("flags an unparsable private key", async () => {
    const harness = createHarness();
    writeCertificates(harness.directory, "prod", { key: "esto no es una clave" });

    const exitCode = await harness.run();

    expect(exitCode).toBe(1);
    expect(harness.stdout).toContain(
      "✖ No se pudo leer la clave privada indicada en AFIP_PROD_KEY_PATH",
    );
    expect(harness.createClient).not.toHaveBeenCalled();
  });

  it("stops at FEDummy when WSFEv1 does not answer", async () => {
    const harness = createHarness();
    writeCertificates(harness.directory, "prod");
    harness.client.getServerStatus.mockRejectedValueOnce(new Error("No se pudo hablar con ARCA"));

    const exitCode = await harness.run();

    expect(exitCode).toBe(1);
    expect(harness.stdout).toContain("✖ WSFEv1 no responde: No se pudo hablar con ARCA");
    expect(harness.client.getVoucherTypes).not.toHaveBeenCalled();
  });

  it("warns when FEDummy reports a server down", async () => {
    const harness = createHarness();
    writeCertificates(harness.directory, "prod");
    harness.client.getServerStatus.mockResolvedValueOnce({
      AppServer: "OK",
      DbServer: "ERROR",
      AuthServer: "OK",
    });

    await harness.run();

    expect(harness.stdout).toContain("⚠ FEDummy informa servidores con problemas: DbServer.");
  });

  it("reports the wsfe authorization error and skips the sales points", async () => {
    const harness = createHarness();
    writeCertificates(harness.directory, "prod");
    harness.client.getVoucherTypes.mockRejectedValueOnce(
      new Error("WSAA (coe.notAuthorized): Computador no autorizado a acceder al servicio"),
    );

    const exitCode = await harness.run();

    expect(exitCode).toBe(1);
    expect(harness.stdout).toContain("✖ wsfe no autorizado: WSAA (coe.notAuthorized)");
    expect(harness.client.getSalesPoints).not.toHaveBeenCalled();
  });

  it("checks homologación with its own certificate and accepts an empty sales point list", async () => {
    const harness = createHarness({ config: developmentConfig() });
    writeCertificates(harness.directory, "dev");
    harness.client.getSalesPoints.mockResolvedValueOnce([]);

    const exitCode = await harness.run();

    expect(exitCode).toBe(0);
    expect(harness.output).not.toContain("✖");
    expect(harness.stdout).toContain("✔ Ambiente: homologación (dev)");
    expect(harness.stdout).toContain("⚠ Homologación no informa puntos de venta");
    expect(harness.createClient).toHaveBeenCalledWith(
      expect.objectContaining({
        production: false,
        cuit: "20123456789",
        ticketPath: path.join(harness.directory, "certs", "dev", "ta-wsfe.json"),
      }),
    );
  });

  it("uses AFIP_TA_CACHE_PATH for the ticket when it is set", async () => {
    const harness = createHarness({
      config: productionConfig({ TA_CACHE_PATH: path.join(os.tmpdir(), "ta.json") }),
    });
    writeCertificates(harness.directory, "prod");

    await harness.run();

    expect(harness.createClient).toHaveBeenCalledWith(
      expect.objectContaining({ ticketPath: path.join(os.tmpdir(), "ta.json") }),
    );
  });

  it("warns without failing when production has no sales points", async () => {
    const harness = createHarness();
    writeCertificates(harness.directory, "prod");
    harness.client.getSalesPoints.mockResolvedValueOnce([]);

    const exitCode = await harness.run();

    expect(exitCode).toBe(0);
    expect(harness.stdout).toContain("⚠ No hay puntos de venta para factura electrónica");
    expect(harness.output).not.toContain("✖");
  });

  it("only warns about a sales point error in homologación", async () => {
    const harness = createHarness({ config: developmentConfig() });
    writeCertificates(harness.directory, "dev");
    harness.client.getSalesPoints.mockRejectedValueOnce(new Error("(11000) Sin datos"));

    const exitCode = await harness.run();

    expect(exitCode).toBe(0);
    expect(harness.stdout).toContain("⚠ No se pudieron obtener los puntos de venta");
  });

  it("flags an unexpected sales point error in production", async () => {
    const harness = createHarness();
    writeCertificates(harness.directory, "prod");
    harness.client.getSalesPoints.mockRejectedValueOnce(new Error("Error de conexión con AFIP"));

    const exitCode = await harness.run();

    expect(exitCode).toBe(1);
    expect(harness.stdout).toContain(
      "✖ No se pudieron obtener los puntos de venta: Error de conexión con AFIP",
    );
  });

  it("warns when the certificate expires soon", async () => {
    const validUntil = Date.parse(new X509Certificate(testCertificate).validTo);
    const harness = createHarness({ now: () => validUntil - 10 * DAY_MS });
    writeCertificates(harness.directory, "prod");

    const exitCode = await harness.run();

    expect(exitCode).toBe(0);
    expect(harness.stdout).toContain("⚠ El certificado vence el");
    expect(harness.stdout).toContain("quedan 10 días");
    expect(harness.output).not.toContain("✖");
  });

  it("flags an expired certificate and skips remote checks", async () => {
    const validUntil = Date.parse(new X509Certificate(testCertificate).validTo);
    const harness = createHarness({ now: () => validUntil + DAY_MS });
    writeCertificates(harness.directory, "prod");

    const exitCode = await harness.run();

    expect(exitCode).toBe(1);
    expect(harness.stdout).toContain("✖ El certificado venció el");
    expect(harness.createClient).not.toHaveBeenCalled();
  });

  it("flags a certificate that is not valid yet", async () => {
    const validFrom = Date.parse(new X509Certificate(testCertificate).validFrom);
    const harness = createHarness({ now: () => validFrom - DAY_MS });
    writeCertificates(harness.directory, "prod");

    const exitCode = await harness.run();

    expect(exitCode).toBe(1);
    expect(harness.stdout).toContain("✖ El certificado todavía no es válido");
    expect(harness.createClient).not.toHaveBeenCalled();
  });

  it("never issues anything and never writes into the working directory", async () => {
    const harness = createHarness();
    writeCertificates(harness.directory, "prod");
    const before = fs.readdirSync(harness.directory, { recursive: true }).sort();

    const exitCode = await harness.run();

    expect(exitCode).toBe(0);
    expect(fs.readdirSync(harness.directory, { recursive: true }).sort()).toEqual(before);
    expect(harness.client.createVoucher).not.toHaveBeenCalled();
  });

  it("never prints the private key", async () => {
    const harness = createHarness();
    writeCertificates(harness.directory, "prod");

    await harness.run();

    expect(harness.output).not.toContain("PRIVATE KEY");
    expect(harness.output).not.toContain(testPrivateKey.split("\n")[1]);
  });
});
