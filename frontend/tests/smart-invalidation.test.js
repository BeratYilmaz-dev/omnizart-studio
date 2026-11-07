import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  shouldPlayStudioStems,
  invalidateStemsOnEdit,
  restoreStudioStems,
  getPlaybackBadgeInfo,
} from '../js/app-helpers.js';

describe('DAW Transport Smart Invalidation State Machine', () => {
  it('defaults to studio stems when stemAudioUrls exist and score is pristine', () => {
    const hasStemUrls = true;
    const isScorePristine = true;
    const isStemPlayerLoaded = true;

    assert.strictEqual(
      shouldPlayStudioStems(hasStemUrls, isScorePristine, isStemPlayerLoaded),
      true
    );
  });

  it('falls back to synth if stem player is not loaded or URLs are missing', () => {
    assert.strictEqual(shouldPlayStudioStems(false, true, false), false);
    assert.strictEqual(shouldPlayStudioStems(true, true, false), false);
  });

  it('switches to client note synthesis immediately upon note transposition or deletion', () => {
    const state = {
      isScorePristine: true,
      hasStems: true,
    };

    const nextState = invalidateStemsOnEdit(state);
    assert.strictEqual(nextState.isScorePristine, false);
    assert.strictEqual(
      shouldPlayStudioStems(nextState.hasStems, nextState.isScorePristine, true),
      false
    );

    const badge = getPlaybackBadgeInfo(nextState.isScorePristine, nextState.hasStems);
    assert.strictEqual(badge.mode, 'synth');
    assert.match(badge.textKey, /custom_edits|synth/i);
  });

  it('restores studio stems when user clicks reset edits', () => {
    const state = {
      isScorePristine: false,
      hasStems: true,
    };
    const originalNotes = [
      { pitch: 60, start: 0, end: 1, track: 'keys' },
    ];

    const nextState = restoreStudioStems(state, originalNotes);
    assert.strictEqual(nextState.isScorePristine, true);
    assert.deepStrictEqual(nextState.restoredNotes, originalNotes);
    assert.strictEqual(
      shouldPlayStudioStems(nextState.hasStems, nextState.isScorePristine, true),
      true
    );

    const badge = getPlaybackBadgeInfo(nextState.isScorePristine, nextState.hasStems);
    assert.strictEqual(badge.mode, 'studio');
    assert.match(badge.textKey, /studio_stems|studio/i);
  });

  it('displays synth mode badge when stems are not available', () => {
    const badge = getPlaybackBadgeInfo(true, false);
    assert.strictEqual(badge.mode, 'synth');
    assert.strictEqual(badge.textKey, 'badge_synth_audio');
  });
});
