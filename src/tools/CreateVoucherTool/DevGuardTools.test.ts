import { describe, expect, it } from "vitest";

import { getMocks, parseContent } from "./ToolExecution.test.helpers.js";
import { GetSalesPointsTool } from "../GetSalesPointsTool/GetSalesPointsTool.js";

const mocks = getMocks();

describe("tools with environment guards", () => {
  it("returns dev guard guidance for testing-only AFIP endpoints", async () => {
    mocks.config.AFIP_PRODUCTION = false;

    const salesPointsResponse = await GetSalesPointsTool.execute();

    expect(parseContent(salesPointsResponse)).toMatchObject({
      message: expect.stringContaining("punto de venta 1 por defecto"),
    });
  });

  it("handles happy and error paths for guarded tools in production", async () => {
    mocks.electronicBilling.getSalesPoints
      .mockResolvedValueOnce([{ nro: 1 }])
      .mockRejectedValueOnce(new Error("sales points failed"));

    const salesPointsSuccess = await GetSalesPointsTool.execute();
    const salesPointsFailure = await GetSalesPointsTool.execute();

    expect(parseContent(salesPointsSuccess)).toEqual([{ nro: 1 }]);
    expect(parseContent(salesPointsFailure)).toMatchObject({
      success: false,
      error: "sales points failed",
      kind: "internal",
    });
    expect(parseContent(salesPointsFailure)).toMatchObject({
      note: expect.stringContaining("punto de venta 1"),
    });
  });
});
