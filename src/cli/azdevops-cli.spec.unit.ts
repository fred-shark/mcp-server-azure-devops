import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { Command } from 'commander';
import { z } from 'zod';
import { getFeatureModules } from '../server.ts';
import {
  CLI_UNSUPPORTED_TOOLS,
  getCliToolFilterOptions,
  resolveCliTools,
} from '../shared/cli-utils/tool-loader.ts';
import type { CliToolDefinition } from '../shared/cli-utils/tool-loader.ts';
import {
  defineTool,
  jsonToolResult,
  textToolResult,
} from '../shared/registry/tool-registry.ts';
import { createCommand, executeTool, toToolArgs } from './commander.ts';
import { formatOutput } from './output-formatter.ts';
import { buildProgram, findConfigArg, loadCliEnvFile } from './program.ts';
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
    assert.match(
      catalog.blocked.get('get_me') ?? '',
      /toolset 'users' is not selected by AZURE_DEVOPS_TOOLSETS/,
    );
    assert.match(
      catalog.blocked.get('create_wiki') ?? '',
      /listed in AZURE_DEVOPS_DISABLED_TOOLS/,
    );
  });

  void it('names AZURE_DEVOPS_ENABLED_TOOLS when the allowlist removes a tool', () => {
    const catalog = resolveCliTools({ enabledTools: ['get_me'] });
    assert.deepEqual(
      catalog.tools.map((tool) => tool.name),
      ['get_me'],
    );
    assert.match(
      catalog.blocked.get('list_projects') ?? '',
      /not listed in AZURE_DEVOPS_ENABLED_TOOLS/,
    );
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

  void it('disables task-context-collect in read-only mode', async () => {
    const program = buildProgram({ readOnly: true });
    assert.ok(!commandNames(program, false).includes('task-context-collect'));
    await program.parseAsync(['task-context-collect', '--work-item-id', '1'], {
      from: 'user',
    });
    assert.equal(process.exitCode, 1);
    assert.match(stderr.join(''), /writes and deletes files/);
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
  const fakeTool = (value: unknown): CliToolDefinition => ({
    name: 'fake_tool',
    description: 'fake',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    invoke: () => Promise.resolve(value),
  });
  const ctx = {} as Parameters<CliToolDefinition['invoke']>[0];

  void it('returns object results unserialized', async () => {
    assert.deepEqual(await executeTool(fakeTool({ a: 1 }), ctx, {}), { a: 1 });
  });

  void it('prints text results unchanged with every output format', async () => {
    const texts = [
      'plain',
      '9007199254740993',
      '"hello"',
      '{\n  "a": 1\n}',
      '{"a":1}',
      '[link](https://example.com)',
    ];
    for (const text of texts) {
      const result = await executeTool(fakeTool(text), ctx, {});
      assert.equal(result, text);
      assert.equal(formatOutput(result), text);
      assert.equal(formatOutput(result, 'pretty'), text);
      assert.equal(formatOutput(result, 'json', true), text);
    }
  });

  void it('keeps text that a registered tool handler returns', async () => {
    const page = '"hello"';
    const registered = defineTool({
      name: 'get_text',
      description: 'Return page text',
      schema: z.object({ id: z.string() }),
      readOnly: true,
      handler: (_ctx, input) => Promise.resolve(`${page}${input.id}`),
    });
    const tool: CliToolDefinition = {
      name: registered.name,
      description: 'Return page text',
      readOnly: true,
      inputSchema: { type: 'object', properties: {} },
      invoke: (toolCtx, args) => registered.invoke(toolCtx, args),
    };
    const result = await executeTool(tool, ctx, { id: '' });
    assert.equal(result, page);
    assert.equal(formatOutput(result, 'pretty'), page);
  });

  void it('returns the text of MCP results and throws on MCP errors', async () => {
    assert.equal(
      await executeTool(
        fakeTool({ content: [{ type: 'text', text: 'done' }] }),
        ctx,
        {},
      ),
      'done',
    );
    await assert.rejects(
      executeTool(
        fakeTool({ content: [{ type: 'text', text: 'boom' }], isError: true }),
        ctx,
        {},
      ),
      /boom/,
    );
  });

  void it('returns the data of JSON tool results, not their indented text', async () => {
    const projects = [{ id: 'p1', name: 'One' }];
    const listResult = await executeTool(
      fakeTool(jsonToolResult({ items: projects, count: 1 }, projects)),
      ctx,
      {},
    );
    assert.deepEqual(listResult, projects);
    assert.equal(
      formatOutput(listResult, 'json', true),
      JSON.stringify(projects),
    );

    const batch = { items: [], count: 0, requestedCount: 1, missingIds: [7] };
    assert.deepEqual(
      await executeTool(fakeTool(jsonToolResult({ ...batch })), ctx, {}),
      batch,
    );
  });

  void it('keeps the raw text of text tool results', async () => {
    const markdown = '# Page\n\n{"not": "json"}';
    assert.equal(
      await executeTool(
        fakeTool(textToolResult({ path: '/Page' }, markdown)),
        ctx,
        {},
      ),
      markdown,
    );
  });

  void it('formats object output', () => {
    assert.equal(formatOutput({ a: 1 }), '{"a":1}');
    assert.equal(formatOutput({ a: 1 }, 'pretty'), '{\n  "a": 1\n}');
    assert.equal(formatOutput({ a: 1 }, 'pretty', true), '{"a":1}');
  });
});

void describe('azdevops-cli configuration loading', () => {
  const managedKeys = [
    'AZURE_DEVOPS_READ_ONLY',
    'AZURE_DEVOPS_ENV_FILE',
    'AZURE_DEVOPS_CLI_TEST_MARKER',
  ];
  let saved: Record<string, string | undefined>;
  let dir: string;

  beforeEach(() => {
    saved = Object.fromEntries(managedKeys.map((k) => [k, process.env[k]]));
    for (const key of managedKeys) {
      delete process.env[key];
    }
    dir = mkdtempSync(path.join(os.tmpdir(), 'azdevops-cli-'));
  });

  afterEach(() => {
    for (const key of managedKeys) {
      if (saved[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = saved[key];
      }
    }
    rmSync(dir, { recursive: true, force: true });
  });

  const writeEnvFile = (name: string, content: string): string => {
    const file = path.join(dir, name);
    writeFileSync(file, content);
    return file;
  };

  void it('finds --config only among global options', () => {
    assert.equal(findConfigArg(['--config', 'a.env', 'get-me']), 'a.env');
    assert.equal(
      findConfigArg(['--output', 'pretty', '--config=b.env']),
      'b.env',
    );
    assert.equal(findConfigArg(['get-me', '--config', 'c.env']), undefined);
    assert.equal(findConfigArg(['--output', '--config', 'get-me']), undefined);
  });

  void it('applies read-only mode from AZURE_DEVOPS_ENV_FILE', () => {
    process.env.AZURE_DEVOPS_ENV_FILE = writeEnvFile(
      'ado.env',
      'AZURE_DEVOPS_READ_ONLY=true\n',
    );
    loadCliEnvFile([]);
    const names = commandNames(buildProgram(), false);
    assert.ok(!names.includes('merge-pull-request'));
    assert.ok(!names.includes('create-work-item'));
    assert.ok(!names.includes('task-context-collect'));
    assert.ok(names.includes('get-me'));
  });

  void it('prefers --config over AZURE_DEVOPS_ENV_FILE and keeps process env values', () => {
    process.env.AZURE_DEVOPS_ENV_FILE = writeEnvFile(
      'env-file.env',
      'AZURE_DEVOPS_CLI_TEST_MARKER=env-file\n',
    );
    const configFile = writeEnvFile(
      'config.env',
      'AZURE_DEVOPS_CLI_TEST_MARKER=config\nAZURE_DEVOPS_READ_ONLY=true\n',
    );
    loadCliEnvFile(['--config', configFile, 'get-me']);
    assert.equal(process.env.AZURE_DEVOPS_CLI_TEST_MARKER, 'config');

    process.env.AZURE_DEVOPS_READ_ONLY = 'false';
    loadCliEnvFile(['--config', configFile]);
    assert.equal(process.env.AZURE_DEVOPS_READ_ONLY, 'false');
  });

  void it('fails when the explicit file does not exist', () => {
    assert.throws(
      () => loadCliEnvFile(['--config', path.join(dir, 'missing.env')]),
      /Environment file not found/,
    );
  });
});
