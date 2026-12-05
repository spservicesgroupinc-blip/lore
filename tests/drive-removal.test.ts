import assert from 'node:assert/strict';
import test from 'node:test';
import { CloudService } from '../services/cloud.js';

test('Drive removals require an explicit success response for the requested item', async (t) => {
  const user = { username: 'fixture', folderId: 'workspace', backendUrl: 'https://fixture.invalid/drive' };
  const endpoints = [
    { action: 'deleteProject', field: 'projectId' },
    { action: 'deleteCharacter', field: 'characterId' },
    { action: 'deleteExport', field: 'fileId' },
  ] as const;
  let result: unknown = {};
  const payloads: Record<string, unknown>[] = [];
  t.mock.method(globalThis, 'fetch', async (_input: RequestInfo | URL, init: RequestInit) => {
    payloads.push(JSON.parse(String(init.body)));
    return Response.json(result);
  });

  for (const { action, field } of endpoints) {
    result = { status: 'pending' };
    await assert.rejects(CloudService[action](user, 'target'), /did not confirm/);

    result = { status: 'error', message: 'Invalid action' };
    await assert.rejects(CloudService[action](user, 'target'), /Invalid action/);

    result = { status: 'success' };
    await CloudService[action](user, 'target');
    assert.deepEqual(
      payloads.splice(0).map((payload) => [payload.action, payload[field]]),
      Array.from({ length: 3 }, () => [action, 'target'])
    );
  }
});
