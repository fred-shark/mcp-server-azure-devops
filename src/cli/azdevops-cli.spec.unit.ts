import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { Command } from 'commander';
import { getFeatureModules } from '../server.ts';
import {
  CLI_UNSUPPORTED_TOOLS,
  getCliToolFilterOptions,
  resolveCliTools,
} from '../shared/cli-utils/tool-loader.ts';
import type { CliToolDefinition } from '../shared/cli-utils/tool-loader.ts';
import {
  createCommand,
  executeTool,
  parseCanonicalJson,
  toToolArgs,
} from './commander.ts';
import { formatOutput } from './output-formatter.ts';
import { buildProgram } from './program.ts';
import {
  propertyNameToFlag,
  schemaPropertyToCliOption,
  schemaToCliOptions,
} from './zod-parser.ts';

function findTool(name: string): CliToolDefinition {
  const tool = resolveCliTools().tools.find(
    (candidate) => candidate.name === name,
  );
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

function requiredArgs(tool: CliToolDefinition): string[] {
  return schemaToCliOptions(tool.inputSchema).flatMap((option) =>
    option.required ? [option.flag.split(' ')[0], '1'] : [],
  );
}

function commandNames(program: Command, hidden: boolean): string[] {
  const help = program.createHelp();
  const visible = new Set(
    help.visibleCommands(program).map((command) => command.name()),
  );
  return program.commands
    .map((command) => command.name())
    .filter((name) => visible.has(name) !== hidden);
}

void describe('azdevops-cli tool catalog', () => {
  void it('exposes every registered MCP tool the CLI supports', () => {
    const registered = getFeatureModules()
      .flatMap((featureModule) => featureModule.tools.map((t) => t.name))
      .filter((name) => !CLI_UNSUPPORTED_TOOLS.has(name))
      .sort((a, b) => a.localeCompare(b));
    assert.deepEqual(
      resolveCliTools().tools.map((tool) => tool.name),
      registered,
    );
  });

  void it('does not expose poll_events, which needs the running server', () => {
    const catalog = resolveCliTools();
    assert.ok(!catalog.tools.some((tool) => tool.name === 'poll_events'));
    assert.match(catalog.blocked.get('poll_events') ?? '', /MCP server/);
  });

  void it('drops write tools in read-only mode, like the MCP server', () => {
    const catalog = resolveCliTools({ readOnly: true });
    assert.ok(catalog.tools.length > 0);
    assert.ok(catalog.tools.every((tool) => tool.readOnly));
    for (const name of ['create_work_item', 'merge_pull_request']) {
      assert.ok(!catalog.tools.some((tool) => tool.name === name));
      assert.match(catalog.blocked.get(name) ?? '', /read-only mode/);
    }
  });

  void it('applies toolsets and allow and deny lists', () => {
    const catalog = resolveCliTools({
      toolsets: ['wikis'],
      disabledTools: ['create_wiki'],
    });
    const names = new Set(catalog.tools.map((tool) => tool.name));
    assert.ok(names.has('list_wiki_pages'));
    assert.ok(!names.has('create_wiki'));
    assert.ok(!names.has('get_me'));
    assert.match(catalog.blocked.get('get_me') ?? '', /disabled/);
  });

  void it('reads the filter from the same environment variables as the server', () => {
    assert.deepEqual(
      getCliToolFilterOptions({
        AZURE_DEVOPS_READ_ONLY: 'true',
        AZURE_DEVOPS_TOOLSETS: 'wikis,core',
        AZURE_DEVOPS_DISABLED_TOOLS: 'create_wiki',
      }),
      {
        toolsets: ['wikis', 'core'],
        enabledTools: undefined,
        disabledTools: ['create_wiki'],
        readOnly: true,
      },
    );
  });
});

void describe('azdevops-cli program', () => {
  let exitCode: typeof process.exitCode;
  let stderr: string[];
  let originalWrite: typeof process.stderr.write;

  beforeEach(() => {
    exitCode = process.exitCode;
    stderr = [];
    originalWrite = process.stderr.write.bind(process.stderr);
    process.stderr.write = (chunk: string | Uint8Array) => {
      stderr.push(String(chunk));
      return true;
    };
  });

  afterEach(() => {
    process.stderr.write = originalWrite;
    process.exitCode = exitCode;
  });

  void it('builds a kebab-case command per tool plus task-context-collect', () => {
    const names = commandNames(buildProgram({}), false);
    assert.ok(names.includes('get-me'));
    assert.ok(names.includes('list-wiki-pages'));
    assert.ok(names.includes('merge-pull-request'));
    assert.ok(names.includes('task-context-collect'));
    assert.ok(!names.includes('poll-events'));
    assert.equal(new Set(names).size, names.length);
  });

  void it('hides write commands in read-only mode and explains the failure', async () => {
    const program = buildProgram({ readOnly: true });
    assert.ok(!commandNames(program, false).includes('create-work-item'));
    assert.ok(commandNames(program, true).includes('create-work-item'));

    await program.parseAsync(
      ['create-work-item', '--title', 'x', '--work-item-type', 'Task'],
      { from: 'user' },
    );
    assert.equal(process.exitCode, 1);
    assert.match(stderr.join(''), /read-only mode/);
  });
});

void describe('azdevops-cli option mapping', () => {
  void it('converts property names to kebab-case flags', () => {
    assert.equal(propertyNameToFlag('projectId'), 'project-id');
    assert.equal(propertyNameToFlag('wiql_query'), 'wiql-query');
    assert.equal(propertyNameToFlag('top'), 'top');
  });

  void it('unwraps nullable schemas', () => {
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

  void it('parses objects and unions as JSON', () => {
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

  void it('marks required properties', () => {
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

  void it('maps parsed flags back to tool argument names', () => {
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

  void it('still accepts the camelCase flags of earlier versions', () => {
    const tool = findTool('list_wiki_pages');
    assert.deepEqual(
      parseToolArgs(tool, ['--wikiId', 'W', '--recursionLevel', '1']),
      { wikiId: 'W', recursionLevel: 1 },
    );
    const help = createCommand(tool).helpInformation();
    assert.match(help, /--wiki-id/);
    assert.doesNotMatch(help, /--wikiId/);
  });

  void it('rejects a missing required flag', () => {
    assert.throws(
      () => parseToolArgs(findTool('list_wiki_pages'), []),
      /required option '--wiki-id <value>' not specified/,
    );
  });

  void it('passes all three states of a boolean flag', () => {
    const tool = findTool('merge_pull_request');
    const base = requiredArgs(tool);
    const parse = (extra: string[]): unknown =>
      parseToolArgs(tool, [...base, ...extra]).autoComplete;

    assert.equal(parse([]), undefined);
    assert.equal(parse(['--auto-complete']), true);
    assert.equal(parse(['--auto-complete', 'true']), true);
    assert.equal(parse(['--auto-complete', 'false']), false);
    assert.equal(parse(['--no-auto-complete']), false);
    assert.equal(parse(['--autoComplete', 'false']), false);
    assert.throws(() => parse(['--auto-complete', 'maybe']), /Invalid boolean/);
  });

  void it('collects repeated array flags with typed items', () => {
    const tool = findTool('create_pull_request');
    const args = parseToolArgs(tool, [
      ...requiredArgs(tool),
      '--work-item-refs',
      '1',
      '2',
    ]);
    assert.deepEqual(args.workItemRefs, [1, 2]);
  });
});

void describe('azdevops-cli execution', () => {
  const fakeTool = (text: string, isError?: boolean): CliToolDefinition => ({
    name: 'fake_tool',
    description: 'fake',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    execute: () =>
      Promise.resolve({
        content: [{ type: 'text', text }],
        ...(isError ? { isError } : {}),
      }),
  });
  const ctx = {} as Parameters<CliToolDefinition['execute']>[0];

  void it('parses JSON produced by formatToolResult', async () => {
    assert.deepEqual(
      await executeTool(fakeTool(JSON.stringify({ a: 1 }, null, 2)), ctx, {}),
      { a: 1 },
    );
  });

  void it('returns text results unchanged', async () => {
    for (const text of [
      'plain',
      '9007199254740993',
      '{"a":1}',
      '[link](https://example.com)',
      '1.0',
    ]) {
      assert.equal(await executeTool(fakeTool(text), ctx, {}), text);
    }
    assert.equal(parseCanonicalJson('9007199254740993'), '9007199254740993');
  });

  void it('throws on MCP error results', async () => {
    await assert.rejects(executeTool(fakeTool('boom', true), ctx, {}), /boom/);
  });

  void it('formats output', () => {
    assert.equal(formatOutput({ a: 1 }), '{"a":1}');
    assert.equal(formatOutput({ a: 1 }, 'pretty'), '{\n  "a": 1\n}');
    assert.equal(formatOutput({ a: 1 }, 'pretty', true), '{"a":1}');
    assert.equal(formatOutput('text', 'pretty'), 'text');
  });
});
