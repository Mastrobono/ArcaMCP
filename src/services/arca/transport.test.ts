import { describe, expect, it } from "vitest";
import { ARCA_ENDPOINTS, assertArcaUrl, environmentOf } from "./endpoints.js";
import { createHttpsTransport } from "./transport.js";
import { parseXml } from "./xml.js";

describe("ARCA endpoints", () => {
  it("uses the URLs of the manuals", () => {
    expect(ARCA_ENDPOINTS).toEqual({
      homologacion: {
        wsaa: "https://wsaahomo.afip.gov.ar/ws/services/LoginCms",
        wsfe: "https://wswhomo.afip.gov.ar/wsfev1/service.asmx",
      },
      produccion: {
        wsaa: "https://wsaa.afip.gov.ar/ws/services/LoginCms",
        wsfe: "https://servicios1.afip.gov.ar/wsfev1/service.asmx",
      },
    });
    expect(environmentOf(false)).toBe("homologacion");
    expect(environmentOf(true)).toBe("produccion");
  });

  it("accepts only ARCA's hosts over HTTPS", () => {
    for (const url of Object.values(ARCA_ENDPOINTS).flatMap(Object.values)) {
      expect(() => assertArcaUrl(url)).not.toThrow();
    }
    expect(() => assertArcaUrl("https://app.afipsdk.com/api/v1/afip/auth")).toThrow(
      /solo se conecta/,
    );
    expect(() => assertArcaUrl("http://wswhomo.afip.gov.ar/wsfev1/service.asmx")).toThrow();
    expect(() => assertArcaUrl("https://wswhomo.afip.gov.ar.example.com/")).toThrow();
  });

  it("the HTTPS transport refuses any other host before opening a connection", async () => {
    const transport = createHttpsTransport();

    await expect(
      transport({ url: "https://example.com/", soapAction: "x", body: "<x/>", timeoutMs: 10 }),
    ).rejects.toThrow(/solo se conecta/);
  });
});

describe("XML reader", () => {
  it("drops namespaces and keeps text", () => {
    const root = parseXml(
      '<a:root xmlns:a="urn:a"><a:item>uno</a:item><b xmlns="urn:b"><![CDATA[dos]]></b></a:root>',
    );

    expect(root).toEqual({
      name: "root",
      text: "",
      children: [
        { name: "item", text: "uno", children: [] },
        { name: "b", text: "dos", children: [] },
      ],
    });
  });

  it("rejects malformed XML as a transport error", () => {
    expect(() => parseXml("<root><open></root>")).toThrow(/XML válido/);
    expect(() => parseXml("not xml")).toThrow(/XML válido/);
  });
});
