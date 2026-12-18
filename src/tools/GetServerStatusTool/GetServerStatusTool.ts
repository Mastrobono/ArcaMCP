import { z } from "zod";
import { jsonResponse } from "../../core/structuredOutput.js";
import { MCPResponse } from "../../core/types.js";
import arca from "../../services/arca/client.js";
import { toErrorResponse } from "../toolError.helpers.js";
import { READ_ONLY_AFIP } from "../toolAnnotations.js";

const ServerStatusOutputSchema = z.looseObject({
  AppServer: z.string().optional().describe("Estado del servidor de aplicación, OK si responde"),
  DbServer: z.string().optional().describe("Estado del servidor de base de datos"),
  AuthServer: z.string().optional().describe("Estado del servidor de autenticación"),
});

export class GetServerStatusTool {
  static readonly name = "get_server_status";

  static readonly metadata = {
    title: "Estado de los servidores de ARCA",
    description:
      "Consulta FEDummy de WSFEv1: dice si los servidores de aplicación, base de datos y autenticación de ARCA responden. No pide ticket de acceso ni emite nada. Sirve para probar la conexión antes que cualquier otra herramienta.",
    inputSchema: {},
    outputSchema: ServerStatusOutputSchema,
    annotations: READ_ONLY_AFIP,
  };

  static async execute(): Promise<MCPResponse> {
    try {
      const status = await arca.getServerStatus();
      return jsonResponse(status, status);
    } catch (error) {
      return toErrorResponse(error);
    }
  }
}
