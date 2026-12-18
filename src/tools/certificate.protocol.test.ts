import { getMocks, textOf, connectClient } from "./protocol.test.helpers.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it, vi } from "vitest";

const mocks = getMocks();

const outputProperties = async (name: string) => {
  const { tools } = await (await connectClient()).listTools();
  const tool = tools.find((candidate) => candidate.name === name);
  return tool?.outputSchema?.properties ?? {};
};

describe("get_certificate_status", () => {
  it("declares the certificate fields", async () => {
    expect(await outputProperties("get_certificate_status")).toEqual(
      expect.objectContaining({
        environment: expect.anything(),
        validFrom: expect.anything(),
        validUntil: expect.anything(),
        daysRemaining: expect.anything(),
        status: expect.anything(),
        warningThresholdDays: expect.anything(),
      }),
    );
  });

  it("returns the certificate status as structured content", async () => {
    // The tool reads the status from the AFIP client module, which the shared
    // mocks do not provide, so it is replaced for a freshly loaded server.
    const expected = {
      environment: "production" as const,
      validFrom: "2026-01-01T00:00:00.000Z",
      validUntil: "2028-01-01T00:00:00.000Z",
      daysRemaining: 400,
      status: "valid" as const,
      warningThresholdDays: 90,
    };
    const getStatus = vi.fn(() => expected);
    vi.doMock("../services/arca/client.js", () => ({
      default: mocks.electronicBilling,
      getDefaultCertificateStatus: () => ({ getStatus }),
    }));
    vi.resetModules();
    const { createServer } = await import("../server.js");
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await createServer({ getStatus }).connect(serverTransport);
    const client = new Client({ name: "test-client", version: "0.0.0" });
    await client.connect(clientTransport);

    try {
      const result = await client.callTool({ name: "get_certificate_status", arguments: {} });

      expect(getStatus).toHaveBeenCalled();
      expect(result.isError).toBeUndefined();
      expect(result.structuredContent).toEqual(expected);
      expect(textOf(result)).toEqual(expected);
    } finally {
      await client.close();
      vi.doUnmock("../services/arca/client.js");
    }
  });
});
