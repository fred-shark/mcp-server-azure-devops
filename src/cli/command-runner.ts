import { createSessionFromEnv } from '../shared/session/azure-devops-session.ts';
import type { ToolContext } from '../shared/session/azure-devops-session.ts';

/**
 * Create a tool session from the same environment variables the MCP server
 * reads (`AZURE_DEVOPS_ORG_URL`, `AZURE_DEVOPS_AUTH_METHOD`, `AZURE_DEVOPS_PAT`,
 * `AZURE_DEVOPS_DEFAULT_PROJECT`, `AZURE_DEVOPS_API_VERSION`).
 * Throws `AzureDevOpsValidationError` when the configuration is invalid;
 * connections are opened lazily on first use.
 */
export function getCliSession(): ToolContext {
  return createSessionFromEnv();
}
