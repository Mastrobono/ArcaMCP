import { spawnSync } from "node:child_process";
import { createHash, createPrivateKey, verify } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import forge from "node-forge";
import { beforeAll, describe, expect, it } from "vitest";
import { loginCmsAlreadyAuthenticated, loginCmsSuccess } from "./__fixtures__/soapResponses.js";
import { createThrowawayCertificate } from "./__fixtures__/throwawayCertificate.js";
import { WsaaError } from "./errors.js";
import type { SoapRequest } from "./transport.js";
import {
  buildLoginCmsEnvelope,
  buildTra,
  createWsaaClient,
  formatArgentinaDateTime,
  parseLoginTicketResponse,
  signTra,
} from "./wsaa.js";

const NOW = Date.parse("2026-12-18T15:00:00Z"); // 12:00 in Argentina
const OID_DATA = "1.2.840.113549.1.7.1";
const OID_SIGNED_DATA = "1.2.840.113549.1.7.2";
const OID_SHA256 = "2.16.840.1.101.3.4.2.1";
const OID_MESSAGE_DIGEST = "1.2.840.113549.1.9.4";

let throwaway: ReturnType<typeof createThrowawayCertificate>;

beforeAll(() => {
  throwaway = createThrowawayCertificate();
});

type Node = forge.asn1.Asn1;
const children = (node: Node) => node.value as Node[];
const oid = (node: Node) => forge.asn1.derToOid(node.value as string);

/** Walks the CMS SignedData by hand: forge can build PKCS#7 signatures but not verify them. */
function inspectCms(base64: string) {
  const contentInfo = forge.asn1.fromDer(forge.util.decode64(base64));
  const [type, explicit] = children(contentInfo);
  const signedData = children(explicit)[0];
  const [, digestAlgorithms, encapsulated, , signerInfos] = children(signedData);
  const [contentType, contentWrapper] = children(encapsulated);
  const content = children(contentWrapper)[0].value as string;
  const signer = children(children(signerInfos)[0]);
  const signedAttributes = signer[3];
  const signature = Buffer.from(signer[5].value as string, "binary");

  // The signature covers the attributes encoded as a SET, not as [0] IMPLICIT.
  const asSet = forge.asn1.create(
    forge.asn1.Class.UNIVERSAL,
    forge.asn1.Type.SET,
    true,
    children(signedAttributes),
  );
  const attributesDer = Buffer.from(forge.asn1.toDer(asSet).getBytes(), "binary");
  const messageDigest = children(signedAttributes)
    .map(children)
    .find(([attributeType]) => oid(attributeType) === OID_MESSAGE_DIGEST)!;

  return {
    type: oid(type),
    digestAlgorithm: oid(children(children(digestAlgorithms)[0])[0]),
    contentType: oid(contentType),
    content: Buffer.from(content, "binary").toString("utf8"),
    messageDigest: Buffer.from(children(messageDigest[1])[0].value as string, "binary"),
    attributesDer,
    signature,
  };
}

function findOpenSsl(): string | undefined {
  for (const candidate of ["openssl", "C:/Program Files/Git/usr/bin/openssl.exe"]) {
    if (spawnSync(candidate, ["version"], { encoding: "utf8" }).status === 0) return candidate;
  }
  return undefined;
}

describe("TRA", () => {
  it("formats instants in Argentina time with an explicit offset", () => {
    expect(formatArgentinaDateTime(NOW)).toBe("2026-12-18T12:00:00-03:00");
    expect(formatArgentinaDateTime(Date.parse("2027-01-01T01:30:05Z"))).toBe(
      "2026-12-31T22:30:05-03:00",
    );
  });

  it("asks for the service with a ten minute window and without source or destination", () => {
    const tra = buildTra("wsfe", NOW);

    expect(tra).toContain('<loginTicketRequest version="1.0">');
    expect(tra).toContain(`<uniqueId>${Math.floor(NOW / 1000) % 2 ** 32}</uniqueId>`);
    expect(tra).toContain("<generationTime>2026-12-18T11:50:00-03:00</generationTime>");
    expect(tra).toContain("<expirationTime>2026-12-18T12:10:00-03:00</expirationTime>");
    expect(tra).toContain("<service>wsfe</service>");
    expect(tra).not.toMatch(/<source>|<destination>/);
  });

  it("rejects a service name WSAA would not accept", () => {
    expect(() => buildTra("ws<fe>", NOW)).toThrow(/servicio inválido/);
  });
});

describe("CMS signature", () => {
  it("signs the TRA as SignedData with the content attached and a valid SHA-256 signature", () => {
    const tra = buildTra("wsfe", NOW);
    const cms = inspectCms(signTra(tra, throwaway.certificatePem, throwaway.privateKeyPem));

    expect(cms.type).toBe(OID_SIGNED_DATA);
    expect(cms.digestAlgorithm).toBe(OID_SHA256);
    expect(cms.contentType).toBe(OID_DATA);
    expect(cms.content).toBe(tra);
    expect(cms.messageDigest.equals(createHash("sha256").update(tra).digest())).toBe(true);
    expect(verify("sha256", cms.attributesDer, throwaway.publicKeyPem, cms.signature)).toBe(true);
  });

  it("does not verify against another key", () => {
    const other = createThrowawayCertificate("other");
    const cms = inspectCms(signTra("<x/>", throwaway.certificatePem, throwaway.privateKeyPem));

    expect(verify("sha256", cms.attributesDer, other.publicKeyPem, cms.signature)).toBe(false);
  });

  it("produces a CMS that openssl verifies", (context) => {
    const openssl = findOpenSsl();
    if (!openssl) {
      context.skip();
      return;
    }

    const directory = mkdtempSync(path.join(os.tmpdir(), "arcamcp-cms-"));
    try {
      const tra = buildTra("wsfe", NOW);
      const cmsPath = path.join(directory, "tra.cms");
      const contentPath = path.join(directory, "tra.xml");
      writeFileSync(
        cmsPath,
        Buffer.from(signTra(tra, throwaway.certificatePem, throwaway.privateKeyPem), "base64"),
      );

      // -noverify skips the chain (the certificate is self-signed) but still checks the signature.
      const result = spawnSync(
        openssl,
        [
          "cms",
          "-verify",
          "-inform",
          "DER",
          "-in",
          cmsPath,
          "-noverify",
          "-binary",
          "-out",
          contentPath,
        ],
        { encoding: "utf8" },
      );

      expect(result.status, result.stderr).toBe(0);
      expect(readFileSync(contentPath, "utf8")).toBe(tra);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("accepts a PKCS#1 private key as well as PKCS#8", () => {
    const pkcs1 = createPrivateKey(throwaway.privateKeyPem)
      .export({ type: "pkcs1", format: "pem" })
      .toString();
    expect(throwaway.privateKeyPem).toContain("BEGIN PRIVATE KEY");
    expect(pkcs1).toContain("BEGIN RSA PRIVATE KEY");

    const cms = inspectCms(signTra("<x/>", throwaway.certificatePem, pkcs1));
    expect(verify("sha256", cms.attributesDer, throwaway.publicKeyPem, cms.signature)).toBe(true);
  });
});

describe("loginCms", () => {
  it("wraps the CMS in the loginCms request of the WSDL", () => {
    const envelope = buildLoginCmsEnvelope("QUJD");

    expect(envelope).toContain('xmlns:wsaa="http://wsaa.view.sua.dvadac.desein.afip.gov"');
    expect(envelope).toContain("<wsaa:loginCms><wsaa:in0>QUJD</wsaa:in0></wsaa:loginCms>");
  });

  it("reads token, sign and expiration from the loginTicketResponse", () => {
    const ticket = parseLoginTicketResponse(
      `<loginTicketResponse version="1.0"><header><source>cn=wsaa</source><destination>cn=srv1</destination><uniqueId>1</uniqueId>` +
        `<generationTime>2026-12-18T12:00:02-03:00</generationTime><expirationTime>2026-12-19T00:00:02-03:00</expirationTime></header>` +
        `<credentials><token>tok</token><sign>sig</sign></credentials></loginTicketResponse>`,
    );

    expect(ticket).toEqual({
      token: "tok",
      sign: "sig",
      generationTime: "2026-12-18T12:00:02-03:00",
      expirationTime: "2026-12-19T03:00:02.000Z",
    });
  });

  it("rejects a ticket without credentials", () => {
    expect(() =>
      parseLoginTicketResponse(
        "<loginTicketResponse><header/><credentials/></loginTicketResponse>",
      ),
    ).toThrow(/incompleto/);
  });

  it("logs in through the transport without ever sending the private key", async () => {
    const requests: SoapRequest[] = [];
    const client = createWsaaClient({
      url: "https://wsaahomo.afip.gov.ar/ws/services/LoginCms",
      certificatePem: throwaway.certificatePem,
      privateKeyPem: throwaway.privateKeyPem,
      now: () => NOW,
      transport: async (request) => {
        requests.push(request);
        return { status: 200, body: loginCmsSuccess("2026-12-19T00:00:02.000-03:00") };
      },
    });

    const ticket = await client.login("wsfe");

    expect(ticket.token).toBe("PD94bWwgdG9rZW4=");
    expect(ticket.sign).toBe("c2lnbmF0dXJl");
    expect(ticket.expirationTime).toBe("2026-12-19T03:00:02.000Z");
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe("https://wsaahomo.afip.gov.ar/ws/services/LoginCms");
    expect(requests[0].soapAction).toBe("urn:LoginCms");

    const keyBody = throwaway.privateKeyPem.split("\n")[1];
    expect(requests[0].body).not.toContain(keyBody);
    expect(requests[0].body).not.toContain("PRIVATE KEY");

    const cms = requests[0].body.match(/<wsaa:in0>([^<]+)<\/wsaa:in0>/)![1];
    expect(inspectCms(cms).content).toContain("<service>wsfe</service>");
  });

  it("turns a SOAP fault into a WsaaError with ARCA's code", async () => {
    const client = createWsaaClient({
      url: "https://wsaahomo.afip.gov.ar/ws/services/LoginCms",
      certificatePem: throwaway.certificatePem,
      privateKeyPem: throwaway.privateKeyPem,
      transport: async () => ({ status: 500, body: loginCmsAlreadyAuthenticated }),
    });

    const error = await client.login("wsfe").catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(WsaaError);
    expect(error).toMatchObject({ code: "coe.alreadyAuthenticated" });
    expect((error as Error).message).toContain("ya posee un TA valido");
  });

  it("reports an answer without a ticket as a transport problem", async () => {
    const client = createWsaaClient({
      url: "https://wsaahomo.afip.gov.ar/ws/services/LoginCms",
      certificatePem: throwaway.certificatePem,
      privateKeyPem: throwaway.privateKeyPem,
      transport: async () => ({
        status: 200,
        body: '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body/></soapenv:Envelope>',
      }),
    });

    await expect(client.login("wsfe")).rejects.toMatchObject({
      name: "ArcaTransportError",
      code: "BAD_TA",
    });
  });
});
