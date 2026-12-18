export const HELP_TEXT = `ArcaMCP: servidor MCP para facturación electrónica de ARCA.

Uso:
  arcamcp           Inicia el servidor MCP por stdio.
  arcamcp doctor    Diagnostica la configuración y consulta ARCA sin emitir nada.
  arcamcp help      Muestra esta ayuda.

ArcaMCP habla directo con WSAA y WSFEv1 de ARCA. La clave privada se usa solo
en esta PC para firmar el pedido de acceso: no se envía a ningún servidor.

El certificado se obtiene en el portal de ARCA a partir de un CSR generado en
esta PC (WSASS en homologación, Administración de Certificados Digitales en
producción).
`;

export interface CliDependencies {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  doctor: () => Promise<number>;
}

/** Returns "server" when the MCP server should start, otherwise the exit code. */
export async function runCli(
  argv: string[],
  dependencies: CliDependencies,
): Promise<number | "server"> {
  const { stdout, stderr } = dependencies;
  const [command, ...rest] = argv;

  const usageError = (message: string) => {
    stderr(`${message}\n\n${HELP_TEXT}`);
    return 2;
  };

  if (command === undefined) {
    return "server";
  }

  if (command === "help" || command === "--help" || command === "-h") {
    stdout(HELP_TEXT);
    return 0;
  }

  if (command === "doctor") {
    if (rest.length > 0) {
      return usageError(`Opción inválida para doctor: ${rest[0]}`);
    }
    return dependencies.doctor();
  }

  return usageError(`Comando desconocido: ${command}`);
}
