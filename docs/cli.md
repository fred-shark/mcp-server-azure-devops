# Command Line Interface (`azdevops-cli`)

<!-- doc-meta: mode=reference, audience=USER -->

The package ships a second binary, `azdevops-cli`, that exposes every MCP tool as a terminal command and adds CLI-only workflows such as `task-context-collect`. It reads the same environment variables as the MCP server (`AZURE_DEVOPS_ORG_URL`, `AZURE_DEVOPS_AUTH_METHOD`, `AZURE_DEVOPS_PAT`, `AZURE_DEVOPS_DEFAULT_PROJECT`, `AZURE_DEVOPS_API_VERSION`).

## Load settings from a file

The CLI loads settings from a file in the same order as the MCP server:

1. `--config <path>`, given before the command name, loads that file.
2. Else, `AZURE_DEVOPS_ENV_FILE` names the file to load.
3. Else, the CLI loads `.env` from the current directory if it exists.

A file given with `--config` or `AZURE_DEVOPS_ENV_FILE` must exist, or the CLI stops with an error. Variables that the shell already sets keep their values.

```bash
azdevops-cli --config ~/ado/onprem.env list-projects
AZURE_DEVOPS_ENV_FILE=~/ado/onprem.env azdevops-cli list-projects
```

## Run the CLI

```bash
# Install globally
npm install -g @fred-shark/mcp-server-azure-devops
azdevops-cli --help

# Or run without installing
npx -y -p @fred-shark/mcp-server-azure-devops azdevops-cli --help

# From a source checkout
npm run cli -- --help
```

## Tool commands

Each MCP tool becomes a command with its snake_case name in kebab-case, and each tool parameter becomes a kebab-case flag: `list_wiki_pages` with `wikiId` becomes `list-wiki-pages --wiki-id`. The CLI also accepts the camelCase flags of earlier versions, such as `--wikiId`, but help shows only the kebab-case form.

```bash
azdevops-cli get-me
azdevops-cli list-projects --output pretty
azdevops-cli get-repository-tree --project-id MyProject --repository-id MyRepo
azdevops-cli search-work-items --search-text "login timeout"
azdevops-cli list-wiki-pages --wiki-id MyProject.wiki --path /Docs --recursion-level 2
azdevops-cli merge-pull-request --pull-request-id 42 --no-auto-complete
azdevops-cli create-work-item --work-item-type Task --title "Fix" --additional-fields '{"Microsoft.VSTS.Common.Priority":1}'
```

Flag values follow the parameter type:

- **Strings and enums:** passed as-is. Enum values are checked against the allowed values.
- **Numbers:** parsed as numbers.
- **Booleans:** `--flag` or `--flag true` sets `true`. `--flag false` or `--no-flag` sets `false`. Omit the flag to leave the parameter unset.
- **Arrays:** list several values after the flag (`--work-item-refs 1 2 3`).
- **Objects and union types:** passed as JSON.

## Select tools

The CLI selects tools with the same environment variables as the MCP server:

- `AZURE_DEVOPS_READ_ONLY=true` removes every write tool.
- `AZURE_DEVOPS_TOOLSETS` limits the tools to the listed toolsets.
- `AZURE_DEVOPS_ENABLED_TOOLS` and `AZURE_DEVOPS_DISABLED_TOOLS` allow or block single tools.

A command for a removed tool does not show in help. It exits with status 1 and tells you which setting removed it.

Read-only mode also blocks `task-context-collect`. That command writes the evidence pack to disk and deletes old files in its output directory.

The CLI does not offer `poll_events`. That tool reads the event buffer of a running MCP server, and each CLI run starts with an empty buffer. Call `poll_events` through the MCP server.

## Output

- `--output json` (default) prints compact JSON, and `--output pretty` prints indented JSON.
- `--quiet` forces compact JSON.
- Text results, such as wiki page content, print unchanged with every output format. The CLI does not parse text that looks like JSON.

Errors print as JSON to stderr, and the command exits with status 1.

## `task-context-collect`

`task-context-collect` is a CLI-only workflow command. It does not call AI APIs and does not generate a final `summary.md`. It only collects facts and source material for a later analysis step.

Minimal run:

```bash
azdevops-cli task-context-collect --work-item-id 12345
```

Full run:

```bash
azdevops-cli task-context-collect \
  --project "MyProject" \
  --work-item-id 12345 \
  --out ".ai-context/tasks/12345" \
  --include-wiki \
  --include-prs \
  --include-commits \
  --include-comments \
  --include-checks \
  --include-raw
```

When `--project` is omitted, the command uses the configured default project. When `--out` is omitted, it writes to `.ai-context/tasks/<workItemId>`.

When no artifact include flags are supplied, the command collects work item comments by default together with wiki pages, pull requests, and commits. In a selective run, pass `--include-comments` explicitly. Comments are collected for the root work item and for direct children included in full collection. Context references and children excluded by `--activity-filter` remain text-only.

The evidence pack contains these files:

- `manifest.json` and `README.md`
- normalized work item markdown and comment files under `work-items/comments/`
- raw JSON and extracted links
- related PRs, commits, and explicitly linked wiki pages
- `prompts/summarize-task.prompt.md`

Root and direct child work items are scope items. Other linked work items are saved only as context references. The collector does not use them for recursive PR, commit, check, or comment collection.

Wiki pages are downloaded only from explicit links in scope work items and in collected PR and comment text. The collector does not run text search across wiki content.

The collector also prepares compact deterministic files for LLM analysis:

- `output/analysis/00-inventory.md` and `.json`
- `output/analysis/01-work-items-compact.md` and `.json`
- `output/analysis/02-wiki-index.md` and `.json`
- `output/analysis/03-pr-index.md` and `.json`
- `output/analysis/04-commits-compact.md` and `.json`
- `output/analysis/05-analysis-input.md`

For Qwen or another model with limited context, pass `output/analysis/05-analysis-input.md` first. It holds bounded excerpts from recent work item comments and points to compact follow-up files. It also tells the model not to read large raw evidence files into context. Avoid loading `manifest.json`, `links/extracted-links.md`, raw JSON, full work item or PR comment files, full PR `changes.md`, large wiki pages, or `commits/commits.md` directly.

Repeated runs overwrite deterministic generated files in `output/analysis/`, but preserve `output/summary.md`, `output/summary-review.md`, and user notes under `output/`.

Direct child work items are grouped by their dynamic `Activity` field. Missing activity is written as `Unknown`. `--activity-filter` limits full child artifact collection to matching Activity values while still preserving excluded children as context references.

For Azure DevOps Server on-premises, the command uses the same PAT authentication and configuration as the server. It records warnings when Services-only or unavailable APIs cannot be read.
