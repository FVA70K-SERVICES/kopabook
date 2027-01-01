/* FVAChat widget v2 - Full-featured live chat by FVA70K Services */
(function() {
  const scriptTag = document.currentScript;
  const SITE_ID = (scriptTag && scriptTag.getAttribute('data-site-id')) || window.FVAChatSiteId || 'fva70k-main';
  const API_BASE = (scriptTag && scriptTag.getAttribute('data-api')) || window.FVAChatAPI || '';
  const API = API_BASE + '/api/chat';
  const BUSINESS_NAME = (scriptTag && scriptTag.getAttribute('data-business')) || window.FVAChatBusiness || 'FVA70K Support';
  const BOT_NAME = (scriptTag && scriptTag.getAttribute('data-bot-name')) || 'FVA Bot';
  const ACCENT = (scriptTag && scriptTag.getAttribute('data-color')) || '#1a6b3c';

  // ---- Safe storage (Nov 2026) ----
  // Every storage read/write in this file goes through these helpers.
  // A bare localStorage/sessionStorage access throws in browsers where
  // storage is blocked (private mode, storage disabled), and the reads
  // at the top of this IIFE used to be bare: one throw there killed
  // the whole script before window.FVAChat was ever assigned, so the
  // launcher never appeared and the Chat page sat on "Opening chat..."
  // forever — the Ask Kopa AI failure on Fortune's phone. Storage is
  // a nice-to-have here (session id, name, sound, mode); a failure
  // degrades to in-memory defaults, never to a dead widget.
  function safeStoreGet(store, key) {
    try { return store.getItem(key); } catch (e) { return null; }
  }
  function safeStoreSet(store, key, value) {
    try { store.setItem(key, value); } catch (e) {}
  }

  let sessionId = safeStoreGet(localStorage, 'fva_chat_session_' + SITE_ID);
  let visitorName = safeStoreGet(localStorage, 'fva_chat_name') || '';
  let visitorEmail = safeStoreGet(localStorage, 'fva_chat_email') || '';
  let lastMsgId = 0;
  let pollTimer = null;
  // ---- Clear on login (round 6) ----
  // Fortune (2026-11-06): on any login the Ask Kopa AI thread starts
  // fresh and never first shows old questions. The login dispatch
  // (Auth.jsx / AppLock.jsx) removes the stored session id and fires
  // 'kopabook:login-clear'; this widget owns the server call. The
  // in-flight clear promise is the no-flash guard: loadHistory and
  // poll await it and re-check the session id before appending
  // anything, so a chat opened within milliseconds of an unlock
  // cannot paint stale rows.
  let loginClearPromise = null;
  // Round 9: the keypad-open flag. On phones the layout viewport does
  // not always shrink when the keypad opens (iOS), so the widget tracks
  // the visual viewport separately (applyKeyboardOffset) and treats a
  // covered viewport as short, even when innerHeight still says 800.
  let keyboardOpen = false;
  let isOpen = false;
  let unread = 0;
  let soundOn = safeStoreGet(localStorage, 'fva_chat_sound') !== 'off';
  let rated = false;
  let pickerOutsideWired = false;
  let proactiveShown = safeStoreGet(sessionStorage, 'fva_proactive_' + SITE_ID) === '1';

  // Merged in-app chat (KopaBook only): one thread, two doors.
  // 'ai' = Ask Kopa AI (the shop's AI assistant), 'support' = Kopa Support
  // (platform help from the FVA70K team). Signed-out visitors never see this.
  const IS_KOPABOOK = SITE_ID === 'kopabook';

  // ---- In-app shell marker (round 3: launcher over the bottom nav) ----
  // The app stylesheet lifts the launcher clear of the mobile bottom nav
  // only under body.kb-in-app. Round 3 added that class at script load
  // (on an /app route) and when the signed-in owner context arrived via
  // window.setFVAChatOwner. Round 4: that is not enough. The app is a
  // SPA, so after an in-app navigation from a signed-out page the script
  // never re-runs, the class is never added, the bottom:84px lift never
  // applies, and the launcher sits at bottom:16px over the More tab
  // (live 23:47-23:49, on round-3 code). So the check is route-aware
  // inside markInApp itself, and it re-runs on every SPA navigation
  // (pushState / replaceState / popstate / hashchange), when the owner
  // context arrives, and whenever the chat opens.
  function isAppRoute() {
    try {
      const p = String(window.location && window.location.pathname || "");
      return p.indexOf("/app") === 0 && p.indexOf("/app/receipt") !== 0;
    } catch (e) { return false; }
  }
  function markInApp() {
    try {
      if (!IS_KOPABOOK) return;
      if (!isAppRoute() && !isOwnerMode()) return;
      if (document && document.body && document.body.classList) document.body.classList.add("kb-in-app");
    } catch (e) {}
  }
  try {
    if (IS_KOPABOOK && window.location && isAppRoute()) markInApp();
  } catch (e) {}
  try {
    if (IS_KOPABOOK && window.history) {
      const origPush = window.history.pushState;
      const origReplace = window.history.replaceState;
      if (typeof origPush === "function") {
        window.history.pushState = function () {
          const r = origPush.apply(this, arguments);
          try { markInApp(); } catch (e) {}
          return r;
        };
      }
      if (typeof origReplace === "function") {
        window.history.replaceState = function () {
          const r = origReplace.apply(this, arguments);
          try { markInApp(); } catch (e) {}
          return r;
        };
      }
      if (typeof window.addEventListener === "function") {
        window.addEventListener("popstate", markInApp);
        window.addEventListener("hashchange", markInApp);
        window.addEventListener("resize", function () { try { if (isOpen) { applyNarrowSheet(); applyKeyboardOffset(); applyTabInset(); } } catch (e) {} });
      }
    }
  } catch (e) {}
  if (IS_KOPABOOK) {
    try {
      const prevSetOwner = window.setFVAChatOwner;
      window.setFVAChatOwner = function (ctx) {
        try {
          if (typeof prevSetOwner === "function") prevSetOwner(ctx);
          else window.FVAChatOwner = ctx;
        } catch (e) { try { window.FVAChatOwner = ctx; } catch (e2) {} }
        markInApp();
      };
    } catch (e) {}
  }
  // Round 9: keypad-open tracking (all sites, not only KopaBook). The
  // visual viewport shrinks when the keypad opens even where the layout
  // viewport does not (iOS), so listen for it and re-anchor the sheet
  // (applyKeyboardOffset). Registered once at init; the handler only
  // acts while the panel is open.
  try {
    if (typeof window !== "undefined" && window.visualViewport
      && typeof window.visualViewport.addEventListener === "function"
      && typeof window.addEventListener === "function") {
      window.visualViewport.addEventListener("resize", function () {
        try { if (isOpen) { applyKeyboardOffset(); applyTabInset(); } } catch (e) {}
      });
    }
  } catch (e) {}
  let chatMode = '';
  try { chatMode = safeStoreGet(localStorage, 'fva_chat_mode_kopabook') || ''; } catch (e) {}
  if (chatMode !== 'ai' && chatMode !== 'support') chatMode = '';
  let supportState = null;
  let ownerInboxAuthFailed = false;
  let doorPickerShown = false;
  const renderedProposalIds = new Set();

  // ---- Send reliability (Ask Kopa AI / Kopa Support) ----
  // POST /api/chat/send is synchronous: the server awaits the model round
  // trip inside the request (worst case ~38s on the model path, ~1-2s on
  // the deterministic fast path). The widget therefore bounds every send
  // at 45s and never leaves a failure silent: any timeout, network error,
  // non-OK status or ok:false response ends with one visible line in the
  // thread, and the processing note is always removed.
  const SEND_TIMEOUT_MS = 45000;
  const SEND_FAILURE_AI = 'Kopa AI could not answer just now. Your books are safe. Try again.';
  const SEND_FAILURE_SUPPORT = 'Kopa Support could not answer just now. Try again, or ask for a person.';
  // Generation counter for sends: each sendMessage gets a sequence number
  // and the processing note records which send it belongs to, so a late
  // settle from an older send can never remove a newer send's note.
  let sendSeq = 0;
  let typingSeq = 0;
  // Sequence of the send whose reply the poll loop has already delivered.
  // If the send fetch later fails after the reply is already on screen,
  // the failure line is skipped: the user already has their answer.
  let replyDeliveredSeq = 0;

  // ---- Staged thinking display (replaces the bare "Working on it..." note) ----
  // While a send is working, the chat always shows a thinking bubble in
  // the thread: three calm dots plus a plain-word step line that advances
  // on a timer ("Working on it...", "Checking your books...", "Finding
  // Favour's balance...", "Preparing your proposal..."). It appears
  // synchronously in sendMessage — before the fetch starts — so chip taps
  // and Confirm taps show it too (they all funnel through sendMessage),
  // and it always resolves: success, error, abort and timeout all clear
  // it, and a hard fallback timer clears it even if a code path forgets.
  const THINK_STEP_MS = 1750;
  const THINK_FALLBACK_MS = SEND_TIMEOUT_MS + 5000;
  let thinkingSteps = [];
  let thinkingStepIdx = 0;
  let thinkingStepTimer = null;
  let thinkingFallbackTimer = null;
  // Sequence whose bubble the hard fallback already replaced with the
  // one-line failure, so a late send settle cannot add a second one.
  let thinkingFailedSeq = 0;

  // ---- Personal assistant (PA) profile, Ask Kopa AI side ----
  // GET /api/ai/pa returns { ok, assistant: { name, custom_name, voice, language },
  // pa_enabled, cards: [...] }. Fetched once per open in owner mode.
  let paProfile = null;
  let paFetchedThisOpen = false;
  let paCardsRenderedThisOpen = false;
  let localAssistantLanguage = '';
  let activeProposal = null;
  // PA reminder card waiting on its proposal card: { el, btn } or null.
  // Confirm removes it (the reminder is done); Cancel re-enables it.
  let pendingPaCard = null;

  // ---- Live voice (Web Speech API, AI mode, owner mode) ----
  // Listening is a bounded session, never an open-ended loop: every session
  // ends on a final transcript, after a short silence following speech, on a
  // no-speech timeout, on an absolute maximum duration, on an error, or when
  // the user taps Stop. There is deliberately NO auto-restart of an empty
  // session: on iOS (above all in the standalone home-screen view) a
  // recognition session can end instantly with no result and no error, and
  // restarting it forever was the "Listening... never ends" hang.
  const VOICE_TIMING = Object.assign(
    { noSpeech: 9000, silence: 1600, finalGrace: 700, max: 30000 },
    (typeof window !== 'undefined' && window.__FVA_VOICE_TIMING__) || {}
  );
  let voiceMode = false;
  let voiceState = 'idle'; // idle | listening | processing | speaking
  let recognition = null;
  let recognitionRunning = false;
  let recognitionHadResult = false;
  let voiceRestartTimer = null;
  let voiceUnsupportedNoteShownThisOpen = false;
  let langVoiceNoteShown = false;
  let introSpokenThisVoiceSession = false;
  const spokenMessageIds = new Set();
  const spokenTextTurns = new Map();
  let userSendCount = 0;
  let speechQueue = [];
  let speechSpeaking = false;
  let speechWatchdog = null;
  let cachedVoices = [];
  // Spoken answers on/off, per business (business_chat_settings via the PA
  // profile and /api/chat/control). Fully separate from Admin AI settings.
  let speechEnabled = true;
  // One listening session's bookkeeping. listenSession increments on every
  // start and every teardown, so events from a dead session are ignored.
  let listenSession = 0;
  let listenActive = false;
  let listenFinalText = '';
  let listenInterimText = '';
  let listenHeardAnything = false;
  let listenNoSpeechTimer = null;
  let listenSilenceTimer = null;
  let listenMaxTimer = null;

  function getSR() {
    return window.SpeechRecognition || window.webkitSpeechRecognition || null;
  }
  function paAssistant() {
    return (paProfile && paProfile.assistant) || null;
  }
  function paEnabled() {
    return !!paProfile && paProfile.pa_enabled !== false;
  }
  function assistantCustomName() {
    const a = paAssistant();
    if (!paEnabled() || !a || !a.custom_name || !a.name) return '';
    return String(a.name).trim();
  }
  function paLanguage() {
    const a = paAssistant();
    const lang = (a && a.language) || localAssistantLanguage || 'en';
    return ['en', 'pcm', 'ha', 'yo', 'ig'].indexOf(lang) !== -1 ? lang : 'en';
  }

  function resolveLang(language) {
    const map = { en: 'en-NG', pcm: 'en-NG', ha: 'ha-NG', yo: 'yo-NG', ig: 'ig-NG' };
    return map[language] || 'en-NG';
  }

  function voiceGenderMatch(voice, choice) {
    const n = String((voice && voice.name) || '').toLowerCase();
    if (choice === 'ng_female') return n.indexOf('female') !== -1;
    if (choice === 'ng_male') return n.indexOf('male') !== -1 && n.indexOf('female') === -1;
    return false;
  }
  function pickGenderedVoice(list, choice) {
    if (!list || !list.length) return null;
    for (let i = 0; i < list.length; i++) {
      if (voiceGenderMatch(list[i], choice)) return list[i];
    }
    return list[0];
  }
  function resolveVoice(choice, voicesList) {
    const profiles = {
      ng_female: { pitch: 1.1, rate: 1.0 },
      ng_male: { pitch: 0.85, rate: 0.98 },
      default: { pitch: 1, rate: 1 },
    };
    const profile = profiles[choice] || profiles.default;
    if (!choice || choice === 'default' || !profiles[choice]) {
      return { voice: null, pitch: 1, rate: 1 };
    }
    const list = Array.isArray(voicesList) ? voicesList : [];
    const langOf = v => String((v && v.lang) || '').toLowerCase();
    const ng = list.filter(v => langOf(v).indexOf('en-ng') === 0);
    if (ng.length) return { voice: pickGenderedVoice(ng, choice), pitch: profile.pitch, rate: profile.rate };
    const english = list.filter(v => langOf(v).indexOf('en') === 0);
    if (english.length) {
      const tier = v => {
        const l = langOf(v);
        if (l.indexOf('en-gb') === 0) return 0;
        if (l.indexOf('en-us') === 0) return 1;
        return 2;
      };
      const sorted = english.slice().sort((a, b) => tier(a) - tier(b));
      let chosen = null;
      for (let i = 0; i < sorted.length; i++) {
        if (voiceGenderMatch(sorted[i], choice)) { chosen = sorted[i]; break; }
      }
      return { voice: chosen || sorted[0], pitch: profile.pitch, rate: profile.rate };
    }
    return { voice: null, pitch: profile.pitch, rate: profile.rate };
  }

  // Voice for a specific utterance language: match the language first,
  // apply gender resolution inside that pool, else fall back to the
  // English resolution above.
  function resolveVoiceDetailed(choice, voicesList, langTag) {
    const primary = String(langTag || 'en-NG').split('-')[0].toLowerCase();
    if (!choice || choice === 'default') {
      return { voice: null, pitch: 1, rate: 1, matchedLang: primary === 'en' };
    }
    if (primary !== 'en') {
      const list = Array.isArray(voicesList) ? voicesList : [];
      const matching = list.filter(v => String((v && v.lang) || '').toLowerCase().split('-')[0] === primary);
      if (matching.length) {
        const base = resolveVoice(choice, []);
        return { voice: pickGenderedVoice(matching, choice), pitch: base.pitch, rate: base.rate, matchedLang: true };
      }
      const fb = resolveVoice(choice, list);
      return { voice: fb.voice, pitch: fb.pitch, rate: fb.rate, matchedLang: false };
    }
    const r = resolveVoice(choice, voicesList);
    return { voice: r.voice, pitch: r.pitch, rate: r.rate, matchedLang: true };
  }

  window.__FVA_VOICE_TEST__ = {
    resolveVoice, resolveLang, splitSpeechText,
    getVoiceState: () => ({ voiceMode, voiceState, speechEnabled, listenActive, recognitionRunning, speechSpeaking, queued: speechQueue.length }),
    setSpeechEnabled: on => setSpeechEnabled(on, false),
    timing: VOICE_TIMING,
  };

  function refreshCachedVoices() {
    try {
      if ('speechSynthesis' in window) {
        const v = window.speechSynthesis.getVoices();
        if (v && v.length) cachedVoices = v;
      }
    } catch (e) {}
    return cachedVoices;
  }
  if ('speechSynthesis' in window && window.speechSynthesis && typeof window.speechSynthesis.addEventListener === 'function') {
    try { window.speechSynthesis.addEventListener('voiceschanged', refreshCachedVoices); } catch (e) {}
  }

  function detectLanguageSwitch(text) {
    const raw = String(text || '');
    const names = { english: 'en', pidgin: 'pcm', hausa: 'ha', yoruba: 'yo', igbo: 'ig' };
    let found = '';
    const bare = raw.trim().toLowerCase().replace(/[.!]+$/, '');
    if (names[bare]) found = names[bare];
    if (!found) {
      const m = raw.toLowerCase().match(/(?:speak|talk|switch|change|use|reply|respond|answer|continue|in|to)\s+(?:to\s+|in\s+)?(english|pidgin|hausa|yoruba|igbo)\b/);
      if (m && names[m[1]]) found = names[m[1]];
    }
    if (found) {
      localAssistantLanguage = found;
      const a = paAssistant();
      if (a) a.language = found;
    }
    return found;
  }

  function scrollMessagesToBottom(wrap) {
    if (!wrap) return;
    // Instant jump, then re-assert after layout settles. A proposal card
    // (or a long reply) is taller than the messages viewport, and a smooth
    // scroll alone can stop short, leaving the card's Confirm/Cancel
    // buttons below the fold. The rAF re-scroll covers the paint, and the
    // 300ms re-scroll covers late layout (fonts, cards painting in).
    // One pending timer per wrap: a newer render replaces the older one.
    const jump = () => { try { wrap.scrollTop = wrap.scrollHeight; } catch (e) {} };
    jump();
    if (typeof requestAnimationFrame === 'function') {
      try { requestAnimationFrame(jump); } catch (e) {}
    }
    try {
      if (wrap._fvaScrollTimer) clearTimeout(wrap._fvaScrollTimer);
      wrap._fvaScrollTimer = setTimeout(jump, 300);
    } catch (e) {}
  }

  function routeSide() {
    const p = window.location.pathname;
    if (p === '/app/chat/ai') return 'ai';
    if (p === '/app/chat/support') return 'support';
    if (p === '/app/chat') return 'home';
    return null;
  }
  function chatRouteFor(mode) {
    return mode === 'ai' ? '/app/chat/ai' : mode === 'support' ? '/app/chat/support' : '/app/chat';
  }
  function modeName(mode) { return mode === 'ai' ? 'Ask Kopa AI' : 'Kopa Support'; }
  function botLabel() {
    if (IS_KOPABOOK && isOwnerMode()) {
      if (chatMode === 'ai') return assistantCustomName() || 'Kopa AI';
      return 'Kopa Bot';
    }
    return BOT_NAME;
  }
  function navigateChatRoute(mode) {
    const target = chatRouteFor(mode);
    if (window.location.pathname !== target) { window.location.href = target; return true; }
    return false;
  }

  const EMOJIS = ['😀','😁','😂','🤣','😊','😍','👍','👏','🙏','❤️','🔥','✅','❌','👋','🎉','💯','🤔','😢','😮','👀'];

  // Inject CSS
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = (API_BASE || '') + '/fvachat.css';
  document.head.appendChild(link);

  // Sound: simple beep via Web Audio
  let audioCtx = null;
  function playSound() {
    if (!soundOn) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.connect(g); g.connect(audioCtx.destination);
      o.frequency.value = 880; o.type = 'sine';
      g.gain.setValueAtTime(0.15, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.3);
      o.start(); o.stop(audioCtx.currentTime + 0.3);
    } catch (e) {}
  }

  // Build widget
  const btn = document.createElement('button');
  btn.id = 'fva-chat-btn';
  btn.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg><span id="fva-chat-badge">0</span>';
  btn.setAttribute('aria-label', 'Open live chat');
  document.body.appendChild(btn);

  const win = document.createElement('div');
  win.id = 'fva-chat-window';
  win.innerHTML =
    '<div id="fva-chat-header">' +
      '<div><div class="title" id="fva-chat-title">' + escapeHtml(BUSINESS_NAME) + '</div>' +
      '<div class="status"><span class="dot"></span><span id="fva-chat-status">Online</span></div></div>' +
      '<div style="display:flex;gap:8px;align-items:center;">' +
        '<button id="fva-chat-sound" aria-label="Toggle sound" title="Sound on/off" style="background:none;border:none;color:white;font-size:18px;cursor:pointer;"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg></button>' +
        '<button id="fva-chat-menu" aria-label="Chat options" aria-haspopup="menu" aria-expanded="false" style="background:none;border:none;color:white;font-size:18px;cursor:pointer;"><svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg></button>' +
        '<button id="fva-chat-close" aria-label="Close chat"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>' +
      '</div>' +
    '</div>' +
    '<div id="fva-chat-menu-dropdown" role="menu" style="display:none;">' +
      '<button data-action="transcript">Email transcript</button>' +
      '<button data-action="end">End chat</button>' +
      '<button data-action="whatsapp">Switch to WhatsApp</button>' +
    '</div>' +
    '<div id="fva-chat-body" style="display:flex;flex-direction:column;flex:1;min-height:0;"></div>';
  document.body.appendChild(win);
  const body = win.querySelector('#fva-chat-body');

  // Proactive invite bubble
  const invite = document.createElement('div');
  invite.id = 'fva-chat-invite';
  invite.innerHTML = '<div style="font-weight:700;margin-bottom:4px;">👋 Need help?</div><div style="font-size:13px;">' + escapeHtml(BOT_NAME) + ' is here to answer your questions!</div><button id="fva-invite-go">Chat now</button><button id="fva-invite-no"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>';
  invite.style.display = 'none';
  document.body.appendChild(invite);

  btn.addEventListener('click', () => {
    if (isOpen) { closeChat(); return; }
    // In the signed-in app, the chat button routes to the merged chat home
    // (the two doors) unless we are already on a chat route.
    if (IS_KOPABOOK && isOwnerMode() && !routeSide()) { navigateChatRoute('home'); return; }
    openChat();
  });
  win.querySelector('#fva-chat-close').addEventListener('click', closeChat);
  win.querySelector('#fva-chat-sound').addEventListener('click', toggleSound);
  win.querySelector('#fva-chat-menu').addEventListener('click', toggleMenu);
  win.querySelectorAll('#fva-chat-menu-dropdown button').forEach(b => {
    b.addEventListener('click', () => handleMenuAction(b.getAttribute('data-action')));
  });

  invite.querySelector('#fva-invite-go').addEventListener('click', () => { invite.style.display = 'none'; openChat(); });
  invite.querySelector('#fva-invite-no').addEventListener('click', () => { invite.style.display = 'none'; });

  // Round 6: clear the thread on login (handleLoginClear, next to
  // loadHistory). Registered at init so the event is caught even
  // when the panel is closed.
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('kopabook:login-clear', handleLoginClear);
  }

  function toggleSound() {
    soundOn = !soundOn;
    safeStoreSet(localStorage, 'fva_chat_sound', soundOn ? 'on' : 'off');
    win.querySelector('#fva-chat-sound').classList.toggle('muted', !soundOn);
  }
  if (!soundOn) win.querySelector('#fva-chat-sound').classList.add('muted');

  // Chat options sheet (Email transcript / End chat / Switch to
  // WhatsApp) must NEVER show when the chat opens. It opens only from
  // the header menu (⋮) button, and every open/close/mode change
  // resets it shut (Fortune, 1 Jan 2027 screenshot).
  function hideChatMenu() {
    try {
      const dd = win.querySelector('#fva-chat-menu-dropdown');
      if (dd) { dd.classList.remove('fva-menu-open'); dd.style.display = 'none'; }
      const mb = win.querySelector('#fva-chat-menu');
      if (mb) mb.setAttribute('aria-expanded', 'false');
    } catch (e) {}
  }
  function toggleMenu(ev) {
    if (ev) ev.stopPropagation();
    const dd = win.querySelector('#fva-chat-menu-dropdown');
    const opening = !dd.classList.contains('fva-menu-open');
    dd.classList.toggle('fva-menu-open', opening);
    dd.style.display = opening ? 'block' : 'none';
    win.querySelector('#fva-chat-menu').setAttribute('aria-expanded', opening ? 'true' : 'false');
  }
  document.addEventListener('click', (ev) => {
    const dd = win.querySelector('#fva-chat-menu-dropdown');
    if (dd && dd.classList.contains('fva-menu-open') && !dd.contains(ev.target)) hideChatMenu();
  });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') hideChatMenu(); });

  function handleMenuAction(action) {
    hideChatMenu();
    if (action === 'transcript') emailTranscript();
    else if (action === 'end') endChat();
    else if (action === 'whatsapp') window.open('https://wa.me/2348130244617', '_blank');
  }

  // Round 4: enforce the narrow-phone full sheet inline. The stylesheet
  // rule exists, but on the phone the panel still rendered as a floating
  // card (rounded corners, support page above it), consistent with a
  // stale cached fvachat.css. Inline styles beat any cached sheet, so
  // the sheet is guaranteed at 480px and below. Cleared on close and
  // whenever the viewport is wider, so the desktop floating card is
  // untouched.
  // Round 10 (23 Nov 2026): the sheet bottom is calc(95px + the
  // bottom safe-area inset), not a fixed 88px. The mobile nav is
  // 77px tall before its own inset padding, so 88px cleared it by
  // only 11px with no inset and sat on/inside it on a real iPhone.
  // 95px = 77px nav + 18px daylight, scaled by the same inset the
  // nav adds, so the clearance is 18px at any inset.
  function applyNarrowSheet() {
    try {
      if (window.innerWidth <= 480) {
        win.style.left = "0"; win.style.right = "0";
        win.style.top = "0"; win.style.bottom = "0";
        win.style.width = "auto"; win.style.maxWidth = "none";
        win.style.height = "auto"; win.style.maxHeight = "none";
        win.style.borderRadius = "0";
        // The keypad is open: the lift applied by applyKeyboardOffset
        // must survive a re-assert (open, resize), or the sheet drops
        // back under the keypad.
        if (keyboardOpen) {
          try {
            const vv = window.visualViewport;
            const covered = window.innerHeight - vv.height - (vv.offsetTop || 0);
            if (covered > 80) {
              win.style.bottom = covered + "px";
              win.style.top = Math.max(0, vv.offsetTop || 0) + "px";
            }
          } catch (e) {}
        }
      } else {
        clearNarrowSheet();
      }
    } catch (e) {}
  }
  function clearNarrowSheet() {
    try {
      win.style.left = ""; win.style.right = ""; win.style.top = ""; win.style.bottom = "";
      win.style.width = ""; win.style.maxWidth = ""; win.style.height = ""; win.style.maxHeight = "";
      win.style.borderRadius = "";
    } catch (e) {}
  }

  // Round 9: short viewports. The thread collapses when the viewport
  // is short (keypad open, short window): the panel chrome eats the
  // whole sheet, so the messages column keeps no room. Short means a
  // layout height of 560px or less, or the keypad covering the viewport
  // (tracked separately, because on iOS the layout height never moves).
  function isShortViewport() {
    try {
      if (keyboardOpen) return true;
      if (window.innerHeight && window.innerHeight <= 560) return true;
    } catch (e) {}
    return false;
  }
  // Round 9: keypad re-anchor. On iOS the layout viewport does not
  // shrink when the keypad opens, so a sheet anchored to its bottom
  // sits under the keypad and the composer is unreachable. The visual
  // viewport does shrink: lift the sheet by exactly the covered height
  // so the composer stays above the keypad, and mark the window so the
  // short-height chrome rules apply. Only in sheet mode (480px and
  // below) while the panel is open. When the keypad closes, the sheet
  // is restored by applyNarrowSheet. If there is no visual viewport
  // (desktop, older browsers, tests) this is a no-op.
  function applyKeyboardOffset() {
    try {
      if (!window.visualViewport || window.innerWidth > 480 || !isOpen) {
        if (keyboardOpen) { keyboardOpen = false; win.classList.remove("fva-keyboard"); applyNarrowSheet(); }
        return;
      }
      const vv = window.visualViewport;
      const covered = window.innerHeight - vv.height - (vv.offsetTop || 0);
      if (covered > 80) {
        keyboardOpen = true;
        win.classList.add("fva-keyboard");
        // Round 10: same 95px + inset base as applyNarrowSheet, plus
        // the keypad-covered height (was a fixed 88px + covered).
        win.style.bottom = covered + "px";
        win.style.top = Math.max(0, vv.offsetTop || 0) + "px";
      } else if (keyboardOpen) {
        keyboardOpen = false;
        win.classList.remove("fva-keyboard");
        applyNarrowSheet();
      }
    } catch (e) {}
  }

  // Returns true when the panel is open, false when opening failed.
  // Callers (Chat.jsx) treat false as not-ready and keep polling with
  // a visible retry; openChat never throws synchronously any more, so
  // one failure can never kill the caller's wait loop. On an unexpected
  // failure the panel is still marked open, so the user sees the panel
  // instead of nothing, and the next open attempt rebuilds its body.
  function openChat(requestedMode) {
    try {
    // Opening the chat inside the app always re-marks the shell, so the
    // launcher and panel sit clear of the bottom nav even if the page
    // was reached by an SPA navigation the load-time check never saw.
    if (IS_KOPABOOK) markInApp();
    paFetchedThisOpen = false;
    paCardsRenderedThisOpen = false;
    voiceUnsupportedNoteShownThisOpen = false;
    langVoiceNoteShown = false;
    activeProposal = null;
    if (IS_KOPABOOK && isOwnerMode()) {
      const side = routeSide();
      if (requestedMode === 'ai' || requestedMode === 'support') setChatMode(requestedMode, true);
      else if (side === 'ai' || side === 'support') setChatMode(side, true);
    }
    isOpen = true;
    hideChatMenu();
    win.classList.remove('fva-ended');
    win.classList.add('open');
    applyNarrowSheet();
    // The launcher becomes the big × while open and sits over the bottom
    // navigation; hide it while the window is open. The header ×
    // (#fva-chat-close) is the close control. Restored on close.
    btn.style.display = 'none';
    btn.innerHTML = '×<span id="fva-chat-badge">0</span>';
    unread = 0; updateBadge();
    invite.style.display = 'none';
    if (!sessionId) {
      // Signed-in owners never see the public name prompt: the server
      // already knows who they are.
      if (IS_KOPABOOK && isOwnerMode()) { startSession(); }
      else { showNamePrompt(); }
    }
    else { showChatUI(); startPolling(); }
    return true;
    } catch (e) {
      try { isOpen = true; hideChatMenu(); win.classList.add('open'); } catch (e2) {}
      return false;
    }
  }

  function setChatMode(mode, silent) {
    if (mode !== 'ai' && mode !== 'support') return;
    chatMode = mode;
    hideChatMenu();
    hideEmojiPicker();
    hideChatRating();
    try { localStorage.setItem('fva_chat_mode_kopabook', mode); } catch (e) {}
    updateHeaderPersona();
    renderModeTabs();
    if (!silent) {
      appendModeNote('You are now talking to ' + modeName(mode) + '. Your conversation stays here.');
      showInitialQuickReplies();
    }
  }

  // Reaction-panel fix (23 Nov 2026): the emoji picker and the rating
  // panel are overlays, not part of the message thread, so every path
  // that changes what the panel shows must hide them explicitly. The
  // picker used to strand open once its only toggle (the composer
  // emoji button) disappeared with the input area at chat end, and the
  // "Thanks for your feedback!" text was never hidden by any code.
  function hideEmojiPicker() {
    try {
      const p = body.querySelector('#fva-emoji-picker');
      if (p) p.style.display = 'none';
    } catch {}
  }

  function hideChatRating() {
    try {
      win.classList.remove('fva-ended');
      const r = body.querySelector('#fva-chat-rating');
      if (r) r.style.display = 'none';
    } catch {}
  }

  function switchMode(mode) {
    if (!IS_KOPABOOK || !isOwnerMode()) return;
    if (mode === chatMode) return;
    if (mode !== 'ai') stopVoiceMode();
    setChatMode(mode, false);
    if (mode === 'ai') { loadPaProfile(); renderPaCards(); updateVoiceControls(); }
    // Keep the address bar on the clean route for the active side.
    const target = chatRouteFor(mode);
    if (routeSide() && window.location.pathname !== target) {
      try { window.history.pushState({}, '', target); } catch (e) {}
    }
    const dp = body.querySelector('#fva-door-picker');
    if (dp) dp.style.display = 'none';
  }

  function updateHeaderPersona() {
    const title = win.querySelector('#fva-chat-title');
    const status = win.querySelector('#fva-chat-status');
    if (!title) return;
    if (IS_KOPABOOK && isOwnerMode()) {
      const custom = chatMode === 'ai' ? assistantCustomName() : '';
      title.textContent = custom || (chatMode ? modeName(chatMode) : 'Chat');
      if (status) {
        status.textContent = chatMode === 'ai'
          ? 'Your shop assistant, automated'
          : chatMode === 'support' ? supportStatusText() : 'Choose a side to start';
      }
    } else {
      title.textContent = BUSINESS_NAME;
    }
  }

  function isPlatformOwnerMode() {
    if (!IS_KOPABOOK) return false;
    const ctx = getOwnerCtx();
    return !!ctx && ctx.isPlatformAdmin === true;
  }

  function supportStatusText() {
    if (isPlatformOwnerMode() && !ownerInboxAuthFailed) return 'Support inbox: cases from business owners';
    if (!supportState) return 'Kopa Bot is answering';
    if (supportState.agentName && (supportState.handledBy === 'human' || supportState.assignedTo)) {
      return supportState.agentName + ' from the KopaBook team has joined';
    }
    if (supportState.handledBy === 'human' || supportState.assignedTo) {
      return 'A person from the KopaBook team has joined';
    }
    if (supportState.needsHuman) return 'Waiting for a human from the KopaBook team';
    if (supportState.caseStatus === 'resolved') return 'The team marked this support case resolved';
    if (supportState.caseStatus === 'closed') return 'This support case is closed. Sending a message starts a new case';
    if (supportState.status === 'closed') return 'Kopa Bot is answering';
    return 'Kopa Bot is answering';
  }

  // Round 5: the tab-row inset. The tab row is in-flow, but in-flow
  // alone does not stop a bubble being clipped by it: the messages
  // container starts exactly on the tab row's bottom edge, so on a long
  // thread any scroll offset slices the topmost bubble's first line
  // exactly at the pills (13 live screenshots, 00:55-01:36 WAT). The
  // fix separates the scroller's clip edge from the row by a full
  // tab-row height: while the tabs are shown, the window carries
  // .fva-tabs-on and the thread containers get a 48px top margin
  // (row measures 46px at 390px). Enforced inline here, not only in
  // the sheet, so a stale cached fvachat.css cannot defeat it (the
  // round-4 lesson for the full sheet). Gated on the tabs actually
  // being shown, so public chats with no tab row get no dead band.
  // The same 48px lives in fvachat.css as the backstop rule.
  var TAB_ROW_INSET_PX = 48;
  // Round 9: while the viewport is short (keypad open, short window)
  // the full 48px inset costs a third of the thread. 16px still keeps
  // the scroller's clip edge a clear gap below the pills, so a bubble
  // can never read as half hidden behind them, and the thread keeps
  // the room. The sheet carries the same 16px as a backstop.
  var TAB_ROW_INSET_SHORT_PX = 16;
  function applyTabInset() {
    try {
      const tabs = body.querySelector('#fva-mode-tabs');
      if (!tabs) return;
      // The tabs are shown exactly when the owner mode gate in
      // renderModeTabs passes, so derive the inset from that same gate
      // instead of reading the row's display back (which is only
      // reliable after renderModeTabs has set it inline).
      const on = !!(IS_KOPABOOK && isOwnerMode());
      win.classList.toggle('fva-tabs-on', on);
      ['#fva-chat-messages', '#fva-case-history', '#fva-owner-inbox'].forEach(sel => {
        const el = body.querySelector(sel);
        if (el) el.style.marginTop = on ? TAB_ROW_INSET_PX + 'px' : '';
      });
      // Round 9: short viewport, short inset. Applied after the 48px
      // enforcement above, so the 48px line stays the default and the
      // short inset only ever replaces it while the viewport is short.
      if (on && isShortViewport()) {
        ['#fva-chat-messages', '#fva-case-history', '#fva-owner-inbox'].forEach(sel => {
          const el = body.querySelector(sel);
          if (el) el.style.marginTop = TAB_ROW_INSET_SHORT_PX + 'px';
        });
      }
    } catch (e) {}
  }

  function renderModeTabs() {
    const tabs = body.querySelector('#fva-mode-tabs');
    if (!tabs) return;
    if (!(IS_KOPABOOK && isOwnerMode())) { tabs.style.display = 'none'; applyTabInset(); return; }
    tabs.style.display = 'flex';
    tabs.querySelectorAll('button').forEach(b => {
      b.classList.toggle('active', b.getAttribute('data-mode') === chatMode);
    });
    const st = body.querySelector('#fva-support-status');
    if (st) {
      if (chatMode === 'support') { st.style.display = 'block'; st.textContent = supportStatusText(); }
      else st.style.display = 'none';
    }
    const tools = body.querySelector('#fva-support-tools');
    if (tools) {
      if (chatMode === 'support' && isPlatformOwnerMode() && !ownerInboxAuthFailed) tools.style.display = 'none';
      else tools.style.display = chatMode === 'support' ? 'block' : 'none';
    }
    if (chatMode !== 'support') closeCaseHistory();
    if (chatMode === 'support' && isPlatformOwnerMode() && !ownerInboxAuthFailed) openOwnerInbox();
    else {
      if (chatMode !== 'support') ownerInboxAuthFailed = false;
      closeOwnerInbox();
    }
    renderPaCards();
    updateVoiceControls();
    applyTabInset();
  }

  function showDoorPicker() {
    const dp = body.querySelector('#fva-door-picker');
    if (!dp || doorPickerShown) return;
    doorPickerShown = true;
    if (isPlatformOwnerMode()) {
      const supportDesc = dp.querySelector('.fva-door-btn[data-mode="support"] span');
      if (supportDesc) supportDesc.textContent = 'Your support inbox. Read and reply to cases from business owners.';
    }
    dp.style.display = 'none'; return;
    dp.querySelectorAll('.fva-door-btn').forEach(b => {
      b.addEventListener('click', () => {
        dp.style.display = 'none';
        setChatMode(b.getAttribute('data-mode'), false);
        const target = chatRouteFor(chatMode);
        if (routeSide() && window.location.pathname !== target) {
          try { window.history.pushState({}, '', target); } catch (e) {}
        }
      });
    });
  }

  function showInitialQuickReplies() {
    if (!(IS_KOPABOOK && isOwnerMode()) || !chatMode) return;
    if (chatMode === 'support' && isPlatformOwnerMode()) return;
    if (chatMode === 'ai') showQuickReplies(['Record a sale', 'Record an expense', "Today's sales", 'Who owes me']);
    else showQuickReplies(['Pricing', 'Features', 'How to start', 'Talk to human']);
  }

  function afterOwnerUI() {
    if (!(IS_KOPABOOK && isOwnerMode())) return;
    updateHeaderPersona();
    renderModeTabs();
    loadPaProfile();
    if (!chatMode && !routeSide()) { setChatMode('ai', true); }
    else showInitialQuickReplies();
  }

  // ---- PA profile and cards ----
  async function loadPaProfile() {
    if (!IS_KOPABOOK || !isOwnerMode()) return null;
    if (paFetchedThisOpen) return paProfile;
    paFetchedThisOpen = true;
    try {
      const res = await fetch((API_BASE || '') + '/api/ai/pa');
      const data = await res.json().catch(() => null);
      if (data && (data.assistant || data.cards || data.pa_enabled !== undefined)) {
        paProfile = data;
        const a = data.assistant;
        if (a && typeof a.speech_enabled === 'boolean') {
          speechEnabled = a.speech_enabled;
          if (!speechEnabled) cancelSpeech({ keepConversation: false });
          updateSpeechButtonState();
        }
      }
    } catch (e) {}
    updateHeaderPersona();
    renderPaCards();
    updateVoiceControls();
    return paProfile;
  }

  function renderPaCards() {
    if (!IS_KOPABOOK || !isOwnerMode() || chatMode !== 'ai') return;
    if (paCardsRenderedThisOpen || !paEnabled()) return;
    const cards = Array.isArray(paProfile.cards) ? paProfile.cards : [];
    const wrap = body.querySelector('#fva-chat-messages');
    if (!wrap) return;
    paCardsRenderedThisOpen = true; wrap.querySelectorAll('.fva-pa-card').forEach(el => el.remove());
    if (!cards.length) return;
    cards.forEach(card => {
      if (card) wrap.appendChild(buildPaCard(card));
    });
    scrollMessagesToBottom(wrap);
  }

  function buildPaCard(card) {
    const el = document.createElement('div');
    el.className = 'fva-pa-card';
    if (card.type) el.setAttribute('data-pa-type', String(card.type));
    if (card.id !== undefined && card.id !== null) el.setAttribute('data-pa-id', String(card.id));

    const text = document.createElement('div');
    text.className = 'fva-pa-card-text';
    text.textContent = card.text || '';
    el.appendChild(text);

    const err = document.createElement('div');
    err.className = 'fva-pa-card-error';
    err.style.display = 'none';

    if (card.type === 'briefing') {
      const actions = document.createElement('div');
      actions.className = 'fva-pa-card-actions';
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'fva-pa-btn fva-pa-btn-primary';
      b.textContent = 'Brief me';
      b.addEventListener('click', () => sendMessage('Brief me'));
      actions.appendChild(b);
      el.appendChild(actions);
    } else if (card.type === 'reminder_due') {
      const actions = document.createElement('div');
      actions.className = 'fva-pa-card-actions';
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'fva-pa-btn fva-pa-btn-primary';
      b.textContent = 'Mark done';
      b.addEventListener('click', async () => {
        b.disabled = true;
        err.style.display = 'none';
        try {
          const res = await fetch((API_BASE || '') + '/api/ai/pa', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'reminder_done', reminder_id: card.reminder_id, sessionId }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || (data && data.ok === false)) throw new Error('failed');
          // Guardrail: /api/ai/pa now returns a proposal, never a direct
          // update. Show its Confirm card; the PA card goes away only
          // when the owner taps Confirm, or its button returns on Cancel.
          if (data && data.proposal) {
            pendingPaCard = { el, btn: b };
            renderProposalCard(data.proposal);
          } else {
            el.remove();
          }
        } catch (e) {
          b.disabled = false;
          err.textContent = 'Could not mark that done. Please try again.';
          err.style.display = 'block';
        }
      });
      actions.appendChild(b);
      el.appendChild(actions);
    } else {
      const dismiss = document.createElement('button');
      dismiss.type = 'button';
      dismiss.className = 'fva-pa-dismiss';
      dismiss.textContent = '×';
      dismiss.setAttribute('aria-label', 'Dismiss');
      dismiss.addEventListener('click', () => el.remove());
      el.appendChild(dismiss);
    }
    el.appendChild(err);
    return el;
  }

  // ---- Live voice engine ----
  function setVoiceChip(text) {
    const chip = body.querySelector('#fva-voice-chip');
    if (!chip) return;
    if (!text) { chip.style.display = 'none'; chip.textContent = ''; return; }
    chip.style.display = 'inline-flex';
    chip.textContent = text;
  }
  function updateVoiceButtonState() {
    const b = body.querySelector('#fva-voice-btn');
    if (!b) return;
    b.innerHTML = voiceMode ? '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>' : '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/></svg>';
    b.classList.toggle('active', !!voiceMode);
    b.classList.toggle('listening', !!(voiceMode && voiceState === 'listening'));
    b.setAttribute('aria-label', voiceMode ? 'Stop voice mode' : 'Start voice mode');
    b.setAttribute('aria-pressed', voiceMode ? 'true' : 'false');
  }
  function updateSpeechButtonState() {
    const b = body.querySelector('#fva-speech-btn');
    if (!b) return;
    b.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4V5Z"/>' + (speechEnabled ? '<path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/>' : '<line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/>') + '</svg>';
    b.classList.toggle('muted', !speechEnabled);
    b.setAttribute('aria-label', speechEnabled ? 'Mute assistant voice' : 'Unmute assistant voice');
    b.setAttribute('aria-pressed', speechEnabled ? 'false' : 'true');
  }

  function persistSpeechEnabled() {
    try {
      fetch((API_BASE || '') + '/api/chat/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set_assistant_speech', enabled: speechEnabled }),
      }).catch(() => {});
    } catch (e) {}
  }

  function setSpeechEnabled(on, persist = true) {
    speechEnabled = !!on;
    if (!speechEnabled) cancelSpeech({ keepConversation: true });
    updateSpeechButtonState();
    if (persist) persistSpeechEnabled();
  }

  function toggleSpeech() {
    setSpeechEnabled(!speechEnabled, true);
  }

  function updateVoiceControls() {
    const area = body.querySelector('#fva-chat-input-area');
    if (!area) return;
    const eligible = IS_KOPABOOK && isOwnerMode() && chatMode === 'ai';
    let btnEl = body.querySelector('#fva-voice-btn');
    let speechBtn = body.querySelector('#fva-speech-btn');
    if (!eligible) {
      if (voiceMode) stopVoiceMode();
      btnEl = body.querySelector('#fva-voice-btn');
      if (btnEl) btnEl.remove();
      speechBtn = body.querySelector('#fva-speech-btn');
      if (speechBtn) speechBtn.remove();
      setVoiceChip('');
      return;
    }
    if (!getSR()) {
      if (btnEl) btnEl.remove();
      if (speechBtn) speechBtn.remove();
      setVoiceChip('');
      if (!voiceUnsupportedNoteShownThisOpen && body.querySelector('#fva-chat-messages')) {
        voiceUnsupportedNoteShownThisOpen = true;
        appendModeNote('Voice typing is not available in this view. Open KopaBook in your browser or type instead.');
      }
      return;
    }
    const inputEl = body.querySelector('#fva-chat-input');
    if (!btnEl) {
      btnEl = document.createElement('button');
      btnEl.type = 'button';
      btnEl.id = 'fva-voice-btn';
      btnEl.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/></svg>';
      btnEl.setAttribute('aria-label', 'Start voice mode');
      btnEl.addEventListener('click', toggleVoiceMode);
      if (inputEl) area.insertBefore(btnEl, inputEl);
      else area.appendChild(btnEl);
    }
    // Speaker/mute control for spoken answers. Only meaningful when the
    // device can speak at all; speech failure elsewhere degrades silently.
    if (!speechBtn && 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function') {
      speechBtn = document.createElement('button');
      speechBtn.type = 'button';
      speechBtn.id = 'fva-speech-btn';
      speechBtn.addEventListener('click', toggleSpeech);
      if (inputEl) area.insertBefore(speechBtn, inputEl);
      else area.appendChild(speechBtn);
    }
    btnEl.style.display = '';
    if (speechBtn) speechBtn.style.display = '';
    updateVoiceButtonState();
    updateSpeechButtonState();
  }

  function toggleVoiceMode() {
    if (voiceMode) stopVoiceMode();
    else startVoiceMode();
  }

  function startVoiceMode() {
    if (voiceMode) return;
    if (!(IS_KOPABOOK && isOwnerMode() && chatMode === 'ai')) return;
    if (!getSR()) { updateVoiceControls(); return; }
    loadPaProfile();
    voiceMode = true;
    introSpokenThisVoiceSession = false;
    voiceState = 'processing';
    updateVoiceButtonState();
    setVoiceChip('Listening...');
    const custom = assistantCustomName();
    const profileA = paAssistant();
    if (profileA && typeof profileA.speech_enabled === 'boolean') speechEnabled = profileA.speech_enabled;
    if (custom && speechEnabled && 'speechSynthesis' in window) {
      introSpokenThisVoiceSession = true;
      enqueueSpeech('Hi, this is ' + custom + '.');
      // Listening starts when the introduction finishes (queue onend path).
      if (!speechSpeaking && !speechQueue.length) startListening();
    } else {
      startListening();
    }
  }

  function clearListenTimers() {
    if (listenNoSpeechTimer) { clearTimeout(listenNoSpeechTimer); listenNoSpeechTimer = null; }
    if (listenSilenceTimer) { clearTimeout(listenSilenceTimer); listenSilenceTimer = null; }
    if (listenMaxTimer) { clearTimeout(listenMaxTimer); listenMaxTimer = null; }
  }

  // Detach and discard the current recognition session, if any. Handlers are
  // nulled first and the session counter moves on, so a late event from a
  // dead session can never resurrect it.
  function teardownListenSession() {
    listenSession++;
    listenActive = false;
    clearListenTimers();
    const rec = recognition;
    recognition = null;
    recognitionRunning = false;
    if (rec) {
      try { rec.onresult = null; rec.onerror = null; rec.onend = null; rec.onnomatch = null; } catch (e) {}
      try { if (typeof rec.abort === 'function') rec.abort(); else if (typeof rec.stop === 'function') rec.stop(); } catch (e) {}
    }
  }

  function stopVoiceMode() {
    if (voiceRestartTimer) { clearTimeout(voiceRestartTimer); voiceRestartTimer = null; }
    voiceMode = false;
    voiceState = 'idle';
    teardownListenSession();
    cancelSpeech({ keepConversation: false });
    updateVoiceButtonState();
    setVoiceChip('');
  }

  function scheduleListeningRestart(delay) {
    if (!voiceMode) return;
    if (voiceRestartTimer) clearTimeout(voiceRestartTimer);
    voiceRestartTimer = setTimeout(() => {
      voiceRestartTimer = null;
      startListening();
    }, delay || 350);
  }

  function isIOSLike() {
    try {
      const ua = navigator.userAgent || '';
      if (/iP(hone|ad|od)/.test(ua)) return true;
      if (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) return true;
    } catch (e) {}
    return false;
  }

  function isStandaloneView() {
    try {
      if (window.navigator && window.navigator.standalone === true) return true;
      if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return true;
    } catch (e) {}
    return false;
  }

  // The single exit door for a listening session. Whatever the reason, the
  // session is torn down, the UI leaves the Listening state, and either the
  // heard text is sent through the normal pipeline or the user gets one
  // short, plain note. It never restarts an empty session.
  function finishListenSession(reason) {
    if (!listenActive) return;
    const text = (listenFinalText + ' ' + listenInterimText).replace(/\s+/g, ' ').trim();
    teardownListenSession();
    listenFinalText = '';
    listenInterimText = '';
    if (!voiceMode) return;
    if (text && reason !== 'stop' && reason !== 'silent' && reason !== 'blocked' &&
        reason !== 'unavailable' && reason !== 'capture' && reason !== 'network') {
      voiceState = 'processing';
      setVoiceChip('Thinking...');
      updateVoiceButtonState();
      sendMessage(text);
      // If the reply is not spoken (for example speech is muted), resume
      // listening for the next turn.
      setTimeout(() => {
        if (voiceMode && voiceState === 'processing' && !speechSpeaking && !speechQueue.length) {
          scheduleListeningRestart(600);
        }
      }, 2500);
      return;
    }
    if (reason === 'stop' || reason === 'silent') { stopVoiceMode(); return; }
    stopVoiceMode();
    if (reason === 'blocked') {
      appendModeNote('Microphone is blocked. Allow mic access in your browser settings, or keep typing.');
    } else if (reason === 'unavailable') {
      appendModeNote('Voice typing is not available in this view. Open KopaBook in your browser or type instead.');
    } else if (reason === 'capture') {
      appendModeNote('I could not find a microphone. Check your microphone, or type instead.');
    } else if (reason === 'network') {
      appendModeNote('Voice recognition is not available right now. Type instead, or try the mic again in a bit.');
    } else {
      appendModeNote('I did not hear anything. Tap the mic and try again, or type instead.');
    }
  }

  function startListening(retryLang) {
    if (!voiceMode || speechSpeaking || speechQueue.length || recognitionRunning || listenActive) return;
    const SR = getSR();
    if (!SR) { stopVoiceMode(); appendModeNote('Voice typing is not available in this view. Open KopaBook in your browser or type instead.'); return; }
    let rec;
    try { rec = new SR(); } catch (e) { stopVoiceMode(); appendModeNote('Voice typing is not available in this view. Open KopaBook in your browser or type instead.'); return; }
    const mySession = ++listenSession;
    recognition = rec;
    recognitionHadResult = false;
    listenFinalText = '';
    listenInterimText = '';
    listenHeardAnything = false;
    listenActive = true;
    const startedAt = Date.now();
    rec.lang = retryLang || resolveLang(paLanguage());
    // Interim results ON: iOS Safari often delivers speech as interim
    // results that are never marked final, and the old code discarded
    // anything that was not final, so nothing was ever sent.
    try { rec.interimResults = true; } catch (e) {}
    try { rec.maxAlternatives = 1; } catch (e) {}
    // Single utterance per session on every platform, Safari included.
    try { rec.continuous = false; } catch (e) {}
    voiceState = 'listening';
    setVoiceChip('Listening...');
    updateVoiceButtonState();
    rec.onresult = event => {
      if (mySession !== listenSession || !listenActive) return;
      let finals = '';
      let interim = '';
      let any = false;
      try {
        for (let i = 0; i < event.results.length; i++) {
          const r = event.results[i];
          if (!r || !r[0]) continue;
          any = true;
          if (r.isFinal) finals += r[0].transcript || '';
          else interim += r[0].transcript || '';
        }
      } catch (e) {}
      if (!any) return;
      listenHeardAnything = true;
      recognitionHadResult = true;
      listenFinalText = finals.replace(/\s+/g, ' ').trim();
      listenInterimText = interim.replace(/\s+/g, ' ').trim();
      if (listenNoSpeechTimer) { clearTimeout(listenNoSpeechTimer); listenNoSpeechTimer = null; }
      if (listenSilenceTimer) clearTimeout(listenSilenceTimer);
      // A final result ends the session after a short grace period (a
      // second final chunk can follow immediately); interim speech ends it
      // after a short silence. Either way it ends.
      const delay = finals ? VOICE_TIMING.finalGrace : VOICE_TIMING.silence;
      listenSilenceTimer = setTimeout(() => {
        if (mySession === listenSession) finishListenSession(finals ? 'final' : 'silence');
      }, delay);
    };
    rec.onnomatch = () => {
      if (mySession !== listenSession || !listenActive) return;
      handleRecognitionNoMatch();
    };
    rec.onerror = event => {
      if (mySession !== listenSession || !listenActive) return;
      const err = event && event.error;
      if (err === 'not-allowed' || err === 'service-not-allowed') { finishListenSession('blocked'); return; }
      if (err === 'language-not-supported') {
        const langNow = paLanguage();
        if (!retryLang && (langNow === 'en' || langNow === 'pcm')) {
          teardownListenSession();
          startListening('en-GB');
          return;
        }
        teardownListenSession();
        stopVoiceMode();
        appendModeNote('Voice recognition is not available for that language on this device. Typing works everywhere.');
        return;
      }
      if (err === 'no-speech') { finishListenSession('nospeech'); return; }
      if (err === 'audio-capture') { finishListenSession('capture'); return; }
      if (err === 'network') { finishListenSession('network'); return; }
      if (err === 'aborted') { finishListenSession('silent'); return; }
      // Unknown error: send anything already heard, else close with the
      // did-not-hear note. Never restart into a loop.
      finishListenSession('error');
    };
    rec.onend = () => {
      if (mySession !== listenSession || !listenActive) return;
      // The browser ended the session on its own (common on iOS, where a
      // session can end almost immediately with no result and no error).
      const heard = (listenFinalText + ' ' + listenInterimText).trim();
      if (heard) { finishListenSession('end'); return; }
      if (isIOSLike() && isStandaloneView() && Date.now() - startedAt < 2500) {
        finishListenSession('unavailable');
        return;
      }
      finishListenSession('end');
    };
    // No-speech timeout: nothing at all heard within the window ends the
    // session. On iOS this is also the phantom case: recognition exists but
    // never returns anything, so the view simply cannot do voice typing.
    listenNoSpeechTimer = setTimeout(() => {
      if (mySession !== listenSession || !listenActive || listenHeardAnything) return;
      finishListenSession(isIOSLike() && isStandaloneView() ? 'unavailable' : 'nospeech');
    }, VOICE_TIMING.noSpeech);
    // Absolute maximum: a session can never outlive this, whatever happens.
    listenMaxTimer = setTimeout(() => {
      if (mySession === listenSession) finishListenSession('max');
    }, VOICE_TIMING.max);
    try {
      recognitionRunning = true;
      rec.start();
    } catch (e) {
      finishListenSession('unavailable');
    }
  }

  function handleRecognitionNoMatch() {
    if (!voiceMode) return;
    if (activeProposal && !activeProposal.noMatchPrompted) {
      activeProposal.noMatchPrompted = true;
      teardownListenSession();
      voiceState = 'processing';
      setVoiceChip('Thinking...');
      updateVoiceButtonState();
      enqueueSpeech('I did not catch that. Tap Confirm on its card to run it, or tap Cancel to drop it.');
      if (!speechSpeaking && !speechQueue.length) scheduleListeningRestart(400);
    } else {
      finishListenSession('nospeech');
    }
  }

  function cleanTextForSpeech(text) {
    return String(text || '')
      .replace(/https?:\/\/[^\s]+/g, '')
      .replace(/www\.[^\s]+/g, '')
      .replace(/[✓✔]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Split a reply into sentence-sized chunks (max about 200 characters,
  // split at spaces, never mid-word where avoidable). One giant utterance
  // is unreliable: browsers stall or cut long utterances, above all on
  // iOS, and a stalled utterance used to block listening forever.
  function splitSpeechText(text) {
    const src = String(text || '').replace(/\s+/g, ' ').trim();
    if (!src) return [];
    const sentences = src.match(/[^.!?…]+[.!?…]*["')\]]*\s*/g) || [src];
    const parts = [];
    let cur = '';
    const push = s => { const t = String(s || '').trim(); if (t) parts.push(t); };
    for (const raw of sentences) {
      const s = String(raw || '').trim();
      if (!s) continue;
      if ((cur + ' ' + s).trim().length <= 200) { cur = (cur + ' ' + s).trim(); continue; }
      if (cur) { push(cur); cur = ''; }
      if (s.length <= 200) { cur = s; continue; }
      let rest = s;
      while (rest.length > 200) {
        let cut = rest.lastIndexOf(' ', 200);
        if (cut < 80) cut = 200;
        push(rest.slice(0, cut));
        rest = rest.slice(cut).trim();
      }
      cur = rest;
    }
    if (cur) push(cur);
    return parts;
  }

  function enqueueSpeech(text) {
    const clean = cleanTextForSpeech(text);
    if (!clean) return;
    if (!speechEnabled) return;
    if (!('speechSynthesis' in window) || typeof window.SpeechSynthesisUtterance !== 'function') return;
    splitSpeechText(clean).forEach(chunk => speechQueue.push(chunk));
    processSpeechQueue();
  }

  // Silence speech immediately and drop anything queued. With
  // keepConversation, a voice conversation resumes listening afterwards
  // (the mute toggle); without it, everything just stops (typing, Stop).
  function cancelSpeech(opts) {
    speechQueue = [];
    if (speechWatchdog) { clearTimeout(speechWatchdog); speechWatchdog = null; }
    const wasSpeaking = speechSpeaking;
    speechSpeaking = false;
    try { if ('speechSynthesis' in window && window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) {}
    if (wasSpeaking && voiceMode && voiceState === 'speaking') {
      if (opts && opts.keepConversation) {
        voiceState = 'processing';
        setVoiceChip('Listening...');
        updateVoiceButtonState();
        scheduleListeningRestart(350);
      } else {
        voiceState = 'idle';
        setVoiceChip('');
        updateVoiceButtonState();
      }
    }
  }

  function processSpeechQueue() {
    if (speechSpeaking) return;
    if (!speechQueue.length) return;
    if (!voiceMode) { speechQueue = []; return; }
    const text = speechQueue.shift();
    let utter;
    try {
      utter = new window.SpeechSynthesisUtterance(text);
    } catch (e) { processSpeechQueue(); return; }
    speechSpeaking = true;
    voiceState = 'speaking';
    setVoiceChip('Speaking...');
    updateVoiceButtonState();
    const langTag = resolveLang(paLanguage());
    utter.lang = langTag;
    const voices = refreshCachedVoices();
    const choice = (paAssistant() && paAssistant().voice) || 'default';
    const resolved = resolveVoiceDetailed(choice, voices, langTag);
    const primary = langTag.split('-')[0].toLowerCase();
    if (primary !== 'en' && !resolved.matchedLang && !langVoiceNoteShown) {
      langVoiceNoteShown = true;
      appendModeNote("Voices come from your phone. For a full Nigerian voice, add English (Nigeria) in your phone's text-to-speech settings, it is free.");
    }
    if (resolved.voice) { try { utter.voice = resolved.voice; } catch (e) {} }
    utter.pitch = resolved.pitch;
    utter.rate = resolved.rate;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (speechWatchdog) { clearTimeout(speechWatchdog); speechWatchdog = null; }
      speechSpeaking = false;
      if (speechQueue.length) { processSpeechQueue(); return; }
      if (voiceMode) {
        voiceState = 'processing';
        setVoiceChip('Listening...');
        updateVoiceButtonState();
        scheduleListeningRestart(350);
      }
    };
    utter.onend = finish;
    utter.onerror = finish;
    try {
      window.speechSynthesis.speak(utter);
    } catch (e) { finish(); return; }
    // Watchdog: if the device never fires onend/onerror for this chunk
    // (a known iOS stall), move on instead of blocking the conversation.
    if (!finished) {
      const est = Math.min(45000, Math.max(7000, 5000 + text.length * 110));
      speechWatchdog = setTimeout(finish, est);
    }
  }

  function maybeSpeakBotText(text, msgId) {
    if (!voiceMode || chatMode !== 'ai') return;
    if (!speechEnabled) return;
    const clean = cleanTextForSpeech(text);
    if (!clean) return;
    if (msgId !== undefined && msgId !== null && msgId !== '') {
      const key = String(msgId);
      if (spokenMessageIds.has(key)) return;
      spokenMessageIds.add(key);
    }
    // The send path and the poll path can both deliver the same reply in
    // the same turn; suppress only that same-turn repeat. Once the user
    // sends something new, an identical answer is a new reply and is
    // spoken again.
    const prevTurn = spokenTextTurns.get(clean);
    if (prevTurn !== undefined && prevTurn === userSendCount) return;
    spokenTextTurns.set(clean, userSendCount);
    if (spokenTextTurns.size > 200) spokenTextTurns.clear();
    enqueueSpeech(clean);
  }

  function speakProposal(lines) {
    if (!voiceMode) return;
    const parts = (lines || []).map(l => {
      const s = String(l).trim();
      if (!s) return '';
      return /[.!?]$/.test(s) ? s : s + '.';
    }).filter(Boolean);
    const text = (parts.join(' ') + ' Tap Confirm to run it, or tap Cancel to drop it.').trim();
    enqueueSpeech(text);
  }

  function appendModeNote(text) {
    const wrap = body.querySelector('#fva-chat-messages');
    if (!wrap) return;
    const div = document.createElement('div');
    div.className = 'fva-mode-note';
    div.textContent = text;
    wrap.appendChild(div);
    scrollMessagesToBottom(wrap);
  }

  // ---- Kopa Support case history (client view) ----
  // Support conversations are kept as a record (see /api/chat/cases).
  // This view is read-mostly: a closed case never silently resumes, but
  // the client can reopen one, or confirm a resolution, from here.
  let caseListCursor = null;
  let caseListLoading = false;

  function fmtStamp(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) +
      ', ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  function caseStatusLabel(s) {
    return s === 'resolved' ? 'Resolved' : s === 'closed' ? 'Closed' : 'Open';
  }
  function eventText(e) {
    const who = e.actor_type === 'client' ? (e.actor_name || 'You') : (e.actor_name || 'Support team');
    if (e.event === 'opened') return 'Case opened';
    if (e.event === 'resolved') return 'Marked resolved by ' + who;
    if (e.event === 'closed') return 'Closed by ' + who;
    if (e.event === 'reopened') return 'Reopened by ' + who;
    if (e.event === 'confirmed') return 'Resolution confirmed by ' + who;
    return e.event;
  }

  function setLiveVisible(v) {
    if (!v) { hideEmojiPicker(); hideChatRating(); }
    ['#fva-chat-messages', '#fva-chat-input-area', '#fva-chat-quick'].forEach(sel => {
      const el = body.querySelector(sel);
      if (el) el.style.display = v ? '' : 'none';
    });
    const tools = body.querySelector('#fva-support-tools');
    if (tools && !v) tools.style.display = 'none';
    if (v) renderModeTabs();
  }

  function openCaseHistory() {
    const view = body.querySelector('#fva-case-history');
    if (!view) return;
    setLiveVisible(false);
    view.style.display = 'block';
    const detail = body.querySelector('#fva-history-detail');
    if (detail) detail.style.display = 'none';
    const list = body.querySelector('#fva-history-list');
    if (list) list.style.display = 'block';
    caseListCursor = null;
    loadCaseList(true);
  }

  function closeCaseHistory() {
    const view = body.querySelector('#fva-case-history');
    if (!view || view.style.display === 'none') return;
    view.style.display = 'none';
    setLiveVisible(true);
  }

  async function loadCaseList(reset) {
    const list = body.querySelector('#fva-history-list');
    if (!list || caseListLoading) return;
    caseListLoading = true;
    if (reset) list.innerHTML = '<p class="fva-history-empty">Loading your support chats...</p>';
    try {
      const url = API + '/cases?limit=15' + (caseListCursor ? '&cursor=' + encodeURIComponent(caseListCursor) : '');
      const res = await fetch(url);
      const data = await res.json();
      const cases = data.cases || [];
      if (reset) list.innerHTML = '';
      if (!cases.length && reset) {
        list.innerHTML = '<p class="fva-history-empty">No support chats yet. When you talk to Kopa Support, the conversation is kept here as a record.</p>';
      }
      cases.forEach(c => {
        const item = document.createElement('button');
        item.className = 'fva-case-item';
        item.type = 'button';
        item.innerHTML =
          '<span class="fva-case-top"><span class="fva-case-chip ' + escapeHtml(c.status) + '">' + caseStatusLabel(c.status) + '</span>' +
          '<span class="fva-case-date">' + escapeHtml(fmtStamp(c.opened_at)) + '</span></span>' +
          '<span class="fva-case-preview">' + escapeHtml(c.last_message || 'Support conversation') + '</span>' +
          (c.confirmed_at ? '<span class="fva-case-confirmed">You confirmed this was resolved</span>' : '');
        item.addEventListener('click', () => openCaseDetail(c.id));
        list.appendChild(item);
      });
      const oldMore = list.querySelector('.fva-case-more');
      if (oldMore) oldMore.remove();
      caseListCursor = data.nextCursor || null;
      if (caseListCursor) {
        const more = document.createElement('button');
        more.className = 'fva-case-more';
        more.type = 'button';
        more.textContent = 'Show older chats';
        more.addEventListener('click', () => loadCaseList(false));
        list.appendChild(more);
      }
    } catch (e) {
      if (reset) list.innerHTML = '<p class="fva-history-empty">Could not load your support chats. Please try again.</p>';
    }
    caseListLoading = false;
  }

  async function openCaseDetail(caseId) {
    const detail = body.querySelector('#fva-history-detail');
    const list = body.querySelector('#fva-history-list');
    if (!detail) return;
    if (list) list.style.display = 'none';
    detail.style.display = 'block';
    detail.innerHTML = '<p class="fva-history-empty">Loading...</p>';
    try {
      const res = await fetch(API + '/cases?caseId=' + encodeURIComponent(caseId));
      const data = await res.json();
      if (!res.ok || !data.case) {
        detail.innerHTML = '<p class="fva-history-empty">That support chat could not be loaded.</p>';
        return;
      }
      const c = data.case;
      let html = '<button class="fva-case-backlist" type="button">All support chats</button>';
      html += '<div class="fva-case-detail-head"><span class="fva-case-chip ' + escapeHtml(c.status) + '">' + caseStatusLabel(c.status) + '</span>' +
        '<span class="fva-case-date">Opened ' + escapeHtml(fmtStamp(c.opened_at)) + '</span></div>';
      html += '<div class="fva-case-msgs">';
      (data.messages || []).forEach(m => {
        const who = m.sender === 'visitor' ? 'visitor' : m.sender === 'agent' ? 'agent' : 'bot';
        html += '<div class="fva-msg ' + who + '">' +
          (m.sender === 'agent' && m.sender_name ? '<div class="bot-label">👤 ' + escapeHtml(m.sender_name) + '</div>' : '') +
          escapeHtml(m.message) +
          '<div class="time">' + escapeHtml(fmtStamp(m.created_at)) + '</div></div>';
      });
      html += '</div>';
      const events = data.events || [];
      if (events.length) {
        html += '<div class="fva-case-events"><div class="fva-case-events-title">Case history</div>' +
          events.map(e => '<div class="fva-case-event">' + escapeHtml(eventText(e)) + ' · ' + escapeHtml(fmtStamp(e.created_at)) + '</div>').join('') +
          '</div>';
      }
      html += '<div class="fva-case-actions">';
      if (c.status === 'resolved' && !c.confirmed_at) {
        html += '<button class="fva-case-act primary" type="button" data-act="confirm">Confirm resolved</button>';
      }
      if (c.status === 'resolved' || c.status === 'closed') {
        html += '<button class="fva-case-act" type="button" data-act="reopen">' + (c.status === 'resolved' ? 'Not resolved yet, reopen' : 'Reopen this case') + '</button>';
      }
      if (c.status === 'open') {
        html += '<span class="fva-case-open-note">This case is open. Just send a message in Kopa Support to continue it.</span>';
      }
      html += '</div>';
      detail.innerHTML = html;
      const backBtn = detail.querySelector('.fva-case-backlist');
      if (backBtn) backBtn.addEventListener('click', openCaseHistory);
      detail.querySelectorAll('.fva-case-act').forEach(b => {
        b.addEventListener('click', () => caseAction(caseId, b.getAttribute('data-act')));
      });
    } catch (e) {
      detail.innerHTML = '<p class="fva-history-empty">Could not load that support chat. Please try again.</p>';
    }
  }

  async function caseAction(caseId, action) {
    try {
      const res = await fetch(API + '/cases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ caseId, action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { alert(data.error || 'That did not work. Please try again.'); return; }
      if (action === 'reopen') {
        closeCaseHistory();
        setChatMode('support', true);
        appendModeNote('This support case is open again, with the full conversation kept. Send your message here.');
        poll();
      } else {
        openCaseDetail(caseId);
      }
    } catch (e) {
      alert('That did not work. Please try again.');
    }
  }

  // ---- Kopa Support inbox (platform owner view) ----
  // The platform owner receives cases here instead of contacting support.
  // Every admin call is re-verified by the server; this flag only renders.
  let inboxListCursor = null;
  let inboxListLoading = false;
  let ownerInboxOpen = false;
  let inboxCurrentCase = null;
  let inboxCurrentCaseId = null;
  let inboxReplySending = false;

  function inboxCaseName(c) {
    return (c && (c.business_name || c.client_name)) || 'Business';
  }
  function inboxPriorityChip(c) {
    if (!c || (c.priority !== 'high' && c.priority !== 'urgent')) return '';
    const label = c.priority === 'urgent' ? 'Urgent' : 'High';
    return '<span class="fva-case-chip priority-' + escapeHtml(c.priority) + '">' + label + '</span>';
  }
  function inboxChipsHtml(c) {
    return '<span class="fva-case-chip ' + escapeHtml(c.status || 'open') + '">' + caseStatusLabel(c.status) + '</span>' + inboxPriorityChip(c);
  }
  function inboxEventText(e) {
    const who = e.actor_name || (e.actor_type === 'client' || e.actor_type === 'visitor' ? 'Business owner' : 'Support team');
    const detail = e.detail ? ': ' + String(e.detail) : '';
    if (e.event === 'opened') return 'Case opened';
    if (e.event === 'resolved') return 'Marked resolved by ' + who;
    if (e.event === 'closed') return 'Closed by ' + who;
    if (e.event === 'reopened') return 'Reopened by ' + who;
    if (e.event === 'confirmed') return 'Resolution confirmed by ' + who;
    if (e.event === 'assigned') return 'Assigned' + detail;
    if (e.event === 'priority') return 'Priority changed' + detail;
    if (e.event === 'category') return 'Category changed' + detail;
    if (e.event === 'note') return 'Internal note added by ' + who;
    if (e.event === 'replied' || e.event === 'reply') return 'Reply sent by ' + who;
    return String(e.event || 'Case updated') + detail;
  }
  function inboxMsgHtml(m, c) {
    const who = m.sender === 'visitor' ? 'visitor' : m.sender === 'agent' ? 'agent' : 'bot';
    let label = '';
    if (m.sender === 'visitor') label = (c && (c.client_name || c.business_name)) || 'Business owner';
    else if (m.sender === 'agent') label = m.sender_name || 'Kopa Support team';
    else label = 'Kopa Bot';
    return '<div class="bot-label">' + escapeHtml(label) + '</div>' +
      escapeHtml(m.message || '') +
      '<div class="time">' + escapeHtml(fmtStamp(m.created_at)) + '</div>';
  }

  function openOwnerInbox() {
    if (!isPlatformOwnerMode() || ownerInboxAuthFailed) return;
    const view = body.querySelector('#fva-owner-inbox');
    if (!view) return;
    if (ownerInboxOpen && view.style.display !== 'none') {
      setLiveVisible(false);
      return;
    }
    ownerInboxOpen = true;
    setLiveVisible(false);
    const hist = body.querySelector('#fva-case-history');
    if (hist) hist.style.display = 'none';
    view.style.display = 'block';
    const detail = body.querySelector('#fva-inbox-detail');
    if (detail) detail.style.display = 'none';
    const list = body.querySelector('#fva-inbox-list');
    if (list) list.style.display = 'block';
    inboxListCursor = null;
    loadInboxList(true);
  }

  function closeOwnerInbox() {
    const view = body.querySelector('#fva-owner-inbox');
    if (!view || view.style.display === 'none') return;
    ownerInboxOpen = false;
    inboxCurrentCase = null;
    inboxCurrentCaseId = null;
    view.style.display = 'none';
    setLiveVisible(true);
  }

  function handleInboxAuthFailure() {
    if (ownerInboxAuthFailed) return;
    ownerInboxAuthFailed = true;
    ownerInboxOpen = false;
    inboxCurrentCase = null;
    inboxCurrentCaseId = null;
    const view = body.querySelector('#fva-owner-inbox');
    if (view) view.style.display = 'none';
    setLiveVisible(true);
    appendModeNote('The support inbox could not be verified for this session, so the standard support view is shown.');
  }

  async function loadInboxList(reset) {
    const list = body.querySelector('#fva-inbox-list');
    if (!list || inboxListLoading) return;
    inboxListLoading = true;
    if (reset) list.innerHTML = '<p class="fva-history-empty">Loading support cases...</p>';
    try {
      const url = API + '/admin/cases?limit=25' + (inboxListCursor ? '&cursor=' + encodeURIComponent(inboxListCursor) : '');
      const fetchOpts = (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function')
        ? { signal: AbortSignal.timeout(10000) } : {};
      const res = await fetch(url, fetchOpts);
      if (res.status === 401) {
        handleInboxAuthFailure();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error('load failed');
      const cases = (data.cases || []).slice().sort((a, b) => {
        const aw = a.awaiting_first_response ? 1 : 0;
        const bw = b.awaiting_first_response ? 1 : 0;
        if (aw !== bw) return bw - aw;
        const at = new Date(a.last_activity || a.opened_at || 0).getTime() || 0;
        const bt = new Date(b.last_activity || b.opened_at || 0).getTime() || 0;
        return bt - at;
      });
      if (reset) list.innerHTML = '';
      if (!cases.length && reset) {
        list.innerHTML = '<p class="fva-history-empty">No support cases yet. When a business owner contacts Kopa Support, their case lands here.</p>';
      }
      cases.forEach(c => {
        const item = document.createElement('button');
        item.className = 'fva-case-item fva-inbox-item';
        item.type = 'button';
        const count = typeof c.message_count === 'number' ? c.message_count : null;
        item.innerHTML =
          '<span class="fva-case-top"><span class="fva-inbox-biz">' + escapeHtml(inboxCaseName(c)) + '</span>' +
          '<span class="fva-case-date">' + escapeHtml(fmtStamp(c.last_activity || c.opened_at)) + '</span></span>' +
          '<span class="fva-inbox-badges">' +
          (c.awaiting_first_response ? '<span class="fva-needs-badge">Needs reply</span>' : '') +
          '<span class="fva-case-chip ' + escapeHtml(c.status || 'open') + '">' + caseStatusLabel(c.status) + '</span>' +
          inboxPriorityChip(c) +
          '</span>' +
          '<span class="fva-case-preview">' + escapeHtml(c.last_message || 'Support conversation') + '</span>' +
          (count !== null ? '<span class="fva-inbox-count">' + count + (count === 1 ? ' message' : ' messages') + '</span>' : '');
        item.addEventListener('click', () => openInboxDetail(c.id));
        list.appendChild(item);
      });
      const oldMore = list.querySelector('.fva-case-more');
      if (oldMore) oldMore.remove();
      inboxListCursor = data.nextCursor || null;
      if (inboxListCursor) {
        const more = document.createElement('button');
        more.className = 'fva-case-more';
        more.type = 'button';
        more.textContent = 'Show older cases';
        more.addEventListener('click', () => loadInboxList(false));
        list.appendChild(more);
      }
    } catch (e) {
      if (reset) {
        list.innerHTML = '<p class="fva-history-empty">Could not load the support inbox. Please try again.</p>' +
          '<button class="fva-case-more fva-inbox-retry" type="button">Try again</button>';
        const retry = list.querySelector('.fva-inbox-retry');
        if (retry) retry.addEventListener('click', () => loadInboxList(true));
      }
    } finally {
      inboxListLoading = false;
    }
  }

  function refreshInboxDetailHead(detail, c) {
    if (!detail || !c) return;
    const chips = detail.querySelector('.fva-inbox-chips');
    if (chips) chips.innerHTML = inboxChipsHtml(c);
    const title = detail.querySelector('.fva-inbox-detail-title');
    if (title) title.textContent = inboxCaseName(c);
  }

  function renderInboxActions(detail, c) {
    const actions = detail.querySelector('.fva-inbox-actions');
    if (!actions) return;
    let html = '';
    if (c.status === 'open') {
      html += '<button class="fva-case-act primary fva-inbox-status-act" type="button" data-act="resolve">Resolve</button>';
      html += '<button class="fva-case-act fva-inbox-status-act" type="button" data-act="close">Close</button>';
    } else if (c.status === 'resolved' || c.status === 'closed') {
      html += '<button class="fva-case-act fva-inbox-status-act" type="button" data-act="reopen">Reopen</button>';
    }
    actions.innerHTML = html;
    actions.querySelectorAll('.fva-inbox-status-act').forEach(b => {
      b.addEventListener('click', () => inboxStatusAction(c.id, b.getAttribute('data-act'), detail));
    });
  }

  async function inboxStatusAction(caseId, action, detail) {
    try {
      const res = await fetch(API + '/admin/cases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ caseId, action }),
      });
      if (res.status === 401) { handleInboxAuthFailure(); return; }
      const data = await res.json().catch(() => ({}));
      if (!res.ok || (data && data.ok === false)) throw new Error('action failed');
      if (data.case) {
        inboxCurrentCase = data.case;
        refreshInboxDetailHead(detail, data.case);
        renderInboxActions(detail, data.case);
      }
    } catch (e) {
      const err = detail.querySelector('.fva-inbox-reply-error');
      if (err) { err.textContent = 'That action did not work. Please try again.'; err.style.display = 'block'; }
    }
  }

  async function sendInboxReply(caseId, detail) {
    if (inboxReplySending) return;
    const textarea = detail.querySelector('.fva-inbox-reply-text');
    const sendBtn = detail.querySelector('.fva-inbox-send');
    const err = detail.querySelector('.fva-inbox-reply-error');
    if (!textarea || !sendBtn) return;
    const message = textarea.value.trim();
    if (err) err.style.display = 'none';
    if (!message) {
      if (err) { err.textContent = 'Write a reply first.'; err.style.display = 'block'; }
      return;
    }
    inboxReplySending = true;
    sendBtn.disabled = true;
    textarea.disabled = true;
    try {
      const res = await fetch(API + '/admin/cases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ caseId, action: 'reply', message }),
      });
      if (res.status === 401) {
        inboxReplySending = false;
        handleInboxAuthFailure();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok || (data && data.ok === false)) throw new Error('reply failed');
      const returned = data.message || { sender: 'agent', sender_name: '', message, created_at: Date.now() };
      const msgs = detail.querySelector('.fva-case-msgs');
      if (msgs) {
        const div = document.createElement('div');
        div.className = 'fva-msg ' + (returned.sender === 'agent' ? 'agent' : returned.sender || 'agent');
        div.innerHTML = inboxMsgHtml(returned, data.case || inboxCurrentCase);
        msgs.appendChild(div);
      }
      textarea.value = '';
      if (data.case) {
        inboxCurrentCase = data.case;
        refreshInboxDetailHead(detail, data.case);
        renderInboxActions(detail, data.case);
      }
    } catch (e) {
      if (err) { err.textContent = 'Could not send that reply. Please try again.'; err.style.display = 'block'; }
    }
    inboxReplySending = false;
    sendBtn.disabled = false;
    textarea.disabled = false;
  }

  async function openInboxDetail(caseId) {
    const detail = body.querySelector('#fva-inbox-detail');
    const list = body.querySelector('#fva-inbox-list');
    if (!detail) return;
    inboxCurrentCaseId = caseId;
    if (list) list.style.display = 'none';
    detail.style.display = 'block';
    detail.innerHTML = '<p class="fva-history-empty">Loading...</p>';
    try {
      const res = await fetch(API + '/admin/cases?caseId=' + encodeURIComponent(caseId));
      if (res.status === 401) { handleInboxAuthFailure(); return; }
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.case) {
        detail.innerHTML = '<p class="fva-history-empty">That support case could not be loaded.</p>';
        return;
      }
      const c = data.case;
      inboxCurrentCase = c;
      let html = '<button class="fva-case-backlist fva-inbox-backlist" type="button">All cases</button>';
      html += '<div class="fva-case-detail-head fva-inbox-detail-head"><span class="fva-inbox-detail-title">' + escapeHtml(inboxCaseName(c)) + '</span>' +
        '<span class="fva-inbox-chips">' + inboxChipsHtml(c) + '</span></div>';
      html += '<div class="fva-case-date fva-inbox-opened">Opened ' + escapeHtml(fmtStamp(c.opened_at)) + '</div>';
      html += '<div class="fva-case-msgs">';
      (data.messages || []).forEach(m => {
        const who = m.sender === 'visitor' ? 'visitor' : m.sender === 'agent' ? 'agent' : 'bot';
        html += '<div class="fva-msg ' + who + '">' + inboxMsgHtml(m, c) + '</div>';
      });
      html += '</div>';
      const notes = data.notes || [];
      html += '<div class="fva-case-events fva-inbox-notes"><div class="fva-case-events-title">Internal notes</div>' +
        '<div class="fva-inbox-notes-note">Only the FVA70K team can see these notes.</div>' +
        (notes.length
          ? notes.map(n => '<div class="fva-inbox-note"><strong>' + escapeHtml(n.author_name || 'Support team') + '</strong> <span class="fva-case-date">' + escapeHtml(fmtStamp(n.created_at)) + '</span><div>' + escapeHtml(n.note || '') + '</div></div>').join('')
          : '<div class="fva-case-event">No internal notes yet.</div>') +
        '</div>';
      const events = data.events || [];
      html += '<div class="fva-case-events fva-inbox-events"><div class="fva-case-events-title">Case history</div>' +
        (events.length
          ? events.map(e => '<div class="fva-case-event">' + escapeHtml(inboxEventText(e)) + ' · ' + escapeHtml(fmtStamp(e.created_at)) + '</div>').join('')
          : '<div class="fva-case-event">No case events yet.</div>') +
        '</div>';
      html += '<div class="fva-case-actions fva-inbox-actions"></div>';
      html += '<div class="fva-inbox-reply">' +
        '<label class="fva-inbox-reply-label" for="fva-inbox-reply-text">Reply to ' + escapeHtml(inboxCaseName(c)) + '</label>' +
        '<textarea id="fva-inbox-reply-text" class="fva-inbox-reply-text" rows="3" maxlength="2000" placeholder="Write a reply..."></textarea>' +
        '<div class="fva-inbox-reply-error" style="display:none;"></div>' +
        '<button class="fva-case-act primary fva-inbox-send" type="button">Send reply</button>' +
        '</div>';
      detail.innerHTML = html;
      const backBtn = detail.querySelector('.fva-inbox-backlist');
      if (backBtn) backBtn.addEventListener('click', () => {
        detail.style.display = 'none';
        if (list) list.style.display = 'block';
        inboxCurrentCase = null;
        inboxCurrentCaseId = null;
        inboxListCursor = null;
        loadInboxList(true);
      });
      renderInboxActions(detail, c);
      const sendBtn = detail.querySelector('.fva-inbox-send');
      if (sendBtn) sendBtn.addEventListener('click', () => sendInboxReply(caseId, detail));
    } catch (e) {
      detail.innerHTML = '<p class="fva-history-empty">Could not load that support case. Please try again.</p>';
    }
  }

  function closeChat() {
    hideChatMenu();
    stopVoiceMode();
    hideBotTyping();
    hideEmojiPicker();
    hideChatRating();
    // Round 9: closing the panel ends the thread. Fortune (2026-11-11):
    // close and reopen must show a fresh chat, never the old thread.
    // Until now close only hid the panel: the session id stayed in
    // memory and in storage, so the next open reloaded the whole old
    // thread (and on a page reload, with the read cursor reset, the
    // full old history painted). The session id is now dropped in
    // memory and in storage, the read cursor and the proposal/thinking
    // state are reset, and the visible thread is emptied, so the next
    // open starts a brand-new session (startSession) and shows only
    // the welcome greeting. The server rows of the old session are left
    // to the 24-hour sweep: no server call is made here, so closing
    // the panel can never wipe a support record, and the next login
    // still clears through the login path (round 6, unchanged). A
    // proposal only exists while the panel is open, so ending the
    // thread here cannot interrupt a Confirm; the Confirm flow itself
    // is untouched.
    try { localStorage.removeItem('fva_chat_session_' + SITE_ID); } catch (e) {}
    sessionId = null;
    lastMsgId = 0;
    activeProposal = null;
    try { renderedProposalIds.clear(); } catch (e) {}
    typingSeq = 0;
    thinkingFailedSeq = 0;
    replyDeliveredSeq = 0;
    try { clearThinkingTimers(); } catch (e) {}
    try {
      const wrap = body.querySelector('#fva-chat-messages');
      if (wrap) wrap.innerHTML = '';
    } catch (e) {}
    keyboardOpen = false;
    try { win.classList.remove('fva-keyboard'); } catch (e) {}
    isOpen = false;
    win.classList.remove('open');
    clearNarrowSheet();
    btn.style.display = '';
    btn.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg><span id="fva-chat-badge">0</span>';
    updateBadge();
    stopPolling();
  }

  function showNamePrompt() {
    body.innerHTML =
      '<div id="fva-chat-name-prompt">' +
        '<div style="font-size:40px;">👋</div>' +
        '<h3 style="margin:8px 0;">Hi there!</h3>' +
        '<p style="font-size:14px;">What should we call you?</p>' +
        '<input type="text" id="fva-name-input" placeholder="Your name" maxlength="60" value="' + escapeHtml(visitorName) + '">' +
        '<input type="email" id="fva-email-input" placeholder="Email (for transcript)" maxlength="120" value="' + escapeHtml(visitorEmail) + '" style="margin-top:8px;">' +
        '<button class="btn btn-primary" id="fva-name-go" style="width:100%;">Start Chat</button>' +
        '<p style="margin-top:16px;font-size:13px;"><a href="https://wa.me/2348130244617" target="_blank" style="color:var(--brand);">Prefer WhatsApp? Chat there →</a></p>' +
      '</div>';
    const nameInput = body.querySelector('#fva-name-input');
    const emailInput = body.querySelector('#fva-email-input');
    const go = () => {
      visitorName = nameInput.value.trim() || 'Visitor';
      visitorEmail = emailInput.value.trim();
      safeStoreSet(localStorage, 'fva_chat_name', visitorName);
      safeStoreSet(localStorage, 'fva_chat_email', visitorEmail);
      startSession();
    };
    body.querySelector('#fva-name-go').addEventListener('click', go);
    nameInput.addEventListener('keypress', e => { if (e.key === 'Enter') go(); });
    nameInput.focus();
  }

  async function startSession() {
    try {
      const res = await fetch(API + '/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: visitorName, siteId: SITE_ID,
          page: window.location.href,
          userAgent: navigator.userAgent.slice(0, 200),
          ownerCtx: getOwnerCtx() || undefined
        })
      });
      const data = await res.json();
      sessionId = data.sessionId;
      safeStoreSet(localStorage, 'fva_chat_session_' + SITE_ID, sessionId);
      lastMsgId = 0; rated = false;
      showChatUI();
      startPolling();
    } catch (e) {
      body.innerHTML = '<div id="fva-chat-name-prompt"><p>Could not start chat. <a href="https://wa.me/2348130244617" target="_blank">Chat on WhatsApp instead →</a></p></div>';
    }
  }

  function showChatUI() {
    // Round 9: the body is rebuilt from scratch here, so the read
    // cursor must restart at 0 or the repainted thread comes back
    // empty (the round-6 reopen bug: lastMsgId survived the rebuild
    // and loadHistory skipped every row it had already seen). With
    // the round-9 close rule the session is fresh by the time this
    // runs, so 0 is always right here.
    lastMsgId = 0;
    body.innerHTML =
      '<div id="fva-mode-tabs" style="display:none;">' +
        '<button data-mode="ai">Ask Kopa AI</button>' +
        '<button data-mode="support">Kopa Support</button>' +
      '</div>' +
      '<div id="fva-support-status" style="display:none;"></div>' +
      '<div id="fva-support-tools" style="display:none;">' +
        '<button id="fva-history-btn" type="button">Past support chats</button>' +
      '</div>' +
      '<div id="fva-case-history" style="display:none;">' +
        '<div class="fva-history-head">' +
          '<button id="fva-history-back" type="button">Back to chat</button>' +
          '<strong>Past support chats</strong>' +
        '</div>' +
        '<p class="fva-history-note">Support conversations are kept as a record for you and the FVA70K team. Ask Kopa AI starts fresh each time you sign in.</p>' +
        '<div id="fva-history-list"></div>' +
        '<div id="fva-history-detail" style="display:none;"></div>' +
      '</div>' +
      '<div id="fva-owner-inbox" style="display:none;">' +
        '<div class="fva-history-head fva-inbox-head">' +
          '<strong>Support inbox</strong>' +
          '<button id="fva-inbox-refresh" type="button">Refresh</button>' +
        '</div>' +
        '<p class="fva-history-note">Cases from business owners land here. This is the same inbox the Chat Center shows.</p>' +
        '<div id="fva-inbox-list"></div>' +
        '<div id="fva-inbox-detail" style="display:none;"></div>' +
      '</div>' +
      '<div id="fva-chat-messages"></div>' +
      '<div id="fva-typing">Someone is typing...</div>' +
      '<div id="fva-chat-quick"></div>' +
      '<div id="fva-voice-chip" style="display:none;"></div>' +
      '<div id="fva-emoji-picker" style="display:none;">' +
        '<button class="fva-emoji-close" type="button" aria-label="Close emoji picker">✕</button>' +
        EMOJIS.map(e => '<button class="fva-emoji">' + e + '</button>').join('') +
      '</div>' +
      '<div id="fva-chat-input-area">' +
        '<button id="fva-emoji-btn" aria-label="Emoji"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg></button>' +
        '<input type="text" id="fva-chat-input" placeholder="Message" maxlength="2000">' +
        '<button id="fva-chat-send" aria-label="Send"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg></button>' +
      '</div>' +
      '<div id="fva-chat-rating" style="display:none;">' +
        '<p>How was your chat?</p><div id="fva-stars">' +
        [1,2,3,4,5].map(i => '<button class="fva-star" data-v="' + i + '">⭐</button>').join('') +
        '</div></div>';
    const input = body.querySelector('#fva-chat-input');
    const sendBtn = body.querySelector('#fva-chat-send');
    const emojiBtn = body.querySelector('#fva-emoji-btn');
    const emojiPicker = body.querySelector('#fva-emoji-picker');

    emojiBtn.addEventListener('click', () => {
      emojiPicker.style.display = emojiPicker.style.display === 'none' ? 'flex' : 'none';
    });
    emojiPicker.querySelectorAll('.fva-emoji').forEach(b => {
      b.addEventListener('click', () => { input.value += b.textContent; input.focus(); });
    });
    const pickerClose = emojiPicker.querySelector('.fva-emoji-close');
    if (pickerClose) pickerClose.addEventListener('click', () => { emojiPicker.style.display = 'none'; });
    // Tap outside the picker dismisses it (top-app behaviour). Wired
    // once on the stable body container: showChatUI rebuilds the
    // picker's children, never the body itself.
    if (!pickerOutsideWired) {
      pickerOutsideWired = true;
      body.addEventListener('click', (e) => {
        try {
          const p = body.querySelector('#fva-emoji-picker');
          if (!p || p.style.display === 'none') return;
          const t = e.target;
          if (t && t.closest && (t.closest('#fva-emoji-picker') || t.closest('#fva-emoji-btn'))) return;
          p.style.display = 'none';
        } catch {}
      });
    }

    body.querySelectorAll('.fva-star').forEach(s => {
      s.addEventListener('click', () => submitRating(parseInt(s.getAttribute('data-v'))));
    });

    const trySend = () => { const t = input.value.trim(); if (t) { sendMessage(t); input.value = ''; emojiPicker.style.display = 'none'; } };
    sendBtn.addEventListener('click', trySend);
    input.addEventListener('keypress', e => { if (e.key === 'Enter') trySend(); });

    let typingTimeout;
    input.addEventListener('input', () => {
      // Typing takes over from voice: any ongoing or queued speech stops
      // at once, and a pending auto-listen does not fire mid-typing.
      if (speechSpeaking || speechQueue.length) {
        if (voiceRestartTimer) { clearTimeout(voiceRestartTimer); voiceRestartTimer = null; }
        cancelSpeech({ keepConversation: false });
      }
      sendTyping(true);
      clearTimeout(typingTimeout);
      typingTimeout = setTimeout(() => sendTyping(false), 2000);
    });

    doorPickerShown = false;
    const tabsEl = body.querySelector('#fva-mode-tabs');
    if (tabsEl) tabsEl.querySelectorAll('button').forEach(b => {
      b.addEventListener('click', () => switchMode(b.getAttribute('data-mode')));
    });
    const histBtn = body.querySelector('#fva-history-btn');
    if (histBtn) histBtn.addEventListener('click', openCaseHistory);
    const histBack = body.querySelector('#fva-history-back');
    if (histBack) histBack.addEventListener('click', closeCaseHistory);
    const inboxRefresh = body.querySelector('#fva-inbox-refresh');
    if (inboxRefresh) inboxRefresh.addEventListener('click', () => {
      const detail = body.querySelector('#fva-inbox-detail');
      if (detail) detail.style.display = 'none';
      const list = body.querySelector('#fva-inbox-list');
      if (list) list.style.display = 'block';
      inboxCurrentCase = null;
      inboxCurrentCaseId = null;
      inboxListCursor = null;
      loadInboxList(true);
    });
    loadHistory();
    poll();
    afterOwnerUI();
    // Round 5: showChatUI rebuilds the whole body (wiping inline
    // styles), and afterOwnerUI returns early for signed-out visitors,
    // so re-derive the tab inset here too — the invariant is that after
    // showChatUI the inset always matches tab visibility.
    applyTabInset();
    // Round 8: showChatUI also re-asserts the narrow sheet. The panel
    // can reach here without openChat (a login clear while it is open
    // restarts the session in place), and the welcome bubble paints
    // right after, so the sheet geometry must hold here too, not only
    // on open and resize. At wider widths this clears the inline
    // styles, exactly like openChat does.
    applyNarrowSheet();
  }

  // ---- Clear on login (round 6) ----
  // Dispatched by LoginPage (Auth.jsx) right after a successful login
  // and by LockScreen (AppLock.jsx) right after a successful PIN
  // verify, in both cases before the next screen paints. The old
  // session id comes in the event detail; when it is null the
  // widget's own session id is the one to clear. Supersedes the
  // rolling 24-hour history: every login starts the chat fresh.
  function handleLoginClear(event) {
    let detailId = null;
    try { detailId = (event && event.detail && event.detail.sessionId) || null; } catch (e) {}
    const targetId = detailId || sessionId;
    hideEmojiPicker();
    hideChatRating();
    // 1. Empty the visible thread SYNCHRONOUSLY, before any paint can
    // show old questions. This covers the panel-open-across-lock case:
    // the lock engaged while the panel was open, and the Dashboard is
    // about to paint behind it.
    try {
      const wrap = body.querySelector('#fva-chat-messages');
      if (wrap) wrap.innerHTML = '';
      const legacy = body.querySelector('.fva-messages');
      if (legacy && legacy !== wrap) legacy.innerHTML = '';
    } catch (e) {}
    // 2. Drop every in-memory trace of the old thread, so no in-flight
    // read can append into the fresh one.
    lastMsgId = 0;
    sessionId = null;
    activeProposal = null;
    try { renderedProposalIds.clear(); } catch (e) {}
    typingSeq = 0;
    thinkingFailedSeq = 0;
    replyDeliveredSeq = 0;
    try { clearThinkingTimers(); } catch (e) {}
    // 3. Ask the server to delete the old session's rows. Never throws
    // into the widget and never blocks the login: the localStorage key
    // is already gone, so the next open starts a fresh session even if
    // this request fails. With no id at all there is nothing to clear
    // server-side, so no request is sent.
    if (targetId) {
      try {
        // Bounded like every other widget fetch: if the clear hangs,
        // the abort ends it and the widget carries on. The local key
        // is already gone, so the next open starts fresh either way.
        const controller = new AbortController();
        const timeoutId = setTimeout(() => { try { controller.abort(); } catch (e) {} }, 10000);
        const p = fetch(API + '/clear-on-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: targetId, ownerCtx: (window.FVAChatOwner || undefined) }),
          signal: controller.signal,
        }).catch(() => null).finally(() => { try { clearTimeout(timeoutId); } catch (e) {} });
        loginClearPromise = p;
        p.then(
          () => { if (loginClearPromise === p) loginClearPromise = null; },
          () => { if (loginClearPromise === p) loginClearPromise = null; });
      } catch (e) {}
    }
    // 4. If the panel is already open, start the fresh session at once:
    // the thread is empty now and the greeting is the first thing the
    // user sees. If it is closed, the next open starts it (openChat
    // calls startSession when there is no session id). No extra
    // "chat cleared" line is ever added.
    if (isOpen) { try { startSession(); } catch (e) {} }
  }

  // Load full chat history on open
  async function loadHistory() {
    // Round 6: a login clear in flight wins over this read. Wait for
    // it, then only append rows that still belong to the current
    // session; rows fetched for the cleared session are dropped.
    if (loginClearPromise) { try { await loginClearPromise; } catch (e) {} }
    const mySid = sessionId;
    if (!mySid) return;
    try {
      const res = await fetch(API + '/poll?sessionId=' + mySid + '&since=0');
      const data = await res.json();
      // The clear may have landed while this fetch was in flight, so
      // re-check after the fetch too, not only before it.
      if (loginClearPromise) { try { await loginClearPromise; } catch (e) {} }
      if (!sessionId || sessionId !== mySid) return;
      (data.messages || []).forEach(m => {
        if (m.id > lastMsgId) {
          lastMsgId = m.id;
          appendMsg(m.sender, m.message, m.created_at, null, true, m.sender_name);
        }
      });
      // Scroll to bottom
      const msgs = body.querySelector('.fva-messages');
      if (msgs) msgs.scrollTop = msgs.scrollHeight;
    } catch (e) {}
  }

  function sendTyping(typing) {
    if (!sessionId) return;
    fetch(API + '/typing', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, who: 'visitor', typing }) }).catch(() => {});
  }

  // Owner context: set by host page if user is logged in as owner/staff
  // window.FVAChatOwner = { businessId, userId, userName, userRole }
  function isOwnerMode() {
    return IS_KOPABOOK && !!getOwnerCtx();
  }

  function getOwnerCtx() {
    try {
      if (window.FVAChatOwner && window.FVAChatOwner.businessId && window.FVAChatOwner.userId) {
        return window.FVAChatOwner;
      }
    } catch (e) {}
    return null;
  }

  async function sendMessage(text, opts) {
    if (IS_KOPABOOK && isOwnerMode() && !chatMode) {
      showDoorPicker();
      appendModeNote('Choose Ask Kopa AI or Kopa Support first, then send that again.');
      return;
    }
    // Local language switch mirror (for example "speak Yoruba"), so voice
    // recognition and speech switch in this session straight away.
    if (IS_KOPABOOK && isOwnerMode()) detectLanguageSwitch(text);
    // Round 6: the session this send belongs to. If a login clear lands
    // mid-send, the reply (and any failure line) belongs to the cleared
    // session and must not paint into the fresh thread.
    const sendSessionId = sessionId;
    const normText = String(text || '').trim().toLowerCase();
    if (activeProposal && ['confirm', 'cancel', 'yes', 'no', 'na so'].indexOf(normText) !== -1) {
      activeProposal = null;
    }
    userSendCount++;
    const mySeq = ++sendSeq;
    const msgId = 'local_' + Date.now();
    appendMsg('visitor', text, Date.now(), msgId, false);
    // The thinking bubble appears synchronously here, before the fetch
    // starts, so the user never sees silence while the AI works. Chip
    // taps and Confirm taps funnel through sendMessage, so they show it
    // the same way, in the same instant.
    showBotTyping(mySeq, text);
    // Bound the send: without this the request could hang indefinitely
    // and the user would see nothing but the processing note.
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
    let failed = false;
    try {
      const payload = { sessionId, sender: 'visitor', message: text, siteId: SITE_ID };
      // Confirm tap: a structured id, not the word "Confirm". The server
      // executes only through confirmProposalId; a chat word never does.
      if (opts && opts.confirmProposalId) payload.confirmProposalId = opts.confirmProposalId;
      const ownerCtx = getOwnerCtx();
      if (ownerCtx) payload.ownerCtx = ownerCtx;
      if (IS_KOPABOOK && ownerCtx) payload.mode = chatMode || 'support';
      const res = await fetch(API + '/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      // A non-JSON error body (for example a bare 500 page) must not turn
      // into a silent catch: treat it as a failed send, like ok:false.
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.ok === false) {
        failed = true;
      } else {
        // The send round trip finished: the reply is stored server-side
        // and arrives in the thread through the poll loop (or is already
        // in data.botReply). Either way the processing note is done.
        hideBotTyping(mySeq);
        // Mark our message as read when bot replies (bot saw it)
        if (data.ok) markRead(msgId);
        // Round 6: if a login clear landed mid-send, this reply belongs
        // to the cleared session. Its cards, buttons and quick replies
        // must not paint into the fresh thread.
        const sessionAlive = !!sessionId && sessionId === sendSessionId;
        if (sessionAlive && data.botReply && data.botReply.quickReplies && data.botReply.quickReplies.length) {
          showQuickReplies(data.botReply.quickReplies);
        }
        if (sessionAlive && data.botReply && data.botReply.escalate) {
          supportState = Object.assign({}, supportState || {}, { needsHuman: true });
          renderModeTabs(); updateHeaderPersona();
        }
        // Handle action buttons (e.g. WhatsApp order link)
        if (sessionAlive && data.botReply && data.botReply.action) {
          showActionButton(data.botReply.action);
        }
        // Speak the bot reply on the send path in voice mode. The poll path
        // speaks the same text by message id and by text, so it is not repeated.
        if (sessionAlive && data.botReply && data.botReply.answer) {
          maybeSpeakBotText(data.botReply.answer);
        }
        // Clear chat: the server wiped this session's thread and kept
        // only the confirmation line, which arrives through the poll
        // loop (a fresh id, so it is appended after this clear). Drop
        // the visible bubbles now so the old chat does not sit on
        // screen until the panel is reopened. Support case history
        // lives in its own view and is never touched by this.
        if (sessionAlive && data.botReply && data.botReply.clearChat) {
          const msgs = body.querySelector('.fva-messages');
          if (msgs) msgs.innerHTML = '';
        }
        // Confirmation proposal card for a write action proposed by Ask Kopa AI.
        // Confirm is a structured tap: the button sends confirmProposalId
        // with the proposal id. Cancel stays an ordinary chat message
        // "Cancel"; cancelling records nothing.
        if (sessionAlive && data.botReply && data.botReply.proposal) {
          renderProposalCard(data.botReply.proposal);
        }
      }
    } catch (e) { failed = true; }
    finally { clearTimeout(timeoutId); }
    if (failed) {
      // The processing note always resolves, and a failure is never
      // silent: one visible line in the thread, nothing raw, no dump.
      // (If the hard fallback already showed the line for this send,
      // do not add a second one.)
      hideBotTyping(mySeq);
      if (replyDeliveredSeq !== mySeq && thinkingFailedSeq !== mySeq) {
        // Round 6: a login clear mid-send must not land a failure line
        // in the fresh thread.
        if (sessionId && sessionId === sendSessionId) appendBotMsg(sendFailureText(), Date.now(), null);
      }
    }
  }

  function sendFailureText() {
    if (IS_KOPABOOK && isOwnerMode() && chatMode === 'support') return SEND_FAILURE_SUPPORT;
    return SEND_FAILURE_AI;
  }

  function renderProposalCard(p) {
    if (!p) return;
    if (p.id !== undefined && p.id !== null && p.id !== '') {
      const key = String(p.id);
      if (renderedProposalIds.has(key)) return;
      renderedProposalIds.add(key);
    }
    const wrap = body.querySelector('#fva-chat-messages');
    if (!wrap) return;

    let lines = [];
    if (Array.isArray(p.lines) && p.lines.length) {
      lines = p.lines.map(l => String(l)).filter(l => l.trim() !== '');
    }
    if (!lines.length && p.summary) {
      lines = String(p.summary).split(/\r?\n/).filter(l => l.trim() !== '');
    }

    const card = document.createElement('div');
    card.className = 'fva-proposal-card';
    if (p.id !== undefined && p.id !== null && p.id !== '') {
      card.setAttribute('data-proposal-id', String(p.id));
    }

    const heading = document.createElement('div');
    heading.className = 'fva-proposal-title';
    heading.textContent = 'Please confirm';
    card.appendChild(heading);

    if (lines.length) {
      const linesEl = document.createElement('div');
      linesEl.className = 'fva-proposal-lines';
      lines.forEach(line => {
        const row = document.createElement('div');
        row.className = 'fva-proposal-line';
        row.textContent = line;
        linesEl.appendChild(row);
      });
      card.appendChild(linesEl);
    }

    const note = document.createElement('div');
    note.className = 'fva-proposal-note';
    note.textContent = 'Expires in 10 minutes';
    card.appendChild(note);

    const status = document.createElement('div');
    status.className = 'fva-proposal-status';
    status.setAttribute('aria-live', 'polite');

    const actions = document.createElement('div');
    actions.className = 'fva-proposal-actions';

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = 'fva-proposal-btn fva-proposal-confirm';
    confirmBtn.textContent = 'Confirm';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'fva-proposal-btn fva-proposal-cancel';
    cancelBtn.textContent = 'Cancel';

    const choose = (statusText, message, confirmProposalId) => {
      if (confirmBtn.disabled || cancelBtn.disabled) return;
      confirmBtn.disabled = true;
      cancelBtn.disabled = true;
      card.classList.add('is-done');
      if (activeProposal && activeProposal.cardEl === card) activeProposal = null;
      status.textContent = statusText;
      if (confirmProposalId) {
        if (pendingPaCard && pendingPaCard.el) pendingPaCard.el.remove();
        pendingPaCard = null;
        sendMessage(message, { confirmProposalId });
      } else {
        if (pendingPaCard && pendingPaCard.btn) pendingPaCard.btn.disabled = false;
        pendingPaCard = null;
        sendMessage(message);
      }
    };
    confirmBtn.addEventListener('click', () => choose('You tapped Confirm', 'You tapped Confirm', (p.id !== undefined && p.id !== null ? String(p.id) : null)));
    cancelBtn.addEventListener('click', () => choose('You cancelled this', 'Cancel'));

    actions.appendChild(confirmBtn);
    actions.appendChild(cancelBtn);
    card.appendChild(actions);
    card.appendChild(status);

    wrap.appendChild(card);
    activeProposal = { id: (p.id !== undefined && p.id !== null ? p.id : null), lines, cardEl: card, noMatchPrompted: false };
    scrollMessagesToBottom(wrap);
    speakProposal(lines);
  }

  function markRead(localId) {
    const el = body.querySelector('[data-local-id="' + localId + '"] .read-receipt');
    if (el) { el.textContent = '✓✓'; el.classList.add('read'); }
  }

  // Steps for the thinking bubble, derived cheaply from the message:
  // a customer name (after to/from/for, else the first capitalised word
  // that is not a sentence-start word) earns a "Finding <name>'s
  // balance..." step; a payment, expense or sale earns a "Preparing your
  // proposal..." step; anything else gets the generic steps.
  function thinkingNameFromText(text) {
    const raw = String(text || '');
    const toFrom = raw.match(/\b(?:to|from|for)\s+([A-Za-z][A-Za-z'’\-]{1,30})/);
    if (toFrom) return toFrom[1].charAt(0).toUpperCase() + toFrom[1].slice(1);
    const stop = { Record: 1, Today: 1, Who: 1, What: 1, How: 1, Show: 1, List: 1, Check: 1, Remind: 1, Tell: 1, Give: 1, Send: 1, Please: 1, Brief: 1, Nothing: 1 };
    const words = raw.match(/[A-Za-z][A-Za-z'’\-]{1,30}/g) || [];
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (/^[A-Z][a-z]/.test(w) && !stop[w]) return w;
    }
    return '';
  }
  function deriveThinkingSteps(text) {
    const name = thinkingNameFromText(text);
    const lower = String(text || '').toLowerCase();
    const isWrite = /\b(paid|pay|payment|expense|spent|sale|sold|record|bought|buy)\b/.test(lower);
    if (name) return ['Working on it\u2026', 'Checking your books\u2026', 'Finding ' + name + '\u2019s balance\u2026', 'Preparing your proposal\u2026', 'Preparing your reply\u2026'];
    if (isWrite) return ['Working on it\u2026', 'Checking your books\u2026', 'Preparing your proposal\u2026', 'Preparing your reply\u2026'];
    return ['Working on it\u2026', 'Checking your books\u2026', 'Preparing your reply\u2026'];
  }
  function clearThinkingTimers() {
    if (thinkingStepTimer !== null) { clearInterval(thinkingStepTimer); thinkingStepTimer = null; }
    if (thinkingFallbackTimer !== null) { clearTimeout(thinkingFallbackTimer); thinkingFallbackTimer = null; }
  }
  function restartThinkingTimers(seq) {
    clearThinkingTimers();
    thinkingStepTimer = setInterval(advanceThinkingStep, THINK_STEP_MS);
    if (seq) thinkingFallbackTimer = setTimeout(() => thinkingFallback(seq), THINK_FALLBACK_MS);
  }
  function advanceThinkingStep() {
    const el = body.querySelector('#fva-bot-typing');
    if (!el) { clearThinkingTimers(); return; }
    // Advance one plain-word step, then hold on the last step until the
    // real reply replaces the bubble. Never loops back to the start.
    if (thinkingStepIdx < thinkingSteps.length - 1) thinkingStepIdx++;
    const step = thinkingSteps[thinkingStepIdx] || 'Working on it\u2026';
    const label = el.querySelector('.fva-processing-text');
    if (label) label.textContent = step;
    el.setAttribute('aria-label', step);
    const wrap = body.querySelector('#fva-chat-messages');
    if (wrap) scrollMessagesToBottom(wrap);
  }
  function thinkingFallback(seq) {
    // Hard fallback: the bubble can never hang forever, even if a code
    // path forgets to clear it. It is replaced by the one-line failure
    // with what to do next — never by silence.
    if (typingSeq !== seq) return;
    if (replyDeliveredSeq === seq) { hideBotTyping(seq); return; }
    thinkingFailedSeq = seq;
    hideBotTyping(seq);
    appendBotMsg(sendFailureText(), Date.now(), null);
  }

  function showBotTyping(seq, text) {
    const wrap = body.querySelector('#fva-chat-messages');
    if (!wrap) return;
    thinkingSteps = deriveThinkingSteps(text);
    thinkingStepIdx = 0;
    const existing = body.querySelector('#fva-bot-typing');
    if (existing) {
      // A newer send takes over the bubble: new steps, timers restart,
      // and a late settle from the older send must not remove it.
      if (seq) typingSeq = seq;
      const label = existing.querySelector('.fva-processing-text');
      if (label) label.textContent = 'Working on it\u2026';
      existing.setAttribute('aria-label', 'Working on it');
      restartThinkingTimers(seq);
      scrollMessagesToBottom(wrap);
      return;
    }
    const div = document.createElement('div');
    div.id = 'fva-bot-typing';
    div.className = 'fva-msg bot typing fva-processing';
    div.setAttribute('role', 'status');
    div.setAttribute('aria-live', 'polite');
    div.setAttribute('aria-label', 'Working on it');
    const label = document.createElement('span');
    label.className = 'fva-processing-text';
    label.textContent = 'Working on it\u2026';
    div.appendChild(label);
    const dots = document.createElement('span');
    dots.className = 'fva-processing-dots';
    dots.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 3; i++) {
      const d = document.createElement('span');
      d.className = 'tdot';
      dots.appendChild(d);
    }
    div.appendChild(dots);
    if (seq) typingSeq = seq;
    wrap.appendChild(div);
    restartThinkingTimers(seq);
    scrollMessagesToBottom(wrap);
  }

  function hideBotTyping(seq) {
    // A sequence only removes the note it owns; no argument forces
    // removal (the poll loop uses that when a reply lands, even while
    // the send fetch is still pending).
    if (seq && typingSeq && seq !== typingSeq) return;
    typingSeq = 0;
    clearThinkingTimers();
    const el = body.querySelector('#fva-bot-typing');
    if (el) el.remove();
  }

  function showQuickReplies(replies) {
    const qr = body.querySelector('#fva-chat-quick');
    if (!qr) return;
    qr.innerHTML = replies.map(r => '<button class="fva-quick-btn">' + escapeHtml(r) + '</button>').join('');
    qr.querySelectorAll('.fva-quick-btn').forEach(b => {
      b.addEventListener('click', () => sendMessage(b.textContent));
    });
  }

  function showActionButton(action) {
    const wrap = body.querySelector('#fva-chat-messages');
    if (!wrap || !action) return;
    const div = document.createElement('div');
    div.className = 'fva-action-wrap';
    if (action.type === 'switch' && (action.mode === 'ai' || action.mode === 'support')) {
      // Cross-door suggestion: one tap to the other side, same thread.
      const btn = document.createElement('button');
      btn.className = 'fva-action-btn fva-switch-btn';
      btn.textContent = action.label || ('Switch to ' + modeName(action.mode));
      btn.addEventListener('click', () => {
        if (routeSide()) switchMode(action.mode);
        else navigateChatRoute(action.mode);
      });
      div.appendChild(btn);
    } else if (action.url) {
      div.innerHTML = '<a href="' + escapeHtml(action.url) + '" target="_blank" class="fva-action-btn">' + escapeHtml(action.label) + '</a>';
    } else {
      return;
    }
    wrap.appendChild(div);
    scrollMessagesToBottom(wrap);
  }

  function appendMsg(sender, text, at, localId, isRead, senderName) {
    const wrap = body.querySelector('#fva-chat-messages');
    if (!wrap) return;
    const div = document.createElement('div');
    div.className = 'fva-msg ' + sender;
    if (localId) div.setAttribute('data-local-id', localId);
    const time = new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    let html = '';
    if (sender === 'agent' && senderName) {
      html += '<div class="bot-label">👤 ' + escapeHtml(senderName) + '</div>';
    }
    html += escapeHtml(text) + '<div class="time">' + time;
    if (sender === 'visitor') {
      html += ' <span class="read-receipt' + (isRead ? ' read' : '') + '">' + (isRead ? '✓✓' : '✓') + '</span>';
    }
    html += '</div>';
    div.innerHTML = html;
    wrap.appendChild(div);
    scrollMessagesToBottom(wrap);
  }

  function appendBotMsg(text, at, msgId) {
    const wrap = body.querySelector('#fva-chat-messages');
    if (!wrap) return;
    const div = document.createElement('div');
    div.className = 'fva-msg bot';
    const time = new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    div.innerHTML = '<div class="bot-label">🤖 ' + escapeHtml(botLabel()) + '</div>' + formatMsg(text) + '<div class="time">' + time + '</div>';
    wrap.appendChild(div);
    scrollMessagesToBottom(wrap);
    maybeSpeakBotText(text, msgId);
  }

  function formatMsg(s) {
    var h = escapeHtml(s).split('\\n').join('\n');
    h = h.replace(/\n/g, '<br>');
    h = h.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
    return h;
  }
  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function startPolling() { stopPolling(); pollTimer = setInterval(poll, 3000); }
  function stopPolling() { if (pollTimer) clearInterval(pollTimer); pollTimer = null; }

  async function poll() {
    if (!sessionId) return;
    const pollSid = sessionId;
    try {
      const res = await fetch(API + '/poll?sessionId=' + pollSid + '&since=' + lastMsgId);
      const data = await res.json();
      // Round 6: same guard as loadHistory. A login clear that landed
      // while this fetch was in flight wins: its rows are dropped.
      if (loginClearPromise) { try { await loginClearPromise; } catch (e) {} }
      if (!sessionId || sessionId !== pollSid) return;
      const typingEl = body.querySelector('#fva-typing');
      if (typingEl) typingEl.classList.toggle('show', !!data.agentTyping);

      // Update online status
      const statusEl = document.getElementById('fva-chat-status');
      if (statusEl && data.agentsOnline !== undefined) {
        statusEl.textContent = data.agentsOnline ? 'Online' : 'Away - ' + BOT_NAME + ' will help';
      }

      // Merged chat: keep the honest support state current.
      if (data.supportState) {
        supportState = data.supportState;
        if (IS_KOPABOOK && isOwnerMode()) { renderModeTabs(); updateHeaderPersona(); }
      }

      (data.messages || []).forEach(m => {
        if (m.id > lastMsgId) {
          lastMsgId = m.id;
          // Only a bot/agent reply ends the thinking bubble. The
          // visitor's own echo (and system notes) must NOT: the echo
          // arrives within seconds while the send is still working, and
          // clearing the bubble there left the chat silent until the
          // send settled — the 22:09 screenshot (message sent, no
          // working state, no reply). The reply still ends the bubble
          // even while the send fetch is pending, and records which send
          // it answers so a late send failure stays quiet.
          if (m.sender === 'bot' || m.sender === 'agent') {
            if (typingSeq) replyDeliveredSeq = typingSeq;
            hideBotTyping();
          }
          const existing = body.querySelectorAll('.fva-msg.visitor');
          if (m.sender === 'visitor' && existing.length) {
            const lastV = existing[existing.length - 1];
            if (lastV && lastV.textContent.includes(m.message.slice(0, 20))) {
              // Mark as read
              const rr = lastV.querySelector('.read-receipt');
              if (rr) { rr.textContent = '✓✓'; rr.classList.add('read'); }
              return;
            }
          }
          if (m.sender === 'bot') appendBotMsg(m.message, m.created_at, m.id);
          else if (m.sender === 'system') appendModeNote(m.message);
          else appendMsg(m.sender, m.message, m.created_at, null, m.sender === 'visitor' ? !!m.read_by_agent : false, m.sender_name);

          if ((m.sender === 'agent' || m.sender === 'bot') && m.sender !== 'visitor') {
            playSound();
            if (!isOpen) { unread++; updateBadge(); notify(m.message); }
          }
        }
      });

      if (data.status === 'closed' && !rated) showRating();
    } catch (e) {}
  }

  function showRating() {
    hideEmojiPicker();
    win.classList.add('fva-ended');
    const r = body.querySelector('#fva-chat-rating');
    if (r) r.style.display = 'block';
    const ia = body.querySelector('#fva-chat-input-area');
    if (ia) ia.style.display = 'none';
    const q = body.querySelector('#fva-chat-quick');
    if (q) q.style.display = 'none';
  }

  async function submitRating(value) {
    rated = true;
    try {
      await fetch(API + '/rate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, rating: value })
      });
    } catch (e) {}
    const r = body.querySelector('#fva-chat-rating');
    if (r) r.innerHTML = '<p>Thanks for your feedback! 🙏</p>';
  }

  async function emailTranscript() {
    let sheet = win.querySelector('#fva-transcript-sheet');
    if (!sheet) {
      sheet = document.createElement('div'); sheet.id = 'fva-transcript-sheet';
      sheet.innerHTML = '<div class="fva-sheet-card" role="dialog" aria-modal="true" aria-label="Email transcript"><h3>Email transcript</h3><p>Send a copy of this chat to your email.</p><input type="email" id="fva-transcript-email" placeholder="you@example.com" autocomplete="email"><p class="fva-sheet-error" role="alert"></p><div class="fva-sheet-actions"><button type="button" data-act="cancel">Cancel</button><button type="button" data-act="send" class="primary">Send transcript</button></div></div>';
      win.appendChild(sheet);
      sheet.addEventListener('click', async (e) => {
        const act = e.target.getAttribute && e.target.getAttribute('data-act');
        if (e.target === sheet || act === 'cancel') { sheet.style.display = 'none'; return; }
        if (act !== 'send') return;
        const input = sheet.querySelector('#fva-transcript-email');
        const err = sheet.querySelector('.fva-sheet-error');
        const email = (input.value || '').trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { err.textContent = 'Enter a valid email address.'; input.focus(); return; }
        e.target.disabled = true; err.textContent = 'Sending...';
        try {
          const res = await fetch(API + '/transcript', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId, email }) });
          const data = await res.json().catch(() => ({}));
          if (res.ok && data && (data.sent || data.ok)) { err.textContent = 'Transcript sent to ' + email; setTimeout(() => { sheet.style.display = 'none'; }, 1200); }
          else err.textContent = 'Could not send the transcript. Please try again.';
        } catch (err2) { err.textContent = 'Could not send transcript.'; }
        e.target.disabled = false;
      });
    }
    const input = sheet.querySelector('#fva-transcript-email');
    if (visitorEmail) input.value = visitorEmail;
    sheet.querySelector('.fva-sheet-error').textContent = '';
    sheet.style.display = 'flex';
    setTimeout(() => input.focus(), 50);
  }

  async function endChat() {
    if (!confirm('End this chat?')) return;
    hideEmojiPicker();
    try {
      await fetch(API + '/end', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId })
      });
    } catch (e) {}
    showRating();
    const inputArea = body.querySelector('#fva-chat-input-area');
    if (inputArea) inputArea.style.display = 'none';
  }

  function updateBadge() {
    const badge = document.getElementById('fva-chat-badge');
    if (badge) { badge.textContent = unread; badge.classList.toggle('show', unread > 0); }
  }

  function notify(text) {
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(BUSINESS_NAME, { body: text.slice(0, 100) });
    }
  }
  if ('Notification' in window && Notification.permission === 'default') {
    setTimeout(() => {
      try {
        const p = Notification.requestPermission();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch (e) {}
    }, 5000);
  }

  // Proactive invite: show after 30s if visitor hasn't chatted
  if (!proactiveShown && !sessionId) {
    setTimeout(() => {
      if (IS_KOPABOOK && isOwnerMode()) return;
      if (!isOpen && !sessionId) {
        invite.style.display = 'block';
        safeStoreSet(sessionStorage, 'fva_proactive_' + SITE_ID, '1');
        playSound();
      }
    }, 30000);
  }

  // Expose API for programmatic control
  window.FVAChat = {
    open: openChat,
    close: closeChat,
    send: sendMessage,
    setMode: switchMode,
    getMode: () => chatMode,
  };

  // Clean routes: /app/chat/ai and /app/chat/support land on their side.
  // The owner context arrives a moment after the app session loads, so
  // wait briefly for it before opening. The wait is 18s (90 x 200ms):
  // on a slow phone the session check can still be running when the
  // old 6s window expired, and the auto-open then never fired. A throw
  // inside one tick never kills the wait.
  (function autoOpenFromRoute() {
    const side = routeSide();
    if (!IS_KOPABOOK || (side !== 'ai' && side !== 'support')) return;
    let tries = 0;
    const t = setInterval(() => {
      tries++;
      try {
        if (isOwnerMode()) {
          clearInterval(t);
          setChatMode(side, true);
          openChat(side);
        } else if (tries > 90) {
          clearInterval(t);
        }
      } catch (e) {
        if (tries > 90) clearInterval(t);
      }
    }, 200);
  })();
})();
