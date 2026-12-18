import { describe, expect, it } from "vitest";

import { certificateDependentTools } from "./certificateToolInventory.js";

describe("certificate-dependent tool inventory", () => {
  it("keeps certificate diagnostics outside the X.509 preflight", () => {
    expect(certificateDependentTools).not.toContain("get_certificate_status");
    expect(certificateDependentTools).toContain("create_next_voucher");
  });
});
