import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/index.ts';
import {
  midiToNoteName,
  notesToSummaryString,
  buildSystemPrompt,
  buildFallbackAnalysis,
  runAnalysis,
} from '../src/services/ai-analyst.ts';

describe('AI Analyst Note Summarizer & Prompts', () => {
  it('correctly maps MIDI pitch numbers to note names with octaves', () => {
    assert.strictEqual(midiToNoteName(60), 'C4');
    assert.strictEqual(midiToNoteName(69), 'A4');
    assert.strictEqual(midiToNoteName(36), 'C2');
    assert.strictEqual(midiToNoteName(72), 'C5');
  });

  it('summarizes multi-track note distributions and frequency range', () => {
    const notes = [
      { pitch: 36, start: 0, end: 1, duration: 1, velocity: 100, track: 'drums' },
      { pitch: 60, start: 0, end: 2, duration: 2, velocity: 80, track: 'keys' },
      { pitch: 64, start: 0.5, end: 2, duration: 1.5, velocity: 80, track: 'keys' },
      { pitch: 67, start: 1, end: 3, duration: 2, velocity: 85, track: 'vocals' },
    ];

    const summary = notesToSummaryString(notes, 3.0, 'Test Track');
    assert.match(summary, /Track: Test Track/);
    assert.match(summary, /Total Notes: 4/);
    assert.match(summary, /Pitch Range: C2 \(MIDI 36\) – G4 \(MIDI 67\)/);
    assert.match(summary, /drums: 1/);
    assert.match(summary, /keys: 2/);
    assert.match(summary, /vocals: 1/);
  });

  it('caps representative note sample to avoid context overflow on large datasets', () => {
    const largeNotes = Array.from({ length: 200 }, (_, i) => ({
      pitch: 48 + (i % 24),
      start: i * 0.5,
      end: (i + 1) * 0.5,
      duration: 0.5,
      velocity: 80,
    }));

    const summary = notesToSummaryString(largeNotes, 100);
    assert.match(summary, /Total Notes: 200/);
    assert.match(summary, /Representative Note Sample \(40 notes\)/);
  });

  it('builds system prompts in English and Turkish with length constraints', () => {
    const enPrompt = buildSystemPrompt('en');
    assert.match(enPrompt, /music theorist/i);
    assert.match(enPrompt, /CRITICAL LENGTH & COMPLETION RULE/);
    assert.match(enPrompt, /Likely Key \/ Scale \/ Mode/);

    const trPrompt = buildSystemPrompt('tr');
    assert.match(trPrompt, /müzik teorisyeni/i);
    assert.match(trPrompt, /KRİTİK UZUNLUK VE TAMAMLAMA KURALI/);
    assert.match(trPrompt, /Olası Tonalite ve Dizi \/ Makam/);
  });
});

describe('AI Analyst Provider Selection & Failover', () => {
  it('calls Groq API when GROQ_API_KEY is present', async () => {
    let calledUrl = '';
    let calledHeaders: Record<string, string> = {};
    let sentBody: any = null;

    const mockFetch = async (url: string, opts: any) => {
      calledUrl = url;
      calledHeaders = opts.headers;
      sentBody = JSON.parse(opts.body);
      return {
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: '1. 🎼 Key: C Major\n2. 🎹 Chords: C - F - G\n3. 🥁 Texture: Active\n4. 💡 Tips: Practice arpeggios.',
              },
            },
          ],
        }),
      } as any;
    };

    const res = await runAnalysis({
      req: {
        notes: [{ pitch: 60, start: 0, end: 1, duration: 1, velocity: 80 }],
        duration: 1,
      },
      env: { GROQ_API_KEY: 'gsk_mock_test_key' },
      fetchFn: mockFetch,
    });

    assert.strictEqual(res.success, true);
    assert.strictEqual(res.provider, 'groq');
    assert.strictEqual(calledUrl, 'https://api.groq.com/openai/v1/chat/completions');
    assert.strictEqual(calledHeaders['Authorization'], 'Bearer gsk_mock_test_key');
    assert.match(res.text || '', /Key: C Major/);
  });

  it('calls Cloudflare Workers AI when GROQ_API_KEY is not set', async () => {
    let modelCalled = '';
    let messagesPassed: any[] = [];

    const mockEnv = {
      AI: {
        run: async (model: string, opts: any) => {
          modelCalled = model;
          messagesPassed = opts.messages;
          return {
            response: '1. 🎼 Key: A Minor\n2. 🎹 Chords: Am - Dm - E7\n3. 🥁 Texture: Melodic\n4. 💡 Tips: Focus on dynamics.',
          };
        },
      },
    };

    const res = await runAnalysis({
      req: {
        notes: [{ pitch: 57, start: 0, end: 1, duration: 1, velocity: 80 }],
        duration: 1,
      },
      env: mockEnv,
    });

    assert.strictEqual(res.success, true);
    assert.strictEqual(res.provider, 'workers-ai');
    assert.ok(modelCalled.startsWith('@cf/meta/llama-3.1-8b-instruct'));
    assert.ok(messagesPassed.length >= 2);
  });

  it('falls back to rule-based analysis when neither Groq nor Workers AI is configured', async () => {
    const res = await runAnalysis({
      req: {
        notes: [
          { pitch: 60, start: 0, end: 1, duration: 1, velocity: 80 },
          { pitch: 64, start: 0, end: 1, duration: 1, velocity: 80 },
        ],
        duration: 2,
        language: 'en',
      },
      env: {},
    });

    assert.strictEqual(res.success, true);
    assert.strictEqual(res.provider, 'mock');
    assert.match(res.text || '', /tonal center/i);
  });
});

describe('HTTP Routes: /api/analyze & /api/analyze/status', () => {
  it('rejects malformed payloads with HTTP 400', async () => {
    const res = await app.request('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes: 'invalid' }),
    });

    assert.strictEqual(res.status, 400);
    const body = await res.json() as any;
    assert.strictEqual(body.success, false);
    assert.match(body.error, /notes/i);
  });

  it('returns HTTP 200 with structured analysis for valid request', async () => {
    const res = await app.request('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        notes: [
          { pitch: 60, start: 0, end: 1, duration: 1, velocity: 80, track: 'keys' },
          { pitch: 67, start: 1, end: 2, duration: 1, velocity: 80, track: 'vocals' },
        ],
        duration: 2,
        language: 'tr',
      }),
    });

    assert.strictEqual(res.status, 200);
    const body = await res.json() as any;
    assert.strictEqual(body.success, true);
    assert.ok(body.text && body.text.length > 20);
  });

  it('handles follow-up questions with conversation history', async () => {
    const res = await app.request('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        notes: [{ pitch: 60, start: 0, end: 1, duration: 1, velocity: 80 }],
        question: 'Which scale should I solo with?',
        history: [
          { role: 'user', content: 'Analyze this track' },
          { role: 'assistant', content: 'Track is in C.' },
        ],
        language: 'en',
      }),
    });

    assert.strictEqual(res.status, 200);
    const body = await res.json() as any;
    assert.strictEqual(body.success, true);
    assert.ok(body.text);
  });

  it('responds to GET /api/analyze/status with active capability', async () => {
    const res = await app.request('/api/analyze/status', {
      method: 'GET',
    });

    assert.strictEqual(res.status, 200);
    const body = await res.json() as any;
    assert.strictEqual(body.status, 'ready');
    assert.ok(body.provider);
    assert.deepStrictEqual(body.supportedLanguages, ['en', 'tr']);
  });
});
