# ArcaMCP: servidor MCP para facturación electrónica de ARCA

Servidor MCP (Model Context Protocol) que consulta y emite comprobantes
electrónicos en ARCA (ex AFIP) hablando **directo** con sus web services:

- **WSAA** para obtener el ticket de acceso.
- **WSFEv1** para consultar catálogos, consultar comprobantes y pedir el CAE.

Este fork no usa Afip SDK ni ningún otro intermediario. La clave privada se
usa solo en tu PC para firmar el pedido de acceso y nunca se envía a ningún
servidor. Los únicos hosts a los que se conecta son los de ARCA (ver
`src/services/arca/endpoints.ts`); cualquier otra dirección se rechaza antes
de abrir una conexión.

> El paquete publicado en npm (`@yoryoboy/arcamcp`) es el proyecto original y
> sigue usando Afip SDK. Este fork se usa desde el repositorio compilado
> (`node dist/index.js`).

## Por qué directo y no con Afip SDK

Afip SDK es el camino más común y el más rápido para empezar: resuelve la
firma, el SOAP y el ticket de acceso, y por eso el proyecto original lo usa.
El costo es que no es de ARCA. Es un servicio comercial de una empresa privada
(DUI LLC, Estados Unidos) que recibe tu certificado **y tu clave privada**, la
guarda cifrada y la puede usar para operar en tu nombre. Su plan gratis tiene
límites de CUIT y de pedidos.

Para una persona que emite sus propias facturas, la clave privada es lo único
que no debería salir de su máquina: con ella se emite a su nombre sin la clave
fiscal. Hablar directo con WSAA y WSFEv1 pide resolver tres cosas (firmar un
CMS, armar el SOAP y guardar el ticket de acceso para no pedir uno nuevo en
cada arranque), y a cambio la clave queda en tu PC y no dependés de un
servicio de terceros ni de sus planes.

## Cómo funciona el cliente directo

El código vive en `src/services/arca/`:

| Archivo | Qué hace |
|---|---|
| `wsaa.ts` | Arma el TRA (`loginTicketRequest`), lo firma en la PC como CMS SignedData (SHA-256, contenido incluido) con tu certificado y tu clave, y llama a `loginCms`. Lee `token`, `sign` y el vencimiento del ticket. |
| `ticketCache.ts` | Guarda el ticket (dura hasta 12 horas) en memoria y en disco, en `ta-wsfe.json` al lado del certificado, con permisos solo para tu usuario (`icacls` en Windows, `0600` en el resto). WSAA no entrega un ticket nuevo mientras el anterior siga vigente, por eso se reutiliza. Se renueva 10 minutos antes de vencer. |
| `wsfe.ts` | Llamadas SOAP 1.1 a WSFEv1. Devuelve los `Errors` y `Observaciones` de ARCA como errores con su código, nunca las credenciales. |
| `transport.ts` | HTTPS con verificación de certificado y de host, sin reintentos, con tiempo límite (30 s las consultas, 60 s `FECAESolicitar`) y solo hacia los hosts de ARCA. |
| `client.ts` | Une todo a partir de la configuración. |

Si se pierde la respuesta de `FECAESolicitar` (se cortó la conexión después de
enviar el pedido), el error vuelve con el código `EMISSION_OUTCOME_UNKNOWN`: el
comprobante pudo haberse emitido, así que **no se reintenta**. Hay que consultar
`get_last_voucher` y `get_voucher_info` antes de volver a intentar.

Dependencias nuevas, sin dependencias propias: `node-forge` (Node no sabe armar
un CMS SignedData) y `@xmldom/xmldom` (para leer las respuestas SOAP).

## Herramientas

Solo consultan ARCA (`readOnlyHint: true`):

- `get_server_status`: `FEDummy`, no necesita ticket. Es lo primero para probar la conexión.
- `get_last_voucher`: último número autorizado para un punto de venta y un tipo de comprobante.
- `get_voucher_info`: datos de un comprobante emitido (`FECompConsultar`).
- `get_sales_points`: puntos de venta habilitados para web services.
- Catálogos: `get_voucher_types`, `get_concept_types`, `get_document_types`,
  `get_aliquot_types`, `get_currencies_types`, `get_options_types`,
  `get_tax_types`, `get_tax_condition_types`, `get_exchange_rate`.

Solo lee el certificado local (`openWorldHint: false`):

- `get_certificate_status`: ambiente, fechas de validez y días restantes. No
  expone el certificado, la clave ni rutas.

**Escriben en ARCA** (`destructiveHint: true`, `idempotentHint: false`):

- `create_voucher`: emite el comprobante con el número indicado.
- `create_next_voucher`: consulta el último número y emite el siguiente.

Cada emisión es un comprobante fiscal real que no se puede borrar (se anula con
una nota de crédito). El asistente tiene que mostrar el resumen y recibir un OK
explícito para cada comprobante, uno por vez.

Prompt: `wizard_crear_comprobante` guía la carga de datos, valida y pide
confirmación antes de llamar a `create_next_voucher` o `create_voucher`.

Herramientas del proyecto original que este fork no tiene, porque dependían de
Afip SDK: `create_pdf` (generaba el PDF en sus servidores), `mis_comprobantes`
y `get_automation_details` (mandaban la clave fiscal a un robot de Afip SDK),
`get_taxpayer_details` y `get_cuit_from_dni` (padrón A13, otro servicio). El
comando `setup` tampoco está: el certificado se pide en el portal de ARCA.

## Requisitos

- Node.js 22 o superior y pnpm.
- CUIT con clave fiscal nivel 3.
- Un certificado de ARCA para el ambiente que vas a usar, obtenido a partir de
  un CSR generado en tu PC, y la autorización al servicio `wsfe`.

## Instalación

```bash
pnpm install
pnpm run build
```

## Certificado y autorización

La clave privada y el CSR se generan en tu PC (por ejemplo con
`openssl req -new -newkey rsa:2048 -nodes ...`). En ARCA solo se sube el CSR.

**Homologación (pruebas):**

1. Entrá a ARCA con clave fiscal y adherí el servicio "WSASS: Autogestión
   Certificados Homologación" (Administrador de Relaciones de Clave Fiscal).
2. En WSASS, "Nuevo Certificado": pegá el CSR y descargá el certificado.
3. En WSASS, "Crear autorización a servicio": elegí ese certificado y el
   servicio `wsfe`.

**Producción:**

1. "Administración de Certificados Digitales": agregá un alias, subí el CSR y
   descargá el certificado.
2. "Administrador de Relaciones de Clave Fiscal": nueva relación con el
   servicio "Facturación Electrónica" para el computador fiscal del certificado.
3. "Administración de puntos de venta y domicilios": un punto de venta nuevo
   para factura electrónica por web service.

## Configuración

Copiá `.env.example` a `.env` o pasá las mismas variables en el bloque `env`
de tu cliente MCP.

| Variable | Uso |
|---|---|
| `AFIP_CUIT` | CUIT del emisor, 11 dígitos sin guiones. Obligatoria. |
| `AFIP_PRODUCTION` | `true` producción, cualquier otro valor homologación. |
| `AFIP_DEV_CERT_PATH`, `AFIP_DEV_KEY_PATH` | Certificado y clave de homologación (PEM). |
| `AFIP_PROD_CERT_PATH`, `AFIP_PROD_KEY_PATH` | Certificado y clave de producción (PEM). |
| `AFIP_TA_CACHE_PATH` | Opcional. Dónde guardar el ticket de acceso. Por defecto, `ta-wsfe.json` en la carpeta del certificado. |
| `AFIP_TLS_LEGACY_CIPHERS` | Opcional, `true` solo si aparece el error `dh key too small` al conectar con ARCA. |

Ejemplo de cliente MCP (homologación):

```json
{
  "arca-homo": {
    "command": "node",
    "args": ["C:/ruta/a/ArcaMCP/dist/index.js"],
    "env": {
      "AFIP_CUIT": "20123456789",
      "AFIP_PRODUCTION": "false",
      "AFIP_DEV_CERT_PATH": "C:/ruta/credenciales/homo/certificado.crt",
      "AFIP_DEV_KEY_PATH": "C:/ruta/credenciales/homo/clave.key"
    }
  }
}
```

Sin configuración o sin certificado, el servidor arranca igual y cada
herramienta responde con `kind: "configuration"` y la lista de problemas en
`details.issues`, sin hacer ningún pedido a ARCA.

## Comandos

```text
node dist/index.js           Inicia el servidor MCP por stdio.
node dist/index.js doctor    Revisa configuración, certificado y clave, y consulta
                             FEDummy, el ticket de WSAA y los puntos de venta.
                             No emite nada.
node dist/index.js help      Muestra la ayuda.
```

Primera prueba recomendada, en este orden y todas de solo lectura:
`get_server_status`, `get_certificate_status`, `get_last_voucher` con tu punto
de venta y `CbteTipo` 11 (Factura C).

## Desarrollo

```bash
pnpm run dev         # servidor con tsx
pnpm run quality     # typecheck, lint, formato, tests y cobertura
pnpm run inspector   # MCP Inspector
```

Los tests no hacen pedidos de red: usan respuestas armadas con la forma de los
ejemplos de los manuales de ARCA y un certificado descartable generado en
memoria.

## Solución de problemas

- `coe.alreadyAuthenticated`: WSAA todavía tiene vigente un ticket que no está
  en `ta-wsfe.json` (por ejemplo, se borró el archivo). Hay que esperar a que
  venza o usar otro certificado.
- `coe.notAuthorized`: falta la autorización del certificado a `wsfe`.
- `cms.cert.untrusted`: el certificado es de otro ambiente (homologación contra
  producción o al revés).
- `xml.generationTime.invalid`: el reloj de la PC está desfasado.
- `600`: ARCA rechazó el token; el ticket guardado se descarta y se pide uno nuevo.

## Seguridad

- Nunca subas `.env`, certificados ni claves a un repositorio.
- Restringí los permisos de la clave privada a tu usuario.
- El ticket de acceso (`ta-wsfe.json`) también es una credencial: se guarda con
  permisos solo para tu usuario y nunca se muestra en los mensajes de error.

## Licencia y autor

- Licencia: MIT
- Autor del proyecto original: Jorge Diaz
