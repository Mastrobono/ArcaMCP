import fs from "node:fs";
import path from "node:path";
import { X509Certificate } from "node:crypto";
import config from "../../config.js";
import { ConfigurationError, assertConfig } from "../../configValidation.js";
import {
  CertificateStatusMonitor,
  createCertificateStatus,
} from "../certificate/certificateStatus.js";
import { ARCA_ENDPOINTS, environmentOf } from "./endpoints.js";
import { createTicketProvider } from "./ticketCache.js";
import { createHttpsTransport, type SoapTransport } from "./transport.js";
import { createWsaaClient } from "./wsaa.js";
import { createWsfeClient, type WsfeClient } from "./wsfe.js";

/** The WSAA service name of WSFEv1. */
export const WSFE_SERVICE = "wsfe";

/** File name of the stored TA, next to the certificate unless AFIP_TA_CACHE_PATH says otherwise. */
export const DEFAULT_TICKET_FILE = "ta-wsfe.json";

type AppConfig = typeof config;
type FileReader = Pick<typeof fs, "readFileSync">;

export interface ArcaSettings {
  certificatePem: string;
  privateKeyPem: string;
  cuit: string;
  production: boolean;
  ticketPath: string;
  legacyCiphers: boolean;
}

export interface ArcaClientDependencies {
  appConfig?: AppConfig;
  fileSystem?: FileReader;
  transport?: SoapTransport;
  now?: () => number;
  warn?: (message: string) => void;
}

let defaultClient: WsfeClient | undefined;
let defaultCertificateStatus: CertificateStatusMonitor | undefined;

function readConfiguredFile(fileSystem: FileReader, filePath: string, variable: string): string {
  try {
    return fileSystem.readFileSync(filePath, "utf8");
  } catch (error) {
    const code = (error as { code?: unknown })?.code;
    const reason = typeof code === "string" ? ` (${code})` : "";
    throw new ConfigurationError([`No se pudo leer el archivo indicado en ${variable}${reason}.`]);
  }
}

/** AFIP_TA_CACHE_PATH if set, otherwise ta-wsfe.json in the certificate's folder. */
export function ticketPathFor(certPath: string, override?: string): string {
  return override?.trim()
    ? path.resolve(override.trim())
    : path.join(path.dirname(path.resolve(certPath)), DEFAULT_TICKET_FILE);
}

/** Reads the configuration and the certificate files. Throws `ConfigurationError` on any problem. */
export function loadArcaSettings(dependencies: ArcaClientDependencies = {}): ArcaSettings {
  const { appConfig = config, fileSystem = fs } = dependencies;
  assertConfig(appConfig);

  const environment = appConfig.AFIP_PRODUCTION ? "PROD" : "DEV";
  const certPath = appConfig.AFIP_PRODUCTION ? appConfig.PROD_CERT_PATH : appConfig.DEV_CERT_PATH;
  const keyPath = appConfig.AFIP_PRODUCTION ? appConfig.PROD_KEY_PATH : appConfig.DEV_KEY_PATH;

  return {
    certificatePem: readConfiguredFile(fileSystem, certPath, `AFIP_${environment}_CERT_PATH`),
    privateKeyPem: readConfiguredFile(fileSystem, keyPath, `AFIP_${environment}_KEY_PATH`),
    cuit: appConfig.CUIT,
    production: appConfig.AFIP_PRODUCTION,
    ticketPath: ticketPathFor(certPath, appConfig.TA_CACHE_PATH),
    legacyCiphers: appConfig.TLS_LEGACY_CIPHERS ?? false,
  };
}

function loadCertificateStatus(settings: ArcaSettings): CertificateStatusMonitor {
  try {
    return createCertificateStatus(
      settings.certificatePem,
      settings.production ? "production" : "development",
    );
  } catch {
    const variable = settings.production ? "AFIP_PROD_CERT_PATH" : "AFIP_DEV_CERT_PATH";
    throw new ConfigurationError([
      `El archivo indicado en ${variable} no es un certificado X.509 PEM válido.`,
    ]);
  }
}

/**
 * Wires WSAA, the TA cache and WSFEv1 for one environment. The private key is
 * only used in this process to sign the access request: it is never sent.
 */
export function createArcaClient(
  settings: ArcaSettings,
  dependencies: ArcaClientDependencies = {},
): WsfeClient {
  const environment = environmentOf(settings.production);
  const endpoints = ARCA_ENDPOINTS[environment];
  const transport =
    dependencies.transport ?? createHttpsTransport({ legacyCiphers: settings.legacyCiphers });
  const now = dependencies.now ?? Date.now;

  const wsaa = createWsaaClient({
    url: endpoints.wsaa,
    certificatePem: settings.certificatePem,
    privateKeyPem: settings.privateKeyPem,
    transport,
    now,
  });

  const tickets = createTicketProvider({
    identity: {
      service: WSFE_SERVICE,
      environment,
      cuit: settings.cuit,
      certificateFingerprint: new X509Certificate(settings.certificatePem).fingerprint256,
    },
    login: () => wsaa.login(WSFE_SERVICE),
    filePath: settings.ticketPath,
    now,
    warn: dependencies.warn ?? ((message) => void process.stderr.write(`${message}\n`)),
  });

  return createWsfeClient({
    url: endpoints.wsfe,
    cuit: settings.cuit,
    transport,
    getCredentials: async () => {
      const { token, sign } = await tickets.getTicket();
      return { token, sign };
    },
    onCredentialsRejected: () => tickets.invalidate(),
  });
}

/**
 * Builds the shared client on first use. A configuration problem throws a
 * `ConfigurationError` on every call instead of crashing the server at startup,
 * so tools can report it.
 */
export function getDefaultArcaClient(dependencies: ArcaClientDependencies = {}): WsfeClient {
  if (!defaultClient) {
    const settings = loadArcaSettings(dependencies);
    const status = loadCertificateStatus(settings);
    defaultClient = createArcaClient(settings, dependencies);
    defaultCertificateStatus = status;
  }

  return defaultClient;
}

export function getDefaultCertificateStatus(): CertificateStatusMonitor {
  if (!defaultCertificateStatus) {
    getDefaultArcaClient();
  }

  return defaultCertificateStatus!;
}

// Lazy proxy: tools call `arca.getLastVoucher(...)`, but the configuration and
// the certificate are only read when a tool actually needs them.
const arca = new Proxy({} as WsfeClient, {
  get(_target, property) {
    const client = getDefaultArcaClient();
    return Reflect.get(client, property, client);
  },
});

export default arca;
