import type { McpToolResult } from '../registry/tool-registry.ts';
import type { ToolContext } from '../session/azure-devops-session.ts';
import {
  parseBooleanOption,
  parseCsvList,
  resolveEnabledTools,
} from '../config/tool-filter.ts';
import type { ToolFilterOptions, ToolsetName } from '../config/tool-filter.ts';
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
 * Tools that only work inside the long-running MCP server, with the reason
 * shown when someone calls them from the CLI.
 */
export const CLI_UNSUPPORTED_TOOLS: ReadonlyMap<string, string> = new Map([
  [
    'poll_events',
    'poll_events reads the event buffer of a running MCP server. Each CLI run starts with an empty buffer, so a cursor from an earlier run cannot be continued. Call poll_events through the MCP server instead.',
  ],
]);

export interface CliToolCatalog {
  /** Tools to expose as commands. */
  readonly tools: CliToolDefinition[];
  /** Registered tools that are not exposed, with the reason. */
  readonly blocked: ReadonlyMap<string, string>;
}

function loadRegistry(): Partial<Record<ToolsetName, CliToolDefinition[]>> {
  const registry: Partial<Record<ToolsetName, CliToolDefinition[]>> = {};
  for (const featureModule of getFeatureModules()) {
    registry[featureModule.toolset] = featureModule.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      readOnly: tool.readOnly,
      inputSchema: tool.toDefinition().inputSchema,
      execute: (ctx, args) => tool.execute(ctx, args),
    }));
  }
  return registry;
}

/**
 * Read the tool filter settings the MCP server also reads from the
 * environment: `AZURE_DEVOPS_TOOLSETS`, `AZURE_DEVOPS_ENABLED_TOOLS`,
 * `AZURE_DEVOPS_DISABLED_TOOLS`, and `AZURE_DEVOPS_READ_ONLY`.
 */
export function getCliToolFilterOptions(
  env: NodeJS.ProcessEnv = process.env,
): ToolFilterOptions {
  return {
    toolsets: parseCsvList(env.AZURE_DEVOPS_TOOLSETS),
    enabledTools: parseCsvList(env.AZURE_DEVOPS_ENABLED_TOOLS),
    disabledTools: parseCsvList(env.AZURE_DEVOPS_DISABLED_TOOLS),
    readOnly: parseBooleanOption(
      env.AZURE_DEVOPS_READ_ONLY,
      'AZURE_DEVOPS_READ_ONLY',
    ),
  };
}

/**
 * Select the CLI tools with the same `resolveEnabledTools` filter as the MCP
 * server, then drop tools that only work inside the server.
 */
export function resolveCliTools(
  options: ToolFilterOptions = {},
): CliToolCatalog {
  const registry = loadRegistry();
  const catalog = resolveEnabledTools(registry, options);
  const blocked = new Map<string, string>();

  for (const name of catalog.allToolNames) {
    if (catalog.readOnlyBlockedNames.has(name)) {
      blocked.set(
        name,
        `Tool '${name}' is disabled because read-only mode is on (AZURE_DEVOPS_READ_ONLY=true).`,
      );
    } else if (!catalog.enabledToolNames.has(name)) {
      blocked.set(
        name,
        `Tool '${name}' is disabled by AZURE_DEVOPS_TOOLSETS, AZURE_DEVOPS_ENABLED_TOOLS, or AZURE_DEVOPS_DISABLED_TOOLS.`,
      );
    }
  }

  const tools: CliToolDefinition[] = [];
  for (const tool of catalog.tools) {
    const unsupported = CLI_UNSUPPORTED_TOOLS.get(tool.name);
    if (unsupported === undefined) {
      tools.push(tool);
    } else {
      blocked.set(tool.name, unsupported);
    }
  }

  return {
    tools: tools.toSorted((a, b) => a.name.localeCompare(b.name)),
    blocked,
  };
}
