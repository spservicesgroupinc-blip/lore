import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookOutline, ChapterContent } from '../types';
import { buildManuscriptContext, getManuscriptChapters, getManuscriptReadiness } from '../services/manuscript';

const first: ChapterContent = { chapterNumber: 1, title: 'Crossing', content: 'The ferry crossed.', isGenerating: false };
const second: ChapterContent = { chapterNumber: 2, title: 'Arrival', content: 'They arrived.', isGenerating: false };
const outline: BookOutline = {
  title: 'The ferry',
  description: 'The last ferry of the night.',
  chapters: [first, second].map(({ chapterNumber, title }) => ({ chapterNumber, title, summary: '' })),
};

test('exports completed manuscript chapters and reports any remaining work', () => {
  assert.deepEqual(getManuscriptReadiness({ outline, chapters: [first, second] }), {
    chapters: [first, second], missingCount: 0, ready: true,
  });
  for (const content of ['', 'Generation failed. Please retry.', 'Stopped due to API error.']) {
    assert.deepEqual(getManuscriptReadiness({ outline, chapters: [first, { ...second, content }] }), {
      chapters: [first], missingCount: 1, ready: false,
    });
  }
  assert.deepEqual(getManuscriptReadiness({ outline, chapters: [first] }), {
    chapters: [first], missingCount: 1, ready: false,
  });
});

test('treats active and failed chapters as unfinished', () => {
  for (const pending of [{ ...second, isGenerating: true }, { ...second, generationError: 'Try again.' }]) {
    assert.deepEqual(getManuscriptReadiness({ outline, chapters: [first, pending] }), {
      chapters: [first], missingCount: 1, ready: false,
    });
  }
});

test('exposes unwritten outline chapters without changing previously saved prose', () => {
  assert.deepEqual(getManuscriptChapters({ outline, chapters: [second] }), [
    { chapterNumber: 1, title: 'Crossing', content: '', isGenerating: false }, second,
  ]);
});

test('omits legacy chapter records no longer listed in the outline from exports', () => {
  const deleted = { ...second, chapterNumber: 3 };
  assert.deepEqual(getManuscriptReadiness({ outline, chapters: [first, second, deleted] }), {
    chapters: [first, second], missingCount: 0, ready: true,
  });
});

test('drafting context carries the latest brief and only actual adjacent manuscript prose', () => {
  const third = { ...second, chapterNumber: 3, title: 'Departure', content: 'The ferry waited.\n\nA bell sounded.' };
  const fourth = { ...second, chapterNumber: 4, title: 'Exit', content: 'The dock emptied.' };
  const context = buildManuscriptContext({
    outline: { ...outline, coverImage: 'omit image', chapters: [
      { chapterNumber: 3, title: third.title, summary: 'Wait for the bell.' },
      ...outline.chapters,
      { chapterNumber: 4, title: fourth.title, summary: 'Clear the dock.' },
    ] },
    chapters: [fourth, third, { ...first, content: 'She put the brass key in her pocket.' }],
    sources: [],
    customInstruction: 'Write in restrained first-person present.',
    writingStyle: 'literary',
  }, 2);
  assert.equal(context.instructions, 'Write in restrained first-person present.');
  assert.equal(context.style, 'literary');
  assert.equal(context.chapter.title, second.title);
  assert.deepEqual(context.outline.chapters.map(chapter => chapter.chapterNumber), [1, 2, 3, 4]);
  assert.equal('coverImage' in context.outline, false);
  assert.equal(context.preceding?.excerpt, 'She put the brass key in her pocket.');
  assert.equal(context.following?.excerpt, third.content);
});

test('a chapter can use the previous batch result before the project rerenders and prefer later saved edits', () => {
  const project = { outline, sources: [], chapters: [{ ...first, content: '', isGenerating: true }] };
  const batch = new Map([[1, 'Drafted in this batch.']]);
  assert.equal(buildManuscriptContext(project, 2, batch).preceding?.excerpt, 'Drafted in this batch.');
  const saved = { ...project, chapters: [{ ...first, content: 'Writer changed the ending.' }] };
  assert.equal(buildManuscriptContext(saved, 2, batch).preceding?.excerpt, 'Writer changed the ending.');
});

test('saved chapters from an older outline can still be edited', () => {
  const context = buildManuscriptContext({ outline: { ...outline, chapters: [outline.chapters[0]] }, sources: [], chapters: [first, second] }, 2);
  assert.deepEqual(context.chapter, { chapterNumber: 2, title: second.title, summary: '' });
  assert.equal(context.preceding?.excerpt, first.content);
});
