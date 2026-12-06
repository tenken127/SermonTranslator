# SermonTranslator 🎙️🌐

**Current Specification Version:** `v2.1` (Updated `2026-12-04`)

**SermonTranslator** is a low-cost, low-latency web application designed for real-time sermon transcription, translation, and live subtitle broadcasting to congregants' mobile devices.

Tailored specifically for churches, ministries, and bilingual congregations, it translates live spoken sermons (e.g. Spanish audio input) into real-time translated subtitles (e.g. English) and headphone voice playback with zero mandatory cloud operational cost ($0.00/month).

---

## 🌟 Key Features

- **Zero-Cost Architecture ($0.00 / month):** Leverages browser-native Web Speech API + Google Gemini 2.0 Flash / 1.5 Flash Free Tier + Web Speech Synthesis.
- **Spanish-to-English & Multi-Language Support:** Optimized for Spanish spoken audio input with instant English subtitle output, plus support for 10+ target languages (Portuguese, French, Haitian Creole, Korean, Tagalog, Chinese, etc.).
- **AI Model Selection:** Switch between translation engines:
  - ✨ **Gemini 2.5 / 2.0 / 1.5 Flash** (Theological AI pre-prompted for biblical context)
  - 🌐 **DeepL Translate API** (High linguistic fluency)
  - 🧠 **OpenAI GPT-4o-mini**
  - ⚡ **Offline Native Dictionary**
- **Theological System Prompting:** Auto-corrects and preserves biblical terminology (*Gospel* $\rightarrow$ *Evangelio*, *Grace* $\rightarrow$ *Gracia*, *Psalms*, *Leviticus*).
- **Multi-Role Views & Secured Admin Console:**
  - 🎙️ **Pastor / Speaker View:** Live microphone controls, real-time audio visualizer canvas, transcript blocks, QR code join generator, custom glossary manager, and TXT/SRT subtitle export options.
  - 📱 **Congregation Listener View:** Mobile-optimized teleprompter display, customizable font sizes (A-, A, A+), color themes (Dark, Warm Reading, Light, High Contrast), and headphone read-aloud TTS with live voice testing.
  - 🔐 **Authenticated Admin View (`#view-admin`):** Locked-by-default administration console requiring authentication to secure role permissions, manage multi-provider API keys (Google Gemini, Groq, DeepL, ElevenLabs, OpenAI), enforce session inactivity timeouts, and run live connection/TTS tests.
- **AI Model Performance & Metrics Dashboard (Admin View):**
  - Real-time and session telemetry tracking STT, Translation, and TTS latency (`Last`, `Avg`, `p50`, `p95` ms), Requests Per Minute (RPM), token/character consumption, API success vs. fallback rates, theological glossary hit rate, and side-by-side model performance benchmarks.
- **Realtime Accent Voice Models & Live TTS Synthesis:** Support for natural accent voice personas (`Kore`, `Charon`, `Puck`, `Aoede`, `Fenrir`) powered by Google Gemini 2.5 Flash TTS (`gemini-2.5-flash-preview-tts`), Google Cloud Neural2 TTS, ElevenLabs Spanish Accent, or Native Browser Speech Engine.
- **Strict `.env` Secret & PII Isolation:** API keys are stored exclusively in `.env` (gitignored) or encrypted browser storage—never hardcoded in `app.js`, `index.html`, or auxiliary source files.
- **Interactive Cost Calculator:** Embedded slider tool to compare monthly costs across sermon duration and congregation size.
- **App States (Test State 1 / Test State 2 / Production):** One Admin setting controls what kind of testing the app runs. Test State 1 replays the scripted Test dialogue with mocked translation & TTS; Test State 2 and Production use the live API services with all Test dialogue scripts and functions off.

---

## 🏗️ Architecture Overview

```mermaid
flowchart TD
    subgraph Speaker Console
        A[Pastor Microphone] --> B[Web Speech API / Groq Whisper]
        B --> C[Speech-to-Text Stream]
    end

    subgraph Translation Engine
        C --> D{Theological Glossary Filter}
        D --> E[Gemini 2.5/2.0 Flash / DeepL API]
    end

    subgraph Real-Time Broadcast
        E --> F[WebRTC Broadcast Channel / LocalSync]
    end

    subgraph Listener Devices
        F --> G[Listener Mobile UI]
        G --> H1[Live Subtitle Stream]
        G --> H2[Gemini TTS / Cloud TTS / Accent Voice Synthesis]
    end

    subgraph Secured Admin Console
        Auth[Authentication & Permission Gate] --> Keys[API Key Manager & .env Loader]
        Auth --> Perf[AI Model Performance & Metrics Dashboard]
        B -.->|STT Telemetry| Perf
        E -.->|Translation Latency & Tokens| Perf
        H2 -.->|TTS Synthesis Latency & Status| Perf
    end
```

---

## 🚀 Quick Start & Local Setup

No build step or complex setup required! The app is built with native HTML5, CSS3, and JavaScript ES6.

1. **Clone the repository:**
   ```bash
   git clone <repository-url>
   cd SermonTranslator
   ```

2. **Configure API keys in `.env` (Optional for Cloud AI / Live TTS):**
   - Place your provider API keys strictly in `.env` at the project root (`GEMINI_API_KEY`, `GROQ_API_KEY`, `DEEPL_API_KEY`, `ELEVENLABS_API_KEY`, `OPENAI_API_KEY`, `ADMIN_PIN`).
   - **Security Rule:** Never place API keys or personally identifiable information (PII) in `app.js`, `index.html`, or any file other than `.env`.

3. **Serve locally using Python or any HTTP server:**
   ```bash
   python3 -m http.server 8080
   ```

4. **Open in browser:**
   Navigate to `http://localhost:8080` to launch the Pastor Dashboard, Audience View, and Authenticated Admin Console.

---

## 👥 Multi-Audience Pages (1 Base + up to 5 Members)

The **Audience View** supports several listeners on one device, each reading the sermon in their own language:

- **Base Audience** is always open and cannot be closed.
- Member pages (and their tabs) use a **lighter sky-blue** colour scheme so they're easy to tell apart from the Base page, which keeps the app's original indigo. The light blue adapts to each listener theme (Dark, Light, Warm, High Contrast) while keeping text readable.
- **`+ Add Audience Member (n/5)`** opens a new page and switches to it right away. Up to **5** extra pages can be open at once; the button is disabled when the limit is reached.
- Pages are **numbered in the order they're opened** (`Audience Member 1`, `2`, …). Numbers are never reused: if you close Member 2 and open another page, it becomes `Audience Member 6`.
- Each member page has its own **language**, **voice persona**, **text size (A- / A / A+)** and **audio on/off + volume**.
- **"Awaiting live stream" prompt:** before the sermon starts, the translation space on the Base page and on every member page shows just one line, **"Awaiting live stream"**, in the language that page's viewer selected. It updates automatically when the viewer changes language, including in pop-out windows. It disappears when the first sermon line arrives, so only live translations fill the space, and comes back after **Clear**. Supported languages: English, Spanish, Portuguese, French, Haitian Creole, Korean, Tagalog, Chinese, Vietnamese and Russian. While a line is still being translated, only the Spanish original shows; no "Translating…" text appears.
- **Changing a page's language re-translates that page's whole stream**, including lines shown before the switch, so the stream always matches the selected language. A translation still in progress for the old language is discarded, not shown or read aloud. Member pages can be closed with the tab's `×` or the **✕ Close Window** button.
- **Pop Out / Return:** each member page has a **↗ Pop Out** button that opens it as a separate browser window, for example on a second screen. The main Audience View keeps a placeholder card and marks the tab with ↗. **⤓ Return to Audience View**, in the pop-out or on the placeholder, brings the page back exactly as it was: same stream, language, persona, text size and audio settings. Nothing is closed or re-translated. Closing the pop-out with the window's own close button also returns the page instead of closing it. The Base page can't be popped out. If the browser blocks pop-ups, the page stays in place and shows a message.
- **Audio follows the page you last used:** only one page reads aloud at a time on a device. A popped-out page keeps its audio even while the main window shows the Pastor Dashboard. Pop-outs follow the main window's theme and close automatically if the main app is closed.
- Every phrase the pastor speaks appears on **every open page at the same time**, including Audience View pages open in other browser tabs.
- **Spoken order is guaranteed:** phrases are translated in parallel, but each page shows them (and reads them aloud) in the order the pastor spoke them. If several pages use the same language, a phrase is translated only once, which saves free-tier API quota.
- Read-aloud audio plays only for the page currently on screen, using that page's persona and volume.

## 🧪 App States: Test State 1, Test State 2 & Production

Choose the state in **Admin Settings → App State & Testing Mode**. It is saved on the device, applies to every open tab of the app, and shows as a badge in the header while a test state is active.

| State | Translation & TTS | Test dialogue scripts & functions | Use it for |
| :--- | :--- | :--- | :--- |
| 🧪 **Test State 1** | Mocked by the Test State 1 harness (`tests/mock_client.js`). **No live API calls, no API keys used.** | **On:** Test Dialogue replay, Demo Audio | Scripted testing with the Test dialogue in `tests/sermon_dialogue.py` |
| 🛠️ **Test State 2** | Live API services (Gemini, DeepL, OpenAI, Google / ElevenLabs TTS) | Off | Live API testing with real speech |
| ⛪ **Production** *(default)* | Live API services | Off | Sunday services |

- **Switching states clears the live sermon stream** and transcript on that device (after a confirmation if anything is on screen), so test lines never mix with a real sermon or its TXT/SRT export.
- Test State 2 and Production currently behave the same. Test State 2 is reserved for live-API testing features in a later round.
- The `tests/` folder is gitignored, so it is **not deployed**. Production never depends on it. If Test State 1 is selected where the test files are missing, the panel says so and the app stays on its offline engine; live APIs are still never called.

### Test State 1: Test Dialogue

When Test State 1 is on, the Pastor Dashboard shows a **🧪 Test Dialogue** panel. It plays the 295-line scripted sermon from `tests/sermon_dialogue.py` through the real pipeline, exactly as if the pastor were speaking, so every Pastor and Audience view (including pop-outs and other tabs) can be checked:

- **▶ Play / ⏸ Pause** uses the script's own timing, with **Speed** 1×, 2×, 4× or 8×. **⏭ Next Line** sends one line at a time, **⏮ Restart** goes back to line 1, and **Jump to line** picks where to continue.
- **Last sent** shows the line just spoken and its **expected translation** in the primary target language, so what appears on screen can be compared with the script. **Next** previews the upcoming line.
- **📖 Load Sermon Context** fills the Sermon Topic, Key Terms and Scripture fields from the script's metadata. Play also fills any of them that are empty.
- A floating **TEST STATE 1** dock (Play/Pause, Next, progress) stays on screen in every view, so replay can be driven from the Audience View.
- Translations come from the script for English, Portuguese, French and Haitian Creole. Other languages fall back to English, and unscripted speech (e.g. the microphone) shows as `[MOCK XX] …`, exactly as the Python mock does. TTS requests get a short mock tone. ElevenLabs voice and Admin **Test Connection** are switched off.

Where the Test dialogue comes from:

- **Mock server** (`python3 tests/mock_server.py`, open `/?mock=1`): served live from `sermon_dialogue.py`. Pages opened with `?mock=1` start in Test State 1 for that page only, without changing the saved state.
- **Any other server** (`node app.js`, `python3 -m http.server`): select Test State 1 in Admin Settings. The harness loads `tests/sermon_dialogue.json` and answers inside the browser. After editing `sermon_dialogue.py`, regenerate the JSON copy with `python3 tests/sermon_dialogue.py --write-json`. A unit test fails if you forget.

### Testing with Demo Audio (Test State 1)

The Pastor Dashboard's **Live Sermon Stream starts blank**. Nothing appears until you click **Demo Audio** (Test State 1 only; it is hidden in Test State 2 and Production) or speak into the microphone, and it shows no status notices: no sample text, no "Translating…" messages, no "Stream cleared" message. Each Demo Audio click adds one Spanish phrase with its English translation; the translation line appears once it's ready. **Clear** makes the stream blank again. Open audience pages in different languages, then click Demo Audio from the Pastor view to check translations across all views. The Python mock includes real English, Portuguese, French and Haitian Creole translations for every Demo Audio phrase.

### Offline testing with the Python mock APIs

`tests/mock_server.py` serves the app together with fake translation and text-to-speech APIs (for testing only; no real keys are used). The test sermon is Spanish, translated to English. Opening `/?mock=1` starts the page in Test State 1. If you switch that page to Test State 2 or Production, the harness turns off and requests go to the real provider APIs.

```bash
pip install -r tests/requirements.txt && playwright install chromium
python3 tests/mock_server.py --port 8787   # manual run: open http://127.0.0.1:8787/?mock=1
pytest tests -v                              # unit + end-to-end tests (incl. tests/test_app_states.py)
python3 tests/sermon_dialogue.py --write-json   # after editing the Test dialogue
```

---

## 📋 Version Control & Requirements Changelog

| Version | Date | Tracked Requirement & Architecture Changes |
| :--- | :--- | :--- |
| **v1.0** | 2026-09-27 | Initial release with real-time browser STT, multi-language theological translation, Speaker & Listener views, and Cost Calculator. |
| **v1.1** | 2026-09-29 | Added Admin View (`#view-admin`) for multi-provider API key configuration, client-side key obfuscation, and connection testing. |
| **v1.2** | 2026-11-10 | Added live Google Gemini 2.5 Flash TTS (`gemini-2.5-flash-preview-tts`) & Google Cloud Neural2 TTS synthesis, selectable voice personas, interactive TTS testing UI, and strict `.env`-only secret isolation. |
| **v2.0** | 2026-11-11 | Added mandatory **Admin View Authentication & Permission Security** (locked-by-default access gate, RBAC permissions, inactivity auto-lock, failed-attempt throttling) and **AI Model Performance & Metrics Dashboard** requirements in Admin View. |
| **v2.1** | 2026-12-04 | Phase 2: added **App States** (Test State 1, Test State 2, Production; default Production). Test State 1 adds Test Dialogue replay of `tests/sermon_dialogue.py` with mocked translation & TTS and no live API calls. Test State 2 & Production use live API/TTS services with Test dialogue scripts & functions (incl. Demo Audio) off. |

---

## 📄 Documentation & PRD

For full product requirements, cost comparison matrices, security specifications, and AI telemetry metrics specs, see [`SermonTranslatorPRD.md`](./SermonTranslatorPRD.md).

---

## 📜 License

MIT License. Free for all churches, ministries, and non-profit organizations.
