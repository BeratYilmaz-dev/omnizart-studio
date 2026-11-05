import type {
  AnalysisNoteItem,
  AnalysisChatMessage,
  AnalysisRequest,
  AnalysisResponse,
} from '@omnizart/contract/types';
import type { AppBindings } from '../routes/jobs.ts';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiToNoteName(midiPitch: number): string {
  const pitch = Math.max(0, Math.min(127, Math.floor(midiPitch)));
  const octave = Math.floor(pitch / 12) - 1;
  const name = NOTE_NAMES[pitch % 12];
  return `${name}${octave}`;
}

export function notesToSummaryString(
  notes: AnalysisNoteItem[],
  totalDuration?: number,
  title?: string
): string {
  if (!notes || notes.length === 0) {
    return 'No notes detected / Nota tespit edilmedi.';
  }

  const duration = totalDuration && totalDuration > 0
    ? totalDuration
    : Math.max(...notes.map((n) => {
        const s = n.start ?? (n as any).startTime ?? 0;
        const d = n.duration ?? ((n.end ?? s) - s);
        return n.end ?? (s + d);
      }), 1);

  // Pitch class frequency distribution
  const pitchCounts: Record<string, number> = {};
  const trackCounts: Record<string, number> = {};

  for (const n of notes) {
    const pc = NOTE_NAMES[Math.floor(n.pitch) % 12];
    pitchCounts[pc] = (pitchCounts[pc] || 0) + 1;

    const tr = n.track || 'keys';
    trackCounts[tr] = (trackCounts[tr] || 0) + 1;
  }

  const topPitches = Object.entries(pitchCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 7)
    .map(([name, count]) => `${name} (${count}x)`)
    .join(', ');

  const pitches = notes.map((n) => n.pitch);
  const minP = Math.min(...pitches);
  const maxP = Math.max(...pitches);

  // Representative sample (up to 40 evenly distributed notes)
  const maxSample = 40;
  const step = Math.max(1, Math.floor(notes.length / maxSample));
  const sample = notes.filter((_, idx) => idx % step === 0).slice(0, maxSample);

  const sampleLines = sample.map((n) => {
    const name = midiToNoteName(n.pitch);
    const tr = n.track ? `[${n.track}] ` : '';
    const stNum = n.start ?? (n as any).startTime ?? 0;
    const durNum = n.duration ?? ((n.end ?? stNum) - stNum);
    const enNum = n.end ?? (stNum + durNum);
    const st = Number(stNum).toFixed(2);
    const en = Number(enNum).toFixed(2);
    return `${tr}${name} | ${st}s - ${en}s | vel: ${n.velocity ?? 80}`;
  });

  const lines = [
    title ? `Track: ${title}` : '',
    `Total Notes: ${notes.length} | Duration: ${duration.toFixed(1)}s (${(notes.length / duration).toFixed(1)} notes/sec)`,
    `Pitch Range: ${midiToNoteName(minP)} (MIDI ${minP}) – ${midiToNoteName(maxP)} (MIDI ${maxP})`,
    `Most Frequent Pitch Classes: ${topPitches}`,
    Object.keys(trackCounts).length > 1
      ? `Multi-Track Distribution: ${Object.entries(trackCounts).map(([k, v]) => `${k}: ${v}`).join(', ')}`
      : '',
    '',
    `Representative Note Sample (${sample.length} notes):`,
    ...sampleLines,
  ].filter(Boolean);

  return lines.join('\n');
}

export function buildSystemPrompt(language: 'en' | 'tr' = 'en'): string {
  if (language === 'tr') {
    return (
      'Sen deneyimli ve titiz bir müzik teorisyeni ve armoni uzmanısın. ' +
      'Kullanıcı sana Omnizart AI tarafından sesten transkribe edilmiş polifonik ve çok kanallı nota verilerini verecektir.\n\n' +
      'KRİTİK UZUNLUK VE TAMAMLAMA KURALI:\n' +
      '- Yanıtının tamamını KESİNLİKLE en fazla 140-160 kelime ile sınırla.\n' +
      '- Aşağıdaki 4 başlığın her birinde yalnızca 1 veya 2 net, tamamlanmış cümle yaz.\n' +
      '- Cümlelerini kesinlikle yarım bırakma; tüm başlıkları eksiksiz bitir.\n' +
      '- Doğrudan müzisyenin işine yarayacak öz bilgiyi ver.\n\n' +
      'Başlıklar:\n' +
      '1. 🎼 **Olası Tonalite ve Dizi / Makam:** (Temel ton/dizi veya makam)\n' +
      '2. 🎹 **Akor Yapısı ve Armoni:** (Duyulan akorlar ve derece yürüyüşü)\n' +
      '3. 🥁 **Müzikal Doku ve Ritim:** (Melodi, ritim ve kanalların uyumu)\n' +
      '4. 💡 **İcracı / Prodüksiyon İpuçları:** (Pratik öneriler ve solo skalası)'
    );
  }

  return (
    'You are an expert music theorist, arranger, and harmonic analyst. ' +
    'You will analyze polyphonic and multi-track note data transcribed by Omnizart AI.\n\n' +
    'CRITICAL LENGTH & COMPLETION RULE:\n' +
    '- Strictly limit your entire response to 130-150 words.\n' +
    '- Provide only 1-2 concise, complete sentences per section.\n' +
    '- NEVER leave a sentence or section incomplete.\n' +
    '- Focus on actionable musical insights.\n\n' +
    'Sections:\n' +
    '1. 🎼 **Likely Key / Scale / Mode:** (Tonal center and rationale)\n' +
    '2. 🎹 **Chord Progression & Harmony:** (Harmonic movement and chords)\n' +
    '3. 🥁 **Musical Texture & Multi-Track Synergy:** (Melody, groove, and channel interaction)\n' +
    '4. 💡 **Performance & Production Tips:** (Actionable tips for musicians)'
  );
}

export function buildFallbackAnalysis(notes: AnalysisNoteItem[], language: 'en' | 'tr' = 'en'): string {
  if (!notes || notes.length === 0) {
    return language === 'tr'
      ? 'Henüz analiz edilecek nota bulunamadı.'
      : 'No musical notes available to analyze.';
  }

  const pitchCounts: Record<string, number> = {};
  for (const n of notes) {
    const pc = NOTE_NAMES[Math.floor(n.pitch) % 12];
    pitchCounts[pc] = (pitchCounts[pc] || 0) + 1;
  }
  const root = Object.entries(pitchCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'C';

  if (language === 'tr') {
    return [
      `1. 🎼 **Olası Tonalite ve Dizi / Makam:** Eser temel olarak **${root} Tonal Merkezli** bir armonik yapı sergiliyor. Sık tekrarlanan perde basamakları eserin ana tonal çerçevesini belirlemektedir.`,
      `2. 🎹 **Akor Yapısı ve Armoni:** Parçada ${root} majör/minör eksenli temel basamaklar ve arpejli armonik yürüyüşler duyulmaktadır. Akor geçişleri ritmik adımlarla uyumludur.`,
      `3. 🥁 **Müzikal Doku ve Ritim:** Melodik hat belirgin ve kanallar arası dengeli bir polifonik örgüye sahiptir. Vurgular ölçü başlarında net şekilde toplanmaktadır.`,
      `4. 💡 **İcracı / Prodüksiyon İpuçları:** İcrada ${root} pentatonik veya diyatonik gamı üzerinden solo yürüyüşleri zengin tınlayacaktır; bas eşliğini temel armonik derecelere oturtmanız önerilir.`,
    ].join('\n\n');
  }

  return [
    `1. 🎼 **Likely Key / Scale / Mode:** The piece exhibits a strong **${root} tonal center** based on recurring pitch class distribution and phrase resolutions.`,
    `2. 🎹 **Chord Progression & Harmony:** Primary harmonic movement centers on ${root}-based tonic and dominant relationships, supporting cohesive voice leading.`,
    `3. 🥁 **Musical Texture & Multi-Track Synergy:** Clean polyphonic balance with active melodic contour and well-defined rhythmic subdivision.`,
    `4. 💡 **Performance & Production Tips:** Emphasize root and fifth intervals on strong beats; use ${root} diatonic or pentatonic scales for expressive improvisation.`,
  ].join('\n\n');
}

export interface AnalysisParams {
  req: AnalysisRequest;
  env?: AppBindings;
  fetchFn?: typeof fetch;
}

export async function runAnalysis(params: AnalysisParams): Promise<AnalysisResponse> {
  const { req, env } = params;
  const fetchFn = params.fetchFn || fetch;
  const lang = req.language || 'en';

  const noteSummary = notesToSummaryString(req.notes, req.duration, req.title);
  const systemPrompt = buildSystemPrompt(lang);

  const messages: AnalysisChatMessage[] = [
    { role: 'system', content: systemPrompt },
  ];

  if (req.history && req.history.length > 0) {
    for (const h of req.history) {
      if (h.content && h.role) {
        messages.push({ role: h.role, content: h.content });
      }
    }
  }

  if (req.question) {
    messages.push({
      role: 'user',
      content: `${req.question}\n\n[Track Note Context:\n${noteSummary}]`,
    });
  } else {
    messages.push({
      role: 'user',
      content: lang === 'tr'
        ? `Lütfen aşağıdaki transkribe edilmiş eserin nota verisini 4 başlık altında analiz et:\n\n${noteSummary}`
        : `Please provide a 4-part music theory analysis for this transcribed piece:\n\n${noteSummary}`,
    });
  }

  // 1. Try Groq API if key is present
  const groqKey = env?.GROQ_API_KEY?.trim();
  if (groqKey) {
    try {
      const groqModel = env?.GROQ_MODEL || 'llama-3.3-70b-versatile';
      const groqRes = await fetchFn('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${groqKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: groqModel,
          messages,
          max_tokens: 600,
          temperature: 0.3,
        }),
      });

      if (groqRes.ok) {
        const data = await groqRes.json() as any;
        const text = data?.choices?.[0]?.message?.content?.trim();
        if (text) {
          return {
            success: true,
            text,
            provider: 'groq',
            model: groqModel,
          };
        }
      }
    } catch {
      // Gracefully fall through to Cloudflare Workers AI
    }
  }

  // 2. Try Cloudflare Workers AI if env.AI binding is available
  let workersAiError = '';
  if (env?.AI?.run) {
    try {
      const model = '@cf/meta/llama-3.1-8b-instruct-fast';
      const aiRes = await env.AI.run(model, {
        messages,
        max_tokens: 600,
        temperature: 0.3,
      });

      const text = typeof aiRes?.response === 'string'
        ? aiRes.response.trim()
        : String(aiRes?.response || '').trim();

      if (text) {
        return {
          success: true,
          text,
          provider: 'workers-ai',
          model,
        };
      }
    } catch (err: any) {
      workersAiError = err?.message || String(err);
      console.error('[ai-analyst] Workers AI execution error:', workersAiError);
      // Gracefully fall through to rule-based fallback
    }
  }

  // 3. Deterministic rule-based fallback
  const fallbackText = req.question
    ? (lang === 'tr'
      ? `Bu eser için öneri: ${buildFallbackAnalysis(req.notes, 'tr')}`
      : `Recommendation based on harmonic context: ${buildFallbackAnalysis(req.notes, 'en')}`)
    : buildFallbackAnalysis(req.notes, lang);

  return {
    success: true,
    text: fallbackText,
    provider: 'mock',
    model: 'harmonic-heuristic',
  };
}
