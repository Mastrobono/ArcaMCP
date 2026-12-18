import { MCPResponse } from "../../core/types.js";
import arca from "../../services/arca/client.js";
import {
  GetExchangeRateOutputSchema,
  GetExchangeRateSchema,
} from "./GetExchangeRateTool.schemas.js";
import { GetExchangeRateParams } from "../types.js";
import { executeJsonTool } from "../toolExecution.helpers.js";
import { READ_ONLY_AFIP } from "../toolAnnotations.js";

export class GetExchangeRateTool {
  static readonly name = "get_exchange_rate";

  static readonly metadata = {
    title: "Obtener cotización de moneda",
    description:
      "Obtiene la cotización de una moneda específica para una fecha determinada desde AFIP.",
    inputSchema: GetExchangeRateSchema.shape,
    outputSchema: GetExchangeRateOutputSchema,
    annotations: READ_ONLY_AFIP,
  };

  static async execute(params: GetExchangeRateParams): Promise<MCPResponse> {
    return executeJsonTool({
      params,
      schema: GetExchangeRateSchema,
      invoke: async (validatedParams) =>
        arca.getExchangeRate(validatedParams.MonId, validatedParams.FchCotiz),
    });
  }
}
