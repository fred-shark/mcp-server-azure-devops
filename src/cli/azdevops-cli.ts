#!/usr/bin/env node
/**
 * azdevops-cli — command line interface exposing every MCP tool as a command,
 * plus CLI-only workflows such as `task-context-collect`.
 */

import { loadEnvFile } from '../shared/config/load-env.ts';
import { printError } from './output-formatter.ts';
import { buildProgram } from './program.ts';

async function main(): Promise<void> {
  loadEnvFile();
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
