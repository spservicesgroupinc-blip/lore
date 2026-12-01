import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookProject, PicturePage } from '../types';
import { getKidsExportReadiness } from '../services/kidsExport';

const page: PicturePage = {
  id: 'page-1',
  pageNumber: 1,
  storyText: 'Milo watched the moon rise.',
  illustrationPrompt: 'A child watching the moon.',
  characterIds: [],
  layout: 'full-bleed-text-bottom',
};

const project: BookProject = {
  id: 'picture-book',
  title: 'Milo and the Moon',
  lastModified: 0,
  sources: [],
  outline: { title: 'Milo and the Moon', description: '', chapters: [] },
  chapters: [],
  currentStep: 2,
  bookType: 'childrens',
};

test('counts unfinished picture-book pages independently of the cover', () => {
  const readiness = getKidsExportReadiness({
    ...project,
    picturePages: [page, { ...page, id: 'page-2', pageNumber: 2, storyText: '  ', imageBase64: 'art' }],
  });
  assert.deepEqual(readiness, {
    missingArtwork: 1,
    missingStoryText: 1,
    hasCover: false,
    isInteriorComplete: false,
  });
});

test('an interior needs story pages, text, and artwork', () => {
  assert.equal(getKidsExportReadiness(project).isInteriorComplete, false);
  const readiness = getKidsExportReadiness({ ...project, picturePages: [{ ...page, imageBase64: 'art' }] });
  assert.equal(readiness.isInteriorComplete, true);
  assert.equal(readiness.hasCover, false);
});
