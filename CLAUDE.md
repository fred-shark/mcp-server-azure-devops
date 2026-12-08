# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Core commands, test tiers, commit workflow and gotchas live in AGENTS.md (shared with other agents) — read it first:

@AGENTS.md

## Running a single test

Each tier has its own Jest config (`jest.{unit,int,e2e}.config.js`); `tests/setup.ts` loads `.env` and prefers PAT auth when a PAT is set.

```bash
npx jest --config jest.unit.config.js src/features/pull-requests/get-pull-request/feature.spec.unit.ts
npx jest --config jest.unit.config.js -t "name of test"
```

## Architecture

The package ships two binaries from one codebase: the MCP server (`src/index.ts` → `dist/index.js`) and a CLI, `azdevops-cli` (`src/cli/index.ts`), which exposes every MCP tool as a command.

**Request flow (MCP server):**

1. `src/index.ts` builds an `AzureDevOpsConfig` from env vars (`getConfig()`) and connects the server over stdio.
2. `src/server.ts` `createAzureDevOpsServer()` registers:
   - `ListTools`: concatenates each feature's `*Tools` array.
   - `CallTool`: opens a `WebApi` connection (`getConnection()`) and dispatches through a chain of `is<Feature>Request(request)` → `handle<Feature>Request(connection, request)` pairs.
   - `ListResources` / `ReadResource`: `ado://{organization}/{project}/{repo}/...` URIs for repository content (default branch, `branches/{branch}`, `commits/{commit}`, `tags/{tag}`).
3. Errors are mapped by `handleResponseError` (`src/shared/errors/handle-request-error.ts`) onto the `AzureDevOps*Error` classes.

**Feature module layout** (`src/features/<area>/`):

- One subdirectory per tool (e.g. `get-pull-request/`) containing `feature.ts`, optionally `schema.ts`, `index.ts`, and co-located `feature.spec.{unit,int}.ts`.
- At the area level: `schemas.ts` (Zod input schemas), `tool-definitions.ts` (`ToolDefinition[]` built with `zodToJsonSchema`), `types.ts`, and `index.ts`, which exports `is<Area>Request` (a hard-coded list of tool names) and `handle<Area>Request` (a `switch` that Zod-parses the arguments, falls back to `defaultProject` from `src/utils/environment.ts`, calls the feature and returns the result as JSON text).

**Adding or renaming a tool touches several places.** Update all of them, or the tool is silently missing from one surface:

1. The feature function and its Zod schema.
2. The area's `tool-definitions.ts` entry.
3. The area's `is<Area>Request` name list and `handle<Area>Request` switch case.
4. `src/shared/cli-utils/tool-loader.ts`, which keeps its own tool-name → handler map for the CLI.
5. For a new area only: the imports, `ListTools` list and dispatch chain in `src/server.ts`, plus the tool-loader imports.
6. Docs: `docs/tools/<area>.md` and the tool list in `README.md`.

**Cloud vs on-prem:**

- `src/shared/azure-devops-url.ts` (`resolveAzureDevOpsBaseUrls`) tells Services URLs (`dev.azure.com`, `*.visualstudio.com`) apart from Server/TFS URLs (`/tfs/<collection>`), and works out the core and search base URLs. Search, `get_me` and `src/clients/azure-devops.ts` use it for raw axios calls outside `azure-devops-node-api`.
- `AZURE_DEVOPS_API_VERSION` overrides the API version, which on-prem servers often need.
- Some tools are designed around Server behaviour; for example, `get_pull_request` needs no `repositoryId` because PR IDs are project-scoped.

**Auth:** `src/shared/auth/` — `AzureDevOpsClient` plus `auth-factory.ts` (methods `pat`, `azure-identity` (default), `azure-cli`, normalised case-insensitively in `src/index.ts`).

**Workflows:** `src/workflows/task-context-export/` implements the CLI's `task-context-collect` command, which gathers an evidence pack (linked PRs, commits, diffs, rendered Markdown) for a work item. It is CLI-only and not an MCP tool.

## Constraints

- **stdout is the MCP protocol channel.** Never `console.log` in server code paths; write diagnostics with `process.stderr.write` (see `safeLog` in `server.ts`). A stray debug log in `getConfig()` broke the protocol before (v0.1.51 fix).
- Some existing code still uses relative imports (`../../shared/...`). The `@/` alias is preferred for new code, and Jest maps it via `moduleNameMapper`.
- CI (`.github/workflows/main.yml`) runs on PRs to `main` in this order: install → lint → build → unit → integration → e2e. Releases use release-please, driven by conventional commit types.
- Repo skills for agents are in `.github/skills/`; `azure-devops-rest-api` covers the vsts-rest-api-specs OpenAPI specs.
