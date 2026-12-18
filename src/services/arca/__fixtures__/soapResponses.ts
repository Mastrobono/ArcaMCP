/**
 * SOAP answers shaped like the examples of ARCA's manuals (WSFEv1 v4.8 and
 * WSAA 1.2.2), with fictitious data. Each WSFEv1 answer mixes the namespace
 * casing the manual itself uses (`FEV1` and `fev1`) on purpose.
 */

const soap = (body: string) =>
  `<?xml version="1.0" encoding="utf-8"?>` +
  `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">` +
  `<soap:Header><FEHeaderInfo xmlns="http://ar.gov.afip.dif.FEV1/"><ambiente>Homologacion - Clo</ambiente><fecha>2026-12-18T12:43:28.2091828-03:00</fecha><id>1.0.2.0</id></FEHeaderInfo></soap:Header>` +
  `<soap:Body>${body}</soap:Body></soap:Envelope>`;

const response = (operation: string, result: string, namespace = "http://ar.gov.afip.dif.FEV1/") =>
  soap(
    `<${operation}Response xmlns="${namespace}"><${operation}Result>${result}</${operation}Result></${operation}Response>`,
  );

export const dummyOk = response(
  "FEDummy",
  "<AppServer>OK</AppServer><DbServer>OK</DbServer><AuthServer>OK</AuthServer>",
);

export const lastVoucher = (number: number) =>
  response(
    "FECompUltimoAutorizado",
    `<PtoVta>3</PtoVta><CbteTipo>11</CbteTipo><CbteNro>${number}</CbteNro>`,
  );

export const lastVoucherError = response(
  "FECompUltimoAutorizado",
  "<PtoVta>0</PtoVta><CbteTipo>11</CbteTipo>" +
    "<Errors><Err><Code>11002</Code><Msg>Debe ser un punto de venta habilitado en este WS.</Msg></Err></Errors>" +
    "<Events><Evt><Code>1</Code><Msg>Evento informativo</Msg></Evt></Events>",
);

export const badToken = response(
  "FECompUltimoAutorizado",
  "<Errors><Err><Code>600</Code><Msg>ValidacionDeToken: No validaron las firmas digitales</Msg></Err></Errors>",
);

export const voucherInfo = response(
  "FECompConsultar",
  "<ResultGet>" +
    "<Concepto>2</Concepto><DocTipo>99</DocTipo><DocNro>0</DocNro><CbteDesde>7</CbteDesde><CbteHasta>7</CbteHasta>" +
    "<CbteFch>20261201</CbteFch><ImpTotal>150000.5</ImpTotal><ImpTotConc>0</ImpTotConc><ImpNeto>150000.5</ImpNeto>" +
    "<ImpOpEx>0</ImpOpEx><ImpTrib>0</ImpTrib><ImpIVA>0</ImpIVA>" +
    "<FchServDesde>20261101</FchServDesde><FchServHasta>20261130</FchServHasta><FchVtoPago>20261210</FchVtoPago>" +
    "<MonId>PES</MonId><MonCotiz>1</MonCotiz><CondicionIVAReceptorId>5</CondicionIVAReceptorId>" +
    "<Tributos><Tributo><Id>99</Id><Desc>Impuesto Municipal</Desc><BaseImp>150</BaseImp><Alic>5.2</Alic><Importe>7.8</Importe></Tributo></Tributos>" +
    "<Resultado>A</Resultado><CodAutorizacion>76123456789012</CodAutorizacion><EmisionTipo>CAE</EmisionTipo>" +
    "<FchVto>20261211</FchVto><FchProceso>20261201103000</FchProceso>" +
    "<Observaciones><Obs><Code>10217</Code><Msg>Observación de ejemplo</Msg></Obs></Observaciones>" +
    "<PtoVta>3</PtoVta><CbteTipo>11</CbteTipo>" +
    "</ResultGet>",
  "http://ar.gov.afip.dif.fev1/",
);

export const voucherNotFound = response(
  "FECompConsultar",
  "<Errors><Err><Code>602</Code><Msg>No existen datos en nuestros registros para los parametros ingresados.</Msg></Err></Errors>",
);

export const voucherTypes = response(
  "FEParamGetTiposCbte",
  "<ResultGet>" +
    "<CbteTipo><Id>11</Id><Desc>Factura C</Desc><FchDesde>20110330</FchDesde><FchHasta>NULL</FchHasta></CbteTipo>" +
    "<CbteTipo><Id>13</Id><Desc>Nota de Crédito C</Desc><FchDesde>20110330</FchDesde><FchHasta>NULL</FchHasta></CbteTipo>" +
    "</ResultGet>",
  "http://ar.gov.afip.dif.fev1/",
);

export const singleCurrency = response(
  "FEParamGetTiposMonedas",
  "<ResultGet><Moneda><Id>PES</Id><Desc>Pesos Argentinos</Desc><FchDesde>20090403</FchDesde><FchHasta>NULL</FchHasta></Moneda></ResultGet>",
);

export const salesPoints = response(
  "FEParamGetPtosVenta",
  "<ResultGet><PtoVenta><Nro>3</Nro><EmisionTipo>CAE</EmisionTipo><Bloqueado>N</Bloqueado><FchBaja>NULL</FchBaja></PtoVenta></ResultGet>",
);

export const noSalesPoints = response(
  "FEParamGetPtosVenta",
  "<ResultGet/><Errors><Err><Code>602</Code><Msg>Sin Resultados: - Metodo FEParamGetPtosVenta</Msg></Err></Errors>",
);

export const exchangeRate = response(
  "FEParamGetCotizacion",
  "<ResultGet><MonId>DOL</MonId><MonCotiz>1180.25</MonCotiz><FchCotiz>20261217</FchCotiz></ResultGet>",
);

export const taxConditions = response(
  "FEParamGetCondicionIvaReceptor",
  "<ResultGet>" +
    "<CondicionIvaReceptor><Id>5</Id><Desc>Consumidor Final</Desc><Cmp_Clase>B/C</Cmp_Clase></CondicionIvaReceptor>" +
    "<CondicionIvaReceptor><Id>6</Id><Desc>Responsable Monotributo</Desc><Cmp_Clase>A/M/C</Cmp_Clase></CondicionIvaReceptor>" +
    "</ResultGet>",
);

const caeResult = (detail: string, result = "A", extra = "") =>
  response(
    "FECAESolicitar",
    `<FeCabResp><Cuit>20000000001</Cuit><PtoVta>3</PtoVta><CbteTipo>11</CbteTipo><FchProceso>20261218103000</FchProceso><CantReg>1</CantReg><Resultado>${result}</Resultado><Reproceso>N</Reproceso></FeCabResp>` +
      `<FeDetResp><FECAEDetResponse>${detail}</FECAEDetResponse></FeDetResp>${extra}`,
  );

const detail = (number: number, result: string, tail: string) =>
  `<Concepto>2</Concepto><DocTipo>99</DocTipo><DocNro>0</DocNro><CbteDesde>${number}</CbteDesde><CbteHasta>${number}</CbteHasta><Resultado>${result}</Resultado>${tail}`;

export const caeApproved = (number = 8) =>
  caeResult(
    detail(
      number,
      "A",
      "<CAE>76511234567890</CAE><CbteFch>20261218</CbteFch><CAEFchVto>20261228</CAEFchVto>",
    ),
  );

export const caeApprovedWithObservations = caeResult(
  detail(
    8,
    "A",
    "<Observaciones><Obs><Code>10217</Code><Msg>Observación no excluyente de ejemplo</Msg></Obs></Observaciones>" +
      "<CAE>76511234567890</CAE><CbteFch>20261218</CbteFch><CAEFchVto>20261228</CAEFchVto>",
  ),
);

export const caeRejected = caeResult(
  detail(
    8,
    "R",
    "<Observaciones><Obs><Code>10246</Code><Msg>El campo Condicion Frente al IVA del receptor es obligatorio.</Msg></Obs></Observaciones>" +
      "<CAE></CAE><CbteFch>20261218</CbteFch><CAEFchVto></CAEFchVto>",
  ),
  "R",
);

export const caeErrors = response(
  "FECAESolicitar",
  "<FeCabResp><Cuit>20000000001</Cuit><PtoVta>3</PtoVta><CbteTipo>11</CbteTipo><FchProceso>20261218103000</FchProceso><CantReg>1</CantReg><Resultado>R</Resultado><Reproceso>N</Reproceso></FeCabResp>" +
    "<Errors><Err><Code>10016</Code><Msg>El numero o fecha del comprobante no se corresponde con el proximo a autorizar.</Msg></Err></Errors>",
);

export const soapFault = soap(
  "<soap:Fault><faultcode>soap:Client</faultcode><faultstring>Server was unable to read request.</faultstring></soap:Fault>",
);

export const htmlError = "<html><body><h1>503 Service Unavailable</h1></body></html>";

/** loginCmsReturn holds the loginTicketResponse XML escaped as text, as WSAA sends it. */
export const loginCmsSuccess = (
  expirationTime: string,
  token = "PD94bWwgdG9rZW4=",
  sign = "c2lnbmF0dXJl",
) => {
  const ticket =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<loginTicketResponse version="1.0"><header>` +
    `<source>CN=wsaahomo, O=AFIP, C=AR, SERIALNUMBER=CUIT 33693450239</source>` +
    `<destination>SERIALNUMBER=CUIT 20000000001, CN=prueba</destination>` +
    `<uniqueId>383953094</uniqueId>` +
    `<generationTime>2026-12-18T09:00:02.000-03:00</generationTime>` +
    `<expirationTime>${expirationTime}</expirationTime>` +
    `</header><credentials><token>${token}</token><sign>${sign}</sign></credentials></loginTicketResponse>`;
  const escaped = ticket.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
    `<soapenv:Body><loginCmsResponse xmlns="http://wsaa.view.sua.dvadac.desein.afip.gov">` +
    `<loginCmsReturn>${escaped}</loginCmsReturn></loginCmsResponse></soapenv:Body></soapenv:Envelope>`
  );
};

export const loginCmsAlreadyAuthenticated =
  `<?xml version="1.0" encoding="UTF-8"?>` +
  `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">` +
  `<soapenv:Body><soapenv:Fault><faultcode xmlns:ns1="http://xml.apache.org/axis/">ns1:coe.alreadyAuthenticated</faultcode>` +
  `<faultstring>El CEE ya posee un TA valido para el acceso al WSN solicitado</faultstring></soapenv:Fault></soapenv:Body></soapenv:Envelope>`;
