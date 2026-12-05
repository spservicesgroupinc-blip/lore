import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookOutline, ChapterContent } from '../types';
import { buildManuscriptContext, getManuscriptChapters, getManuscriptReadiness, getSampleChapter } from '../services/manuscript';
import { buildManuscriptPromptContext, isManuscriptProse } from '../server/manuscriptPrompts';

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

test('a sample starts with the first numbered chapter and can retry without selecting a different chapter', () => {
  const introduction = { chapterNumber: 0, title: 'Before the Crossing', summary: '' };
  const planned = { ...outline, chapters: [outline.chapters[1], introduction, outline.chapters[0]] };
  assert.equal(getSampleChapter({ outline: planned, chapters: [] })?.chapterNumber, 1);
  assert.equal(getSampleChapter({ outline: planned, chapters: [{ ...first, content: '', generationError: 'Retry.' }], manuscriptSampleChapter: 1 })?.chapterNumber, 1);
  assert.equal(getSampleChapter({ outline: planned, chapters: [first], manuscriptSampleChapter: 1 }), undefined);
  assert.equal(getSampleChapter({ outline: { ...outline, chapters: [introduction] }, chapters: [] })?.chapterNumber, 0);
});

test('confirmed writing choices and the latest saved sample reach nonadjacent chapters', () => {
  const third = { chapterNumber: 3, title: 'After the Ferry', summary: 'Explain what changed.' };
  const project = {
    outline: { ...outline, chapters: [...outline.chapters, third] },
    sources: [],
    chapters: [{ ...first, content: 'I watched the ferry slip away.' }, second],
    manuscriptSampleChapter: 1,
    manuscriptDirection: {
      questions: [
        { id: 'voice', question: 'Whose perspective?', options: ['First person', 'Third person'], recommendedOption: 0 },
        { id: 'scope', question: 'How broad?', options: ['One day', 'One year'], recommendedOption: 0 },
      ],
      answers: { voice: 'First person' },
    },
  };
  const context = buildManuscriptContext(project, 3, new Map([[1, 'Older, generated sample.']]));
  assert.deepEqual(context.writingAnswers, [{ question: 'Whose perspective?', answer: 'First person' }]);
  assert.equal(context.voiceSample?.excerpt, 'I watched the ferry slip away.');
  assert.equal(context.preceding?.chapterNumber, 2);
  assert.equal(buildManuscriptContext(project, 1).voiceSample, undefined);
  const prompt = buildManuscriptPromptContext(context, project.sources);
  assert.deepEqual(prompt.writingAnswers, context.writingAnswers);
  assert.equal(prompt.voiceSample?.excerpt, context.voiceSample?.excerpt);
});

test('drafting uses the current saved audio note and keeps the archived original out of the prompt', () => {
  const context = buildManuscriptContext({ outline, chapters: [], sources: [] }, 1);
  const recording = {
    type: 'AUDIO' as const, noteMode: 'book-note' as const, name: 'Ferry recording', transcription: 'The ferry was delayed.',
    rawTranscript: 'I always said, “That ferry moves when it pleases.”',
  };
  const prompt = buildManuscriptPromptContext(context, [recording]);
  assert.deepEqual(prompt.sources.map(({ reference, text }) => [reference, text]), [
    ['Ferry recording (book note)', 'The ferry was delayed.'],
  ]);
});

test('a confirmed answer brings matching details from a long source into the chapter prompt', () => {
  const detail = 'Martha chose the brass compass from Captain Halden.';
  const notes = Array.from({ length: 40 }, (_, index) =>
    `${index === 7 ? detail : 'Ferry harbor departure crossing.'} ${'background '.repeat(105)}`).join('\n\n');
  const sources = [{ type: 'TEXT' as const, name: 'Author notes', content: notes }];
  const context = {
    outline: { title: 'The Harbor' },
    chapter: { chapterNumber: 1, title: 'Ferry departure', summary: 'Begin the harbor crossing.' },
  };
  assert.equal(buildManuscriptPromptContext(context, sources).sources.some(({ text }) => text.includes(detail)), false);
  const prompt = buildManuscriptPromptContext({
    ...context,
    writingAnswers: [{ question: 'Which object should anchor the scene?', answer: "Use Martha's brass compass from Captain Halden." }],
  }, sources);
  assert.equal(prompt.sources.some(({ text }) => text.includes(detail)), true);
  assert.equal(prompt.contextExcerpted, true);
});

test('standalone drafting placeholders are rejected', () => {
  assert.equal(isManuscriptProse('[Insert scene here]'), false);
});
