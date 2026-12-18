import { jsonResponse } from "../../core/structuredOutput.js";
import { MCPResponse } from "../../core/types.js";
import { GetLastVoucherParams } from "../types.js";
import {
  GetLastVoucherOutputSchema,
  GetLastVoucherSchema,
} from "./GetLastVoucherTool.schemas.js";
import arca from "../../services/arca/client.js";
import { toErrorResponse } from "../toolError.helpers.js";
import { READ_ONLY_AFIP } from "../toolAnnotations.js";

export class GetLastVoucherTool {
  static readonly name = "get_last_voucher";

  static readonly metadata = {
    title: "Obtener número último comprobante creado",
    description:
      "Devuelve el número del último comprobante autorizado para un punto de venta y un tipo de comprobante (FECompUltimoAutorizado). 0 si todavía no hay ninguno. Solo consulta.",
    inputSchema: GetLastVoucherSchema.shape,
    outputSchema: GetLastVoucherOutputSchema,
    annotations: READ_ONLY_AFIP,
  };

  /**
   * Ejecuta la consulta del último comprobante
   */
  static async execute(params: GetLastVoucherParams): Promise<MCPResponse> {
    try {
      const lastVoucher = await arca.getLastVoucher(params.PtoVta, params.CbteTipo);
      return jsonResponse(lastVoucher, { CbteNro: lastVoucher });
    } catch (error) {
      return toErrorResponse(error);
    }
  }
}
