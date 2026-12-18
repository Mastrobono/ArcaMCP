import { toStructuredContent } from "../../core/structuredOutput.js";
import arca from "../../services/arca/client.js";
import { AFIP_CATALOG_CACHE_TTL_MS, createCatalogTool } from "../catalogToolFactory.js";

export const GetTaxConditionTypesTool = createCatalogTool({
  name: "get_tax_condition_types",
  title: "Obtener tipos de condiciones IVA",
  description:
    "Obtiene los tipos de condiciones frente al IVA disponibles en AFIP (Responsable Inscripto, Monotributista, Exento, etc.).",
  cacheTtlMs: AFIP_CATALOG_CACHE_TTL_MS,
  fetcher: () => arca.getTaxConditionTypes(),
  // The client returns the { ResultGet } envelope (the text keeps it as before); expose the
  // conditions as items like the other catalogs.
  structure: (result) => {
    const conditions = (result as { ResultGet?: { CondicionIvaReceptor?: unknown } } | null)
      ?.ResultGet?.CondicionIvaReceptor;
    return conditions === undefined ? toStructuredContent(result) : { items: [conditions].flat() };
  },
});
