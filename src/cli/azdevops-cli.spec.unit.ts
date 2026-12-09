import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { getFeatureModules } from '../server.ts';
import { loadAllTools } from '../shared/cli-utils/tool-loader.ts';
import type { CliToolDefinition } from '../shared/cli-utils/tool-loader.ts';
import { createCommand, executeTool, toToolArgs } from './commander.ts';
import { formatOutput } from './output-formatter.ts';
import { buildProgram } from './program.ts';
import {
  propertyNameToFlag,
  schemaPropertyToCliOption,
  schemaToCliOptions,
} from './zod-parser.ts';

function findTool(name: string): CliToolDefinition {
  const tool = loadAllTools().find((candidate) => candidate.name === name);
  assert.ok(tool, `tool ${name} should be loaded`);
  return tool;
}

function parseToolArgs(
  tool: CliToolDefinition,
  argv: string[],
): Record<string, unknown> {
  const command = createCommand(tool);
  command.exitOverride();
  command.parse(argv, { from: 'user' });
  return toToolArgs(command, command.opts());
}

describe('azdevops-cli tool loading', () => {
  test('exposes every registered MCP tool', () => {
    const registered = getFeatureModules()
      .flatMap((featureModule) => featureModule.tools.map((t) => t.name))
      .sort();
    assert.deepEqual(
      loadAllTools().map((tool) => tool.name),
      registered,
    );
  });

  test('builds a kebab-case command per tool plus task-context-collect', () => {
    const names = buildProgram().commands.map((command) => command.name());
    assert.ok(names.includes('get-me'));
    assert.ok(names.includes('list-wiki-pages'));
    assert.ok(names.includes('merge-pull-request'));
    assert.ok(names.includes('task-context-collect'));
    assert.equal(new Set(names).size, names.length);
  });
});

describe('azdevops-cli option mapping', () => {
  test('converts property names to kebab-case flags', () => {
    assert.equal(propertyNameToFlag('projectId'), 'project-id');
    assert.equal(propertyNameToFlag('wiql_query'), 'wiql-query');
    assert.equal(propertyNameToFlag('top'), 'top');
  });

  test('unwraps nullable schemas', () => {
    const fromTypeArray = schemaPropertyToCliOption('projectId', {
      type: ['string', 'null'],
    });
    assert.equal(fromTypeArray.type, 'string');
    assert.equal(fromTypeArray.flag, '--project-id <value>');

    const fromAnyOf = schemaPropertyToCliOption('recursionLevel', {
      anyOf: [{ type: 'integer' }, { type: 'null' }],
    });
    assert.equal(fromAnyOf.type, 'number');
    assert.equal(fromAnyOf.parse?.('3'), 3);
  });

  test('parses objects and unions as JSON', () => {
    const objectOption = schemaPropertyToCliOption('additionalFields', {
      type: 'object',
    });
    assert.deepEqual(objectOption.parse?.('{"a":1}'), { a: 1 });
    assert.throws(() => objectOption.parse?.('{oops'), /Invalid JSON/);

    const unionOption = schemaPropertyToCliOption('state', {
      anyOf: [{ type: 'string' }, { type: 'array' }],
    });
    assert.deepEqual(unionOption.parse?.('["a","b"]'), ['a', 'b']);
    assert.equal(unionOption.parse?.('inProgress'), 'inProgress');
  });

  test('marks required properties', () => {
    const options = schemaToCliOptions({
      type: 'object',
      properties: { wikiId: { type: 'string' }, path: { type: 'string' } },
      required: ['wikiId'],
    });
    assert.deepEqual(
      options.map((option) => [option.propertyName, option.required]),
      [
        ['wikiId', true],
        ['path', false],
      ],
    );
  });

  test('maps parsed flags back to tool argument names', () => {
    const args = parseToolArgs(findTool('list_wiki_pages'), [
      '--project-id',
      'Proj',
      '--wiki-id',
      'Proj.wiki',
      '--path',
      '/Docs',
      '--recursion-level',
      '2',
    ]);
    assert.deepEqual(args, {
      projectId: 'Proj',
      wikiId: 'Proj.wiki',
      path: '/Docs',
      recursionLevel: 2,
    });
  });

  test('rejects a missing required flag', () => {
    assert.throws(
      () => parseToolArgs(findTool('list_wiki_pages'), []),
      /required option '--wiki-id <value>' not specified/,
    );
  });

  test('collects repeated array flags with typed items', () => {
    const tool = findTool('create_pull_request');
    const required = schemaToCliOptions(tool.inputSchema)
      .filter((option) => option.required)
      .flatMap((option) => [option.flag.split(' ')[0], 'x']);
    const args = parseToolArgs(tool, [
      ...required,
      '--work-item-refs',
      '1',
      '2',
    ]);
    assert.deepEqual(args.workItemRefs, [1, 2]);
  });
});

describe('azdevops-cli execution', () => {
  const fakeTool = (text: string, isError?: boolean): CliToolDefinition => ({
    name: 'fake_tool',
    description: 'fake',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    execute: async () => ({
      content: [{ type: 'text', text }],
      ...(isError ? { isError } : {}),
    }),
  });
  const ctx = {} as Parameters<CliToolDefinition['execute']>[0];

  test('returns parsed JSON or raw text', async () => {
    assert.deepEqual(await executeTool(fakeTool('{"a":1}'), ctx, {}), {
      a: 1,
    });
    assert.equal(await executeTool(fakeTool('plain'), ctx, {}), 'plain');
  });

  test('throws on MCP error results', async () => {
    await assert.rejects(executeTool(fakeTool('boom', true), ctx, {}), /boom/);
  });

  test('formats output', () => {
    assert.equal(formatOutput({ a: 1 }), '{"a":1}');
    assert.equal(formatOutput({ a: 1 }, 'pretty'), '{\n  "a": 1\n}');
    assert.equal(formatOutput({ a: 1 }, 'pretty', true), '{"a":1}');
    assert.equal(formatOutput('text', 'pretty'), 'text');
  });
});
