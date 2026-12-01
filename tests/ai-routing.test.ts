import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createApiApp } from '../server/app.js';
import { DEFAULT_MODEL_PREFERENCES } from '../services/models.js';

const liveEditor = 'google/gemini-3.1-flash-lite';
const freeWriter = 'google/gemma-4-31b-it:free';
const freeRouter = 'openrouter/free';
const catalog = [
  { id: liveEditor, architecture: { input_modalities: ['text', 'audio', 'image'], output_modalities: ['text'] } },
  { id: 'google/gemini-3.8-flash', architecture: { input_modalities: ['text', 'audio', 'image'], output_modalities: ['text'] } },
  { id: 'anthropic/claude-haiku-5.5', architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] } },
  { id: freeWriter, architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] }, pricing: { prompt: '0', completion: '0' } },
  { id: freeRouter, architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] }, pricing: { prompt: '0', completion: '0' } },
];

test('AI routes recover from retired models and incomplete responses', async (t) => {
  const realFetch = globalThis.fetch;
  const requests: any[] = [];
  let reply = (_body: any): Response => Response.json({
    choices: [{ message: { content: 'Edited draft' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 12, completion_tokens: 9, cost: 0 },
  });
  const oldKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = 'test-key';
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === '/api/v1/models') return Response.json({ data: catalog });
    assert.equal(url.href, 'https://openrouter.ai/api/v1/chat/completions');
    const body = JSON.parse(String(init?.body));
    requests.push(body);
    return reply(body);
  };
  const server = createApiApp().listen(0, '127.0.0.1');
  t.after(() => {
    globalThis.fetch = realFetch;
    if (oldKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = oldKey;
    server.close();
  });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const post = (endpoint: string, payload: unknown) => realFetch(
    `http://127.0.0.1:${address.port}/api/ai/${endpoint}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) },
  );
  const refine = (model?: string) => post('refine', {
    currentContent: 'Original draft', instruction: 'Tighten the language', model,
  });
  const success = reply;

  await t.test('a saved Gemini 2.5 Flash selection resolves to a live editor', async () => {
    const response = await refine('google/gemini-2.5-flash');
    assert.equal(response.status, 200);
    assert.equal((await response.json()).usage.model, liveEditor);
    assert.deepEqual(requests.splice(0).map(({ model }) => model), [liveEditor]);
  });

  await t.test('a live-catalog model that loses its provider triggers a compatible fallback', async () => {
    reply = (body) => body.model === 'anthropic/claude-haiku-5.5'
      ? Response.json({ error: { message: 'No endpoints found' } }, { status: 404 })
      : success(body);
    const response = await refine('anthropic/claude-haiku-5.5');
    assert.equal(response.status, 200);
    assert.equal((await response.json()).usage.model, liveEditor);
    assert.deepEqual(requests.splice(0).map(({ model }) => model), ['anthropic/claude-haiku-5.5', liveEditor]);
  });

  await t.test('free drafting recovers from a broken stream on another zero-price route', async () => {
    reply = (body) => body.model === freeWriter
      ? new Response('data: {"choices":[{"delta":{"content":"Cut-off draft"}}]}\n\ndata: {"error":{"code":502,"message":"provider disconnected"},"choices":[{"finish_reason":"error"}]}\n\n', {
        headers: { 'Content-Type': 'text/event-stream' },
      })
      : success(body);
    const response = await post('chapter', {
      outline: { title: 'A test book' }, chapter: { chapterNumber: 1, title: 'First', summary: 'Begin' },
      model: freeWriter, sources: [],
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).content, 'Edited draft');
    const attempts = requests.splice(0);
    assert.deepEqual(attempts.map(({ model }) => model), [freeWriter, freeRouter]);
    for (const attempt of attempts) {
      assert.deepEqual(attempt.provider.max_price, { prompt: 0, completion: 0, request: 0 });
    }
  });

  await t.test('rate-limit guidance and Retry-After survive without repeated calls', async () => {
    reply = () => Response.json({ error: { message: 'Daily account quota reached' } }, {
      status: 429, headers: { 'Retry-After': '120' },
    });
    const response = await refine();
    assert.equal(response.status, 429);
    assert.equal(response.headers.get('retry-after'), '120');
    assert.match((await response.json()).error, /rate limit/i);
    assert.equal(requests.splice(0).length, 1);
  });

  await t.test('truncated completions cannot overwrite a chapter', async () => {
    reply = () => Response.json({ choices: [{ message: { content: 'Partial draft' }, finish_reason: 'length' }] });
    const response = await refine();
    assert.equal(response.status, 502);
    const failure = await response.json();
    assert.match(failure.error, /cut short|output limit/i);
    assert.equal(failure.content, undefined);
  });
});

test('retired editing and transcription defaults are replaced', () => {
  assert.equal(DEFAULT_MODEL_PREFERENCES.editing, liveEditor);
  assert.equal(DEFAULT_MODEL_PREFERENCES.transcription, liveEditor);
});
