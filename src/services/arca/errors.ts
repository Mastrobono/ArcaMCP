/**
 * Errors raised by the direct ARCA client. None of them ever carries the
 * certificate, the private key, the token or the sign: only what ARCA answered
 * (codes and messages) or what failed locally.
 */

/** A `{ Code, Msg }` pair as ARCA reports errors, events and observations. */
export interface ArcaMessage {
  Code: number | string;
  Msg: string;
}

/** WSFEv1 answered with `Errors`, or rejected a voucher with `Observaciones`. */
export class ArcaServiceError extends Error {
  override readonly name = "ArcaServiceError";
  readonly code: number | string;
  readonly errors: ArcaMessage[];
  readonly observations: ArcaMessage[];
  readonly events: ArcaMessage[];

  constructor(
    readonly operation: string,
    messages: {
      errors?: ArcaMessage[];
      observations?: ArcaMessage[];
      events?: ArcaMessage[];
      fallback?: string;
    },
  ) {
    const errors = messages.errors ?? [];
    const observations = messages.observations ?? [];
    const first = errors[0] ?? observations[0];
    super(first ? `(${first.Code}) ${first.Msg}` : (messages.fallback ?? `${operation} falló.`));
    this.code = first?.Code ?? "ARCA_REJECTED";
    this.errors = errors;
    this.observations = observations;
    this.events = messages.events ?? [];
  }
}

/** WSAA refused to issue an access ticket (SOAP fault such as `coe.notAuthorized`). */
export class WsaaError extends Error {
  override readonly name = "WsaaError";

  constructor(
    readonly code: string,
    message: string,
  ) {
    super(`WSAA (${code}): ${message}`);
  }
}

/**
 * The request could not be completed: network, TLS, timeout, HTTP status or an
 * answer that is not the expected SOAP message. `code` is a Node network code
 * when there is one.
 */
export class ArcaTransportError extends Error {
  override readonly name = "ArcaTransportError";

  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}
