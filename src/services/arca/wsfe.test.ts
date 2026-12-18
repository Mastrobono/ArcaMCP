import { describe, expect, it, vi } from "vitest";
import * as fixtures from "./__fixtures__/soapResponses.js";
import { ArcaServiceError, ArcaTransportError } from "./errors.js";
import type { SoapRequest, SoapResponse } from "./transport.js";
import {
  buildFecaeSolicitarBody,
  buildWsfeEnvelope,
  createWsfeClient,
  EMISSION_OUTCOME_UNKNOWN,
  formatNumber,
  type VoucherRequest,
} from "./wsfe.js";

const URL = "https://wswhomo.afip.gov.ar/wsfev1/service.asmx";
const CUIT = "20000000001";
const TOKEN = "PD94bWwgdG9rZW4=";
const SIGN = "c2lnbmF0dXJl";

function fakeArca(...answers: Array<SoapResponse | string | Error>) {
  const requests: SoapRequest[] = [];
  const queue = [...answers];
  const transport = vi.fn(async (request: SoapRequest) => {
    requests.push(request);
    const next = queue.shift();
    if (next === undefined) throw new Error("unexpected request");
    if (next instanceof Error) throw next;
    return typeof next === "string" ? { status: 200, body: next } : next;
  });
  const onCredentialsRejected = vi.fn(async () => {});
  const getCredentials = vi.fn(async () => ({ token: TOKEN, sign: SIGN }));
  const client = createWsfeClient({
    url: URL,
    cuit: CUIT,
    transport,
    getCredentials,
    onCredentialsRejected,
  });
  return { client, requests, transport, getCredentials, onCredentialsRejected };
}

// Factura C to consumidor final, the only voucher this fork is meant to issue.
const facturaC: VoucherRequest = {
  PtoVta: 3,
  CbteTipo: 11,
  Concepto: 2,
  DocTipo: 99,
  CbteDesde: 8,
  CbteHasta: 8,
  CbteFch: "20261218",
  ImpTotal: 150000.5,
  ImpTotConc: 0,
  ImpNeto: 150000.5,
  ImpOpEx: 0,
  ImpTrib: 0,
  ImpIVA: 0,
  FchServDesde: "20261101",
  FchServHasta: "20261130",
  FchVtoPago: "20261228",
  MonId: "PES",
  MonCotiz: 1,
  CondicionIVAReceptorId: 5,
};

function withoutVoucherNumbers(voucher: VoucherRequest) {
  const copy: Partial<VoucherRequest> = { ...voucher };
  delete copy.CbteDesde;
  delete copy.CbteHasta;
  return copy as Omit<VoucherRequest, "CbteDesde" | "CbteHasta">;
}

const elementOrder = (xml: string) => [...xml.matchAll(/<ar:(\w+)>/g)].map((match) => match[1]);

describe("WSFEv1 requests", () => {
  it("builds the envelope with Auth in the FEV1 namespace", () => {
    const envelope = buildWsfeEnvelope(
      "FECompUltimoAutorizado",
      { token: "t<1>", sign: "s&2", cuit: CUIT },
      "<ar:PtoVta>3</ar:PtoVta>",
    );

    expect(envelope).toContain('xmlns:ar="http://ar.gov.afip.dif.FEV1/"');
    expect(envelope).toContain(
      "<ar:FECompUltimoAutorizado><ar:Auth><ar:Token>t&lt;1&gt;</ar:Token><ar:Sign>s&amp;2</ar:Sign><ar:Cuit>20000000001</ar:Cuit></ar:Auth><ar:PtoVta>3</ar:PtoVta></ar:FECompUltimoAutorizado>",
    );
  });

  it("serializes FECAEDetRequest in the order of the WSDL sequence", () => {
    const body = buildFecaeSolicitarBody({
      ...facturaC,
      Tributos: [{ Id: 99, Desc: "Municipal", BaseImp: 100, Alic: 1, Importe: 1 }],
      CbtesAsoc: [{ Tipo: 11, PtoVta: 3, Nro: 7 }],
      Opcionales: [{ Id: "2101", Valor: "x" }],
    });

    expect(elementOrder(body)).toEqual([
      "FeCAEReq",
      "FeCabReq",
      "CantReg",
      "PtoVta",
      "CbteTipo",
      "FeDetReq",
      "FECAEDetRequest",
      "Concepto",
      "DocTipo",
      "DocNro",
      "CbteDesde",
      "CbteHasta",
      "CbteFch",
      "ImpTotal",
      "ImpTotConc",
      "ImpNeto",
      "ImpOpEx",
      "ImpTrib",
      "ImpIVA",
      "FchServDesde",
      "FchServHasta",
      "FchVtoPago",
      "MonId",
      "MonCotiz",
      "CondicionIVAReceptorId",
      "CbtesAsoc",
      "CbteAsoc",
      "Tipo",
      "PtoVta",
      "Nro",
      "Tributos",
      "Tributo",
      "Id",
      "Desc",
      "BaseImp",
      "Alic",
      "Importe",
      "Opcionales",
      "Opcional",
      "Id",
      "Valor",
    ]);
  });

  it("sends a consumidor final without identification as DocTipo 99, DocNro 0 and condition 5", () => {
    const body = buildFecaeSolicitarBody(facturaC);

    expect(body).toContain(
      "<ar:CantReg>1</ar:CantReg><ar:PtoVta>3</ar:PtoVta><ar:CbteTipo>11</ar:CbteTipo>",
    );
    expect(body).toContain("<ar:DocTipo>99</ar:DocTipo><ar:DocNro>0</ar:DocNro>");
    expect(body).toContain("<ar:ImpTotal>150000.5</ar:ImpTotal>");
    expect(body).toContain("<ar:CondicionIVAReceptorId>5</ar:CondicionIVAReceptorId>");
    expect(body).not.toMatch(/<ar:Iva>|<ar:Tributos>|<ar:CbtesAsoc>|<ar:CanMisMonExt>/);
  });

  it("never writes numbers in exponent notation", () => {
    expect(formatNumber(123456789012.34)).toBe("123456789012.34");
    expect(() => formatNumber(1e21)).toThrow(/fuera de rango/);
    expect(formatNumber(1e-7)).toBe("0.0000001");
    expect(formatNumber(1180.25)).toBe("1180.25");
    expect(() => formatNumber(Number.NaN)).toThrow();
  });
});

describe("WSFEv1 queries", () => {
  it("FEDummy needs no credentials", async () => {
    const arca = fakeArca(fixtures.dummyOk);

    await expect(arca.client.getServerStatus()).resolves.toEqual({
      AppServer: "OK",
      DbServer: "OK",
      AuthServer: "OK",
    });
    expect(arca.getCredentials).not.toHaveBeenCalled();
    expect(arca.requests[0]).toMatchObject({
      url: URL,
      soapAction: "http://ar.gov.afip.dif.FEV1/FEDummy",
    });
    expect(arca.requests[0].body).not.toContain("<ar:Auth>");
  });

  it("FECompUltimoAutorizado returns the number", async () => {
    const arca = fakeArca(fixtures.lastVoucher(7));

    await expect(arca.client.getLastVoucher(3, 11)).resolves.toBe(7);
    expect(arca.requests[0].soapAction).toBe("http://ar.gov.afip.dif.FEV1/FECompUltimoAutorizado");
    expect(arca.requests[0].body).toContain(
      "<ar:PtoVta>3</ar:PtoVta><ar:CbteTipo>11</ar:CbteTipo>",
    );
    expect(arca.requests[0].body).toContain(`<ar:Token>${TOKEN}</ar:Token>`);
  });

  it("raises ARCA's Errors with their code, and never the credentials", async () => {
    const arca = fakeArca(fixtures.lastVoucherError);

    const error = (await arca.client
      .getLastVoucher(0, 11)
      .catch((caught: unknown) => caught)) as ArcaServiceError;

    expect(error).toBeInstanceOf(ArcaServiceError);
    expect(error.code).toBe(11002);
    expect(error.message).toBe("(11002) Debe ser un punto de venta habilitado en este WS.");
    expect(error.events).toEqual([{ Code: 1, Msg: "Evento informativo" }]);
    expect(JSON.stringify({ ...error, message: error.message })).not.toMatch(
      new RegExp(`${TOKEN}|${SIGN}`),
    );
  });

  it("forgets the credentials when ARCA rejects the token", async () => {
    const arca = fakeArca(fixtures.badToken);

    await expect(arca.client.getLastVoucher(3, 11)).rejects.toMatchObject({ code: 600 });
    expect(arca.onCredentialsRejected).toHaveBeenCalledTimes(1);
  });

  it("FECompConsultar reads the voucher with numbers and lists", async () => {
    const arca = fakeArca(fixtures.voucherInfo);

    const voucher = await arca.client.getVoucherInfo(7, 3, 11);

    expect(arca.requests[0].body).toContain(
      "<ar:FeCompConsReq><ar:CbteTipo>11</ar:CbteTipo><ar:CbteNro>7</ar:CbteNro><ar:PtoVta>3</ar:PtoVta></ar:FeCompConsReq>",
    );
    expect(voucher).toMatchObject({
      Concepto: 2,
      DocTipo: 99,
      DocNro: 0,
      CbteDesde: 7,
      CbteFch: "20261201",
      ImpTotal: 150000.5,
      MonId: "PES",
      MonCotiz: 1,
      CondicionIVAReceptorId: 5,
      Resultado: "A",
      CodAutorizacion: "76123456789012",
      EmisionTipo: "CAE",
      FchVto: "20261211",
      PtoVta: 3,
      CbteTipo: 11,
      Tributos: [{ Id: 99, Desc: "Impuesto Municipal", BaseImp: 150, Alic: 5.2, Importe: 7.8 }],
      Observaciones: [{ Code: 10217, Msg: "Observación de ejemplo" }],
    });
  });

  it("FECompConsultar returns null when the voucher does not exist (602)", async () => {
    const arca = fakeArca(fixtures.voucherNotFound);

    await expect(arca.client.getVoucherInfo(99, 3, 11)).resolves.toBeNull();
  });

  it("catalogs always come as arrays, even with a single item", async () => {
    const arca = fakeArca(fixtures.voucherTypes, fixtures.singleCurrency);

    await expect(arca.client.getVoucherTypes()).resolves.toEqual([
      { Id: 11, Desc: "Factura C", FchDesde: "20110330", FchHasta: "NULL" },
      { Id: 13, Desc: "Nota de Crédito C", FchDesde: "20110330", FchHasta: "NULL" },
    ]);
    await expect(arca.client.getCurrenciesTypes()).resolves.toEqual([
      { Id: "PES", Desc: "Pesos Argentinos", FchDesde: "20090403", FchHasta: "NULL" },
    ]);
  });

  it("FEParamGetPtosVenta lists the sales points, and 602 means none", async () => {
    const arca = fakeArca(fixtures.salesPoints, fixtures.noSalesPoints);

    await expect(arca.client.getSalesPoints()).resolves.toEqual([
      { Nro: 3, EmisionTipo: "CAE", Bloqueado: "N", FchBaja: "NULL" },
    ]);
    await expect(arca.client.getSalesPoints()).resolves.toEqual([]);
  });

  it("FEParamGetCotizacion keeps the ResultGet envelope", async () => {
    const arca = fakeArca(fixtures.exchangeRate);

    await expect(arca.client.getExchangeRate("DOL", "20261217")).resolves.toEqual({
      ResultGet: { MonId: "DOL", MonCotiz: 1180.25, FchCotiz: "20261217" },
    });
    expect(arca.requests[0].body).toContain(
      "<ar:MonId>DOL</ar:MonId><ar:FchCotiz>20261217</ar:FchCotiz>",
    );
  });

  it("FEParamGetCondicionIvaReceptor lists the conditions, consumidor final is 5", async () => {
    const arca = fakeArca(fixtures.taxConditions);

    const result = await arca.client.getTaxConditionTypes();

    expect(arca.requests[0].soapAction).toBe(
      "http://ar.gov.afip.dif.FEV1/FEParamGetCondicionIvaReceptor",
    );
    expect(arca.requests[0].body).not.toContain("ClaseCmp");
    expect(result).toEqual({
      ResultGet: {
        CondicionIvaReceptor: [
          { Id: 5, Desc: "Consumidor Final", Cmp_Clase: "B/C" },
          { Id: 6, Desc: "Responsable Monotributo", Cmp_Clase: "A/M/C" },
        ],
      },
    });
  });

  it("a SOAP fault is an ARCA error", async () => {
    const arca = fakeArca({ status: 500, body: fixtures.soapFault });

    await expect(arca.client.getVoucherTypes()).rejects.toMatchObject({
      name: "ArcaServiceError",
      code: "Client",
      message: "(Client) Server was unable to read request.",
    });
  });

  it("an HTML error page is a transport error", async () => {
    const arca = fakeArca({ status: 503, body: fixtures.htmlError });

    await expect(arca.client.getVoucherTypes()).rejects.toMatchObject({
      name: "ArcaTransportError",
      code: "HTTP_503",
    });
  });

  it("an envelope without the operation result is a transport error", async () => {
    const arca = fakeArca(fixtures.dummyOk);

    await expect(arca.client.getVoucherTypes()).rejects.toMatchObject({ code: "BAD_RESPONSE" });
  });
});

describe("FECAESolicitar", () => {
  it("returns CAE and its expiration as AAAA-MM-DD", async () => {
    const arca = fakeArca(fixtures.caeApproved());

    await expect(arca.client.createVoucher(facturaC)).resolves.toEqual({
      CAE: "76511234567890",
      CAEFchVto: "2026-12-28",
    });
    expect(arca.requests[0].soapAction).toBe("http://ar.gov.afip.dif.FEV1/FECAESolicitar");
    expect(arca.requests[0].timeoutMs).toBe(60_000);
  });

  it("keeps the observations of an approved voucher", async () => {
    const arca = fakeArca(fixtures.caeApprovedWithObservations);

    await expect(arca.client.createVoucher(facturaC)).resolves.toEqual({
      CAE: "76511234567890",
      CAEFchVto: "2026-12-28",
      Observaciones: [{ Code: 10217, Msg: "Observación no excluyente de ejemplo" }],
    });
  });

  it("returns the whole answer when asked", async () => {
    const arca = fakeArca(fixtures.caeApproved());

    const result = await arca.client.createVoucher(facturaC, true);

    expect(result).toMatchObject({
      FeCabResp: { Cuit: 20000000001, PtoVta: 3, CbteTipo: 11, CantReg: 1, Resultado: "A" },
      FeDetResp: {
        FECAEDetResponse: {
          CbteDesde: 8,
          CAE: "76511234567890",
          CAEFchVto: "20261228",
          Resultado: "A",
        },
      },
    });
  });

  it("a rejected voucher raises its observations", async () => {
    const arca = fakeArca(fixtures.caeRejected);

    const error = (await arca.client
      .createVoucher(facturaC)
      .catch((caught: unknown) => caught)) as ArcaServiceError;

    expect(error).toBeInstanceOf(ArcaServiceError);
    expect(error.code).toBe(10246);
    expect(error.message).toContain("Condicion Frente al IVA");
    expect(error.observations).toHaveLength(1);
  });

  it("Errors reject the voucher", async () => {
    const arca = fakeArca(fixtures.caeErrors);

    await expect(arca.client.createVoucher(facturaC)).rejects.toMatchObject({
      name: "ArcaServiceError",
      code: 10016,
    });
  });

  it("a lost answer is flagged so nobody repeats the request", async () => {
    const arca = fakeArca(
      new ArcaTransportError("No se pudo hablar con ARCA: ECONNRESET.", "ECONNRESET"),
    );

    await expect(arca.client.createVoucher(facturaC)).rejects.toMatchObject({
      name: "ArcaTransportError",
      code: EMISSION_OUTCOME_UNKNOWN,
    });
  });

  it("a request that never left the machine keeps its network code", async () => {
    const arca = fakeArca(
      new ArcaTransportError("No se pudo hablar con ARCA: ENOTFOUND.", "ENOTFOUND"),
    );

    await expect(arca.client.createVoucher(facturaC)).rejects.toMatchObject({ code: "ENOTFOUND" });
  });

  it("a WSAA failure before sending is not a lost answer", async () => {
    const arca = fakeArca();
    arca.getCredentials.mockRejectedValueOnce(new ArcaTransportError("WSAA caído", "ETIMEDOUT"));

    await expect(arca.client.createVoucher(facturaC)).rejects.toMatchObject({ code: "ETIMEDOUT" });
    expect(arca.transport).not.toHaveBeenCalled();
  });

  it("createNextVoucher numbers the voucher after the last authorized one", async () => {
    const arca = fakeArca(fixtures.lastVoucher(7), fixtures.caeApproved(8));
    const withoutNumbers = withoutVoucherNumbers(facturaC);

    await expect(arca.client.createNextVoucher(withoutNumbers)).resolves.toEqual({
      CAE: "76511234567890",
      CAEFchVto: "2026-12-28",
      voucherNumber: 8,
    });
    expect(arca.requests[1].body).toContain(
      "<ar:CbteDesde>8</ar:CbteDesde><ar:CbteHasta>8</ar:CbteHasta>",
    );
  });

  it("createNextVoucher does not emit when the last number cannot be read", async () => {
    const arca = fakeArca(fixtures.lastVoucherError);
    const withoutNumbers = withoutVoucherNumbers(facturaC);

    await expect(arca.client.createNextVoucher(withoutNumbers)).rejects.toMatchObject({
      code: 11002,
    });
    expect(arca.requests).toHaveLength(1);
  });
});
