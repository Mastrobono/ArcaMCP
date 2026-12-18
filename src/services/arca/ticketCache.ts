import { execFile } from "node:child_process";
import { promises as fsPromises } from "node:fs";
import os from "node:os";
import type { ArcaEnvironment } from "./endpoints.js";
import type { AccessTicket } from "./wsaa.js";

/**
 * Keeps the WSAA access ticket (TA) in memory and on disk. WSAA refuses a new
 * TA for the same certificate and service while the previous one is valid
 * ("El CEE ya posee un TA valido", WSAA Manual del Desarrollador, FAQ 10.6), so
 * a restarted server must reuse the stored one instead of asking again.
 *
 * The file holds the token and the sign, which act as a 12 hour credential:
 * it is written with mode 0600 and, on Windows, restricted to the current user
 * with `icacls` (Windows ignores Unix modes).
 */

/** Renew a little before ARCA's expiration so a request never travels with a dying TA. */
export const TICKET_RENEWAL_MARGIN_MS = 10 * 60 * 1000;

const FILE_VERSION = 1;

export interface TicketIdentity {
  service: string;
  environment: ArcaEnvironment;
  cuit: string;
  /** SHA-256 fingerprint of the certificate the TA was issued for. */
  certificateFingerprint: string;
}

interface StoredTicket extends TicketIdentity, AccessTicket {
  version: number;
}

type TicketFileSystem = Pick<typeof fsPromises, "readFile" | "writeFile" | "rename" | "unlink">;

export interface TicketProviderOptions {
  identity: TicketIdentity;
  login: () => Promise<AccessTicket>;
  /** Where the TA is stored. Without it the TA lives only in memory. */
  filePath?: string;
  now?: () => number;
  fileSystem?: TicketFileSystem;
  restrictToCurrentUser?: (filePath: string) => Promise<void>;
  /** Reports a TA that could not be stored. Never receives the TA itself. */
  warn?: (message: string) => void;
}

export interface TicketProvider {
  getTicket(): Promise<AccessTicket>;
  /** Forgets the TA in memory and on disk, for example after ARCA rejects it. */
  invalidate(): Promise<void>;
}

/** Windows: remove inherited permissions and grant full control to the current user only. */
export function restrictWithIcacls(filePath: string): Promise<void> {
  const { username } = os.userInfo();
  const domain = process.env.USERDOMAIN;
  const account = domain ? `${domain}\\${username}` : username;

  return new Promise((resolve, reject) => {
    execFile(
      "icacls",
      [filePath, "/inheritance:r", "/grant:r", `${account}:(F)`],
      { windowsHide: true },
      (error) => (error ? reject(new Error("icacls no pudo restringir el archivo.")) : resolve()),
    );
  });
}

const defaultRestrict = (filePath: string) =>
  process.platform === "win32" ? restrictWithIcacls(filePath) : Promise.resolve();

function isUsable(ticket: AccessTicket, nowMs: number): boolean {
  const expiresAt = Date.parse(ticket.expirationTime);
  return Number.isFinite(expiresAt) && expiresAt - TICKET_RENEWAL_MARGIN_MS > nowMs;
}

function matches(stored: Partial<StoredTicket>, identity: TicketIdentity): boolean {
  return (
    stored.version === FILE_VERSION &&
    stored.service === identity.service &&
    stored.environment === identity.environment &&
    stored.cuit === identity.cuit &&
    stored.certificateFingerprint === identity.certificateFingerprint &&
    typeof stored.token === "string" &&
    typeof stored.sign === "string" &&
    typeof stored.expirationTime === "string"
  );
}

export function createTicketProvider(options: TicketProviderOptions): TicketProvider {
  const {
    identity,
    login,
    filePath,
    now = Date.now,
    fileSystem = fsPromises,
    restrictToCurrentUser = defaultRestrict,
    warn = () => {},
  } = options;

  let current: AccessTicket | undefined;
  let pending: Promise<AccessTicket> | undefined;

  async function readStored(): Promise<AccessTicket | undefined> {
    if (!filePath) return undefined;
    try {
      const stored = JSON.parse(
        await fileSystem.readFile(filePath, "utf8"),
      ) as Partial<StoredTicket>;
      if (!matches(stored, identity)) return undefined;
      return {
        token: stored.token!,
        sign: stored.sign!,
        generationTime: stored.generationTime ?? "",
        expirationTime: stored.expirationTime!,
      };
    } catch {
      // Missing or unreadable file: ask WSAA.
      return undefined;
    }
  }

  async function store(ticket: AccessTicket): Promise<void> {
    if (!filePath) return;
    const temporary = `${filePath}.${process.pid}.tmp`;
    const content: StoredTicket = { version: FILE_VERSION, ...identity, ...ticket };
    try {
      await fileSystem.writeFile(temporary, JSON.stringify(content), { mode: 0o600 });
      await restrictToCurrentUser(temporary);
      await fileSystem.rename(temporary, filePath);
    } catch {
      await fileSystem.unlink(temporary).catch(() => {});
      warn(
        "ArcaMCP: no se pudo guardar el ticket de acceso de ARCA en disco; queda solo en memoria hasta reiniciar.",
      );
    }
  }

  async function obtain(): Promise<AccessTicket> {
    const stored = await readStored();
    if (stored && isUsable(stored, now())) {
      return stored;
    }
    const fresh = await login();
    await store(fresh);
    return fresh;
  }

  return {
    async getTicket() {
      if (current && isUsable(current, now())) {
        return current;
      }
      // Concurrent tool calls share one WSAA request.
      pending ??= obtain().finally(() => {
        pending = undefined;
      });
      current = await pending;
      return current;
    },

    async invalidate() {
      current = undefined;
      if (filePath) {
        await fileSystem.unlink(filePath).catch(() => {});
      }
    },
  };
}
