import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookProject } from '../types';
import type { generateImageWithMeta } from '../services/ai';
import { buildCoverPdfDocument, getCoverPanelSize } from '../services/coverExport';
import { generateBookCovers } from '../services/covers';
import { createDefaultChildrensConfig } from '../services/kidsPresets';

const project: BookProject = {
  id: 'cover-test',
  title: 'The Last Ferry',
  authorName: 'Alba Finch',
  lastModified: 0,
  sources: [],
  chapters: [],
  currentStep: 1,
  outline: { title: 'The Last Ferry', description: 'A crossing through unexpected fog.', chapters: [] },
};

const keepImage = async (image: string) => image;

test('creates titled front artwork and a separate matching back as one cover run', async () => {
  const calls: Parameters<typeof generateImageWithMeta>[] = [];
  const generate: typeof generateImageWithMeta = async (...args) => {
    calls.push(args);
    return { image: calls.length === 1 ? 'new-front' : 'new-back' };
  };

  const result = await generateBookCovers(project, { generate, prepare: keepImage });

  assert.deepEqual(result, { coverImage: 'new-front', backCoverImage: 'new-back' });
  assert.equal(calls.length, 2);
  assert.match(calls[0][0], /front cover/i);
  assert.match(calls[0][0], /The Last Ferry/);
  assert.match(calls[0][0], /Alba Finch/);
  assert.match(calls[1][0], /back cover/i);
  assert.equal(calls[0][1], calls[1][1]);
  assert.equal(calls[1][2]?.referenceImages?.[0], 'new-front');
});

test('can add a matching back to an existing front without replacing it', async () => {
  const legacy = { ...project, outline: { ...project.outline!, coverImage: 'legacy-front' } };
  const calls: Parameters<typeof generateImageWithMeta>[] = [];
  const generate: typeof generateImageWithMeta = async (...args) => {
    calls.push(args);
    return { image: 'new-back' };
  };

  const result = await generateBookCovers(legacy, { backOnly: true, generate, prepare: keepImage });

  assert.deepEqual(result, { coverImage: 'legacy-front', backCoverImage: 'new-back' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][2]?.referenceImages?.[0], 'legacy-front');
});

test('a failed back regeneration leaves the existing cover pair intact', async () => {
  const original = { ...project.outline!, coverImage: 'existing-front', backCoverImage: 'existing-back' };
  const saved = { ...project, outline: Object.freeze({ ...original }) };
  const providerError = new Error('Image provider unavailable');
  let requests = 0;
  const generate: typeof generateImageWithMeta = async () => {
    requests += 1;
    if (requests === 2) throw providerError;
    return { image: 'new-front' };
  };

  await assert.rejects(() => generateBookCovers(saved, { generate, prepare: keepImage }));

  assert.equal(requests, 2);
  assert.deepEqual(saved.outline, original);
});

test('saves an initial front before requesting the back so retries can reuse it', async () => {
  const steps: string[] = [];
  await assert.rejects(generateBookCovers(project, {
    generate: async (_, __, options) => {
      steps.push(options!.mode!);
      if (options!.mode === 'back-cover') throw new Error('Temporary image error');
      return { image: 'new-front' };
    },
    prepare: keepImage,
    onFrontReady: (image) => { steps.push(`saved ${image}`); },
  }), /Could not generate the back cover/);
  assert.deepEqual(steps, ['cover', 'saved new-front', 'back-cover']);
});

test('cover panel size keeps trim and bleed distinct for both book types', () => {
  assert.deepEqual(getCoverPanelSize(project), {
    width: 6.25, height: 9.25, trimWidth: 6, trimHeight: 9, bleed: 0.125,
  });
  const picture: BookProject = {
    ...project,
    bookType: 'childrens',
    childrensConfig: createDefaultChildrensConfig({ trimSize: '8.25x6', includeBleed: true }),
  };
  assert.deepEqual(getCoverPanelSize(picture), {
    width: 8.5, height: 6.25, trimWidth: 8.25, trimHeight: 6, bleed: 0.125,
  });
  assert.deepEqual(getCoverPanelSize({
    ...picture,
    childrensConfig: { ...picture.childrensConfig!, includeBleed: false },
  }), {
    width: 8.25, height: 6, trimWidth: 8.25, trimHeight: 6, bleed: 0,
  });
});

test('front-only books report the missing back cover when asked for its PDF', async () => {
  const legacy = { ...project, outline: { ...project.outline!, coverImage: 'front' } };
  await assert.rejects(() => buildCoverPdfDocument(legacy, 'back'), /back cover/i);
});

test('each cover PDF draws its own image on a single page with the correct print boxes', async (t) => {
  const front = 'data:image/png;base64,front';
  const back = 'data:image/png;base64,back';
  const selected: string[] = [];
  class MockImage {
    naturalWidth = 1600;
    naturalHeight = 2000;
    onload?: () => void;

    set src(url: string) {
      selected.push(url);
      queueMicrotask(() => this.onload?.());
    }
  }
  const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAALSURBVBhXY2AAAgAABQABqtXIUQAAAABJRU5ErkJggg==';
  const fakeDocument = {
    createElement(tag: string) {
      assert.equal(tag, 'canvas');
      return { getContext: () => ({ fillRect() {}, drawImage() {} }), toDataURL: () => pixel };
    },
  };
  for (const [key, value] of Object.entries({ Image: MockImage, document: fakeDocument })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }

  const illustrated = { ...project, outline: { ...project.outline!, coverImage: front, backCoverImage: back } };
  for (const side of ['front', 'back'] as const) {
    const doc = await buildCoverPdfDocument(illustrated, side);
    assert.equal(doc.getNumberOfPages(), 1);
    const pdf = doc.output();
    assert.match(pdf, /\/MediaBox\s*\[0\s+0\s+450\.?0*\s+666\.?0*\]/);
    assert.match(pdf, /\/TrimBox\s*\[9\.?0*\s+9\.?0*\s+441\.?0*\s+657\.?0*\]/);
    assert.match(pdf, /\/BleedBox\s*\[0\.?0*\s+0\.?0*\s+450\.?0*\s+666\.?0*\]/);
    assert.match(pdf, /\/Subtype\s*\/Image/);
  }
  assert.deepEqual(selected, [front, back]);
});
