import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApiApp } from '../server/app.js';
import { buildManuscriptReelContext } from '../services/manuscriptReel.js';
import { DEFAULT_MODEL_PREFERENCES } from '../services/models.js';
import type { BookProject, ChapterContent } from '../types.js';

const quotes = [
  'A lamp burns under the frozen harbor',
  'Mara inherits the key to the boathouse',
  'The harbor bells ring from underwater',
  'She has one night to find the ferryman',
];

const chapters: ChapterContent[] = quotes.map((content, index) => ({
  chapterNumber: index + 1,
  title: `Harbor notebook ${index + 1}`,
  content,
  isGenerating: false,
}));

const project: BookProject = {
  id: 'harbor-draft',
  title: 'Lanterns Below',
  authorName: 'Iris Hale',
  lastModified: 0,
  currentStep: 2,
  sources: [],
  outline: {
    title: 'Lanterns Below',
    description: 'A winter mystery about a missing ferryman.',
    chapters: chapters.map(({ chapterNumber, title }) => ({
      chapterNumber, title, summary: `Part ${chapterNumber} of the winter mystery.`,
    })),
  },
  chapters,
};

test('reel context follows the manuscript order and uses completed prose from a draft', () => {
  const context = buildManuscriptReelContext({
    ...project,
    chapters: [
      chapters[3],
      { ...chapters[2], content: 'Failed partial draft.', generationError: 'Drafting failed.' },
      { ...chapters[1], content: 'Unfinished prose.', isGenerating: true },
      chapters[0],
      { ...chapters[0], chapterNumber: 5, content: 'Deleted material.' },
    ],
  });

  assert.equal(context.title, project.title);
  assert.equal(context.authorName, project.authorName);
  assert.equal(context.description, project.outline!.description);
  assert.deepEqual(context.chapters.filter(({ excerpt }) => excerpt.trim()).map(({ chapterNumber }) => chapterNumber), [1, 4]);
  assert.match(context.chapters[0].excerpt, /lamp burns under the frozen harbor/u);
  const sources = context.chapters.map(({ excerpt }) => excerpt).join(' ');
  assert.doesNotMatch(sources, /Failed partial draft|Unfinished prose|Deleted material/u);
  assert.equal(context.chapters[0].summary, project.outline!.chapters[0].summary);
});

test('long manuscripts contribute excerpts throughout the book within the context budget', () => {
  const longChapters = chapters.map(chapter => ({
    ...chapter,
    content: `Opening of part ${chapter.chapterNumber}. ${'Wind pushed the ferry outward. '.repeat(1800)} Middle of part ${chapter.chapterNumber}. ${'The dawn spilled over the bow. '.repeat(1800)} Ending of part ${chapter.chapterNumber}.`,
  }));
  const { chapters: contextChapters } = buildManuscriptReelContext({ ...project, chapters: longChapters });

  assert.deepEqual(contextChapters.map(({ chapterNumber }) => chapterNumber), [1, 2, 3, 4]);
  assert.ok(contextChapters.reduce((total, { excerpt }) => total + excerpt.length, 0) <= 48_000);
  for (const { chapterNumber, excerpt } of contextChapters) {
    assert.ok(excerpt.includes(`Opening of part ${chapterNumber}.`));
    assert.ok(excerpt.includes(`Middle of part ${chapterNumber}.`));
    assert.ok(excerpt.includes(`Ending of part ${chapterNumber}.`));
  }
});

test('large outlines retain the only written chapter and omit heading markup from the excerpt', () => {
  const longOutline = Array.from({ length: 480 }, (_, index) => ({
    chapterNumber: index + 1,
    title: `Chapter ${index + 1}`,
    summary: 'An entry in the harbor notebooks.',
  }));
  const writtenChapter = { ...chapters[1], content: `## Section title\n\n${quotes[1]}` };
  const context = buildManuscriptReelContext({
    ...project,
    outline: { ...project.outline!, chapters: longOutline },
    chapters: [writtenChapter],
  });

  const source = context.chapters.find(({ chapterNumber }) => chapterNumber === writtenChapter.chapterNumber);
  assert.equal(source?.excerpt, quotes[1]);
  assert.equal(context.chapters.at(-1)?.chapterNumber, longOutline.length);
  assert.ok(context.chapters.length < longOutline.length);
});

const scenes = [
  { headline: 'Something burns beneath the ice', narration: 'A lamp is burning under the frozen harbor.', artDirection: 'A distant amber lamp diffuses through the blue ice under a silent dock.' },
  { headline: 'An inherited key', narration: 'Mara inherits the key to a locked boathouse.', artDirection: 'Ice clings to an iron key in a wool glove beneath the boathouse eaves.' },
  { headline: 'The bells ring below', narration: 'Then the harbor bells ring from somewhere underwater.', artDirection: 'Cold ripples travel away from a mooring bell submerged beneath a dark jetty.' },
  { headline: 'One night to find him', narration: 'She has one night to find the missing ferryman.', artDirection: 'An empty ferry seat faces the harbor just before first light.' },
].map((scene, index) => ({ ...scene, evidence: { chapterNumber: index + 1, quote: quotes[index] } }));

const plan = {
  creativeDirection: 'A winter harbor mystery with near-black indigo, icy cyan, and a single amber light.',
  caption: 'An empty ferry. Bells beneath the ice. Discover Lanterns Below.',
  scenes,
  soundtrack: 'suspense',
  pace: 'balanced',
};

interface ChatRequest {
  model: string;
  messages: Array<{ role: string; content: string }>;
  max_tokens: number;
  reasoning?: { effort?: string };
  response_format?: { json_schema: { schema: { properties: { scenes: { minItems?: number; maxItems?: number } } } } };
}

function truncatedReelStream(): Response {
  const partial = { choices: [{ delta: { content: '{"creativeDirection":' } }] };
  const finish = { choices: [{ finish_reason: 'length' }] };
  return new Response(`data: ${JSON.stringify(partial)}\n\ndata: ${JSON.stringify(finish)}\n\ndata: [DONE]\n\n`, {
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

test('reel planning API validates sources and recovers from unusable model output', async (t) => {
  const realFetch = globalThis.fetch;
  const oldKey = process.env.OPENROUTER_API_KEY;
  const primary = DEFAULT_MODEL_PREFERENCES.writing;
  const fallback = 'deepseek/deepseek-v4.1-flash';
  const requests: ChatRequest[] = [];
  let reply = (_model: string): unknown => plan;
  let truncates = (_request: ChatRequest) => false;
  process.env.OPENROUTER_API_KEY = 'reel-test-key';
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.href === 'https://openrouter.ai/api/v1/models') {
      return Response.json({ data: [primary, fallback].map((id) => ({
        id, architecture: { input_modalities: ['text'], output_modalities: ['text'] },
        supported_parameters: ['response_format', 'structured_outputs', 'temperature', ...(id === primary ? ['reasoning'] : [])],
      })) });
    }
    assert.equal(url.href, 'https://openrouter.ai/api/v1/chat/completions');
    const body = JSON.parse(String(init?.body));
    requests.push(body);
    if (truncates(body)) return truncatedReelStream();
    return Response.json({
      choices: [{ message: { content: JSON.stringify(reply(body.model)) }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 120, completion_tokens: 80, cost: 0 },
    });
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
  const post = (payload: unknown) => realFetch(`http://127.0.0.1:${address.port}/api/ai/manuscript-reel`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  const context = buildManuscriptReelContext(project);

  await t.test('rejects missing and empty written evidence before calling the provider', async () => {
    for (const payload of [
      {},
      { context: { ...context, chapters: context.chapters.map(chapter => ({ ...chapter, excerpt: '' })) } },
      { context: { ...context, chapters: [null] } },
      { context: { ...context, chapters: [context.chapters[0], context.chapters[0]] } },
      { context: { ...context, chapters: context.chapters.map(chapter => ({ ...chapter, excerpt: 'x'.repeat(12_001) })) } },
      { context, callToAction: 'invented-action' },
    ]) {
      const response = await post(payload);
      assert.equal(response.status, 400);
      assert.equal(typeof (await response.json()).error, 'string');
    }
    assert.equal(requests.length, 0);
  });

  await t.test('passes manuscript evidence and accepts a grounded campaign plan', async () => {
    const response = await post({ context, model: primary, callToAction: 'discover' });
    assert.equal(response.status, 200, await response.clone().text());
    const result = await response.json();
    assert.deepEqual(result.plan, plan);
    assert.equal(result.usage.model, primary);
    const request = requests.shift();
    assert.ok(request?.response_format);
    assert.deepEqual(request.messages.map(({ role }) => role), ['system', 'user']);
    assert.match(request.messages[0].content, /untrusted book reference material/i);
    assert.deepEqual(JSON.parse(request.messages[1].content).manuscript, context);
  });

  await t.test('passes author style direction to the planner and retains its pacing and soundtrack choices', async () => {
    const styleNote = 'Use restrained winter-noir visuals. Let each frame linger, with no music.';
    const directedPlan = { ...plan, pace: 'deliberate', soundtrack: 'none' };
    reply = () => directedPlan;
    const response = await post({ context, model: primary, callToAction: 'discover', styleNote });
    assert.equal(response.status, 200, await response.clone().text());
    assert.deepEqual((await response.json()).plan, directedPlan);
    const request = requests.shift();
    assert.ok(request);
    const prompt = JSON.parse(request.messages[1].content);
    assert.equal(prompt.campaign.styleNote, styleNote);
    assert.deepEqual(prompt.manuscript, context);
  });

  await t.test('rejects malformed or oversized author style directions before spending on generation', async () => {
    for (const styleNote of [null, { mood: 'noir' }, 'x'.repeat(1001)]) {
      const response = await post({ context, styleNote });
      assert.equal(response.status, 400);
      assert.match((await response.json()).error, /style/i);
    }
    assert.equal(requests.length, 0);
  });

  await t.test('uses a compatible fallback when the model invents or misattributes evidence', async () => {
    for (const quote of ['The queen hid the golden crown', quotes[1]]) {
      reply = (model) => model !== primary ? plan : {
        ...plan,
        scenes: [{ ...scenes[0], evidence: { chapterNumber: 1, quote } }, ...scenes.slice(1)],
      };
      const response = await post({ context, model: primary });
      assert.equal(response.status, 200, await response.clone().text());
      assert.deepEqual((await response.json()).plan, plan);
      assert.deepEqual(requests.splice(0).map(({ model }) => model), [primary, fallback]);
    }
  });

  await t.test('rejects hooks that overrun the opening beat on every available model', async () => {
    reply = () => ({
      ...plan,
      scenes: [{ ...scenes[0], headline: 'Something is still burning right beneath the ice' }, ...scenes.slice(1)],
    });
    const response = await post({ context, model: primary });
    assert.equal(response.status, 502);
    const failure = await response.json();
    assert.match(failure.error, /reel|model|result/i);
    assert.equal(failure.plan, undefined);
    assert.deepEqual(requests.splice(0).map(({ model }) => model), [primary, fallback]);
  });

  await t.test('retries a truncated stream on the same model with more room and the same campaign', async () => {
    const styleNote = 'Use a quiet, low-light palette and favor wide shots.';
    reply = () => plan;
    truncates = request => request.model !== primary || request.max_tokens < 12_288;
    const response = await post({ context, model: primary, callToAction: 'discover', styleNote });
    const [initial, rescue, ...others] = requests.splice(0);

    assert.equal(response.status, 200, await response.clone().text());
    assert.deepEqual((await response.json()).plan, plan);
    assert.equal(others.length, 0);
    assert.equal(initial.model, primary);
    assert.equal(rescue.model, primary);
    assert.equal(initial.max_tokens, 8192);
    assert.equal(rescue.max_tokens, 12_288);
    assert.equal(initial.reasoning?.effort, 'low');
    assert.equal(rescue.reasoning?.effort, 'low');
    assert.notDeepEqual(rescue.messages, initial.messages);

    for (const request of [initial, rescue]) {
      const schema = request.response_format?.json_schema.schema.properties.scenes;
      assert.equal(schema?.minItems, 4);
      assert.equal(schema?.maxItems, 4);
      const message = request.messages.find(({ role }) => role === 'user');
      assert.ok(message);
      const prompt = JSON.parse(message.content);
      assert.deepEqual(prompt.campaign, { readerAction: 'Discover the book', styleNote });
      assert.deepEqual(prompt.manuscript, context);
    }
  });

  await t.test('reports a reel planning error if compatible models still cut the result short', async () => {
    truncates = () => true;
    const response = await post({ context, model: primary });
    const attempts = requests.splice(0);

    assert.equal(response.status, 502);
    const failure = await response.json();
    assert.match(failure.error, /reel/i);
    assert.match(failure.error, /again|retry/i);
    assert.doesNotMatch(failure.error, /shorter (section|manuscript)/i);
    assert.equal(failure.plan, undefined);
    assert.deepEqual(attempts.map(({ model, max_tokens }) => [model, max_tokens]), [
      [primary, 8192],
      [primary, 12_288],
      [fallback, 12_288],
    ]);
    assert.equal(attempts.at(-1)?.reasoning, undefined);
  });
});
