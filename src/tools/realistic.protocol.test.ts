import { describe, expect, it } from "vitest";
import { connectClient, getMocks, textOf } from "./protocol.test.helpers.js";

const mocks = getMocks();

// Shapes AFIP really returns: a valid response must never become an output validation error.
describe("structured output with realistic AFIP payloads", () => {
  it("documents the ResultGet envelope that FEParamGetCotizacion returns", async () => {
    const rate = { ResultGet: { MonId: "DOL", MonCotiz: 1200.5, FchCotiz: "20260614" } };
    mocks.electronicBilling.getExchangeRate.mockResolvedValue(rate);
    const connected = await connectClient();

    const tool = (await connected.listTools()).tools.find((t) => t.name === "get_exchange_rate");
    const result = await connected.callTool({
      name: "get_exchange_rate",
      arguments: { MonId: "DOL", FchCotiz: "20260614" },
    });

    expect(tool?.outputSchema?.properties).toHaveProperty("ResultGet");
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toEqual(rate);
    expect(textOf(result)).toEqual(rate);
  });

  it.each([
    ["a list", [{ Id: 5, Desc: "Consumidor Final", Cmp_Clase: "B,C" }]],
    // SOAP collapses a single element into an object.
    ["a single element", { Id: 5, Desc: "Consumidor Final", Cmp_Clase: "B,C" }],
  ])("exposes IVA conditions as items when AFIP returns %s", async (_case, conditions) => {
    const envelope = { ResultGet: { CondicionIvaReceptor: conditions } };
    mocks.electronicBilling.getTaxConditionTypes.mockResolvedValue(envelope);

    const result = await (
      await connectClient()
    ).callTool({ name: "get_tax_condition_types", arguments: {} });

    expect(mocks.electronicBilling.getTaxConditionTypes).toHaveBeenCalledOnce();
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toEqual({ items: [conditions].flat() });
    expect(textOf(result)).toEqual(envelope);
  });
});
