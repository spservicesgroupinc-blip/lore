import assert from 'node:assert/strict';
import test from 'node:test';
import { CloudService } from '../services/cloud.js';

const user = {
  username: 'author',
  folderId: 'folder_123',
  sessionToken: 'session_token_abc',
  backendUrl: 'https://fixture.invalid/drive',
};

test('authenticated Drive calls use the Apps Script request contract', async (t) => {
  const requests: Array<{ init: RequestInit; body: Record<string, any> }> = [];
  t.mock.method(globalThis, 'fetch', async (_input: RequestInfo | URL, init: RequestInit = {}) => {
    const body = JSON.parse(String(init.body));
    requests.push({ init, body });

    if (body.action === 'listExports') {
      return Response.json({ status: 'success', exports: [] });
    }
    if (body.action === 'saveExportFile') {
      return Response.json({ status: 'success', export: { id: 'file_1' } });
    }
    return Response.json({ status: 'success' });
  });

  await CloudService.syncUp(user, { id: 'project_1', title: 'Test Book' } as any);
  await CloudService.listExports(user);
  await CloudService.deleteProject(user, 'project_1');
  await CloudService.saveExportFile(user, {
    fileName: 'book.pdf',
    mimeType: 'application/pdf',
    base64Data: 'QQ==',
    category: 'pdf',
  });

  assert.equal(requests.length, 4);
  for (const { init, body } of requests) {
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'follow');
    assert.equal(
      (init.headers as Record<string, string>)['Content-Type'],
      'text/plain;charset=utf-8'
    );
    assert.equal(body.username, 'author');
    assert.equal(body.folderId, 'folder_123');
    assert.equal(body.sessionToken, 'session_token_abc');
  }
});

test('a Google sign-in page is reported as a deployment problem', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    new Response('<html><body>Sign in</body></html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html' },
    })
  );

  await assert.rejects(
    CloudService.deleteProject(user, 'project_1'),
    /Redeploy the Apps Script Web App/
  );
});
