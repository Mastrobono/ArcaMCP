import { ArcaServiceError, ArcaTransportError, type ArcaMessage } from "./errors.js";
import { postSoap, soapEnvelope } from "./soap.js";
import type { SoapTransport } from "./transport.js";
import { child, childrenNamed, escapeXml, textOf, type XmlElement } from "./xml.js";

/**
 * WSFEv1 client, following "Manual para el desarrollador, RG 4291, Proyecto FE
 * v4.8" (revision of 2026-12-01):
 * https://www.afip.gob.ar/ws/documentacion/manuales/manual-desarrollador-ARCA-COMPG.pdf
 *
 * Requests are SOAP 1.1 documents in the namespace `http://ar.gov.afip.dif.FEV1/`
 * (the manual's request examples); the SOAPAction of each operation is that
 * namespace plus the operation name, as the service WSDL declares
 * (https://wswhomo.afip.gov.ar/wsfev1/service.asmx?WSDL).
 */

export const WSFE_NAMESPACE = "http://ar.gov.afip.dif.FEV1/";
const QUERY_TIMEOUT_MS = 30_000;
const AUTHORIZATION_TIMEOUT_MS = 60_000;

/** "No existen datos en nuestros registros" (manual, "Tratamiento de errores en el WS"). */
export const NO_DATA_ERROR_CODE = 602;
/** "No se corresponden token y firma" (same table): the TA is not usable anymore. */
export const BAD_TOKEN_ERROR_CODE = 600;

/** Error code for a FECAESolicitar whose answer was lost: ARCA may or may not have issued it. */
export const EMISSION_OUTCOME_UNKNOWN = "EMISSION_OUTCOME_UNKNOWN";

/** Network failures that happen before the request leaves this machine. */
const NEVER_SENT_CODES = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ENETUNREACH",
  "EHOSTUNREACH",
]);

export interface WsfeCredentials {
  token: string;
  sign: string;
}

export interface WsfeClientOptions {
  url: string;
  cuit: string;
  transport: SoapTransport;
  getCredentials: () => Promise<WsfeCredentials>;
  /** Called when ARCA rejects the token and sign, so the next call asks WSAA again. */
  onCredentialsRejected?: () => Promise<void>;
}

// ---------------------------------------------------------------------------
// Reading answers
// ---------------------------------------------------------------------------

type Plain = Record<string, unknown>;

/** Parses a numeric field; keeps the original text if ARCA sends something unexpected. */
function numberOrText(value: string): number | string {
  if (value.trim() === "") return value;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : value;
}

/** Reads the direct children of an element, turning the listed fields into numbers. */
function readFields(element: XmlElement | undefined, numeric: readonly string[] = []): Plain {
  const result: Plain = {};
  for (const field of element?.children ?? []) {
    if (field.children.length > 0) continue;
    result[field.name] = numeric.includes(field.name) ? numberOrText(field.text) : field.text;
  }
  return result;
}

/** An array wrapper such as `<Errors><Err>…</Err></Errors>`. Always an array, even with one item. */
function readList(
  wrapper: XmlElement | undefined,
  itemName: string,
  numeric: readonly string[] = [],
): Plain[] {
  return childrenNamed(wrapper, itemName).map((item) => readFields(item, numeric));
}

function readMessages(wrapper: XmlElement | undefined, itemName: string): ArcaMessage[] {
  return readList(wrapper, itemName, ["Code"]).map((item) => ({
    Code: item.Code as number | string,
    Msg: String(item.Msg ?? ""),
  }));
}

const VOUCHER_NUMBERS = [
  "Concepto",
  "DocTipo",
  "DocNro",
  "CbteDesde",
  "CbteHasta",
  "ImpTotal",
  "ImpTotConc",
  "ImpNeto",
  "ImpOpEx",
  "ImpTrib",
  "ImpIVA",
  "MonCotiz",
  "CondicionIVAReceptorId",
  "PtoVta",
  "CbteTipo",
] as const;

/** ResultGet of FECompConsultar: the FECAEDetRequest fields plus the authorization data. */
function readVoucherDetail(resultGet: XmlElement): Plain {
  const detail = readFields(resultGet, VOUCHER_NUMBERS);
  const lists: Array<[string, string, readonly string[]]> = [
    ["CbtesAsoc", "CbteAsoc", ["Tipo", "PtoVta", "Nro"]],
    ["Tributos", "Tributo", ["Id", "BaseImp", "Alic", "Importe"]],
    ["Iva", "AlicIva", ["Id", "BaseImp", "Importe"]],
    ["Opcionales", "Opcional", []],
    ["Compradores", "Comprador", ["DocTipo", "DocNro", "Porcentaje"]],
    ["Actividades", "Actividad", ["Id"]],
    ["Observaciones", "Obs", ["Code"]],
  ];
  for (const [wrapper, item, numeric] of lists) {
    const element = child(resultGet, wrapper);
    if (element) detail[wrapper] = readList(element, item, numeric);
  }
  const period = child(resultGet, "PeriodoAsoc");
  if (period) detail.PeriodoAsoc = readFields(period);
  return detail;
}

// ---------------------------------------------------------------------------
// Writing requests
// ---------------------------------------------------------------------------

/** Doubles go as plain decimals: never in exponent notation, which xsd:double parsers may reject. */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) {
    throw new Error(`Número inválido para ARCA: ${value}`);
  }
  if (Math.abs(value) >= 1e15) {
    throw new Error(`Número fuera de rango para ARCA: ${value}`);
  }
  const text = String(value);
  return /e/i.test(text) ? value.toFixed(10).replace(/\.?0+$/, "") : text;
}

function element(name: string, value: unknown): string {
  if (value === undefined || value === null) return "";
  const text = typeof value === "number" ? formatNumber(value) : escapeXml(String(value));
  return `<ar:${name}>${text}</ar:${name}>`;
}

function group(name: string, items: unknown, itemName: string, fields: readonly string[]): string {
  if (!Array.isArray(items) || items.length === 0) return "";
  const body = items
    .map(
      (item: Plain) =>
        `<ar:${itemName}>${fields.map((field) => element(field, item[field])).join("")}</ar:${itemName}>`,
    )
    .join("");
  return `<ar:${name}>${body}</ar:${name}>`;
}

/**
 * Data of one voucher, as the create tools receive it (the same shape the tools always
 * used): arrays without their wrapper element (`Iva: [{ Id, BaseImp, Importe }]`).
 */
export interface VoucherRequest {
  PtoVta: number;
  CbteTipo: number;
  CantReg?: number;
  Concepto: number;
  DocTipo: number;
  DocNro?: number;
  CbteDesde: number;
  CbteHasta: number;
  CbteFch?: string;
  ImpTotal: number;
  ImpTotConc: number;
  ImpNeto: number;
  ImpOpEx: number;
  ImpTrib: number;
  ImpIVA: number;
  FchServDesde?: string;
  FchServHasta?: string;
  FchVtoPago?: string;
  MonId: string;
  MonCotiz?: number;
  CanMisMonExt?: string;
  CondicionIVAReceptorId?: number;
  CbtesAsoc?: Array<{ Tipo: number; PtoVta: number; Nro: number; Cuit?: string; CbteFch?: string }>;
  Tributos?: Array<{ Id: number; Desc?: string; BaseImp: number; Alic: number; Importe: number }>;
  Iva?: Array<{ Id: number; BaseImp: number; Importe: number }>;
  Opcionales?: Array<{ Id: string; Valor: string }>;
}

/**
 * The FECAEDetRequest in the order of the WSDL sequence (FEDetRequest), which
 * the manual's request example also follows. Unknown fields are not sent.
 * DocNro is mandatory in the WSDL: a consumidor final without identification
 * goes with DocTipo 99 and DocNro 0.
 */
export function buildVoucherDetail(voucher: VoucherRequest): string {
  return [
    element("Concepto", voucher.Concepto),
    element("DocTipo", voucher.DocTipo),
    element("DocNro", voucher.DocNro ?? 0),
    element("CbteDesde", voucher.CbteDesde),
    element("CbteHasta", voucher.CbteHasta),
    element("CbteFch", voucher.CbteFch),
    element("ImpTotal", voucher.ImpTotal),
    element("ImpTotConc", voucher.ImpTotConc),
    element("ImpNeto", voucher.ImpNeto),
    element("ImpOpEx", voucher.ImpOpEx),
    element("ImpTrib", voucher.ImpTrib),
    element("ImpIVA", voucher.ImpIVA),
    element("FchServDesde", voucher.FchServDesde),
    element("FchServHasta", voucher.FchServHasta),
    element("FchVtoPago", voucher.FchVtoPago),
    element("MonId", voucher.MonId),
    element("MonCotiz", voucher.MonCotiz),
    element("CanMisMonExt", voucher.CanMisMonExt),
    element("CondicionIVAReceptorId", voucher.CondicionIVAReceptorId),
    group("CbtesAsoc", voucher.CbtesAsoc, "CbteAsoc", ["Tipo", "PtoVta", "Nro", "Cuit", "CbteFch"]),
    group("Tributos", voucher.Tributos, "Tributo", ["Id", "Desc", "BaseImp", "Alic", "Importe"]),
    group("Iva", voucher.Iva, "AlicIva", ["Id", "BaseImp", "Importe"]),
    group("Opcionales", voucher.Opcionales, "Opcional", ["Id", "Valor"]),
  ].join("");
}

export function buildFecaeSolicitarBody(voucher: VoucherRequest): string {
  const header =
    element("CantReg", voucher.CantReg ?? 1) +
    element("PtoVta", voucher.PtoVta) +
    element("CbteTipo", voucher.CbteTipo);
  return (
    `<ar:FeCAEReq><ar:FeCabReq>${header}</ar:FeCabReq>` +
    `<ar:FeDetReq><ar:FECAEDetRequest>${buildVoucherDetail(voucher)}</ar:FECAEDetRequest></ar:FeDetReq>` +
    `</ar:FeCAEReq>`
  );
}

export function buildWsfeEnvelope(
  operation: string,
  auth: (WsfeCredentials & { cuit: string }) | undefined,
  body = "",
): string {
  const authXml = auth
    ? `<ar:Auth>${element("Token", auth.token)}${element("Sign", auth.sign)}${element("Cuit", auth.cuit)}</ar:Auth>`
    : "";
  return soapEnvelope(
    { ar: WSFE_NAMESPACE },
    `<ar:${operation}>${authXml}${body}</ar:${operation}>`,
  );
}

/** `20261231` → `2026-12-31`, the CAEFchVto format the create tools always returned. */
export function formatAfipDate(value: string): string {
  return value.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
}

// ---------------------------------------------------------------------------
// The client
// ---------------------------------------------------------------------------

export interface CreateVoucherResult {
  CAE: string;
  CAEFchVto: string;
  /** Present when ARCA approved the voucher with observations. */
  Observaciones?: ArcaMessage[];
}

export function createWsfeClient(options: WsfeClientOptions) {
  const { url, cuit, transport } = options;

  /** Calls an operation and returns its `<Operation>Result` element, raising ARCA's `Errors`. */
  async function call(
    operation: string,
    body = "",
    settings: {
      authenticated?: boolean;
      timeoutMs?: number;
      tolerate?: (errors: ArcaMessage[]) => boolean;
    } = {},
  ): Promise<XmlElement> {
    const authenticated = settings.authenticated ?? true;
    const auth = authenticated ? { ...(await options.getCredentials()), cuit } : undefined;

    const outcome = await postSoap(transport, {
      url,
      soapAction: `${WSFE_NAMESPACE}${operation}`,
      body: buildWsfeEnvelope(operation, auth, body),
      timeoutMs: settings.timeoutMs ?? QUERY_TIMEOUT_MS,
    });

    if (outcome.fault) {
      throw new ArcaServiceError(operation, {
        errors: [{ Code: outcome.fault.code, Msg: outcome.fault.message }],
      });
    }

    const result = child(child(outcome.body, `${operation}Response`), `${operation}Result`);
    if (!result) {
      throw new ArcaTransportError(`ARCA respondió a ${operation} sin resultado.`, "BAD_RESPONSE");
    }

    const errors = readMessages(child(result, "Errors"), "Err");
    if (errors.length > 0 && !settings.tolerate?.(errors)) {
      if (errors.some((error) => Number(error.Code) === BAD_TOKEN_ERROR_CODE)) {
        await options.onCredentialsRejected?.();
      }
      throw new ArcaServiceError(operation, {
        errors,
        events: readMessages(child(result, "Events"), "Evt"),
      });
    }
    return result;
  }

  const hasNoData = (errors: ArcaMessage[]) =>
    errors.every((error) => Number(error.Code) === NO_DATA_ERROR_CODE);

  async function catalog(
    operation: string,
    itemName: string,
    numeric: readonly string[],
  ): Promise<Plain[]> {
    const result = await call(operation);
    return readList(child(result, "ResultGet"), itemName, numeric);
  }

  async function getLastVoucher(salesPoint: number, voucherType: number): Promise<number> {
    const result = await call(
      "FECompUltimoAutorizado",
      element("PtoVta", salesPoint) + element("CbteTipo", voucherType),
    );
    const number = numberOrText(textOf(result, "CbteNro") ?? "");
    if (typeof number !== "number") {
      throw new ArcaTransportError(
        "ARCA no informó el último número de comprobante.",
        "BAD_RESPONSE",
      );
    }
    return number;
  }

  async function createVoucher(
    voucher: VoucherRequest,
    fullResponse = false,
  ): Promise<CreateVoucherResult | Plain> {
    // Get the TA first: a WSAA failure must not look like a lost authorization.
    await options.getCredentials();

    let result: XmlElement;
    try {
      result = await call("FECAESolicitar", buildFecaeSolicitarBody(voucher), {
        timeoutMs: AUTHORIZATION_TIMEOUT_MS,
        tolerate: () => true,
      });
    } catch (error) {
      // The request may have reached ARCA and been authorized before the
      // connection failed. Repeating it could issue a second voucher.
      if (error instanceof ArcaTransportError && !NEVER_SENT_CODES.has(error.code ?? "")) {
        throw new ArcaTransportError(
          `${error.message} No se sabe si ARCA autorizó el comprobante.`,
          EMISSION_OUTCOME_UNKNOWN,
        );
      }
      throw error;
    }

    const errors = readMessages(child(result, "Errors"), "Err");
    const header = readFields(child(result, "FeCabResp"), [
      "Cuit",
      "PtoVta",
      "CbteTipo",
      "CantReg",
    ]);
    const details = childrenNamed(child(result, "FeDetResp"), "FECAEDetResponse").map(
      (detail): Plain & { Observaciones: ArcaMessage[] } => ({
        ...readFields(detail, ["Concepto", "DocTipo", "DocNro", "CbteDesde", "CbteHasta"]),
        Observaciones: readMessages(child(detail, "Observaciones"), "Obs"),
      }),
    );
    const events = readMessages(child(result, "Events"), "Evt");
    const first = details[0];

    if (errors.some((error) => Number(error.Code) === BAD_TOKEN_ERROR_CODE)) {
      await options.onCredentialsRejected?.();
    }

    const approved =
      errors.length === 0 &&
      first !== undefined &&
      first.Resultado === "A" &&
      typeof first.CAE === "string" &&
      first.CAE !== "";

    if (!approved) {
      throw new ArcaServiceError("FECAESolicitar", {
        errors,
        observations: first?.Observaciones ?? [],
        events,
        fallback: `ARCA no autorizó el comprobante (resultado ${String(first?.Resultado ?? header.Resultado ?? "desconocido")}).`,
      });
    }

    if (fullResponse) {
      return {
        FeCabResp: header,
        FeDetResp: { FECAEDetResponse: details.length === 1 ? first : details },
        ...(events.length > 0 ? { Events: events } : {}),
      };
    }

    return {
      CAE: first.CAE,
      CAEFchVto: formatAfipDate(String(first.CAEFchVto ?? "")),
      ...(first.Observaciones.length > 0 ? { Observaciones: first.Observaciones } : {}),
    };
  }

  return {
    /** FEDummy: health of ARCA's application, database and authentication servers. No TA needed. */
    async getServerStatus(): Promise<Plain> {
      return readFields(await call("FEDummy", "", { authenticated: false }));
    },

    getLastVoucher,

    async getVoucherInfo(
      number: number,
      salesPoint: number,
      voucherType: number,
    ): Promise<Plain | null> {
      const result = await call(
        "FECompConsultar",
        `<ar:FeCompConsReq>${element("CbteTipo", voucherType)}${element("CbteNro", number)}${element("PtoVta", salesPoint)}</ar:FeCompConsReq>`,
        { tolerate: hasNoData },
      );
      const resultGet = child(result, "ResultGet");
      return resultGet ? readVoucherDetail(resultGet) : null;
    },

    /** ARCA answers 602 instead of an empty list when there are no sales points. */
    async getSalesPoints(): Promise<Plain[]> {
      const result = await call("FEParamGetPtosVenta", "", { tolerate: hasNoData });
      return readList(child(result, "ResultGet"), "PtoVenta", ["Nro"]);
    },

    getVoucherTypes: () => catalog("FEParamGetTiposCbte", "CbteTipo", ["Id"]),
    getConceptTypes: () => catalog("FEParamGetTiposConcepto", "ConceptoTipo", ["Id"]),
    getDocumentTypes: () => catalog("FEParamGetTiposDoc", "DocTipo", ["Id"]),
    // The WSDL types IvaTipo, Moneda and OpcionalTipo ids as strings ("5", "PES", "2101").
    getAliquotTypes: () => catalog("FEParamGetTiposIva", "IvaTipo", []),
    getCurrenciesTypes: () => catalog("FEParamGetTiposMonedas", "Moneda", []),
    getOptionsTypes: () => catalog("FEParamGetTiposOpcional", "OpcionalTipo", []),
    getTaxTypes: () => catalog("FEParamGetTiposTributos", "TributoTipo", ["Id"]),

    /** FEParamGetCotizacion, keeping the `{ ResultGet }` envelope the tool always returned. */
    async getExchangeRate(currencyId: string, date?: string): Promise<Plain> {
      const result = await call(
        "FEParamGetCotizacion",
        element("MonId", currencyId) + element("FchCotiz", date),
      );
      return { ResultGet: readFields(child(result, "ResultGet"), ["MonCotiz"]) };
    },

    /**
     * FEParamGetCondicionIvaReceptor. Without ClaseCmp ARCA lists every voucher
     * class. 5 is "Consumidor Final" (manual, table "Condición Frente al IVA del
     * receptor").
     */
    async getTaxConditionTypes(voucherClass?: string): Promise<Plain> {
      const result = await call(
        "FEParamGetCondicionIvaReceptor",
        element("ClaseCmp", voucherClass),
      );
      return {
        ResultGet: {
          CondicionIvaReceptor: readList(child(result, "ResultGet"), "CondicionIvaReceptor", [
            "Id",
          ]),
        },
      };
    },

    createVoucher,

    /** Asks for the last number and authorizes the next one. */
    async createNextVoucher(voucher: Omit<VoucherRequest, "CbteDesde" | "CbteHasta">) {
      const voucherNumber = (await getLastVoucher(voucher.PtoVta, voucher.CbteTipo)) + 1;
      const result = (await createVoucher({
        ...voucher,
        CbteDesde: voucherNumber,
        CbteHasta: voucherNumber,
      })) as CreateVoucherResult;
      return { ...result, voucherNumber };
    },
  };
}

export type WsfeClient = ReturnType<typeof createWsfeClient>;
