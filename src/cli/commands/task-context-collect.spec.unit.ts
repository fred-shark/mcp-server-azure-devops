import { describe, test } from 'node:test';
import { expect } from '../../shared/test/jest-compat.ts';
import { resolveTaskContextArtifactIncludes } from './task-context-collect.ts';

void describe('task-context-collect CLI options', () => {
  void test('includes comments in the default artifact set', () => {
    expect(resolveTaskContextArtifactIncludes({ workItemId: 123 })).toEqual({
      includeWiki: true,
      includePrs: true,
      includeCommits: true,
      includeComments: true,
      includeChecks: false,
    });
  });

  void test('requires include-comments in selective artifact mode', () => {
    expect(
      resolveTaskContextArtifactIncludes({
        workItemId: 123,
        includePrs: true,
      }),
    ).toEqual({
      includeWiki: false,
      includePrs: true,
      includeCommits: false,
      includeComments: false,
      includeChecks: false,
    });

    expect(
      resolveTaskContextArtifactIncludes({
        workItemId: 123,
        includeComments: true,
      }).includeComments,
    ).toBe(true);
  });
});
