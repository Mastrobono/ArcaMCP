/**
 * ARCA web service endpoints. These four hosts are the only ones ArcaMCP ever
 * contacts: `assertArcaUrl()` rejects anything else before a request leaves the
 * process.
 *
 * Sources:
 * - WSAA: "WSAA Manual del Desarrollador", publicación 20.2.19, chapter 9 (curl
 *   example against https://wsaahomo.afip.gov.ar/ws/services/LoginCms) and the
 *   WSDL in "Especificación Técnica del WSAA" 1.2.2 (service address
 *   https://wsaa.afip.gov.ar/ws/services/LoginCms).
 *   https://www.afip.gob.ar/ws/WSAA/WSAAmanualDev.pdf
 *   https://www.afip.gob.ar/ws/WSAA/Especificacion_Tecnica_WSAA_1.2.2.pdf
 *   The same manual's FAQ (10.1) also lists wsaahomo.arca.gov.ar and
 *   wsaa.arca.gov.ar; the afip.gov.ar hosts are the ones every example uses.
 * - WSFEv1: "Manual para el desarrollador, RG 4291, Proyecto FE v4.8", revision
 *   of 2026-12-01, section "Dirección URL".
 *   https://www.afip.gob.ar/ws/documentacion/manuales/manual-desarrollador-ARCA-COMPG.pdf
 */

export type ArcaEnvironment = "homologacion" | "produccion";

export interface ArcaEndpoints {
  wsaa: string;
  wsfe: string;
}

export const ARCA_ENDPOINTS: Readonly<Record<ArcaEnvironment, ArcaEndpoints>> = {
  homologacion: {
    wsaa: "https://wsaahomo.afip.gov.ar/ws/services/LoginCms",
    wsfe: "https://wswhomo.afip.gov.ar/wsfev1/service.asmx",
  },
  produccion: {
    wsaa: "https://wsaa.afip.gov.ar/ws/services/LoginCms",
    wsfe: "https://servicios1.afip.gov.ar/wsfev1/service.asmx",
  },
};

const ALLOWED_HOSTS = new Set(
  Object.values(ARCA_ENDPOINTS).flatMap((endpoints) =>
    Object.values(endpoints).map((url) => new URL(url).host),
  ),
);

/** Throws unless the URL is HTTPS and points at one of ARCA's web service hosts. */
export function assertArcaUrl(url: string): URL {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || !ALLOWED_HOSTS.has(parsed.host)) {
    throw new Error(`ArcaMCP solo se conecta a los web services de ARCA, no a ${parsed.host}.`);
  }
  return parsed;
}

export function environmentOf(production: boolean): ArcaEnvironment {
  return production ? "produccion" : "homologacion";
}
