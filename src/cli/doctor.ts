import fs from "fs";
import path from "path";
import { createPublicKey, X509Certificate } from "node:crypto";
import type { ConfigValues } from "../configValidation.js";
import { findConfigIssues } from "../configValidation.js";
import { createArcaClient, ticketPathFor, type ArcaSettings } from "../services/arca/client.js";
import { createCertificateStatus } from "../services/certificate/certificateStatus.js";

/** The read-only part of the ARCA client `doctor` needs. `doctor` never issues anything. */
export interface DoctorArcaClient {
  getServerStatus(): Promise<Record<string, unknown>>;
  getVoucherTypes(): Promise<unknown[]>;
  getSalesPoints(): Promise<unknown[]>;
}

export interface DoctorDependencies {
  config: ConfigValues;
  cwd: string;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  createClient?: (settings: ArcaSettings) => DoctorArcaClient;
  /** Injectable clock so certificate expiry can be exercised without waiting. */
  now?: () => number;
}

type LinePrefix = "✔" | "⚠" | "✖";

const NO_SALES_POINTS_MESSAGE =
  "No hay puntos de venta para factura electrónica por web service: dalo de alta en ARCA (Administración de puntos de venta y domicilios, tipo RECE para aplicativo y web services) y volvé a correr `arcamcp doctor`.";

const defaultCreateClient = (settings: ArcaSettings): DoctorArcaClient =>
  createArcaClient(settings);

function errorMessage(error: unknown): string {
  const message = (error as { message?: unknown })?.message;
  return typeof message === "string" && message.trim() !== "" ? message : String(error);
}

function plural(count: number, singular: string, pluralForm: string): string {
  return count === 1 ? singular : pluralForm;
}

/**
 * Diagnoses an ArcaMCP configuration without issuing anything. The only file it
 * may write is the WSAA access ticket, the same one the server keeps. Returns
 * the exit code: 0 when there is no `✖`, 1 otherwise.
 */
export async function runDoctor(dependencies: DoctorDependencies): Promise<number> {
  const { config, cwd } = dependencies;
  const createClient = dependencies.createClient ?? defaultCreateClient;
  const now = dependencies.now ?? Date.now;
  const production = config.AFIP_PRODUCTION;
  let errors = 0;
  let warnings = 0;

  const write = (prefix: LinePrefix, text: string) => {
    if (prefix === "✖") {
      errors++;
    }
    if (prefix === "⚠") {
      warnings++;
    }
    dependencies.stdout(`${prefix} ${text}\n`);
  };

  // 1. Which environment is configured, and is there a .env to look at.
  const envPath = path.join(cwd, ".env");
  const envDetail = fs.existsSync(envPath) ? `encontrado en ${envPath}` : `no hay .env en ${cwd}`;
  write("✔", `Ambiente: ${production ? "producción" : "homologación (dev)"}. .env: ${envDetail}.`);

  // 2. Configuration.
  const serverIssues = findConfigIssues(config);
  for (const issue of serverIssues) {
    write("✖", issue);
  }
  if (serverIssues.length === 0) {
    write("✔", "Configuración completa.");
  }

  // 3. The certificate and key files of the active environment.
  const variablePrefix = production ? "AFIP_PROD" : "AFIP_DEV";
  const certVariable = `${variablePrefix}_CERT_PATH`;
  const keyVariable = `${variablePrefix}_KEY_PATH`;
  let certPem: string | undefined;
  let keyPem: string | undefined;
  let certPath = "";

  if (serverIssues.length === 0) {
    certPath = path.resolve(cwd, production ? config.PROD_CERT_PATH! : config.DEV_CERT_PATH!);
    const keyPath = path.resolve(cwd, production ? config.PROD_KEY_PATH! : config.DEV_KEY_PATH!);

    const readConfiguredFile = (filePath: string, variable: string): string | undefined => {
      try {
        return fs.readFileSync(filePath, "utf8");
      } catch (error) {
        const code = (error as { code?: unknown }).code;
        const reason = typeof code === "string" ? `: ${code}` : "";
        write("✖", `No se pudo leer ${variable} (${filePath})${reason}.`);
        return undefined;
      }
    };

    certPem = readConfiguredFile(certPath, certVariable);
    keyPem = readConfiguredFile(keyPath, keyVariable);
    if (certPem !== undefined && keyPem !== undefined) {
      // Paths are the user's own terminal, so printing them is safe and useful.
      write("✔", `Certificado y clave legibles: ${certPath} · ${keyPath}`);
    }
  }

  // 4. Certificate validity.
  let certificate: X509Certificate | undefined;
  if (certPem !== undefined) {
    try {
      certificate = new X509Certificate(certPem);
    } catch {
      write("✖", `El archivo ${certVariable} no es un certificado X.509 PEM válido.`);
    }
  }

  if (certificate !== undefined && certPem !== undefined) {
    try {
      const environment = production ? "production" : "development";
      const status = createCertificateStatus(certPem, environment).getStatus(now);

      switch (status.status) {
        case "valid":
          write(
            "✔",
            `Certificado válido hasta ${status.validUntil} (quedan ${status.daysRemaining} días).`,
          );
          break;
        case "expiring_soon":
          write(
            "⚠",
            `El certificado vence el ${status.validUntil} (quedan ${status.daysRemaining} días). Generá un CSR nuevo y pedí otro certificado en ARCA.`,
          );
          break;
        case "expired":
          write("✖", `El certificado venció el ${status.validUntil}.`);
          break;
        default:
          write(
            "✖",
            `El certificado todavía no es válido: empieza a regir el ${status.validFrom}.`,
          );
      }
    } catch (error) {
      write("✖", `No se pudo leer el vencimiento del certificado: ${errorMessage(error)}`);
    }
  }

  // 5. The private key must belong to the certificate.
  if (certificate !== undefined && keyPem !== undefined) {
    try {
      const certificateKey = certificate.publicKey.export({ type: "spki", format: "der" });
      const privateKey = createPublicKey(keyPem).export({ type: "spki", format: "der" });

      if (certificateKey.equals(privateKey)) {
        write("✔", "La clave privada corresponde al certificado.");
      } else {
        write("✖", "La clave privada no corresponde al certificado.");
      }
    } catch {
      write("✖", `No se pudo leer la clave privada indicada en ${keyVariable} como PEM.`);
    }
  }

  // 6. Remote checks, only when the local configuration is sound. All of them are queries.
  const checkRemoteServices = async (cert: string, key: string): Promise<void> => {
    let client: DoctorArcaClient;
    try {
      client = createClient({
        certificatePem: cert,
        privateKeyPem: key,
        cuit: config.CUIT ?? "",
        production,
        ticketPath: ticketPathFor(certPath, config.TA_CACHE_PATH),
        legacyCiphers: config.TLS_LEGACY_CIPHERS ?? false,
      });
    } catch (error) {
      write("✖", `No se pudo crear el cliente de ARCA: ${errorMessage(error)}`);
      return;
    }

    try {
      const status = await client.getServerStatus();
      const down = ["AppServer", "DbServer", "AuthServer"].filter((name) => status[name] !== "OK");
      if (down.length === 0) {
        write("✔", "WSFEv1 responde (FEDummy: AppServer, DbServer y AuthServer OK).");
      } else {
        write("⚠", `FEDummy informa servidores con problemas: ${down.join(", ")}.`);
      }
    } catch (error) {
      write("✖", `WSFEv1 no responde: ${errorMessage(error)}`);
      return;
    }

    try {
      await client.getVoucherTypes();
      write("✔", "WSAA entregó el ticket de acceso y wsfe está autorizado.");
    } catch (error) {
      write("✖", `wsfe no autorizado: ${errorMessage(error)}`);
      return;
    }

    try {
      const salesPoints = await client.getSalesPoints();
      const count = salesPoints.length;
      if (count > 0) {
        write("✔", `Puntos de venta: ${count} ${plural(count, "disponible", "disponibles")}.`);
      } else if (production) {
        write("⚠", NO_SALES_POINTS_MESSAGE);
      } else {
        write("⚠", "Homologación no informa puntos de venta: se prueba con el punto de venta 1.");
      }
    } catch (error) {
      // Homologación has no real sales points; an error there does not block testing.
      write(
        production ? "✖" : "⚠",
        `No se pudieron obtener los puntos de venta: ${errorMessage(error)}`,
      );
    }
  };

  if (errors > 0 || certPem === undefined || keyPem === undefined) {
    write("⚠", "No se chequean los servicios remotos porque hay errores arriba.");
  } else {
    await checkRemoteServices(certPem, keyPem);
  }

  // 7. Summary.
  const errorLabel = plural(errors, "error", "errores");
  const warningLabel = plural(warnings, "advertencia", "advertencias");
  dependencies.stdout(`Resumen: ${errors} ${errorLabel} y ${warnings} ${warningLabel}.\n`);

  if (errors > 0) {
    dependencies.stderr(
      "Sugerencia: el certificado y la autorización a wsfe se gestionan en el portal de ARCA con tu clave fiscal (WSASS en homologación).\n",
    );
  }

  return errors > 0 ? 1 : 0;
}
