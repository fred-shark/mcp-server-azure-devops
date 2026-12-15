import { Command, Option } from 'commander';
import {
  getJsonToolPayload,
  isMcpToolResult,
} from '../shared/registry/tool-registry.ts';
import type { ToolContext } from '../shared/session/azure-devops-session.ts';
import type { CliToolDefinition } from '../shared/cli-utils/tool-loader.ts';
import { schemaToCliOptions } from './zod-parser.ts';
import type { CliOption } from './zod-parser.ts';

/**
 * Error raised when a tool returns an MCP error result (`isError: true`).
 */
export class CliToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CliToolError';
  }
}

const propertyNamesByCommand = new WeakMap<Command, Map<string, string>>();

function applyParser(commanderOption: Option, option: CliOption): void {
  const parse = option.parse;
  if (!parse) {
    return;
  }
  commanderOption.argParser(
    option.type === 'array'
      ? (value: string, previous: unknown): unknown[] => {
          const items: unknown[] = Array.isArray(previous) ? previous : [];
          return [...items, parse(value)];
        }
      : (value: string) => parse(value),
  );
}

function buildOptions(option: CliOption): Option[] {
  const description = option.description ?? '';
  const main = new Option(option.flag, description);
  if (option.choices) {
    main.choices(option.choices);
  }
  applyParser(main, option);
  if (option.defaultValue !== undefined && option.type !== 'json') {
    main.default(option.defaultValue);
  }
  if (option.required && option.defaultValue === undefined) {
    main.makeOptionMandatory();
  }

  const options = [main];
  if (option.negatedFlag) {
    options.push(
      new Option(option.negatedFlag, `Set ${option.propertyName} to false`),
    );
  }
  if (option.legacyFlag) {
    const legacy = new Option(option.legacyFlag, description).hideHelp();
    if (option.choices) {
      legacy.choices(option.choices);
    }
    applyParser(legacy, option);
    options.push(legacy);
  }
  return options;
}

/**
 * Create a Commander command from a CLI tool definition.
 * The command name is the tool name in kebab-case (`get_me` -> `get-me`).
 */
export function createCommand(tool: CliToolDefinition): Command {
  const command = new Command(tool.name.replace(/_/g, '-'));
  command.description(tool.description);

  const attributeToProperty = new Map<string, string>();
  for (const cliOption of schemaToCliOptions(tool.inputSchema)) {
    for (const commanderOption of buildOptions(cliOption)) {
      attributeToProperty.set(
        commanderOption.attributeName(),
        cliOption.propertyName,
      );
      command.addOption(commanderOption);
    }
  }
  propertyNamesByCommand.set(command, attributeToProperty);
  command.helpOption('-h, --help', 'Show help for this command');

  return command;
}

/**
 * Map Commander's parsed option values back to the tool's property names,
 * dropping options the user did not pass.
 */
export function toToolArgs(
  command: Command,
  options: Record<string, unknown>,
): Record<string, unknown> {
  const mapping = propertyNamesByCommand.get(command);
  const args: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(options)) {
    if (value === undefined) {
      continue;
    }
    args[mapping?.get(key) ?? key] = value;
  }
  return args;
}

/**
 * Execute a tool and return the handler's value before MCP serialization,
 * so the CLI prints text results (such as wiki page content) unchanged and
 * serializes object results only once, with the chosen `--output` format.
 * A handler that returns a `jsonToolResult` yields its unserialized JSON
 * payload. Any other MCP result yields its text.
 */
export async function executeTool(
  tool: CliToolDefinition,
  ctx: ToolContext,
  args: Record<string, unknown>,
): Promise<unknown> {
  const value = await tool.invoke(ctx, args);
  if (!isMcpToolResult(value)) {
    return value;
  }
  const text = value.content.map((part) => part.text).join('\n');
  if (value.isError) {
    throw new CliToolError(text);
  }
  const payload = getJsonToolPayload(value);
  return payload !== undefined ? payload : text;
}
