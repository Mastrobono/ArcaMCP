import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";

// node:https is replaced by a fake: these tests never open a socket.
const fake = vi.hoisted(() => ({
  calls: [] as Array<{ url: URL; options: Record<string, unknown>; body?: Buffer }>,
  behave: (() => {}) as (outgoing: unknown, respond: (incoming: unknown) => void) => void,
}));

vi.mock("node:https", async () => {
  const { EventEmitter: Emitter } = await import("node:events");
  return {
    default: {
      request: (
        url: URL,
        options: Record<string, unknown>,
        respond: (incoming: unknown) => void,
      ) => {
        const outgoing = Object.assign(new Emitter(), {
          end(body: Buffer) {
            fake.calls.push({ url, options, body });
            fake.behave(outgoing, respond);
          },
          destroy(error?: Error) {
            if (error) outgoing.emit("error", error);
          },
        });
        return outgoing;
      },
    },
  };
});

const { createHttpsTransport } = await import("./transport.js");

const WSFE = "https://wswhomo.afip.gov.ar/wsfev1/service.asmx";

function incoming(statusCode: number) {
  return Object.assign(new EventEmitter(), { statusCode, destroy: vi.fn() });
}

afterEach(() => {
  fake.calls.length = 0;
});

describe("HTTPS transport", () => {
  it("posts SOAP 1.1 with the quoted SOAPAction and returns status and body", async () => {
    fake.behave = (_outgoing, respond) => {
      const answer = incoming(200);
      respond(answer);
      answer.emit("data", Buffer.from("<ok/>"));
      answer.emit("end");
    };

    const response = await createHttpsTransport()({
      url: WSFE,
      soapAction: "http://ar.gov.afip.dif.FEV1/FEDummy",
      body: "<sobre>ñ</sobre>",
      timeoutMs: 1000,
    });

    expect(response).toEqual({ status: 200, body: "<ok/>" });
    expect(fake.calls[0].url.href).toBe(WSFE);
    expect(fake.calls[0].options).toEqual({
      method: "POST",
      headers: {
        "Content-Type": "text/xml; charset=utf-8",
        "Content-Length": Buffer.byteLength("<sobre>ñ</sobre>"),
        SOAPAction: '"http://ar.gov.afip.dif.FEV1/FEDummy"',
      },
      timeout: 1000,
    });
    expect(fake.calls[0].body?.toString("utf8")).toBe("<sobre>ñ</sobre>");
  });

  it("lowers the OpenSSL security level only when asked", async () => {
    fake.behave = (_outgoing, respond) => {
      const answer = incoming(200);
      respond(answer);
      answer.emit("end");
    };

    await createHttpsTransport({ legacyCiphers: true })({
      url: WSFE,
      soapAction: "x",
      body: "",
      timeoutMs: 10,
    });

    expect(fake.calls[0].options.ciphers).toBe("DEFAULT@SECLEVEL=1");
  });

  it("turns a timeout into ETIMEDOUT", async () => {
    fake.behave = (outgoing) => (outgoing as EventEmitter).emit("timeout");

    await expect(
      createHttpsTransport()({ url: WSFE, soapAction: "x", body: "", timeoutMs: 10 }),
    ).rejects.toMatchObject({ name: "ArcaTransportError", code: "ETIMEDOUT" });
  });

  it("keeps the network code of a connection error and nothing else", async () => {
    fake.behave = (outgoing) =>
      (outgoing as EventEmitter).emit(
        "error",
        Object.assign(new Error("getaddrinfo ENOTFOUND wswhomo.afip.gov.ar"), {
          code: "ENOTFOUND",
        }),
      );

    await expect(
      createHttpsTransport()({
        url: WSFE,
        soapAction: "x",
        body: "<token>t</token>",
        timeoutMs: 10,
      }),
    ).rejects.toMatchObject({
      code: "ENOTFOUND",
      message: "No se pudo hablar con ARCA: ENOTFOUND.",
    });
  });

  it("refuses an answer larger than 5 MB", async () => {
    fake.behave = (_outgoing, respond) => {
      const answer = incoming(200);
      respond(answer);
      answer.emit("data", Buffer.alloc(5 * 1024 * 1024 + 1));
    };

    await expect(
      createHttpsTransport()({ url: WSFE, soapAction: "x", body: "", timeoutMs: 10 }),
    ).rejects.toMatchObject({ code: "TOO_LARGE" });
  });

  it("reports an error while reading the answer", async () => {
    fake.behave = (_outgoing, respond) => {
      const answer = incoming(200);
      respond(answer);
      answer.emit("error", Object.assign(new Error("reset"), { code: "ECONNRESET" }));
    };

    await expect(
      createHttpsTransport()({ url: WSFE, soapAction: "x", body: "", timeoutMs: 10 }),
    ).rejects.toMatchObject({ code: "ECONNRESET" });
  });
});
