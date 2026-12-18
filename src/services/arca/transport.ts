import https from "node:https";
import { assertArcaUrl } from "./endpoints.js";
import { ArcaTransportError } from "./errors.js";

export interface SoapRequest {
  url: string;
  soapAction: string;
  body: string;
  timeoutMs: number;
}

export interface SoapResponse {
  status: number;
  body: string;
}

/** Sends one SOAP 1.1 POST. Tests replace it with a fake; nothing else does I/O. */
export type SoapTransport = (request: SoapRequest) => Promise<SoapResponse>;

export interface HttpsTransportOptions {
  /**
   * Lowers OpenSSL's security level to 1 for ARCA's hosts only. Some ARCA
   * servers have answered with Diffie-Hellman parameters that Node rejects
   * ("dh key too small"). Off by default; use it only if that error appears.
   */
  legacyCiphers?: boolean;
}

/** ARCA's answers are a few kilobytes; anything far larger is not a SOAP reply. */
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

const NETWORK_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "EPIPE",
  "EPROTO",
]);

function describe(error: unknown): ArcaTransportError {
  const code = (error as { code?: unknown })?.code;
  const known = typeof code === "string" ? code : undefined;
  const reason = known && NETWORK_CODES.has(known) ? known : (known ?? "error de red");
  return new ArcaTransportError(`No se pudo hablar con ARCA: ${reason}.`, known);
}

/**
 * The real transport: HTTPS with certificate and hostname verification (Node's
 * defaults), no redirects, a timeout, and only to ARCA's hosts. It never logs
 * the request, which carries the token and the sign.
 */
export function createHttpsTransport(options: HttpsTransportOptions = {}): SoapTransport {
  return (request) =>
    new Promise((resolve, reject) => {
      let url: URL;
      try {
        url = assertArcaUrl(request.url);
      } catch (error) {
        reject(error);
        return;
      }

      const payload = Buffer.from(request.body, "utf8");
      const outgoing = https.request(
        url,
        {
          method: "POST",
          headers: {
            "Content-Type": "text/xml; charset=utf-8",
            "Content-Length": payload.length,
            SOAPAction: `"${request.soapAction}"`,
          },
          timeout: request.timeoutMs,
          ...(options.legacyCiphers ? { ciphers: "DEFAULT@SECLEVEL=1" } : {}),
        },
        (incoming) => {
          const chunks: Buffer[] = [];
          let size = 0;
          incoming.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_RESPONSE_BYTES) {
              incoming.destroy();
              reject(
                new ArcaTransportError("La respuesta de ARCA es demasiado grande.", "TOO_LARGE"),
              );
              return;
            }
            chunks.push(chunk);
          });
          incoming.on("error", (error) => reject(describe(error)));
          incoming.on("end", () =>
            resolve({
              status: incoming.statusCode ?? 0,
              body: Buffer.concat(chunks).toString("utf8"),
            }),
          );
        },
      );

      outgoing.on("timeout", () => {
        outgoing.destroy(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }));
      });
      outgoing.on("error", (error) => reject(describe(error)));
      outgoing.end(payload);
    });
}
