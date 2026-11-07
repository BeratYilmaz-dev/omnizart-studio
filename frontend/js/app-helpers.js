/**
 * App Helpers for DAW Transport & Smart Invalidation State Machine
 */

/**
 * Determine whether DAW transport should play high-fidelity studio stems
 * or fall back to client-side procedural note synthesis.
 *
 * @param {boolean} hasStemUrls Whether stem audio URLs are available for this job
 * @param {boolean} isScorePristine Whether score has remained untouched since transcription
 * @param {boolean} isStemPlayerLoaded Whether AudioStemPlayer successfully decoded stems
 * @returns {boolean}
 */
export function shouldPlayStudioStems(hasStemUrls, isScorePristine, isStemPlayerLoaded) {
  return Boolean(hasStemUrls && isScorePristine && isStemPlayerLoaded);
}

/**
 * Transition state machine to custom-edited mode upon note modification (transpose, quantize, delete).
 *
 * @param {{ isScorePristine: boolean, hasStems: boolean }} currentState
 * @returns {{ isScorePristine: boolean, hasStems: boolean }}
 */
export function invalidateStemsOnEdit(currentState) {
  return {
    ...currentState,
    isScorePristine: false,
  };
}

/**
 * Restore score to original transcribed notes and re-enable studio stem playback.
 *
 * @param {{ isScorePristine: boolean, hasStems: boolean }} currentState
 * @param {Array<object>} originalNotes
 * @returns {{ isScorePristine: boolean, hasStems: boolean, restoredNotes: Array<object> }}
 */
export function restoreStudioStems(currentState, originalNotes = []) {
  return {
    ...currentState,
    isScorePristine: true,
    restoredNotes: (originalNotes || []).map((n) => ({ ...n })),
  };
}

/**
 * Get status badge info for transport UI.
 *
 * @param {boolean} isScorePristine
 * @param {boolean} hasStems
 * @returns {{ mode: 'studio' | 'synth', textKey: string, icon: string, class: string }}
 */
export function getPlaybackBadgeInfo(isScorePristine, hasStems) {
  if (hasStems && isScorePristine) {
    return {
      mode: 'studio',
      textKey: 'badge_studio_stems',
      icon: 'fa-solid fa-compact-disc',
      class: 'badge-studio',
    };
  }
  return {
    mode: 'synth',
    textKey: hasStems ? 'badge_custom_edits' : 'badge_synth_audio',
    icon: 'fa-solid fa-wave-square',
    class: 'badge-synth',
  };
}
