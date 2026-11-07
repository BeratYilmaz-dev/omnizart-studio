import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { parseMidi } from '../js/api-client.js';

/**
 * Helper to encode variable-length quantity for MIDI
 */
function encodeVarLen(num) {
  const bytes = [];
  let n = num & 0x7F;
  while ((num >>= 7) > 0) {
    n <<= 8;
    n |= ((num & 0x7F) | 0x80);
  }
  while (true) {
    bytes.push(n & 0xFF);
    if (n & 0x80) {
      n >>= 8;
    } else {
      break;
    }
  }
  return bytes;
}

/**
 * Helper to construct a standard MIDI binary buffer in memory
 */
function buildMidiBinary({ format = 1, timeDivision = 480, tracks = [] }) {
  const headerChunk = [
    0x4D, 0x54, 0x68, 0x64, // 'MThd'
    0x00, 0x00, 0x00, 0x06, // length 6
    (format >> 8) & 0xFF, format & 0xFF,
    (tracks.length >> 8) & 0xFF, tracks.length & 0xFF,
    (timeDivision >> 8) & 0xFF, timeDivision & 0xFF
  ];

  const trackBuffers = [];
  for (const trackEvents of tracks) {
    const trackBytes = [
      ...trackEvents,
      0x00, 0xFF, 0x2F, 0x00 // End of track
    ];
    const len = trackBytes.length;
    const trackHeader = [
      0x4D, 0x54, 0x72, 0x6B, // 'MTrk'
      (len >> 24) & 0xFF,
      (len >> 16) & 0xFF,
      (len >> 8) & 0xFF,
      len & 0xFF
    ];
    trackBuffers.push(...trackHeader, ...trackBytes);
  }

  return new Uint8Array([...headerChunk, ...trackBuffers]).buffer;
}

describe('Browser MIDI Parser — Track Names, Program Changes & 12 Families', () => {
  it('parses Track Name meta event 0x03 and resolves instrument family', () => {
    // Format 1 file with 2 tracks: Track 1 = Electric Guitar, Track 2 = Bass Guitar
    const guitarName = 'Electric Guitar';
    const guitarNameBytes = Array.from(guitarName).map((c) => c.charCodeAt(0));
    const track1Events = [
      0x00, 0xFF, 0x03, guitarNameBytes.length, ...guitarNameBytes,
      0x00, 0x90, 0x40, 0x64, // note on pitch 64 (E4), vel 100, ch 0
      0x81, 0x70, 0x80, 0x40, 0x00 // note off delta 240
    ];

    const bassName = 'Acoustic Bass';
    const bassNameBytes = Array.from(bassName).map((c) => c.charCodeAt(0));
    const track2Events = [
      0x00, 0xFF, 0x03, bassNameBytes.length, ...bassNameBytes,
      0x00, 0x91, 0x28, 0x60, // note on pitch 40 (E2), vel 96, ch 1
      0x81, 0x70, 0x81, 0x28, 0x00 // note off delta 240
    ];

    const buffer = buildMidiBinary({
      format: 1,
      tracks: [track1Events, track2Events]
    });

    const parsed = parseMidi(buffer);

    assert.strictEqual(parsed.notes.length, 2);
    const guitarNote = parsed.notes.find((n) => n.pitch === 64);
    const bassNote = parsed.notes.find((n) => n.pitch === 40);

    assert.ok(guitarNote, 'Guitar note must be present');
    assert.strictEqual(guitarNote.track, 'guitar');

    assert.ok(bassNote, 'Bass note must be present');
    assert.strictEqual(bassNote.track, 'bass');

    assert.ok(Array.isArray(parsed.tracks.guitar), 'tracks.guitar must be an array');
    assert.strictEqual(parsed.tracks.guitar.length, 1);
    assert.ok(Array.isArray(parsed.tracks.bass), 'tracks.bass must be an array');
    assert.strictEqual(parsed.tracks.bass.length, 1);
  });

  it('parses Program Change 0xC0 events and assigns note.program and family', () => {
    // Single track Format 0 with program changes:
    // Ch 0 -> Program 25 (Acoustic Guitar)
    // Ch 1 -> Program 40 (Violin / Strings)
    // Ch 2 -> Program 56 (Trumpet / Brass)
    // Ch 3 -> Program 65 (Alto Sax / Winds)
    const trackEvents = [
      // Program changes at delta 0
      0x00, 0xC0, 25, // Ch 0 -> 25 (guitar)
      0x00, 0xC1, 40, // Ch 1 -> 40 (strings)
      0x00, 0xC2, 56, // Ch 2 -> 56 (brass)
      0x00, 0xC3, 65, // Ch 3 -> 65 (winds)
      // Notes
      0x00, 0x90, 60, 80, // ch 0, pitch 60
      0x00, 0x91, 64, 80, // ch 1, pitch 64
      0x00, 0x92, 67, 80, // ch 2, pitch 67
      0x00, 0x93, 71, 80, // ch 3, pitch 71
      // Note offs delta 240
      0x81, 0x70, 0x80, 60, 0,
      0x00, 0x81, 64, 0,
      0x00, 0x82, 67, 0,
      0x00, 0x83, 71, 0
    ];

    const buffer = buildMidiBinary({
      format: 0,
      tracks: [trackEvents]
    });

    const parsed = parseMidi(buffer);

    assert.strictEqual(parsed.notes.length, 4);

    const guitar = parsed.notes.find((n) => n.channel === 0);
    assert.strictEqual(guitar.program, 25);
    assert.strictEqual(guitar.track, 'guitar');

    const strings = parsed.notes.find((n) => n.channel === 1);
    assert.strictEqual(strings.program, 40);
    assert.strictEqual(strings.track, 'strings');

    const brass = parsed.notes.find((n) => n.channel === 2);
    assert.strictEqual(brass.program, 56);
    assert.strictEqual(brass.track, 'brass');

    const winds = parsed.notes.find((n) => n.channel === 3);
    assert.strictEqual(winds.program, 65);
    assert.strictEqual(winds.track, 'winds');

    assert.strictEqual(parsed.tracks.guitar.length, 1);
    assert.strictEqual(parsed.tracks.strings.length, 1);
    assert.strictEqual(parsed.tracks.brass.length, 1);
    assert.strictEqual(parsed.tracks.winds.length, 1);
  });

  it('partitions all 12 YourMT3 families dynamically into tracks', () => {
    // 12 tracks, one per family
    const familyConfigs = [
      { family: 'piano', program: 0, channel: 0, pitch: 48 },
      { family: 'guitar', program: 24, channel: 1, pitch: 50 },
      { family: 'bass', program: 33, channel: 2, pitch: 36 },
      { family: 'strings', program: 48, channel: 3, pitch: 55 },
      { family: 'brass', program: 56, channel: 4, pitch: 57 },
      { family: 'winds', program: 73, channel: 5, pitch: 60 },
      { family: 'synth_lead', program: 81, channel: 6, pitch: 62 },
      { family: 'synth_pad', program: 89, channel: 7, pitch: 64 },
      { family: 'chromatic_percussion', program: 11, channel: 8, pitch: 65 },
      { family: 'drums', program: 0, channel: 9, pitch: 38 }, // channel 9 is drums
      { family: 'other', program: 105, channel: 10, pitch: 67 },
      { family: 'vocals', program: 53, channel: 11, pitch: 69 }
    ];

    const tracks = familyConfigs.map((cfg) => [
      0x00, 0xC0 | cfg.channel, cfg.program,
      0x00, 0x90 | cfg.channel, cfg.pitch, 90,
      0x81, 0x70, 0x80 | cfg.channel, cfg.pitch, 0
    ]);

    const buffer = buildMidiBinary({
      format: 1,
      tracks
    });

    const parsed = parseMidi(buffer);

    assert.strictEqual(parsed.notes.length, 12);
    for (const cfg of familyConfigs) {
      assert.ok(Array.isArray(parsed.tracks[cfg.family]), `tracks.${cfg.family} must be an array`);
      assert.strictEqual(parsed.tracks[cfg.family].length, 1, `tracks.${cfg.family} must contain 1 note`);
      assert.strictEqual(parsed.tracks[cfg.family][0].track, cfg.family);
    }
  });

  it('guarantees backward compatibility: tracks.keys, tracks.drums, tracks.vocals are always arrays', () => {
    // File with only synth_lead notes
    const trackEvents = [
      0x00, 0xC0, 80, // Synth Lead
      0x00, 0x90, 60, 100,
      0x81, 0x70, 0x80, 60, 0
    ];

    const buffer = buildMidiBinary({
      format: 0,
      tracks: [trackEvents]
    });

    const parsed = parseMidi(buffer);

    assert.ok(Array.isArray(parsed.tracks.keys), 'tracks.keys must be an array even when empty');
    assert.ok(Array.isArray(parsed.tracks.drums), 'tracks.drums must be an array even when empty');
    assert.ok(Array.isArray(parsed.tracks.vocals), 'tracks.vocals must be an array even when empty');
    assert.ok(Array.isArray(parsed.tracks.synth_lead), 'tracks.synth_lead must be an array');
    assert.strictEqual(parsed.tracks.synth_lead.length, 1);
  });
});
