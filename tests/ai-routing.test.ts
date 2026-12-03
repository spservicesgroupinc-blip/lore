import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createApiApp } from '../server/app.js';
import { fetchAndRead } from '../server/openrouter.js';
import { DEFAULT_MODEL_PREFERENCES } from '../services/models.js';

const liveEditor = 'google/gemini-3.1-flash-lite';
const freeWriter = 'google/gemma-4-31b-it:free';
const freeRouter = 'openrouter/free';
const claude = 'anthropic/claude-sonnet-5.5';
const fastBackup = 'deepseek/deepseek-v4.1-flash';
const imagePrimary = 'google/gemini-3.1-flash-image';
const imageBackup = 'google/gemini-3.1-flash-lite-image';
const catalog = [
  { id: liveEditor, architecture: { input_modalities: ['text', 'audio', 'image'], output_modalities: ['text'] } },
  { id: 'google/gemini-3.8-flash', architecture: { input_modalities: ['text', 'audio', 'image'], output_modalities: ['text'] } },
  { id: 'anthropic/claude-haiku-5.5', architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] } },
  { id: claude, architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] } },
  { id: fastBackup, architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] } },
  ...[imagePrimary, imageBackup].map((id) => ({ id, architecture: { input_modalities: ['text', 'image'], output_modalities: ['image'] } })),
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
    if (url.pathname === '/delayed') return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    });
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
  const chapter = (model?: string) => post('chapter', {
    outline: { title: 'A test book' }, chapter: { chapterNumber: 1, title: 'First', summary: 'Begin' },
    model, sources: [],
  });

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

  await t.test('Lore distinguishes a first-output timeout from an upstream 504', async () => {
    await assert.rejects(fetchAndRead('https://openrouter.ai/delayed', {}, 1000, (response) => response.text(), 5), {
      status: 504, code: 'first_output_timeout',
    });
  });

  await t.test('authorization failures stop before trying alternate models', async () => {
    reply = () => Response.json({ error: { message: 'Invalid key' } }, { status: 401 });
    const response = await chapter();
    assert.equal(response.status, 401);
    assert.equal((await response.json()).code, 'access_denied');
    assert.deepEqual(requests.splice(0).map(({ model }) => model), [liveEditor]);
  });

  await t.test('the writing default uses Gemini Flash Lite', async () => {
    reply = success;
    assert.equal((await chapter()).status, 200);
    assert.deepEqual(requests.splice(0).map(({ model }) => model), [liveEditor]);
  });

  await t.test('Claude timeout then failed Gemini use DeepSeek, with a short cooldown for Claude', async () => {
    reply = (body) => body.model === claude
      ? Response.json({ error: { message: 'Provider timed out' } }, { status: 504 })
      : body.model === liveEditor
        ? Response.json({ error: { message: 'Temporarily unavailable' } }, { status: 503, headers: { 'Retry-After': '20' } })
        : success(body);
    let response = await chapter(claude);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).usage.model, fastBackup);
    assert.deepEqual(requests.splice(0).map(({ model }) => model), [claude, liveEditor, fastBackup]);
    reply = success;
    response = await chapter(claude);
    assert.equal(response.status, 200);
    assert.deepEqual(requests.splice(0).map(({ model }) => model), [liveEditor]);
  });

  await t.test('provider rate limits can fall through despite a Retry-After header', async () => {
    reply = (body) => body.model === liveEditor ? Response.json({
      error: { message: 'Provider overloaded', metadata: { limit_source: 'upstream_provider_shared_pool' } },
    }, { status: 429, headers: { 'Retry-After': '60' } }) : success(body);
    const response = await refine();
    assert.equal(response.status, 200);
    assert.equal(requests.splice(0).length, 2);
  });

  await t.test('exhausted fallbacks return the models tried and an actionable timeout', async () => {
    reply = () => Response.json({ error: { message: 'Provider timed out' } }, { status: 504 });
    const response = await chapter();
    assert.equal(response.status, 504);
    const failure = await response.json();
    assert.equal(failure.code, 'upstream_timeout');
    assert.deepEqual(failure.attemptedModels, [liveEditor, fastBackup, 'google/gemini-3.8-flash']);
    assert.match(failure.error, /tried 3 compatible models.*timed out/i);
    requests.splice(0);
  });

  await t.test('empty image responses go through the image fallback', async () => {
    reply = (body) => body.model === imagePrimary ? Response.json({ choices: [{ message: { content: 'No artwork' } }] })
      : Response.json({ choices: [{ message: { images: [{ b64_json: 'YWJj' }] } }], usage: { cost: 0 } });
    const response = await post('image', { prompt: 'Illustrate a garden.', model: imagePrimary });
    assert.equal(response.status, 200);
    const image = await response.json();
    assert.equal(image.image, 'YWJj');
    assert.equal(image.usage.model, imageBackup);
    assert.deepEqual(requests.splice(0).map(({ model }) => model), [imagePrimary, imageBackup]);
  });

  await t.test('content-filtered artwork does not fall through to another model', async () => {
    reply = () => Response.json({ choices: [{ finish_reason: 'content_filter' }] });
    const response = await post('image', { prompt: 'Illustrate a garden.', model: imagePrimary });
    assert.equal(response.status, 422);
    assert.equal((await response.json()).code, 'content_filtered');
    assert.deepEqual(requests.splice(0).map(({ model }) => model), [imagePrimary]);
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
