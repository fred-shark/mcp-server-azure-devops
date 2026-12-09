import { Command, Option } from 'commander';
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
 * tool keeps a hidden command that fails with the reason.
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
    .option('--quiet', 'Suppress additional output, only output data', false);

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

  for (const [name, reason] of catalog.blocked) {
    const command = new Command(name.replace(/_/g, '-'))
      .allowUnknownOption()
      .allowExcessArguments()
      .action((_options: unknown, invoked: Command) => {
        printError(new CliToolError(reason), globalOptionsOf(invoked).output);
        process.exitCode = 1;
      });
    program.addCommand(command, { hidden: true });
  }

  program.addCommand(createTaskContextCollectCommand(() => getCliSession()));
  program.helpCommand('help [command]', 'Show help for a command');

  return program;
}
