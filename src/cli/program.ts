import { Command, Option } from 'commander';
import { loadEnvFile } from '../shared/config/load-env.ts';
import { VERSION } from '../shared/config/version.ts';
import {
  getCliToolFilterOptions,
  resolveCliTools,
} from '../shared/cli-utils/tool-loader.ts';
import type { ToolFilterOptions } from '../shared/config/tool-filter.ts';
import {
  CliToolError,
  createCommand,
  executeTool,
  toToolArgs,
} from './commander.ts';
import { getCliSession } from './command-runner.ts';
import { printError, printOutput } from './output-formatter.ts';
import type { OutputFormat } from './output-formatter.ts';
import { createTaskContextCollectCommand } from './commands/task-context-collect.ts';

/** Global options that take a value, as they appear before the command. */
const GLOBAL_OPTIONS_WITH_VALUE = new Set(['--output', '--config']);

/**
 * Return the `--config <path>` (or `--config=<path>`) global option, read
 * from the arguments before the command name.
 */
export function findConfigArg(argv: readonly string[]): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--config=')) {
      return arg.slice('--config='.length);
    }
    if (arg === '--config') {
      return argv[i + 1];
    }
    if (GLOBAL_OPTIONS_WITH_VALUE.has(arg)) {
      i++;
    } else if (!arg.startsWith('-')) {
      return undefined;
    }
  }
  return undefined;
}

/**
 * Load configuration in the MCP server's order: an explicit `--config` file or
 * `AZURE_DEVOPS_ENV_FILE` (the file must exist), otherwise an optional `.env`
 * in the current directory. Values already in the environment take precedence.
 * Call this before `buildProgram`, which selects tools from the environment.
 */
export function loadCliEnvFile(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): void {
  const explicitEnvFile =
    findConfigArg(argv) ?? (env.AZURE_DEVOPS_ENV_FILE?.trim() || undefined);
  if (explicitEnvFile) {
    loadEnvFile(explicitEnvFile, { required: true });
  } else {
    loadEnvFile();
  }
}

interface GlobalOptions {
  output: OutputFormat;
  quiet: boolean;
}

function globalOptionsOf(command: Command): GlobalOptions {
  const opts = command.parent?.opts<Partial<GlobalOptions>>() ?? {};
  return { output: opts.output ?? 'json', quiet: opts.quiet === true };
}

/**
 * Build the azdevops-cli program: one command per enabled MCP tool
 * (snake_case name in kebab-case) plus CLI-only workflow commands.
 *
 * Tools are selected with the same filter as the MCP server
 * (`AZURE_DEVOPS_READ_ONLY`, `AZURE_DEVOPS_TOOLSETS`,
 * `AZURE_DEVOPS_ENABLED_TOOLS`, `AZURE_DEVOPS_DISABLED_TOOLS`). A disabled
 * tool keeps a hidden command that fails with the reason. Read-only mode also
 * disables `task-context-collect`, which writes and deletes local files.
 */
export function buildProgram(
  filterOptions: ToolFilterOptions = getCliToolFilterOptions(),
): Command {
  const program = new Command();

  program
    .name('azdevops-cli')
    .description('Azure DevOps CLI - Command line interface using MCP tools')
    .version(VERSION)
    .addOption(
      new Option('--output <format>', 'Output format')
        .choices(['json', 'pretty'])
        .default('json'),
    )
    .option('--quiet', 'Suppress additional output, only output data', false)
    .option(
      '--config <path>',
      'Environment file to load (same as AZURE_DEVOPS_ENV_FILE). Default: .env in the current directory',
    );

  const catalog = resolveCliTools(filterOptions);

  for (const tool of catalog.tools) {
    const command = createCommand(tool);
    command.action(
      async (options: Record<string, unknown>, invoked: Command) => {
        const { output, quiet } = globalOptionsOf(invoked);
        try {
          const result = await executeTool(
            tool,
            getCliSession(),
            toToolArgs(invoked, options),
          );
          printOutput(result, output, quiet);
        } catch (error) {
          printError(error, output);
          process.exitCode = 1;
        }
      },
    );
    program.addCommand(command);
  }

  const blocked = new Map(catalog.blocked);
  if (filterOptions.readOnly === true) {
    blocked.set(
      'task_context_collect',
      'Command task-context-collect is disabled because read-only mode is on (AZURE_DEVOPS_READ_ONLY=true). It writes and deletes files in its output directory.',
    );
  } else {
    program.addCommand(createTaskContextCollectCommand(() => getCliSession()));
  }

  for (const [name, reason] of blocked) {
    const command = new Command(name.replace(/_/g, '-'))
      .allowUnknownOption()
      .allowExcessArguments()
      .action((_options: unknown, invoked: Command) => {
        printError(new CliToolError(reason), globalOptionsOf(invoked).output);
        process.exitCode = 1;
      });
    program.addCommand(command, { hidden: true });
  }

  program.helpCommand('help [command]', 'Show help for a command');

  return program;
}
