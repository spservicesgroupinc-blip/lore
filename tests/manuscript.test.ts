import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookOutline, ChapterContent } from '../types';
import { getManuscriptChapters, getManuscriptReadiness } from '../services/manuscript';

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
