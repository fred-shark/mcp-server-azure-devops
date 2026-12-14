import { Command } from 'commander';
import type { ToolContext } from '../../shared/session/azure-devops-session.ts';
import {
  collectTaskContext,
  defaultOutputDir,
} from '../../workflows/task-context-export/index.ts';
import type {
  TaskContextCollectCliOptions,
  TaskContextCollectOptions,
} from '../../workflows/task-context-export/index.ts';

export function createTaskContextCollectCommand(
  getSession: () => ToolContext,
): Command {
  const command = new Command('task-context-collect');
  command
    .description('Collect an AI evidence pack for a completed work item')
    .requiredOption('--work-item-id <number>', 'Root work item ID', parseNumber)
    .option('--project <name>', 'Azure DevOps project name or ID')
    .option('--out <path>', 'Output directory')
    .option(
      '--activity-filter <activity>',
      'Only fully collect child tasks with this Activity',
    )
    .option('--include-wiki', 'Collect wiki pages')
    .option('--include-prs', 'Collect pull request metadata')
    .option('--include-commits', 'Collect commit metadata')
    .option('--include-comments', 'Collect work item and pull request comments')
    .option(
      '--include-checks',
      'Collect pull request checks and policy evaluations',
    )
    .option('--include-raw', 'Write raw JSON files', true)
    .action(async (options: TaskContextCollectCliOptions) => {
      const ctx = getSession();
      const project = ctx.resolveOptionalProjectId(options.project);
      if (!project) {
        throw new Error(
          'Project is not specified. Pass --project or configure default project in environment/config.',
        );
      }

      const connection = await ctx.getWebApi();
      const outputDir = options.out ?? defaultOutputDir(options.workItemId);
      const includes = resolveTaskContextArtifactIncludes(options);

      const manifest = await collectTaskContext({
        connection,
        ctx,
        project,
        workItemId: options.workItemId,
        outputDir,
        organizationId: undefined,
        activityFilter: options.activityFilter,
        ...includes,
        includeRaw: options.includeRaw ?? true,
      });

      process.stdout.write(
        `${JSON.stringify(
          {
            outputDir: manifest.outputDir,
            manifestFile: 'manifest.json',
            rootWorkItemId: manifest.rootWorkItemId,
            warnings: manifest.warnings.length,
            errors: manifest.errors.length,
          },
          null,
          2,
        )}\n`,
      );
    });

  return command;
}

export function resolveTaskContextArtifactIncludes(
  options: TaskContextCollectCliOptions,
): Pick<
  TaskContextCollectOptions,
  | 'includeWiki'
  | 'includePrs'
  | 'includeCommits'
  | 'includeComments'
  | 'includeChecks'
> {
  const hasArtifactIncludeFlags = Boolean(
    options.includeWiki ||
    options.includePrs ||
    options.includeCommits ||
    options.includeComments ||
    options.includeChecks,
  );
  return {
    includeWiki: options.includeWiki ?? !hasArtifactIncludeFlags,
    includePrs: options.includePrs ?? !hasArtifactIncludeFlags,
    includeCommits: options.includeCommits ?? !hasArtifactIncludeFlags,
    includeComments: options.includeComments ?? !hasArtifactIncludeFlags,
    includeChecks: options.includeChecks ?? false,
  };
}

function parseNumber(value: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid number: ${value}`);
  }
  return parsed;
}
