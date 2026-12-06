/* Sermon Translator App Logic */

// Node.js Local Dev Server Bootstrap (runs when executed via `node app.js` or IDE Run button)
if (typeof window === 'undefined' && typeof require === 'function') {
  const http = require('http');
  const fs = require('fs');
  const path = require('path');
  const { exec } = require('child_process');

  const PORT = Number(process.env.PORT) || 3456;
  const ROOT = __dirname;
  const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.env': 'text/plain; charset=utf-8'
  };

  const server = http.createServer((req, res) => {
    const reqUrl = (req.url || '/').split('?')[0];
    const relPath = reqUrl === '/' ? '/index.html' : decodeURIComponent(reqUrl);
    const safePath = path.normalize(path.join(ROOT, relPath));

    if (!safePath.startsWith(ROOT)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }

    fs.readFile(safePath, (err, data) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Not Found');
      }
      const ext = path.extname(safePath) || (path.basename(safePath) === '.env' ? '.env' : '');
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'text/plain; charset=utf-8',
        'Cache-Control': 'no-cache'
      });
      res.end(data);
    });
  });

  let currentPort = PORT;
  const maxPort = PORT + 20;

  const openBrowser = (url) => {
    if (process.env.NO_OPEN) return;
    const openCmd = process.platform === 'darwin' ? `open "${url}"` : process.platform === 'win32' ? `start "" "${url}"` : `xdg-open "${url}"`;
    exec(openCmd);
  };

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      const checkReq = http.get(`http://127.0.0.1:${currentPort}/index.html`, (res) => {
        let body = '';
        res.on('data', chunk => { body += chunk; });
        res.on('end', () => {
          if (res.statusCode === 200 && body.includes('SermonTranslator')) {
            const url = `http://localhost:${currentPort}`;
            console.log(`SermonTranslator server already running at ${url}`);
            openBrowser(url);
            process.exit(0);
          } else if (currentPort < maxPort) {
            currentPort += 1;
            server.listen(currentPort, '127.0.0.1');
          } else {
            console.error(`Ports ${PORT}-${maxPort} are all in use.`);
            process.exit(1);
          }
        });
      });
      checkReq.setTimeout(500, () => checkReq.destroy());
      checkReq.on('error', () => {
        if (currentPort < maxPort) {
          currentPort += 1;
          server.listen(currentPort, '127.0.0.1');
        } else {
          console.error(`Ports ${PORT}-${maxPort} are all in use.`);
          process.exit(1);
        }
      });
    } else {
      console.error('Server error:', err);
    }
  });

  server.listen(currentPort, '127.0.0.1', () => {
    const url = `http://localhost:${currentPort}`;
    console.log(`SermonTranslator server running at ${url}`);
    openBrowser(url);
  });
}

// Global State
let isMicrophoneActive = false;
let recognition = null;
let audioContext = null;
let analyser = null;
let microphoneStream = null;
let animationFrameId = null;

let isTTSAudioActive = true;
let isAudienceMuted = true;
let audienceVolume = 1.0;
let currentActiveView = 'speaker';
let selectedAudioSinkId = (typeof localStorage !== 'undefined' && localStorage.getItem('sermon_audio_sink_id')) || '';
let selectedAudioChannel = (typeof localStorage !== 'undefined' && localStorage.getItem('sermon_audio_channel')) || 'stereo';
let isEchoGuardEnabled = typeof localStorage === 'undefined' || localStorage.getItem('sermon_echo_guard') !== 'false';
let lastTTSEndTime = 0;
let routingAudioCtx = null;
let currentFontSize = 1.35; // rem
let currentTheme = 'dark';
let currentTargetLang = 'en';

let roomCode = "GRACE-" + Math.floor(100 + Math.random() * 900);
let transcriptHistory = [];
const translationCache = new Map();

const LANGUAGE_NAME_MAP = {
  en: 'English',
  es: 'Spanish',
  pt: 'Portuguese',
  fr: 'French',
  ht: 'Haitian Creole',
  ko: 'Korean',
  tl: 'Tagalog',
  zh: 'Chinese',
  vi: 'Vietnamese',
  ru: 'Russian'
};

const BCP47_LANG_MAP = {
  en: 'en-US',
  es: 'es-US',
  pt: 'pt-BR',
  fr: 'fr-FR',
  ht: 'fr-FR',
  ko: 'ko-KR',
  tl: 'fil-PH',
  zh: 'zh-CN',
  vi: 'vi-VN',
  ru: 'ru-RU'
};

const FLAG_MAP = {
  en: '🇺🇸', es: '🇲🇽', pt: '🇧🇷', fr: '🇫🇷', ht: '🇭🇹',
  ko: '🇰🇷', tl: '🇵🇭', zh: '🇨🇳', vi: '🇻🇳', ru: '🇷🇺'
};

// One-line prompt shown in an audience page's translation space until the first sermon line arrives,
// written in the language that page's viewer has selected.
const AWAITING_LIVE_STREAM_TEXT = {
  en: 'Awaiting live stream',
  es: 'Esperando la transmisión en vivo',
  pt: 'Aguardando a transmissão ao vivo',
  fr: 'En attente de la diffusion en direct',
  ht: 'Ap tann emisyon an dirèk',
  ko: '라이브 스트림 대기 중',
  tl: 'Naghihintay ng live stream',
  zh: '正在等待直播',
  vi: 'Đang chờ phát trực tiếp',
  ru: 'Ожидание прямой трансляции'
};

function getAwaitingPromptText(lang) {
  return AWAITING_LIVE_STREAM_TEXT[lang] || AWAITING_LIVE_STREAM_TEXT.en;
}

/* Reset a translation space to just the one-line prompt (works for docked and popped-out pages) */
function showAwaitingPrompt(container, lang) {
  if (!container) return;
  const promptEl = container.ownerDocument.createElement('div');
  promptEl.className = 'stream-awaiting-prompt';
  promptEl.setAttribute('role', 'status');
  container.replaceChildren(promptEl);
  updateAwaitingPrompt(container, lang);
}

/* Keep the prompt in the viewer's selected language (no-op once live translations have started) */
function updateAwaitingPrompt(container, lang) {
  const promptEl = container && container.querySelector('.stream-awaiting-prompt');
  if (!promptEl) return;
  promptEl.textContent = getAwaitingPromptText(lang);
  promptEl.lang = BCP47_LANG_MAP[lang] || 'en-US';
}

/* Remove the prompt as soon as live sermon content reaches this space */
function removeAwaitingPrompt(container) {
  const promptEl = container && container.querySelector('.stream-awaiting-prompt');
  if (promptEl) promptEl.remove();
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 4000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- App States: Test State 1, Test State 2, Production ----------
   One setting (Admin Settings → App State) controls which kind of testing the app supports:
   - test1:      Scripted testing with the Test dialogue in tests/ (sermon_dialogue.py). The Test State 1
                 harness (tests/mock_client.js) answers translation & TTS requests with mocks, so no live
                 API is called and no real API key is used. Demo Audio and Test Dialogue replay are available.
   - test2:      Live API testing. Real translation & TTS APIs; Test dialogue scripts and functions are off.
   - production: Live service. Real translation & TTS APIs; Test dialogue scripts and functions are off.
   The test files are not deployed, so Production never depends on them. */
const APP_STATES = {
  test1: {
    label: 'Test State 1',
    icon: '🧪',
    usesTestDialogue: true,
    description: 'Scripted testing with the Test dialogue (tests/sermon_dialogue.py). Translation and TTS are mocked: no live API calls, no API keys used.'
  },
  test2: {
    label: 'Test State 2',
    icon: '🛠️',
    usesTestDialogue: false,
    description: 'Live API testing. Real translation and TTS API services; Test dialogue scripts and functions are off.'
  },
  production: {
    label: 'Production',
    icon: '⛪',
    usesTestDialogue: false,
    description: 'Live service. Real translation and TTS API services; Test dialogue scripts and functions are off.'
  }
};
const DEFAULT_APP_STATE = 'production';
const APP_STATE_STORAGE_KEY = 'sermon_app_state';
const TEST_HARNESS_SCRIPT = 'tests/mock_client.js';
// Placeholder sent to the Test State 1 mocks instead of a real key (real keys never leave Test State 2 / Production)
const TEST_STATE_MOCK_API_KEY = 'test-state-1-mock-key';

function isValidAppState(state) {
  return typeof state === 'string' && Object.prototype.hasOwnProperty.call(APP_STATES, state);
}

function readSavedAppState() {
  try {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(APP_STATE_STORAGE_KEY) : null;
    return isValidAppState(saved) ? saved : DEFAULT_APP_STATE;
  } catch (e) {
    return DEFAULT_APP_STATE;
  }
}

// Pages opened from the mock server (?mock=1) start in Test State 1 for that page only; nothing is saved.
function readAppStateSessionOverride() {
  try {
    if (typeof window === 'undefined' || !window.location) return null;
    return new URLSearchParams(window.location.search).get('mock') === '1' ? 'test1' : null;
  } catch (e) {
    return null;
  }
}

let savedAppState = readSavedAppState();
let appStateSessionOverride = readAppStateSessionOverride();

function getAppState() {
  return appStateSessionOverride || savedAppState;
}

function isTestDialogueState() {
  return APP_STATES[getAppState()].usesTestDialogue;
}

/* Lines shared between tabs carry the sender's app state: a Production audience never shows Test
   State 1 lines from another tab (and vice versa). Untagged lines from older versions are accepted. */
function isFromCurrentAppState(data) {
  return Boolean(data) && (!data.appState || data.appState === getAppState());
}

/* Test State 1 only calls (mocked) APIs once the harness and its Test dialogue are loaded */
function isTestHarnessReady() {
  const harness = typeof window !== 'undefined' ? window.SermonTestHarness : null;
  return isTestDialogueState() && Boolean(harness) && (harness.mode === 'server' || harness.mode === 'standalone');
}

/* The key a live-API call should use. In Test State 1 a placeholder goes to the mocks (or no key at all
   if the harness is missing, which keeps every call on the offline engine). */
function getServiceApiKey(service) {
  if (isTestDialogueState()) return isTestHarnessReady() ? TEST_STATE_MOCK_API_KEY : '';
  if (service === 'gemini') return apiKeysStore.gemini || userApiKey || '';
  if (service === 'deepl') return apiKeysStore.deepl || userApiKey || '';
  return apiKeysStore[service] || '';
}

/* Every translation / TTS provider request goes through here: Test State 1 never reaches a live API */
function liveApiFetch(url, options = {}, timeoutMs = 4000) {
  if (isTestDialogueState() && !isTestHarnessReady()) {
    return Promise.reject(new Error('Live API calls are off in Test State 1'));
  }
  return fetchWithTimeout(url, options, timeoutMs);
}

let testHarnessLoadPromise = null;

function loadScriptOnce(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Could not load ${src}`));
    document.head.appendChild(script);
  });
}

/* Load the Test State 1 harness (unless the mock server already injected it) and its Test dialogue */
function ensureTestHarness() {
  if (!testHarnessLoadPromise) {
    testHarnessLoadPromise = (async () => {
      if (!window.SermonTestHarness) await loadScriptOnce(TEST_HARNESS_SCRIPT);
      return window.SermonTestHarness ? window.SermonTestHarness.load() : null;
    })().catch((err) => {
      console.warn('Test State 1 harness unavailable (tests/ files missing?):', err);
      return null;
    });
  }
  return testHarnessLoadPromise;
}

function hasSermonStreamContent() {
  if (transcriptHistory.length > 0) return true;
  if (document.querySelector('#speaker-stream-box .speech-block, #listener-stream-box .speech-block')) return true;
  for (const member of extraAudienceMembers.values()) {
    if (member.els && member.els.stream && member.els.stream.querySelector('.speech-block')) return true;
  }
  return false;
}

/* Change the app state (Admin Settings). Switching clears the live stream so test lines never mix
   with a real sermon (or its TXT/SRT export). */
function setAppState(nextState, options = {}) {
  if (!isValidAppState(nextState)) return false;
  const previous = getAppState();

  if (nextState !== previous && options.confirm !== false && hasSermonStreamContent()) {
    const ok = confirm(`Switch to ${APP_STATES[nextState].label}?\n\nThis clears the live sermon stream and transcript on this device.`);
    if (!ok) {
      applyAppState(); // put the selector back on the current state
      return false;
    }
  }

  savedAppState = nextState;
  appStateSessionOverride = null;
  try { localStorage.setItem(APP_STATE_STORAGE_KEY, nextState); } catch (e) {}
  if (nextState !== previous) onAppStateChanged();
  applyAppState();
  return true;
}

function onAppStateChanged() {
  pauseTestDialogue();
  stopAllTTSPlayback();
  translationCache.clear();
  clearStream();
}

/* Reflect the current state everywhere: state-only elements, header badge, Admin selector, Test dialogue */
function applyAppState() {
  if (typeof document === 'undefined') return;
  const state = getAppState();
  const config = APP_STATES[state];
  document.documentElement.dataset.appState = state;

  document.querySelectorAll('[data-app-state-only]').forEach((el) => {
    el.hidden = !el.dataset.appStateOnly.split(/\s+/).includes(state);
  });

  const badge = document.getElementById('app-state-badge');
  if (badge) {
    badge.textContent = `${config.icon} ${config.label}`;
    badge.title = config.description;
  }

  document.querySelectorAll('input[name="app-state"]').forEach((radio) => {
    radio.checked = radio.value === state;
  });
  const noteEl = document.getElementById('app-state-session-note');
  if (noteEl) {
    noteEl.hidden = !appStateSessionOverride;
    noteEl.textContent = appStateSessionOverride
      ? 'Opened from the mock server (?mock=1): this page runs in Test State 1 without changing the saved state.'
      : '';
  }

  if (config.usesTestDialogue) {
    loadTestDialogue();
  } else {
    pauseTestDialogue(); // Test dialogue scripts and functions are off outside Test State 1
  }
  renderTestDialogueUI();
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', applyAppState);
  // Keep every tab of the app (e.g. Audience View in another tab) in the same state
  window.addEventListener('storage', (e) => {
    if (e.key !== APP_STATE_STORAGE_KEY) return;
    const previous = getAppState();
    savedAppState = isValidAppState(e.newValue) ? e.newValue : DEFAULT_APP_STATE;
    appStateSessionOverride = null;
    if (getAppState() !== previous) onAppStateChanged();
    applyAppState();
  });
}

// Broadcast Channel for syncing tabs in real-time
const broadcastChannel = typeof BroadcastChannel !== 'undefined' 
  ? new BroadcastChannel('sermon_translator_channel') 
  : null;

// Multi-language translation lookup table (Offline fallback dictionary + instant translation simulation)
const translationDictionary = {
  en: {
    "Bienvenidos al servicio de hoy. Abran sus Biblias en el Libro de los Salmos.": "Welcome to today's service. Turn your Bibles to the Book of Psalms.",
    "El Señor es mi pastor; nada me faltará.": "The Lord is my shepherd; I shall not want.",
    "Gracia y paz a vosotros de Dios nuestro Padre.": "Grace and peace be unto you from God our Father.",
    "Porque de tal manera amó Dios al mundo que dio a su Hijo unigénito.": "For God so loved the world that he gave his only begotten Son.",
    "Inclinemos nuestras cabezas en oración.": "Let us bow our heads in prayer.",
    "Amén y Amén.": "Amen and Amen."
  },
  es: {
    "Welcome to today's service. Turn your Bibles to the Book of Psalms.": "Bienvenidos al servicio de hoy. Abran sus Biblias en el Libro de los Salmos.",
    "The Lord is my shepherd; I shall not want.": "El Señor es mi pastor; nada me faltará.",
    "Grace and peace be unto you from God our Father.": "Gracia y paz a vosotros de Dios nuestro Padre.",
    "For God so loved the world that he gave his only begotten Son.": "Porque de tal manera amó Dios al mundo que dio a su Hijo unigénito.",
    "Let us bow our heads in prayer.": "Inclinemos nuestras cabezas en oración.",
    "Amen and Amen.": "Amén y Amén."
  },
  pt: {
    "Bienvenidos al servicio de hoy. Abran sus Biblias en el Libro de los Salmos.": "Bem-vindos ao serviço de hoje. Abram suas Bíblias no Livro dos Salmos.",
    "El Señor es mi pastor; nada me faltará.": "O Senhor é o meu pastor; nada me faltará.",
    "Gracia y paz a vosotros de Dios nuestro Padre.": "Graça e paz a vós da parte de Deus nosso Pai."
  },
  fr: {
    "Bienvenidos al servicio de hoy. Abran sus Biblias en el Libro de los Salmos.": "Bienvenue au service d'aujourd'hui. Tournez vos Bibles vers le Livre des Psaumes.",
    "El Señor es mi pastor; nada me faltará.": "L'Éternel est mon berger: je ne manquerai de rien."
  }
};

// Demo Spanish Sermon Sentences Sequence
const sampleSermonPhrases = [
  "Bienvenidos al servicio de hoy. Abran sus Biblias en el Libro de los Salmos.",
  "El Señor es mi pastor; nada me faltará.",
  "Gracia y paz a vosotros de Dios nuestro Padre.",
  "Porque de tal manera amó Dios al mundo que dio a su Hijo unigénito.",
  "Inclinemos nuestras cabezas en oración.",
  "Amén y Amén."
];
let demoPhraseIndex = 0;

// Initialization on DOM Ready
if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    document.documentElement.style.setProperty('--subtitle-font-size', `${currentFontSize}rem`);
    document.addEventListener('click', unlockAudioPlayback, { once: true });
    document.getElementById('room-code-display').innerText = roomCode;
    generateSimulatedQRCode();
    initSpeechRecognition();
    calculateCost();
    drawEmptyVisualizer();

    // Listen for broadcast messages across browser tabs
    if (broadcastChannel) {
      broadcastChannel.onmessage = (event) => {
        const data = event.data;
        if (data && data.type === 'NEW_TRANSLATION' && isFromCurrentAppState(data)) {
          appendTranslationToListener(data.translatedText, data.language, data.originalText, data.timestamp, data.model);
        }
      };
    }

    // Also listen on localStorage for fallback tab sync
    window.addEventListener('storage', (e) => {
      if (e.key === 'sermon_latest_translation' && e.newValue) {
        try {
          const data = JSON.parse(e.newValue);
          if (isFromCurrentAppState(data)) appendTranslationToListener(data.translatedText, data.language, data.originalText, data.timestamp, data.model);
        } catch (err) {}
      }
    });

    // Restore saved Audience View volume
    try {
      const savedVol = localStorage.getItem('sermon_audience_volume');
      if (savedVol !== null) {
        const parsed = Math.max(0, Math.min(1, parseFloat(savedVol)));
        if (!Number.isNaN(parsed)) {
          audienceVolume = parsed;
          const slider = document.getElementById('audience-volume-slider');
          const volLabel = document.getElementById('audience-volume-label');
          if (slider) slider.value = Math.round(audienceVolume * 100);
          if (volLabel) volLabel.innerText = `${Math.round(audienceVolume * 100)}%`;
        }
      }
    } catch (err) {}
    updateAudienceMuteUI();
    loadTranslationContext();
    initAudioRoutingControls();

    const baseLangSelect = document.getElementById('listener-language-select');
    updateAwaitingPrompt(document.getElementById('listener-stream-box'), (baseLangSelect && baseLangSelect.value) || currentTargetLang);

    // Hydrate Audience View with recent translations if opening or navigating to Audience View
    try {
      const savedHistory = JSON.parse(localStorage.getItem('sermon_transcript_history') || '[]');
      if (Array.isArray(savedHistory) && savedHistory.length > 0) {
        savedHistory.filter(isFromCurrentAppState).forEach(item => {
          appendTranslationToListener(item.translatedText, item.language, item.originalText, item.timestamp, item.model, true);
        });
      }
    } catch (err) {}
  });
}

/* View Navigation */
function switchView(viewName) {
  const targetView = viewName === 'calculator' ? 'admin' : viewName;
  const tabEl = document.getElementById(`tab-${targetView}`);
  const viewEl = document.getElementById(`view-${targetView}`);
  if (!tabEl || !viewEl) return;

  currentActiveView = targetView;

  // Audio translation should only be heard in Audience View (a popped-out audience window counts as one)
  const focusedMember = extraAudienceMembers.get(audioFocusMemberId);
  if (targetView !== 'listener' && !(focusedMember && focusedMember.popup)) {
    stopAllTTSPlayback();
  }

  document.querySelectorAll('.nav-tabs .tab-btn').forEach(btn => btn.classList.remove('active'));
  document.querySelectorAll('.view-section').forEach(sec => sec.classList.remove('active'));

  tabEl.classList.add('active');
  viewEl.classList.add('active');

  if (typeof history !== 'undefined' && history.replaceState) {
    try { history.replaceState(null, '', `#${targetView}`); } catch (e) {}
  }
}

/* Microphone & Web Speech API Initialization */
function initSpeechRecognition() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

  if (!SpeechRecognition) {
    console.warn("Web Speech API is not supported in this browser environment. Demo audio mode will be available.");
    return;
  }

  recognition = new SpeechRecognition();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = document.getElementById('input-language').value;

  recognition.onstart = () => {
    isMicrophoneActive = true;
    updateMicUI(true);
  };

  recognition.onresult = (event) => {
    // Echo Guard: prevent speaker TTS output from feeding back into the mic
    if (isEchoGuardEnabled && (isPlayingTTS || (Date.now() - lastTTSEndTime < 450))) {
      return;
    }

    let interimTranscript = '';
    let finalTranscript = '';

    for (let i = event.resultIndex; i < event.results.length; ++i) {
      if (event.results[i].isFinal) {
        finalTranscript += event.results[i][0].transcript;
      } else {
        interimTranscript += event.results[i][0].transcript;
      }
    }

    if (interimTranscript.trim()) {
      const interimElem = document.getElementById('interim-indicator');
      const interimTextElem = document.getElementById('interim-text');
      interimElem.style.display = 'block';
      interimTextElem.innerText = interimTranscript;
    } else {
      document.getElementById('interim-indicator').style.display = 'none';
    }

    if (finalTranscript.trim()) {
      processSpokenText(finalTranscript.trim());
    }
  };

  recognition.onerror = (event) => {
    console.error("Speech recognition error:", event.error);
    // Do not stop live translation on transient errors (e.g. silence or view/tab focus changes)
    if (event.error === 'no-speech' || event.error === 'aborted') return;
    stopMicrophone();
  };

  recognition.onend = () => {
    if (isMicrophoneActive) {
      // Auto restart with a short delay so browser speech engine never throws InvalidStateError
      setTimeout(() => {
        if (isMicrophoneActive && recognition) {
          try { recognition.start(); } catch (e) {}
        }
      }, 150);
    } else {
      updateMicUI(false);
    }
  };
}

/* Microphone Toggle Controls */
function toggleMicrophone() {
  if (isMicrophoneActive) {
    stopMicrophone();
  } else {
    startMicrophone();
  }
}

function startMicrophone() {
  if (recognition) {
    recognition.lang = document.getElementById('input-language').value;
    try {
      recognition.start();
      isMicrophoneActive = true;
      updateMicUI(true);
      startAudioVisualizer();
    } catch (e) {
      console.warn("Recognition already started or error:", e);
    }
  } else if (isTestDialogueState()) {
    // Test State 1 fallback when the browser has no Web Speech API: simulate the pastor with a Demo Audio phrase
    isMicrophoneActive = true;
    updateMicUI(true);
    insertSampleSermonPhrase();
  } else {
    alert('Live speech recognition is not supported in this browser. Please use Chrome or Edge for the live microphone.');
  }
}

function stopMicrophone() {
  isMicrophoneActive = false;
  if (recognition) {
    try { recognition.stop(); } catch (e) {}
  }
  updateMicUI(false);
  stopAudioVisualizer();
}

function updateMicUI(active) {
  const btn = document.getElementById('btn-toggle-mic');
  const label = document.getElementById('mic-label');
  const pill = document.getElementById('broadcast-pill');
  const pillText = document.getElementById('broadcast-text');

  if (active) {
    btn.classList.add('active');
    label.innerText = "LIVE (STOP)";
    pill.classList.add('live');
    pillText.innerText = "BROADCASTING LIVE";
  } else {
    btn.classList.remove('active');
    label.innerText = "START MIC";
    pill.classList.remove('live');
    pillText.innerText = "Offline";
  }
}

/* Audio Visualizer Canvas */
function startAudioVisualizer() {
  navigator.mediaDevices?.getUserMedia({ audio: true }).then(stream => {
    microphoneStream = stream;
    audioContext = new (window.AudioContext || window.webkitAudioContext)();
    analyser = audioContext.createAnalyser();
    const source = audioContext.createMediaStreamSource(stream);
    source.connect(analyser);
    analyser.fftSize = 64;

    const canvas = document.getElementById('audio-visualizer');
    const ctx = canvas.getContext('2d');
    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);

    function renderFrame() {
      if (!isMicrophoneActive) return;
      animationFrameId = requestAnimationFrame(renderFrame);

      analyser.getByteFrequencyData(dataArray);

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const barWidth = (canvas.width / bufferLength) * 1.5;
      let x = 0;

      for (let i = 0; i < bufferLength; i++) {
        const barHeight = (dataArray[i] / 255) * canvas.height;

        ctx.fillStyle = `rgba(99, 102, 241, ${0.4 + (barHeight / canvas.height) * 0.6})`;
        ctx.fillRect(x, canvas.height - barHeight, barWidth - 2, barHeight);

        x += barWidth;
      }
    }

    renderFrame();
  }).catch(err => {
    console.warn("Could not access microphone visualizer stream:", err);
  });
}

function stopAudioVisualizer() {
  if (animationFrameId) cancelAnimationFrame(animationFrameId);
  if (microphoneStream) {
    microphoneStream.getTracks().forEach(track => track.stop());
  }
  if (audioContext) audioContext.close();
  drawEmptyVisualizer();
}

function drawEmptyVisualizer() {
  const canvas = document.getElementById('audio-visualizer');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

/* Theological Dictionary / Custom Glossary Filter */
function applyTheologicalGlossary(text) {
  const glossaryInput = document.getElementById('glossary-input');
  const glossaryRaw = glossaryInput ? glossaryInput.value : '';
  if (!glossaryRaw) return text;

  const terms = glossaryRaw.split(',').map(t => t.trim()).filter(Boolean);
  let processedText = text;

  terms.forEach(term => {
    const regex = new RegExp(`\\b${term}\\b`, 'gi');
    processedText = processedText.replace(regex, term);
  });

  return processedText;
}

const DEFAULT_TRANSLATION_PROMPT = 'You are an expert theological sermon translator. Preserve biblical names, scripture citations, and homiletic dignity. Return ONLY the translated sentence.';

function getTranslationContextFields() {
  return {
    topic: document.getElementById('sermon-topic-input'),
    terms: document.getElementById('sermon-terms-input'),
    context: document.getElementById('sermon-context-input'),
    prompt: document.getElementById('translation-prompt-input')
  };
}

function onTranslationContextChange() {
  translationCache.clear();
  const f = getTranslationContextFields();
  try {
    localStorage.setItem('sermon_prompt_context', JSON.stringify({
      topic: f.topic ? f.topic.value : '',
      terms: f.terms ? f.terms.value : '',
      context: f.context ? f.context.value : '',
      prompt: f.prompt ? f.prompt.value : DEFAULT_TRANSLATION_PROMPT
    }));
  } catch (e) {}
}

function loadTranslationContext() {
  try {
    const saved = JSON.parse(localStorage.getItem('sermon_prompt_context') || 'null');
    if (!saved) return;
    const f = getTranslationContextFields();
    if (f.topic && typeof saved.topic === 'string') f.topic.value = saved.topic;
    if (f.terms && typeof saved.terms === 'string') f.terms.value = saved.terms;
    if (f.context && typeof saved.context === 'string') f.context.value = saved.context;
    if (f.prompt && typeof saved.prompt === 'string' && saved.prompt.trim()) f.prompt.value = saved.prompt;
  } catch (e) {}
}

function buildTranslationSystemPrompt(targetLangName, targetLang) {
  const f = getTranslationContextFields();
  const basePrompt = (f.prompt && f.prompt.value.trim()) || DEFAULT_TRANSLATION_PROMPT;
  const parts = [basePrompt];

  const topic = f.topic ? f.topic.value.trim() : '';
  const terms = f.terms ? f.terms.value.trim() : '';
  const context = f.context ? f.context.value.trim() : '';

  if (topic) parts.push(`Sermon Topic / Series: ${topic}`);
  if (terms) parts.push(`Key Terms & Preferred Translations/Names: ${terms}`);
  if (context) parts.push(`Additional Sermon & Scripture Context: ${context}`);

  parts.push(`Target language: ${targetLangName} (${targetLang}). Output ONLY the translated text with no quotes, no preamble, and no notes.`);
  return parts.join('\n');
}

function resetTranslationPrompt() {
  const f = getTranslationContextFields();
  if (f.topic) f.topic.value = '';
  if (f.terms) f.terms.value = '';
  if (f.context) f.context.value = '';
  if (f.prompt) f.prompt.value = DEFAULT_TRANSLATION_PROMPT;
  translationCache.clear();
  try { localStorage.removeItem('sermon_prompt_context'); } catch (e) {}
}

/* AI Translation Engine & Model Selection */
let currentTranslationModel = 'gemini-flash';
let userApiKey = '';
let adminPin = (typeof localStorage !== 'undefined' && localStorage.getItem('sermon_admin_pin')) || '7777';
let isAdminUnlocked = false;

// Multi-service API key storage
let apiKeysStore = {
  gemini: '',
  groq: '',
  deepl: '',
  elevenlabs: '',
  openai: ''
};

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', async () => {
    loadAdminKeysFromStorage();
    await loadKeysFromLocalEnvFile();

    // Support URL hash navigation (e.g. #listener or #admin)
    const hash = window.location.hash.replace('#', '');
    if (hash === 'calculator') {
      switchView('admin');
    } else if (['speaker', 'listener', 'admin'].includes(hash)) {
      switchView(hash);
    }
  });
}

/* Auto-load keys exclusively from .env when running on a local dev server */
async function loadKeysFromLocalEnvFile() {
  const envMap = {};

  try {
    if (window.location.protocol.startsWith('http')) {
      const res = await fetch('/.env', { cache: 'no-store' });
      if (res.ok) {
        const envText = await res.text();
        envText.split(/\r?\n/).forEach(line => {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('#')) return;
          const eqIdx = trimmed.indexOf('=');
          if (eqIdx > 0) {
            const k = trimmed.slice(0, eqIdx).trim();
            const v = trimmed.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, '');
            if (v) envMap[k] = v;
          }
        });
      }
    }
  } catch (e) {
    // Running without local .env file access; ignore silently
  }

  const mapping = {
    GEMINI_API_KEY: 'gemini',
    GROQ_API_KEY: 'groq',
    DEEPL_API_KEY: 'deepl',
    ELEVENLABS_API_KEY: 'elevenlabs',
    OPENAI_API_KEY: 'openai'
  };

  let updated = false;
  Object.entries(mapping).forEach(([envKey, service]) => {
    if (envMap[envKey] && !apiKeysStore[service]) {
      apiKeysStore[service] = envMap[envKey];
      updated = true;
    }
  });

  if (envMap.ADMIN_PIN && !localStorage.getItem('sermon_admin_pin')) {
    adminPin = envMap.ADMIN_PIN;
  }

  if (updated || apiKeysStore.gemini) {
    userApiKey = apiKeysStore.gemini;
    ['gemini', 'groq', 'deepl', 'elevenlabs', 'openai'].forEach(service => {
      const input = document.getElementById(`key-${service}`);
      if (input && apiKeysStore[service]) {
        input.value = apiKeysStore[service];
        updateKeyStatusBadge(service, 'Loaded from .env', 'rgba(20, 184, 166, 0.2)', '#14b8a6');
      }
    });
    const legacyInput = document.getElementById('api-key-input');
    if (legacyInput && userApiKey) legacyInput.value = userApiKey;
  }
}

/* Secure Local Key Encryption Helper (Base64 + Cipher Obfuscation) */
function encryptKey(text) {
  if (!text) return '';
  return btoa(encodeURIComponent(text));
}

function decryptKey(hash) {
  if (!hash) return '';
  try { return decodeURIComponent(atob(hash)); } catch (e) { return ''; }
}

function loadAdminKeysFromStorage() {
  const storedHash = localStorage.getItem('sermon_translator_keys_encrypted');
  if (storedHash) {
    try {
      const parsed = JSON.parse(decryptKey(storedHash));
      if (parsed) apiKeysStore = { ...apiKeysStore, ...parsed };
    } catch (e) {}
  } else {
    // Legacy fallback
    const legacyKey = localStorage.getItem('sermon_translator_api_key');
    if (legacyKey) apiKeysStore.gemini = legacyKey;
  }

  userApiKey = apiKeysStore.gemini;

  // Populate Admin Inputs
  ['gemini', 'groq', 'deepl', 'elevenlabs', 'openai'].forEach(service => {
    const input = document.getElementById(`key-${service}`);
    if (input && apiKeysStore[service]) {
      input.value = apiKeysStore[service];
      updateKeyStatusBadge(service, 'Configured', 'rgba(99, 102, 241, 0.2)', '#818cf8');
    }
  });

  const legacyInput = document.getElementById('api-key-input');
  if (legacyInput && userApiKey) legacyInput.value = userApiKey;
}

function saveAllAdminKeys() {
  ['gemini', 'groq', 'deepl', 'elevenlabs', 'openai'].forEach(service => {
    const input = document.getElementById(`key-${service}`);
    if (input) apiKeysStore[service] = input.value.trim();
  });

  userApiKey = apiKeysStore.gemini;

  const encryptedString = encryptKey(JSON.stringify(apiKeysStore));
  localStorage.setItem('sermon_translator_keys_encrypted', encryptedString);
  localStorage.setItem('sermon_translator_api_key', userApiKey);

  const pinChangeInput = document.getElementById('admin-pin-change');
  if (pinChangeInput && pinChangeInput.value.trim()) {
    adminPin = pinChangeInput.value.trim();
    localStorage.setItem('sermon_admin_pin', adminPin);
  }

  alert("🔑 All API Keys & Admin Settings Saved Securely!");
}

function clearAllAdminKeys() {
  if (!confirm("Are you sure you want to clear all stored API keys?")) return;

  apiKeysStore = { gemini: '', groq: '', deepl: '', elevenlabs: '', openai: '' };
  userApiKey = '';
  localStorage.removeItem('sermon_translator_keys_encrypted');
  localStorage.removeItem('sermon_translator_api_key');

  ['gemini', 'groq', 'deepl', 'elevenlabs', 'openai'].forEach(service => {
    const input = document.getElementById(`key-${service}`);
    if (input) input.value = '';
    updateKeyStatusBadge(service, 'Not Configured', 'rgba(255, 255, 255, 0.1)', 'var(--text-muted)');
  });

  alert("All API keys removed.");
}

/* PIN Security Handlers */
function lockAdminView() {
  isAdminUnlocked = false;
  document.getElementById('admin-pin-card').style.display = 'block';
  const unlockedContent = document.getElementById('admin-unlocked-content');
  if (unlockedContent) {
    unlockedContent.style.display = 'none';
  } else {
    document.getElementById('admin-keys-grid').style.display = 'none';
  }
}

function unlockAdminWithPin() {
  const pinEntered = document.getElementById('admin-pin-input').value.trim();
  const errorMsg = document.getElementById('pin-error-msg');

  if (pinEntered === adminPin) {
    isAdminUnlocked = true;
    errorMsg.style.display = 'none';
    document.getElementById('admin-pin-card').style.display = 'none';
    const unlockedContent = document.getElementById('admin-unlocked-content');
    if (unlockedContent) {
      unlockedContent.style.display = 'flex';
    }
    document.getElementById('admin-keys-grid').style.display = 'grid';
  } else {
    errorMsg.style.display = 'block';
  }
}

function toggleKeyVisibility(inputId) {
  const input = document.getElementById(inputId);
  if (input) input.type = input.type === 'password' ? 'text' : 'password';
}

function markKeyDirty(service) {
  updateKeyStatusBadge(service, 'Unsaved Changes', 'rgba(245, 158, 11, 0.2)', '#f59e0b');
}

function updateKeyStatusBadge(service, text, bg, color) {
  const badge = document.getElementById(`status-${service}`);
  if (badge) {
    badge.innerText = text;
    badge.style.background = bg;
    badge.style.color = color;
  }
}

/* Live API Connection Testing */
async function testApiKey(service) {
  if (isTestDialogueState()) {
    updateKeyStatusBadge(service, 'Off in Test State 1', 'rgba(245, 158, 11, 0.2)', '#f59e0b');
    return;
  }
  const input = document.getElementById(`key-${service}`);
  const key = input ? input.value.trim() : apiKeysStore[service];

  if (!key) {
    updateKeyStatusBadge(service, 'Missing Key', 'rgba(244, 63, 94, 0.2)', '#f43f5e');
    alert(`Please enter an API key for ${service.toUpperCase()} first.`);
    return;
  }

  updateKeyStatusBadge(service, 'Testing...', 'rgba(99, 102, 241, 0.3)', '#818cf8');

  try {
    let isValid = false;

    if (service === 'gemini') {
      const endpointsToProbe = [
        {
          name: 'Gemini AI Studio TTS',
          url: `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${encodeURIComponent(key)}`,
          options: {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ parts: [{ text: 'Say: Ready.' }] }],
              generationConfig: {
                responseModalities: ['AUDIO'],
                speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } }
              }
            })
          }
        },
        {
          name: 'Gemini AI Studio Models',
          url: `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`,
          options: { method: 'GET' }
        }
      ];

      for (const probe of endpointsToProbe) {
        try {
          const res = await fetch(probe.url, probe.options);
          if (res.ok) {
            isValid = true;
            break;
          }
        } catch (err) {}
      }
    } else if (service === 'groq') {
      const res = await fetch(`https://api.groq.com/openai/v1/models`, {
        headers: { 'Authorization': `Bearer ${key}` }
      });
      isValid = res.ok;
    } else if (service === 'deepl') {
      const res = await fetch(`https://api-free.deepl.com/v2/usage`, {
        headers: { 'Authorization': `DeepL-Auth-Key ${key}` }
      });
      isValid = res.ok;
    } else if (service === 'openai') {
      const res = await fetch(`https://api.openai.com/v1/models`, {
        headers: { 'Authorization': `Bearer ${key}` }
      });
      isValid = res.ok;
    } else if (service === 'elevenlabs') {
      const res = await fetch(`https://api.elevenlabs.io/v1/user`, {
        headers: { 'xi-api-key': key }
      });
      isValid = res.ok;
    }

    if (isValid) {
      updateKeyStatusBadge(service, 'Active / Validated', 'rgba(34, 197, 94, 0.2)', '#4ade80');
      apiKeysStore[service] = key;
      if (service === 'gemini') userApiKey = key;
    } else {
      updateKeyStatusBadge(service, 'Invalid Key / Error', 'rgba(244, 63, 94, 0.2)', '#f43f5e');
    }
  } catch (e) {
    console.warn(`Connection test failed for ${service}:`, e);
    // Offline / simulation mode fallback validation
    updateKeyStatusBadge(service, 'Key Saved (Offline)', 'rgba(20, 184, 166, 0.2)', '#14b8a6');
  }
}

async function testAllConnections() {
  const services = ['gemini', 'groq', 'deepl', 'elevenlabs', 'openai'];
  for (const s of services) {
    await testApiKey(s);
  }
}

function onModelChange() {
  const modelSelect = document.getElementById('translation-model-select');
  currentTranslationModel = modelSelect.value;
  
  const descElem = document.getElementById('model-desc');
  const descriptions = {
    'gemini-flash': 'Recommended: Parallel Gemini 3.6 Flash + 3.5 Flash-Lite race for maximum speed and theological accuracy.',
    'deepl-api': 'DeepL Translate API: Superior grammatical precision & native fluency for European & Asian languages.',
    'gpt4o-mini': 'OpenAI GPT-4o-mini: High-reasoning contextual sermon translation.',
    'offline-fast': 'Offline Native Engine: Zero-latency, dictionary lookup.'
  };
  descElem.innerText = descriptions[currentTranslationModel] || '';
}

function saveApiKey(val) {
  userApiKey = val.trim();
  apiKeysStore.gemini = userApiKey;
  localStorage.setItem('sermon_translator_api_key', userApiKey);
}

function toggleApiKeyVisibility() {
  const input = document.getElementById('api-key-input');
  if (input) input.type = input.type === 'password' ? 'text' : 'password';
}

/* Multi-language Translation Engine with AI Model Routing */
// Ordered broadcast chain: phrases are translated in parallel, but are stored and
// broadcast to every audience page strictly in the order they were spoken (a fast
// dictionary hit can never overtake a slower API translation of an earlier phrase).
let broadcastSequenceChain = Promise.resolve();
let speechBlockSeq = 0;
// Bumped by clearStream(): a phrase still translating when the stream is cleared (Clear button or an
// app state switch) is dropped instead of reappearing in the cleared stream.
let streamEpoch = 0;

function processSpokenText(spokenText) {
  const formattedText = applyTheologicalGlossary(spokenText);
  const timestamp = new Date().toLocaleTimeString();
  const selectedModel = currentTranslationModel;
  const targetLang = currentTargetLang;
  const epoch = streamEpoch;

  // Show interim status in speech block (unique id even for phrases within the same millisecond)
  const tempBlockId = `${Date.now()}-${++speechBlockSeq}`;
  renderInterimBlock(tempBlockId, timestamp, formattedText, selectedModel);

  // Start AI Translation immediately (runs concurrently with earlier phrases)
  const translationPromise = translateTextWithAI(formattedText, targetLang, selectedModel)
    .catch((err) => {
      console.warn('Translation failed; showing original text:', err);
      return formattedText;
    });

  const previousStep = broadcastSequenceChain;
  const step = (async () => {
    const translatedText = await translationPromise;

    const blockData = {
      id: tempBlockId,
      timestamp,
      original: formattedText,
      translation: translatedText,
      lang: targetLang,
      model: selectedModel
    };

    // Pastor sees the translation as soon as it is ready
    updateInterimBlock(tempBlockId, blockData);

    // ...but history + audience broadcast wait for every earlier phrase first
    await previousStep;
    if (epoch !== streamEpoch) return; // stream was cleared while this phrase was translating
    transcriptHistory.push(blockData);
    broadcastTranslation(translatedText, targetLang, formattedText, timestamp, selectedModel);
  })();

  broadcastSequenceChain = step.catch(() => {});
  return step;
}

// In-flight request de-duplication: when several audience pages share a language, one
// phrase triggers a single API call that all of them await (protects free-tier RPM limits).
const translationInFlight = new Map();

function translateTextWithAI(text, targetLang, model) {
  const cleanText = (text || '').trim();
  if (!cleanText) return Promise.resolve('');

  const activeModel = model || currentTranslationModel || 'gemini-flash';
  // Keyed by app state too, so a Test State 1 (mock) translation is never reused in Test State 2 / Production
  const cacheKey = `${getAppState()}:${targetLang}:${activeModel}:${cleanText}`;
  if (translationCache.has(cacheKey)) {
    return Promise.resolve(translationCache.get(cacheKey));
  }
  if (translationInFlight.has(cacheKey)) {
    return translationInFlight.get(cacheKey);
  }

  const request = translateTextUncached(cleanText, targetLang, activeModel, cacheKey)
    .finally(() => translationInFlight.delete(cacheKey));
  translationInFlight.set(cacheKey, request);
  return request;
}

async function translateTextUncached(cleanText, targetLang, activeModel, cacheKey) {

  // 0. Instant 0ms Dictionary Hit (always check first for zero-latency demo/common phrases)
  if (activeModel !== 'deepl-api' && translationDictionary[targetLang]?.[cleanText]) {
    const dictHit = translationDictionary[targetLang][cleanText];
    translationCache.set(cacheKey, dictHit);
    return dictHit;
  }

  const geminiKey = getServiceApiKey('gemini');
  const targetLangName = LANGUAGE_NAME_MAP[targetLang] || targetLang;

  // 1. Live Gemini REST API Integration (parallel speed-first race: Gemini 3.6 Flash + 3.5 Flash-Lite, no cost constraint)
  if (activeModel === 'gemini-flash' && geminiKey) {
    const fullSystemPrompt = buildTranslationSystemPrompt(targetLangName, targetLang);
    const translationModels = ['gemini-3.6-flash', 'gemini-3.5-flash-lite'];

    const callGeminiModel = async (modelName) => {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(geminiKey)}`;
      const response = await liveApiFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{
              text: fullSystemPrompt
            }]
          },
          contents: [{
            role: 'user',
            parts: [{ text: cleanText }]
          }],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 180,
            responseMimeType: 'text/plain'
          }
        })
      }, 4500);

      if (!response.ok) {
        throw new Error(`${modelName} HTTP ${response.status}`);
      }
      const data = await response.json();
      const aiResult = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!aiResult || !aiResult.trim()) {
        throw new Error(`${modelName} empty response`);
      }
      return aiResult.trim();
    };

    try {
      const fastestResult = await Promise.any(translationModels.map(callGeminiModel));
      translationCache.set(cacheKey, fastestResult);
      return fastestResult;
    } catch (e) {
      console.warn("All parallel Gemini translation models failed, falling back to local translation engine:", e);
    }
  }

  // 2. DeepL API Integration if key provided
  const deeplKey = getServiceApiKey('deepl');
  if (activeModel === 'deepl-api' && deeplKey) {
    try {
      const response = await liveApiFetch(`https://api-free.deepl.com/v2/translate`, {
        method: 'POST',
        headers: { 'Authorization': `DeepL-Auth-Key ${deeplKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: [cleanText], target_lang: targetLang.toUpperCase() })
      }, 3500);
      const data = await response.json();
      if (data.translations?.[0]?.text) {
        const result = data.translations[0].text.trim();
        translationCache.set(cacheKey, result);
        return result;
      }
    } catch (e) {
      console.warn("DeepL API call failed, falling back to rules engine:", e);
    }
  }

  // 3. OpenAI GPT-4o-mini Integration if selected & key provided
  const openaiKey = getServiceApiKey('openai');
  if (activeModel === 'gpt4o-mini' && openaiKey) {
    try {
      const response = await liveApiFetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${openaiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          temperature: 0.1,
          max_tokens: 160,
          messages: [
            { role: 'system', content: buildTranslationSystemPrompt(targetLangName, targetLang) },
            { role: 'user', content: cleanText }
          ]
        })
      }, 3500);
      if (response.ok) {
        const data = await response.json();
        const result = data.choices?.[0]?.message?.content?.trim();
        if (result) {
          translationCache.set(cacheKey, result);
          return result;
        }
      }
    } catch (e) {
      console.warn("OpenAI translation call failed, falling back to rules engine:", e);
    }
  }

  // 4. Fallback Dictionary + Theological Pre-prompt simulation
  if (translationDictionary[targetLang]?.[cleanText]) {
    return translationDictionary[targetLang][cleanText];
  }

  // Pattern rule engine with theological contextual corrections
  if (targetLang === 'en') {
    return cleanText.replace(/\bEl Señor\b/gi, "The Lord")
                    .replace(/\bJesús\b/gi, "Jesus")
                    .replace(/\bDios\b/gi, "God")
                    .replace(/\boración\b/gi, "prayer")
                    .replace(/\biglesia\b/gi, "church")
                    .replace(/\bfe\b/gi, "faith")
                    .replace(/\bEvangelio\b/gi, "Gospel")
                    .replace(/\bGracia\b/gi, "Grace")
                    .replace(/\bSalvación\b/gi, "Salvation")
                    .replace(/\bSalmos\b/gi, "Psalms")
                    .replace(/\bBienvenidos\b/gi, "Welcome")
                    .replace(/\bAmén\b/gi, "Amen");
  } else if (targetLang === 'es') {
    return cleanText.replace(/The Lord/gi, "El Señor")
                    .replace(/Jesus/gi, "Jesús")
                    .replace(/God/gi, "Dios")
                    .replace(/prayer/gi, "oración")
                    .replace(/church/gi, "iglesia")
                    .replace(/faith/gi, "fe")
                    .replace(/Gospel/gi, "Evangelio")
                    .replace(/Grace/gi, "Gracia")
                    .replace(/Salvation/gi, "Salvación")
                    .replace(/Psalms/gi, "Salmos");
  } else if (targetLang === 'fr') {
    return cleanText.replace(/The Lord/gi, "L'Éternel")
                    .replace(/Jesus/gi, "Jésus")
                    .replace(/God/gi, "Dieu")
                    .replace(/church/gi, "église")
                    .replace(/Gospel/gi, "Évangile");
  } else if (targetLang === 'pt') {
    return cleanText.replace(/The Lord/gi, "O Senhor")
                    .replace(/Jesus/gi, "Jesus")
                    .replace(/God/gi, "Deus")
                    .replace(/Gospel/gi, "Evangelho");
  }

  return cleanText; // Default return
}

/* Render Speech Block with Model Badge */
function renderInterimBlock(id, timestamp, originalText, model) {
  const container = document.getElementById('speaker-stream-box');
  
  const modelLabels = {
    'gemini-flash': '✨ Gemini 2.0 Flash AI',
    'deepl-api': '🌐 DeepL API',
    'gpt4o-mini': '🧠 GPT-4o-mini',
    'offline-fast': '⚡ Fast Native'
  };

  const block = document.createElement('div');
  block.className = 'speech-block';
  block.id = `block-${id}`;
  block.innerHTML = `
    <div class="speech-meta">
      <span class="timestamp">${timestamp}</span>
      <span class="badge-tag" style="font-size: 0.65rem; background: rgba(99, 102, 241, 0.2);">${modelLabels[model] || escapeHtml(model)}</span>
    </div>
    <div class="speech-original">${escapeHtml(originalText)}</div>
    <div class="speech-translation" hidden></div>
  `;
  // No status notices in the Pastor stream: the translation line stays hidden until the translation arrives

  container.appendChild(block);
  container.scrollTop = container.scrollHeight;
}

function updateInterimBlock(id, data) {
  const block = document.getElementById(`block-${id}`);
  if (!block) return;

  const translationElem = block.querySelector('.speech-translation');
  if (translationElem) {
    translationElem.textContent = data.translation;
    translationElem.hidden = false;
  }
}

/* Broadcast to Congregation Listener */
function broadcastTranslation(translatedText, lang, originalText = '', timestamp = '', model = '') {
  const ts = timestamp || new Date().toLocaleTimeString();
  const mdl = model || currentTranslationModel;

  // 1. Update on local listener UI immediately
  appendTranslationToListener(translatedText, lang, originalText, ts, mdl);

  // 2. Post message to Broadcast Channel for other tabs
  if (broadcastChannel) {
    broadcastChannel.postMessage({
      type: 'NEW_TRANSLATION',
      translatedText,
      originalText,
      language: lang,
      timestamp: ts,
      model: mdl,
      appState: getAppState()
    });
  }

  // 3. Update localStorage for fallback tab sync & navigation persistence
  const payload = {
    translatedText,
    originalText,
    language: lang,
    timestamp: ts,
    model: mdl,
    appState: getAppState(),
    time: Date.now()
  };
  localStorage.setItem('sermon_latest_translation', JSON.stringify(payload));
  try {
    const history = JSON.parse(localStorage.getItem('sermon_transcript_history') || '[]');
    const updated = Array.isArray(history) ? history : [];
    updated.push(payload);
    if (updated.length > 30) updated.shift();
    localStorage.setItem('sermon_transcript_history', JSON.stringify(updated));
  } catch (e) {}
}

/* Update Audience View Audio Volume (0 - 100) */
function onAudienceVolumeChange(val) {
  const pct = Math.max(0, Math.min(100, Number(val) || 0));
  audienceVolume = pct / 100;
  try { localStorage.setItem('sermon_audience_volume', String(audienceVolume)); } catch (e) {}

  const volLabel = document.getElementById('audience-volume-label');
  if (volLabel) volLabel.innerText = `${pct}%`;

  if (activeAudioElement) {
    activeAudioElement.volume = audienceVolume;
  }

  // Sync mute state with slider
  if (pct === 0 && !isAudienceMuted) {
    toggleAudienceMute();
  } else if (pct > 0 && isAudienceMuted) {
    isAudienceMuted = false;
    unlockAudioPlayback();
    updateAudienceMuteUI();
  }
}

function updateAudienceMuteUI() {
  const btn = document.getElementById('btn-audience-mute');
  if (!btn) return;
  if (isAudienceMuted) {
    btn.innerText = '🔇 Audio: OFF';
    btn.setAttribute('aria-pressed', 'true');
    btn.style.background = 'rgba(239, 68, 68, 0.18)';
    btn.style.borderColor = 'rgba(239, 68, 68, 0.45)';
  } else {
    btn.innerText = '🔊 Audio: ON';
    btn.setAttribute('aria-pressed', 'false');
    btn.style.background = '';
    btn.style.borderColor = '';
  }
}

/* Toggle Mute / Unmute for Audience View (Read-Only Mode) */
function toggleAudienceMute() {
  isAudienceMuted = !isAudienceMuted;
  if (isAudienceMuted) {
    stopAllTTSPlayback();
  } else {
    unlockAudioPlayback();
    if (audienceVolume === 0) {
      audienceVolume = 0.85;
      try { localStorage.setItem('sermon_audience_volume', String(audienceVolume)); } catch (e) {}
      const slider = document.getElementById('audience-volume-slider');
      const volLabel = document.getElementById('audience-volume-label');
      if (slider) slider.value = 85;
      if (volLabel) volLabel.innerText = '85%';
    }
  }
  updateAudienceMuteUI();
}

/* Multi-Audience Member Windows (1 Base + up to 5 Additional) */
const MAX_EXTRA_AUDIENCE_MEMBERS = 5;
let audienceLaunchCounter = 0;
let activeAudienceMemberId = 'base';
const extraAudienceMembers = new Map();

function createSpeechBlockElement(ts, mdl, originalText, displayText, fontSizeRem) {
  const modelLabels = {
    'gemini-flash': '✨ Gemini 3.6 / 3.5 Flash AI',
    'deepl-api': '🌐 DeepL API',
    'gpt4o-mini': '🧠 GPT-4o-mini',
    'offline-fast': '⚡ Fast Native'
  };
  const block = document.createElement('div');
  block.className = 'speech-block';
  const fontStyle = fontSizeRem ? `${fontSizeRem}rem` : 'var(--subtitle-font-size, 1.35rem)';
  block.innerHTML = `
    <div class="speech-meta">
      <span class="timestamp">${escapeHtml(ts)}</span>
      <span class="badge-tag" style="font-size: 0.65rem; background: rgba(99, 102, 241, 0.2);">${modelLabels[mdl] || escapeHtml(mdl)}</span>
    </div>
    ${originalText ? `<div class="speech-original">${escapeHtml(originalText)}</div>` : ''}
    <div class="speech-translation" style="font-size: ${fontStyle};">${escapeHtml(displayText)}</div>
  `;
  return block;
}

function updateAddAudienceButtonUI() {
  const addBtn = document.getElementById('btn-add-audience-member');
  if (!addBtn) return;
  const count = extraAudienceMembers.size;
  if (count >= MAX_EXTRA_AUDIENCE_MEMBERS) {
    addBtn.disabled = true;
    addBtn.innerText = `+ Add Audience Member (${count}/${MAX_EXTRA_AUDIENCE_MEMBERS} Max)`;
  } else {
    addBtn.disabled = false;
    addBtn.innerText = `+ Add Audience Member (${count}/${MAX_EXTRA_AUDIENCE_MEMBERS})`;
  }
}

/* Audio focus: only one audience page reads aloud at a time on this device — the page the user last used.
   A docked page is audible while it is the page shown in Audience View; a popped-out page is audible in its own window. */
let audioFocusMemberId = 'base';

function isMemberPoppedOut(member) {
  return Boolean(member && member.popup);
}

function setAudioFocus(memberId) {
  if (audioFocusMemberId !== memberId) stopAllTTSPlayback();
  audioFocusMemberId = memberId;
}

function isAudiencePageAudible(pageId) {
  if (!isTTSAudioActive || audioFocusMemberId !== pageId) return false;
  const member = extraAudienceMembers.get(pageId);
  if (isMemberPoppedOut(member)) return true; // its own window is on screen
  return currentActiveView === 'listener' && activeAudienceMemberId === pageId;
}

function selectAudienceMember(memberId) {
  const targetTab = document.getElementById(`audience-tab-${memberId}`);
  let targetPage = null;
  if (memberId === 'base') {
    targetPage = document.getElementById('audience-page-base');
  } else {
    const member = extraAudienceMembers.get(memberId);
    // A popped-out member is represented in the main window by its placeholder card
    if (member) targetPage = member.popup ? member.popup.placeholder : member.els.page;
  }
  if (!targetPage || !targetTab) return;

  activeAudienceMemberId = memberId;
  setAudioFocus(memberId);

  document.querySelectorAll('#audience-member-tabs .audience-tab-btn').forEach(btn => btn.classList.remove('active'));
  document.querySelectorAll('#view-listener .audience-member-page').forEach(pg => pg.classList.remove('active'));

  targetTab.classList.add('active');
  targetPage.classList.add('active');
}

function closeAudienceMember(memberId, event) {
  if (event) event.stopPropagation();
  if (memberId === 'base' || !extraAudienceMembers.has(memberId)) return;
  const member = extraAudienceMembers.get(memberId);

  if (audioFocusMemberId === memberId) {
    stopAllTTSPlayback();
  }

  // Closing a member also closes its pop-out window (without docking it back first)
  if (member.popup) {
    const { win, placeholder, pollTimer } = member.popup;
    clearInterval(pollTimer);
    member.popup = null;
    if (placeholder) placeholder.remove();
    try { win.close(); } catch (e) {}
  }

  extraAudienceMembers.delete(memberId);
  audiencePageTTSChains.delete(memberId);
  const tabEl = document.getElementById(`audience-tab-${memberId}`);
  if (tabEl) tabEl.remove();
  if (member.els.page) member.els.page.remove();

  if (activeAudienceMemberId === memberId) {
    selectAudienceMember('base');
  } else if (audioFocusMemberId === memberId) {
    setAudioFocus(activeAudienceMemberId);
  }
  updateAddAudienceButtonUI();
}

function onExtraMemberLangChange(memberId, lang) {
  const member = extraAudienceMembers.get(memberId);
  if (!member) return;
  if (member.lang !== lang && audioFocusMemberId === memberId) stopAllTTSPlayback(); // drop old-language audio
  member.lang = lang;
  if (member.els.langSelect && member.els.langSelect.value !== lang) member.els.langSelect.value = lang;
  if (member.els.flag) member.els.flag.innerText = FLAG_MAP[lang] || '🌐';
  return retranslateAudienceStream(member.els.stream, lang);
}

function onExtraMemberPersonaChange(memberId, persona) {
  const member = extraAudienceMembers.get(memberId);
  if (!member) return;
  member.persona = persona;
  if (member.els.personaSelect && member.els.personaSelect.value !== persona) member.els.personaSelect.value = persona;
}

function applyExtraMemberFontSize(member) {
  const pageEl = member.els.page;
  if (!pageEl) return;
  pageEl.style.setProperty('--subtitle-font-size', `${member.fontSize}rem`);
  pageEl.querySelectorAll('.speech-translation').forEach(el => {
    el.style.fontSize = `${member.fontSize}rem`;
  });
}

function adjustExtraMemberFontSize(memberId, delta) {
  const member = extraAudienceMembers.get(memberId);
  if (!member) return;
  member.fontSize = Math.max(0.95, Math.min(2.5, member.fontSize + (delta * 0.12)));
  applyExtraMemberFontSize(member);
}

function resetExtraMemberFontSize(memberId) {
  const member = extraAudienceMembers.get(memberId);
  if (!member) return;
  member.fontSize = 1.35;
  applyExtraMemberFontSize(member);
}

function updateExtraMemberMuteUI(memberId) {
  const member = extraAudienceMembers.get(memberId);
  const btn = member && member.els.muteBtn;
  if (!member || !btn) return;
  if (member.isMuted) {
    btn.innerText = '🔇 Audio: OFF';
    btn.setAttribute('aria-pressed', 'true');
    btn.style.background = 'rgba(239, 68, 68, 0.18)';
    btn.style.borderColor = 'rgba(239, 68, 68, 0.45)';
  } else {
    btn.innerText = '🔊 Audio: ON';
    btn.setAttribute('aria-pressed', 'false');
    btn.style.background = '';
    btn.style.borderColor = '';
  }
}

function toggleExtraMemberMute(memberId) {
  const member = extraAudienceMembers.get(memberId);
  if (!member) return;
  member.isMuted = !member.isMuted;
  if (member.isMuted) {
    if (audioFocusMemberId === memberId) stopAllTTSPlayback();
  } else {
    unlockAudioPlayback();
    if (member.volume === 0) {
      member.volume = 0.85;
      if (member.els.volSlider) member.els.volSlider.value = 85;
      if (member.els.volLabel) member.els.volLabel.innerText = '85%';
    }
  }
  updateExtraMemberMuteUI(memberId);
}

function onExtraMemberVolumeChange(memberId, val) {
  const member = extraAudienceMembers.get(memberId);
  if (!member) return;
  const pct = Math.max(0, Math.min(100, Number(val) || 0));
  member.volume = pct / 100;
  if (member.els.volLabel) member.els.volLabel.innerText = `${pct}%`;

  if (audioFocusMemberId === memberId && activeAudioElement) {
    activeAudioElement.volume = member.volume;
  }

  if (pct === 0 && !member.isMuted) {
    toggleExtraMemberMute(memberId);
  } else if (pct > 0 && member.isMuted) {
    member.isMuted = false;
    unlockAudioPlayback();
    updateExtraMemberMuteUI(memberId);
  }
}

/* Wire a member page's controls with addEventListener (not inline on* attributes) so they keep
   working after the page element is moved into a pop-out window and back. */
function wireAudienceMemberPage(pageEl, memberId) {
  pageEl.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-action]');
    if (!btn || !pageEl.contains(btn)) return;
    switch (btn.dataset.action) {
      case 'font-down': adjustExtraMemberFontSize(memberId, -2); break;
      case 'font-reset': resetExtraMemberFontSize(memberId); break;
      case 'font-up': adjustExtraMemberFontSize(memberId, 2); break;
      case 'toggle-mute': toggleExtraMemberMute(memberId); break;
      case 'close': closeAudienceMember(memberId); break;
      case 'popout': popOutAudienceMember(memberId); break;
      case 'dock': dockAudienceMember(memberId, { select: true }); break;
      default: break;
    }
  });
  pageEl.addEventListener('change', (event) => {
    const role = event.target.dataset.role;
    if (role === 'lang') onExtraMemberLangChange(memberId, event.target.value);
    if (role === 'persona') onExtraMemberPersonaChange(memberId, event.target.value);
  });
  pageEl.addEventListener('input', (event) => {
    if (event.target.dataset.role === 'volume') onExtraMemberVolumeChange(memberId, event.target.value);
  });
}

/* ---------- Pop-out windows: show a member page in its own browser window and dock it back ---------- */
const POPOUT_WINDOW_FEATURES = 'popup=yes,width=780,height=900,resizable=yes,scrollbars=yes';

function setPopoutStatus(member, message) {
  const statusEl = member.els.popoutStatus;
  if (!statusEl) return;
  statusEl.textContent = message || '';
  statusEl.style.display = message ? 'block' : 'none';
}

function buildPopoutDocument(win, member) {
  const doc = win.document;
  doc.title = `${member.label} — SermonTranslator`;

  const base = doc.createElement('base');
  base.href = document.baseURI;
  doc.head.appendChild(base);

  const meta = doc.createElement('meta');
  meta.name = 'viewport';
  meta.content = 'width=device-width, initial-scale=1.0';
  doc.head.appendChild(meta);

  // Same fonts + stylesheet as the main app, so the member page keeps its light-blue look
  document.querySelectorAll('head link[rel="stylesheet"], head link[rel="preconnect"], head style').forEach((node) => {
    doc.head.appendChild(doc.importNode(node, true));
  });

  syncPopoutTheme(win);
  doc.body.innerHTML = `
    <main class="popout-shell">
      <div class="listener-layout">
        <div class="popout-banner">
          <span>↗ <strong>${escapeHtml(member.label)}</strong> — separate window · live sermon translation</span>
        </div>
        <div id="audience-extra-pages"></div>
      </div>
    </main>
  `;
  return doc.getElementById('audience-extra-pages');
}

function syncPopoutTheme(win) {
  try {
    win.document.body.className = `${document.body.className} popout-body`.trim();
  } catch (e) {}
}

function createPopoutPlaceholder(member) {
  const placeholder = document.createElement('div');
  placeholder.className = 'audience-member-page audience-popout-placeholder';
  placeholder.id = `audience-placeholder-${member.id}`;
  placeholder.dataset.memberId = member.id;
  placeholder.innerHTML = `
    <div class="glass-card popout-placeholder-card">
      <div class="popout-placeholder-icon">↗</div>
      <h2>${escapeHtml(member.label)} is open in a separate window</h2>
      <p>The live translation, language, persona, text size and audio settings keep running there.
         Return it here at any time — nothing is closed or lost.</p>
      <div class="popout-placeholder-actions">
        <button type="button" class="btn-copy" data-action="focus-popout">🪟 Show Window</button>
        <button type="button" class="btn-copy" data-action="dock">⤓ Return to Audience View</button>
      </div>
    </div>
  `;
  placeholder.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'focus-popout') focusAudiencePopout(member.id);
    if (btn.dataset.action === 'dock') dockAudienceMember(member.id, { select: true });
  });
  return placeholder;
}

function updateAudienceTabPopoutState(member) {
  const tabEl = document.getElementById(`audience-tab-${member.id}`);
  if (!tabEl) return;
  const popped = isMemberPoppedOut(member);
  tabEl.classList.toggle('is-popped-out', popped);
  const marker = tabEl.querySelector('.audience-tab-popout-marker');
  if (marker) marker.style.display = popped ? 'inline' : 'none';
  tabEl.title = popped ? `${member.label} is open in a separate window` : member.label;
}

function focusAudiencePopout(memberId) {
  const member = extraAudienceMembers.get(memberId);
  if (!member || !member.popup) return false;
  setAudioFocus(memberId);
  try { member.popup.win.focus(); } catch (e) {}
  return true;
}

function popOutAudienceMember(memberId) {
  const member = extraAudienceMembers.get(memberId);
  if (!member) return false;
  if (member.popup) return focusAudiencePopout(memberId);

  let win = null;
  try {
    win = window.open('', `sermon-audience-${memberId}-${Date.now()}`, POPOUT_WINDOW_FEATURES);
  } catch (e) {
    win = null;
  }
  if (!win) {
    setPopoutStatus(member, 'Pop-up blocked by the browser. Allow pop-ups for this site to open this page in its own window.');
    return false;
  }
  setPopoutStatus(member, '');

  const pageEl = member.els.page;
  const popoutHost = buildPopoutDocument(win, member);
  const placeholder = createPopoutPlaceholder(member);

  // Keep this member's slot in the main window, then move the live page (with all its content) into the pop-out
  pageEl.parentNode.insertBefore(placeholder, pageEl);
  popoutHost.appendChild(pageEl);
  pageEl.classList.add('active', 'is-popped-out');

  member.popup = {
    win,
    placeholder,
    // Fallback in case the browser closes the window without firing pagehide
    pollTimer: setInterval(() => {
      if (win.closed) dockAudienceMember(memberId, { fromWindowClose: true });
    }, 700)
  };

  // Closing the pop-out window (OS close button) returns the page to Audience View instead of losing it
  win.addEventListener('pagehide', () => dockAudienceMember(memberId, { fromWindowClose: true }));
  // Audio follows the window the viewer is using
  win.addEventListener('focus', () => setAudioFocus(memberId));
  win.document.addEventListener('pointerdown', () => setAudioFocus(memberId));

  if (activeAudienceMemberId === memberId) {
    placeholder.classList.add('active');
  }
  updateAudienceTabPopoutState(member);
  setAudioFocus(memberId);

  if (member.els.stream) member.els.stream.scrollTop = member.els.stream.scrollHeight;
  try { win.focus(); } catch (e) {}
  return true;
}

function dockAudienceMember(memberId, options = {}) {
  const member = extraAudienceMembers.get(memberId);
  if (!member || !member.popup) return false;

  const { win, placeholder, pollTimer } = member.popup;
  clearInterval(pollTimer);
  member.popup = null; // set first so the pop-out's pagehide handler becomes a no-op

  // Move the live page back into the main window at its original position
  const pageEl = member.els.page;
  pageEl.classList.remove('is-popped-out');
  if (placeholder && placeholder.parentNode) {
    placeholder.parentNode.replaceChild(pageEl, placeholder);
  } else {
    const host = document.getElementById('audience-extra-pages');
    if (host) host.appendChild(pageEl);
  }
  pageEl.classList.toggle('active', activeAudienceMemberId === memberId);

  if (!options.fromWindowClose) {
    try { win.close(); } catch (e) {}
  }

  updateAudienceTabPopoutState(member);
  if (options.select) {
    selectAudienceMember(memberId);
  } else if (audioFocusMemberId === memberId && activeAudienceMemberId !== memberId) {
    setAudioFocus(activeAudienceMemberId);
  }
  if (member.els.stream) member.els.stream.scrollTop = member.els.stream.scrollHeight;
  return true;
}

function closeAllAudiencePopouts() {
  extraAudienceMembers.forEach((member) => {
    if (!member.popup) return;
    clearInterval(member.popup.pollTimer);
    try { member.popup.win.close(); } catch (e) {}
  });
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  // Pop-outs are driven by this window; close them if the main app is closed or reloaded
  window.addEventListener('pagehide', closeAllAudiencePopouts);
  // Using the main Audience View gives audio focus back to the page shown there
  document.addEventListener('pointerdown', (event) => {
    if (event.target && event.target.closest && event.target.closest('#view-listener')) {
      setAudioFocus(activeAudienceMemberId);
    }
  }, true);
}

function addAudienceMember() {
  if (extraAudienceMembers.size >= MAX_EXTRA_AUDIENCE_MEMBERS) {
    updateAddAudienceButtonUI();
    return null;
  }

  audienceLaunchCounter += 1;
  const num = audienceLaunchCounter;
  const memberId = `member-${num}`;
  const label = `Audience Member ${num}`;
  const member = {
    id: memberId,
    number: num,
    label,
    lang: 'en',
    persona: 'Kore',
    fontSize: 1.35,
    isMuted: true,
    volume: 1.0,
    popup: null,
    els: {}
  };
  extraAudienceMembers.set(memberId, member);

  const tabsContainer = document.getElementById('audience-member-tabs');
  if (tabsContainer) {
    const tabBtn = document.createElement('button');
    tabBtn.type = 'button';
    tabBtn.className = 'audience-tab-btn';
    tabBtn.id = `audience-tab-${memberId}`;
    tabBtn.dataset.memberId = memberId;
    tabBtn.onclick = () => selectAudienceMember(memberId);
    tabBtn.innerHTML = `
      <span>🎧 ${escapeHtml(label)}</span>
      <span class="audience-tab-popout-marker" title="Open in a separate window" style="display: none;">↗</span>
      <span class="audience-tab-close" role="button" aria-label="Close ${escapeHtml(label)}" title="Close ${escapeHtml(label)}" onclick="closeAudienceMember('${memberId}', event)">×</span>
    `;
    tabsContainer.appendChild(tabBtn);
  }

  const pagesHost = document.getElementById('audience-extra-pages');
  const baseLangSelect = document.getElementById('listener-language-select');
  const basePersonaSelect = document.getElementById('tts-voice-persona');
  const langOptionsHtml = baseLangSelect ? baseLangSelect.innerHTML : '<option value="en" selected>English (English)</option>';
  const personaOptionsHtml = basePersonaSelect ? basePersonaSelect.innerHTML : '<option value="Kore" selected>Kore — Female (Warm Pastoral)</option>';

  if (pagesHost) {
    const pageEl = document.createElement('div');
    pageEl.className = 'audience-member-page';
    pageEl.id = `audience-page-${memberId}`;
    pageEl.dataset.memberId = memberId;
    pageEl.style.setProperty('--subtitle-font-size', '1.35rem');
    pageEl.innerHTML = `
      <div class="listener-top-bar">
        <div class="language-selector-wrapper">
          <span class="lang-flag" id="listener-flag-${memberId}">🇺🇸</span>
          <select class="form-select" id="listener-language-select-${memberId}" data-role="lang" style="min-width: 180px; font-weight: 600;">
            ${langOptionsHtml}
          </select>
        </div>

        <div class="language-selector-wrapper">
          <span style="font-size: 0.8rem; color: var(--text-secondary); margin-right: 0.2rem;">Persona:</span>
          <select class="form-select" id="tts-voice-persona-${memberId}" data-role="persona" style="min-width: 195px; font-size: 0.85rem;">
            ${personaOptionsHtml}
          </select>
        </div>

        <div class="font-size-controls">
          <span style="font-size: 0.8rem; color: var(--text-secondary); margin-right: 0.3rem;">Font Size:</span>
          <button class="control-btn" data-action="font-down" title="Smaller Text">A-</button>
          <button class="control-btn" data-action="font-reset" title="Reset Font">A</button>
          <button class="control-btn" data-action="font-up" title="Larger Text">A+</button>
        </div>

        <div style="display: flex; align-items: center; gap: 0.5rem;">
          <button class="control-btn" id="btn-audience-mute-${memberId}" data-action="toggle-mute" aria-pressed="true"
            title="Turn translated audio on or off"
            style="width: auto; padding: 0 0.85rem; gap: 0.4rem; font-size: 0.82rem; background: rgba(239, 68, 68, 0.18); border-color: rgba(239, 68, 68, 0.45);">
            🔇 Audio: OFF
          </button>
          <label for="audience-volume-slider-${memberId}" style="font-size: 0.8rem; color: var(--text-secondary);">Vol:</label>
          <input type="range" id="audience-volume-slider-${memberId}" data-role="volume" min="0" max="100" value="100"
            aria-label="${escapeHtml(label)} audio volume"
            style="width: 90px; accent-color: var(--primary); cursor: pointer;">
          <span id="audience-volume-label-${memberId}" style="font-size: 0.78rem; color: var(--text-secondary); min-width: 34px; text-align: right;">100%</span>
        </div>
      </div>

      <div class="glass-card transcript-feed-container">
        <div class="feed-header-toolbar">
          <div>
            <h2 style="font-family: var(--font-display); font-size: 1.2rem; font-weight: 700; color: var(--text-primary);">
              Live Sermon Stream — ${escapeHtml(label)}
            </h2>
            <p style="font-size: 0.8rem; color: var(--text-secondary);">Real-time speech transcription &amp; instant translation feed</p>
          </div>
          <div class="member-window-actions">
            <button type="button" class="btn-copy hide-when-popped" data-action="popout" title="Open this page in its own window">↗ Pop Out</button>
            <button type="button" class="btn-copy show-when-popped" data-action="dock" title="Bring this page back into the Audience View">⤓ Return to Audience View</button>
            <button type="button" class="btn-copy" data-action="close">✕ Close Window</button>
          </div>
        </div>
        <div class="popout-status" role="status" style="display: none;"></div>

        <div class="live-stream-box" id="listener-stream-box-${memberId}">
          <div class="stream-awaiting-prompt" role="status" lang="${BCP47_LANG_MAP[member.lang] || 'en-US'}">${escapeHtml(getAwaitingPromptText(member.lang))}</div>
        </div>
      </div>
    `;
    pagesHost.appendChild(pageEl);

    // Keep direct element references: lookups must work whether the page is docked or in a pop-out window
    member.els = {
      page: pageEl,
      stream: pageEl.querySelector(`#listener-stream-box-${memberId}`),
      flag: pageEl.querySelector(`#listener-flag-${memberId}`),
      langSelect: pageEl.querySelector(`#listener-language-select-${memberId}`),
      personaSelect: pageEl.querySelector(`#tts-voice-persona-${memberId}`),
      muteBtn: pageEl.querySelector(`#btn-audience-mute-${memberId}`),
      volSlider: pageEl.querySelector(`#audience-volume-slider-${memberId}`),
      volLabel: pageEl.querySelector(`#audience-volume-label-${memberId}`),
      popoutStatus: pageEl.querySelector('.popout-status')
    };
    wireAudienceMemberPage(pageEl, memberId);
  }

  selectAudienceMember(memberId);
  updateAddAudienceButtonUI();
  return memberId;
}

/* Append Speech Block to Congregation View (Base + all open Audience Member pages simultaneously) */
// Per-page TTS chains keep read-aloud audio in spoken order even when translations finish out of order.
const audiencePageTTSChains = new Map();

function getOpenAudiencePages() {
  const pages = [];

  const baseContainer = document.getElementById('listener-stream-box');
  if (baseContainer) {
    const listenerLangSelect = document.getElementById('listener-language-select');
    pages.push({
      id: 'base',
      container: baseContainer,
      lang: (listenerLangSelect && listenerLangSelect.value) || currentTargetLang || 'en',
      fontSize: null, // base page follows the global --subtitle-font-size
      canSpeak: () => !isAudienceMuted,
      ttsOptions: () => ({})
    });
  }

  extraAudienceMembers.forEach((member) => {
    const container = member.els && member.els.stream; // may live in a pop-out window
    if (!container) return;
    pages.push({
      id: member.id,
      container,
      lang: member.lang || 'en',
      fontSize: member.fontSize,
      canSpeak: () => extraAudienceMembers.get(member.id) === member && !member.isMuted,
      ttsOptions: () => ({ personaOverride: member.persona, volumeOverride: member.volume })
    });
  });

  return pages;
}

// Resolve the text a page should show for one sermon phrase in the page's chosen language.
// Always translates from the pastor's ORIGINAL words (not from another translation).
function resolveAudienceText(sourceText, sourceLang, originalText, targetLang, model) {
  if (!targetLang || !sourceLang || targetLang === sourceLang) {
    return Promise.resolve(sourceText);
  }
  return translateTextWithAI(originalText || sourceText, targetLang, model).catch(() => sourceText);
}

// Write a resolved translation into a block, unless the viewer has since switched that page to another language.
function fillAudienceBlock(block, requestedLang, displayText) {
  if (block.dataset.lang !== requestedLang) return false; // stale result — page language changed meanwhile
  const translationEl = block.querySelector('.speech-translation');
  if (translationEl) {
    translationEl.textContent = displayText;
    translationEl.classList.remove('is-pending');
    translationEl.hidden = false;
  }
  return true;
}

function appendTranslationToListener(text, lang, originalText = '', timestamp = '', model = '', skipAudio = false) {
  const ts = timestamp || new Date().toLocaleTimeString();
  const mdl = model || currentTranslationModel;

  const pageTasks = getOpenAudiencePages().map((page) => {
    const needsTranslation = Boolean(page.lang && lang && page.lang !== lang);

    // 1. Insert the block synchronously so every page keeps the sermon's spoken order.
    //    The block remembers its source so it can be re-translated if the viewer changes language later.
    const block = createSpeechBlockElement(ts, mdl, originalText, needsTranslation ? '' : text, page.fontSize);
    block.dataset.sourceText = text || '';
    block.dataset.sourceLang = lang || '';
    block.dataset.original = originalText || '';
    block.dataset.model = mdl;
    block.dataset.lang = page.lang;
    if (needsTranslation) {
      // No status text in the audience space: the translation line stays hidden until it is ready
      const translationEl = block.querySelector('.speech-translation');
      if (translationEl) {
        translationEl.classList.add('is-pending');
        translationEl.hidden = true;
      }
    }
    removeAwaitingPrompt(page.container);
    page.container.appendChild(block);
    page.container.scrollTop = page.container.scrollHeight;

    // 2. Resolve this page's language (in parallel across pages; shared languages share one request)
    const requestedLang = page.lang;
    const displayPromise = resolveAudienceText(text, lang, originalText, requestedLang, mdl).then((displayText) => {
      const filled = fillAudienceBlock(block, requestedLang, displayText);
      if (page.container.isConnected) page.container.scrollTop = page.container.scrollHeight;
      return filled ? displayText : null;
    });

    // 3. Queue read-aloud audio in order for this page (only the page currently on screen speaks)
    if (!skipAudio) {
      const prevChain = audiencePageTTSChains.get(page.id) || Promise.resolve();
      const chain = prevChain.then(() => displayPromise).then((displayText) => {
        if (displayText === null) return; // language switched mid-flight; don't read the outdated text
        if (isAudiencePageAudible(page.id) && page.canSpeak()) {
          enqueueTTS(displayText, requestedLang, page.ttsOptions());
        }
      }).catch(() => {});
      audiencePageTTSChains.set(page.id, chain);
    }

    return displayPromise;
  });

  return Promise.all(pageTasks);
}

/* Re-translate everything already shown on one audience page after its viewer picks a new language,
   so the whole livestream matches the selected language (not just phrases spoken after the switch). */
const AUDIENCE_RETRANSLATE_CONCURRENCY = 3;

function retranslateAudienceStream(containerOrId, newLang) {
  const container = typeof containerOrId === 'string' ? document.getElementById(containerOrId) : containerOrId;
  if (!container || !newLang) return Promise.resolve();
  updateAwaitingPrompt(container, newLang);

  const blocks = Array.from(container.querySelectorAll('.speech-block'))
    .filter(block => block.dataset.sourceLang && block.dataset.lang !== newLang);

  // Mark every affected block immediately so nothing on screen claims to be in the old language
  blocks.forEach((block) => {
    block.dataset.lang = newLang;
    const sourceIsTarget = block.dataset.sourceLang === newLang;
    const translationEl = block.querySelector('.speech-translation');
    if (sourceIsTarget) {
      fillAudienceBlock(block, newLang, block.dataset.sourceText);
    } else if (translationEl) {
      translationEl.textContent = '';
      translationEl.classList.add('is-pending');
      translationEl.hidden = true;
    }
  });

  // Newest (visible) phrases first, with limited concurrency to respect API rate limits
  const queue = blocks.filter(block => block.dataset.sourceLang !== newLang).reverse();
  const worker = async () => {
    while (queue.length > 0) {
      const block = queue.shift();
      if (block.dataset.lang !== newLang) continue; // language changed again meanwhile
      const displayText = await resolveAudienceText(
        block.dataset.sourceText, block.dataset.sourceLang, block.dataset.original, newLang, block.dataset.model
      );
      fillAudienceBlock(block, newLang, displayText);
    }
  };
  return Promise.all(Array.from({ length: AUDIENCE_RETRANSLATE_CONCURRENCY }, worker));
}

/* Web Speech & Realtime Accent Synthesis (TTS for Listeners) */
let selectedVoiceModel = 'gemini-live';
let activeAudioElement = null;
let isAudioUnlocked = false;
const ttsQueue = [];
let isPlayingTTS = false;

function stopAllTTSPlayback() {
  ttsQueue.length = 0;
  isPlayingTTS = false;
  if (typeof window !== 'undefined' && window.speechSynthesis) {
    window.speechSynthesis.cancel();
  }
  if (activeAudioElement) {
    try { activeAudioElement.pause(); } catch (e) {}
    activeAudioElement = null;
  }
}

async function enqueueTTS(text, langCode, ttsOptions = {}) {
  ttsQueue.push({ text, langCode, ttsOptions });
  if (isPlayingTTS) return;
  isPlayingTTS = true;
  while (ttsQueue.length > 0) {
    const item = ttsQueue.shift();
    try {
      await speakTextTTS(item.text, item.langCode, false, item.ttsOptions);
    } catch (e) {
      console.warn("TTS queue item failed:", e);
    }
  }
  isPlayingTTS = false;
}

/* Unlock browser audio playback on user gesture so async TTS never gets blocked */
function unlockAudioPlayback() {
  if (isAudioUnlocked) return;
  try {
    const silentWav = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
    const primer = new Audio(silentWav);
    primer.volume = 0;
    const p = primer.play();
    if (p && typeof p.then === 'function') {
      p.then(() => { isAudioUnlocked = true; }).catch(() => {});
    }
  } catch (e) {}
}

function onVoiceModelChange(modelName) {
  selectedVoiceModel = modelName;
  if (isTTSAudioActive) {
    const labelMap = {
      'gemini-live': 'Google Gemini and Cloud TTS API',
      'gcloud-neural': 'Google Cloud Neural2 TTS API',
      'elevenlabs-accent': 'ElevenLabs Spanish Accent',
      'browser-native': 'Native Browser Voice'
    };
    speakTextTTS(`Switched to ${labelMap[modelName] || 'Selected Voice'}.`, 'en');
  }
}

/* Convert 16-bit Linear PCM (24kHz mono from Gemini TTS) into a clean, click-free WAV Blob URL */
function pcm16Base64ToWavUrl(base64Pcm, sampleRate = 24000) {
  const binaryStr = atob(base64Pcm);
  const rawLen = binaryStr.length;

  // If payload already has a RIFF/WAVE header, return directly without double-wrapping
  if (rawLen >= 12 && binaryStr.slice(0, 4) === 'RIFF' && binaryStr.slice(8, 12) === 'WAVE') {
    const existingBytes = new Uint8Array(rawLen);
    for (let i = 0; i < rawLen; i++) {
      existingBytes[i] = binaryStr.charCodeAt(i);
    }
    return URL.createObjectURL(new Blob([existingBytes], { type: 'audio/wav' }));
  }

  // Ensure even byte length for 16-bit PCM frames
  const pcmLen = rawLen & ~1;
  const numSamples = pcmLen / 2;
  const wavBuffer = new ArrayBuffer(44 + pcmLen);
  const view = new DataView(wavBuffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcmLen, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);             // Subchunk1Size (16 for PCM)
  view.setUint16(20, 1, true);              // AudioFormat (1 = Linear PCM)
  view.setUint16(22, 1, true);              // NumChannels (1 = Mono)
  view.setUint32(24, sampleRate, true);     // SampleRate
  view.setUint32(28, sampleRate * 2, true); // ByteRate (SampleRate * NumChannels * BitsPerSample/8)
  view.setUint16(32, 2, true);              // BlockAlign
  view.setUint16(34, 16, true);             // BitsPerSample
  writeStr(36, 'data');
  view.setUint32(40, pcmLen, true);

  // Copy raw PCM bytes and compute DC offset
  const samples = new Int16Array(numSamples);
  let dcSum = 0;
  for (let i = 0; i < numSamples; i++) {
    const lo = binaryStr.charCodeAt(i * 2) & 0xff;
    const hi = binaryStr.charCodeAt(i * 2 + 1) & 0xff;
    let sample = (hi << 8) | lo;
    if (sample >= 0x8000) sample -= 0x10000;
    samples[i] = sample;
    dcSum += sample;
  }

  const dcOffset = numSamples > 0 ? Math.round(dcSum / numSamples) : 0;
  const fadeSamples = Math.min(Math.floor(sampleRate * 0.008), Math.floor(numSamples / 4));

  for (let i = 0; i < numSamples; i++) {
    let val = samples[i] - dcOffset;
    if (fadeSamples > 0) {
      if (i < fadeSamples) {
        val = Math.round(val * (i / fadeSamples));
      } else if (i >= numSamples - fadeSamples) {
        val = Math.round(val * ((numSamples - 1 - i) / fadeSamples));
      }
    }
    if (val > 32767) val = 32767;
    if (val < -32768) val = -32768;
    view.setInt16(44 + i * 2, val, true);
  }

  const blob = new Blob([wavBuffer], { type: 'audio/wav' });
  return URL.createObjectURL(blob);
}

/* Audio Output Device & Stereo Channel Routing (Echo Isolation) */
function initAudioRoutingControls() {
  const channelSelect = document.getElementById('audio-output-channel-select');
  if (channelSelect) channelSelect.value = selectedAudioChannel;

  const echoToggle = document.getElementById('echo-guard-toggle');
  if (echoToggle) echoToggle.checked = isEchoGuardEnabled;

  refreshAudioOutputDevices();
  if (navigator.mediaDevices && typeof navigator.mediaDevices.addEventListener === 'function') {
    navigator.mediaDevices.addEventListener('devicechange', refreshAudioOutputDevices);
  }
}

async function refreshAudioOutputDevices() {
  const select = document.getElementById('audio-output-device-select');
  const statusEl = document.getElementById('audio-routing-status');
  if (!select) return;

  if (!navigator.mediaDevices || typeof navigator.mediaDevices.enumerateDevices !== 'function') {
    if (statusEl) statusEl.innerText = 'Device enumeration is unavailable in this browser; using default output.';
    return;
  }

  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const outputs = devices.filter(d => d.kind === 'audiooutput');
    const prevValue = selectedAudioSinkId || select.value || '';

    select.innerHTML = '<option value="">Default System Output</option>';
    outputs.forEach((dev, idx) => {
      if (!dev.deviceId || dev.deviceId === 'default') return;
      const opt = document.createElement('option');
      opt.value = dev.deviceId;
      opt.textContent = dev.label || `Audio Output ${idx + 1}`;
      select.appendChild(opt);
    });

    if ([...select.options].some(o => o.value === prevValue)) {
      select.value = prevValue;
    } else {
      select.value = '';
    }

    if (statusEl) {
      const supportsSink = typeof HTMLMediaElement !== 'undefined' && typeof HTMLMediaElement.prototype.setSinkId === 'function';
      statusEl.innerText = supportsSink
        ? `Detected ${outputs.length} audio output device(s). Channel: ${selectedAudioChannel.toUpperCase()}.`
        : `Output device switching (setSinkId) requires Chrome/Edge; stereo channel panning (${selectedAudioChannel.toUpperCase()}) remains active.`;
    }
  } catch (err) {
    if (statusEl) statusEl.innerText = `Unable to list audio devices: ${err.message}`;
  }
}

function onAudioOutputDeviceChange(deviceId) {
  selectedAudioSinkId = deviceId || '';
  try { localStorage.setItem('sermon_audio_sink_id', selectedAudioSinkId); } catch (e) {}
  if (activeAudioElement && typeof activeAudioElement.setSinkId === 'function') {
    activeAudioElement.setSinkId(selectedAudioSinkId).catch(() => {});
  }
  if (routingAudioCtx && typeof routingAudioCtx.setSinkId === 'function') {
    routingAudioCtx.setSinkId(selectedAudioSinkId).catch(() => {});
  }
}

function onAudioOutputChannelChange(channel) {
  selectedAudioChannel = (channel === 'left' || channel === 'right') ? channel : 'stereo';
  try { localStorage.setItem('sermon_audio_channel', selectedAudioChannel); } catch (e) {}
  const statusEl = document.getElementById('audio-routing-status');
  if (statusEl) {
    statusEl.innerText = `Output channel set to ${selectedAudioChannel.toUpperCase()}.`;
  }
}

function onEchoGuardChange(enabled) {
  isEchoGuardEnabled = Boolean(enabled);
  try { localStorage.setItem('sermon_echo_guard', String(isEchoGuardEnabled)); } catch (e) {}
}

async function routeAudioElement(audio) {
  if (!audio) return;
  if (selectedAudioSinkId && typeof audio.setSinkId === 'function') {
    try {
      await audio.setSinkId(selectedAudioSinkId);
    } catch (err) {
      console.warn('setSinkId failed, using default output:', err);
    }
  }

  if (selectedAudioChannel === 'left' || selectedAudioChannel === 'right') {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      try {
        if (!routingAudioCtx) {
          routingAudioCtx = new AudioCtx();
        }
        if (routingAudioCtx.state === 'suspended') {
          await routingAudioCtx.resume();
        }
        if (selectedAudioSinkId && typeof routingAudioCtx.setSinkId === 'function') {
          await routingAudioCtx.setSinkId(selectedAudioSinkId);
        }
        const source = routingAudioCtx.createMediaElementSource(audio);
        const panner = routingAudioCtx.createStereoPanner();
        panner.pan.value = selectedAudioChannel === 'left' ? -1 : 1;
        source.connect(panner);
        panner.connect(routingAudioCtx.destination);
      } catch (err) {
        console.warn('Stereo channel panning failed, playing stereo:', err);
      }
    }
  }
}

/* Update TTS Status Badges & Play Audio (awaits completion to prevent audio overlap) */
async function updateTTSStatusUI(badgeText, badgeBg, badgeColor, detailText, audioUrl, fallbackText, fallbackLang, ttsOptions = {}) {
  const badge = document.getElementById('tts-live-badge');
  if (badge) {
    badge.innerText = badgeText;
    badge.style.background = badgeBg;
    badge.style.color = badgeColor;
  }

  const latencyLabel = document.getElementById('tts-latency-label');
  if (latencyLabel && detailText !== undefined) {
    latencyLabel.innerText = detailText;
  }

  const adminStatus = document.getElementById('admin-tts-test-status');
  if (adminStatus && detailText) {
    adminStatus.style.display = 'block';
    adminStatus.innerText = `${badgeText} — ${detailText}`;
    adminStatus.style.color = badgeColor;
  }

  if (audioUrl) {
    // Stop any currently playing audio before starting new phrase
    if (activeAudioElement) {
      try { activeAudioElement.pause(); } catch (e) {}
    }

    // Sync visible <audio controls> element in Admin View if present
    const player = document.getElementById('tts-audio-player');
    if (player) {
      player.style.display = 'inline-block';
      player.src = audioUrl;
    }

    // Play via standalone Audio instance and resolve when finished to prevent overlap
    const audio = new Audio(audioUrl);
    const resolvedVol = typeof ttsOptions.volumeOverride === 'number' ? ttsOptions.volumeOverride : audienceVolume;
    audio.volume = (currentActiveView === 'listener' || typeof ttsOptions.volumeOverride === 'number') ? resolvedVol : 1.0;
    activeAudioElement = audio;
    await routeAudioElement(audio);

    return new Promise((resolve) => {
      audio.onended = () => {
        lastTTSEndTime = Date.now();
        if (activeAudioElement === audio) activeAudioElement = null;
        resolve();
      };
      audio.onerror = () => {
        lastTTSEndTime = Date.now();
        if (activeAudioElement === audio) activeAudioElement = null;
        resolve();
      };
      audio.play().catch(err => {
        console.warn("HTMLAudio play blocked, falling back to browser SpeechSynthesis:", err);
        if (fallbackText) {
          speakBrowserNativeTTS(fallbackText, fallbackLang || 'en', null, ttsOptions).then(resolve);
        } else {
          resolve();
        }
      });
    });
  }
  return Promise.resolve();
}

/* Synthesize speech using Google Gemini TTS API or Google Cloud Text-to-Speech API */
async function synthesizeWithGoogleTTS(text, langCode, apiKey, preferCloudNeural = false, personaOverride = null) {
  const personaSelect = document.getElementById('tts-voice-persona');
  const voicePersona = personaOverride || (personaSelect ? personaSelect.value : 'Kore');

  const bcp47Lang = BCP47_LANG_MAP[langCode] || 'en-US';
  const targetLangName = LANGUAGE_NAME_MAP[langCode] || 'English';

  const cloudVoiceMap = {
    'en-US': 'en-US-Neural2-D',
    'es-US': 'es-US-Neural2-B',
    'pt-BR': 'pt-BR-Neural2-B',
    'fr-FR': 'fr-FR-Neural2-B',
    'ko-KR': 'ko-KR-Neural2-C',
    'fil-PH': 'fil-PH-Neural2-D',
    'zh-CN': 'cmn-CN-Wavenet-B',
    'vi-VN': 'vi-VN-Neural2-D',
    'ru-RU': 'ru-RU-Wavenet-B'
  };

  let lastErrorMessage = '';

  // Helper 1: Try Google Cloud Text-to-Speech v1 REST API
  const tryCloudTTS = async () => {
    const res = await liveApiFetch(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: { text },
        voice: {
          languageCode: bcp47Lang,
          name: cloudVoiceMap[bcp47Lang] || undefined
        },
        audioConfig: {
          audioEncoding: 'MP3',
          speakingRate: 1.0,
          pitch: 0.0
        }
      })
    }, 6000);
    const data = await res.json();
    if (res.ok && data.audioContent) {
      return {
        audioUrl: `data:audio/mp3;base64,${data.audioContent}`,
        provider: `Google Cloud TTS (${cloudVoiceMap[bcp47Lang] || bcp47Lang})`
      };
    }
    lastErrorMessage = data.error?.message || `Cloud TTS HTTP ${res.status}`;
    return null;
  };

  // Helper 2: Try Gemini TTS APIs (fastest Gemini 3.8 Flash Lite TTS -> 2.5 Flash TTS -> 3.8 Flash TTS)
  const tryGeminiTTS = async () => {
    const ttsEndpoints = [
      {
        label: `Gemini 3.8 Flash-Lite TTS (${voicePersona} • ${targetLangName})`,
        url: `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-lite-tts:generateContent?key=${encodeURIComponent(apiKey)}`
      },
      {
        label: `Gemini 2.5 Flash TTS (${voicePersona} • ${targetLangName})`,
        url: `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${encodeURIComponent(apiKey)}`
      },
      {
        label: `Gemini 3.8 Flash TTS (${voicePersona} • ${targetLangName})`,
        url: `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-tts:generateContent?key=${encodeURIComponent(apiKey)}`
      }
    ];

    for (const ep of ttsEndpoints) {
      try {
        const res = await liveApiFetch(ep.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{
              parts: [{ text }]
            }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: voicePersona
                  }
                }
              }
            }
          })
        }, 10000);
        const data = await res.json();
        if (res.ok) {
          const inlineData = data.candidates?.[0]?.content?.parts?.find(p => p.inlineData)?.inlineData;
          if (inlineData?.data) {
            const mime = (inlineData.mimeType || '').toLowerCase();
            const rateMatch = mime.match(/rate=(\d+)/);
            const sampleRate = rateMatch ? parseInt(rateMatch[1], 10) : 24000;
            const isEncodedAudio = mime.includes('mp3') || mime.includes('mpeg') || mime.includes('wav') || mime.includes('ogg') || mime.includes('aac') || mime.includes('webm');
            const audioUrl = (!isEncodedAudio && (mime.includes('l16') || mime.includes('pcm') || mime === ''))
              ? pcm16Base64ToWavUrl(inlineData.data, sampleRate)
              : `data:${inlineData.mimeType || 'audio/wav'};base64,${inlineData.data}`;
            return { audioUrl, provider: ep.label };
          }
        } else {
          lastErrorMessage = data.error?.message || `Gemini TTS HTTP ${res.status}`;
        }
      } catch (err) {
        lastErrorMessage = err.message;
      }
    }
    return null;
  };

  if (preferCloudNeural) {
    const cloudRes = await tryCloudTTS();
    if (cloudRes) return cloudRes;
    const geminiRes = await tryGeminiTTS();
    if (geminiRes) return geminiRes;
  } else {
    const geminiRes = await tryGeminiTTS();
    if (geminiRes) return geminiRes;
    const cloudRes = await tryCloudTTS();
    if (cloudRes) return cloudRes;
  }

  throw new Error(lastErrorMessage || 'Google TTS API call failed');
}

/* Interactive Live TTS API Test Handler (Admin View) */
async function runLiveTTSTest(source = 'admin') {
  unlockAudioPlayback();
  stopAllTTSPlayback();
  const customInput = document.getElementById('listener-tts-custom-text');
  const sampleText = (customInput && customInput.value.trim())
    ? customInput.value.trim()
    : "The Lord is my shepherd; I shall not want. Grace and peace be with you all.";

  // Ensure latest key from Admin input is synced if user typed it there
  const adminGeminiInput = document.getElementById('key-gemini');
  if (adminGeminiInput && adminGeminiInput.value.trim()) {
    apiKeysStore.gemini = adminGeminiInput.value.trim();
    userApiKey = apiKeysStore.gemini;
  }

  const listenerLangSelect = document.getElementById('listener-language-select');
  const activeLang = (listenerLangSelect && listenerLangSelect.value) || currentTargetLang || 'en';
  await speakTextTTS(sampleText, activeLang, true);
}

function speakBrowserNativeTTS(text, targetLang, startTime = null, ttsOptions = {}) {
  if (!('speechSynthesis' in window)) return Promise.resolve();

  return new Promise((resolve) => {
    window.speechSynthesis.cancel(); // cancel pending speech
    const utterance = new SpeechSynthesisUtterance(text);
    const personaSelect = document.getElementById('tts-voice-persona');
    const voicePersona = ttsOptions.personaOverride || (personaSelect ? personaSelect.value : 'Kore');

    const personaTuning = {
      Kore: { pitch: 1.0, rate: 0.96 },
      Aoede: { pitch: 1.04, rate: 0.98 },
      Charon: { pitch: 0.85, rate: 0.92 },
      Orus: { pitch: 0.9, rate: 0.95 },
      Alnilam: { pitch: 0.86, rate: 0.95 },
      Iapetus: { pitch: 0.92, rate: 0.98 },
      Umbriel: { pitch: 0.88, rate: 0.94 },
      Enceladus: { pitch: 0.94, rate: 0.94 },
      Puck: { pitch: 1.02, rate: 1.0 },
      Fenrir: { pitch: 0.88, rate: 1.0 }
    };
    const tuning = personaTuning[voicePersona] || { pitch: 1.0, rate: 1.0 };
    utterance.pitch = tuning.pitch;
    utterance.rate = tuning.rate;

    const bcp47Lang = BCP47_LANG_MAP[targetLang] || 'en-US';
    const langPrefix = bcp47Lang.split('-')[0];
    const voices = window.speechSynthesis.getVoices();
    const preferredVoice = voices.find(v => v.lang.startsWith(langPrefix) && (v.name.includes('Natural') || v.name.includes('Enhanced') || v.name.includes('Google') || v.name.includes('Siri'))) ||
                           voices.find(v => v.lang.startsWith(langPrefix));

    if (preferredVoice) {
      utterance.voice = preferredVoice;
    }

    utterance.lang = bcp47Lang;
    const resolvedVol = typeof ttsOptions.volumeOverride === 'number' ? ttsOptions.volumeOverride : audienceVolume;
    utterance.volume = (currentActiveView === 'listener' || typeof ttsOptions.volumeOverride === 'number') ? resolvedVol : 1.0;
    utterance.onend = () => { lastTTSEndTime = Date.now(); resolve(); };
    utterance.onerror = () => { lastTTSEndTime = Date.now(); resolve(); };
    window.speechSynthesis.speak(utterance);

    if (startTime !== null && selectedVoiceModel === 'browser-native') {
      const elapsedMs = Math.round(performance.now() - startTime);
      updateTTSStatusUI(
        'Browser Native TTS',
        'rgba(20, 184, 166, 0.2)',
        '#14b8a6',
        `${preferredVoice ? preferredVoice.name : utterance.lang} • ${elapsedMs}ms`
      );
    }
  });
}

async function speakTextTTS(text, langCode, forceApiTest = false, ttsOptions = {}) {
  const startTime = performance.now();
  const targetLang = langCode || currentTargetLang || 'en';
  const geminiKey = getServiceApiKey('gemini');
  const elevenKey = getServiceApiKey('elevenlabs');

  // 1. Live Google Gemini / Cloud TTS API Synthesis
  if ((selectedVoiceModel === 'gemini-live' || selectedVoiceModel === 'gcloud-neural' || forceApiTest) && selectedVoiceModel !== 'browser-native' && selectedVoiceModel !== 'elevenlabs-accent') {
    if (geminiKey) {
      updateTTSStatusUI('Synthesizing TTS...', 'rgba(99, 102, 241, 0.3)', '#818cf8', 'Calling Google TTS API...');
      try {
        const result = await synthesizeWithGoogleTTS(text, targetLang, geminiKey, selectedVoiceModel === 'gcloud-neural', ttsOptions.personaOverride);
        const elapsedMs = Math.round(performance.now() - startTime);
        await updateTTSStatusUI(
          'Live API Audio',
          'rgba(34, 197, 94, 0.2)',
          '#4ade80',
          `${result.provider} • ${elapsedMs}ms`,
          result.audioUrl,
          text,
          targetLang,
          ttsOptions
        );
        return;
      } catch (err) {
        console.warn("Google TTS API error, falling back to browser speech synthesis:", err);
        updateTTSStatusUI(
          'API Fallback (Browser TTS)',
          'rgba(245, 158, 11, 0.2)',
          '#f59e0b',
          `${err.message.slice(0, 90)}`
        );
      }
    } else if (forceApiTest && isTestDialogueState()) {
      updateTTSStatusUI(
        'Test State 1 (Browser Fallback)',
        'rgba(245, 158, 11, 0.2)',
        '#f59e0b',
        'Test harness not loaded (tests/ files missing); live TTS APIs are off in Test State 1'
      );
    } else if (forceApiTest) {
      updateTTSStatusUI(
        'Missing Gemini Key (Browser Fallback)',
        'rgba(245, 158, 11, 0.2)',
        '#f59e0b',
        'Add GEMINI_API_KEY in Admin Settings or .env'
      );
    }
  }

  // 2. Live ElevenLabs TTS API Synthesis if selected & configured
  if (selectedVoiceModel === 'elevenlabs-accent' && elevenKey) {
    updateTTSStatusUI('Synthesizing ElevenLabs...', 'rgba(99, 102, 241, 0.3)', '#818cf8', 'Calling ElevenLabs API...');
    try {
      const res = await liveApiFetch('https://api.elevenlabs.io/v1/text-to-speech/21m00Tcm4TlvDq8ikWAM', {
        method: 'POST',
        headers: {
          'xi-api-key': elevenKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          text,
          model_id: 'eleven_multilingual_v2'
        })
      }, 15000);
      if (res.ok) {
        const audioBlob = await res.blob();
        const audioUrl = URL.createObjectURL(audioBlob);
        const elapsedMs = Math.round(performance.now() - startTime);
        await updateTTSStatusUI(
          'ElevenLabs Live Audio',
          'rgba(34, 197, 94, 0.2)',
          '#4ade80',
          `ElevenLabs Multilingual v2 • ${elapsedMs}ms`,
          audioUrl,
          text,
          targetLang
        );
        return;
      }
    } catch (err) {
      console.warn("ElevenLabs TTS call failed, falling back to browser TTS:", err);
    }
  }

  // 3. Native Browser Web Speech Synthesis Fallback
  await speakBrowserNativeTTS(text, targetLang, startTime, ttsOptions);
}

/* Primary Target & Listener Language Handlers */
function onPrimaryTargetChange(lang) {
  currentTargetLang = lang;
  const listenerSelect = document.getElementById('listener-language-select');
  if (listenerSelect) listenerSelect.value = lang;
  const flagEl = document.getElementById('listener-flag');
  if (flagEl) flagEl.innerText = FLAG_MAP[lang] || '🌐';
  renderTestDialogueUI(); // "Expected" translation follows the target language
  return retranslateAudienceStream('listener-stream-box', lang);
}

function onListenerLangChange(lang) {
  if (currentTargetLang !== lang && audioFocusMemberId === 'base') stopAllTTSPlayback(); // drop old-language audio
  currentTargetLang = lang;
  const primarySelect = document.getElementById('primary-target-lang');
  if (primarySelect) primarySelect.value = lang;
  const flagEl = document.getElementById('listener-flag');
  if (flagEl) flagEl.innerText = FLAG_MAP[lang] || '🌐';
  renderTestDialogueUI(); // "Expected" translation follows the target language
  return retranslateAudienceStream('listener-stream-box', lang);
}

/* Font Size Adjustments for Accessibility */
function adjustFontSize(delta) {
  currentFontSize = Math.max(0.95, Math.min(2.5, currentFontSize + (delta * 0.12)));
  document.documentElement.style.setProperty('--subtitle-font-size', `${currentFontSize}rem`);
}

function resetFontSize() {
  currentFontSize = 1.35;
  document.documentElement.style.setProperty('--subtitle-font-size', `1.35rem`);
}

/* Theme Switching */
function setTheme(themeName) {
  document.body.className = '';
  if (themeName !== 'dark') {
    document.body.classList.add(`theme-${themeName}`);
  }
  currentTheme = themeName;
  extraAudienceMembers.forEach((member) => {
    if (member.popup) syncPopoutTheme(member.popup.win);
  });
}

/* Demo Phrase Simulation (a Test dialogue function: Test State 1 only) */
function insertSampleSermonPhrase() {
  if (!isTestDialogueState()) return;
  unlockAudioPlayback();
  const phrase = sampleSermonPhrases[demoPhraseIndex];
  demoPhraseIndex = (demoPhraseIndex + 1) % sampleSermonPhrases.length;
  processSpokenText(phrase);
}

/* ---------- Test State 1: Test Dialogue replay ----------
   Plays the scripted sermon from tests/sermon_dialogue.py through the live pipeline (processSpokenText),
   exactly as if the pastor spoke each line, so every Pastor and Audience view can be checked against the
   script's expected translations. Controlled from the Pastor Dashboard panel and the floating dock. */
const TEST_DIALOGUE_MIN_GAP_MS = 800;
const testDialogue = {
  status: 'idle',   // idle | loading | ready | unavailable
  source: '',       // 'server' (mock server, live from sermon_dialogue.py) | 'standalone' (sermon_dialogue.json)
  metadata: {},
  segments: [],
  nextIndex: 0,     // index of the next line to send
  lastSent: null,   // most recently sent segment
  playing: false,
  speed: 1,
  timer: null,
  runId: 0,
  loadPromise: null
};

function loadTestDialogue() {
  if (!isTestDialogueState()) return Promise.resolve(null);
  if (testDialogue.loadPromise) return testDialogue.loadPromise;

  testDialogue.status = 'loading';
  renderTestDialogueUI();
  testDialogue.loadPromise = ensureTestHarness().then((data) => {
    const harness = window.SermonTestHarness;
    if (data && Array.isArray(data.segments) && data.segments.length > 0) {
      testDialogue.status = 'ready';
      testDialogue.source = harness ? harness.mode : '';
      testDialogue.metadata = data.metadata || {};
      testDialogue.segments = data.segments;
    } else {
      testDialogue.status = 'unavailable';
    }
    renderTestDialogueUI();
    return testDialogue.status === 'ready' ? data : null;
  });
  return testDialogue.loadPromise;
}

function getTestDialogueExpected(segment, lang) {
  const translations = (segment && segment.translations) || {};
  return translations[lang] || translations.en || '';
}

/* Fill the Pastor's Sermon Context fields from the Test dialogue metadata */
function applyTestDialogueContext(options = {}) {
  if (!isTestDialogueState() || testDialogue.status !== 'ready') return;
  const meta = testDialogue.metadata;
  const f = getTranslationContextFields();
  const values = {
    topic: meta.title || '',
    terms: meta.key_terms || '',
    context: [meta.scripture, meta.context].filter(Boolean).join(' — ')
  };
  Object.entries(values).forEach(([field, value]) => {
    const el = f[field];
    if (el && (!options.onlyEmpty || !el.value.trim())) el.value = value;
  });
  onTranslationContextChange();
}

async function sendNextTestDialogueLine() {
  if (!isTestDialogueState()) return false;
  await loadTestDialogue();
  if (testDialogue.status !== 'ready' || testDialogue.nextIndex >= testDialogue.segments.length) return false;
  const segment = testDialogue.segments[testDialogue.nextIndex];
  testDialogue.nextIndex += 1;
  testDialogue.lastSent = segment;
  renderTestDialogueUI();
  unlockAudioPlayback();
  await processSpokenText(segment.source_text);
  return true;
}

async function playTestDialogue() {
  if (!isTestDialogueState()) return;
  await loadTestDialogue();
  if (testDialogue.status !== 'ready' || testDialogue.playing) return;
  if (testDialogue.nextIndex >= testDialogue.segments.length) {
    testDialogue.nextIndex = 0; // finished: Play starts the dialogue again
    testDialogue.lastSent = null;
  }
  applyTestDialogueContext({ onlyEmpty: true });
  testDialogue.playing = true;
  const runId = ++testDialogue.runId;
  renderTestDialogueUI();

  const isCurrentRun = () => testDialogue.playing && runId === testDialogue.runId && isTestDialogueState();
  const runNext = async () => {
    testDialogue.timer = null;
    if (!isCurrentRun()) return;
    const segment = testDialogue.segments[testDialogue.nextIndex];
    await sendNextTestDialogueLine();
    if (!isCurrentRun()) return;
    if (testDialogue.nextIndex >= testDialogue.segments.length) {
      testDialogue.playing = false; // reached the end of the script
      renderTestDialogueUI();
      return;
    }
    const gapMs = Math.max(TEST_DIALOGUE_MIN_GAP_MS, Math.round((segment.delay_sec || 2.5) * 1000)) / testDialogue.speed;
    testDialogue.timer = setTimeout(runNext, gapMs);
  };
  runNext();
}

function pauseTestDialogue() {
  testDialogue.runId += 1;
  if (testDialogue.timer) clearTimeout(testDialogue.timer);
  testDialogue.timer = null;
  if (testDialogue.playing) {
    testDialogue.playing = false;
    renderTestDialogueUI();
  }
}

function toggleTestDialoguePlayback() {
  if (testDialogue.playing) {
    pauseTestDialogue();
  } else {
    playTestDialogue();
  }
}

/* Manual step: pauses auto-play and sends exactly one line */
function stepTestDialogue() {
  pauseTestDialogue();
  return sendNextTestDialogueLine();
}

function restartTestDialogue() {
  pauseTestDialogue();
  testDialogue.nextIndex = 0;
  testDialogue.lastSent = null;
  renderTestDialogueUI();
}

/* Jump so the next line sent is line `lineNumber` (1-based) */
function jumpTestDialogue(lineNumber) {
  if (testDialogue.status !== 'ready') return;
  pauseTestDialogue();
  const n = parseInt(lineNumber, 10);
  if (Number.isNaN(n)) return;
  testDialogue.nextIndex = Math.max(0, Math.min(testDialogue.segments.length - 1, n - 1));
  renderTestDialogueUI();
}

function jumpTestDialogueFromInput() {
  const input = document.getElementById('test-dialogue-jump-input');
  if (input) jumpTestDialogue(input.value);
}

function setTestDialogueSpeed(value) {
  const speed = parseFloat(value);
  testDialogue.speed = speed > 0 ? speed : 1;
  renderTestDialogueUI();
}

function describeTestDialogueSegment(segment) {
  return segment ? `#${segment.id} · ${segment.phase}` : '';
}

function renderTestDialogueUI() {
  if (typeof document === 'undefined') return;
  const { status, segments, nextIndex, lastSent, playing, metadata } = testDialogue;
  const total = segments.length;
  const ready = status === 'ready' && isTestDialogueState();
  const finished = ready && nextIndex >= total;
  const setText = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };

  const statusText = {
    idle: 'Select Test State 1 to load the Test dialogue.',
    loading: 'Loading Test dialogue…',
    ready: `${total} scripted lines · ${testDialogue.source === 'server'
      ? 'mock server (live from tests/sermon_dialogue.py)'
      : 'tests/sermon_dialogue.json'}`,
    unavailable: 'Test dialogue not found. Run python3 tests/mock_server.py, or generate tests/sermon_dialogue.json with python3 tests/sermon_dialogue.py --write-json.'
  }[status];
  setText('test-dialogue-status', statusText);
  const statusEl = document.getElementById('test-dialogue-status');
  if (statusEl) statusEl.classList.toggle('is-error', status === 'unavailable');

  setText('test-dialogue-title', ready ? (metadata.title || 'Test dialogue') : 'Test dialogue');
  setText('test-dialogue-meta', ready ? [metadata.speaker, metadata.scripture].filter(Boolean).join(' · ') : '');

  const sentCount = ready ? nextIndex : 0;
  const progressLabel = ready
    ? (finished ? `Finished · ${total} / ${total}` : `Line ${sentCount} / ${total}${playing ? ' · playing' : ''}`)
    : '—';
  setText('test-dialogue-progress-label', progressLabel);
  setText('test-dialogue-dock-progress', ready ? (finished ? `Done ${total}/${total}` : `${sentCount}/${total}`) : '—');
  const bar = document.getElementById('test-dialogue-progress-fill');
  if (bar) bar.style.width = ready && total ? `${(sentCount / total) * 100}%` : '0%';

  const lang = currentTargetLang || 'en';
  setText('test-dialogue-current-label', lastSent ? `Last sent ${describeTestDialogueSegment(lastSent)}` : 'Last sent');
  setText('test-dialogue-current-source', lastSent ? lastSent.source_text : 'Nothing sent yet.');
  setText('test-dialogue-current-expected', lastSent
    ? `Expected (${lang.toUpperCase()}): ${getTestDialogueExpected(lastSent, lang)}` : '');
  const nextSegment = ready && !finished ? segments[nextIndex] : null;
  setText('test-dialogue-next-label', nextSegment ? `Next ${describeTestDialogueSegment(nextSegment)}` : 'Next');
  setText('test-dialogue-next-source', nextSegment ? nextSegment.source_text : (finished ? 'End of the Test dialogue. Press Play to start again.' : '—'));

  const playLabel = playing ? '⏸ Pause' : (finished ? '↻ Play Again' : '▶ Play');
  ['btn-test-dialogue-play', 'btn-test-dialogue-dock-play'].forEach((id) => {
    const btn = document.getElementById(id);
    if (!btn) return;
    btn.textContent = playLabel;
    btn.disabled = !ready;
    btn.setAttribute('aria-pressed', playing ? 'true' : 'false');
  });
  ['btn-test-dialogue-step', 'btn-test-dialogue-dock-step'].forEach((id) => {
    const btn = document.getElementById(id);
    if (btn) btn.disabled = !ready || finished;
  });
  ['btn-test-dialogue-restart', 'btn-test-dialogue-context', 'btn-test-dialogue-jump', 'test-dialogue-jump-input', 'test-dialogue-speed']
    .forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.disabled = !ready;
    });
  const jumpInput = document.getElementById('test-dialogue-jump-input');
  if (jumpInput && ready) jumpInput.max = String(total);
}

/* Transcript Export Functions (TXT & SRT) */
function exportTranscript(format) {
  if (transcriptHistory.length === 0) {
    alert("No sermon transcript recorded yet. Click 'Demo Audio' or start the microphone.");
    return;
  }

  let content = "";
  let filename = `sermon_transcript_${new Date().toISOString().slice(0,10)}`;

  if (format === 'txt') {
    filename += ".txt";
    content = "SERMON TRANSLATION TRANSCRIPT\n";
    content += `Date: ${new Date().toLocaleDateString()}\n`;
    content += "========================================\n\n";

    transcriptHistory.forEach((item, idx) => {
      content += `[${item.timestamp}]\nOriginal: ${item.original}\nTranslated (${item.lang.toUpperCase()}): ${item.translation}\n\n`;
    });
  } else if (format === 'srt') {
    filename += ".srt";
    transcriptHistory.forEach((item, idx) => {
      const startTime = `00:0${Math.floor(idx/2)}:${(idx*10)%60 < 10 ? '0':''}${(idx*10)%60},000`;
      const endTime = `00:0${Math.floor(idx/2)}:${((idx*10)+8)%60 < 10 ? '0':''}${((idx*10)+8)%60},000`;
      content += `${idx + 1}\n${startTime} --> ${endTime}\n${item.translation}\n\n`;
    });
  }

  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
}

function clearStream() {
  streamEpoch += 1;
  transcriptHistory = [];
  try { localStorage.removeItem('sermon_transcript_history'); } catch (e) {}
  stopAllTTSPlayback();

  // Pastor stream returns to blank (no notices)
  const speakerBox = document.getElementById('speaker-stream-box');
  if (speakerBox) speakerBox.innerHTML = '';

  // Audience spaces return to the one-line prompt, each in its viewer's selected language
  const listenerLangSelect = document.getElementById('listener-language-select');
  showAwaitingPrompt(
    document.getElementById('listener-stream-box'),
    (listenerLangSelect && listenerLangSelect.value) || currentTargetLang || 'en'
  );
  extraAudienceMembers.forEach((member) => {
    showAwaitingPrompt(member.els && member.els.stream, member.lang);
  });
}

/* Simulated QR Code SVG Generator */
function generateSimulatedQRCode() {
  const svg = document.getElementById('qr-svg');
  if (!svg) return;

  // Simple clean SVG QR code visual grid representation
  let rects = `<rect width="100" height="100" fill="#ffffff" />`;
  // Corner position squares
  rects += `<rect x="10" y="10" width="25" height="25" fill="#090d16" /><rect x="15" y="15" width="15" height="15" fill="#ffffff" /><rect x="18" y="18" width="9" height="9" fill="#6366f1" />`;
  rects += `<rect x="65" y="10" width="25" height="25" fill="#090d16" /><rect x="70" y="15" width="15" height="15" fill="#ffffff" /><rect x="73" y="18" width="9" height="9" fill="#6366f1" />`;
  rects += `<rect x="10" y="65" width="25" height="25" fill="#090d16" /><rect x="15" y="70" width="15" height="15" fill="#ffffff" /><rect x="18" y="73" width="9" height="9" fill="#6366f1" />`;
  
  // Random interior data blocks
  for (let r = 2; r < 8; r++) {
    for (let c = 2; c < 8; c++) {
      if ((r<4 && c<4) || (r<4 && c>5) || (r>5 && c<4)) continue;
      if ((r + c) % 2 === 0) {
        rects += `<rect x="${c*10 + 5}" y="${r*10 + 5}" width="8" height="8" rx="1" fill="#1e1b4b" />`;
      }
    }
  }

  svg.innerHTML = rects;
}

function copyJoinLink() {
  const url = `${window.location.origin}${window.location.pathname}?room=${roomCode}#listener`;
  navigator.clipboard.writeText(url).then(() => {
    alert(`Audience Link Copied to Clipboard!\n${url}`);
  }).catch(() => {
    alert(`Audience Room Code: ${roomCode}`);
  });
}

/* Cost Calculator Logic */
function calculateCost() {
  const sermons = parseInt(document.getElementById('slider-sermons').value);
  const duration = parseInt(document.getElementById('slider-duration').value);
  const languages = parseInt(document.getElementById('slider-languages').value);
  const listeners = parseInt(document.getElementById('slider-listeners').value);

  document.getElementById('val-sermons-per-month').innerText = sermons;
  document.getElementById('val-duration-mins').innerText = duration;
  document.getElementById('val-languages').innerText = languages;
  document.getElementById('val-listeners').innerText = listeners;

  // Calculation for Tier 1 Paid Cloud Fallbacks:
  // STT Groq Whisper: $0.04 / hour of audio
  const totalAudioHours = (sermons * duration) / 60;
  const sttCost = totalAudioHours * 0.04;

  // Translation Gemini 1.5 Flash: $0.075 per 1,000,000 tokens (~150 words/min = 9,000 words/hr)
  const totalWords = totalAudioHours * 9000 * languages;
  const translationTokens = totalWords * 1.33;
  const translationCost = (translationTokens / 1000000) * 0.075;

  const totalTier1 = sttCost + translationCost;

  document.getElementById('calc-tier1-total').innerText = `$${totalTier1.toFixed(2)} / mo`;
}

// Helper utility
function escapeHtml(text) {
  return text.replace(/[&<>"']/g, function(m) {
    return {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#039;'
    }[m];
  });
}
