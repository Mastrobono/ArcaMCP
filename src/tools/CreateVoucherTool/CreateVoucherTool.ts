import { MCPResponse } from "../../core/types.js";
import { VoucherParams } from "../types.js";
import {
  VoucherOutputSchema,
  VoucherSchema,
  VoucherShape,
} from "./CreateVoucherTool.schemas.js";
import arca from "../../services/arca/client.js";
import { executeVoucherTool } from "../voucherToolExecution.helpers.js";
import { ISSUES_FISCAL_DOCUMENT } from "../toolAnnotations.js";

export class CreateVoucherTool {
  static readonly name = "create_voucher";

  static readonly metadata = {
    title: "Crear comprobante electrónico (escribe en ARCA)",
    description:
      "Crear un comprobante electrónico en ARCA con el número indicado (CbteDesde y CbteHasta).\n\n" +
      "ESCRIBE EN ARCA: pide un CAE con FECAESolicitar y emite un comprobante fiscal real, que no se puede borrar (solo se anula con una nota de crédito). Ejecutala únicamente después de mostrar el resumen y recibir el OK explícito del usuario para ESTE comprobante, uno por vez. Si la respuesta vuelve con el código EMISSION_OUTCOME_UNKNOWN no reintentes: consultá get_last_voucher y get_voucher_info para saber si se emitió.",
    inputSchema: VoucherShape.shape,
    outputSchema: VoucherOutputSchema,
    annotations: ISSUES_FISCAL_DOCUMENT,
  };

  static async execute(params: VoucherParams): Promise<MCPResponse> {
    return executeVoucherTool({
      params,
      schema: VoucherSchema,
      invoke: async ({ validatedParams, cleanedParams }) => {
        const { fullResponse } = validatedParams;
        const cleanedVoucherData = {
          ...cleanedParams,
        } as typeof cleanedParams & { fullResponse?: boolean };
        delete cleanedVoucherData.fullResponse;

        return arca.createVoucher(
          cleanedVoucherData,
          fullResponse ?? false,
        );
      },
    });
  }
}
