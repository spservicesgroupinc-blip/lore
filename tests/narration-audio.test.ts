import assert from 'node:assert/strict';
import test from 'node:test';
import { resumeNarration } from '../services/pictureBookAudio.js';

test('narration requests resume immediately and waits for the running state', async () => {
  let calls = 0;
  const context = {
    state: 'suspended' as AudioContextState,
    async resume() {
      calls += 1;
      this.state = 'running';
    },
  };
  const opening = resumeNarration(context);
  assert.equal(calls, 1);
  await opening;
  await resumeNarration(context);
  assert.equal(calls, 1);
});

test('narration bounds an audio resume that never settles', async () => {
  const context = {
    state: 'suspended' as AudioContextState,
    resume: () => new Promise<void>(() => {}),
  };
  await assert.rejects(resumeNarration(context, 10), /Tap Read aloud again/);
});
