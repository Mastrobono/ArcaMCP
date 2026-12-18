/** El código de error puede ser numérico (p.ej., 10049) o string para agrupaciones lógicas (p.ej., "ZOD_VALIDATION"). */
export type ErrorCode = number | string;

/**
 * Mapeo central de códigos de error a instrucciones prescriptivas.
 *
 * Agrega nuevas entradas aquí (o vía registerErrorInstructions) para escalar sin tocar la lógica central.
 */
export const instructionMap: Map<ErrorCode, string> = new Map<ErrorCode, string>([
  [
    10004,
    [
      "Acción para código 10004 (PtoVta inválido):",
      "- El campo PtoVta debe estar comprendido entre 1 y 99998.",
      "- Para obtener puntos de venta disponibles, usar tool get_sales_points.",
      "- Solicita al usuario que proporcione un número de punto de venta válido dentro del rango permitido.",
      "- Recuerda que el punto de venta debe estar habilitado en AFIP para el emisor.",
      "- No reintentes la operación hasta que se proporcione un valor válido para PtoVta.",
      "- Si el usuario no especifica, se tiene que obtener sus puntos de venta disponibles y pedirle que elija uno.",
    ].join("\n"),
  ],
  [
    10007,
    [
      "Acción para código 10007 (CbteTipo inválido):",
      "- El campo CbteTipo debe ser uno de los tipos de comprobante válidos:",
      "  * Clase A: 01, 02, 03, 04, 05, 34, 39, 60, 63, 201, 202, 203",
      "  * Clase B: 06, 07, 08, 09, 10, 35, 40, 61, 64, 206, 207, 208",
      "  * Clase C: 11, 12, 13, 15, 211, 212, 213",
      "  * Clase M: 51, 52, 53, 54",
      "  * Bienes Usados: 49",
      "- Para obtener tipos de comprobante disponibles, usar tool get_voucher_types.",
      "- Si el usuario no ha especificado el tipo de Factura, se tiene que obtener sus tipos de comprobante disponibles y recomendarle elegir uno.",
      "- Si se informa más de un comprobante, todos deben ser del mismo tipo.",
      "- No reintentes la operación hasta que se proporcione un valor válido para CbteTipo.",
    ].join("\n"),
  ],
  [
    10016,
    [
      "Acción para código 10016 (concepto obligatorio):",
      "Fecha del comprobante (yyyyMMdd). Para concepto=1: hasta 5 días anteriores/posteriores. Para 2 o 3: hasta 10 días. Si el usuario no especifica, usar la fecha actual",
    ].join("\n"),
  ],
  [
    10031,
    [
      "Acción para código 10031 (FchServDesde obligatorio):",
      "- El campo 'fecha desde del servicio a facturar' <FchServDesde> es obligatorio si se informa 'fecha hasta del servicio a facturar' <FchServHasta> y/o 'fecha de vencimiento para el pago' <FchVtoPago>.",
      "- Solicita al usuario que proporcione la fecha de inicio del servicio (FchServDesde) en formato AAAAMMDD.",
      "- Recuerda que para servicios, las tres fechas deben estar presentes y ser coherentes entre sí.",
      "- No reintentes la operación hasta que se proporcione un valor válido para FchServDesde.",
      "- El LLM no debe asumir esa información",
    ].join("\n"),
  ],
  [
    10032,
    [
      "Acción para código 10032 (FchServDesde posterior a FchServHasta):",
      "- El campo 'fecha desde del servicio a facturar' <FchServDesde> no puede ser posterior al campo 'fecha hasta del servicio a facturar' <FchServHasta>.",
      "- Solicita al usuario que corrija las fechas asegurando que FchServDesde sea anterior o igual a FchServHasta.",
      "- Sugiere valores coherentes basados en la fecha del comprobante.",
      "- No reintentes la operación hasta que se corrijan las fechas.",
    ].join("\n"),
  ],
  [
    10033,
    [
      "Acción para código 10033 (FchServHasta obligatorio):",
      "- El campo FchServHasta es obligatorio cuando se informa FchServDesde y/o FchVtoPago.",
      "- Solicita al usuario que proporcione la fecha de fin del servicio (FchServHasta) en formato AAAAMMDD.",
      "- Verifica que FchServHasta sea igual o posterior a FchServDesde.",
      "- Recuerda que para servicios, las tres fechas son obligatorias: FchServDesde, FchServHasta y FchVtoPago.",
      "- No reintentes la operación hasta que se proporcione un valor válido para FchServHasta.",
      "- El LLM no debe asumir esa información",
    ].join("\n"),
  ],
  [
    10035,
    [
      "Acción para código 10035 (FchVtoPago obligatorio):",
      "- El campo 'fecha de vencimiento para el pago' <FchVtoPago> es obligatorio si se informa 'fecha desde del servicio a facturar' <FchServDesde> y/o 'fecha hasta del servicio a facturar' <FchServHasta>.",
      "- Solicita al usuario que proporcione la fecha de vencimiento de pago (FchVtoPago) en formato AAAAMMDD.",
      "- Verifica que FchVtoPago sea posterior a la fecha del comprobante (CbteFch).",
      "- Recuerda que para servicios, las tres fechas son obligatorias.",
      "- No reintentes la operación hasta que se proporcione un valor válido para FchVtoPago.",
      "- El LLM no debe asumir esa información",
    ].join("\n"),
  ],
  [
    10036,
    [
      "Acción para código 10036 (FchVtoPago anterior a fecha del comprobante):",
      "- El campo 'fecha de vencimiento para el pago' <FchVtoPago> no puede ser anterior a la fecha del comprobante.",
      "- Solicita al usuario que corrija la fecha de vencimiento de pago asegurando que sea igual o posterior a la fecha del comprobante (CbteFch).",
      "- Sugiere una fecha de vencimiento razonable (por ejemplo, 15 o 30 días después de la fecha del comprobante).",
      "- No reintentes la operación hasta que se corrija la fecha de vencimiento.",
      "- El LLM no debe asumir esa información",
    ].join("\n"),
  ],
  [
    10049,
    [
      "Acción para código 10049 (fechas de servicio obligatorias):",
      "- Verifica el campo 'Concepto'. Si es 2 (Servicios) o 3 (Productos y Servicios),",
      "- Si el usuario no especifica, se le debe preguntar por esta información. El LLM no debe asumir esa información",
      "- Solicita y valida estos campos: FchServDesde, FchServHasta, FchVtoPago (formato AAAAMMDD).",
      "- Validaciones mínimas: FchServHasta >= FchServDesde y FchVtoPago > CbteFch.",
      "- Si el comprobante es solo de productos, ofrece cambiar 'Concepto' a 1 (Productos).",
      "- No reintentes la operación hasta completar/corregir estos campos.",
      "- El LLM no debe asumir esa información",
    ].join("\n"),
  ],
  [
    "ZOD_VALIDATION",
    [
      "Acción para error de validación de esquema (Zod):",
      "- Informa exactamente qué campos faltan o son inválidos según el esquema.",
      "- Solicita al usuario proporcionar valores válidos, respetando tipos y formatos.",
      "- No intentes llamar a AFIP hasta que la validación local pase sin errores.",
    ].join("\n"),
  ],
  [
    "AFIP_TRANSPORT",
    [
      "Acción para falla de comunicación con AFIP (red/SOAP/HTTP/certificados):",
      "- El problema es de conectividad o infraestructura, no de los datos enviados.",
      "- No modifiques el input: los parámetros no son la causa del error.",
      "- Si fue una consulta, puedes reintentarla una vez después de unos segundos.",
      "- Nunca reintentes create_voucher ni create_next_voucher por tu cuenta: primero consulta get_last_voucher para saber si el comprobante se emitió.",
      "- Si el error persiste, informa al usuario que AFIP no está disponible y solicita revisión humana.",
    ].join("\n"),
  ],
  [
    "CONFIGURATION_ERROR",
    [
      "Acción para error de configuración de ArcaMCP:",
      "- El servidor no puede usar AFIP porque falta o es inválida su configuración (variables de entorno o certificados).",
      "- Muestra al usuario cada problema listado en details.issues tal cual.",
      "- Sugiere ejecutar `arcamcp doctor` (o `node dist/index.js doctor` en el repositorio) para diagnosticar sin modificar nada.",
      "- El certificado se obtiene en el portal de ARCA (WSASS en homologación, Administración de Certificados Digitales en producción) a partir de un CSR generado en la propia PC: la clave privada nunca sale de ahí.",
      "- No reintentes: el usuario debe corregir la configuración y reiniciar el servidor MCP.",
    ].join("\n"),
  ],
  [
    "EMISSION_OUTCOME_UNKNOWN",
    [
      "Acción para EMISSION_OUTCOME_UNKNOWN (se perdió la respuesta de FECAESolicitar):",
      "- La solicitud salió hacia ARCA pero no llegó la respuesta: el comprobante PUDO HABERSE EMITIDO.",
      "- NO reintentes create_voucher ni create_next_voucher: repetirlo puede emitir dos comprobantes.",
      "- Consulta get_last_voucher con el mismo PtoVta y CbteTipo, y get_voucher_info con ese número, y compara fecha e importe con lo que se quiso emitir.",
      "- Muestra al usuario lo que encontraste. Solo con su OK explícito se vuelve a intentar.",
    ].join("\n"),
  ],
  [
    600,
    [
      "Acción para código 600 (token o firma rechazados por WSFEv1):",
      "- El ticket de acceso guardado ya no sirve. ArcaMCP lo descartó y pedirá uno nuevo en la próxima llamada.",
      "- Si fue una consulta, puedes repetirla una vez.",
      "- Si fue create_voucher o create_next_voucher, ARCA no lo procesó (rechazó la autenticación), pero confirma con get_last_voucher antes de pedir el OK del usuario para intentar de nuevo.",
    ].join("\n"),
  ],
  [
    "coe.alreadyAuthenticated",
    [
      "Acción para coe.alreadyAuthenticated (WSAA):",
      "- WSAA no entrega un ticket nuevo mientras el anterior siga vigente, y el ticket anterior no está disponible (por ejemplo, se borró ta-wsfe.json o lo pidió otro programa con el mismo certificado).",
      "- No reintentes en loop. Hay que esperar a que venza el ticket anterior (dura hasta 12 horas) o usar otro certificado.",
      "- Informa al usuario el motivo y la espera.",
    ].join("\n"),
  ],
  [
    "coe.notAuthorized",
    [
      "Acción para coe.notAuthorized (WSAA):",
      "- El certificado no está asociado al servicio wsfe para este CUIT.",
      "- En homologación: WSASS, Crear autorización a servicio, elegir el certificado y el servicio wsfe.",
      "- En producción: Administrador de Relaciones de Clave Fiscal, nueva relación con el servicio Facturación Electrónica para el computador fiscal del certificado.",
      "- No reintentes hasta que el usuario lo haya autorizado.",
    ].join("\n"),
  ],
  [
    "cms.cert.untrusted",
    [
      "Acción para cms.cert.untrusted (WSAA):",
      "- ARCA no reconoce el certificado en este ambiente. Suele pasar al usar un certificado de homologación contra producción o al revés.",
      "- Revisa AFIP_PRODUCTION y la ruta del certificado configurado. No reintentes sin corregirlo.",
    ].join("\n"),
  ],
  [
    "cms.cert.expired",
    [
      "Acción para cms.cert.expired (WSAA):",
      "- El certificado venció. Hay que generar un CSR nuevo y obtener otro certificado en ARCA.",
      "- Usa get_certificate_status para ver la fecha. No reintentes.",
    ].join("\n"),
  ],
  [
    "xml.generationTime.invalid",
    [
      "Acción para xml.generationTime.invalid (WSAA):",
      "- El reloj de la PC está desfasado respecto del de ARCA.",
      "- Pide al usuario que sincronice la hora de Windows y vuelva a intentar.",
    ].join("\n"),
  ],
]);
