import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { filterWikiPagesByPath } from './feature.ts';
import type { WikiPageSummary } from './feature.ts';

const pages: WikiPageSummary[] = [
  '/Home',
  '/Docs',
  '/Docs/Setup',
  '/Docs/Setup/Linux',
  '/Docs/Setup/Linux/Ubuntu',
  '/Docs-Archive',
  '/docs/Lowercase',
].map((path, index) => ({ id: index + 1, path, url: '', order: index }));

const pathsOf = (result: WikiPageSummary[]): string[] =>
  result.map((page) => page.path);

void describe('filterWikiPagesByPath', () => {
  void it('returns every page without filters', () => {
    assert.equal(filterWikiPagesByPath(pages).length, pages.length);
    assert.equal(filterWikiPagesByPath(pages, '/').length, pages.length);
  });

  void it('keeps the page at path and the pages below it, ignoring case', () => {
    assert.deepEqual(pathsOf(filterWikiPagesByPath(pages, '/Docs')), [
      '/Docs',
      '/Docs/Setup',
      '/Docs/Setup/Linux',
      '/Docs/Setup/Linux/Ubuntu',
      '/docs/Lowercase',
    ]);
  });

  void it('does not match sibling pages that share a name prefix', () => {
    assert.ok(
      !pathsOf(filterWikiPagesByPath(pages, '/Docs')).includes('/Docs-Archive'),
    );
  });

  void it('limits depth below path with recursionLevel', () => {
    assert.deepEqual(pathsOf(filterWikiPagesByPath(pages, '/Docs/', 1)), [
      '/Docs',
      '/Docs/Setup',
      '/docs/Lowercase',
    ]);
    assert.deepEqual(pathsOf(filterWikiPagesByPath(pages, undefined, 1)), [
      '/Home',
      '/Docs',
      '/Docs-Archive',
    ]);
  });
});
