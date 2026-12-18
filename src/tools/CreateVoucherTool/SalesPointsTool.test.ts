import { describe, expect, it } from "vitest";

import { getMocks, parseContent } from "./ToolExecution.test.helpers.js";
import { GetSalesPointsTool } from "../GetSalesPointsTool/GetSalesPointsTool.js";

const mocks = getMocks();

describe("get_sales_points", () => {
  it("returns the list, or the error with a note about the sales point", async () => {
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
