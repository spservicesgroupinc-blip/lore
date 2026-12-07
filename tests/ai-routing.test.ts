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

  await t.test('the chapter prompt prioritizes the brief, sees adjoining chapters, and finds a late source detail', async () => {
    const response = await post('chapter', {
      instructions: 'First person present. Use plain sentences.',
      style: 'literary',
      outline: { title: 'The Harbor', description: 'A mystery.', chapters: [
        { chapterNumber: 1, title: 'Departure', summary: 'Inez pockets a brass key.' },
        { chapterNumber: 2, title: 'Green ledger', summary: 'Inez finds the harbor ledger.' },
        { chapterNumber: 3, title: 'The forgery', summary: 'Reveal who forged it here.' },
      ] },
      chapter: { chapterNumber: 2, title: 'Green ledger', summary: 'Inez finds the harbor ledger.' },
      preceding: { chapterNumber: 1, title: 'Departure', excerpt: 'I pocket the brass key.' },
      following: { chapterNumber: 3, title: 'The forgery', excerpt: 'Tavi admits it at dawn.' },
      sources: [{ id: 'note', type: 'TEXT', name: 'Harbor notes',
        content: `${'Old background. '.repeat(2600)}\n\nThe green ledger is hidden under the harbor stairs.` }],
    });
    assert.equal(response.status, 200, await response.clone().text());
    const [request] = requests.splice(0);
    assert.equal(request.messages[0].role, 'system');
    assert.match(request.messages[0].content, /takes precedence over.*preset/i);
    const context = JSON.parse(request.messages[1].content[0].text);
    assert.equal(context.instructions, 'First person present. Use plain sentences.');
    assert.equal(context.preceding.excerpt, 'I pocket the brass key.');
    assert.equal(context.following.excerpt, 'Tavi admits it at dawn.');
    assert.match(JSON.stringify(context), /green ledger is hidden under the harbor stairs/);
    assert.match(JSON.stringify(context), /Reveal who forged it here/);
    assert.equal(context.contextExcerpted, true);
    assert.ok(request.messages[1].content[0].text.length < 28_000);
  });

  await t.test('memoir drafting receives late transcript details that share no words with the chapter brief', async () => {
    const detail = 'In 2007, they called me Sparky at Cormorant Hall.';
    reply = () => Response.json({ choices: [{ message: { content: '# Early Days\n\nThey called me Sparky.' } }] });
    const response = await post('chapter', {
      instructions: 'Memoir in first person past. Preserve the recorded details.',
      outline: { title: 'My Story' },
      chapter: { chapterNumber: 1, title: 'Early Days', summary: 'Describe first impressions.' },
      sources: [{ type: 'AUDIO', name: 'Interview', transcription: `${'Background from earlier recordings. '.repeat(1_400)}\n\n${detail}` }],
    });
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal((await response.json()).content, 'They called me Sparky.');
    const [request] = requests.splice(0);
    const context = JSON.parse(request.messages[1].content[0].text);
    assert.ok(context.sources.some(({ reference, text }: { reference: string; text: string }) =>
      reference === 'Interview' && text.includes(detail)));
    assert.match(request.messages[0].content, /Include specific claims, remembered dialogue.*only when the material supports them/);
    reply = success;
  });

  await t.test('rejects malformed outline chapters inside a provider attempt and uses a compatible fallback', async () => {
    const introduction = { chapterNumber: 0, title: 'Introduction', summary: 'Introduce the harbor.' };
    const outline = { title: 'The Harbor', description: 'One winter on the shore.', chapters: [introduction] };
    for (const invalidChapters of [[null], [introduction, introduction], [{ ...introduction, title: 123 }]]) {
      reply = (body) => Response.json({ choices: [{
        message: { content: JSON.stringify(body.model === liveEditor ? { ...outline, chapters: invalidChapters } : outline) },
        finish_reason: 'stop',
      }], usage: { prompt_tokens: 12, completion_tokens: 9 } });
      const response = await post('outline', { sources: [] });
      const attempts = requests.splice(0).map(({ model }) => model);
      assert.equal(response.status, 200, await response.clone().text());
      assert.deepEqual((await response.json()).outline, outline);
      assert.deepEqual(attempts, [liveEditor, fastBackup]);
    }
  });

  const directionOutline = {
    title: 'The Harbor', description: 'A memoir about moving to the coast.',
    chapters: [{ chapterNumber: 1, title: 'Departure', summary: 'Begin the move.' }],
  };
  const directions = (payload: object = {}) => post('manuscript-questions', { outline: directionOutline, ...payload });
  const openingQuestion = {
    question: 'Where should the opening put the reader?',
    options: ['In the middle of the move', 'In the narrator’s later reflection'],
    recommendedOption: 1,
  };

  await t.test('post-outline questions use writer instructions and source notes within a bounded prompt', async () => {
    const lateSourceDetail = 'The narrator listened to harbor bells from the attic.';
    reply = () => Response.json({
      choices: [{ message: { content: JSON.stringify({ questions: [openingQuestion] }) } }],
      usage: { prompt_tokens: 28, completion_tokens: 20 },
    });
    const response = await directions({
      customInstruction: 'Write this as adult nonfiction.',
      sources: [
        { type: 'TEXT', name: 'First impressions', content: 'Leaving the city felt like a new start.' },
        { type: 'AUDIO', name: 'Recorded interview', transcription: 'Earlier passages '.repeat(2_000) + lateSourceDetail },
        { type: 'IMAGE', name: 'Cover image', content: 'ignored-image' },
      ],
      outline: { ...directionOutline, coverImage: 'ignored-cover' },
    });
    assert.equal(response.status, 200, await response.clone().text());
    const result = await response.json();
    assert.deepEqual(result.questions, [{ id: 'question-1', ...openingQuestion }]);
    assert.equal(result.usage.model, liveEditor);
    const [request] = requests.splice(0);
    const instructions = request.messages[0].content;
    const context = JSON.parse(request.messages[1].content);
    assert.match(instructions, /already (settled|answered)/i);
    assert.match(instructions, /invent/i);
    assert.equal(context.instructions, 'Write this as adult nonfiction.');
    assert.deepEqual(context.outline, directionOutline);
    assert.match(JSON.stringify(context), /Leaving the city felt like a new start/);
    assert.ok(JSON.stringify(context).includes(lateSourceDetail));
    assert.doesNotMatch(JSON.stringify(context), /ignored-(image|cover)/);
    assert.ok(request.messages[1].content.length < 22_000);
  });

  await t.test('post-outline questions accept an empty list and reject malformed input before calling the model', async () => {
    reply = () => Response.json({ choices: [{ message: { content: '{"questions":[]}' } }] });
    const invalid = await directions({ outline: { ...directionOutline, chapters: [null] } });
    assert.equal(invalid.status, 400);
    assert.equal(requests.length, 0);
    const valid = await directions();
    assert.equal(valid.status, 200, await valid.clone().text());
    assert.deepEqual((await valid.json()).questions, []);
    assert.equal(requests.splice(0).length, 1);
  });

  await t.test('post-outline questions validate recommendations and distinct choices before accepting a provider result', async () => {
    reply = (body) => Response.json({ choices: [{
      message: { content: JSON.stringify({ questions: [body.model === liveEditor
        ? { ...openingQuestion, options: ['Same choice', ' same choice '], recommendedOption: 5 }
        : openingQuestion] }) },
    }] });
    const response = await directions();
    assert.equal(response.status, 200, await response.clone().text());
    assert.deepEqual((await response.json()).questions, [{ id: 'question-1', ...openingQuestion }]);
    assert.deepEqual(requests.splice(0).map(({ model }) => model), [liveEditor, 'google/gemini-3.8-flash']);
    reply = success;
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

  await t.test('back cover requests keep the front artwork as the visual reference at manuscript aspect ratio', async () => {
    reply = () => Response.json({ choices: [{ message: { images: [{ b64_json: 'YWJj' }] } }] });
    const frontCover = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j294AAAAASUVORK5CYII=';
    const response = await post('image', {
      prompt: 'Create a matching back cover.', model: imagePrimary, mode: 'back-cover', aspectRatio: '2:3',
      referenceImages: [frontCover], referenceLabels: ['Reference 1 = finished front cover'],
    });
    assert.equal(response.status, 200);
    const [request] = requests.splice(0);
    assert.equal(request.image_config.aspect_ratio, '2:3');
    assert.equal(request.messages[0].content[0].image_url.url, frontCover);
    assert.match(request.messages[0].content[1].text, /^Create one flat 2D back cover/);
  });

  await t.test('content-filtered artwork does not fall through to another model', async () => {
    reply = () => Response.json({ choices: [{ finish_reason: 'content_filter' }] });
    const response = await post('image', { prompt: 'Illustrate a garden.', model: imagePrimary });
    assert.equal(response.status, 422);
    assert.equal((await response.json()).code, 'content_filtered');
    assert.deepEqual(requests.splice(0).map(({ model }) => model), [imagePrimary]);
  });

  await t.test('illustration retries retain every identity reference across parameter and model fallbacks', async () => {
    const references = ['data:image/png;base64,YQ==', 'data:image/png;base64,Yg=='];
    reply = (body) => body.model === imagePrimary
      ? Response.json({ error: { message: 'Unsupported image parameters' } }, { status: 400 })
      : Response.json({ choices: [{ message: { images: [{ b64_json: 'YWJj' }] } }] });
    const response = await post('image', { prompt: 'Draw Pip.', mode: 'childrens-illustration',
      model: imagePrimary, referenceImages: references });
    assert.equal(response.status, 200);
    const attempts = requests.splice(0);
    assert.deepEqual(attempts.map(({ model }) => model), [imagePrimary, imagePrimary, imageBackup]);
    for (const request of attempts) {
      assert.deepEqual(request.messages[0].content.slice(0, -1).map((part: any) => part.image_url.url), references);
    }
  });

  await t.test('the storyboard keeps character identities and disallows automatic framed pages', async () => {
    reply = () => Response.json({ choices: [{ message: { content: JSON.stringify({
      title: 'Pip', description: 'A forest adventure.', dedication: '',
      newCharacters: [{ id: 'fox', name: 'Pip', role: 'Fox', visualDescriptor: 'One white ear.' }],
      pages: ['full-bleed-text-bottom', 'full-bleed-text-top', 'framed-vignette'].map((layout) => ({
        layout, storyText: 'Pip smiled.', illustrationPrompt: 'A forest.', characterIds: ['fox', 'author-id', 'unknown'],
      })),
    }) }, finish_reason: 'stop' }] });
    const response = await post('outline', { mode: 'childrens-storyboard', preferredLayoutMode: 'full-bleed',
      characterBible: [{ id: 'author-id', name: 'Owl' }], sources: [] });
    assert.equal(response.status, 200);
    const { storyboard } = await response.json();
    const [pip] = storyboard.newCharacters;
    assert.ok(pip.id);
    for (const page of storyboard.pages) assert.deepEqual(page.characterIds, [pip.id, 'author-id']);
    assert.deepEqual(storyboard.pages.map((page: any) => page.layout),
      ['full-bleed-text-bottom', 'full-bleed-text-top', 'full-bleed-text-bottom']);
    const [request] = requests.splice(0);
    assert.deepEqual(request.response_format.json_schema.schema.properties.pages.items.properties.layout.enum,
      ['full-bleed-text-bottom', 'full-bleed-text-top']);
  });

  await t.test('truncated completions cannot overwrite a chapter', async () => {
    reply = () => Response.json({ choices: [{ message: { content: 'Partial draft' }, finish_reason: 'length' }] });
    const response = await refine();
    assert.equal(response.status, 502);
    const failure = await response.json();
    assert.match(failure.error, /cut short|output limit/i);
    assert.equal(failure.content, undefined);
    requests.splice(0);
  });

  const reportChapter = { chapterNumber: 1, title: 'Attendance', summary: 'Explain the limits of the comparison.' };
  const reportContext = {
    chapter: reportChapter,
    outline: { title: 'Workshop report', description: 'Nonfiction. A small workshop.', chapters: [reportChapter] },
    instructions: 'Use plain prose and report measured results only.',
    style: 'simple',
  };

  await t.test('outlining keeps the brief and preset distinct and supports omitting the introduction', async () => {
    reply = () => Response.json({ choices: [{ message: { content: JSON.stringify(reportContext.outline) } }] });
    const response = await post('outline', { customInstruction: 'Start at Chapter 1 with no separate introduction.', style: 'simple' });
    assert.equal(response.status, 200, await response.clone().text());
    assert.deepEqual((await response.json()).outline.chapters.map((chapter: any) => chapter.chapterNumber), [1]);
    const [request] = requests.splice(0);
    const prompt = request.messages[0].content;
    assert.match(prompt, /asks to omit a separate introduction/);
    assert.match(prompt, /purpose.*ordered developments.*reader payoff/i);
    assert.match(prompt, /source-specific details.*where they belong/i);
    assert.match(prompt, /ending.*reveal.*length/i);
    assert.match(prompt, /memoir or nonfiction.*unresolved facts/i);
    const chapterSchema = request.response_format.json_schema.schema.properties.chapters.items;
    assert.deepEqual(chapterSchema.required, ['chapterNumber', 'title', 'summary']);
    assert.equal(chapterSchema.additionalProperties, false);
    assert.deepEqual(JSON.parse(request.messages[1].content[0].text), {
      instructions: 'Start at Chapter 1 with no separate introduction.',
      preset: 'Use familiar vocabulary and direct sentences without flattening the voice.',
    });
  });

  await t.test('a narrow manuscript edit retains deliberate dialect and receives the author brief', async () => {
    const original = "‘Ain’t no ferries left,’ she said.\n\nShe waas right.";
    const edited = original.replace('waas', 'was');
    reply = () => Response.json({ choices: [{ message: { content: edited } }] });
    const response = await post('refine', {
      currentContent: original,
      instruction: 'Correct the typo in the last sentence.',
      context: { ...reportContext, instructions: 'Keep intentional dialect in dialogue.' },
    });
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal((await response.json()).content, edited);
    const [request] = requests.splice(0);
    assert.match(request.messages[0].content, /smallest edits.*intentional dialect/);
    const context = JSON.parse(request.messages[1].content);
    assert.equal(context.currentContent, original);
    assert.equal(context.instructions, 'Keep intentional dialect in dialogue.');
    assert.equal(context.editRequest, 'Correct the typo in the last sentence.');
  });

  await t.test('a manuscript edit preserves Markdown indentation and rejects a reply containing only a preamble', async () => {
    const original = '    let total = 12;\n';
    reply = () => Response.json({ choices: [{ message: { content: original } }] });
    const noChange = await post('refine', { currentContent: original, instruction: 'Keep the example.' });
    assert.equal(noChange.status, 200);
    assert.equal((await noChange.json()).content, original);

    reply = () => Response.json({ choices: [{ message: { content: 'Here is your revised chapter:' } }] });
    const preamble = await refine();
    assert.equal(preamble.status, 502);
    assert.equal((await preamble.json()).code, 'invalid_response');
    requests.splice(0);
  });

  await t.test('chapter review verifies source evidence and draft passages without returning replacement prose', async () => {
    const currentContent = 'Attendance rose from 9 to 15. This proves the workshop caused the improvement.';
    const source = { type: 'TEXT', name: 'Attendance notes', content: 'Attendance rose from 9 to 12.' };
    const findings = [
      { category: 'factual-grounding', passage: 'Attendance rose from 9 to 15.', issue: 'Wrong attendance count.',
        suggestion: 'Use 12 as the second count.', evidenceId: 'S1.1', evidenceQuote: source.content },
      { category: 'factual-grounding', passage: 'This proves the workshop caused the improvement.',
        issue: 'The causal claim has no supplied support.', suggestion: 'Report the change without attributing a cause.',
        evidenceId: '', evidenceQuote: '' },
      { category: 'outline', passage: 'This proves the workshop caused the improvement.',
        issue: 'The required comparison limits are missing.', suggestion: 'Describe what the two observations can establish.',
        evidenceId: 'chapter-brief', evidenceQuote: reportChapter.summary },
    ];
    reply = (body) => Response.json({ choices: [{ message: { content: JSON.stringify({
      findings: body.model === liveEditor ? [{ ...findings[0], passage: 'An invented draft quote.' }] : findings,
    }) } }] });
    const response = await post('chapter-review', { context: reportContext, currentContent, sources: [source] });
    assert.equal(response.status, 200, await response.clone().text());
    const result = await response.json();
    assert.equal(result.content, undefined);
    assert.equal(result.review.contextExcerpted, false);
    assert.equal(result.review.findings.length, 3);
    assert.deepEqual(result.review.findings[0].evidence, { reference: source.name, quote: source.content });
    assert.equal(result.review.findings[1].evidence, undefined);
    assert.equal(result.review.findings[2].evidence.quote, reportChapter.summary);
    const attempts = requests.splice(0);
    assert.ok(attempts.length >= 2);
    const reviewPrompt = JSON.parse(attempts[0].messages[1].content[0].text);
    assert.deepEqual(reviewPrompt.evidence[0], { id: 'S1.1', reference: source.name });
    assert.equal(reviewPrompt.currentContent, currentContent);
  });

  await t.test('a fabricated source quote cannot be shown as a valid review', async () => {
    reply = () => Response.json({ choices: [{ message: { content: JSON.stringify({ findings: [{
      category: 'factual-grounding', passage: 'Attendance rose.', issue: 'Incorrect count.', suggestion: 'Correct the total.',
      evidenceId: 'S1.1', evidenceQuote: 'An invented note.',
    }] }) } }] });
    const response = await post('chapter-review', {
      context: reportContext, currentContent: 'Attendance rose.',
      sources: [{ type: 'TEXT', name: 'Attendance notes', content: 'Attendance rose from 9 to 12.' }],
    });
    assert.equal(response.status, 502);
    assert.equal((await response.json()).code, 'invalid_response');
    requests.splice(0);
  });
});

test('retired editing and transcription defaults are replaced', () => {
  assert.equal(DEFAULT_MODEL_PREFERENCES.editing, liveEditor);
  assert.equal(DEFAULT_MODEL_PREFERENCES.transcription, liveEditor);
});
