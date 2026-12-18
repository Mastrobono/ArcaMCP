import {
  existsSync,
  promises as fsPromises,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import {
  createTicketProvider,
  restrictWithIcacls,
  TICKET_RENEWAL_MARGIN_MS,
  type TicketIdentity,
} from "./ticketCache.js";
import type { AccessTicket } from "./wsaa.js";

const NOW = Date.parse("2026-12-18T15:00:00Z");
const HOUR = 60 * 60 * 1000;

const identity: TicketIdentity = {
  service: "wsfe",
  environment: "homologacion",
  cuit: "20000000001",
  certificateFingerprint: "AA:BB",
};

const ticket = (expiresInMs: number, token = "token-1"): AccessTicket => ({
  token,
  sign: `sign-for-${token}`,
  generationTime: new Date(NOW).toISOString(),
  expirationTime: new Date(NOW + expiresInMs).toISOString(),
});

let directory: string;
let filePath: string;
const restrict = vi.fn(async () => {});

beforeEach(() => {
  directory = mkdtempSync(path.join(os.tmpdir(), "arcamcp-ta-"));
  filePath = path.join(directory, "ta-wsfe.json");
  restrict.mockClear();
});

afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

function provider(
  login: () => Promise<AccessTicket>,
  overrides: Partial<Parameters<typeof createTicketProvider>[0]> = {},
) {
  return createTicketProvider({
    identity,
    login,
    filePath,
    now: () => NOW,
    restrictToCurrentUser: restrict,
    ...overrides,
  });
}

describe("access ticket cache", () => {
  it("asks WSAA once and reuses the ticket from memory", async () => {
    const login = vi.fn(async () => ticket(12 * HOUR));
    const tickets = provider(login);

    await tickets.getTicket();
    await tickets.getTicket();

    expect(login).toHaveBeenCalledTimes(1);
  });

  it("shares one WSAA request between concurrent calls", async () => {
    const login = vi.fn(async () => ticket(12 * HOUR));
    const tickets = provider(login);

    await Promise.all([tickets.getTicket(), tickets.getTicket(), tickets.getTicket()]);

    expect(login).toHaveBeenCalledTimes(1);
  });

  it("stores the ticket on disk, restricted, so a restart does not ask WSAA again", async () => {
    await provider(async () => ticket(12 * HOUR)).getTicket();

    expect(restrict).toHaveBeenCalledTimes(1);
    expect(restrict.mock.calls[0]).toEqual([expect.stringMatching(/ta-wsfe\.json\.\d+\.tmp$/)]);
    expect(JSON.parse(readFileSync(filePath, "utf8"))).toMatchObject({
      ...identity,
      token: "token-1",
    });
    if (process.platform !== "win32") {
      expect(statSync(filePath).mode & 0o777).toBe(0o600);
    }

    const login = vi.fn(async () => ticket(12 * HOUR, "token-2"));
    const restarted = await provider(login).getTicket();

    expect(login).not.toHaveBeenCalled();
    expect(restarted.token).toBe("token-1");
  });

  it("asks again when the stored ticket expired", async () => {
    await provider(async () => ticket(-HOUR)).getTicket();

    const login = vi.fn(async () => ticket(12 * HOUR, "token-2"));
    const fresh = await provider(login).getTicket();

    expect(login).toHaveBeenCalledTimes(1);
    expect(fresh.token).toBe("token-2");
    expect(JSON.parse(readFileSync(filePath, "utf8")).token).toBe("token-2");
  });

  it("renews a ticket that is about to expire", async () => {
    let clock = NOW;
    const login = vi
      .fn<() => Promise<AccessTicket>>()
      .mockResolvedValueOnce(ticket(HOUR, "token-1"))
      .mockResolvedValueOnce(ticket(13 * HOUR, "token-2"));
    const tickets = provider(login, { now: () => clock });

    await tickets.getTicket();
    clock = NOW + HOUR - TICKET_RENEWAL_MARGIN_MS + 1;
    const renewed = await tickets.getTicket();

    expect(login).toHaveBeenCalledTimes(2);
    expect(renewed.token).toBe("token-2");
  });

  it("ignores a stored ticket issued for another certificate, CUIT or environment", async () => {
    await provider(async () => ticket(12 * HOUR)).getTicket();

    for (const change of [
      { certificateFingerprint: "CC:DD" },
      { cuit: "20000000002" },
      { environment: "produccion" as const },
    ]) {
      const login = vi.fn(async () => ticket(12 * HOUR, "other"));
      await provider(login, { identity: { ...identity, ...change }, filePath }).getTicket();
      expect(login).toHaveBeenCalledTimes(1);
    }
  });

  it("ignores a corrupt file", async () => {
    writeFileSync(filePath, "{not json");
    const login = vi.fn(async () => ticket(12 * HOUR));

    await provider(login).getTicket();

    expect(login).toHaveBeenCalledTimes(1);
  });

  it("keeps the ticket in memory and warns when it cannot restrict the file", async () => {
    const warn = vi.fn();
    const login = vi.fn(async () => ticket(12 * HOUR));
    const tickets = provider(login, {
      warn,
      restrictToCurrentUser: async () => {
        throw new Error("icacls failed");
      },
    });

    await tickets.getTicket();
    await tickets.getTicket();

    expect(login).toHaveBeenCalledTimes(1);
    expect(existsSync(filePath)).toBe(false);
    expect(await fsPromises.readdir(directory)).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).not.toContain("token-1");
  });

  it("works without a file", async () => {
    const login = vi.fn(async () => ticket(12 * HOUR));
    const tickets = createTicketProvider({ identity, login, now: () => NOW });

    await tickets.getTicket();
    await tickets.getTicket();

    expect(login).toHaveBeenCalledTimes(1);
  });

  it("forgets the ticket in memory and on disk when invalidated", async () => {
    const login = vi
      .fn<() => Promise<AccessTicket>>()
      .mockResolvedValueOnce(ticket(12 * HOUR, "token-1"))
      .mockResolvedValueOnce(ticket(12 * HOUR, "token-2"));
    const tickets = provider(login);

    await tickets.getTicket();
    await tickets.invalidate();

    expect(existsSync(filePath)).toBe(false);
    expect((await tickets.getTicket()).token).toBe("token-2");
  });

  it("does not keep a failed login", async () => {
    const login = vi
      .fn<() => Promise<AccessTicket>>()
      .mockRejectedValueOnce(new Error("WSAA down"))
      .mockResolvedValueOnce(ticket(12 * HOUR));
    const tickets = provider(login);

    await expect(tickets.getTicket()).rejects.toThrow("WSAA down");
    await expect(tickets.getTicket()).resolves.toMatchObject({ token: "token-1" });
  });

  it.runIf(process.platform === "win32")(
    "icacls leaves the current user as the only one with access",
    async () => {
      writeFileSync(filePath, "{}");

      await restrictWithIcacls(filePath);

      const acl = execFileSync("icacls", [filePath], { encoding: "utf8" });
      const entries = acl
        .split(/\r?\n/)
        .map((line) => line.replace(filePath, "").trim())
        .filter((line) => /:\(/.test(line));
      expect(entries).toEqual([`${process.env.USERDOMAIN}\\${os.userInfo().username}:(F)`]);
    },
  );
});
