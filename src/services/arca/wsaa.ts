import { createPrivateKey } from "node:crypto";
import forge from "node-forge";
import { ArcaTransportError, WsaaError } from "./errors.js";
import { postSoap, soapEnvelope } from "./soap.js";
import type { SoapTransport } from "./transport.js";
import { child, descend, escapeXml, parseXml, textOf } from "./xml.js";

/**
 * WSAA (Web Service de Autenticación y Autorización), following
 * "Especificación Técnica del WSAA" 1.2.2 and the "WSAA Manual del
 * Desarrollador" 20.2.19:
 * https://www.afip.gob.ar/ws/WSAA/Especificacion_Tecnica_WSAA_1.2.2.pdf
 * https://www.afip.gob.ar/ws/WSAA/WSAAmanualDev.pdf
 *
 * 1. Build the TRA (loginTicketRequest) for a service.
 * 2. Sign it locally as CMS SignedData with the content attached (the same as
 *    `openssl cms -sign -nodetach`). The private key never leaves this process.
 * 3. Send the CMS in base64 to `loginCms` and read token, sign and
 *    expirationTime from the loginTicketResponse. A TA lasts 12 hours.
 */

/** The WSDL namespace of `loginCms` (Especificación Técnica 1.2.2, "WSDL del WSAA"). */
const WSAA_NAMESPACE = "http://wsaa.view.sua.dvadac.desein.afip.gov";
/** SOAPAction used in the manual's curl example (chapter 9). */
const WSAA_SOAP_ACTION = "urn:LoginCms";
const WSAA_TIMEOUT_MS = 30_000;

/**
 * generationTime may be up to 24 hours old and expirationTime up to 24 hours
 * ahead. The FAQ (10.9) recommends backdating a few minutes for clock skew.
 */
const TRA_SKEW_MS = 10 * 60 * 1000;

/** Argentina has no daylight saving time: every timestamp goes as UTC-3. */
const ARGENTINA_OFFSET_MS = -3 * 60 * 60 * 1000;

export interface AccessTicket {
  token: string;
  sign: string;
  generationTime: string;
  expirationTime: string;
}

const pad = (value: number) => String(value).padStart(2, "0");

/** Formats an instant as `2026-12-18T09:30:00-03:00`, the format of the manual's examples. */
export function formatArgentinaDateTime(instantMs: number): string {
  const local = new Date(instantMs + ARGENTINA_OFFSET_MS);
  return (
    `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}` +
    `T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}-03:00`
  );
}

/**
 * The TRA without `source` and `destination`: both are optional and the FAQ
 * (10.5) recommends leaving them out.
 */
export function buildTra(service: string, nowMs: number): string {
  if (!/^[A-Za-z][A-Za-z0-9_]{2,31}$/.test(service)) {
    throw new Error(`Nombre de servicio inválido para WSAA: ${service}`);
  }
  const uniqueId = Math.floor(nowMs / 1000) % 2 ** 32;
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<loginTicketRequest version="1.0"><header>' +
    `<uniqueId>${uniqueId}</uniqueId>` +
    `<generationTime>${formatArgentinaDateTime(nowMs - TRA_SKEW_MS)}</generationTime>` +
    `<expirationTime>${formatArgentinaDateTime(nowMs + TRA_SKEW_MS)}</expirationTime>` +
    `</header><service>${service}</service></loginTicketRequest>`
  );
}

/**
 * Signs the TRA as CMS SignedData (content attached, signer certificate
 * included, signed attributes contentType, messageDigest and signingTime) and
 * returns its DER in base64. Uses SHA-256: the CMS in the developer manual's
 * OpenSSL example (chapter 5) is signed with SHA-256.
 */
export function signTra(tra: string, certificatePem: string, privateKeyPem: string): string {
  const certificate = forge.pki.certificateFromPem(certificatePem);
  // Node reads PKCS#1 and PKCS#8 alike; forge gets it as PKCS#1.
  const pkcs1 = createPrivateKey(privateKeyPem).export({ type: "pkcs1", format: "pem" }).toString();
  const privateKey = forge.pki.privateKeyFromPem(pkcs1);

  const signed = forge.pkcs7.createSignedData();
  signed.content = forge.util.createBuffer(tra, "utf8");
  signed.addCertificate(certificate);
  signed.addSigner({
    key: privateKey,
    certificate,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      // forge fills messageDigest and signingTime when it signs.
      { type: forge.pki.oids.signingTime },
    ],
  });
  signed.sign();

  const der = forge.asn1.toDer(signed.toAsn1()).getBytes();
  return forge.util.encode64(der);
}

export function buildLoginCmsEnvelope(cmsBase64: string): string {
  return soapEnvelope(
    { wsaa: WSAA_NAMESPACE },
    `<wsaa:loginCms><wsaa:in0>${escapeXml(cmsBase64)}</wsaa:in0></wsaa:loginCms>`,
  );
}

/** Reads the TA out of the loginTicketResponse document returned by `loginCms`. */
export function parseLoginTicketResponse(xml: string): AccessTicket {
  const response = parseXml(xml);
  const header = child(response, "header");
  const credentials = child(response, "credentials");
  const token = textOf(credentials, "token");
  const sign = textOf(credentials, "sign");
  const generationTime = textOf(header, "generationTime");
  const expirationTime = textOf(header, "expirationTime");

  if (!token || !sign || !expirationTime || !Number.isFinite(Date.parse(expirationTime))) {
    throw new ArcaTransportError("WSAA devolvió un ticket de acceso incompleto.", "BAD_TA");
  }

  return {
    token,
    sign,
    generationTime: generationTime ?? "",
    expirationTime: new Date(Date.parse(expirationTime)).toISOString(),
  };
}

export interface WsaaClientOptions {
  url: string;
  certificatePem: string;
  privateKeyPem: string;
  transport: SoapTransport;
  now?: () => number;
}

export function createWsaaClient(options: WsaaClientOptions) {
  const now = options.now ?? Date.now;

  return {
    /** Asks WSAA for a new TA. Callers must cache it: WSAA refuses a new one while it is valid. */
    async login(service: string): Promise<AccessTicket> {
      const tra = buildTra(service, now());
      const cms = signTra(tra, options.certificatePem, options.privateKeyPem);
      const outcome = await postSoap(options.transport, {
        url: options.url,
        soapAction: WSAA_SOAP_ACTION,
        body: buildLoginCmsEnvelope(cms),
        timeoutMs: WSAA_TIMEOUT_MS,
      });

      if (outcome.fault) {
        throw new WsaaError(outcome.fault.code, outcome.fault.message);
      }

      const ticketXml = descend(outcome.body, ["loginCmsResponse", "loginCmsReturn"])?.text;
      if (!ticketXml) {
        throw new ArcaTransportError("WSAA respondió sin ticket de acceso.", "BAD_TA");
      }
      return parseLoginTicketResponse(ticketXml);
    },
  };
}

export type WsaaClient = ReturnType<typeof createWsaaClient>;
