/* Offline Test Harness (loaded dynamically in Test State 1 or via mock_server.py?mock=1) */
(function () {
  const originalFetch = window.fetch.bind(window);

  let loadedData = null;
  let loadPromise = null;

  function lookupLocalTranslation(text, targetLang) {
    const clean = (text || '').trim().toLowerCase();
    const lang = (targetLang || 'en').toLowerCase();
    const segments = (loadedData && loadedData.segments) || [];
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if ((seg.source_text || '').trim().toLowerCase() === clean) {
        const tr = seg.translations || {};
        return tr[lang] || tr.en || text;
      }
    }
    return `[MOCK ${lang.toUpperCase()}] ${text}`;
  }

  function extractTargetLang(promptText) {
    const m = (promptText || '').match(/Target language:\s*[^()]*\(([a-zA-Z-]+)\)/);
    return m ? m[1].toLowerCase() : 'en';
  }

  function generateTonePcm16Base64(durationMs = 200, freqHz = 440, sampleRate = 24000) {
    const numSamples = Math.max(2, Math.floor(sampleRate * (durationMs / 1000)));
    const fadeSamples = Math.min(Math.floor(sampleRate * 0.015), Math.floor(numSamples / 4));
    const bytes = new Uint8Array(numSamples * 2);
    for (let i = 0; i < numSamples; i++) {
      let env = 1.0;
      if (fadeSamples > 0) {
        if (i < fadeSamples) env = i / fadeSamples;
        else if (i >= numSamples - fadeSamples) env = (numSamples - 1 - i) / fadeSamples;
      }
      const sample = Math.round(32767 * 0.12 * env * Math.sin((2 * Math.PI * freqHz * i) / sampleRate));
      const s16 = sample < 0 ? sample + 65536 : sample;
      bytes[i * 2] = s16 & 0xff;
      bytes[i * 2 + 1] = (s16 >> 8) & 0xff;
    }
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function jsonResponse(status, payload) {
    return Promise.resolve(new Response(JSON.stringify(payload), {
      status,
      headers: { 'Content-Type': 'application/json' }
    }));
  }

  const harness = {
    mode: '',
    load: async function () {
      if (loadedData && Array.isArray(loadedData.segments) && loadedData.segments.length > 0) {
        return loadedData;
      }
      if (loadPromise) return loadPromise;

      loadPromise = (async () => {
        // 1. Try mock_server.py live endpoint first
        try {
          const res = await originalFetch('/api/mock/sermon', { cache: 'no-store' });
          if (res.ok) {
            const data = await res.json();
            if (data && Array.isArray(data.segments) && data.segments.length > 0) {
              loadedData = data;
              harness.mode = 'server';
              return loadedData;
            }
          }
        } catch (e) {}

        // 2. Fallback to static tests/sermon_dialogue.json (works under `node app.js`)
        try {
          const res = await originalFetch('/tests/sermon_dialogue.json', { cache: 'no-store' });
          if (res.ok) {
            const data = await res.json();
            if (data && Array.isArray(data.segments) && data.segments.length > 0) {
              loadedData = data;
              harness.mode = 'standalone';
              return loadedData;
            }
          }
        } catch (e) {}

        harness.mode = '';
        return null;
      })();

      return loadPromise;
    }
  };

  window.SermonTestHarness = harness;

  window.fetch = async function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    const opts = init || {};

    if (url.includes('generativelanguage.googleapis.com') && url.includes(':generateContent')) {
      let parsedBody = {};
      try { parsedBody = JSON.parse(opts.body || '{}'); } catch (e) {}
      const isAudio = parsedBody.generationConfig &&
        Array.isArray(parsedBody.generationConfig.responseModalities) &&
        parsedBody.generationConfig.responseModalities.includes('AUDIO');

      if (harness.mode === 'server') {
        const mockPath = isAudio ? '/api/mock/gemini/tts' : '/api/mock/gemini/generateContent';
        return originalFetch(mockPath, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: opts.body || '{}'
        });
      }

      if (!loadedData) await harness.load();
      if (isAudio) {
        return jsonResponse(200, {
          candidates: [{
            content: {
              parts: [{
                inlineData: {
                  mimeType: 'audio/L16;codec=pcm;rate=24000',
                  data: generateTonePcm16Base64()
                }
              }]
            }
          }]
        });
      }
      const sysText = (parsedBody.systemInstruction && parsedBody.systemInstruction.parts && parsedBody.systemInstruction.parts[0] && parsedBody.systemInstruction.parts[0].text) || '';
      const userText = (parsedBody.contents && parsedBody.contents[0] && parsedBody.contents[0].parts && parsedBody.contents[0].parts[0] && parsedBody.contents[0].parts[0].text) || '';
      const targetLang = extractTargetLang(sysText);
      return jsonResponse(200, {
        candidates: [{ content: { parts: [{ text: lookupLocalTranslation(userText, targetLang) }] } }]
      });
    }

    if (url.includes('api.openai.com/v1/chat/completions')) {
      if (harness.mode === 'server') {
        return originalFetch('/api/mock/openai', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: opts.body || '{}'
        });
      }
      if (!loadedData) await harness.load();
      let parsedBody = {};
      try { parsedBody = JSON.parse(opts.body || '{}'); } catch (e) {}
      const msgs = parsedBody.messages || [];
      const sysMsg = (msgs.find(m => m.role === 'system') || {}).content || '';
      const userMsg = (msgs.find(m => m.role === 'user') || {}).content || '';
      return jsonResponse(200, {
        choices: [{ message: { content: lookupLocalTranslation(userMsg, extractTargetLang(sysMsg)) } }]
      });
    }

    if (url.includes('api-free.deepl.com/v2/translate')) {
      if (harness.mode === 'server') {
        return originalFetch('/api/mock/deepl', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: opts.body || '{}'
        });
      }
      if (!loadedData) await harness.load();
      let parsedBody = {};
      try { parsedBody = JSON.parse(opts.body || '{}'); } catch (e) {}
      const text = (parsedBody.text && parsedBody.text[0]) || '';
      const lang = (parsedBody.target_lang || 'EN').toLowerCase();
      return jsonResponse(200, {
        translations: [{ text: lookupLocalTranslation(text, lang) }]
      });
    }

    if (url.includes('texttospeech.googleapis.com')) {
      if (harness.mode === 'server') {
        return originalFetch('/api/mock/cloud-tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: opts.body || '{}'
        });
      }
      return jsonResponse(404, { error: { message: 'Mock Cloud TTS disabled; use Gemini TTS mock' } });
    }

    return originalFetch(input, init);
  };

  // Optional floating replay bar only when explicitly opened with ?mock=1
  if (typeof window !== 'undefined' && window.location && window.location.search.includes('mock=1')) {
    let replayIdx = 0;
    let replayTimer = null;

    function updateBarStatus(label) {
      const statusEl = document.getElementById('mock-replay-status');
      const total = (loadedData && loadedData.segments) ? loadedData.segments.length : 0;
      if (statusEl) statusEl.innerText = label || `${replayIdx}/${total}`;
    }

    async function stepNextLine() {
      const data = await harness.load();
      const segs = (data && data.segments) || [];
      if (!segs.length) return;
      if (replayIdx >= segs.length) replayIdx = 0;
      const seg = segs[replayIdx++];
      updateBarStatus(`${replayIdx}/${segs.length} (${seg.phase})`);
      if (typeof processSpokenText === 'function') await processSpokenText(seg.source_text);
    }

    function stopReplay() {
      if (replayTimer) { clearTimeout(replayTimer); replayTimer = null; }
      const total = (loadedData && loadedData.segments) ? loadedData.segments.length : 0;
      updateBarStatus(`Stopped (${replayIdx}/${total})`);
    }

    async function startAutoReplay() {
      stopReplay();
      const data = await harness.load();
      const segs = (data && data.segments) || [];
      if (!segs.length) return;
      if (replayIdx >= segs.length) replayIdx = 0;
      const runNext = async () => {
        if (replayIdx >= segs.length) {
          replayTimer = null;
          updateBarStatus(`Done (${segs.length}/${segs.length})`);
          return;
        }
        const seg = segs[replayIdx];
        await stepNextLine();
        replayTimer = setTimeout(runNext, Math.max(800, Math.round((seg.delay_sec || 2.5) * 1000)));
      };
      runNext();
    }

    document.addEventListener('DOMContentLoaded', async () => {
      await harness.load();
      if (document.getElementById('mock-replay-bar')) return;
      const bar = document.createElement('div');
      bar.id = 'mock-replay-bar';
      bar.style.cssText = 'position:fixed;bottom:14px;right:14px;z-index:9999;display:flex;align-items:center;gap:8px;padding:8px 12px;border-radius:10px;background:rgba(15,23,42,0.95);border:1px solid rgba(99,102,241,0.55);color:#e2e8f0;font-family:Inter,sans-serif;font-size:12px;box-shadow:0 8px 24px rgba(0,0,0,0.45);';
      bar.innerHTML = `
        <span style="font-weight:700;color:#818cf8;">MOCK MODE</span>
        <button id="mock-btn-play" style="cursor:pointer;padding:4px 8px;border-radius:6px;border:1px solid #4f46e5;background:#4f46e5;color:#fff;font-weight:600;">▶ Replay Sermon</button>
        <button id="mock-btn-step" style="cursor:pointer;padding:4px 8px;border-radius:6px;border:1px solid #475569;background:#1e293b;color:#e2e8f0;">⏭ Next</button>
        <button id="mock-btn-stop" style="cursor:pointer;padding:4px 8px;border-radius:6px;border:1px solid #475569;background:#1e293b;color:#e2e8f0;">⏹ Stop</button>
        <span id="mock-replay-status" style="color:#94a3b8;min-width:56px;">0/0</span>
      `;
      document.body.appendChild(bar);
      document.getElementById('mock-btn-play').onclick = startAutoReplay;
      document.getElementById('mock-btn-step').onclick = stepNextLine;
      document.getElementById('mock-btn-stop').onclick = stopReplay;
      updateBarStatus();
    });
  }
})();
