import assert from 'node:assert/strict';
import test from 'node:test';
import type { BookProject, CharacterBibleEntry, PicturePage } from '../types';
import { collectOrderedReferencesForPage } from '../services/characterVault';
import { createDefaultChildrensConfig, toDataUri } from '../services/kidsPresets';
import { runPictureBookBuild } from '../services/pictureBookBuild';
import { getPicturePageLayout } from '../services/pictureBookTypography';

const fox: CharacterBibleEntry = { id: 'fox', name: 'Pip', role: 'Fox', visualDescriptor: 'One white ear and a blue scarf.' };
function page(number: number, cast: string[], art?: string): PicturePage {
  return { id: 'p' + number, pageNumber: number, characterIds: cast, storyText: 'The moon rose.',
    illustrationPrompt: 'Pip looks up.', layout: 'full-bleed-text-bottom', imageBase64: art };
}

test('a returning character uses their first and recent appearances even after a scene without them', () => {
  const pages = [page(1, ['fox'], 'first'), page(2, ['fox'], 'second'), page(3, ['owl'], 'owl'), page(4, ['fox'], 'edit')];
  const refs = collectOrderedReferencesForPage(pages[3], [fox], [], { picturePages: pages }, true);
  assert.deepEqual(refs.referenceImages, ['edit', 'first', 'second'].map(toDataUri));
  assert.equal(refs.charRefIndexMap.get('fox'), 2);
  assert.match(refs.referenceLabels[1], /Story page 1: match Pip/);
  assert.equal(refs.referenceLabels.length, refs.referenceImages.length);
});

test('photo and sheet references precede scene art and fit the six-image edit limit', () => {
  const cast = Array.from({ length: 6 }, (_, i) => ({ ...fox, id: String(i),
    sourcePhotoBase64: 'photo' + i, turnaroundSheetUrl: i === 1 ? 'sheet' : undefined }));
  const target = page(3, cast.map((char) => char.id), 'edit');
  const refs = collectOrderedReferencesForPage(target, cast, [], { picturePages: [target] }, true);
  assert.deepEqual(refs.referenceImages, ['edit', 'photo0', 'sheet', 'photo2', 'photo3', 'photo4'].map(toDataUri));
  assert.equal(refs.charRefIndexMap.has('5'), false);
});

test('legacy books can illustrate out of order using another finished page', () => {
  const target = page(1, []);
  const refs = collectOrderedReferencesForPage(target, [], [], { picturePages: [target, page(2, [], 'later')] });
  assert.deepEqual(refs.referenceImages, [toDataUri('later')]);
  assert.equal(getPicturePageLayout({ layout: 'framed-vignette' }), 'full-bleed-text-bottom');
  assert.equal(getPicturePageLayout({ layout: 'framed-vignette', layoutOverride: true }), 'framed-vignette');
});

test('a complete automatic book carries the generated cast, cover and finished pages through to page three', async (t) => {
  const calls: { mode: string; referenceImages: string[]; prompt: string }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (url.endsWith('/outline')) return Response.json({ storyboard: { title: 'Pip', description: 'A journey.',
      newCharacters: [fox], pages: [page(1, ['fox']), page(2, ['fox']), { ...page(3, ['fox']), layout: 'framed-vignette' }] } });
    calls.push(body);
    return Response.json({ image: 'art' + calls.length });
  });
  const project: BookProject = { id: 'pip', title: 'Pip', currentStep: 0, sources: [], chapters: [], outline: null,
    lastModified: 0, bookType: 'childrens', childrensConfig: createDefaultChildrensConfig({ targetPageCount: 7 }) };
  const result = await runPictureBookBuild(project, async () => {}, () => true);
  assert.equal(result.pictureBookBuild?.phase, 'ready');
  assert.deepEqual(result.characterBible, [fox]);
  assert.equal(result.picturePages?.[2].layout, 'full-bleed-text-bottom');
  const pages = calls.filter((call) => call.mode === 'childrens-illustration');
  assert.deepEqual(pages.map((call) => call.referenceImages), [['art1'], ['art3'], ['art3', 'art4']].map((refs) => refs.map(toDataUri)));
  assert.match(pages[2].prompt, /One white ear and a blue scarf/);
  assert.match(pages[2].prompt, /Paint continuous scenery edge-to-edge/);
});
