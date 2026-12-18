import { z } from "zod";
import { VoucherCoreSchema, VoucherCoreShape } from "../shared.schemas.js";

// Shape plano (sin refinar) para metadata `.shape` e inferencia de tipos.
export const NextVoucherShape = VoucherCoreShape;

// Schema refinado para parsing: aplica la validación semántica del núcleo.
// create_next_voucher no numera manualmente, así que no lleva validación de rango.
// Si en el futuro NextVoucher necesitara campos extra o variaciones menores,
// se puede hacer: VoucherCoreShape.extend({ ...differences }).superRefine(...)
export const NextVoucherSchema = VoucherCoreSchema;

// Resultado de createNextVoucher: los campos son opcionales y se aceptan extras.
export const NextVoucherOutputSchema = z.looseObject({
  CAE: z.string().optional().describe("Código de Autorización Electrónico asignado por ARCA"),
  CAEFchVto: z
    .string()
    .optional()
    .describe("Fecha de vencimiento del CAE en formato AAAA-MM-DD"),
  Observaciones: z
    .array(z.looseObject({ Code: z.number().or(z.string()), Msg: z.string() }))
    .optional()
    .describe("Observaciones de ARCA sobre un comprobante aprobado; no impiden la emisión"),
  voucherNumber: z
    .number()
    .optional()
    .describe("Número de comprobante asignado automáticamente"),
});
