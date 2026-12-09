import { redactSecrets } from '../shared/errors/azure-devops-errors.ts';

export type OutputFormat = 'json' | 'pretty';

/**
 * Format output. `json` is compact, `pretty` is indented; plain-text tool
 * results are printed as-is. `quiet` forces compact JSON.
 */
export function formatOutput(
  data: unknown,
  format: OutputFormat = 'json',
  quiet: boolean = false,
): string {
  if (typeof data === 'string') {
    return data;
  }
  if (!quiet && format === 'pretty') {
    return JSON.stringify(data, null, 2) ?? '';
  }
  return JSON.stringify(data) ?? '';
}

/**
 * Print formatted output to stdout.
 */
export function printOutput(
  data: unknown,
  format: OutputFormat = 'json',
  quiet: boolean = false,
): void {
  process.stdout.write(`${formatOutput(data, format, quiet)}\n`);
}

/**
 * Print an error as JSON to stderr, with secrets redacted.
 */
export function printError(
  error: unknown,
  format: OutputFormat = 'json',
): void {
  const errorObj =
    error instanceof Error
      ? { error: error.name, message: redactSecrets(error.message) }
      : { error: 'Unknown error', message: redactSecrets(String(error)) };

  const output =
    format === 'pretty'
      ? JSON.stringify(errorObj, null, 2)
      : JSON.stringify(errorObj);

  process.stderr.write(`${output}\n`);
}
