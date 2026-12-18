import { ArcaTransportError } from "./errors.js";
import type { SoapRequest, SoapTransport } from "./transport.js";
import { child, descend, parseXml, textOf, type XmlElement } from "./xml.js";

export const SOAP_11_NAMESPACE = "http://schemas.xmlsoap.org/soap/envelope/";

export interface SoapFault {
  code: string;
  message: string;
}

export type SoapOutcome =
  { body: XmlElement; fault?: undefined } | { body?: undefined; fault: SoapFault };

/** Builds a SOAP 1.1 envelope around an already serialized body. */
export function soapEnvelope(namespaces: Record<string, string>, body: string): string {
  const declarations = Object.entries({ soapenv: SOAP_11_NAMESPACE, ...namespaces })
    .map(([prefix, uri]) => `xmlns:${prefix}="${uri}"`)
    .join(" ");
  return `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope ${declarations}><soapenv:Header/><soapenv:Body>${body}</soapenv:Body></soapenv:Envelope>`;
}

function readFault(fault: XmlElement): SoapFault {
  // SOAP 1.1: faultcode/faultstring. SOAP 1.2: Code/Value and Reason/Text.
  const code = textOf(fault, "faultcode") ?? descend(fault, ["Code", "Value"])?.text ?? "";
  const message = textOf(fault, "faultstring") ?? descend(fault, ["Reason", "Text"])?.text ?? "";
  return {
    code: code.replace(/^.*:/, "") || "soap.fault",
    message: message || "Error SOAP sin detalle.",
  };
}

/**
 * Sends a SOAP request and returns the `Body` element or the SOAP fault. Any
 * answer that is not a SOAP envelope (an HTML error page, an empty 503) is a
 * transport error.
 */
export async function postSoap(
  transport: SoapTransport,
  request: SoapRequest,
): Promise<SoapOutcome> {
  const response = await transport(request);

  let body: XmlElement | undefined;
  try {
    body = child(parseXml(response.body), "Body");
  } catch {
    body = undefined;
  }

  if (!body) {
    throw new ArcaTransportError(
      `ARCA respondió HTTP ${response.status} sin un mensaje SOAP válido.`,
      `HTTP_${response.status}`,
    );
  }

  const fault = child(body, "Fault");
  if (fault) {
    return { fault: readFault(fault) };
  }

  if (response.status !== 200) {
    throw new ArcaTransportError(
      `ARCA respondió HTTP ${response.status}.`,
      `HTTP_${response.status}`,
    );
  }

  return { body };
}
