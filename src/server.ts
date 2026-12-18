import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  GetLastVoucherTool,
  CreateVoucherTool,
  CreateNextVoucherTool,
  GetSalesPointsTool,
  GetVoucherTypesTool,
  GetConceptTypesTool,
  GetDocumentTypesTool,
  GetAliquotTypesTool,
  GetCurrenciesTypesTool,
  GetExchangeRateTool,
  GetOptionsTypesTool,
  GetTaxTypesTool,
  GetTaxConditionTypesTool,
  GetVoucherInfoTool,
  GetCertificateStatusTool,
  GetServerStatusTool,
} from "./tools/index.js";
import { CreateVoucherPrompt } from "./prompts/index.js";
import { createCertificatePreflight } from "./services/certificate/certificatePreflight.js";
import { certificateDependentTools } from "./services/certificate/certificateToolInventory.js";
import { getDefaultCertificateStatus } from "./services/arca/client.js";
import { packageVersion } from "./packageInfo.js";

type CertificateStatusMonitor = Parameters<typeof createCertificatePreflight>[0];

/**
 * Builds the MCP server with every tool and prompt registered. The certificate
 * monitor is injectable so tests can drive the tools in-process.
 */
export function createServer(
  // The certificate is resolved lazily so a configuration problem is reported by
  // the tools instead of preventing the server from starting.
  certificateStatus: CertificateStatusMonitor = {
    getStatus: (now) => getDefaultCertificateStatus().getStatus(now),
  },
): McpServer {
  const server = new McpServer({
    name: "arcamcp",
    version: packageVersion,
  });

  const certificatePreflight = createCertificatePreflight(certificateStatus);
  function registerTool(
    tool: { name: string; metadata: any; execute: (...args: any[]) => Promise<any> },
    requiresCertificate = certificateDependentTools.has(tool.name),
  ) {
    server.registerTool(
      tool.name,
      tool.metadata,
      certificatePreflight.wrap(tool.execute, requiresCertificate),
    );
  }

  registerTool(GetLastVoucherTool);
  registerTool(CreateVoucherTool);
  registerTool(CreateNextVoucherTool);
  registerTool(GetVoucherInfoTool);
  registerTool(GetSalesPointsTool);
  registerTool(GetVoucherTypesTool);
  registerTool(GetConceptTypesTool);
  registerTool(GetDocumentTypesTool);
  registerTool(GetAliquotTypesTool);
  registerTool(GetCurrenciesTypesTool);
  registerTool(GetExchangeRateTool);
  registerTool(GetOptionsTypesTool);
  registerTool(GetTaxTypesTool);
  registerTool(GetTaxConditionTypesTool);
  registerTool(GetCertificateStatusTool, false);
  registerTool(GetServerStatusTool, false);

  server.registerPrompt(CreateVoucherPrompt.name, CreateVoucherPrompt.metadata, (args) =>
    CreateVoucherPrompt.build(args),
  );

  return server;
}

export async function startStdioServer(): Promise<void> {
  await createServer().connect(new StdioServerTransport());
}
