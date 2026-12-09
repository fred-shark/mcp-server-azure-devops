import { Command } from 'commander';
import { VERSION } from '../shared/config/version.ts';
import { loadAllTools } from '../shared/cli-utils/tool-loader.ts';
import { createCommand, executeTool, toToolArgs } from './commander.ts';
import { getCliSession } from './command-runner.ts';
import { printError, printOutput } from './output-formatter.ts';
import type { OutputFormat } from './output-formatter.ts';
import { createTaskContextCollectCommand } from './commands/task-context-collect.ts';

/**
 * Build the azdevops-cli program: one command per registered MCP tool
 * (snake_case name in kebab-case) plus CLI-only workflow commands.
 */
export function buildProgram(): Command {
  const program = new Command();

  program
    .name('azdevops-cli')
    .description('Azure DevOps CLI - Command line interface using MCP tools')
    .version(VERSION)
    .option('--output <format>', 'Output format (json, pretty)', 'json')
    .option('--quiet', 'Suppress additional output, only output data', false);

  for (const tool of loadAllTools()) {
    const command = createCommand(tool);
    command.action(
      async (options: Record<string, unknown>, invoked: Command) => {
        const globalOptions = invoked.parent?.opts() ?? {};
        const outputFormat = globalOptions.output as OutputFormat;
        const quiet = globalOptions.quiet === true;
        try {
          const result = await executeTool(
            tool,
            getCliSession(),
            toToolArgs(invoked, options),
          );
          printOutput(result, outputFormat, quiet);
        } catch (error) {
          printError(error, outputFormat);
          process.exitCode = 1;
        }
      },
    );
    program.addCommand(command);
  }

  program.addCommand(createTaskContextCollectCommand(() => getCliSession()));
  program.helpCommand('help [command]', 'Show help for a command');

  return program;
}
