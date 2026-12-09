import type { McpToolResult } from '../registry/tool-registry.ts';
import type { ToolContext } from '../session/azure-devops-session.ts';
import { getFeatureModules } from '../../server.ts';

/**
 * JSON Schema object as produced by `toJsonSchema` for a tool's input.
 */
export type JsonSchemaObject = Record<string, unknown>;

/**
 * CLI view of a registered MCP tool.
 */
export interface CliToolDefinition {
  /** Tool name (e.g. "get_me"). */
  readonly name: string;
  readonly description: string;
  readonly readOnly: boolean;
  readonly inputSchema: JsonSchemaObject;
  readonly execute: (ctx: ToolContext, args: unknown) => Promise<McpToolResult>;
}

/**
 * Load every MCP tool from the server's feature registry, so the CLI exposes
 * exactly the tools the MCP server registers (no hand-maintained name map).
 */
export function loadAllTools(): CliToolDefinition[] {
  const tools: CliToolDefinition[] = [];
  for (const featureModule of getFeatureModules()) {
    for (const tool of featureModule.tools) {
      tools.push({
        name: tool.name,
        description: tool.description,
        readOnly: tool.readOnly,
        inputSchema: tool.toDefinition().inputSchema as JsonSchemaObject,
        execute: (ctx, args) => tool.execute(ctx, args),
      });
    }
  }
  return tools.sort((a, b) => a.name.localeCompare(b.name));
}
