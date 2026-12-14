import { AzureDevOpsError } from '../../../shared/errors/index.ts';
import type { ToolContext } from '../../../shared/session/azure-devops-session.ts';
import type { ListWikiPagesOptions } from '../schemas.ts';
import { createWikiClient } from '../wiki-client.ts';
import type { WikiPageSummary } from '../wiki-client.ts';

export type { WikiPageSummary };

function pathSegments(path: string): string[] {
  return path.split('/').filter((segment) => segment.length > 0);
}

/**
 * Keep the pages at or below `path`, at most `recursionLevel` levels deeper
 * than `path`. The `pagesbatch` endpoint has no path or depth filter, so the
 * tool filters its full listing. Path comparison ignores case, as wiki paths do.
 */
export function filterWikiPagesByPath(
  pages: readonly WikiPageSummary[],
  path?: string,
  recursionLevel?: number,
): WikiPageSummary[] {
  const base = pathSegments(path ?? '/').map((s) => s.toLowerCase());
  return pages.filter((page) => {
    const segments = pathSegments(page.path).map((s) => s.toLowerCase());
    if (segments.length < base.length) {
      return false;
    }
    if (base.some((segment, index) => segments[index] !== segment)) {
      return false;
    }
    return (
      recursionLevel === undefined ||
      segments.length - base.length <= recursionLevel
    );
  });
}

/**
 * List wiki pages from a wiki sorted by order then path.
 */
export async function listWikiPages(
  options: ListWikiPagesOptions,
  ctx?: ToolContext,
): Promise<WikiPageSummary[]> {
  const organizationId = options.organizationId ?? undefined;
  const projectId = ctx
    ? ctx.resolveProjectId(options.projectId ?? undefined)
    : (options.projectId ?? '');

  try {
    const client = createWikiClient(ctx, {
      organizationId,
      projectId,
    });

    const pages = filterWikiPagesByPath(
      await client.listWikiPages(projectId, options.wikiId),
      options.path ?? undefined,
      options.recursionLevel ?? undefined,
    );
    return pages.map((page) => ({
      id: page.id,
      path: page.path,
      url: page.url,
      order: page.order,
    }));
  } catch (error) {
    if (error instanceof AzureDevOpsError) {
      throw error;
    }
    throw new AzureDevOpsError(
      `Failed to list wiki pages: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
