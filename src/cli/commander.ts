import { Command, Option } from 'commander';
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

function buildOption(option: CliOption): Option {
  const commanderOption = new Option(option.flag, option.description ?? '');
  if (option.choices) {
    commanderOption.choices(option.choices);
  }
  if (option.parse) {
    const parse = option.parse;
    commanderOption.argParser(
      option.type === 'array'
        ? (value: string, previous: unknown) => [
            ...(Array.isArray(previous) ? previous : []),
            parse(value),
          ]
        : (value: string) => parse(value),
    );
  }
  if (option.defaultValue !== undefined && option.type !== 'json') {
    commanderOption.default(option.defaultValue);
  }
  if (option.required && option.defaultValue === undefined) {
    commanderOption.makeOptionMandatory();
  }
  return commanderOption;
}

/**
 * Create a Commander command from a CLI tool definition.
 * The command name is the tool name in kebab-case (`get_me` -> `get-me`).
 */
export function createCommand(tool: CliToolDefinition): Command {
  const command = new Command(tool.name.replace(/_/g, '-'));
  command.description(tool.description);

  const cliOptions = schemaToCliOptions(tool.inputSchema);
  const attributeToProperty = new Map<string, string>();
  for (const cliOption of cliOptions) {
    const commanderOption = buildOption(cliOption);
    attributeToProperty.set(
      commanderOption.attributeName(),
      cliOption.propertyName,
    );
    command.addOption(commanderOption);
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
 * Execute a tool and return its result: parsed JSON when the tool returns
 * JSON text, otherwise the raw text.
 */
export async function executeTool(
  tool: CliToolDefinition,
  ctx: ToolContext,
  args: Record<string, unknown>,
): Promise<unknown> {
  const result = await tool.execute(ctx, args);
  const text = result.content.map((part) => part.text).join('\n');
  if (result.isError) {
    throw new CliToolError(text);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}
