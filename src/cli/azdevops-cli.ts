#!/usr/bin/env node
/**
 * azdevops-cli — command line interface exposing every MCP tool as a command,
 * plus CLI-only workflows such as `task-context-collect`.
 */

import { printError } from './output-formatter.ts';
import { buildProgram, loadCliEnvFile } from './program.ts';

async function main(): Promise<void> {
  loadCliEnvFile(process.argv.slice(2));
  const program = buildProgram();
  if (process.argv.length <= 2) {
    program.help();
  }
  await program.parseAsync(process.argv);
}

main().catch((error: unknown) => {
  printError(error);
  process.exitCode = 1;
});
