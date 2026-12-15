import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { WebApi } from 'azure-devops-node-api';
import { getBasicHandler } from 'azure-devops-node-api/WebApi.js';
import { updateTestCaseSteps } from '../../features/test-plans/test-cases/feature.ts';
import { formatTestStepsXml } from '../../features/test-plans/test-case-steps-core.ts';
import { guardWebApiWithSignal } from './azure-devops-session.ts';

interface ResourceLocationFixture {
  readonly id: string;
  readonly area: string;
}

interface ServerProfileFixture {
  readonly resourceLocations: Readonly<
    Record<string, readonly ResourceLocationFixture[]>
  >;
}

const profile: ServerProfileFixture = JSON.parse(
  readFileSync(
    path.resolve(
      process.cwd(),
      'tests/fixtures/ado-server-profiles',
      'server-2022.json',
    ),
    'utf8',
  ),
);

function locationsForArea(area: string): readonly ResourceLocationFixture[] {
  const match = Object.entries(profile.resourceLocations).find(
    ([name]) => name.toLowerCase() === area.toLowerCase(),
  );
  return match ? match[1] : [];
}

void describe('guardWebApiWithSignal (Azure DevOps Server 2022 stub)', () => {
  let server: http.Server;
  let collectionUrl: string;
  const requests: string[] = [];
  let onWorkItemRead: () => void = () => {};

  before(async () => {
    server = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      requests.push(`${req.method ?? ''} ${url.pathname}`);
      const sendJson = (body: string): void => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(body);
      };

      if (req.method === 'OPTIONS') {
        const area = url.pathname.split('/_apis/')[1] ?? '';
        const value = locationsForArea(area);
        sendJson(JSON.stringify({ count: value.length, value }));
        return;
      }
      if (url.pathname.endsWith('/_apis/ResourceAreas')) {
        // Azure DevOps Server returns no resource areas.
        sendJson(JSON.stringify({ count: 0, value: null }));
        return;
      }
      if (url.pathname.endsWith('/_apis/wit/workItems/42')) {
        if (req.method === 'GET') {
          onWorkItemRead();
          sendJson(
            JSON.stringify({
              id: 42,
              rev: 5,
              fields: {
                'System.WorkItemType': 'Test Case',
                'Microsoft.VSTS.TCM.Steps': formatTestStepsXml([
                  { action: 'Existing step' },
                ]),
              },
            }),
          );
          return;
        }
        if (req.method === 'PATCH') {
          sendJson(JSON.stringify({ id: 42, rev: 6, fields: {} }));
          return;
        }
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const address: AddressInfo | string | null = server.address();
    assert.ok(address !== null && typeof address === 'object');
    collectionUrl = `http://127.0.0.1:${address.port}/tfs/DefaultCollection`;
  });

  after(async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  beforeEach(() => {
    requests.length = 0;
    onWorkItemRead = () => {};
  });

  const workItemPath = '/tfs/DefaultCollection/MyProj/_apis/wit/workItems/42';

  function appendStep(connection: WebApi) {
    return updateTestCaseSteps(connection, {
      projectId: 'MyProj',
      testCaseId: 42,
      mode: 'append',
      steps: [{ action: 'Appended step' }],
    });
  }

  void it('does not send the write when the task is cancelled during the read', async () => {
    const webApi = new WebApi(collectionUrl, getBasicHandler('', 'pat'));
    const controller = new AbortController();
    // The client cancels the MCP task while the existing steps are read.
    onWorkItemRead = () => controller.abort();

    await assert.rejects(
      appendStep(guardWebApiWithSignal(webApi, controller.signal)),
      /cancelled/i,
    );
    assert.ok(requests.includes(`GET ${workItemPath}`));
    assert.ok(!requests.some((request) => request.startsWith('PATCH ')));
  });

  void it('sends the write when the signal is not aborted', async () => {
    const webApi = new WebApi(collectionUrl, getBasicHandler('', 'pat'));
    const controller = new AbortController();

    const result = await appendStep(
      guardWebApiWithSignal(webApi, controller.signal),
    );
    assert.equal(result.revision, 6);
    assert.ok(requests.includes(`PATCH ${workItemPath}`));
  });

  void it('shares the resource area cache of the session connection', async () => {
    const webApi = new WebApi(collectionUrl, getBasicHandler('', 'pat'));
    for (let call = 0; call < 2; call += 1) {
      const guarded = guardWebApiWithSignal(
        webApi,
        new AbortController().signal,
      );
      await guarded.getWorkItemTrackingApi();
    }
    const resourceAreaRequests = requests.filter((request) =>
      request.endsWith('/_apis/ResourceAreas'),
    );
    assert.equal(resourceAreaRequests.length, 1);
  });
});
