import { z } from "zod";
import arca from "../../services/arca/client.js";
import { createCatalogTool } from "../catalogToolFactory.js";

export const GetSalesPointsTool = createCatalogTool({
  name: "get_sales_points",
  title: "Obtener puntos de venta disponibles",
  description:
    "Obtiene los puntos de venta habilitados para factura electrónica por web service (FEParamGetPtosVenta). Si no hay ninguno devuelve una lista vacía. En homologación la lista suele venir vacía y se prueba con el punto de venta 1.",
  itemSchema: z.looseObject({
    Nro: z.number().optional().describe("Número de punto de venta"),
    EmisionTipo: z.string().optional().describe("Tipo de emisión, por ejemplo CAE"),
    Bloqueado: z.string().optional().describe("S si el punto de venta está bloqueado"),
    FchBaja: z.string().optional().describe("Fecha de baja, o NULL"),
  }),
  fetcher: () => arca.getSalesPoints(),
  onError: () => ({
    note: "Para emitir hace falta un punto de venta dado de alta para web services en ARCA. En homologación se prueba con el punto de venta 1.",
  }),
});
