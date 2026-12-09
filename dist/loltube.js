/*! Loltube 1.0.25 | GPL-3.0-only | https://github.com/specula-news/loltube
 * Ad blocking, SponsorBlock and the YouTube TV hooks build on ideas from TizenTube (GPL-3.0, reisxd) and youtube-webos (MIT). */
(() => {
  // userscript/src/hooks.js
  var processors = [];
  function addProcessor(name, fn) {
    processors.push({ name, fn });
  }
  function run(obj) {
    if (!obj || typeof obj !== "object") return;
    for (let i = 0; i < processors.length; i++) {
      try {
        processors[i].fn(obj);
      } catch (e) {
        console.warn("[Loltube] " + processors[i].name + " failed", e);
      }
    }
  }
  var installed = false;
  function installHooks() {
    if (installed) return;
    installed = true;
    const origParse = JSON.parse;
    JSON.parse = function parse2(text, reviver) {
      const result = origParse.call(this, text, reviver);
      if (result && typeof result === "object" && typeof text === "string" && text.length > 80) run(result);
      return result;
    };
    if (typeof Response !== "undefined" && Response.prototype && Response.prototype.json) {
      const origJson = Response.prototype.json;
      Response.prototype.json = function json() {
        return origJson.call(this).then((result) => {
          run(result);
          return result;
        });
      };
    }
  }
  function textOf(t) {
    if (!t) return "";
    if (typeof t === "string") return t;
    if (t.simpleText) return t.simpleText;
    if (t.content) return t.content;
    if (Array.isArray(t.runs)) return t.runs.map((r) => r.text || "").join("");
    return "";
  }

  // userscript/src/platform.js
  var native = window.LoltubeAndroid;
  var seq = 0;
  var pending = {};
  var eventListeners = {};
  var isAndroid = !!(native && typeof native.call === "function");
  var isTizen = !isAndroid && typeof window.tizen !== "undefined";
  var platformName = isAndroid ? "Android TV" : isTizen ? "Samsung TV" : "Browser";
  var nativeSettings = window.__LOLTUBE_NATIVE__ || {};
  var keeps = !!(native && typeof native.kept === "function" && typeof native.keep === "function");
  function keptGet(key) {
    if (!keeps) return null;
    try {
      const v = native.kept(String(key));
      return v === void 0 ? null : v;
    } catch (e) {
      return null;
    }
  }
  function keptSet(key, value) {
    if (!keeps) return;
    try {
      native.keep(String(key), value == null ? null : String(value));
    } catch (e) {
    }
  }
  window.__loltubeBridge = {
    resolve(id, ok, json) {
      const p = pending[id];
      if (!p) return;
      delete pending[id];
      clearTimeout(p.timer);
      let value = null;
      try {
        value = json ? JSON.parse(json) : null;
      } catch (e) {
        value = json;
      }
      if (ok) p.resolve(value);
      else p.reject(new Error(value && value.message || String(value || "failed")));
    },
    event(name, json) {
      let value = null;
      try {
        value = json ? JSON.parse(json) : null;
      } catch (e) {
        value = json;
      }
      for (const fn of (eventListeners[name] || []).slice()) {
        try {
          fn(value);
        } catch (e) {
          console.warn("[Loltube] bridge event listener failed", e);
        }
      }
    }
  };
  function call(method, args, timeoutMs) {
    if (!isAndroid) return Promise.reject(new Error("Only available in the Android TV app"));
    return new Promise((resolve2, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        if (pending[id]) {
          delete pending[id];
          reject(new Error("The app did not answer"));
        }
      }, timeoutMs || 3e4);
      pending[id] = { resolve: resolve2, reject, timer };
      try {
        native.call(id, method, JSON.stringify(args || {}));
      } catch (e) {
        clearTimeout(timer);
        delete pending[id];
        reject(e);
      }
    });
  }
  function send(method, args) {
    if (!isAndroid) return;
    call(method, args, 12e4).catch(() => {
    });
  }
  function onEvent(name, fn) {
    (eventListeners[name] = eventListeners[name] || []).push(fn);
    return () => {
      const list = eventListeners[name] || [];
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    };
  }
  function httpGet(url) {
    if (isAndroid) return call("http", { url }, 2e4);
    return fetch(url, { credentials: "omit" }).then((res) => res.text().then((body) => ({ status: res.status, body })));
  }
  function httpJson(url) {
    return httpGet(url).then((r) => {
      if (!r || r.status < 200 || r.status >= 300) throw new Error("HTTP " + (r ? r.status : "?"));
      return JSON.parse(r.body);
    });
  }
  function exitApp() {
    if (isAndroid) return send("exit");
    try {
      window.tizen.application.getCurrentApplication().exit();
    } catch (e) {
      try {
        window.close();
      } catch (e2) {
      }
    }
  }
  function nativeKey(name) {
    if (!isAndroid || !nativeSettings.keys) return false;
    send("key", { key: name });
    return true;
  }
  function keepScreenOn(on) {
    send("keepScreenOn", { on: !!on });
  }

  // userscript/src/auth.js
  var KEY = "loltube-auth";
  var SCOPE = "http://gdata.youtube.com https://www.googleapis.com/auth/youtube-paid-content";
  var FALLBACK_CLIENT = { id: "861556708454-d6dlm3lh05idd8npek18k6be8ba3oc68.apps.googleusercontent.com", secret: "SboVhoG9s0rNafixCSGGKXAT" };
  var AUTH_URL = /^(https:\/\/(www|m)\.youtube\.com)?\/(youtubei\/v1\/|api\/stats\/)/;
  var state = load();
  var client = null;
  var refreshing = null;
  var refreshTimer = null;
  var listeners = [];
  function parse(raw) {
    try {
      const s = JSON.parse(raw || "null");
      return s && s.refresh ? s : null;
    } catch (e) {
      return null;
    }
  }
  function load() {
    let raw = null;
    try {
      raw = window.localStorage.getItem(KEY);
    } catch (e) {
    }
    const page = parse(raw);
    if (page) {
      if (!keptGet(KEY)) keptSet(KEY, raw);
      return page;
    }
    const app2 = parse(keptGet(KEY));
    if (app2) {
      try {
        window.localStorage.setItem(KEY, JSON.stringify(app2));
      } catch (e) {
      }
    }
    return app2;
  }
  function save() {
    const raw = state ? JSON.stringify(state) : null;
    try {
      if (raw) window.localStorage.setItem(KEY, raw);
      else window.localStorage.removeItem(KEY);
    } catch (e) {
    }
    keptSet(KEY, raw);
    for (const fn of listeners.slice()) {
      try {
        fn(state);
      } catch (e) {
      }
    }
  }
  function signedIn() {
    return !!(state && state.refresh);
  }
  function account() {
    return state && state.account || null;
  }
  function onChange(fn) {
    listeners.push(fn);
    return () => {
      const i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    };
  }
  function token() {
    if (!state || !state.access) return null;
    if (state.expires && Date.now() > state.expires - 5e3) {
      renew();
      return null;
    }
    return state.access;
  }
  async function freshToken() {
    if (!state || !state.refresh) return null;
    if (!state.expires || Date.now() > state.expires - 6e4) await renew();
    return state && state.access && Date.now() < (state.expires || 0) ? state.access : null;
  }
  function wantsToken(url) {
    if (typeof url !== "string") url = url && url.url ? url.url : String(url || "");
    return AUTH_URL.test(url);
  }
  function installAuthHeader() {
    const XHR = window.XMLHttpRequest && window.XMLHttpRequest.prototype;
    if (XHR && !XHR.__ltAuth) {
      XHR.__ltAuth = true;
      const open2 = XHR.open;
      const setHeader = XHR.setRequestHeader;
      const send2 = XHR.send;
      XHR.open = function(method, url) {
        this.__ltUrl = url;
        this.__ltHasAuth = false;
        return open2.apply(this, arguments);
      };
      XHR.setRequestHeader = function(name) {
        if (/^authorization$/i.test(name)) this.__ltHasAuth = true;
        return setHeader.apply(this, arguments);
      };
      XHR.send = function() {
        if (!this.__ltHasAuth && wantsToken(this.__ltUrl)) {
          const t = token();
          if (t) {
            try {
              setHeader.call(this, "Authorization", "Bearer " + t);
            } catch (e) {
            }
          }
        }
        return send2.apply(this, arguments);
      };
    }
    if (typeof window.fetch === "function" && !window.fetch.__ltAuth) {
      const orig = window.fetch;
      const wrapped = function(input, init) {
        try {
          const url = typeof input === "string" ? input : input && input.url;
          const t = !(init && init.ltNoAuth) && wantsToken(url) ? token() : null;
          if (t) {
            const headers = new Headers(init && init.headers || input && typeof input !== "string" && input.headers || void 0);
            if (!headers.has("Authorization")) {
              headers.set("Authorization", "Bearer " + t);
              init = Object.assign({}, init || {}, { headers });
            }
          }
        } catch (e) {
        }
        return orig.call(this, input, init);
      };
      wrapped.__ltAuth = true;
      window.fetch = wrapped;
    }
    if (state) schedule();
  }
  async function clientInfo() {
    if (client) return client;
    try {
      const s = document.getElementById("base-js") || Array.prototype.find.call(document.scripts, (x) => /kabuki|\/base\.js|_app/.test(x.src || ""));
      if (s && s.src) {
        const text = await (await fetch(s.src)).text();
        const m = /clientId:"([^"]+)",[^"]*?:"([^"]+)"/.exec(text);
        if (m) client = { id: m[1], secret: m[2] };
      }
    } catch (e) {
    }
    if (!client) client = FALLBACK_CLIENT;
    return client;
  }
  async function post(path, body) {
    const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), credentials: "omit" });
    let data2 = null;
    try {
      data2 = await r.json();
    } catch (e) {
      data2 = null;
    }
    if (!data2) throw new Error("YouTube answered " + r.status);
    return data2;
  }
  function deviceId() {
    let id = null;
    try {
      id = window.localStorage.getItem("loltube-device");
      if (!id) {
        id = "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
          const r = Math.random() * 16 | 0;
          return (c === "x" ? r : r & 3 | 8).toString(16);
        });
        window.localStorage.setItem("loltube-device", id);
      }
    } catch (e) {
      id = String(Date.now());
    }
    return id;
  }
  async function startSignIn(on) {
    const c = await clientInfo();
    const d = await post("/o/oauth2/device/code", { client_id: c.id, scope: SCOPE, device_id: deviceId(), device_model: "ytlr::" });
    if (!d.device_code || !d.user_code) throw new Error(d.error_description || d.error || "No sign-in code");
    let stopped = false;
    let interval = Math.max(2, Number(d.interval) || 5) * 1e3;
    const expiresAt = Date.now() + (Number(d.expires_in) || 1800) * 1e3;
    let timer = null;
    const poll = async () => {
      if (stopped) return;
      if (Date.now() > expiresAt) {
        stopped = true;
        if (on.expired) on.expired();
        return;
      }
      let t = null;
      try {
        t = await post("/o/oauth2/token", { client_id: c.id, client_secret: c.secret, code: d.device_code, grant_type: "http://oauth.net/grant_type/device/1.0" });
      } catch (e) {
        t = { error: "network" };
      }
      if (stopped) return;
      if (t.access_token) {
        stopped = true;
        state = { access: t.access_token, refresh: t.refresh_token, expires: Date.now() + (Number(t.expires_in) || 3600) * 1e3, account: null };
        save();
        schedule();
        if (on.done) on.done();
        return;
      }
      if (t.error === "slow_down") interval += 3e3;
      else if (t.error === "access_denied") {
        stopped = true;
        if (on.fail) on.fail("You said no on your phone. Start again to sign in.");
        return;
      } else if (t.error === "expired_token") {
        stopped = true;
        if (on.expired) on.expired();
        return;
      }
      timer = setTimeout(poll, interval);
    };
    timer = setTimeout(poll, interval);
    return {
      code: d.user_code,
      url: d.verification_url || "https://www.youtube.com/activate",
      expiresAt,
      cancel() {
        stopped = true;
        clearTimeout(timer);
      }
    };
  }
  function renew() {
    if (refreshing) return refreshing;
    if (!state || !state.refresh) return Promise.resolve(false);
    refreshing = (async () => {
      try {
        const c = await clientInfo();
        const t = await post("/o/oauth2/token", { client_id: c.id, client_secret: c.secret, refresh_token: state.refresh, grant_type: "refresh_token" });
        if (t.access_token) {
          state.access = t.access_token;
          state.expires = Date.now() + (Number(t.expires_in) || 3600) * 1e3;
          save();
          schedule();
          return true;
        }
        if (t.error === "invalid_grant" || t.error === "unauthorized_client") {
          state = null;
          save();
        }
        return false;
      } catch (e) {
        schedule(6e4);
        return false;
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  }
  function schedule(ms) {
    clearTimeout(refreshTimer);
    if (!state) return;
    const wait = ms || Math.max(1e4, (state.expires || 0) - Date.now() - 5 * 6e4);
    refreshTimer = setTimeout(() => renew(), wait);
  }
  function ready() {
    if (!state) return Promise.resolve(false);
    if (state.expires && Date.now() < state.expires - 3e4) return Promise.resolve(true);
    return Promise.race([renew(), new Promise((r) => setTimeout(() => r(false), 8e3))]);
  }
  function setAccount(a) {
    if (!state) return;
    state.account = a;
    save();
  }
  function signOut() {
    const old = state;
    state = null;
    clearTimeout(refreshTimer);
    save();
    if (old && old.refresh) fetch("/o/oauth2/revoke?token=" + encodeURIComponent(old.refresh), { method: "POST", credentials: "omit" }).catch(() => {
    });
  }
  function accountFrom(resp) {
    let found = null;
    const text = (t) => !t ? "" : typeof t === "string" ? t : t.simpleText || (Array.isArray(t.runs) ? t.runs.map((r) => r.text || "").join("") : "");
    (function walk2(n, depth) {
      if (found || !n || typeof n !== "object" || depth > 14) return;
      if (n.accountName && (n.isSelected !== false || !found)) {
        const thumbs = n.accountPhoto && n.accountPhoto.thumbnails || [];
        found = { name: text(n.accountName), handle: text(n.channelHandle) || text(n.accountByline), photo: thumbs.length ? thumbs[thumbs.length - 1].url : null };
        return;
      }
      for (const k in n) if (n[k] && typeof n[k] === "object") walk2(n[k], depth + 1);
    })(resp, 0);
    if (found && found.photo && found.photo.indexOf("//") === 0) found.photo = "https:" + found.photo;
    return found;
  }

  // userscript/src/config.js
  var KEY2 = "loltube-config";
  var DEFAULTS = {
    // ── Start ──
    startIn: "home",
    // 'home' (Loltube Home) | 'classic' (YouTube's own TV screens, developer option)
    // ── Screen & touch (TVs, car screens, phones) ──
    uiScale: "auto",
    // 'auto' or a % (bigger = everything larger; car screens like ~130)
    screenEdges: 0,
    // space kept free at the screen's edges, in % (0–10), for TVs that cut the edges off
    layoutMode: "auto",
    // auto | tv | compact (narrow screens: icon-only menu, smaller banner)
    touchControls: "auto",
    // auto | on | off (big on-screen buttons over the video)
    // ── Look ──
    theme: "amber",
    // amber | glass | purple | youtube | custom
    customAccent: "#f0a63a",
    customBg: "#131110",
    font: "lolish",
    // lolish (DM Sans + Fraunces) | system
    displayFont: true,
    // Fraunces italic for big titles (Lolish amber look)
    textScale: 100,
    // %
    corners: 14,
    // card corner radius in px (1080p)
    animations: true,
    glow: true,
    // soft artwork glow behind Home
    blur: false,
    // frosted glass blur (heavy on cheap TVs)
    clock: true,
    clock24h: true,
    clockOverYouTube: false,
    // also show the clock on YouTube's own screens (never during video)
    // ── Menu & icons ──
    menuPosition: "top",
    // top | left
    menuScale: 100,
    // %
    iconScale: 100,
    // %
    menuLabels: true,
    menu: [],
    // [{ id, label?, icon?, hidden? }] in display order; [] = default order
    // ── Home & cards ──
    hero: true,
    heroSeconds: 10,
    heroCount: 8,
    heroScale: 100,
    // % of the default banner height
    cardScale: 100,
    // % of the default card size
    focusZoom: 108,
    // % a focused card grows
    cardTitles: true,
    cardChannel: true,
    cardDuration: true,
    cardProgress: true,
    rowTitleScale: 100,
    hiddenRows: [],
    // row titles the user hid
    rowChoice: {},
    // Home: row title → shown (true) / hidden (false)
    newRows: true,
    // Home: show rows YouTube adds that aren't in rowChoice yet
    knownHomeRows: [],
    // row titles seen on Home (for the chooser)
    rowRefresh: true,
    // a Refresh card at the end of each row
    previews: true,
    // a card that stays selected plays a preview in a box under its row
    previewDelay: 5,
    // seconds on a card before its preview starts
    previewOpen: 0,
    // seconds of preview before it opens in the player (0 = keeps playing while you browse)
    previewSound: true,
    // previews play with sound (Settings › Home & cards › Sound in previews)
    previewSoundV: 0,
    // 1 once sound was switched on for everyone who had it off from the old default
    homeV: 0,
    // 1 once the December changes were made for everyone (see load: Newest uploads, previews)
    rowOrder: [],
    // row titles moved up/down by the user
    // ── Floating widgets (Layout editor) ──
    // x / y are % of the screen (anchor = the widget's top-left corner), scale is %.
    widgets: {
      clock: { x: null, y: null, scale: 100, hidden: false },
      // null x/y = in the menu bar
      logo: { x: null, y: null, scale: 100, hidden: false },
      toast: { x: null, y: null, scale: 100, hidden: false },
      speed: { x: null, y: null, scale: 100, hidden: false }
    },
    // ── Ad blocking ──
    adblock: true,
    hidePaidPromo: true,
    // "Includes paid promotion" overlay
    hideShopping: true,
    // shopping buttons in the player
    hideSigninNudges: true,
    // "Sign in" / feed nudges on Home
    hideShorts: false,
    hideEndCards: false,
    skipStillWatching: true,
    // removes "Are you still watching?"
    // ── SponsorBlock ──
    sponsorBlock: true,
    sbToast: true,
    sbMarkers: true,
    // skip = jump over it, show = only mark it on the timeline, off = ignore
    sbCategories: {
      sponsor: "skip",
      selfpromo: "skip",
      interaction: "skip",
      intro: "show",
      outro: "show",
      preview: "show",
      music_offtopic: "skip",
      filler: "off"
    },
    // ── DeArrow ──
    deArrow: true,
    deArrowThumbs: false,
    // ── Player ──
    defaultSpeed: 1,
    rememberSpeed: false,
    lastSpeed: 1,
    preferredQuality: "max",
    // max (highest the TV plays smoothly) | auto | 4320 | 2160 | 1440 | 1080 | 720 | 480 | 360
    forceQuality: true,
    // keep that resolution (formats the TV's chip plays only, so it doesn't stutter)
    preferredCodec: "hw",
    // hw (what the TV's video chip plays) | any | vp9 | av01 | avc1
    playV: 0,
    // 2 once the defaults were switched to "what the TV plays, highest kept"
    seekStep: 10,
    // seconds for ◀ ▶ in the player
    autoplayNext: true,
    // play the next video when one ends
    autoplaySeconds: 8,
    // countdown before the next video
    controlsSeconds: 5,
    // the player's controls hide after this long
    playerClock: true,
    // the clock in the player's top corner
    playerRelated: true,
    // "Up next" row under the player's buttons
    searchHistory: [],
    // your last searches (newest first)
    keepSearchHistory: true,
    // ── Developer ──
    // Loltube draws every screen itself; YouTube only plays the video underneath. This shows
    // YouTube's own TV screens instead (for testing only).
    youtubeScreens: false,
    classicColors: true,
    // paint YouTube's own screens in the Loltube theme
    classicGuideOrder: [],
    // browseIds in order
    classicGuideHidden: [],
    // browseIds hidden from YouTube's side menu
    // ── Misc ──
    welcomeShown: false,
    signInOffered: 0,
    playerLayout: null,
    // { left, center, right }: the player's buttons in order (hold OK on one to move it)
    playerHidden: [],
    // player buttons you hid
    playerButtonSize: 60,
    // % of the old size: slim by default
    ccOn: false,
    // subtitles in every video
    ccLang: "",
    // their language ('' = the video's own)
    ccTranslate: "",
    // translate them into this language ('' = no translation)
    ccSize: 100,
    navAvatar: true,
    // your YouTube picture at the end of the menu (Loltube's sign-in)
    signInWith: "loltube",
    // 'loltube': Loltube's own sign-in (a code); 'youtube': YouTube's TV screens
    lastUpdateCheck: 0,
    skippedUpdate: null
  };
  var listeners2 = [];
  var data = load2();
  function clone(v) {
    return v === void 0 ? v : JSON.parse(JSON.stringify(v));
  }
  function merge(defaults, saved) {
    const out = clone(defaults);
    if (!saved || typeof saved !== "object") return out;
    for (const k of Object.keys(saved)) {
      const d = defaults[k];
      const s = saved[k];
      if (d && typeof d === "object" && !Array.isArray(d) && s && typeof s === "object" && !Array.isArray(s)) {
        out[k] = merge(d, s);
      } else {
        out[k] = s;
      }
    }
    return out;
  }
  function load2() {
    try {
      let raw = null;
      try {
        raw = window.localStorage.getItem(KEY2);
      } catch (e) {
      }
      if (!raw) raw = keptGet(KEY2);
      else if (!keptGet(KEY2)) keptSet(KEY2, raw);
      const d = merge(DEFAULTS, raw ? JSON.parse(raw) : null);
      if (d.playV !== 2) {
        if (d.preferredCodec === "any") d.preferredCodec = "hw";
        d.forceQuality = true;
        d.playV = 2;
      }
      if (d.previewSoundV !== 1) {
        d.previewSound = true;
        d.previewSoundV = 1;
      }
      if (d.homeV !== 1) {
        const old = (t) => t === "Recently uploaded" || t === "Newest uploads";
        const choice = Object.assign({}, d.rowChoice || {});
        delete choice["Recently uploaded"];
        delete choice["Newest uploads"];
        d.rowChoice = choice;
        d.rowOrder = (d.rowOrder || []).filter((t) => !old(t));
        d.hiddenRows = (d.hiddenRows || []).filter((t) => !old(t));
        if (d.previewDelay === 3) d.previewDelay = 5;
        if (d.previewOpen === 15) d.previewOpen = 0;
        d.homeV = 1;
        setTimeout(save2, 0);
      }
      if (d.screenEdges === "auto") d.screenEdges = 0;
      if (d.widgets && d.widgets.logo) d.widgets.logo = { x: null, y: null, scale: 100, hidden: false };
      return d;
    } catch (e) {
      return clone(DEFAULTS);
    }
  }
  function save2() {
    const raw = JSON.stringify(data);
    try {
      window.localStorage.setItem(KEY2, raw);
    } catch (e) {
    }
    keptSet(KEY2, raw);
  }
  function get(key) {
    const v = data[key];
    return v && typeof v === "object" ? clone(v) : v;
  }
  function set(key, value) {
    data[key] = clone(value);
    save2();
    for (const fn of listeners2.slice()) {
      try {
        fn(key, value);
      } catch (e) {
        console.warn("[Loltube] settings listener failed", e);
      }
    }
  }
  function setIn(key, field, value) {
    const obj = get(key) || {};
    obj[field] = value;
    set(key, obj);
  }
  function onChange2(fn) {
    listeners2.push(fn);
    return () => {
      const i = listeners2.indexOf(fn);
      if (i >= 0) listeners2.splice(i, 1);
    };
  }
  var RESET_GROUPS = [
    {
      id: "look",
      label: "Look",
      hint: "Theme, colours, fonts, corners, animations, glow, the clock",
      icon: "cat_palette",
      keys: ["theme", "customAccent", "customBg", "font", "displayFont", "corners", "animations", "glow", "blur", "clock", "clock24h", "clockOverYouTube"]
    },
    {
      id: "sizes",
      label: "Sizes",
      hint: "Screen size and edges, text, menu, icons, banner, cards, row titles, zoom",
      icon: "aspect",
      keys: ["uiScale", "screenEdges", "layoutMode", "touchControls", "textScale", "menuScale", "iconScale", "heroScale", "cardScale", "rowTitleScale", "focusZoom"]
    },
    {
      id: "menu",
      label: "Menu",
      hint: "Order, names, icons and hidden items; on top or on the left; labels",
      icon: "sort",
      keys: ["menuPosition", "menuLabels", "menu"]
    },
    {
      id: "layout",
      label: "Layout editor",
      hint: "Where the clock, notifications and badges sit, and their size",
      icon: "tune",
      keys: ["widgets"]
    },
    {
      id: "home",
      label: "Home & cards",
      hint: "Banner, rows and their order, card details, previews",
      icon: "home",
      keys: ["hero", "heroSeconds", "heroCount", "cardTitles", "cardChannel", "cardDuration", "cardProgress", "hiddenRows", "rowChoice", "newRows", "knownHomeRows", "rowRefresh", "previews", "previewDelay", "previewOpen", "previewSound", "rowOrder"]
    },
    {
      id: "buttons",
      label: "Player buttons",
      hint: "Order, size and hidden buttons in the player",
      icon: "play",
      keys: ["playerLayout", "playerHidden", "playerButtonSize"]
    },
    {
      id: "player",
      label: "Player",
      hint: "Speed, quality, jumps, autoplay, subtitles",
      icon: "subtitles",
      keys: ["defaultSpeed", "rememberSpeed", "lastSpeed", "preferredQuality", "forceQuality", "preferredCodec", "seekStep", "autoplayNext", "autoplaySeconds", "controlsSeconds", "playerClock", "playerRelated", "ccOn", "ccLang", "ccTranslate", "ccSize"]
    },
    {
      id: "block",
      label: "Ads & sponsors",
      hint: "Ad blocking, SponsorBlock, DeArrow, Shorts",
      icon: "filter",
      keys: ["adblock", "hidePaidPromo", "hideShopping", "hideSigninNudges", "hideShorts", "hideEndCards", "skipStillWatching", "sponsorBlock", "sbToast", "sbMarkers", "sbCategories", "deArrow", "deArrowThumbs"]
    },
    {
      id: "account",
      label: "Account & search",
      hint: "Search history and how you sign in (you stay signed in)",
      icon: "person",
      keys: ["searchHistory", "keepSearchHistory", "signInWith", "navAvatar"]
    },
    {
      id: "dev",
      label: "Developer",
      hint: "Start screen and YouTube’s own screens",
      icon: "settings",
      keys: ["startIn", "youtubeScreens", "classicColors", "classicGuideOrder", "classicGuideHidden"]
    }
  ];
  function resetGroups(ids) {
    const keys = [];
    for (const g of RESET_GROUPS) if (ids.indexOf(g.id) >= 0) {
      for (const k of g.keys) if (k in DEFAULTS) keys.push(k);
    }
    if (keys.length) reset(keys);
    return keys;
  }
  function reset(keys) {
    const list = keys || Object.keys(DEFAULTS);
    for (const k of list) data[k] = clone(DEFAULTS[k]);
    save2();
    for (const fn of listeners2.slice()) {
      try {
        fn("*", null);
      } catch (e) {
      }
    }
  }
  function all() {
    return clone(data);
  }

  // userscript/src/features/adblock.js
  function isShortItem(item) {
    if (!item) return false;
    const t = item.tileRenderer;
    if (t) {
      if (t.tvhtml5ShelfRendererType === "TVHTML5_TILE_RENDERER_TYPE_SHORTS") return true;
      if (t.onSelectCommand && t.onSelectCommand.reelWatchEndpoint) return true;
    }
    const l = item.lockupViewModel;
    if (l && l.contentType === "LOCKUP_CONTENT_TYPE_SHORT") return true;
    return false;
  }
  function cleanItems(items) {
    if (!Array.isArray(items)) return items;
    const adblock = get("adblock");
    const hideShorts = get("hideShorts");
    return items.filter((item) => {
      if (!item) return false;
      if (adblock && item.adSlotRenderer) return false;
      if (hideShorts && isShortItem(item)) return false;
      return true;
    });
  }
  function cleanShelves(contents) {
    if (!Array.isArray(contents)) return contents;
    const adblock = get("adblock");
    const hideNudges = get("hideSigninNudges");
    const hideShorts = get("hideShorts");
    const out = [];
    for (const shelf of contents) {
      if (!shelf) continue;
      if (adblock && (shelf.adSlotRenderer || shelf.tvMastheadRenderer || shelf.mastheadRenderer)) continue;
      if (hideNudges && (shelf.feedNudgeRenderer || shelf.alertWithActionsRenderer)) continue;
      const s = shelf.shelfRenderer;
      if (s) {
        if (hideShorts && s.tvhtml5ShelfRendererType === "TVHTML5_SHELF_RENDERER_TYPE_SHORTS") continue;
        const c = s.content;
        if (c && c.horizontalListRenderer && c.horizontalListRenderer.items) {
          c.horizontalListRenderer.items = cleanItems(c.horizontalListRenderer.items);
        }
        if (c && c.gridRenderer && c.gridRenderer.items) {
          c.gridRenderer.items = cleanItems(c.gridRenderer.items);
        }
      }
      out.push(shelf);
    }
    return out;
  }
  function codecOf(mime) {
    const m = /codecs="?([a-z0-9]+)/i.exec(mime || "");
    const c = m ? m[1].toLowerCase() : "";
    if (c === "vp9" || c.indexOf("vp09") === 0) return "vp09";
    if (c.indexOf("av01") === 0) return "av01";
    if (c.indexOf("avc1") === 0 || c.indexOf("avc3") === 0) return "avc1";
    if (c.indexOf("hev1") === 0 || c.indexOf("hvc1") === 0) return "hev1";
    return "";
  }
  var lastSeen = null;
  function lastFormats() {
    return lastSeen;
  }
  var shortList = (fs) => (fs || []).filter((f) => f && f.mimeType && f.mimeType.indexOf("video/") === 0).map((f) => "".concat(codecOf(f.mimeType), "-").concat(Math.min(f.width || 0, f.height || 0) || f.height, "p").concat(f.fps || ""));
  function playableFormats(formats, caps = nativeSettings.video) {
    if (!caps || !caps.hw || !Array.isArray(formats)) return formats;
    const ok = (f) => {
      if (!f || !f.mimeType || f.mimeType.indexOf("video/") !== 0) return true;
      const cap = caps.hw[codecOf(f.mimeType)];
      if (!cap) return true;
      const w = f.width || 0, hgt = f.height || 0;
      const size = w && hgt ? Math.min(w, hgt) : hgt;
      const limit = (f.fps || 30) > 31 ? cap.h60 : cap.h30;
      if (!limit) return false;
      return size <= limit;
    };
    const kept = formats.filter(ok);
    const out = kept.some((f) => f && f.mimeType && f.mimeType.indexOf("video/") === 0) ? kept : formats;
    lastSeen = { offered: shortList(formats), kept: shortList(out), caps };
    return out;
  }
  function cleanPlayerResponse(r) {
    if (!r || typeof r !== "object") return;
    if (get("adblock")) {
      if (r.adPlacements) r.adPlacements = [];
      if (r.playerAds) r.playerAds = false;
      if (r.adSlots) r.adSlots = [];
      if (r.adBreakHeartbeatParams) delete r.adBreakHeartbeatParams;
    }
    if (r.paidContentOverlay && get("hidePaidPromo")) r.paidContentOverlay = null;
    if (r.endscreen && get("hideEndCards")) r.endscreen = null;
    if (Array.isArray(r.messages) && get("skipStillWatching")) {
      r.messages = r.messages.filter((m) => !(m && m.youThereRenderer));
    }
    const codec = get("preferredCodec");
    const formats = r.streamingData && r.streamingData.adaptiveFormats;
    if (codec === "hw" && Array.isArray(formats)) {
      r.streamingData.adaptiveFormats = playableFormats(formats);
    } else if (Array.isArray(formats)) {
      lastSeen = { offered: shortList(formats), kept: null, setting: codec };
    }
    if (codec === "hw") {
    } else if (codec && codec !== "any" && Array.isArray(formats)) {
      const has = formats.some((f) => f && f.mimeType && f.mimeType.indexOf("video/") === 0 && f.mimeType.indexOf(codec) >= 0);
      if (has) {
        r.streamingData.adaptiveFormats = formats.filter(
          (f) => !f || !f.mimeType || f.mimeType.indexOf("audio/") === 0 || f.mimeType.indexOf(codec) >= 0
        );
      }
    }
  }
  function process(r) {
    cleanPlayerResponse(r);
    if (r.playerResponse) cleanPlayerResponse(r.playerResponse);
    const overlay = r.playerOverlays && r.playerOverlays.playerOverlayRenderer;
    if (overlay && Array.isArray(overlay.timelyActionRenderers) && get("hideShopping")) {
      overlay.timelyActionRenderers = overlay.timelyActionRenderers.filter((a) => {
        const type = a && a.timelyActionRenderer && a.timelyActionRenderer.type;
        return type !== "TIMELY_ACTION_TYPE_SHOPPING" && type !== "TIMELY_ACTION_TYPE_NFL_WATERMARK";
      });
    }
    const surface = r.contents && r.contents.tvBrowseRenderer && r.contents.tvBrowseRenderer.content && r.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer && r.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content;
    if (surface) {
      if (surface.sectionListRenderer && surface.sectionListRenderer.contents) {
        surface.sectionListRenderer.contents = cleanShelves(surface.sectionListRenderer.contents);
      }
      if (surface.gridRenderer && surface.gridRenderer.items) {
        surface.gridRenderer.items = cleanItems(surface.gridRenderer.items);
      }
    }
    const nav = r.contents && r.contents.tvBrowseRenderer && r.contents.tvBrowseRenderer.content && r.contents.tvBrowseRenderer.content.tvSecondaryNavRenderer;
    if (nav && Array.isArray(nav.sections)) {
      for (const section of nav.sections) {
        const tabs = section && section.tvSecondaryNavSectionRenderer && section.tvSecondaryNavSectionRenderer.tabs;
        if (!Array.isArray(tabs)) continue;
        for (const tab of tabs) {
          const content = tab && tab.tabRenderer && tab.tabRenderer.content && tab.tabRenderer.content.tvSurfaceContentRenderer && tab.tabRenderer.content.tvSurfaceContentRenderer.content;
          if (!content) continue;
          if (content.sectionListRenderer && content.sectionListRenderer.contents) {
            content.sectionListRenderer.contents = cleanShelves(content.sectionListRenderer.contents);
          }
          if (content.gridRenderer && content.gridRenderer.items) content.gridRenderer.items = cleanItems(content.gridRenderer.items);
        }
      }
    }
    if (r.contents && r.contents.sectionListRenderer && r.contents.sectionListRenderer.contents) {
      r.contents.sectionListRenderer.contents = cleanShelves(r.contents.sectionListRenderer.contents);
    }
    const cc = r.continuationContents;
    if (cc) {
      if (cc.sectionListContinuation && cc.sectionListContinuation.contents) {
        cc.sectionListContinuation.contents = cleanShelves(cc.sectionListContinuation.contents);
      }
      if (cc.horizontalListContinuation && cc.horizontalListContinuation.items) {
        cc.horizontalListContinuation.items = cleanItems(cc.horizontalListContinuation.items);
      }
      if (cc.gridContinuation && cc.gridContinuation.items) {
        cc.gridContinuation.items = cleanItems(cc.gridContinuation.items);
      }
    }
    const pivot = r.contents && r.contents.singleColumnWatchNextResults && r.contents.singleColumnWatchNextResults.pivot && r.contents.singleColumnWatchNextResults.pivot.sectionListRenderer;
    if (pivot && pivot.contents) pivot.contents = cleanShelves(pivot.contents);
    if (!Array.isArray(r) && Array.isArray(r.entries) && get("adblock")) {
      r.entries = r.entries.filter((e) => {
        const ep = e && e.command && e.command.reelWatchEndpoint;
        return !(ep && ep.adClientParams && ep.adClientParams.isAd);
      });
    }
  }
  function initAdblock() {
    addProcessor("adblock", process);
  }

  // userscript/src/features/guide.js
  var lastGuide = [];
  var guideListeners = [];
  function guideEntries() {
    return lastGuide.slice();
  }
  function onGuide(fn) {
    guideListeners.push(fn);
  }
  function entryKey(entry) {
    const ep = entry && entry.navigationEndpoint;
    if (!ep) return null;
    if (ep.browseEndpoint && ep.browseEndpoint.browseId) return ep.browseEndpoint.browseId;
    if (ep.searchEndpoint) return "search";
    if (ep.customAction && ep.customAction.action) return ep.customAction.action;
    if (ep.signalNavigationEndpoint && ep.signalNavigationEndpoint.signal) return "signal:" + ep.signalNavigationEndpoint.signal;
    if (ep.applicationSettingsEndpoint || ep.settingsEndpoint) return "settings";
    return null;
  }
  function loltubeEntry(title, action, icon2) {
    return {
      guideEntryRenderer: {
        navigationEndpoint: { customAction: { action } },
        trackingParams: null,
        formattedTitle: { simpleText: title },
        icon: { iconType: icon2 }
      }
    };
  }
  function process2(r) {
    if (!r.items || !Array.isArray(r.items)) return;
    const first = r.items[0] && r.items[0].guideSectionRenderer;
    if (!first || !Array.isArray(first.items)) return;
    const seen = [];
    for (const section of r.items) {
      const items2 = section && section.guideSectionRenderer && section.guideSectionRenderer.items;
      if (!Array.isArray(items2)) continue;
      for (const item of items2) {
        const g = item && item.guideEntryRenderer;
        if (!g) continue;
        const key = entryKey(g);
        if (!key || key.indexOf("LOLTUBE_") === 0) continue;
        seen.push({
          key,
          title: textOf(g.formattedTitle) || textOf(g.title) || key,
          iconType: g.icon && g.icon.iconType,
          endpoint: g.navigationEndpoint,
          thumbnail: g.thumbnail && g.thumbnail.thumbnails && g.thumbnail.thumbnails.length ? g.thumbnail.thumbnails[g.thumbnail.thumbnails.length - 1].url : null
        });
      }
    }
    if (seen.length) {
      lastGuide = seen;
      for (const fn of guideListeners) {
        try {
          fn(seen);
        } catch (e) {
        }
      }
    }
    const order = get("classicGuideOrder") || [];
    const hidden = get("classicGuideHidden") || [];
    let items = first.items.filter((item) => {
      const g = item && item.guideEntryRenderer;
      const key = g && entryKey(g);
      return !(key && hidden.indexOf(key) >= 0);
    });
    if (order.length) {
      const rank = (item) => {
        const g = item && item.guideEntryRenderer;
        const i = order.indexOf(g && entryKey(g));
        return i < 0 ? 1e3 : i;
      };
      items = items.map((item, i) => ({ item, i })).sort((a, b) => rank(a.item) - rank(b.item) || a.i - b.i).map((x) => x.item);
    }
    if (!items.some((i) => i && i.guideEntryRenderer && entryKey(i.guideEntryRenderer) === "LOLTUBE_HOME")) {
      items.unshift(loltubeEntry("Loltube settings", "LOLTUBE_SETTINGS", "SETTINGS"));
      items.unshift(loltubeEntry("Loltube Home", "LOLTUBE_HOME", "TV"));
    }
    first.items = items;
  }
  function initGuide() {
    addProcessor("guide", process2);
  }

  // userscript/src/features/dearrow.js
  var cache = {};
  var waiting = {};
  var active = 0;
  var queue = [];
  function pump() {
    while (active < 4 && queue.length) {
      const job = queue.shift();
      active++;
      job().then(
        () => {
          active--;
          pump();
        },
        () => {
          active--;
          pump();
        }
      );
    }
  }
  function cleanTitle(t) {
    return String(t || "").replace(/^>\s*/, "").trim();
  }
  function branding(videoId) {
    if (!videoId) return Promise.resolve(null);
    if (videoId in cache) return Promise.resolve(cache[videoId]);
    if (waiting[videoId]) return waiting[videoId];
    waiting[videoId] = new Promise((resolve2) => {
      queue.push(
        () => httpJson("https://sponsor.ajay.app/api/branding?videoID=" + encodeURIComponent(videoId)).then((data2) => {
          let out = null;
          const title = data2 && data2.titles && data2.titles.find((t) => t && !t.original && (t.votes >= 0 || t.locked));
          const thumb = data2 && data2.thumbnails && data2.thumbnails.find((t) => t && !t.original && typeof t.timestamp === "number");
          if (title || thumb) {
            out = {
              title: title ? cleanTitle(title.title) : null,
              thumb: thumb ? "https://dearrow-thumb.ajay.app/api/v1/getThumbnail?videoID=" + encodeURIComponent(videoId) + "&time=" + thumb.timestamp : null
            };
          }
          cache[videoId] = out;
          resolve2(out);
        }).catch(() => {
          cache[videoId] = null;
          resolve2(null);
        })
      );
      pump();
    });
    return waiting[videoId];
  }
  function processItems(items) {
    if (!Array.isArray(items) || !get("deArrow")) return;
    for (const item of items) {
      const t = item && item.tileRenderer;
      const l = item && item.lockupViewModel;
      const id = t && t.contentType === "TILE_CONTENT_TYPE_VIDEO" && t.contentId || l && l.contentType === "LOCKUP_CONTENT_TYPE_VIDEO" && l.contentId;
      if (!id) continue;
      branding(id).then((b) => {
        if (!b) return;
        if (b.title) {
          if (t && t.metadata && t.metadata.tileMetadataRenderer) t.metadata.tileMetadataRenderer.title = { simpleText: b.title };
          if (l && l.metadata && l.metadata.lockupMetadataViewModel && l.metadata.lockupMetadataViewModel.title) l.metadata.lockupMetadataViewModel.title.content = b.title;
        }
        if (b.thumb && get("deArrowThumbs")) {
          const pic = [{ url: b.thumb, width: 1280, height: 720 }];
          if (t && t.header && t.header.tileHeaderRenderer && t.header.tileHeaderRenderer.thumbnail) t.header.tileHeaderRenderer.thumbnail.thumbnails = pic;
          if (l && l.contentImage && l.contentImage.thumbnailViewModel && l.contentImage.thumbnailViewModel.image) l.contentImage.thumbnailViewModel.image.sources = pic;
        }
      });
    }
  }
  function process3(r) {
    if (!get("deArrow")) return;
    const surface = r.contents && r.contents.tvBrowseRenderer && r.contents.tvBrowseRenderer.content && r.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer && r.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content;
    const shelves = surface && surface.sectionListRenderer && surface.sectionListRenderer.contents || r.continuationContents && r.continuationContents.sectionListContinuation && r.continuationContents.sectionListContinuation.contents;
    if (Array.isArray(shelves)) {
      for (const s of shelves) {
        const list = s && s.shelfRenderer && s.shelfRenderer.content && s.shelfRenderer.content.horizontalListRenderer;
        if (list) processItems(list.items);
      }
    }
    const cont = r.continuationContents && r.continuationContents.horizontalListContinuation;
    if (cont) processItems(cont.items);
  }
  function initDeArrow() {
    addProcessor("dearrow", process3);
  }

  // userscript/src/yt.js
  function yttv() {
    return window._yttv || null;
  }
  function app() {
    const y = yttv();
    if (!y) return null;
    for (const key in y) {
      const v = y[key];
      if (v && v.instance && typeof v.instance.resolveCommand === "function") return v.instance;
    }
    return null;
  }
  function mappings() {
    const y = yttv();
    if (!y) return null;
    for (const key in y) {
      const v = y[key];
      if (v && v.mappings && typeof v.mappings.get === "function") return v.mappings;
    }
    return null;
  }
  function isReady() {
    const m = mappings();
    return !!(app() && m && safeGet(m, "KabukiInnerTubeClient"));
  }
  function safeGet(m, name) {
    try {
      return unwrap(m.get(name));
    } catch (e) {
      return null;
    }
  }
  function unwrap(v) {
    if (v && typeof v === "object" && typeof v.fetch !== "function" && typeof v.get !== "function" && "value" in v && "type" in v) return v.value;
    return v;
  }
  function signedIn2() {
    if (signedIn()) return true;
    const v = cfg("LOGGED_IN");
    return typeof v === "boolean" ? v : null;
  }
  function whenReady(timeoutMs) {
    return new Promise((resolve2) => {
      const start = Date.now();
      (function poll() {
        if (isReady()) return resolve2(true);
        if (Date.now() - start > (timeoutMs || 3e4)) return resolve2(false);
        setTimeout(poll, 250);
      })();
    });
  }
  function resolve(cmd) {
    const a = app();
    if (!a || !cmd) return false;
    try {
      a.resolveCommand(cmd);
      return true;
    } catch (e) {
      console.warn("[Loltube] resolveCommand failed", e);
      return false;
    }
  }
  function patchResolveCommand(handler) {
    const a = app();
    if (!a || a.__loltubePatched) return !!(a && a.__loltubePatched);
    const orig = a.resolveCommand;
    a.resolveCommand = function(cmd, extra) {
      const custom = cmd && (cmd.signalAction && cmd.signalAction.customAction || cmd.customAction);
      if (custom && typeof custom.action === "string" && custom.action.indexOf("LOLTUBE_") === 0) {
        try {
          handler(custom.action, custom.parameters);
        } catch (e) {
          console.warn("[Loltube] custom action failed", e);
        }
        return true;
      }
      return orig.call(this, cmd, extra);
    };
    a.__loltubePatched = true;
    return true;
  }
  async function innerTubeClient() {
    const m = mappings();
    let client2 = m && safeGet(m, "KabukiInnerTubeClient");
    if (client2 && typeof client2.fetch !== "function" && typeof client2.then === "function") {
      try {
        client2 = await client2;
      } catch (e) {
        client2 = null;
      }
    }
    return client2 && typeof client2.fetch === "function" ? client2 : null;
  }
  function innertube(path, payload, timeoutMs) {
    return innerTubeClient().then((client2) => {
      if (!client2) return direct(path, payload, timeoutMs);
      const identityService = safeGet(mappings(), "CurrentIdentityService");
      const send2 = (identity) => new Promise((res, rej) => {
        const timer = setTimeout(() => rej(new Error("YouTube did not answer")), timeoutMs || 2e4);
        const request = { path };
        if (payload) request.payload = payload;
        if (identity) request.identity = identity;
        try {
          client2.fetch(request).subscribe(
            (response) => {
              clearTimeout(timer);
              res(response);
            },
            (err) => {
              clearTimeout(timer);
              rej(err instanceof Error ? err : new Error(String(err && err.message ? err.message : err)));
            }
          );
        } catch (e) {
          clearTimeout(timer);
          rej(e);
        }
      });
      if (identityService && typeof identityService.get === "function") {
        let p;
        try {
          p = identityService.get();
        } catch (e) {
          p = null;
        }
        if (p && typeof p.then === "function") return p.then(send2, () => send2(null));
      }
      return send2(null);
    });
  }
  function cfg(name) {
    try {
      if (window.ytcfg && typeof window.ytcfg.get === "function") {
        const v = window.ytcfg.get(name);
        if (v !== void 0) return v;
      }
    } catch (e) {
    }
    try {
      return window.yt && window.yt.config_ ? window.yt.config_[name] : void 0;
    } catch (e) {
      return void 0;
    }
  }
  function direct(path, payload, timeoutMs, bearer) {
    const context = cfg("INNERTUBE_CONTEXT");
    if (!context) return Promise.reject(new Error("YouTube is not ready yet"));
    const key = cfg("INNERTUBE_API_KEY");
    const url = "https://www.youtube.com" + path + "?prettyPrint=false" + (key ? "&key=" + encodeURIComponent(key) : "");
    const headers = { "Content-Type": "application/json" };
    if (bearer) headers.Authorization = "Bearer " + bearer;
    const name = cfg("INNERTUBE_CONTEXT_CLIENT_NAME");
    const version = cfg("INNERTUBE_CONTEXT_CLIENT_VERSION");
    if (name) headers["X-Youtube-Client-Name"] = String(name);
    if (version) headers["X-Youtube-Client-Version"] = String(version);
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = setTimeout(() => ctrl && ctrl.abort(), timeoutMs || 2e4);
    return fetch(url, {
      method: "POST",
      credentials: bearer ? "omit" : "include",
      // signed in by the token alone, not the TV page's guest cookies
      headers,
      body: JSON.stringify(Object.assign({ context }, payload || {})),
      signal: ctrl ? ctrl.signal : void 0
    }).then(
      (r) => {
        clearTimeout(timer);
        if (!r.ok) throw new Error("YouTube answered " + r.status);
        return r.json();
      },
      (e) => {
        clearTimeout(timer);
        throw e;
      }
    );
  }
  function browse(browseId, params) {
    const payload = { browseId };
    if (params) payload.params = params;
    return innertube("/youtubei/v1/browse", payload);
  }
  async function browseSignedIn(browseId, params) {
    const bearer = await freshToken();
    if (!bearer) throw new Error("signin-expired");
    const payload = { browseId };
    if (params) payload.params = params;
    return direct("/youtubei/v1/browse", payload, 2e4, bearer);
  }
  function answeredSignedIn(resp) {
    try {
      for (const s of resp && resp.responseContext && resp.responseContext.serviceTrackingParams || []) {
        for (const p of s.params || []) if (p.key === "logged_in") return p.value === "1" ? "yes" : "no";
      }
    } catch (e) {
    }
    return null;
  }
  function shapesOf(resp) {
    const out = [];
    (function walk2(n, depth) {
      if (!n || typeof n !== "object" || depth > 9 || out.length >= 6) return;
      if (Array.isArray(n)) {
        for (let i = 0; i < n.length && i < 3; i++) walk2(n[i], depth + 1);
        return;
      }
      for (const k in n) {
        if (k === "responseContext" || k === "frameworkUpdates") continue;
        if (/(Renderer|ViewModel)$/.test(k) && out.indexOf(k) < 0) out.push(k);
        walk2(n[k], depth + 1);
      }
    })(resp && resp.contents ? resp.contents : resp, 0);
    return out.join(", ");
  }
  function browseContinuation(token2) {
    return innertube("/youtubei/v1/browse", { continuation: token2 });
  }
  async function browseContinuationSignedIn(token2) {
    const bearer = await freshToken();
    if (!bearer) throw new Error("signin-expired");
    return direct("/youtubei/v1/browse", { continuation: token2 }, 2e4, bearer);
  }
  function search(query) {
    return innertube("/youtubei/v1/search", { query });
  }
  function guide() {
    return innertube("/youtubei/v1/guide");
  }
  function route() {
    const hash = (location.hash || "").replace(/^#/, "");
    const qIndex = hash.indexOf("?");
    const path = (qIndex >= 0 ? hash.slice(0, qIndex) : hash) || "/";
    const query = {};
    if (qIndex >= 0) {
      hash.slice(qIndex + 1).split("&").forEach((pair) => {
        const i = pair.indexOf("=");
        const k = decodeURIComponent(i >= 0 ? pair.slice(0, i) : pair);
        if (k) query[k] = decodeURIComponent(i >= 0 ? pair.slice(i + 1) : "");
      });
    }
    let kind = "other";
    if (path.indexOf("/watch") === 0) kind = "watch";
    else if (path.indexOf("/search") === 0) kind = "search";
    else if (path === "/" || path === "") kind = "home";
    else if (path.indexOf("/browse") === 0) {
      const c = query.c || "";
      kind = !c || c === "default" || c === "FEwhat_to_watch" || c === "FEtopics" ? "home" : "browse";
    }
    return { path, query, kind, videoId: query.v || null };
  }
  function player() {
    return document.querySelector(".html5-video-player");
  }
  function video() {
    const p = player();
    return p && p.querySelector("video") || document.querySelector("video");
  }
  function next(videoId) {
    return innertube("/youtubei/v1/next", { videoId });
  }
  var SIGN_IN_COMMAND = { signInEndpoint: { nextEndpoint: { browseEndpoint: { browseId: "FEwhat_to_watch" } } } };
  function go(hashPath) {
    location.hash = hashPath;
  }

  // userscript/src/ui/lolishIcons.js
  var lolishIcons_default = { "aspect": { "v": [24, 24], "p": [{ "d": "M19,12h-2v3h-3v2h5v-5zM7,9h3V7H5v5h2V9zM21,3H3c-1.1,0 -2,0.9 -2,2v14c0,1.1 0.9,2 2,2h18c1.1,0 2,-0.9 2,-2V5c0,-1.1 -0.9,-2 -2,-2zM21,19.01H3V4.99h18v14.02z" }] }, "audio": { "v": [24, 24], "p": [{ "d": "M3,9v6h4l5,5V4L7,9H3zM16.5,12c0,-1.77 -1.02,-3.29 -2.5,-4.03v8.05c1.48,-0.73 2.5,-2.25 2.5,-4.02zM14,3.23v2.06c2.89,0.86 5,3.54 5,6.71s-2.11,5.85 -5,6.71v2.06c4.01,-0.91 7,-4.49 7,-8.77s-2.99,-7.86 -7,-8.77z" }] }, "back": { "v": [24, 24], "p": [{ "d": "M20,11H7.83l5.59,-5.59L12,4l-8,8 8,8 1.41,-1.41L7.83,13H20v-2z" }] }, "cat_ball": { "v": [24, 24], "p": [{ "d": "M3,12a9,9 0 1 0 18,0a9,9 0 1 0 -18,0z", "s": 1.9 }, { "d": "M12,8.6l3,2.2l-1.1,3.5h-3.8l-1.1,-3.5z", "s": 1.9 }, { "d": "M12,8.6V3.2", "s": 1.9 }, { "d": "M15,10.8l5,-1.6", "s": 1.9 }, { "d": "M13.9,14.3l2.9,4.2", "s": 1.9 }, { "d": "M10.1,14.3l-2.9,4.2", "s": 1.9 }, { "d": "M9,10.8l-5,-1.6", "s": 1.9 }] }, "cat_balloon": { "v": [24, 24], "p": [{ "d": "M12,3c3.3,0 6,2.7 6,6.2c0,3.7 -3,7 -6,7s-6,-3.3 -6,-7C6,5.7 8.7,3 12,3z", "s": 1.9 }, { "d": "M11,16.2h2l-1,1.5z", "s": 1.9 }, { "d": "M12,17.7c-1.4,1.1 1.4,2.1 0,3.3", "s": 1.9 }] }, "cat_bolt": { "v": [24, 24], "p": [{ "d": "M13.5,2.5L5.5,13.5h6l-1,8l8,-11h-6z", "s": 1.9 }] }, "cat_book": { "v": [24, 24], "p": [{ "d": "M12,6.5c-2,-1.5 -5,-2 -9,-1.5v13c4,-0.5 7,0 9,1.5", "s": 1.9 }, { "d": "M12,6.5c2,-1.5 5,-2 9,-1.5v13c-4,-0.5 -7,0 -9,1.5", "s": 1.9 }, { "d": "M12,6.5v13", "s": 1.9 }] }, "cat_camera": { "v": [24, 24], "p": [{ "d": "M5,6.5h8a2,2 0 0 1 2,2v7a2,2 0 0 1 -2,2h-8a2,2 0 0 1 -2,-2v-7a2,2 0 0 1 2,-2z", "s": 1.9 }, { "d": "M15,10.5l5.5,-3v9l-5.5,-3", "s": 1.9 }] }, "cat_crown": { "v": [24, 24], "p": [{ "d": "M4,8l4,4.2l4,-6.2l4,6.2l4,-4.2l-1.8,10.5H5.8z", "s": 1.9 }, { "d": "M6,21h12", "s": 1.9 }] }, "cat_flag": { "v": [24, 24], "p": [{ "d": "M5,21V4", "s": 1.9 }, { "d": "M5,4.5h12l-2.5,4l2.5,4H5", "s": 1.9 }] }, "cat_ghost": { "v": [24, 24], "p": [{ "d": "M6,20.5V10.5a6,6 0 0 1 12,0v10l-2,-1.6l-2,1.6l-2,-1.6l-2,1.6l-2,-1.6z", "s": 1.9 }, { "d": "M10,11h0.01", "s": 3.1 }, { "d": "M14,11h0.01", "s": 3.1 }] }, "cat_globe": { "v": [24, 24], "p": [{ "d": "M3,12a9,9 0 1 0 18,0a9,9 0 1 0 -18,0z", "s": 1.9 }, { "d": "M12,3c-2.4,2.5 -3.6,5.5 -3.6,9s1.2,6.5 3.6,9", "s": 1.9 }, { "d": "M12,3c2.4,2.5 3.6,5.5 3.6,9s-1.2,6.5 -3.6,9", "s": 1.9 }, { "d": "M3.3,9.5h17.4", "s": 1.9 }, { "d": "M3.3,14.5h17.4", "s": 1.9 }] }, "cat_heart": { "v": [24, 24], "p": [{ "d": "M12,20s-7.5,-4.6 -7.5,-10.2a4.3,4.3 0 0 1 7.5,-2.8a4.3,4.3 0 0 1 7.5,2.8C19.5,15.4 12,20 12,20z", "s": 1.9 }] }, "cat_leaf": { "v": [24, 24], "p": [{ "d": "M5,19.5c0,-8.5 5,-14.5 15,-14.5c0,10 -6,15 -14,15", "s": 1.9 }, { "d": "M5,19.5l8.5,-8.5", "s": 1.9 }] }, "cat_mic": { "v": [24, 24], "p": [{ "d": "M12,3a3,3 0 0 1 3,3v5a3,3 0 0 1 -6,0V6a3,3 0 0 1 3,-3z", "s": 1.9 }, { "d": "M6,11a6,6 0 0 0 12,0", "s": 1.9 }, { "d": "M12,17v4", "s": 1.9 }, { "d": "M9,21h6", "s": 1.9 }] }, "cat_music": { "v": [24, 24], "p": [{ "d": "M9,17.5V6.2l10,-2.2v11.3", "s": 1.9 }, { "d": "M9,9.8l10,-2.2", "s": 1.9 }, { "d": "M4.199,17.5a2.4,2.4 0 1 0 4.8,0a2.4,2.4 0 1 0 -4.8,0z", "s": 1.9 }, { "d": "M14.200,15.3a2.4,2.4 0 1 0 4.8,0a2.4,2.4 0 1 0 -4.8,0z", "s": 1.9 }] }, "cat_palette": { "v": [24, 24], "p": [{ "d": "M12,3a9,9 0 0 0 0,18c1.4,0 2,-1 1.6,-2.2c-0.5,-1.4 0.4,-2.8 1.9,-2.8H18a3,3 0 0 0 3,-3C21,7 17,3 12,3z", "s": 1.9 }, { "d": "M7.5,11.5h0.01", "s": 3.1 }, { "d": "M9.5,7.6h0.01", "s": 3.1 }, { "d": "M14,6.8h0.01", "s": 3.1 }, { "d": "M17,10h0.01", "s": 3.1 }] }, "cat_photo": { "v": [24, 24], "p": [{ "d": "M5,4.5h14a2,2 0 0 1 2,2v11a2,2 0 0 1 -2,2h-14a2,2 0 0 1 -2,-2v-11a2,2 0 0 1 2,-2z", "s": 1.9 }, { "d": "M5.5,17l4.5,-5l3,3.2l2,-2l3.5,3.8", "s": 1.9 }, { "d": "M14.1,8.8a1.4,1.4 0 1 0 2.8,0a1.4,1.4 0 1 0 -2.8,0z", "s": 1.9 }] }, "cat_play_box": { "v": [24, 24], "p": [{ "d": "M5.5,4.5h13a2.5,2.5 0 0 1 2.5,2.5v10a2.5,2.5 0 0 1 -2.5,2.5h-13a2.5,2.5 0 0 1 -2.5,-2.5v-10a2.5,2.5 0 0 1 2.5,-2.5z", "s": 1.9 }, { "d": "M10,8.6v6.8c0,0.6 0.65,0.95 1.15,0.6l5,-3.4c0.45,-0.3 0.45,-0.95 0,-1.25l-5,-3.4C10.65,7.65 10,8 10,8.6z" }] }, "cat_popcorn": { "v": [24, 24], "p": [{ "d": "M5.5,10l1.6,10.5h9.8l1.6,-10.5z", "s": 1.9 }, { "d": "M10.2,10.5l0.5,10", "s": 1.9 }, { "d": "M13.8,10.5l-0.5,10", "s": 1.9 }, { "d": "M5.8,10a2.3,2.3 0 0 1 2.4,-3.6a2.6,2.6 0 0 1 4.6,-1.6a2.6,2.6 0 0 1 4.6,1.6a2.3,2.3 0 0 1 2.1,3.6", "s": 1.9 }] }, "cat_reel": { "v": [24, 24], "p": [{ "d": "M3,12a9,9 0 1 0 18,0a9,9 0 1 0 -18,0z", "s": 1.9 }, { "d": "M10.5,7.4a1.5,1.5 0 1 0 3.0,0a1.5,1.5 0 1 0 -3.0,0z", "s": 1.9 }, { "d": "M14.899,10.6a1.5,1.5 0 1 0 3.0,0a1.5,1.5 0 1 0 -3.0,0z", "s": 1.9 }, { "d": "M13.2,15.8a1.5,1.5 0 1 0 3.0,0a1.5,1.5 0 1 0 -3.0,0z", "s": 1.9 }, { "d": "M7.800,15.8a1.5,1.5 0 1 0 3.0,0a1.5,1.5 0 1 0 -3.0,0z", "s": 1.9 }, { "d": "M6.1,10.6a1.5,1.5 0 1 0 3.0,0a1.5,1.5 0 1 0 -3.0,0z", "s": 1.9 }, { "d": "M12,12h0.01", "s": 3.1 }] }, "cat_rocket": { "v": [24, 24], "p": [{ "d": "M12,2.5c3,2.6 4.5,6 4.5,10l-2,3h-5l-2,-3c0,-4 1.5,-7.4 4.5,-10z", "s": 1.9 }, { "d": "M10.4,9.5a1.6,1.6 0 1 0 3.2,0a1.6,1.6 0 1 0 -3.2,0z", "s": 1.9 }, { "d": "M7.6,12.8l-2.6,3v3.2l4,-2", "s": 1.9 }, { "d": "M16.4,12.8l2.6,3v3.2l-4,-2", "s": 1.9 }, { "d": "M11,18.5l1,2.5l1,-2.5", "s": 1.9 }] }, "cat_smile": { "v": [24, 24], "p": [{ "d": "M3,12a9,9 0 1 0 18,0a9,9 0 1 0 -18,0z", "s": 1.9 }, { "d": "M9,10h0.01", "s": 3.1 }, { "d": "M15,10h0.01", "s": 3.1 }, { "d": "M8.2,14.2a4.4,4.4 0 0 0 7.6,0", "s": 1.9 }] }, "cat_sparkle": { "v": [24, 24], "p": [{ "d": "M10,3c0.6,3.6 2.4,5.4 6,6c-3.6,0.6 -5.4,2.4 -6,6c-0.6,-3.6 -2.4,-5.4 -6,-6c3.6,-0.6 5.4,-2.4 6,-6z", "s": 1.9 }, { "d": "M18,14c0.3,1.3 1,2 2.3,2.3c-1.3,0.3 -2,1 -2.3,2.3c-0.3,-1.3 -1,-2 -2.3,-2.3c1.3,-0.3 2,-1 2.3,-2.3z", "s": 1.9 }] }, "cat_stack": { "v": [24, 24], "p": [{ "d": "M7,4h10", "s": 1.9 }, { "d": "M5,7.5h14", "s": 1.9 }, { "d": "M5.5,11h13a2,2 0 0 1 2,2v6a2,2 0 0 1 -2,2h-13a2,2 0 0 1 -2,-2v-6a2,2 0 0 1 2,-2z", "s": 1.9 }] }, "cat_ticket": { "v": [24, 24], "p": [{ "d": "M4,6.5h16v3.5a2,2 0 0 0 0,4v3.5H4v-3.5a2,2 0 0 0 0,-4z", "s": 1.9 }, { "d": "M14.5,8v1.2", "s": 1.9 }, { "d": "M14.5,11.4v1.2", "s": 1.9 }, { "d": "M14.5,14.8v1.2", "s": 1.9 }] }, "cat_tree": { "v": [24, 24], "p": [{ "d": "M12,2.8l-5,6.7h3l-4.5,6.5h13l-4.5,-6.5h3z", "s": 1.9 }, { "d": "M12,16v5", "s": 1.9 }] }, "cat_tv_retro": { "v": [24, 24], "p": [{ "d": "M5.5,8.5h13a2.5,2.5 0 0 1 2.5,2.5v7a2.5,2.5 0 0 1 -2.5,2.5h-13a2.5,2.5 0 0 1 -2.5,-2.5v-7a2.5,2.5 0 0 1 2.5,-2.5z", "s": 1.9 }, { "d": "M8,3.5l4,4.5l4,-4.5", "s": 1.9 }, { "d": "M6.5,11.5h8v6h-8z", "s": 1.9 }, { "d": "M18,12.5h0.01", "s": 3.1 }, { "d": "M18,16h0.01", "s": 3.1 }] }, "cat_uhd": { "v": [24, 24], "p": [{ "d": "M5,5.5h14a2.5,2.5 0 0 1 2.5,2.5v8a2.5,2.5 0 0 1 -2.5,2.5h-14a2.5,2.5 0 0 1 -2.5,-2.5v-8a2.5,2.5 0 0 1 2.5,-2.5z", "s": 1.9 }, { "d": "M9.8,9v6", "s": 1.9 }, { "d": "M9.8,9l-3.3,4.3h4.6", "s": 1.9 }, { "d": "M13.6,9v6", "s": 1.9 }, { "d": "M17.6,9l-4,3l4,3", "s": 1.9 }] }, "check": { "v": [24, 24], "p": [{ "d": "M9,16.17L4.83,12l-1.42,1.41L9,19 21,7l-1.41,-1.41z" }] }, "checkCircle": { "v": [24, 24], "p": [{ "d": "M12,2C6.48,2 2,6.48 2,12s4.48,10 10,10 10,-4.48 10,-10S17.52,2 12,2zM10,17l-5,-5 1.41,-1.41L10,14.17l7.59,-7.59L19,8l-9,9z" }] }, "chevronLeft": { "v": [24, 24], "p": [{ "d": "M15.41,7.41L14,6l-6,6 6,6 1.41,-1.41L10.83,12z" }] }, "chevronRight": { "v": [24, 24], "p": [{ "d": "M10,6L8.59,7.41 13.17,12l-4.58,4.59L10,18l6,-6z" }] }, "download": { "v": [24, 24], "p": [{ "d": "M19,9h-4V3H9v6H5l7,7 7,-7zM5,18v2h14v-2H5z" }] }, "event": { "v": [24, 24], "p": [{ "d": "M17,12h-5v5h5v-5zM16,1v2H8V1H6v2H5c-1.11,0 -1.99,0.9 -1.99,2L3,19c0,1.1 0.89,2 2,2h14c1.1,0 2,-0.9 2,-2V5c0,-1.1 -0.9,-2 -2,-2h-1V1h-2zM19,19H5V8h14v11z" }] }, "favorite": { "v": [24, 24], "p": [{ "d": "M12,21.35l-1.45,-1.32C5.4,15.36 2,12.28 2,8.5 2,5.42 4.42,3 7.5,3c1.74,0 3.41,0.81 4.5,2.09C13.09,3.81 14.76,3 16.5,3 19.58,3 22,5.42 22,8.5c0,3.78 -3.4,6.86 -8.55,11.54L12,21.35z" }] }, "favoriteBorder": { "v": [24, 24], "p": [{ "d": "M16.5,3c-1.74,0 -3.41,0.81 -4.5,2.09C10.91,3.81 9.24,3 7.5,3 4.42,3 2,5.42 2,8.5c0,3.78 3.4,6.86 8.55,11.54L12,21.35l1.45,-1.32C18.6,15.36 22,12.28 22,8.5 22,5.42 19.58,3 16.5,3zM12.1,18.55l-0.1,0.1 -0.1,-0.1C7.14,14.24 4,11.39 4,8.5 4,6.5 5.5,5 7.5,5c1.54,0 3.04,0.99 3.57,2.36h1.87C13.46,5.99 14.96,5 16.5,5c2,0 3.5,1.5 3.5,3.5 0,2.89 -3.14,5.74 -7.9,10.05z" }] }, "filter": { "v": [24, 24], "p": [{ "d": "M10,18h4v-2h-4v2zM3,6v2h18V6H3zM6,13h12v-2H6v2z" }] }, "home": { "v": [24, 24], "p": [{ "d": "M10,20v-6h4v6h5v-8h3L12,3 2,12h3v8z" }] }, "info": { "v": [24, 24], "p": [{ "d": "M11,17h2v-6h-2v6zM12,2C6.48,2 2,6.48 2,12s4.48,10 10,10 10,-4.48 10,-10S17.52,2 12,2zM12,20c-4.41,0 -8,-3.59 -8,-8s3.59,-8 8,-8 8,3.59 8,8 -3.59,8 -8,8zM11,9h2L13,7h-2v2z" }] }, "library": { "v": [24, 24], "p": [{ "d": "M22,16V4c0,-1.1 -0.9,-2 -2,-2H8c-1.1,0 -2,0.9 -2,2v12c0,1.1 0.9,2 2,2h12c1.1,0 2,-0.9 2,-2zM11,12l2.03,2.71L16,11l4,5H8l3,-4zM2,6v14c0,1.1 0.9,2 2,2h14v-2H4V6H2z" }] }, "link": { "v": [24, 24], "p": [{ "d": "M3.9,12c0,-1.71 1.39,-3.1 3.1,-3.1h4V7H7c-2.76,0 -5,2.24 -5,5s2.24,5 5,5h4v-1.9H7c-1.71,0 -3.1,-1.39 -3.1,-3.1zM8,13h8v-2H8v2zM17,7h-4v1.9h4c1.71,0 3.1,1.39 3.1,3.1s-1.39,3.1 -3.1,3.1h-4V17h4c2.76,0 5,-2.24 5,-5s-2.24,-5 -5,-5z" }] }, "logout": { "v": [24, 24], "p": [{ "d": "M17,7l-1.41,1.41L18.17,11H8v2h10.17l-2.58,2.58L17,17l5,-5zM4,5h8V3H4c-1.1,0 -2,0.9 -2,2v14c0,1.1 0.9,2 2,2h8v-2H4V5z" }] }, "mouse": { "v": [24, 24], "p": [{ "d": "M13,1.07V9h7c0,-4.08 -3.05,-7.44 -7,-7.93zM4,15c0,4.42 3.58,8 8,8s8,-3.58 8,-8v-4H4v4zM11,1.07C7.05,1.56 4,4.92 4,9h7V1.07z" }] }, "movie": { "v": [24, 24], "p": [{ "d": "M18,4l2,4h-3l-2,-4h-2l2,4h-3l-2,-4H8l2,4H7L5,4H4c-1.1,0 -1.99,0.9 -1.99,2L2,18c0,1.1 0.9,2 2,2h16c1.1,0 2,-0.9 2,-2V4h-4z" }] }, "next": { "v": [24, 24], "p": [{ "d": "M6,18l8.5,-6L6,6v12zM16,6v12h2V6h-2z" }] }, "pause": { "v": [24, 24], "p": [{ "d": "M6,19h4L10,5L6,5v14zM14,5v14h4L18,5h-4z" }] }, "person": { "v": [24, 24], "p": [{ "d": "M12,12c2.21,0 4,-1.79 4,-4s-1.79,-4 -4,-4 -4,1.79 -4,4 1.79,4 4,4zM12,14c-2.67,0 -8,1.34 -8,4v2h16v-2c0,-2.66 -5.33,-4 -8,-4z" }] }, "play": { "v": [24, 24], "p": [{ "d": "M8,5v14l11,-7z" }] }, "refresh": { "v": [24, 24], "p": [{ "d": "M17.65,6.35C16.2,4.9 14.21,4 12,4c-4.42,0 -7.99,3.58 -7.99,8s3.57,8 7.99,8c3.73,0 6.84,-2.55 7.73,-6h-2.08c-0.82,2.33 -3.04,4 -5.65,4 -3.31,0 -6,-2.69 -6,-6s2.69,-6 6,-6c1.66,0 3.14,0.69 4.22,1.78L13,11h7V4l-2.35,2.35z" }] }, "replay": { "v": [24, 24], "p": [{ "d": "M12,5V1L7,6l5,5V7c3.31,0 6,2.69 6,6s-2.69,6 -6,6 -6,-2.69 -6,-6H4c0,4.42 3.58,8 8,8s8,-3.58 8,-8 -3.58,-8 -8,-8z" }] }, "search": { "v": [24, 24], "p": [{ "d": "M15.5,14h-0.79l-0.28,-0.27C15.41,12.59 16,11.11 16,9.5 16,5.91 13.09,3 9.5,3S3,5.91 3,9.5 5.91,16 9.5,16c1.61,0 3.09,-0.59 4.23,-1.57l0.27,0.28v0.79l5,4.99L20.49,19l-4.99,-5zM9.5,14C7.01,14 5,11.99 5,9.5S7.01,5 9.5,5 14,7.01 14,9.5 11.99,14 9.5,14z" }] }, "settings": { "v": [24, 24], "p": [{ "d": "M19.14,12.94c0.04,-0.3 0.06,-0.61 0.06,-0.94c0,-0.32 -0.02,-0.64 -0.07,-0.94l2.03,-1.58c0.18,-0.14 0.23,-0.41 0.12,-0.61l-1.92,-3.32c-0.12,-0.22 -0.37,-0.29 -0.59,-0.22l-2.39,0.96c-0.5,-0.38 -1.03,-0.7 -1.62,-0.94L14.4,2.81c-0.04,-0.24 -0.24,-0.41 -0.48,-0.41h-3.84c-0.24,0 -0.43,0.17 -0.47,0.41L9.25,5.35C8.66,5.59 8.12,5.92 7.63,6.29L5.24,5.33c-0.22,-0.08 -0.47,0 -0.59,0.22L2.74,8.87C2.62,9.08 2.66,9.34 2.86,9.48l2.03,1.58C4.84,11.36 4.8,11.69 4.8,12s0.02,0.64 0.07,0.94l-2.03,1.58c-0.18,0.14 -0.23,0.41 -0.12,0.61l1.92,3.32c0.12,0.22 0.37,0.29 0.59,0.22l2.39,-0.96c0.5,0.38 1.03,0.7 1.62,0.94l0.36,2.54c0.05,0.24 0.24,0.41 0.48,0.41h3.84c0.24,0 0.44,-0.17 0.47,-0.41l0.36,-2.54c0.59,-0.24 1.13,-0.56 1.62,-0.94l2.39,0.96c0.22,0.08 0.47,0 0.59,-0.22l1.92,-3.32c0.12,-0.22 0.07,-0.47 -0.12,-0.61L19.14,12.94zM12,15.6c-1.98,0 -3.6,-1.62 -3.6,-3.6s1.62,-3.6 3.6,-3.6s3.6,1.62 3.6,3.6S13.98,15.6 12,15.6z" }] }, "sort": { "v": [24, 24], "p": [{ "d": "M3,18h6v-2H3v2zM3,6v2h18V6H3zM3,13h12v-2H3v2z" }] }, "star": { "v": [24, 24], "p": [{ "d": "M12,17.27L18.18,21l-1.64,-7.03L22,9.24l-7.19,-0.61L12,2 9.19,8.63 2,9.24l5.46,4.73L5.82,21z" }] }, "subtitles": { "v": [24, 24], "p": [{ "d": "M20,4H4c-1.1,0 -2,0.9 -2,2v12c0,1.1 0.9,2 2,2h16c1.1,0 2,-0.9 2,-2V6c0,-1.1 -0.9,-2 -2,-2zM4,12h4v2H4v-2zM14,18H4v-2h10v2zM20,18h-4v-2h4v2zM20,14H10v-2h10v2z" }] }, "swap": { "v": [24, 24], "p": [{ "d": "M6.99,11L3,15l3.99,4v-3H14v-2H6.99v-3zM21,9l-3.99,-4v3H10v2h7.01v3L21,9z" }] }, "sync": { "v": [24, 24], "p": [{ "d": "M11.99,2C6.47,2 2,6.48 2,12s4.47,10 9.99,10C17.52,22 22,17.52 22,12S17.52,2 11.99,2zM12,20c-4.42,0 -8,-3.58 -8,-8s3.58,-8 8,-8 8,3.58 8,8 -3.58,8 -8,8zM12.5,7H11v6l5.25,3.15 0.75,-1.23 -4.5,-2.67z" }] }, "tune": { "v": [24, 24], "p": [{ "d": "M3,17v2h6v-2L3,17zM3,5v2h10L13,5L3,5zM13,21v-2h8v-2h-8v-2h-2v6h2zM7,9v2L3,11v2h4v2h2L9,9L7,9zM21,13v-2L11,11v2h10zM15,9h2L17,7h4L21,5h-4L17,3h-2v6z" }] }, "tv": { "v": [24, 24], "p": [{ "d": "M21,3H3c-1.1,0 -2,0.9 -2,2v12c0,1.1 0.9,2 2,2h5v2h8v-2h5c1.1,0 1.99,-0.9 1.99,-2L23,5c0,-1.1 -0.9,-2 -2,-2zM21,17H3V5h18v12z" }] } };

  // userscript/src/ui/extraIcons.js
  var fill = (d) => ({ v: [24, 24], p: [{ d }] });
  var extraIcons_default = {
    thumbUp: fill("M1 21h4V9H1v12zm22-11c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z"),
    thumbDown: fill("M15 3H6c-.83 0-1.54.5-1.84 1.22l-3.02 7.05c-.09.23-.14.47-.14.73v2c0 1.1.9 2 2 2h6.31l-.95 4.57-.03.32c0 .41.17.79.44 1.06L9.83 23l6.59-6.59c.36-.36.58-.86.58-1.41V5c0-1.1-.9-2-2-2zm4 0v12h4V3h-4z"),
    bell: fill("M12 22c1.1 0 2-.9 2-2h-4c0 1.1.89 2 2 2zm6-6v-5c0-3.07-1.64-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68C7.63 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2z"),
    bellRing: fill("M7.58 4.08 6.15 2.65C3.75 4.48 2.17 7.3 2.03 10.5h2c.15-2.65 1.51-4.97 3.55-6.42zm12.39 6.42h2c-.15-3.2-1.73-6.02-4.12-7.85l-1.42 1.43c2.02 1.45 3.39 3.77 3.54 6.42zM18 11c0-3.07-1.64-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68C7.63 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2v-5zm-6 11c.14 0 .27-.01.4-.04.65-.14 1.18-.58 1.44-1.18.1-.24.15-.5.15-.78h-4c.01 1.1.9 2 2.01 2z"),
    bellOff: fill("M20 18.69L7.84 6.14 5.27 3.49 4 4.76l2.8 2.8v.01c-.52.99-.8 2.16-.8 3.42v5l-2 2v1h13.73l2 2L21 19.72l-1-1.03zM12 22c1.11 0 2-.89 2-2h-4c0 1.11.89 2 2 2zm6-7.32V11c0-3.08-1.64-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68c-.15.03-.29.08-.42.12-.1.03-.2.07-.3.11h-.01c-.01 0-.01 0-.02.01-.23.09-.46.2-.68.31 0 0-.01 0-.01.01L18 14.68z"),
    comment: fill("M21.99 4c0-1.1-.89-2-1.99-2H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h14l4 4-.01-18zM18 14H6v-2h12v2zm0-3H6V9h12v2zm0-3H6V6h12v2z"),
    watchLater: fill("M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10 10-4.5 10-10S17.5 2 12 2zm4.2 14.2L11 13V7h1.5v5.2l4.5 2.7-.8 1.3z"),
    description: fill("M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z"),
    translate: fill("M12.87 15.07l-2.54-2.51.03-.03c1.74-1.94 2.98-4.17 3.71-6.53H17V4h-7V2H8v2H1v1.99h11.17C11.5 7.92 10.44 9.75 9 11.35 8.07 10.32 7.3 9.19 6.69 8h-2c.73 1.63 1.73 3.17 2.98 4.56l-5.09 5.02L4 19l5-5 3.11 3.11.76-2.04zM18.5 10h-2L12 22h2l1.12-3h4.75L21 22h2l-4.5-12zm-2.62 7l1.62-4.33L19.12 17h-3.24z"),
    subscriptions: fill("M20 8H4V6h16v2zm-2-6H6v2h12V2zm4 10v8c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2v-8c0-1.1.9-2 2-2h16c1.1 0 2 .9 2 2zm-6 4l-6-3.27v6.53L16 16z"),
    history: fill("M13 3c-4.97 0-9 4.03-9 9H1l3.89 3.89.07.14L9 12H6c0-3.87 3.13-7 7-7s7 3.13 7 7-3.13 7-7 7c-1.93 0-3.68-.79-4.94-2.06l-1.42 1.42C8.27 19.99 10.51 21 13 21c4.97 0 9-4.03 9-9s-4.03-9-9-9zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12z"),
    close: fill("M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"),
    shield: fill("M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm-2 16l-4-4 1.41-1.41L10 14.17l6.59-6.59L18 9l-8 8z"),
    speed: fill("M20.38 8.57l-1.23 1.85a8 8 0 0 1-.22 7.58H5.07A8 8 0 0 1 15.58 6.85l1.85-1.23A10 10 0 0 0 3.35 19a2 2 0 0 0 1.72 1h13.85a2 2 0 0 0 1.74-1 10 10 0 0 0-.27-10.44zm-9.79 6.84a2 2 0 0 0 2.83 0l5.66-8.49-8.49 5.66a2 2 0 0 0 0 2.83z"),
    move: fill("M10 9h4V6h3l-5-5-5 5h3v3zm-1 1H6V7l-5 5 5 5v-3h3v-4zm14 2l-5-5v3h-3v4h3v3l5-5zm-9 3h-4v3H7l5 5 5-5h-3v-3z"),
    hide: fill("M12 7c2.76 0 5 2.24 5 5 0 .65-.13 1.26-.36 1.83l2.92 2.92c1.51-1.26 2.7-2.89 3.43-4.75-1.73-4.39-6-7.5-11-7.5-1.4 0-2.74.25-3.98.7l2.16 2.16C10.74 7.13 11.35 7 12 7zM2 4.27l2.28 2.28.46.46C3.08 8.3 1.78 10.02 1 12c1.73 4.39 6 7.5 11 7.5 1.55 0 3.03-.3 4.38-.84l.42.42L19.73 22 21 20.73 3.27 3 2 4.27zM7.53 9.8l1.55 1.55c-.05.21-.08.43-.08.65 0 1.66 1.34 3 3 3 .22 0 .44-.03.65-.08l1.55 1.55c-.67.33-1.41.53-2.2.53-2.76 0-5-2.24-5-5 0-.79.2-1.53.53-2.2zm4.31-.78l3.15 3.15.02-.16c0-1.66-1.34-3-3-3l-.17.01z"),
    show: fill("M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z"),
    edit: fill("M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"),
    up: fill("M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z"),
    down: fill("M20 12l-1.41-1.41L13 16.17V4h-2v12.17l-5.58-5.59L4 12l8 8 8-8z"),
    left: fill("M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z"),
    right: fill("M12 4l-1.41 1.41L16.17 11H4v2h12.17l-5.58 5.59L12 20l8-8z"),
    add: fill("M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"),
    remove: fill("M19 13H5v-2h14v2z"),
    exit: fill("M10.09 15.59L11.5 17l5-5-5-5-1.41 1.41L12.67 11H3v2h9.67l-2.58 2.59zM19 3H5c-1.11 0-2 .9-2 2v4h2V5h14v14H5v-4H3v4c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2z"),
    skip: fill("M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"),
    trending: fill("M13.5.67s.74 2.65.74 4.8c0 2.06-1.35 3.73-3.41 3.73-2.07 0-3.63-1.67-3.63-3.73l.03-.36C5.21 7.51 4 10.62 4 14c0 4.42 3.58 8 8 8s8-3.58 8-8C20 8.61 17.41 3.8 13.5.67zM11.71 19c-1.78 0-3.22-1.4-3.22-3.14 0-1.62 1.05-2.76 2.81-3.12 1.77-.36 3.6-1.21 4.62-2.58.39 1.29.59 2.65.59 4.04 0 2.65-2.15 4.8-4.8 4.8z"),
    layout: fill("M3 3h8v8H3zm10 0h8v8h-8zM3 13h8v8H3zm15 0h-2v3h-3v2h3v3h2v-3h3v-2h-3z"),
    account: fill("M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 3c1.66 0 3 1.34 3 3s-1.34 3-3 3-3-1.34-3-3 1.34-3 3-3zm0 14.2c-2.5 0-4.71-1.28-6-3.22.03-1.99 4-3.08 6-3.08 1.99 0 5.97 1.09 6 3.08-1.29 1.94-3.5 3.22-6 3.22z"),
    playlist: fill("M19 9H2v2h17V9zm0-4H2v2h17V5zM2 15h13v-2H2v2zm15-2v6l5-3-5-3z"),
    clock: fill("M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z"),
    youtube: fill("M21.58 7.19c-.23-.86-.91-1.54-1.77-1.77C18.25 5 12 5 12 5s-6.25 0-7.81.42c-.86.23-1.54.91-1.77 1.77C2 8.75 2 12 2 12s0 3.25.42 4.81c.23.86.91 1.54 1.77 1.77C5.75 19 12 19 12 19s6.25 0 7.81-.42c.86-.23 1.54-.91 1.77-1.77C22 15.25 22 12 22 12s0-3.25-.42-4.81zM10 15V9l5.2 3-5.2 3z"),
    brush: fill("M7 14c-1.66 0-3 1.34-3 3 0 1.31-1.16 2-2 2 .92 1.22 2.49 2 4 2 2.21 0 4-1.79 4-4 0-1.66-1.34-3-3-3zm13.71-9.37l-1.34-1.34a.996.996 0 0 0-1.41 0L9 12.25 11.75 15l8.96-8.96a.996.996 0 0 0 0-1.41z"),
    resize: fill("M19 12h-2v3h-3v2h5v-5zM7 9h3V7H5v5h2V9zm14-6H3c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 16.01H3V4.99h18v14.02z"),
    space: fill("M18 9v4H6V9H4v6h16V9z"),
    backspace: fill("M22 3H7c-.69 0-1.23.35-1.59.88L0 12l5.41 8.11c.36.53.9.89 1.59.89h15c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-3 12.59L17.59 17 14 13.41 10.41 17 9 15.59 12.59 12 9 8.41 10.41 7 14 10.59 17.59 7 19 8.41 15.41 12 19 15.59z"),
    skipPrevious: fill("M6 6h2v12H6zm3.5 6l8.5 6V6z"),
    hd: fill("M19 3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-8 12H9.5v-2h-2v2H6V9h1.5v2.5h2V9H11v6zm2-6h4c.55 0 1 .45 1 1v4c0 .55-.45 1-1 1h-4V9zm1.5 4.5h2v-3h-2v3z"),
    repeat: fill("M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z"),
    reset: fill("M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z")
  };

  // userscript/src/ui/dom.js
  var ICONS = Object.assign({}, lolishIcons_default, extraIcons_default);
  var SVG = "http://www.w3.org/2000/svg";
  function h(tag, attrs) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const k in attrs) {
        const v = attrs[k];
        if (v === null || v === void 0 || v === false) continue;
        if (k === "class") el.className = v;
        else if (k === "style" && typeof v === "object") {
          for (const s in v) {
            if (s.indexOf("--") === 0) el.style.setProperty(s, v[s]);
            else el.style[s] = v[s];
          }
        } else if (k === "text") el.textContent = v;
        else if (k.indexOf("on") === 0 && typeof v === "function") el.addEventListener(k.slice(2), v);
        else if (k === "data" && typeof v === "object") {
          for (const d in v) el.setAttribute("data-" + d, v[d]);
        } else if (v === true) el.setAttribute(k, "");
        else el.setAttribute(k, v);
      }
    }
    for (let i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function append(el, child) {
    if (child === null || child === void 0 || child === false) return;
    if (Array.isArray(child)) {
      for (const c of child) append(el, c);
      return;
    }
    if (typeof child === "string" || typeof child === "number") {
      el.appendChild(document.createTextNode(String(child)));
      return;
    }
    el.appendChild(child);
  }
  function icon(name, cls) {
    const def = ICONS[name] || ICONS.play;
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 " + def.v[0] + " " + def.v[1]);
    svg.setAttribute("class", "lt-icon" + (cls ? " " + cls : ""));
    svg.setAttribute("aria-hidden", "true");
    for (const p of def.p) {
      const path = document.createElementNS(SVG, "path");
      path.setAttribute("d", p.d);
      if (p.s) {
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", "currentColor");
        path.setAttribute("stroke-width", String(p.s));
        path.setAttribute("stroke-linecap", "round");
        path.setAttribute("stroke-linejoin", "round");
      } else {
        path.setAttribute("fill", "currentColor");
      }
      if (p.a) path.setAttribute("fill-opacity", String(p.a));
      if (p.eo) path.setAttribute("fill-rule", "evenodd");
      svg.appendChild(path);
    }
    return svg;
  }
  function clear(el) {
    while (el && el.firstChild) el.removeChild(el.firstChild);
    return el;
  }
  function remove(el) {
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }
  function addStyle(css) {
    try {
      if (typeof CSSStyleSheet === "function" && "adoptedStyleSheets" in document && CSSStyleSheet.prototype.replaceSync) {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(css);
        document.adoptedStyleSheets = document.adoptedStyleSheets.concat([sheet]);
        return { update: (c) => sheet.replaceSync(c) };
      }
    } catch (e) {
    }
    const style = document.createElement("style");
    const nonced = document.querySelector("style[nonce], script[nonce]");
    if (nonced) style.setAttribute("nonce", nonced.nonce || nonced.getAttribute("nonce") || "");
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
    return {
      update: (c) => {
        style.textContent = c;
      }
    };
  }
  function img(src, fallback, cls) {
    const el = h("img", { class: cls || null, alt: "", decoding: "async" });
    if (fallback && fallback !== src) {
      el.addEventListener("error", function onErr() {
        el.removeEventListener("error", onErr);
        el.src = fallback;
      });
    }
    el.addEventListener("load", () => {
      if (fallback && el.naturalWidth === 120 && el.naturalHeight === 90 && el.src !== fallback) el.src = fallback;
    });
    if (src) el.src = src;
    return el;
  }

  // userscript/src/ui/stage.js
  var BASE_HEIGHT = 1080;
  var stageEl = null;
  var layers = {};
  var resizeListeners = [];
  var metrics = { width: 1920, height: 1080, scale: 1, compact: false, portrait: false, touch: false };
  function getMetrics() {
    return metrics;
  }
  function onResize(fn) {
    resizeListeners.push(fn);
  }
  function isTouchDevice() {
    const pref = get("touchControls");
    if (pref === "on") return true;
    if (pref === "off") return false;
    if (nativeSettings.touch !== void 0) return !!nativeSettings.touch && !nativeSettings.tv;
    return "ontouchstart" in window && (navigator.maxTouchPoints || 0) > 0;
  }
  function interfaceScale() {
    const pref = get("uiScale");
    if (pref && pref !== "auto") return Math.max(50, Math.min(250, Number(pref))) / 100;
    const inches = nativeSettings.screenInches || 0;
    if (nativeSettings.tv) return 1;
    if (inches && inches < 7.5) return 1.55;
    if (inches && inches < 11.5) return 1.3;
    return 1;
  }
  function edgePercent() {
    return Math.max(0, Math.min(15, Number(get("screenEdges")) || 0));
  }
  function measure() {
    const vw = window.innerWidth || document.documentElement.clientWidth || 1920;
    const vh = window.innerHeight || document.documentElement.clientHeight || 1080;
    const ui = interfaceScale();
    const designHeight = BASE_HEIGHT / ui;
    const scale = vh / designHeight;
    const width = vw / scale;
    const layout2 = get("layoutMode");
    const portrait = vh > vw;
    const compact = layout2 === "compact" || layout2 !== "tv" && (width < 1500 || portrait);
    const edge = edgePercent();
    metrics = {
      width: Math.round(width),
      height: Math.round(designHeight),
      scale,
      compact,
      portrait,
      touch: isTouchDevice(),
      safeX: Math.round(width * edge / 100),
      safeY: Math.round(designHeight * edge / 100)
    };
    return metrics;
  }
  function applyMetrics() {
    if (!stageEl) return;
    const m = measure();
    stageEl.style.width = m.width + "px";
    stageEl.style.height = m.height + "px";
    stageEl.style.transform = "scale(" + m.scale + ")";
    stageEl.classList.toggle("lt-compact", m.compact);
    stageEl.classList.toggle("lt-portrait", m.portrait);
    stageEl.classList.toggle("lt-touch", m.touch);
    stageEl.style.setProperty("--lt-w", m.width + "px");
    stageEl.style.setProperty("--lt-h", m.height + "px");
    stageEl.style.setProperty("--safe-x", m.safeX + "px");
    stageEl.style.setProperty("--safe-y", m.safeY + "px");
    for (const fn of resizeListeners.slice()) {
      try {
        fn(m);
      } catch (e) {
        console.warn("[Loltube] resize listener failed", e);
      }
    }
  }
  function createStage() {
    if (stageEl) return stageEl;
    stageEl = h("div", { id: "loltube-stage", class: "lt-stage" });
    for (const name of ["home", "player", "widgets", "screen", "touch", "panel", "dialog", "editor", "toast"]) {
      layers[name] = h("div", { class: "lt-layer lt-layer-" + name });
      stageEl.appendChild(layers[name]);
    }
    (document.body || document.documentElement).appendChild(stageEl);
    applyMetrics();
    window.addEventListener("resize", () => applyMetrics());
    window.addEventListener("orientationchange", () => setTimeout(applyMetrics, 200));
    onChange2((key) => {
      if (key === "uiScale" || key === "layoutMode" || key === "touchControls" || key === "screenEdges" || key === "*") applyMetrics();
    });
    setInterval(() => {
      if (stageEl && !stageEl.isConnected) (document.body || document.documentElement).appendChild(stageEl);
    }, 2e3);
    return stageEl;
  }
  function stage() {
    return stageEl;
  }
  function layer(name) {
    return layers[name];
  }
  function setThemeClass(cls) {
    if (!stageEl) return;
    stageEl.className = stageEl.className.replace(/\blt-theme-\S+/g, "").trim() + " " + cls;
  }

  // userscript/src/ui/widgets.js
  var WIDGETS = {
    clock: { name: "Clock", icon: "clock" },
    logo: { name: "Logo", icon: "cat_play_box" },
    toast: { name: "Notifications", icon: "info" },
    speed: { name: "Speed badge", icon: "speed" }
  };
  function widgetConf(id) {
    const all2 = get("widgets") || {};
    return Object.assign({ x: null, y: null, scale: 100, hidden: false }, all2[id] || {});
  }
  function placeStyle(el, id, fallback, edgeAnchored) {
    const c = widgetConf(id);
    const x = c.x == null ? fallback.x : c.x;
    const y = c.y == null ? fallback.y : c.y;
    const ax = edgeAnchored ? x > 66 ? -100 : x < 33 ? 0 : -50 : -50;
    el.style.left = x + "%";
    el.style.top = y + "%";
    el.style.transformOrigin = (ax === -100 ? "100%" : ax === 0 ? "0%" : "50%") + " 50%";
    el.style.transform = "translate(" + ax + "%, -50%) scale(" + c.scale / 100 + ")";
    el.style.alignItems = ax === -100 ? "flex-end" : ax === 0 ? "flex-start" : "center";
  }
  function timeText() {
    const d = /* @__PURE__ */ new Date();
    const h24 = get("clock24h");
    let hr = d.getHours();
    const min = ("0" + d.getMinutes()).slice(-2);
    if (h24) return ("0" + hr).slice(-2) + ":" + min;
    const pm = hr >= 12;
    hr = hr % 12 || 12;
    return hr + ":" + min + (pm ? " PM" : " AM");
  }
  var clocks = /* @__PURE__ */ new Set();
  setInterval(() => {
    const t = timeText();
    clocks.forEach((el) => {
      if (!el.isConnected) clocks.delete(el);
      else if (el.textContent !== t) el.textContent = t;
    });
  }, 5e3);
  function clockEl(cls) {
    const el = h("div", { class: "lt-clock " + (cls || "") }, timeText());
    clocks.add(el);
    return el;
  }
  function refreshClocks() {
    const t = timeText();
    clocks.forEach((el) => el.textContent = t);
  }
  function logoEl(cls) {
    return h("div", { class: "lt-logo " + (cls || "") }, h("span", { class: "lt-logo-l" }, "L"), h("span", { class: "lt-logo-dot" }), h("span", { class: "lt-logo-play" }, icon("play")));
  }
  var floating = null;
  var floatingState = { homeVisible: true, watching: false };
  function updateFloating(state3) {
    if (state3) floatingState = Object.assign(floatingState, state3);
    const root = layer("widgets");
    if (!root) return;
    if (!floating) {
      floating = { clock: clockEl("lt-float lt-float-clock") };
      root.appendChild(floating.clock);
    }
    const c = widgetConf("clock");
    const free = c.x != null && c.y != null;
    const showOverYouTube = !floatingState.homeVisible && get("clockOverYouTube") && !floatingState.watching;
    const show3 = get("clock") && !c.hidden && (floatingState.homeVisible && free || showOverYouTube);
    floating.clock.classList.toggle("lt-hidden", !show3);
    if (show3) placeStyle(floating.clock, "clock", { x: 94, y: 6 });
  }
  var speedEl = null;
  var speedTimer = null;
  function showSpeed(rate2) {
    const root = layer("widgets");
    if (!root || widgetConf("speed").hidden) return;
    if (!speedEl) {
      speedEl = h("div", { class: "lt-float lt-speed" });
      root.appendChild(speedEl);
    }
    clear(speedEl);
    speedEl.appendChild(icon("speed"));
    speedEl.appendChild(h("span", null, Math.round(rate2 * 100) / 100 + "×"));
    placeStyle(speedEl, "speed", { x: 4, y: 8 }, true);
    speedEl.classList.remove("lt-hidden");
    clearTimeout(speedTimer);
    speedTimer = setTimeout(() => speedEl.classList.add("lt-hidden"), 3500);
  }
  var toastBox = null;
  function toast(text, opts) {
    const root = layer("toast");
    if (!root) return;
    const conf = widgetConf("toast");
    if (conf.hidden && !(opts && opts.force)) return;
    if (!toastBox) {
      toastBox = h("div", { class: "lt-toasts" });
      root.appendChild(toastBox);
    }
    placeStyle(toastBox, "toast", { x: 96, y: 90 }, true);
    const el = h(
      "div",
      { class: "lt-toast" + (opts && opts.kind ? " lt-toast-" + opts.kind : "") },
      icon(opts && opts.icon || "info"),
      h("span", null, text)
    );
    toastBox.appendChild(el);
    while (toastBox.children.length > 3) toastBox.removeChild(toastBox.firstChild);
    setTimeout(() => el.classList.add("lt-toast-in"), 20);
    setTimeout(() => {
      el.classList.remove("lt-toast-in");
      setTimeout(() => el.parentNode && el.parentNode.removeChild(el), 400);
    }, opts && opts.ms || 3200);
  }

  // userscript/src/features/sponsorblock.js
  var CATEGORIES = {
    sponsor: { name: "Sponsor", color: "#00d400" },
    selfpromo: { name: "Self-promotion", color: "#ffff00" },
    interaction: { name: "Interaction reminder", color: "#cc00ff" },
    intro: { name: "Intro", color: "#00ffff" },
    outro: { name: "Endcards / credits", color: "#0202ed" },
    preview: { name: "Preview / recap", color: "#008fd6" },
    music_offtopic: { name: "Non-music part", color: "#ff9900" },
    filler: { name: "Filler tangent", color: "#7300ff" }
  };
  var current = null;
  async function sha256Prefix(text) {
    try {
      if (window.crypto && crypto.subtle && window.TextEncoder) {
        const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
        const bytes = new Uint8Array(buf);
        let hex = "";
        for (let i = 0; i < 2; i++) hex += ("0" + bytes[i].toString(16)).slice(-2);
        return hex;
      }
    } catch (e) {
    }
    return null;
  }
  async function fetchSegments(videoId) {
    const cats = Object.keys(CATEGORIES).filter((c) => (get("sbCategories") || {})[c] !== "off");
    if (!cats.length) return [];
    const q = "?categories=" + encodeURIComponent(JSON.stringify(cats)) + "&actionTypes=" + encodeURIComponent('["skip","mute"]');
    const prefix = await sha256Prefix(videoId);
    try {
      if (prefix) {
        const list = await httpJson("https://sponsor.ajay.app/api/skipSegments/" + prefix + q);
        const mine = (list || []).find((v) => v.videoID === videoId);
        return mine && mine.segments || [];
      }
      return await httpJson("https://sponsor.ajay.app/api/skipSegments?videoID=" + encodeURIComponent(videoId) + "&" + q.slice(1)) || [];
    } catch (e) {
      return [];
    }
  }
  function onTime() {
    const c = current;
    if (!c || !c.video) return;
    const v = c.video;
    const t = v.currentTime;
    const modes = get("sbCategories") || {};
    for (const s of c.segments) {
      const [start, end] = s.segment;
      if (modes[s.category] !== "skip") continue;
      if (t >= start && t < end - 0.35) {
        if (c.inside === s.UUID) continue;
        c.inside = s.UUID;
        v.currentTime = Math.min(end, v.duration || end);
        if (get("sbToast") && !document.documentElement.classList.contains("lt-previewing")) toast("Skipped: " + ((CATEGORIES[s.category] || {}).name || s.category), { icon: "skip", kind: "sb" });
        return;
      }
    }
    if (c.inside && !c.segments.some((s) => s.UUID === c.inside && t >= s.segment[0] && t < s.segment[1])) c.inside = null;
  }
  function drawMarkers() {
    const c = current;
    if (!c || !get("sbMarkers") || !c.video || !c.video.duration) return;
    const bar = document.querySelector('ytlr-progress-bar, .ytLrProgressBarSlider, [idomkey="slider"]');
    if (!bar) return;
    let box = bar.querySelector(".lt-sb-markers");
    if (box && box.getAttribute("data-video") === c.videoId) return;
    if (box) box.remove();
    box = document.createElement("div");
    box.className = "lt-sb-markers";
    box.setAttribute("data-video", c.videoId);
    box.style.cssText = "position:absolute;left:0;right:0;top:0;bottom:0;pointer-events:none;z-index:2;";
    const d = c.video.duration;
    const modes = get("sbCategories") || {};
    for (const s of c.segments) {
      if (modes[s.category] === "off") continue;
      const m = document.createElement("div");
      const left = s.segment[0] / d * 100;
      const width = Math.max(0.3, (s.segment[1] - s.segment[0]) / d * 100);
      m.style.cssText = "position:absolute;top:0;bottom:0;left:" + left + "%;width:" + width + "%;opacity:.85;background:" + ((CATEGORIES[s.category] || {}).color || "#fff");
      box.appendChild(m);
    }
    if (getComputedStyle(bar).position === "static") bar.style.position = "relative";
    bar.appendChild(box);
  }
  function attach() {
    const c = current;
    if (!c) return;
    const v = video();
    if (v && v !== c.video) {
      if (c.video) c.video.removeEventListener("timeupdate", onTime);
      c.video = v;
      v.addEventListener("timeupdate", onTime);
    }
    drawMarkers();
  }
  async function load3(videoId) {
    if (current && current.videoId === videoId) return;
    if (current && current.video) current.video.removeEventListener("timeupdate", onTime);
    current = { videoId, segments: [], video: null, inside: null };
    const segments = await fetchSegments(videoId);
    if (!current || current.videoId !== videoId) return;
    current.segments = segments.filter((s) => s && Array.isArray(s.segment));
    attach();
  }
  function currentSegments(videoId) {
    return current && current.videoId === videoId ? current.segments : [];
  }
  function skipSegment(seg) {
    const v = current && current.video;
    if (!v || !seg) return;
    current.inside = seg.UUID;
    v.currentTime = Math.min(seg.segment[1], v.duration || seg.segment[1]);
  }
  function initSponsorBlock() {
    setInterval(() => {
      if (!get("sponsorBlock")) {
        if (current && current.video) current.video.removeEventListener("timeupdate", onTime);
        current = null;
        return;
      }
      const r = route();
      if (r.kind === "watch" && r.videoId) {
        if (!current || current.videoId !== r.videoId) load3(r.videoId);
        else attach();
      }
    }, 700);
  }

  // userscript/src/features/player.js
  var lastVideoId = null;
  var ourRateChange = false;
  var attachedVideo = null;
  var qualityApplied = null;
  function setRate(rate2) {
    const p = player();
    const v = video();
    ourRateChange = true;
    try {
      if (p && typeof p.setPlaybackRate === "function") p.setPlaybackRate(rate2);
      if (v && Math.abs(v.playbackRate - rate2) > 0.01) v.playbackRate = rate2;
    } catch (e) {
    }
    setTimeout(() => ourRateChange = false, 300);
  }
  function setSpeed(rate2) {
    setRate(rate2);
    set("lastSpeed", rate2);
    showSpeed(rate2);
  }
  function changeSpeed(delta) {
    const v = video();
    if (!v) return;
    const rate2 = Math.max(0.25, Math.min(4, Math.round((v.playbackRate + delta) * 100) / 100));
    setRate(rate2);
    set("lastSpeed", rate2);
    showSpeed(rate2);
  }
  function wantedRate() {
    return get("rememberSpeed") ? get("lastSpeed") || 1 : get("defaultSpeed") || 1;
  }
  var QUALITY_IDS = { 4320: "highres", 2160: "hd2160", 1440: "hd1440", 1080: "hd1080", 720: "hd720", 480: "large", 360: "medium", 240: "small", 144: "tiny" };
  var HEIGHT_OF = {};
  for (const h2 in QUALITY_IDS) HEIGHT_OF[QUALITY_IDS[h2]] = Number(h2);
  var qualityTarget = null;
  var qualityChecked = 0;
  function pickQuality(p, pref) {
    let levels = [];
    try {
      levels = p.getAvailableQualityLevels && p.getAvailableQualityLevels() || [];
    } catch (e) {
      return null;
    }
    const avail = levels.filter((q) => HEIGHT_OF[q]).sort((a, b) => HEIGHT_OF[b] - HEIGHT_OF[a]);
    if (!avail.length) return null;
    if (pref === "max") return avail[0];
    const target = parseInt(pref, 10);
    return avail.find((q) => HEIGHT_OF[q] <= target) || avail[avail.length - 1];
  }
  function setQuality(q) {
    const p = player();
    if (!p || !q) return false;
    try {
      if (q === "auto") {
        if (p.setPlaybackQualityRange) p.setPlaybackQualityRange("auto", "auto");
        if (p.setPlaybackQuality) p.setPlaybackQuality("auto");
        qualityTarget = null;
        return true;
      }
      if (p.setPlaybackQualityRange) p.setPlaybackQualityRange(q, q);
      if (p.setPlaybackQuality) p.setPlaybackQuality(q);
      return true;
    } catch (e) {
      return false;
    }
  }
  function applyQuality(videoId) {
    const pref = get("preferredQuality");
    if (!pref || pref === "auto") return;
    const p = player();
    if (!p) return;
    if (qualityApplied !== videoId) {
      const q = pickQuality(p, pref);
      if (!q) return;
      if (setQuality(q)) {
        qualityApplied = videoId;
        qualityTarget = q;
        qualityChecked = Date.now();
      }
      return;
    }
    if (pref === "max" && loweredFor !== videoId && Date.now() - qualityChecked >= 3e3) {
      const best = pickQuality(p, "max");
      if (best && best !== qualityTarget && HEIGHT_OF[best] > (HEIGHT_OF[qualityTarget] || 0) && setQuality(best)) {
        qualityTarget = best;
        qualityChecked = Date.now();
        return;
      }
    }
    if (!get("forceQuality") || !qualityTarget || Date.now() - qualityChecked < 3e3) return;
    qualityChecked = Date.now();
    try {
      const now = p.getPlaybackQuality && p.getPlaybackQuality();
      if (now && now !== qualityTarget && now !== "unknown") setQuality(qualityTarget);
    } catch (e) {
    }
  }
  function holdQuality(q) {
    const r = route();
    qualityApplied = r.videoId || qualityApplied;
    qualityTarget = q === "auto" ? null : q;
    qualityChecked = Date.now();
  }
  function onRateChange() {
    if (ourRateChange || !attachedVideo) return;
    const rate2 = attachedVideo.playbackRate;
    if (get("rememberSpeed")) set("lastSpeed", rate2);
    if (Math.abs(rate2 - 1) > 0.01) showSpeed(rate2);
  }
  function onPlayState() {
    if (!attachedVideo) return;
    keepScreenOn(!attachedVideo.paused && !attachedVideo.ended);
  }
  function attach2(v) {
    if (attachedVideo === v) return;
    if (attachedVideo) {
      attachedVideo.removeEventListener("ratechange", onRateChange);
      attachedVideo.removeEventListener("play", onPlayState);
      attachedVideo.removeEventListener("pause", onPlayState);
      attachedVideo.removeEventListener("ended", onPlayState);
      attachedVideo.removeEventListener("waiting", onWaiting);
      attachedVideo.removeEventListener("seeking", onSeeking);
    }
    attachedVideo = v;
    v.addEventListener("ratechange", onRateChange);
    v.addEventListener("waiting", onWaiting);
    v.addEventListener("seeking", onSeeking);
    v.addEventListener("play", onPlayState);
    v.addEventListener("pause", onPlayState);
    v.addEventListener("ended", onPlayState);
  }
  function initPlayer() {
    setInterval(() => {
      const r = route();
      const v = video();
      if (v) attach2(v);
      if (r.kind !== "watch" || !r.videoId) {
        if (attachedVideo && attachedVideo.paused) keepScreenOn(false);
        return;
      }
      if (!v || v.readyState < 1) return;
      if (r.videoId !== lastVideoId) {
        lastVideoId = r.videoId;
        const rate2 = wantedRate();
        if (Math.abs(rate2 - 1) > 0.01) {
          setRate(rate2);
          if (!document.documentElement.classList.contains("lt-previewing")) showSpeed(rate2);
        }
      }
      if (!v.paused) {
        applyQuality(r.videoId);
        watchDrops(v, r.videoId);
      }
    }, 600);
  }
  var dropBase = null;
  var loweredFor = null;
  var stalls = [];
  var lastSeek = 0;
  function onSeeking() {
    lastSeek = Date.now();
  }
  function onWaiting() {
    const v = attachedVideo;
    if (!v || v.paused || v.currentTime < 3 || Date.now() - lastSeek < 4e3) return;
    stalls.push(Date.now());
  }
  function watchDrops(v, videoId) {
    stalls = stalls.filter((t) => Date.now() - t < 6e4);
    if (stalls.length >= 3) {
      stalls = [];
      stepDown(videoId, "connection");
      return;
    }
    if (typeof v.getVideoPlaybackQuality !== "function" || v.seeking || v.readyState < 3) {
      dropBase = null;
      return;
    }
    const q = v.getVideoPlaybackQuality();
    const now = Date.now();
    if (!dropBase || dropBase.id !== videoId || q.totalVideoFrames < dropBase.total) {
      dropBase = { id: videoId, at: now, total: q.totalVideoFrames, dropped: q.droppedVideoFrames };
      return;
    }
    if (now - dropBase.at < 8e3) return;
    const frames = q.totalVideoFrames - dropBase.total;
    const dropped = q.droppedVideoFrames - dropBase.dropped;
    dropBase = { id: videoId, at: now, total: q.totalVideoFrames, dropped: q.droppedVideoFrames };
    void frames;
    void dropped;
  }
  function stepDown(videoId, why) {
    const p = player();
    if (!p) return;
    try {
      const now = p.getPlaybackQuality && p.getPlaybackQuality();
      const levels = (p.getAvailableQualityLevels && p.getAvailableQualityLevels() || []).filter((q) => HEIGHT_OF[q]).sort((a, b) => HEIGHT_OF[b] - HEIGHT_OF[a]);
      const lower = levels.find((q) => HEIGHT_OF[q] < (HEIGHT_OF[now] || 0));
      if (!lower || HEIGHT_OF[lower] < 480) return;
      if (setQuality(lower)) {
        qualityApplied = videoId;
        qualityTarget = lower;
        qualityChecked = Date.now();
        loweredFor = videoId;
        toast(why === "connection" ? "The connection couldn’t keep up with ".concat(HEIGHT_OF[now], "p: playing ").concat(HEIGHT_OF[lower], "p") : "The TV couldn’t keep up with ".concat(HEIGHT_OF[now], "p: playing ").concat(HEIGHT_OF[lower], "p"));
      }
    } catch (e) {
    }
  }

  // userscript/src/features/videoinfo.js
  var byId = /* @__PURE__ */ new Map();
  var MAX = 12;
  function initVideoInfo() {
    addProcessor("videoinfo", (o) => {
      const d = o.videoDetails;
      if (!d || !d.videoId || !(o.playabilityStatus || o.streamingData || o.captions)) return;
      byId.set(d.videoId, { details: d, captions: o.captions && o.captions.playerCaptionsTracklistRenderer || null, micro: o.microformat && o.microformat.playerMicroformatRenderer || null });
      while (byId.size > MAX) byId.delete(byId.keys().next().value);
    });
  }
  function videoInfo(id) {
    const hit = byId.get(id);
    if (hit) return hit;
    try {
      const p = player();
      const r = p && p.getPlayerResponse && p.getPlayerResponse();
      if (r && r.videoDetails && r.videoDetails.videoId === id) return { details: r.videoDetails, captions: r.captions && r.captions.playerCaptionsTracklistRenderer || null, micro: null };
    } catch (e) {
    }
    return null;
  }
  function walk(node, fn, depth, path) {
    if (!node || typeof node !== "object" || depth > 40) return;
    if (fn(node, path) === false) return;
    if (Array.isArray(node)) {
      for (const n of node) walk(n, fn, depth + 1, path);
      return;
    }
    for (const k in node) {
      if (k === "trackingParams" || k === "responseContext") continue;
      const v = node[k];
      if (v && typeof v === "object") walk(v, fn, depth + 1, path);
    }
  }
  var lastThumb = (t) => {
    const list = t && t.thumbnails || [];
    const u = list.length ? list[list.length - 1].url : null;
    return u && u.indexOf("//") === 0 ? "https:" + u : u;
  };
  var COMMENT_MARK = /comment/i;
  function tokenOf(n) {
    const c = n.continuationEndpoint || n.continuationCommand ? n : null;
    if (c && c.continuationEndpoint && c.continuationEndpoint.continuationCommand) return c.continuationEndpoint.continuationCommand.token;
    if (n.continuationCommand && n.continuationCommand.token) return n.continuationCommand.token;
    if (n.nextContinuationData && n.nextContinuationData.continuation) return n.nextContinuationData.continuation;
    if (n.reloadContinuationData && n.reloadContinuationData.continuation) return n.reloadContinuationData.continuation;
    return null;
  }
  function parseNext(resp) {
    const out = { like: null, likeCount: "", subscribed: null, channelId: null, channel: "", avatar: null, subscribers: "", bell: [], commentsToken: null, commentsCount: "", views: "", date: "", description: "" };
    walk(resp, (n) => {
      if (typeof n.likeStatus === "string" && out.like == null) out.like = n.likeStatus;
      if (n.likeButtonRenderer && !out.likeCount) {
        const l = n.likeButtonRenderer;
        if (typeof l.likeCount === "number") out.likeCount = l.likeCount.toLocaleString();
        else out.likeCount = textOf(l.likeCountWithLikeText || l.likeCountText) || "";
      }
      if (n.subscribeButtonRenderer) {
        const s = n.subscribeButtonRenderer;
        if (out.subscribed == null && typeof s.subscribed === "boolean") out.subscribed = s.subscribed;
        if (!out.channelId && s.channelId) out.channelId = s.channelId;
        if (!out.subscribers) out.subscribers = textOf(s.subscriberCountText) || "";
      }
      if (n.videoOwnerRenderer) {
        const o = n.videoOwnerRenderer;
        const ep2 = o.navigationEndpoint && o.navigationEndpoint.browseEndpoint;
        if (ep2 && ep2.browseId && !out.channelId) out.channelId = ep2.browseId;
        if (!out.channel) out.channel = textOf(o.title);
        if (!out.avatar) out.avatar = lastThumb(o.thumbnail);
        if (!out.subscribers) out.subscribers = textOf(o.subscriberCountText) || "";
      }
      const ep = n.serviceEndpoint && n.serviceEndpoint.modifyChannelNotificationPreferenceEndpoint || n.command && n.command.modifyChannelNotificationPreferenceEndpoint;
      if (ep && ep.params) {
        const label = textOf(n.text) || textOf(n.title) || textOf(n.label) || "";
        if (label && !out.bell.some((b) => b.params === ep.params)) out.bell.push({ label, params: ep.params, icon: n.icon && n.icon.iconType || "", selected: !!n.isSelected });
      }
      if (n.videoPrimaryInfoRenderer) {
        const p = n.videoPrimaryInfoRenderer;
        const vc = p.viewCount && p.viewCount.videoViewCountRenderer;
        if (vc && !out.views) out.views = textOf(vc.viewCount) || textOf(vc.shortViewCount) || "";
        if (!out.date) out.date = textOf(p.dateText) || textOf(p.relativeDateText) || "";
      }
      if (n.videoSecondaryInfoRenderer && !out.description) {
        const s = n.videoSecondaryInfoRenderer;
        out.description = s.attributedDescription && s.attributedDescription.content || textOf(s.description) || "";
      }
      if (!out.commentsToken) {
        const mark2 = n.panelIdentifier || n.sectionIdentifier || n.targetId || n.identifier || "";
        if (typeof mark2 === "string" && COMMENT_MARK.test(mark2)) {
          walk(
            n,
            (m) => {
              const t = !out.commentsToken && tokenOf(m);
              if (t) out.commentsToken = t;
              return !out.commentsToken;
            },
            0
          );
        }
        if (n.commentsEntryPointHeaderRenderer && !out.commentsCount) out.commentsCount = textOf(n.commentsEntryPointHeaderRenderer.commentCount) || "";
      }
    }, 0);
    return out;
  }
  function rate(videoId, how) {
    const path = how === "like" ? "/youtubei/v1/like/like" : how === "dislike" ? "/youtubei/v1/like/dislike" : "/youtubei/v1/like/removelike";
    return innertube(path, { target: { videoId } });
  }
  function subscribe(channelId, on) {
    return innertube(on ? "/youtubei/v1/subscription/subscribe" : "/youtubei/v1/subscription/unsubscribe", { channelIds: [channelId] });
  }
  function setBell(params) {
    return innertube("/youtubei/v1/notification/modify_channel_preference", { params });
  }
  function watchLater(videoId, add) {
    return innertube("/youtubei/v1/browse/edit_playlist", {
      playlistId: "WL",
      actions: [add ? { addedVideoId: videoId, action: "ACTION_ADD_VIDEO" } : { removedVideoId: videoId, action: "ACTION_REMOVE_VIDEO_BY_VIDEO_ID" }]
    });
  }
  function cfgValue(name) {
    try {
      if (window.ytcfg && window.ytcfg.get) return window.ytcfg.get(name);
    } catch (e) {
    }
    return void 0;
  }
  async function webNext(payload) {
    const tv = (cfgValue("INNERTUBE_CONTEXT") || {}).client || {};
    const client2 = { clientName: "WEB", clientVersion: "2.20251201.01.00", hl: tv.hl || "en", gl: tv.gl || "US" };
    const r = await fetch("/youtubei/v1/next?prettyPrint=false", {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json", "X-Youtube-Client-Name": "1", "X-Youtube-Client-Version": client2.clientVersion },
      body: JSON.stringify(Object.assign({ context: { client: client2 } }, payload)),
      ltNoAuth: true
    });
    if (!r.ok) throw new Error("YouTube answered " + r.status);
    return r.json();
  }
  function parseComments(resp) {
    const list = [];
    let next2 = null;
    walk(resp, (n) => {
      if (n.commentRenderer) {
        const c = n.commentRenderer;
        list.push({ author: textOf(c.authorText), text: textOf(c.contentText), time: textOf(c.publishedTimeText), likes: textOf(c.voteCount), avatar: lastThumb(c.authorThumbnail), replies: c.replyCount || 0 });
        return false;
      }
      if (n.commentEntityPayload) {
        const c = n.commentEntityPayload;
        const p = c.properties || {};
        const a = c.author || {};
        const t = c.toolbar || {};
        list.push({ author: a.displayName || "", text: p.content && p.content.content || "", time: p.publishedTime || "", likes: t.likeCountNotliked || "", avatar: a.avatarThumbnailUrl || null, replies: Number(t.replyCount) || 0 });
        return false;
      }
      if (n.continuationItemRenderer) {
        const t = tokenOf(n.continuationItemRenderer);
        if (t) next2 = t;
        return false;
      }
    }, 0);
    return { comments: list.filter((c) => c.text), next: next2 };
  }
  async function firstComments(videoId, tvToken) {
    if (tvToken) {
      try {
        const r = parseComments(await innertube("/youtubei/v1/next", { continuation: tvToken }));
        if (r.comments.length) return Object.assign(r, { viaWeb: false });
      } catch (e) {
      }
    }
    const page = await webNext({ videoId });
    const token2 = parseNext(page).commentsToken;
    if (!token2) return { comments: [], next: null, viaWeb: true };
    return Object.assign(parseComments(await webNext({ continuation: token2 })), { viaWeb: true });
  }
  async function moreComments(token2, viaWeb) {
    return parseComments(viaWeb ? await webNext({ continuation: token2 }) : await innertube("/youtubei/v1/next", { continuation: token2 }));
  }
  function captionTracks(id) {
    const v = videoInfo(id);
    const c = v && v.captions;
    if (!c || !Array.isArray(c.captionTracks)) return { tracks: [], languages: [] };
    return {
      tracks: c.captionTracks.map((t) => ({ url: t.baseUrl, lang: t.languageCode, name: textOf(t.name) || t.languageCode, auto: t.kind === "asr", translatable: t.isTranslatable !== false })),
      languages: (c.translationLanguages || []).map((l) => ({ lang: l.languageCode, name: textOf(l.languageName) || l.languageCode }))
    };
  }
  async function loadCues(track, tlang) {
    let url = track.url;
    if (!url) throw new Error("no track");
    url = url.replace(/([?&])fmt=[^&]*/, "$1").replace(/[?&]$/, "");
    url += (url.indexOf("?") < 0 ? "?" : "&") + "fmt=json3" + (tlang && tlang !== track.lang ? "&tlang=" + encodeURIComponent(tlang) : "");
    const r = await fetch(url, { credentials: "include" });
    if (!r.ok) throw new Error("subtitles: " + r.status);
    const text = await r.text();
    if (!text) throw new Error("subtitles: empty");
    const data2 = JSON.parse(text);
    const cues = [];
    for (const e of data2.events || []) {
      if (!e.segs) continue;
      const t = e.segs.map((s) => s.utf8 || "").join("").replace(/\s+\n/g, "\n").trim();
      if (!t) continue;
      const start = (e.tStartMs || 0) / 1e3;
      const end = start + (e.dDurationMs || 2e3) / 1e3;
      cues.push({ start, end, text: t });
    }
    if (!cues.length) throw new Error("subtitles: no lines");
    return cues;
  }

  // userscript/src/ui/scroll.js
  var drag = null;
  function stageEl2() {
    return document.getElementById("loltube-stage");
  }
  function onDown(ev) {
    const stage2 = stageEl2();
    if (!stage2 || !ev.target || !stage2.contains(ev.target) || !ev.target.closest) return;
    const box = ev.target.closest(".lt-scrolly, .lt-scrollx");
    if (!box) return;
    const x = box.classList.contains("lt-scrollx");
    if (x ? box.scrollWidth <= box.clientWidth + 1 : box.scrollHeight <= box.clientHeight + 1) return;
    const r = box.getBoundingClientRect();
    drag = {
      box,
      x,
      start: x ? ev.clientX : ev.clientY,
      other: x ? ev.clientY : ev.clientX,
      pos: x ? box.scrollLeft : box.scrollTop,
      // The stage is scaled to the screen: one screen pixel is not one list pixel.
      scale: x ? r.width ? box.clientWidth / r.width : 1 : r.height ? box.clientHeight / r.height : 1,
      moved: false,
      id: ev.pointerId
    };
  }
  function onMove(ev) {
    if (!drag || ev.pointerId !== drag.id) return;
    const d = (drag.x ? ev.clientX : ev.clientY) - drag.start;
    const o = (drag.x ? ev.clientY : ev.clientX) - drag.other;
    if (!drag.moved) {
      if (Math.abs(d) < 10) return;
      if (Math.abs(o) > Math.abs(d)) {
        drag = null;
        return;
      }
      drag.moved = true;
    }
    if (drag.x) drag.box.scrollLeft = drag.pos - d * drag.scale;
    else drag.box.scrollTop = drag.pos - d * drag.scale;
    ev.preventDefault();
  }
  function onEnd() {
    if (drag && drag.moved) window.__ltDragMoved = Date.now();
    drag = null;
  }
  function installDragScroll() {
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("pointermove", onMove, { capture: true, passive: false });
    document.addEventListener("pointerup", onEnd, true);
    document.addEventListener("pointercancel", onEnd, true);
  }
  var boxes = [];
  function updateScrollbar(box) {
    if (!box) return;
    let bar = box.__ltBar;
    const host = box.isConnected ? box.offsetParent : null;
    const range2 = box.scrollHeight - box.clientHeight;
    if (!host || range2 < 4 || box.clientHeight < 120) {
      if (bar) bar.style.display = "none";
      return;
    }
    if (!bar || bar.parentNode !== host) {
      if (bar && bar.parentNode) bar.parentNode.removeChild(bar);
      bar = document.createElement("div");
      bar.className = "lt-sbar";
      bar.appendChild(document.createElement("div")).className = "lt-sbar-thumb";
      host.appendChild(bar);
      box.__ltBar = bar;
      if (boxes.indexOf(box) < 0) boxes.push(box);
    }
    const pad = 16;
    const track = Math.max(40, box.clientHeight - 2 * pad);
    const thumb = Math.max(44, Math.round(track * box.clientHeight / box.scrollHeight));
    const at = Math.round((track - thumb) * Math.min(range2, Math.max(0, box.scrollTop)) / range2);
    bar.style.display = "block";
    bar.style.left = box.offsetLeft + box.offsetWidth - 14 + "px";
    bar.style.top = box.offsetTop + pad + "px";
    bar.style.height = track + "px";
    const t = bar.firstChild;
    t.style.height = thumb + "px";
    t.style.transform = "translateY(" + at + "px)";
  }
  function sweep() {
    if (document.hidden) return;
    const stage2 = stageEl2();
    if (stage2) {
      const all2 = stage2.querySelectorAll(".lt-scrolly");
      for (let i = 0; i < all2.length; i++) updateScrollbar(all2[i]);
    }
    for (let i = boxes.length - 1; i >= 0; i--) {
      const b = boxes[i];
      if (b.isConnected) continue;
      if (b.__ltBar && b.__ltBar.parentNode) b.__ltBar.parentNode.removeChild(b.__ltBar);
      b.__ltBar = null;
      boxes.splice(i, 1);
    }
  }
  function installScrollbars() {
    document.addEventListener(
      "scroll",
      (ev) => {
        const t = ev.target;
        if (t && t.classList && t.classList.contains("lt-scrolly")) updateScrollbar(t);
      },
      true
    );
    setInterval(sweep, 600);
  }

  // userscript/src/ui/input.js
  var KEYMAP = {
    37: "left",
    38: "up",
    39: "right",
    40: "down",
    13: "ok",
    27: "back",
    8: "back",
    461: "back",
    // LG
    10009: "back",
    // Samsung
    166: "back",
    // BrowserBack
    403: "red",
    404: "green",
    405: "yellow",
    406: "blue",
    112: "red",
    // F1–F4 on a keyboard, for testing
    113: "green",
    114: "yellow",
    115: "blue",
    179: "playpause",
    415: "play",
    19: "pause",
    10252: "playpause",
    417: "ff",
    // FastForward
    412: "rew",
    // Rewind
    93: "menu"
    // ContextMenu
  };
  var KEYNAMES = {
    ArrowLeft: "left",
    ArrowUp: "up",
    ArrowRight: "right",
    ArrowDown: "down",
    Enter: "ok",
    Escape: "back",
    GoBack: "back",
    BrowserBack: "back",
    ColorF0Red: "red",
    ColorF1Green: "green",
    ColorF2Yellow: "yellow",
    ColorF3Blue: "blue",
    MediaPlayPause: "playpause",
    MediaPlay: "play",
    MediaPause: "pause",
    MediaFastForward: "ff",
    MediaRewind: "rew",
    MediaTrackNext: "nexttrack",
    MediaTrackPrevious: "prevtrack",
    ContextMenu: "menu"
  };
  var scopes = [];
  var passiveListeners = [];
  var passCount = 0;
  var passUntil = 0;
  function passKeysToYouTube(n) {
    passCount += n;
    passUntil = Date.now() + 1500;
  }
  function passing(ev, up) {
    if (!passCount) return false;
    if (Date.now() > passUntil) {
      passCount = 0;
      return false;
    }
    if (up) passCount--;
    return true;
  }
  var okDownAt = 0;
  var okTimer = null;
  var okLong = false;
  var lastRepeat = 0;
  var LONG_MS = 550;
  function keyOf(ev) {
    return KEYMAP[ev.keyCode] || KEYNAMES[ev.key] || null;
  }
  function pushScope(scope) {
    scopes.push(scope);
    return () => popScope(scope);
  }
  function popScope(scope) {
    const i = scopes.indexOf(scope);
    if (i >= 0) scopes.splice(i, 1);
  }
  function topScope() {
    return scopes.length ? scopes[scopes.length - 1] : null;
  }
  function onPassiveKey(fn) {
    passiveListeners.push(fn);
  }
  function typingInField() {
    const a = document.activeElement;
    return !!(a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA") && a.closest && a.closest("#loltube-stage"));
  }
  function dispatch(key, ev) {
    const scope = topScope();
    if (!scope) return false;
    try {
      scope.onKey(key, ev);
    } catch (e) {
      console.warn("[Loltube] key handler failed", e);
    }
    return true;
  }
  function swallow(ev) {
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
  }
  function onKeyDown(ev) {
    if (ev.__lt || passing(ev, false)) return;
    let key = keyOf(ev);
    if (!topScope()) {
      if (key) {
        for (const fn of passiveListeners) {
          if (fn(key, ev) === true) {
            swallow(ev);
            return;
          }
        }
      }
      return;
    }
    if (typingInField()) {
      if (key === "back" && ev.keyCode === 8) return;
      if (key === "ok") return;
      if (key !== "back" && key !== "up" && key !== "down" && key !== "ok") return;
    }
    if (!key) {
      swallow(ev);
      const s = topScope();
      if (s && s.onChar && ev.key && ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey) s.onChar(ev.key);
      return;
    }
    swallow(ev);
    if (key === "ok") {
      if (ev.repeat || okDownAt) return;
      okDownAt = Date.now();
      okLong = false;
      clearTimeout(okTimer);
      okTimer = setTimeout(() => {
        okLong = true;
        dispatch("longok", ev);
      }, LONG_MS);
      return;
    }
    if (ev.repeat) {
      const now = Date.now();
      if (now - lastRepeat < 70) return;
      lastRepeat = now;
    }
    dispatch(key, ev);
  }
  function onKeyUp(ev) {
    if (ev.__lt || passing(ev, true)) return;
    const key = keyOf(ev);
    if (!topScope()) {
      okDownAt = 0;
      return;
    }
    if (typingInField() && key !== "ok" && key !== "back") return;
    swallow(ev);
    if (key === "ok" && okDownAt) {
      clearTimeout(okTimer);
      okDownAt = 0;
      if (!okLong) dispatch("ok", ev);
      okLong = false;
    }
  }
  function installInput() {
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("keypress", (ev) => {
      if (topScope() && !typingInField()) swallow(ev);
    }, true);
  }
  function nativeBack() {
    if (!topScope()) {
      for (const fn of passiveListeners) if (fn("back", null) === true) return true;
      return false;
    }
    dispatch("back", null);
    return true;
  }
  function focusables(root) {
    const list = root.querySelectorAll(".lt-f");
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const el = list[i];
      if (el.classList.contains("lt-disabled")) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (el.closest(".lt-hidden")) continue;
      out.push(el);
    }
    return out;
  }
  function center(r) {
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  function nearest(from, list, dir) {
    if (!from) return list[0] || null;
    const a = from.getBoundingClientRect();
    const ac = center(a);
    let best = null;
    let bestScore = Infinity;
    for (const el of list) {
      if (el === from) continue;
      const b = el.getBoundingClientRect();
      const bc = center(b);
      let primary;
      let overlap;
      let orth;
      if (dir === "left" || dir === "right") {
        if (dir === "right" ? bc.x <= ac.x + 1 : bc.x >= ac.x - 1) continue;
        primary = dir === "right" ? b.left - a.right : a.left - b.right;
        overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        orth = Math.abs(bc.y - ac.y);
      } else {
        if (dir === "down" ? bc.y <= ac.y + 1 : bc.y >= ac.y - 1) continue;
        primary = dir === "down" ? b.top - a.bottom : a.top - b.bottom;
        overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        orth = Math.abs(bc.x - ac.x);
      }
      const score = Math.max(primary, -20) + (overlap > 0 ? orth * 0.15 : orth * 1.5 + 400);
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }
    return best;
  }
  function setFocus(root, el) {
    const old = root.querySelector(".lt-focus");
    if (old === el) return el;
    if (old) old.classList.remove("lt-focus");
    if (el) {
      el.classList.add("lt-focus");
      keepVisible(el);
      const ev = el.__ltOnFocus;
      if (ev) ev(el);
    }
    return el;
  }
  function keepVisible(el) {
    const row = el.closest && el.closest(".lt-scrollx");
    if (row) {
      const b2 = row.getBoundingClientRect();
      const r2 = el.getBoundingClientRect();
      const sc = b2.width ? row.clientWidth / b2.width : 1;
      if (r2.left < b2.left + 10) row.scrollLeft -= (b2.left + 10 - r2.left) * sc;
      else if (r2.right > b2.right - 10) row.scrollLeft += (r2.right - (b2.right - 10)) * sc;
    }
    const box = el.closest && el.closest(".lt-scrolly");
    if (!box) return;
    const b = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const scale = b.height ? box.clientHeight / b.height : 1;
    const margin = Math.max(24, Math.min(b.height * 0.3, r.height * 1.25 + 16));
    if (r.top < b.top + margin) box.scrollTop -= (b.top + margin - r.top) * scale;
    else if (r.bottom > b.bottom - margin) box.scrollTop += (r.bottom - (b.bottom - margin)) * scale;
    updateScrollbar(box);
  }
  function currentFocus(root) {
    return root.querySelector(".lt-focus");
  }
  function onActivate(el, fn, longFn) {
    el.__ltActivate = fn;
    if (longFn) el.__ltLong = longFn;
    let pressTimer = null;
    let longFired = false;
    let start = null;
    el.addEventListener("pointerdown", (ev) => {
      start = { x: ev.clientX, y: ev.clientY };
      longFired = false;
      if (longFn) {
        clearTimeout(pressTimer);
        pressTimer = setTimeout(() => {
          longFired = true;
          longFn(el);
        }, 650);
      }
    });
    const cancel = () => clearTimeout(pressTimer);
    el.addEventListener("pointerleave", cancel);
    el.addEventListener("pointercancel", cancel);
    el.addEventListener("pointermove", (ev) => {
      if (start && (Math.abs(ev.clientX - start.x) > 12 || Math.abs(ev.clientY - start.y) > 12)) cancel();
    });
    el.addEventListener("click", (ev) => {
      clearTimeout(pressTimer);
      ev.preventDefault();
      ev.stopPropagation();
      if (longFired) return;
      if (window.__ltDragMoved && Date.now() - window.__ltDragMoved < 250) return;
      const root = el.closest("[data-scope-root]");
      if (root) setFocus(root, el);
      fn(el);
    });
    return el;
  }
  function activate(el) {
    if (el && el.__ltActivate) el.__ltActivate(el);
  }
  function longActivate(el) {
    if (el && el.__ltLong) {
      el.__ltLong(el);
      return true;
    }
    return false;
  }

  // userscript/src/theme.js
  var THEMES = {
    amber: {
      name: "Lolish amber",
      bg: "#131110",
      sidebar: "#171412",
      surface: "#1D1A16",
      surface2: "#27221C",
      border: "#3B342A",
      panel: "rgba(29,26,22,0.97)",
      accent: "#F0A63A",
      accent2: "#D9822B",
      accentDim: "#382A18",
      text: "#F5EDDD",
      text2: "#B3A895",
      text3: "#7A7166",
      onFocus: "#131110",
      hairline: "rgba(245,237,221,0.12)",
      green: "#8ED3A2",
      red: "#E5675A",
      pill: "rgba(29,26,22,0.9)",
      glow: "rgba(240,166,58,0.30)",
      display: true,
      label: "#F0A63A"
    },
    glass: {
      name: "Glass",
      bg: "#0C0E0D",
      sidebar: "transparent",
      surface: "rgba(255,255,255,0.14)",
      surface2: "rgba(255,255,255,0.20)",
      border: "rgba(255,255,255,0.20)",
      panel: "rgba(22,24,23,0.91)",
      accent: "#FFFFFF",
      accent2: "#DADADA",
      accentDim: "rgba(255,255,255,0.16)",
      text: "#F7F7F7",
      text2: "#BDC2BF",
      text3: "#8B918E",
      onFocus: "#101211",
      hairline: "rgba(255,255,255,0.12)",
      green: "#46D369",
      red: "#FF6B6B",
      pill: "rgba(255,255,255,0.18)",
      glow: "rgba(255,255,255,0.18)",
      display: false,
      label: "#FFFFFF",
      frame: true
    },
    purple: {
      name: "Li'Server purple",
      bg: "#120F1A",
      sidebar: "#15111E",
      surface: "#1A1625",
      surface2: "#221D2F",
      border: "#322B44",
      panel: "rgba(26,22,37,0.97)",
      accent: "#B48CFF",
      accent2: "#9D6BFF",
      accentDim: "rgba(180,140,255,0.14)",
      text: "#ECE8F6",
      text2: "#A39CB8",
      text3: "#7D7592",
      onFocus: "#1A0F33",
      hairline: "rgba(236,232,246,0.12)",
      green: "#3FD6C0",
      red: "#FF6B84",
      pill: "rgba(26,22,37,0.9)",
      glow: "rgba(180,140,255,0.30)",
      display: false,
      label: "#B48CFF"
    },
    youtube: {
      name: "YouTube night",
      bg: "#0F0F0F",
      sidebar: "#121212",
      surface: "#1C1C1C",
      surface2: "#272727",
      border: "#333333",
      panel: "rgba(28,28,28,0.97)",
      accent: "#FF0033",
      accent2: "#CC0029",
      accentDim: "rgba(255,0,51,0.16)",
      text: "#F1F1F1",
      text2: "#AAAAAA",
      text3: "#717171",
      onFocus: "#FFFFFF",
      hairline: "rgba(255,255,255,0.10)",
      green: "#2BA640",
      red: "#FF4E45",
      pill: "rgba(28,28,28,0.9)",
      glow: "rgba(255,0,51,0.22)",
      display: false,
      label: "#FF4E45"
    }
  };
  function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return [n >> 16 & 255, n >> 8 & 255, n & 255];
  }
  function mix(hex, other, t) {
    const a = hexToRgb(hex);
    const b = hexToRgb(other);
    if (!a || !b) return hex;
    const c = a.map((v, i) => Math.round(v + (b[i] - v) * t));
    return "#" + c.map((v) => ("0" + v.toString(16)).slice(-2)).join("");
  }
  function rgba(hex, alpha) {
    const c = hexToRgb(hex);
    return c ? "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + alpha + ")" : hex;
  }
  function luminance(hex) {
    const c = hexToRgb(hex);
    if (!c) return 0;
    return (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
  }
  function currentTheme() {
    const id = get("theme");
    if (id !== "custom") return Object.assign({ id }, THEMES[id] || THEMES.amber);
    const accent = get("customAccent") || "#F0A63A";
    const bg = get("customBg") || "#131110";
    const light = luminance(bg) > 0.55;
    const text = light ? "#161616" : "#F4F1EA";
    return {
      id: "custom",
      name: "Custom",
      bg,
      sidebar: mix(bg, text, 0.03),
      surface: mix(bg, text, 0.07),
      surface2: mix(bg, text, 0.12),
      border: mix(bg, text, 0.2),
      panel: rgba(mix(bg, text, 0.07), 0.97),
      accent,
      accent2: mix(accent, "#000000", 0.15),
      accentDim: rgba(accent, 0.16),
      text,
      text2: mix(text, bg, 0.3),
      text3: mix(text, bg, 0.5),
      onFocus: luminance(accent) > 0.6 ? "#141414" : "#FFFFFF",
      hairline: rgba(text, 0.12),
      green: "#46D369",
      red: "#FF6B6B",
      pill: rgba(mix(bg, text, 0.07), 0.9),
      glow: rgba(accent, 0.25),
      display: false,
      label: accent
    };
  }
  var classicStyle = null;
  function classicCss(t) {
    if (!get("classicColors")) return "";
    return [
      "ytlr-guide-response yt-focus-container { background-color: " + t.sidebar.replace("transparent", t.bg) + " !important; }",
      "#container { background-color: " + t.bg + " !important; }",
      ".ytLrProgressBarPlayed { background-color: " + t.accent + " !important; }",
      ".ytLrProgressBarPlayhead { background-color: " + t.accent + " !important; }"
    ].join("\n");
  }
  function applyTheme() {
    const t = currentTheme();
    const el = stage();
    if (el) {
      const vars = {
        "--bg": t.bg,
        "--sidebar": t.sidebar,
        "--surface": t.surface,
        "--surface2": t.surface2,
        "--border": t.border,
        "--panel": t.panel,
        "--accent": t.accent,
        "--accent2": t.accent2,
        "--accent-dim": t.accentDim,
        "--text": t.text,
        "--text2": t.text2,
        "--text3": t.text3,
        "--on-focus": t.onFocus,
        "--hairline": t.hairline,
        "--green": t.green,
        "--red": t.red,
        "--pill": t.pill,
        "--glow": t.glow,
        "--label": t.label,
        "--radius": get("corners") + "px",
        "--text-scale": String(get("textScale") / 100),
        "--menu-scale": String(get("menuScale") / 100),
        "--icon-scale": String(get("iconScale") / 100),
        "--card-scale": String(get("cardScale") / 100),
        "--hero-scale": String(get("heroScale") / 100),
        "--focus-zoom": String(get("focusZoom") / 100),
        "--row-title-scale": String(get("rowTitleScale") / 100),
        "--font": get("font") === "system" ? 'system-ui, Roboto, "Segoe UI", sans-serif' : '"DM Sans", system-ui, Roboto, sans-serif',
        "--font-display": get("font") !== "system" && get("displayFont") && t.display ? '"Fraunces", Georgia, serif' : get("font") === "system" ? "system-ui, Roboto, sans-serif" : '"DM Sans", system-ui, Roboto, sans-serif'
      };
      for (const k in vars) el.style.setProperty(k, vars[k]);
      setThemeClass(
        "lt-theme-" + t.id + (t.display && get("displayFont") && get("font") !== "system" ? " lt-theme-display" : "") + (t.frame ? " lt-theme-frame" : "") + (get("animations") ? "" : " lt-theme-noanim") + (get("blur") ? " lt-theme-blur" : "")
      );
    }
    const css = classicCss(t);
    if (!classicStyle) classicStyle = addStyle(css);
    else classicStyle.update(css);
  }
  var FONT_FILES = [
    { file: "dmsans_regular", family: "DM Sans", weight: "400", style: "normal" },
    { file: "dmsans_medium", family: "DM Sans", weight: "500", style: "normal" },
    { file: "dmsans_bold", family: "DM Sans", weight: "700", style: "normal" },
    { file: "fraunces_black_italic", family: "Fraunces", weight: "900", style: "italic" }
  ];
  var FONT_CDN = "https://cdn.jsdelivr.net/gh/specula-news/Lolishs_Project@main/app/src/main/res/font/";
  function base64ToBuffer(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }
  var fontsLoaded = false;
  function loadFonts() {
    if (fontsLoaded || typeof FontFace === "undefined" || !document.fonts) return;
    fontsLoaded = true;
    for (const f of FONT_FILES) {
      const source = isAndroid ? call("font", { name: f.file }).then((r) => base64ToBuffer(r.base64)) : Promise.resolve("url(" + (window.__LOLTUBE_FONT_BASE__ || FONT_CDN) + f.file + ".ttf)");
      source.then((src) => new FontFace(f.family, src, { weight: f.weight, style: f.style }).load()).then((face) => document.fonts.add(face)).catch(() => {
      });
    }
  }

  // userscript/src/data.js
  function lastUrl(list) {
    if (!Array.isArray(list) || !list.length) return null;
    let best = list[0];
    for (const t of list) if (t && (t.width || 0) >= (best.width || 0)) best = t;
    let url = best && best.url;
    if (url && url.indexOf("//") === 0) url = "https:" + url;
    return url || null;
  }
  function tileFromRenderer(t) {
    const md = t.metadata && t.metadata.tileMetadataRenderer;
    const header = t.header && t.header.tileHeaderRenderer;
    const lines = (md && md.lines || []).map(
      (l) => (l.lineRenderer && l.lineRenderer.items || []).map((x) => textOf(x && x.lineItemRenderer && x.lineItemRenderer.text)).filter((s) => s && s.trim() && s.trim() !== "•").join(" • ")
    );
    const overlays = header && header.thumbnailOverlays || [];
    let duration = "";
    let progress2 = 0;
    let live = false;
    for (const o of overlays) {
      if (o.thumbnailOverlayTimeStatusRenderer) {
        const s = o.thumbnailOverlayTimeStatusRenderer;
        duration = textOf(s.text);
        if (s.style === "LIVE") live = true;
      }
      if (o.thumbnailOverlayResumePlaybackRenderer) progress2 = o.thumbnailOverlayResumePlaybackRenderer.percentDurationWatched || 0;
    }
    const cmd = t.onSelectCommand || null;
    let kind = "video";
    if (t.contentType === "TILE_CONTENT_TYPE_CHANNEL") kind = "channel";
    else if (t.contentType === "TILE_CONTENT_TYPE_PLAYLIST") kind = "playlist";
    if (t.tvhtml5ShelfRendererType === "TVHTML5_TILE_RENDERER_TYPE_SHORTS" || cmd && cmd.reelWatchEndpoint) kind = "short";
    if (live) kind = "live";
    const videoId = cmd && cmd.watchEndpoint && cmd.watchEndpoint.videoId || (kind === "video" || kind === "live" ? t.contentId : null);
    return {
      id: t.contentId || videoId || null,
      videoId,
      kind,
      title: textOf(md && md.title),
      line1: lines[0] || "",
      line2: lines[1] || "",
      thumb: lastUrl(header && header.thumbnail && header.thumbnail.thumbnails),
      duration,
      progress: progress2,
      command: cmd,
      longPress: t.onLongPressCommand || null
    };
  }
  function tileFromLockup(l) {
    const md = l.metadata && l.metadata.lockupMetadataViewModel;
    const rows = md && md.metadata && md.metadata.contentMetadataViewModel && md.metadata.contentMetadataViewModel.metadataRows || [];
    const lines = rows.map(
      (row) => (row && row.metadataParts || []).map((p) => textOf(p && p.text)).filter(Boolean).join(" • ")
    );
    const tv = l.contentImage && l.contentImage.thumbnailViewModel;
    let duration = "";
    let progress2 = 0;
    let live = false;
    for (const o of tv && tv.overlays || []) {
      const badges = o.thumbnailOverlayBadgeViewModel && o.thumbnailOverlayBadgeViewModel.thumbnailBadges;
      if (badges) {
        for (const b of badges) {
          const v = b.thumbnailBadgeViewModel;
          if (!v) continue;
          duration = v.text || duration;
          if (v.badgeStyle && v.badgeStyle.indexOf("LIVE") >= 0) live = true;
        }
      }
      const bottom = o.thumbnailBottomOverlayViewModel;
      const bar = bottom && bottom.progressBar && bottom.progressBar.thumbnailOverlayProgressBarViewModel;
      if (bar) progress2 = bar.startPercent || 0;
      const badgeVm = bottom && bottom.badges;
      if (Array.isArray(badgeVm)) {
        for (const b of badgeVm) {
          const v = b && b.thumbnailBadgeViewModel;
          if (v && v.text) duration = v.text;
        }
      }
    }
    const ctx = l.rendererContext && l.rendererContext.commandContext;
    const cmd = ctx && ctx.onTap && ctx.onTap.innertubeCommand || null;
    let kind = "video";
    if (l.contentType === "LOCKUP_CONTENT_TYPE_CHANNEL") kind = "channel";
    else if (l.contentType === "LOCKUP_CONTENT_TYPE_PLAYLIST" || l.contentType === "LOCKUP_CONTENT_TYPE_PODCAST") kind = "playlist";
    else if (l.contentType === "LOCKUP_CONTENT_TYPE_SHORT") kind = "short";
    if (live) kind = "live";
    const videoId = cmd && cmd.watchEndpoint && cmd.watchEndpoint.videoId || (kind === "video" || kind === "live" ? l.contentId : null);
    return {
      id: l.contentId || videoId || null,
      videoId,
      kind,
      title: textOf(md && md.title),
      line1: lines[0] || "",
      line2: lines[1] || "",
      thumb: lastUrl(tv && tv.image && tv.image.sources),
      duration,
      progress: progress2,
      command: cmd,
      longPress: ctx && ctx.onLongPress && ctx.onLongPress.innertubeCommand || null
    };
  }
  function tileFromVideoRenderer(v) {
    const cmd = v.navigationEndpoint || (v.videoId ? { watchEndpoint: { videoId: v.videoId } } : null);
    return {
      id: v.videoId,
      videoId: v.videoId,
      kind: "video",
      title: textOf(v.title),
      line1: textOf(v.shortBylineText || v.longBylineText || v.ownerText),
      line2: [textOf(v.shortViewCountText || v.viewCountText), textOf(v.publishedTimeText)].filter(Boolean).join(" • "),
      thumb: lastUrl(v.thumbnail && v.thumbnail.thumbnails),
      duration: textOf(v.lengthText),
      progress: 0,
      command: cmd,
      longPress: null
    };
  }
  function reelVideoId(node, depth) {
    if (!node || typeof node !== "object" || depth > 6) return null;
    if (node.reelWatchEndpoint && node.reelWatchEndpoint.videoId) return node.reelWatchEndpoint.videoId;
    for (const k in node) {
      const v = node[k];
      if (v && typeof v === "object") {
        const id = reelVideoId(v, depth + 1);
        if (id) return id;
      }
    }
    return null;
  }
  function normalizeItem(item) {
    if (!item || typeof item !== "object") return null;
    let card = null;
    if (item.tileRenderer) card = tileFromRenderer(item.tileRenderer);
    else if (item.lockupViewModel) card = tileFromLockup(item.lockupViewModel);
    else if (item.gridVideoRenderer) card = tileFromVideoRenderer(item.gridVideoRenderer);
    else if (item.videoRenderer) card = tileFromVideoRenderer(item.videoRenderer);
    else if (item.compactVideoRenderer) card = tileFromVideoRenderer(item.compactVideoRenderer);
    if (card && card.kind === "short") {
      const id = reelVideoId(card.command, 0) || card.videoId || card.id;
      if (id) {
        card.shortCommand = card.command;
        card.command = { watchEndpoint: { videoId: id } };
        card.videoId = id;
      }
    }
    if (!card || !card.command || !card.title) return null;
    if (!card.thumb && card.videoId) card.thumb = "https://i.ytimg.com/vi/" + card.videoId + "/hqdefault.jpg";
    card.raw = item;
    card.key = card.kind + ":" + (card.id || card.title);
    return card;
  }
  function shelfTitle(s) {
    const h2 = s.headerRenderer || s.header;
    const sh = h2 && (h2.shelfHeaderRenderer || h2.sectionHeaderViewModel);
    return textOf(sh && sh.title) || textOf(s.title) || textOf(h2 && h2.title) || textOf(sh && sh.headline) || "";
  }
  function listContinuation(list) {
    const c = list && list.continuations && list.continuations[0];
    return c && (c.nextContinuationData && c.nextContinuationData.continuation || c.reloadContinuationData && c.reloadContinuationData.continuation) || null;
  }
  function rowFrom(title, items, opts) {
    const cards = [];
    const seen = {};
    for (const item of items || []) {
      const c = normalizeItem(item);
      if (!c || seen[c.key]) continue;
      seen[c.key] = 1;
      cards.push(c);
    }
    if (!cards.length) return null;
    return Object.assign({ title: title || "", cards, continuation: null, grid: false }, opts || {});
  }
  function extractPage(resp) {
    const rows = [];
    const tabs = [];
    let continuation = null;
    function walk2(node, depth) {
      if (!node || typeof node !== "object" || depth > 14) return;
      if (Array.isArray(node)) {
        for (const n of node) walk2(n, depth + 1);
        return;
      }
      if (node.shelfRenderer) {
        const s = node.shelfRenderer;
        const c = s.content || {};
        const list = c.horizontalListRenderer || c.gridRenderer || c.verticalListRenderer || c.expandedShelfContentsRenderer;
        const row = rowFrom(shelfTitle(s), list && list.items, {
          continuation: listContinuation(list),
          shorts: s.tvhtml5ShelfRendererType === "TVHTML5_SHELF_RENDERER_TYPE_SHORTS",
          grid: !!c.gridRenderer
        });
        if (row) rows.push(row);
        return;
      }
      if (node.gridRenderer && Array.isArray(node.gridRenderer.items)) {
        const g = node.gridRenderer;
        const head = g.header && (g.header.gridHeaderRenderer || g.header.shelfHeaderRenderer);
        const row = rowFrom(textOf(head && head.title), g.items, { grid: true, continuation: listContinuation(g) });
        if (row) rows.push(row);
        return;
      }
      if (node.horizontalListRenderer && Array.isArray(node.horizontalListRenderer.items)) {
        const row = rowFrom("", node.horizontalListRenderer.items, { continuation: listContinuation(node.horizontalListRenderer) });
        if (row) rows.push(row);
        return;
      }
      if (node.itemSectionRenderer && Array.isArray(node.itemSectionRenderer.contents)) {
        const direct2 = node.itemSectionRenderer.contents.filter((x) => x && (x.videoRenderer || x.tileRenderer || x.lockupViewModel || x.compactVideoRenderer));
        if (direct2.length) {
          const row = rowFrom(textOf(node.itemSectionRenderer.header && node.itemSectionRenderer.header.title), direct2, { grid: true });
          if (row) rows.push(row);
        }
      }
      if (node.tvSecondaryNavSectionRenderer && Array.isArray(node.tvSecondaryNavSectionRenderer.tabs)) {
        for (const t of node.tvSecondaryNavSectionRenderer.tabs) {
          const tr = t && t.tabRenderer;
          if (!tr) continue;
          const thumbs = tr.thumbnail && tr.thumbnail.thumbnails;
          tabs.push({ title: textOf(tr.title), thumb: lastUrl(thumbs), endpoint: tr.endpoint || null, selected: !!tr.selected });
        }
      }
      if (node.sectionListRenderer && !continuation) continuation = listContinuation(node.sectionListRenderer);
      if (node.sectionListContinuation && !continuation) continuation = listContinuation(node.sectionListContinuation);
      for (const k in node) {
        if (k === "frameworkUpdates" || k === "responseContext" || k === "trackingParams") continue;
        const v = node[k];
        if (v && typeof v === "object") walk2(v, depth + 1);
      }
    }
    walk2(resp, 0);
    return { rows, tabs, continuation };
  }
  function extractRowContinuation(resp) {
    const cc = resp && resp.continuationContents;
    const list = cc && (cc.horizontalListContinuation || cc.gridContinuation);
    if (!list) return { cards: [], continuation: null };
    const row = rowFrom("", list.items);
    return { cards: row ? row.cards : [], continuation: listContinuation(list) };
  }
  function bigThumb(card) {
    if (card && card.videoId) return "https://i.ytimg.com/vi/" + card.videoId + "/maxresdefault.jpg";
    return card ? card.thumb : null;
  }
  function fallbackThumb(card) {
    if (card && card.videoId) return "https://i.ytimg.com/vi/" + card.videoId + "/hqdefault.jpg";
    return card ? card.thumb : null;
  }

  // userscript/src/ui/scope.js
  function openScope(root, opts) {
    root.setAttribute("data-scope-root", "");
    const scope = {
      name: opts.name,
      root,
      onKey(key, ev) {
        if (opts.onKey && opts.onKey(key, ev)) return;
        const cur = currentFocus(root);
        if (key === "up" || key === "down" || key === "left" || key === "right") {
          let list = focusables(root);
          if (opts.filter) list = opts.filter(list, key, cur);
          if (!cur) {
            focusFirst();
            return;
          }
          const next2 = opts.pick ? opts.pick(key, cur, list) : nearest(cur, list, key);
          if (next2) {
            if (opts.onMove && opts.onMove(key, cur, next2) === false) return;
            setFocus(root, next2);
          } else if (opts.onEdge) opts.onEdge(key, cur);
          return;
        }
        if (key === "ok") {
          if (cur) activate(cur);
          return;
        }
        if (key === "longok") {
          if (cur && !longActivate(cur)) activate(cur);
          return;
        }
        if (key === "back") {
          if (opts.onBack) opts.onBack();
        }
      }
    };
    function focusFirst() {
      const list = focusables(root);
      const pref = root.querySelector(".lt-f.lt-default");
      setFocus(root, pref && list.indexOf(pref) >= 0 ? pref : list[0] || null);
    }
    const close = pushScope(scope);
    return {
      scope,
      close,
      focus: (el) => setFocus(root, el),
      focusFirst,
      current: () => currentFocus(root)
    };
  }

  // userscript/src/ui/menu.js
  var BUILTIN = [
    { id: "settings", label: "Settings", icon: "settings", iconOnly: true, action: "settings" },
    { id: "search", label: "Search", icon: "search", iconOnly: true, action: "search" },
    { id: "home", label: "Home", icon: "home", page: { browseId: "default" } },
    { id: "subs", label: "Subscriptions", icon: "subscriptions", page: { browseId: "FEsubscriptions" } },
    // Every new video from your subscriptions in one grid, newest first (see home.js newestRow).
    { id: "newest", label: "Newest uploads", icon: "cat_sparkle", page: { browseId: "FEsubscriptions", newest: true }, after: "subs" },
    { id: "library", label: "Library", icon: "library", page: { browseId: "FEmy_youtube" } },
    { id: "history", label: "History", icon: "history", page: { browseId: "FEhistory" }, hiddenByDefault: true },
    { id: "classic", label: "Classic YouTube", icon: "youtube", action: "classic", iconOnly: true }
  ];
  var BUILTIN_BROWSE = { default: 1, FEsubscriptions: 1, FEmy_youtube: 1, FEhistory: 1, FEwhat_to_watch: 1 };
  var ICON_FROM_YT = {
    TAB_HOME: "home",
    WHAT_TO_WATCH: "home",
    SUBSCRIPTIONS: "subscriptions",
    TAB_SUBSCRIPTIONS: "subscriptions",
    TAB_LIBRARY: "library",
    LIBRARY: "library",
    YOUTUBE_MUSIC: "cat_music",
    MUSIC: "cat_music",
    GAMING: "cat_ball",
    NEWS: "cat_globe",
    TROPHY: "cat_crown",
    SPORTS: "cat_crown",
    TAB_SHORTS: "cat_reel",
    SHORTS: "cat_reel",
    LIVE: "cat_tv_retro",
    FIRE: "trending",
    TRENDING: "trending",
    LEARNING: "cat_book",
    FASHION: "cat_sparkle",
    PODCAST: "cat_mic",
    MOVIES: "movie"
  };
  var ICON_CHOICES = [
    "home",
    "subscriptions",
    "library",
    "history",
    "movie",
    "tv",
    "favorite",
    "star",
    "event",
    "trending",
    "playlist",
    "youtube",
    "download",
    "account",
    "search",
    "settings",
    "cat_music",
    "cat_ball",
    "cat_globe",
    "cat_crown",
    "cat_reel",
    "cat_tv_retro",
    "cat_book",
    "cat_sparkle",
    "cat_mic",
    "cat_popcorn",
    "cat_rocket",
    "cat_heart",
    "cat_ghost",
    "cat_smile",
    "cat_ticket",
    "cat_camera",
    "cat_photo",
    "cat_palette",
    "cat_leaf",
    "cat_tree",
    "cat_flag",
    "cat_bolt",
    "cat_balloon",
    "cat_stack",
    "cat_uhd",
    "cat_play_box"
  ];
  function allItems() {
    const items = BUILTIN.filter((b) => b.action !== "classic" || get("youtubeScreens")).map((b) => Object.assign({}, b));
    const seen = {};
    for (const g of guideEntries()) {
      const ep = g.endpoint || {};
      if (ep.browseEndpoint) {
        const id = ep.browseEndpoint.browseId;
        if (!id || BUILTIN_BROWSE[id] || seen[id]) continue;
        if (/^UC/.test(id) || g.thumbnail) continue;
        seen[id] = 1;
        items.push({
          id: "g:" + id,
          label: g.title,
          icon: ICON_FROM_YT[g.iconType] || "cat_play_box",
          page: { browseId: id, params: ep.browseEndpoint.params || null },
          guide: true,
          // YouTube's extra pages start hidden; "Show hidden items" brings them in.
          hiddenByDefault: true
        });
      } else if (g.key === "settings" || /SETTINGS/.test(g.key)) {
        if (seen.ytsettings) continue;
        seen.ytsettings = 1;
        items.push({ id: "ytsettings", label: "YouTube settings", icon: "tune", action: "handoff", endpoint: ep, iconOnly: false, hiddenByDefault: true, guide: true });
      }
    }
    return items;
  }
  function menuItems() {
    const saved = get("menu") || [];
    const items = allItems();
    const byId2 = {};
    for (const it of items) byId2[it.id] = it;
    const out = [];
    const used = {};
    for (const s of saved) {
      const it = byId2[s.id];
      if (!it || used[s.id]) continue;
      used[s.id] = 1;
      out.push(Object.assign({}, it, {
        label: s.label || it.label,
        defaultLabel: it.label,
        defaultIcon: it.icon,
        defaultIconOnly: !!it.iconOnly,
        icon: s.icon || it.icon,
        hidden: s.hidden !== void 0 ? s.hidden : !!it.hiddenByDefault,
        iconOnly: s.iconOnly !== void 0 ? s.iconOnly : !!it.iconOnly
      }));
    }
    for (const it of items) {
      if (used[it.id]) continue;
      const item = Object.assign({}, it, { defaultLabel: it.label, defaultIcon: it.icon, defaultIconOnly: !!it.iconOnly, hidden: !!it.hiddenByDefault, iconOnly: !!it.iconOnly });
      const at = saved.length && it.after ? out.findIndex((m) => m.id === it.after) : -1;
      if (at >= 0) out.splice(at + 1, 0, item);
      else out.push(item);
    }
    return out;
  }
  function visibleItems() {
    return menuItems().filter((m) => !m.hidden);
  }
  function saveItems(items) {
    const known = {};
    for (const m of items) known[m.id] = 1;
    const keep = (get("menu") || []).filter((s) => !known[s.id]);
    set(
      "menu",
      items.map((m) => {
        const s = { id: m.id, hidden: !!m.hidden };
        if (m.label && m.label !== m.defaultLabel) s.label = m.label;
        if (m.icon && m.icon !== m.defaultIcon) s.icon = m.icon;
        if (!!m.iconOnly !== !!m.defaultIconOnly) s.iconOnly = !!m.iconOnly;
        return s;
      }).concat(keep)
    );
  }
  function updateItem(id, change) {
    const items = menuItems();
    const it = items.find((m) => m.id === id);
    if (!it) return;
    Object.assign(it, change);
    saveItems(items);
  }
  function moveItem(id, dir) {
    const items = menuItems();
    const visible = items.filter((m) => !m.hidden);
    const vi = visible.findIndex((m) => m.id === id);
    const target = visible[vi + dir];
    if (vi < 0 || !target) return false;
    const a = items.findIndex((m) => m.id === id);
    const b = items.findIndex((m) => m.id === target.id);
    const tmp = items[a];
    items[a] = items[b];
    items[b] = tmp;
    saveItems(items);
    return true;
  }
  function resetMenu() {
    set("menu", []);
  }

  // userscript/src/ui/dialog.js
  function openDialog(opts) {
    const box = h("div", { class: "lt-dialog" + (opts.wide ? " lt-dialog-wide" : "") + (opts.cls ? " " + opts.cls : "") });
    const backdrop = h("div", { class: "lt-backdrop" }, box);
    let closed = false;
    let sc = null;
    function close(result) {
      if (closed) return;
      closed = true;
      if (sc) sc.close();
      backdrop.classList.remove("lt-in");
      setTimeout(() => remove(backdrop), 180);
      if (opts.onClose) opts.onClose(result);
    }
    if (opts.title) box.appendChild(h("div", { class: "lt-dialog-title" }, opts.icon ? icon(opts.icon) : null, h("span", null, opts.title)));
    if (opts.subtitle) box.appendChild(h("div", { class: "lt-dialog-sub" }, opts.subtitle));
    if (opts.body) box.appendChild(h("div", { class: "lt-dialog-body" }, opts.body));
    const list = h("div", { class: "lt-dialog-list lt-scrolly" });
    function renderItems(items2) {
      clear(list);
      (items2 || []).forEach((it, i) => {
        const row = h(
          "div",
          { class: "lt-f lt-item" + (it.selected ? " lt-selected" : "") + (it.danger ? " lt-danger" : "") + (it.disabled ? " lt-disabled" : "") },
          it.icon ? icon(it.icon, "lt-item-icon") : null,
          h("div", { class: "lt-item-text" }, h("div", { class: "lt-item-label" }, it.label), it.hint ? h("div", { class: "lt-item-hint" }, it.hint) : null),
          it.right ? h("div", { class: "lt-item-right" }, it.right) : null,
          it.selected ? icon("check", "lt-item-check") : null
        );
        onActivate(row, () => {
          if (it.disabled) return;
          if (it.onSelect) it.onSelect(close, row);
          if (!it.keep) close(it.value !== void 0 ? it.value : i);
        });
        list.appendChild(row);
      });
    }
    if (opts.items) {
      renderItems(opts.items);
      box.appendChild(list);
    }
    if (opts.buttons) {
      const bar = h("div", { class: "lt-dialog-buttons" });
      for (const b of opts.buttons) {
        const btn = h("div", { class: "lt-f lt-btn" + (b.primary ? " lt-btn-primary lt-default" : "") }, b.icon ? icon(b.icon) : null, h("span", null, b.label));
        onActivate(btn, () => {
          if (b.onSelect) b.onSelect(close, btn);
          if (!b.keep) close(b.value);
        });
        bar.appendChild(btn);
      }
      box.appendChild(bar);
    }
    layer("dialog").appendChild(backdrop);
    setTimeout(() => backdrop.classList.add("lt-in"), 10);
    sc = openScope(box, {
      name: "dialog",
      onBack: () => close(null),
      onKey: opts.onKey
    });
    const items = box.querySelectorAll(".lt-item");
    const start = typeof opts.focusIndex === "number" ? items[opts.focusIndex] : box.querySelector(".lt-item.lt-selected") || null;
    if (start) sc.focus(start);
    else sc.focusFirst();
    return {
      close,
      el: box,
      setItems(items2, focusIndex) {
        renderItems(items2);
        const rows = list.querySelectorAll(".lt-item");
        if (typeof focusIndex === "number" && rows[focusIndex]) sc.focus(rows[Math.min(focusIndex, rows.length - 1)]);
        else sc.focusFirst();
      },
      focus: (el) => setFocus(box, el)
    };
  }
  function confirm(title, message2, okLabel, onOk, opts) {
    return openDialog({
      title,
      subtitle: message2,
      icon: opts && opts.icon,
      buttons: [
        { label: okLabel || "OK", primary: true, onSelect: () => onOk && onOk() },
        { label: opts && opts.cancelLabel || "Cancel" }
      ]
    });
  }
  function message(title, text, opts) {
    return openDialog({ title, subtitle: text, icon: opts && opts.icon, buttons: [{ label: "OK", primary: true }] });
  }
  function progress(title, text, onCancel) {
    const bar = h("div", { class: "lt-progress" }, h("div", { class: "lt-progress-fill" }));
    const label = h("div", { class: "lt-progress-label" }, text || "");
    const d = openDialog({
      title,
      body: h("div", null, label, bar),
      buttons: onCancel ? [{ label: "Cancel", onSelect: () => onCancel() }] : [{ label: "Hide", primary: true }]
    });
    return {
      set(percent, t) {
        bar.firstChild.style.width = Math.max(0, Math.min(100, percent)) + "%";
        bar.classList.toggle("lt-progress-busy", percent < 0);
        if (t !== void 0) label.textContent = t;
      },
      close: d.close
    };
  }
  function prompt(title, value, onDone, opts) {
    const input = h("input", { class: "lt-input", type: "text", value: value || "", spellcheck: "false", autocomplete: "off" });
    const field = h("div", { class: "lt-f lt-field" }, input);
    onActivate(field, () => {
      input.focus();
      try {
        input.setSelectionRange(input.value.length, input.value.length);
      } catch (e) {
      }
    });
    input.addEventListener("keydown", (ev) => {
      if (ev.keyCode === 13) {
        ev.preventDefault();
        input.blur();
        finish();
      }
    });
    let d = null;
    const finish = () => {
      const v = input.value.trim();
      d.close();
      onDone(v);
    };
    d = openDialog({
      title,
      subtitle: opts && opts.hint || "Press OK to type with the remote or on-screen keyboard.",
      body: field,
      buttons: [
        { label: "Save", primary: true, keep: true, onSelect: finish },
        opts && opts.resetLabel ? { label: opts.resetLabel, onSelect: () => onDone("") } : null,
        { label: "Cancel", onSelect: () => input.blur() }
      ].filter(Boolean),
      onClose: () => input.blur()
    });
    d.focus(field);
    return d;
  }

  // userscript/src/ui/rows.js
  var MAX_KNOWN = 40;
  var own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  var SECTIONS = [
    { id: "recent", title: "Newest uploads", hint: "The newest videos from the channels you subscribe to, newest first", browseId: "FEsubscriptions", account: true, on: true },
    { id: "recommended", title: "Recommended", hint: "YouTube’s picks for you", on: true },
    { id: "shorts", title: "Shorts", hint: "Shorts from your YouTube Home", on: true },
    { id: "live", title: "Live", hint: "Live streams from your YouTube Home", on: false },
    { id: "later", title: "Watch later", hint: "Your Watch later list", browseId: "VLWL", fallback: { browseId: "FEmy_youtube", match: /later/i }, account: true, on: false },
    { id: "history", title: "Recently watched", hint: "What you watched last", browseId: "FEhistory", account: true, on: false }
  ];
  function sectionOf(title) {
    for (const s of SECTIONS) if (s.title === title) return s;
    return null;
  }
  function homeRowShown(title) {
    const t = title || "";
    const choice = get("rowChoice") || {};
    const s = sectionOf(t);
    if (s) return own(choice, t) ? !!choice[t] : s.on;
    if (!get("youtubeRows")) return false;
    if (own(choice, t)) return !!choice[t];
    if (t && (get("hiddenRows") || []).indexOf(t) >= 0) return false;
    return get("newRows") !== false;
  }
  function wantedSections() {
    return SECTIONS.filter((s) => homeRowShown(s.title));
  }
  function rememberHomeRows(titles) {
    const known = (get("knownHomeRows") || []).slice();
    let changed = false;
    for (const t of titles) {
      if (!t || known.indexOf(t) >= 0 || sectionOf(t)) continue;
      known.push(t);
      changed = true;
    }
    if (changed) set("knownHomeRows", known.slice(-MAX_KNOWN));
  }
  function setHomeRow(title, shown2) {
    const choice = Object.assign({}, get("rowChoice") || {});
    choice[title || ""] = !!shown2;
    set("rowChoice", choice);
    if (shown2) set("hiddenRows", (get("hiddenRows") || []).filter((x) => x !== title));
  }
  function openRowChooser(current2, onClose) {
    const fromYouTube = [];
    for (const t of (current2 || []).concat(get("knownHomeRows") || [])) if (t && !sectionOf(t) && fromYouTube.indexOf(t) < 0) fromYouTube.push(t);
    let d = null;
    const toggle = (t) => ({
      label: t,
      hint: sectionOf(t) ? sectionOf(t).hint : void 0,
      selected: homeRowShown(t),
      keep: true,
      onSelect: () => {
        setHomeRow(t, !homeRowShown(t));
        redraw();
      }
    });
    const items = () => {
      const list = SECTIONS.map((s) => toggle(s.title));
      const yt = !!get("youtubeRows");
      list.push({
        label: "YouTube’s own rows too",
        hint: yt ? "Shown below Loltube’s sections. Tick the ones you want." : "Off: Home keeps only the sections above",
        icon: yt ? "show" : "hide",
        keep: true,
        onSelect: () => {
          set("youtubeRows", !yt);
          redraw();
        }
      });
      if (yt) {
        for (const t of fromYouTube) list.push(toggle(t));
        list.push({
          label: "Rows YouTube adds later",
          hint: get("newRows") !== false ? "Shown. Switch off to keep only the rows ticked above." : "Hidden: only the rows ticked above",
          icon: get("newRows") !== false ? "show" : "hide",
          keep: true,
          onSelect: () => {
            set("newRows", get("newRows") === false);
            redraw();
          }
        });
      }
      list.push({
        label: "Start over",
        icon: "reset",
        hint: "Newest uploads, Recommended and Shorts, in that order",
        keep: true,
        onSelect: () => {
          set("rowChoice", {});
          set("youtubeRows", false);
          set("newRows", true);
          set("hiddenRows", []);
          set("rowOrder", []);
          redraw();
        }
      });
      return list;
    };
    function redraw() {
      const cur = d.el.querySelector(".lt-item.lt-focus");
      const all2 = Array.prototype.slice.call(d.el.querySelectorAll(".lt-item"));
      d.setItems(items(), Math.max(0, all2.indexOf(cur)));
    }
    d = openDialog({
      title: "Rows on Home",
      icon: "home",
      subtitle: "OK shows or hides a row. Hold OK on a card on Home to move its row up or down.",
      items: items(),
      wide: true,
      onClose
    });
    return d;
  }

  // userscript/src/ui/home.js
  var PAGE_TTL = 5 * 60 * 1e3;
  function createHome(ctl2) {
    const app2 = h("div", { class: "lt-app" });
    const bgArt = h("canvas", { class: "lt-bg-art", width: 32, height: 18 });
    const bgCtx = bgArt.getContext ? bgArt.getContext("2d") : null;
    let bgSrc = null;
    const bg = h("div", { class: "lt-bg" }, bgArt, h("div", { class: "lt-bg-shade" }));
    const nav = h("div", { class: "lt-nav" });
    const scroll = h("div", { class: "lt-scroll" });
    const main = h("div", { class: "lt-main" }, scroll);
    const frame = h("div", { class: "lt-frame" }, nav, main);
    app2.appendChild(bg);
    app2.appendChild(frame);
    layer("home").appendChild(app2);
    const pages = {};
    let currentId = "home";
    let visible = false;
    let sc = null;
    let heroIndex = 0;
    let heroTimer = null;
    let heroCards = [];
    let lastContentFocus = null;
    let scrollY = 0;
    const rowFocus = {};
    const history = [];
    let pendingContentFocus = false;
    let pvBox = null;
    let pvRowKey = null;
    let pvBar = null;
    let pvLeft = null;
    function renderNav() {
      const before = nav.querySelector(".lt-focus");
      const focusedId = before && before.getAttribute("data-id");
      clear(nav);
      const pos = get("menuPosition");
      app2.classList.toggle("lt-menu-left", pos === "left");
      app2.classList.toggle("lt-menu-top", pos !== "left");
      app2.classList.toggle("lt-no-labels", !get("menuLabels"));
      const logoConf = widgetConf("logo");
      if (!logoConf.hidden && (logoConf.x == null || logoConf.y == null)) nav.appendChild(logoEl("lt-nav-logo"));
      const items = h("div", { class: "lt-nav-items" });
      for (const m of visibleItems()) {
        const el = h(
          "div",
          { class: "lt-f lt-nav-item" + (m.iconOnly ? " lt-icon-only" : "") + (m.id === currentId ? " lt-current" : ""), data: { id: m.id } },
          icon(m.icon, "lt-nav-icon"),
          h("span", { class: "lt-nav-label" }, m.label)
        );
        onActivate(
          el,
          () => ctl2.menuSelect(m),
          () => ctl2.menuEdit(m, el)
        );
        items.appendChild(el);
      }
      nav.appendChild(items);
      items.classList.add("lt-scrollx");
      if (focusedId) {
        const again = navItemEl(focusedId) || navItemEl(currentId);
        if (again) setFocus(app2, again);
      }
      const end = h("div", { class: "lt-nav-end" });
      const clockConf = widgetConf("clock");
      if (get("clock") && !clockConf.hidden && (clockConf.x == null || clockConf.y == null)) end.appendChild(clockEl("lt-nav-clock"));
      if (get("navAvatar")) {
        const a = account();
        const pic = a && a.photo ? h("img", { class: "lt-nav-avatar-img", src: a.photo, alt: "" }) : a && a.name ? h("span", { class: "lt-nav-avatar-letter" }, a.name.trim().charAt(0).toUpperCase()) : icon("account");
        const av = h("div", { class: "lt-f lt-nav-avatar" + (signedIn() ? " lt-signed-in" : ""), data: { id: "account" } }, pic);
        onActivate(av, () => ctl2.account());
        end.appendChild(av);
      }
      nav.appendChild(end);
      const oldFloat = app2.querySelector(".lt-float-logo");
      if (oldFloat) oldFloat.remove();
      if (!logoConf.hidden && logoConf.x != null && logoConf.y != null) {
        const fl = logoEl("lt-float lt-float-logo");
        fl.style.left = logoConf.x + "%";
        fl.style.top = logoConf.y + "%";
        fl.style.transform = "translate(-50%,-50%) scale(" + logoConf.scale / 100 + ")";
        app2.appendChild(fl);
      }
      updateFloating({ homeVisible: visible });
      fitNav();
    }
    function fitNav() {
      const items = nav.querySelector(".lt-nav-items");
      if (!items || get("menuPosition") === "left") return;
      items.classList.remove("lt-nav-tight");
      if (items.scrollWidth > items.clientWidth + 2) items.classList.add("lt-nav-tight");
    }
    function navItemEl(id) {
      return nav.querySelector('.lt-nav-item[data-id="' + id + '"]');
    }
    function cardEl(card, rowIndex, cardIndex) {
      const isChannel = card.kind === "channel";
      const thumb = h("div", { class: "lt-thumb" });
      thumb.appendChild(img(isChannel ? card.thumb : card.thumb || fallbackThumb(card), fallbackThumb(card), "lt-thumb-img"));
      if (!isChannel) {
        thumb.appendChild(h("div", { class: "lt-thumb-shade" }));
        if (card.duration && get("cardDuration")) thumb.appendChild(h("div", { class: "lt-dur" + (card.kind === "live" ? " lt-live" : "") }, card.kind === "live" ? "LIVE" : card.duration));
        if (card.progress > 0 && get("cardProgress")) thumb.appendChild(h("div", { class: "lt-prog" }, h("div", { style: { width: Math.min(100, card.progress) + "%" } })));
      }
      const titleEl = h("div", { class: "lt-card-title" }, card.title);
      const meta = h(
        "div",
        { class: "lt-card-meta" },
        get("cardChannel") && card.line1 && !isChannel ? h("div", { class: "lt-card-label" }, card.line1) : null,
        get("cardTitles") ? titleEl : null,
        get("cardChannel") && card.line2 ? h("div", { class: "lt-card-sub" }, card.line2) : null
      );
      const el = h("div", { class: "lt-f lt-card lt-card-" + card.kind, data: { row: rowIndex, index: cardIndex } }, thumb, meta);
      el.__card = card;
      onActivate(
        el,
        () => ctl2.openCard(card),
        () => ctl2.cardMenu(card, el)
      );
      if (get("deArrow") && card.videoId && (card.kind === "video" || card.kind === "live")) {
        branding(card.videoId).then((b) => {
          if (!b) return;
          if (b.title) {
            titleEl.textContent = b.title;
            card.title = b.title;
          }
          if (b.thumb && get("deArrowThumbs")) {
            const i = el.querySelector(".lt-thumb-img");
            if (i) i.src = b.thumb;
          }
        });
      }
      return el;
    }
    let heroEl = null;
    function renderHero(rows) {
      heroCards = [];
      const src = rows.filter((r) => r.section === "recommended").concat(rows.filter((r) => r.section !== "recommended"));
      for (const r of src) {
        for (const c of r.cards) {
          if ((c.kind === "video" || c.kind === "live") && c.videoId && heroCards.length < get("heroCount")) heroCards.push(c);
        }
        if (heroCards.length >= get("heroCount")) break;
      }
      if (!heroCards.length) return null;
      heroIndex = heroIndex % heroCards.length;
      heroEl = h("div", { class: "lt-hero", data: { row: -1 } });
      fillHero();
      return heroEl;
    }
    function fillHero() {
      if (!heroEl) return;
      const focused = heroEl.querySelector(".lt-focus");
      const focusRole = focused && focused.getAttribute("data-role");
      clear(heroEl);
      const c = heroCards[heroIndex];
      if (!c) return;
      const art = img(bigThumb(c), fallbackThumb(c), "lt-hero-art");
      const play2 = h("div", { class: "lt-f lt-btn lt-btn-primary lt-hero-play", data: { role: "play" } }, icon("play"), h("span", null, c.progress > 0 ? "Resume" : "Play"));
      onActivate(play2, () => ctl2.openCard(c), () => ctl2.cardMenu(c, play2));
      const buttons = h("div", { class: "lt-hero-buttons" }, play2);
      if (c.progress > 0) {
        const again = h("div", { class: "lt-f lt-btn lt-hero-btn", data: { role: "again" } }, icon("replay"), h("span", null, "Start over"));
        onActivate(again, () => ctl2.openCard(c, { fromStart: true }));
        buttons.appendChild(again);
      }
      const more = h("div", { class: "lt-f lt-btn lt-hero-btn", data: { role: "more" } }, icon("info"), h("span", null, "More"));
      onActivate(more, () => ctl2.cardMenu(c, more));
      buttons.appendChild(more);
      const prev = h("div", { class: "lt-f lt-hero-arrow lt-hero-prev", data: { role: "prev" } }, icon("chevronLeft"));
      const next2 = h("div", { class: "lt-f lt-hero-arrow lt-hero-next", data: { role: "next" } }, icon("chevronRight"));
      onActivate(prev, () => stepHero(-1));
      onActivate(next2, () => stepHero(1));
      const dots = h("div", { class: "lt-hero-dots" }, heroCards.map((_, i) => h("span", { class: i === heroIndex ? "lt-on" : "" })));
      const label = c.kind === "live" ? "LIVE" : (c.line1 || "VIDEO").toUpperCase();
      heroEl.appendChild(art);
      heroEl.appendChild(h("div", { class: "lt-hero-scrim" }));
      heroEl.appendChild(
        h(
          "div",
          { class: "lt-hero-text" },
          h("div", { class: "lt-hero-label" }, label),
          h("div", { class: "lt-hero-title" }, c.title),
          h("div", { class: "lt-hero-meta" }, [c.line2, c.duration && c.kind !== "live" ? c.duration : null].filter(Boolean).join("  •  ")),
          buttons
        )
      );
      if (c.progress > 0) heroEl.appendChild(h("div", { class: "lt-hero-badge" }, Math.round(c.progress) + "% watched"));
      heroEl.appendChild(prev);
      heroEl.appendChild(next2);
      heroEl.appendChild(dots);
      if (focusRole && sc) {
        const again = heroEl.querySelector('[data-role="' + focusRole + '"]') || play2;
        setFocus(app2, again);
      }
      setBackground(c);
    }
    function stepHero(d) {
      if (!heroCards.length) return;
      heroIndex = (heroIndex + d + heroCards.length) % heroCards.length;
      fillHero();
      restartHeroTimer();
      const f = currentFocus(app2);
      if (ctl2.cardFocused && f && heroEl && heroEl.contains(f)) ctl2.cardFocused(heroCards[heroIndex]);
    }
    function restartHeroTimer() {
      clearInterval(heroTimer);
      const s = Number(get("heroSeconds")) || 0;
      if (!s || !visible) return;
      heroTimer = setInterval(() => {
        if (app2.classList.contains("lt-pv-on")) return;
        const f = currentFocus(app2);
        if (f && heroEl && heroEl.contains(f) && f.getAttribute("data-role") !== "play") return;
        stepHero(1);
      }, s * 1e3);
    }
    let bgTimer = null;
    function setBackground(card) {
      if (!get("glow")) {
        bgSrc = null;
        bgArt.classList.remove("lt-on");
        return;
      }
      clearTimeout(bgTimer);
      bgTimer = setTimeout(() => {
        const src = card && card.videoId ? "https://i.ytimg.com/vi/" + card.videoId + "/mqdefault.jpg" : card && card.thumb;
        if (!src || src === bgSrc || !bgCtx) return;
        bgSrc = src;
        const im = new Image();
        im.onload = () => {
          if (bgSrc !== src) return;
          try {
            bgCtx.clearRect(0, 0, 32, 18);
            bgCtx.drawImage(im, 0, 0, 32, 18);
            bgArt.classList.add("lt-on");
          } catch (e) {
            bgArt.classList.remove("lt-on");
          }
        };
        im.src = src;
      }, 260);
    }
    function pageTitle(id) {
      const m = visibleItems().find((x) => x.id === id);
      return m && m.label || pages[id] && pages[id].title || "";
    }
    function findCard(card) {
      const all2 = scroll.querySelectorAll(".lt-card.lt-f");
      for (const el of all2) if (el.__card && el.__card.key === card.key) return el;
      return null;
    }
    function columns() {
      const m = getMetrics();
      const cardW = 440 * (get("cardScale") / 100) * (m.compact ? 0.82 : 1);
      const avail = m.width - (get("menuPosition") === "left" && !m.compact ? 360 : 0) - 120;
      return Math.max(1, Math.floor((avail + 28) / (cardW + 28)));
    }
    function visibleRows(page) {
      const hidden = get("hiddenRows") || [];
      const order = get("rowOrder") || [];
      let rows = page.rows.filter((r) => !(r.title && hidden.indexOf(r.title) >= 0));
      if (currentId === "home") rows = rows.filter((r) => r.section || homeRowShown(r.title));
      if (get("hideShorts")) rows = rows.filter((r) => !r.shorts);
      if (order.length) {
        const rank = (r) => {
          const i = order.indexOf(r.title);
          return i < 0 ? r.section === "recent" ? -1 : 1e3 : i;
        };
        rows = rows.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i).map((x) => x.r);
      }
      const out = [];
      const cols = columns();
      for (const r of rows) {
        if (!r.grid || r.cards.length <= cols) {
          out.push(r);
          continue;
        }
        for (let i = 0; i < r.cards.length; i += cols) {
          out.push({ title: i === 0 ? r.title : "", cards: r.cards.slice(i, i + cols), grid: true, part: i > 0, source: r });
        }
      }
      return out;
    }
    let renderedKey = null;
    function renderPage() {
      const pg = pages[currentId];
      renderedKey = currentId + ":" + (pg ? pg.status + ":" + pg.loadedAt : "none");
      clear(scroll);
      scrollY = 0;
      scroll.style.transform = "translateY(0px)";
      heroEl = null;
      const page = pages[currentId];
      app2.setAttribute("data-page", currentId);
      if (currentId !== "home") scroll.appendChild(h("div", { class: "lt-pagehead" }, pageTitle(currentId)));
      if (!page || page.status === "loading") {
        scroll.appendChild(skeleton());
        return;
      }
      if (page.status === "error" || !page.rows.length) {
        scroll.appendChild(statusBox(page));
        return;
      }
      const rows = visibleRows(page);
      if (currentId === "home" && get("hero")) {
        const he = renderHero(rows);
        if (he) scroll.appendChild(he);
      }
      if (page.tabs && page.tabs.length > 1 && currentId !== "home") scroll.appendChild(tabsRow(page.tabs));
      rows.forEach((r, ri) => scroll.appendChild(rowEl(r, ri)));
      if (page.continuation) scroll.appendChild(h("div", { class: "lt-more" }, h("div", { class: "lt-spinner" })));
      restartHeroTimer();
    }
    function whyText(why) {
      why = why || {};
      const d = why.direct || {};
      let reason;
      if (d.error === "signin-expired") reason = "Your sign-in ran out and could not be renewed. Sign in again.";
      else if (why.signedIn === "no" && d.signedIn === "no") reason = "YouTube answered as if you were signed out. Sign in again.";
      else if (why.error && d.error) reason = "YouTube did not answer (" + why.error + ").";
      else reason = "YouTube sent no videos from your subscriptions.";
      const details = [
        "page: " + (why.signedIn || "?") + (why.shapes ? " · " + why.shapes : "") + (why.error ? " · " + why.error : ""),
        "direct: " + (d.signedIn || "?") + (d.shapes ? " · " + d.shapes : "") + (d.error ? " · " + d.error : "")
      ].join("\n");
      return { reason, details };
    }
    function problemCardEl(r, ri) {
      const p = r.problem;
      const el = h(
        "div",
        { class: "lt-f lt-card lt-card-refresh lt-card-signin lt-card-problem", data: { row: ri, index: 0 } },
        h("div", { class: "lt-thumb lt-refresh-box" }, icon("info", "lt-refresh-icon"), h("div", { class: "lt-refresh-label" }, "Couldn’t load"), h("div", { class: "lt-refresh-sub" }, p.reason))
      );
      onActivate(
        el,
        () => openDialog({
          title: "Newest uploads",
          subtitle: p.reason,
          icon: "info",
          body: h("div", { class: "lt-jf-status" }, p.details),
          items: [
            { label: "Try again", icon: "refresh", onSelect: () => refreshRow(r, el) },
            { label: "Sign in again", icon: "account", hint: "With a new code on your phone", onSelect: () => ctl2.signIn() }
          ],
          wide: true
        })
      );
      return el;
    }
    function signInCardEl(ri) {
      const el = h(
        "div",
        { class: "lt-f lt-card lt-card-refresh lt-card-signin", data: { row: ri, index: 0 } },
        h("div", { class: "lt-thumb lt-refresh-box" }, icon("account", "lt-refresh-icon"), h("div", { class: "lt-refresh-label" }, "Sign in"), h("div", { class: "lt-refresh-sub" }, "New videos from your subscriptions"))
      );
      onActivate(el, () => ctl2.signIn());
      return el;
    }
    function refreshEl(r, ri) {
      const el = h(
        "div",
        { class: "lt-f lt-card lt-card-refresh", data: { row: ri, index: r.cards.length } },
        h(
          "div",
          { class: "lt-thumb lt-refresh-box" },
          icon("refresh", "lt-refresh-icon"),
          h("div", { class: "lt-refresh-label" }, "Refresh"),
          h("div", { class: "lt-refresh-sub" }, "New videos, from the start")
        )
      );
      onActivate(el, () => refreshRow(r, el));
      return el;
    }
    function refreshRow(r, el) {
      if (el.classList.contains("lt-loading")) return;
      el.classList.add("lt-loading");
      pendingRowFocus = { title: (r.source ? r.source.title : r.title) || "" };
      load4(currentId, true, true);
    }
    function rowEl(r, ri) {
      const track = h("div", { class: "lt-track" });
      r.cards.forEach((c, ci) => track.appendChild(cardEl(c, ri, ci)));
      if (r.signIn) track.appendChild(signInCardEl(ri));
      if (r.problem) track.appendChild(problemCardEl(r, ri));
      const isLastPart = !r.grid || !r.source || r.source.cards.indexOf(r.cards[r.cards.length - 1]) === r.source.cards.length - 1;
      if (get("rowRefresh") && ri !== "tabs" && isLastPart && r.cards.length && r.cards[0].kind !== "channel") track.appendChild(refreshEl(r, ri));
      const wrap = h("div", { class: "lt-track-wrap" }, track);
      dragScroll(wrap, track, "x");
      const row = h(
        "div",
        { class: "lt-row" + (r.grid ? " lt-row-grid" : "") + (r.part ? " lt-row-part" : "") + (r.cards[0] && r.cards[0].kind === "channel" ? " lt-row-channels" : ""), data: { row: ri } },
        r.title ? h("div", { class: "lt-row-title" }, h("span", null, r.title), h("span", { class: "lt-row-chev" }, "›")) : null,
        wrap
      );
      row.__row = r;
      track.__x = 0;
      return row;
    }
    function tabsRow(tabs) {
      const cards = tabs.filter((t) => t.endpoint && t.endpoint.browseEndpoint).map((t) => ({ key: "tab:" + t.title, kind: "channel", title: t.title, thumb: t.thumb, command: t.endpoint, line1: "", line2: "" }));
      if (!cards.length) return h("div");
      return rowEl({ title: "Channels", cards }, "tabs");
    }
    function skeleton() {
      const box = h("div", { class: "lt-skeleton" });
      if (currentId === "home" && get("hero")) box.appendChild(h("div", { class: "lt-hero lt-shimmer" }));
      for (let r = 0; r < 2; r++) {
        const track = h("div", { class: "lt-track" });
        for (let i = 0; i < 5; i++) track.appendChild(h("div", { class: "lt-card lt-shimmer" }, h("div", { class: "lt-thumb" })));
        box.appendChild(h("div", { class: "lt-row" }, h("div", { class: "lt-row-title lt-shimmer-text" }), h("div", { class: "lt-track-wrap" }, track)));
      }
      return box;
    }
    function statusBox(page) {
      const retry = h("div", { class: "lt-f lt-btn lt-btn-primary lt-default" }, icon("refresh"), h("span", null, "Try again"));
      onActivate(retry, () => load4(currentId, true));
      const signedOut = signedIn2() !== true;
      const extra = [];
      if (signedOut) {
        const signIn2 = h("div", { class: "lt-f lt-btn" }, icon("account"), h("span", null, "Sign in"));
        onActivate(signIn2, () => ctl2.signIn());
        extra.push(signIn2);
      }
      if (get("youtubeScreens")) {
        const classic = h("div", { class: "lt-f lt-btn" }, icon("youtube"), h("span", null, "Open in YouTube"));
        onActivate(classic, () => ctl2.openInClassic(currentId));
        extra.push(classic);
      }
      const text = page && page.status === "error" ? "Couldn't load this page" + (page.error ? " (" + page.error + ")" : "") + "." : page && page.def && page.def.search ? "No results." : signedOut ? "Nothing here yet. Sign in to YouTube to see your videos here." : "Nothing here yet.";
      return h("div", { class: "lt-status" }, icon("info", "lt-status-icon"), h("div", { class: "lt-status-text" }, text), h("div", { class: "lt-status-buttons" }, retry, extra));
    }
    function menuItem(id) {
      return visibleItems().find((m) => m.id === id) || null;
    }
    let loadSeq = 0;
    let pendingRowFocus = null;
    const signedInNow = () => signedIn() || signedIn2() === true;
    const sectionsKey = () => wantedSections().map((x) => x.id).join(",") + (get("youtubeRows") ? "+yt" : "") + (signedInNow() ? "+me" : "");
    function cardsOf(rows, keep, seen) {
      const out = [];
      for (const r of rows) {
        for (const c of r.cards) {
          if (seen[c.key] || !keep(c, r)) continue;
          seen[c.key] = 1;
          out.push(c);
        }
      }
      return out;
    }
    async function loadSectionPages() {
      const out = { __why: {} };
      if (!signedInNow()) return out;
      const rowsOf = async (browseId, match) => {
        const rows = extractPage(await browse(browseId)).rows;
        return match ? rows.filter((r) => match.test(r.title || "")) : rows;
      };
      const videos = (rows) => cardsOf(rows, (c, r) => !r.shorts, {}).length;
      await Promise.all(
        wantedSections().filter((x) => x.browseId).map(async (x) => {
          let rows = [];
          const why = { signedIn: null, shapes: "", error: "" };
          try {
            const resp = await browse(x.browseId);
            rows = extractPage(resp).rows;
            why.signedIn = answeredSignedIn(resp);
            why.shapes = shapesOf(resp);
          } catch (e) {
            rows = [];
            why.error = e && e.message || String(e);
          }
          if (!videos(rows)) {
            try {
              const resp = await browseSignedIn(x.browseId);
              const direct2 = extractPage(resp).rows;
              why.direct = { signedIn: answeredSignedIn(resp), shapes: shapesOf(resp) };
              if (videos(direct2)) rows = direct2;
            } catch (e) {
              why.direct = { error: e && e.message || String(e) };
            }
          }
          if (!videos(rows)) out.__why[x.id] = why;
          if (!cardsOf(rows, (c, r) => !r.shorts, {}).length && x.fallback) {
            try {
              rows = await rowsOf(x.fallback.browseId, x.fallback.match);
            } catch (e) {
              rows = [];
            }
          }
          out[x.id] = cardsOf(rows, (c, r) => !r.shorts && c.kind !== "channel", {}).slice(0, 40);
        })
      );
      return out;
    }
    const isVideo = (c) => c.kind === "video" || c.kind === "live";
    function buildHome(feedRows, pagesBySection, feedMore) {
      const out = [];
      const seen = {};
      for (const s of wantedSections()) {
        let cards = [];
        const row = { title: s.title, cards, continuation: null, grid: false, section: s.id };
        if (s.browseId) {
          if (s.id === "recent" && !signedInNow()) {
            row.signIn = true;
            out.push(row);
            continue;
          }
          cards = cardsOf([{ cards: pagesBySection[s.id] || [] }], () => true, seen);
          if (!cards.length && s.id === "recent") {
            row.problem = whyText(pagesBySection.__why && pagesBySection.__why[s.id]);
            out.push(row);
            continue;
          }
        } else if (s.id === "recommended") {
          cards = cardsOf(feedRows, (c, r) => !r.shorts && c.kind === "video", seen).slice(0, 40);
          row.feedMore = feedMore;
        } else if (s.id === "shorts") {
          cards = cardsOf(feedRows, (c, r) => r.shorts || c.kind === "short", seen).slice(0, 40);
          row.shorts = true;
        } else if (s.id === "live") {
          cards = cardsOf(feedRows, (c) => c.kind === "live", seen).slice(0, 40);
        }
        if (!cards.length) continue;
        row.cards = cards;
        out.push(row);
      }
      if (get("youtubeRows")) {
        for (const r of feedRows) if (r.title && !sectionOf(r.title)) out.push(r);
      }
      return out;
    }
    async function moreFeed(r) {
      const data2 = extractPage(await browseContinuation(r.feedMore));
      r.feedMore = data2.continuation;
      const have = {};
      for (const c of r.cards) have[c.key] = 1;
      return cardsOf(data2.rows, (c, row) => !row.shorts && c.kind === "video", have);
    }
    async function load4(id, force, quiet) {
      const m = menuItem(id) || (id === "home" ? { id: "home", page: { browseId: "default" } } : null);
      const pageDef = m && m.page || pages[id] && pages[id].def;
      if (!pageDef) return;
      const old = pages[id];
      if (!force && old && (old.status === "loading" || old.status === "ready" && Date.now() - old.loadedAt < PAGE_TTL)) return;
      const token2 = ++loadSeq;
      const title = old && old.title;
      if (quiet && old && old.status === "ready") old.token = token2;
      else {
        pages[id] = { status: "loading", rows: [], tabs: [], continuation: null, loadedAt: 0, def: pageDef, title, token: token2 };
        if (id === currentId) renderPage();
      }
      let next2;
      try {
        if (!isReady()) {
          const ok = await whenReady(3e4);
          if (!ok) throw new Error("YouTube did not start");
        }
        const home2 = id === "home" && !pageDef.search;
        if (home2) await ready();
        const sectionPages = home2 ? loadSectionPages() : null;
        const key = home2 ? sectionsKey() : "";
        const resp = pageDef.search ? await search(pageDef.search) : await browse(pageDef.browseId, pageDef.params);
        let data2 = extractPage(resp);
        let direct2 = false;
        const empty = (d) => pageDef.newest ? !newestRow(d.rows).cards.length : !d.rows.some((r) => r.cards.length);
        if (!home2 && !pageDef.search && signedInNow() && empty(data2)) {
          try {
            const again = extractPage(await browseSignedIn(pageDef.browseId, pageDef.params));
            if (!empty(again)) {
              data2 = again;
              direct2 = true;
            }
          } catch (e) {
          }
        }
        let rows = data2.rows;
        let continuation = data2.continuation;
        if (pageDef.newest) {
          const grid = newestRow(rows);
          rows = grid.cards.length ? [grid] : [];
        }
        if (home2) {
          let feedRows = data2.rows;
          if (continuation && feedRows.reduce((n, r) => n + r.cards.length, 0) < 40) {
            try {
              const more = extractPage(await browseContinuation(continuation));
              feedRows = feedRows.concat(more.rows);
              continuation = more.continuation;
            } catch (e) {
            }
          }
          rememberHomeRows(feedRows.map((r) => r.title || ""));
          rows = buildHome(feedRows, await sectionPages, continuation);
          if (!get("youtubeRows")) continuation = null;
        }
        next2 = { status: "ready", rows, tabs: pageDef.newest ? [] : data2.tabs, continuation, loadedAt: Date.now(), def: pageDef, title, sections: key, direct: direct2 };
      } catch (e) {
        next2 = { status: "error", rows: [], tabs: [], continuation: null, loadedAt: 0, error: e && e.message, def: pageDef, title };
      }
      if (!pages[id] || pages[id].token !== token2) return;
      pages[id] = next2;
      if (id === currentId && pendingRowFocus) {
        const want = pendingRowFocus.title;
        pendingRowFocus = null;
        renderPage();
        let target = null;
        scroll.querySelectorAll(".lt-row").forEach((row) => {
          const rr = row.__row;
          if (!target && rr && ((rr.source ? rr.source.title : rr.title) || "") === want) target = row.querySelector(".lt-card.lt-f");
        });
        if (visible && sc) {
          if (target) focusContent(target);
          else focusContentStart();
        }
        return;
      }
      if (id === currentId) {
        const f = sc && currentFocus(app2);
        const hadFocusInContent = f && main.contains(f);
        renderPage();
        if (visible && sc && (hadFocusInContent || !currentFocus(app2) || pendingContentFocus && f && nav.contains(f) && f.getAttribute("data-id") === currentId)) {
          focusContentStart();
        }
        pendingContentFocus = false;
      }
    }
    async function loadMore() {
      const page = pages[currentId];
      if (page && page.def && page.def.newest) return loadMoreNewest(page);
      if (!page || !page.continuation || page.loadingMore) return;
      page.loadingMore = true;
      const id = currentId;
      try {
        const resp = await browseContinuation(page.continuation);
        const data2 = extractPage(resp);
        page.rows = page.rows.concat(data2.rows);
        page.continuation = data2.continuation;
      } catch (e) {
        page.continuation = null;
      }
      page.loadingMore = false;
      if (id !== currentId) return;
      const more = scroll.querySelector(".lt-more");
      if (more) more.remove();
      const rows = visibleRows(page);
      const have = scroll.querySelectorAll(".lt-row[data-row]").length - (scroll.querySelector('.lt-row[data-row="tabs"]') ? 1 : 0);
      for (let i = have; i < rows.length; i++) scroll.appendChild(rowEl(rows[i], i));
      if (page.continuation) scroll.appendChild(h("div", { class: "lt-more" }, h("div", { class: "lt-spinner" })));
    }
    function newestRow(rows) {
      const cards = cardsOf(rows, (c, r) => !r.shorts && isVideo(c), {});
      const more = rows.find((r) => r.grid && r.continuation) || rows.find((r) => r.continuation && !r.shorts);
      return { title: "", cards, grid: true, continuation: more ? more.continuation : null, newest: true };
    }
    async function loadMoreNewest(page) {
      const grid = page.rows[0];
      if (!grid || page.loadingMore || !(grid.continuation || page.continuation)) return;
      page.loadingMore = true;
      const id = currentId;
      const next2 = page.direct ? browseContinuationSignedIn : browseContinuation;
      let cards = [];
      try {
        if (grid.continuation) {
          const more = extractRowContinuation(await next2(grid.continuation));
          grid.continuation = more.continuation;
          cards = more.cards;
        } else {
          const data2 = extractPage(await next2(page.continuation));
          page.continuation = data2.continuation;
          const r = newestRow(data2.rows);
          cards = r.cards;
          if (r.continuation) grid.continuation = r.continuation;
        }
      } catch (e) {
        grid.continuation = null;
        page.continuation = null;
      }
      const have = {};
      for (const c of grid.cards) have[c.key] = 1;
      const add = cards.filter((c) => isVideo(c) && !have[c.key] && (have[c.key] = 1));
      for (const c of add) grid.cards.push(c);
      page.loadingMore = false;
      const spinner = scroll.querySelector(".lt-more");
      if (id !== currentId || pages[id] !== page) return;
      if (!(grid.continuation || page.continuation) && spinner) spinner.remove();
      if (!add.length) return;
      const drawn = Array.prototype.slice.call(scroll.querySelectorAll(".lt-row[data-row]"));
      const last = drawn[drawn.length - 1];
      const rows = visibleRows(page);
      let from = drawn.length;
      if (last && last.__row && last.__row.cards.length < columns()) from = drawn.length - 1;
      const f = currentFocus(app2);
      const refocus = f && last && last.contains(f) && f.__card ? f.__card.key : null;
      for (let i = from; i < drawn.length; i++) drawn[i].remove();
      for (let i = from; i < rows.length; i++) {
        const el = rowEl(rows[i], i);
        if (spinner && spinner.isConnected) scroll.insertBefore(el, spinner);
        else scroll.appendChild(el);
      }
      if (refocus) {
        const again = findCard({ key: refocus });
        if (again) focusContent(again);
      }
    }
    async function loadMoreInRow(rowNode) {
      const r = rowNode.__row;
      if (!r || r.newest || !(r.continuation || r.feedMore) || r.loadingMore) return;
      r.loadingMore = true;
      const endCard = rowNode.querySelector(".lt-track > .lt-card-refresh");
      if (endCard) endCard.classList.add("lt-loading");
      try {
        let cards;
        if (r.feedMore) cards = await moreFeed(r);
        else {
          const more = extractRowContinuation(await browseContinuation(r.continuation));
          cards = more.cards;
          r.continuation = more.continuation;
        }
        const track = rowNode.querySelector(".lt-track");
        const ri = rowNode.getAttribute("data-row");
        const refresh = track.querySelector(".lt-card-refresh");
        cards.forEach((c) => {
          r.cards.push(c);
          track.insertBefore(cardEl(c, ri, r.cards.length - 1), refresh);
        });
        if (refresh) refresh.setAttribute("data-index", r.cards.length);
      } catch (e) {
        r.continuation = null;
        r.feedMore = null;
      }
      r.loadingMore = false;
      if (endCard && endCard.isConnected) endCard.classList.remove("lt-loading");
    }
    function dropPreviewBox() {
      app2.classList.remove("lt-pv-on");
      pvRowKey = null;
      if (!pvBox) return;
      const had = pvBox.classList.contains("lt-focus");
      pvBox.remove();
      pvBox = null;
      if (had && visible && lastContentFocus && lastContentFocus.isConnected) {
        setFocus(app2, lastContentFocus);
        markHero();
      }
    }
    function rowOf(el) {
      return el && el.closest ? el.closest(".lt-row, .lt-hero") : null;
    }
    function rowsList() {
      return Array.prototype.slice.call(scroll.querySelectorAll(".lt-hero[data-row], .lt-row[data-row]"));
    }
    function focusContentStart() {
      const first = scroll.querySelector(".lt-hero .lt-hero-play") || scroll.querySelector(".lt-card.lt-f") || scroll.querySelector(".lt-status .lt-f");
      if (first) focusContent(first);
    }
    function markHero() {
      if (!heroEl) return;
      const f = currentFocus(app2);
      heroEl.classList.toggle("lt-active", !!(f && heroEl.contains(f)));
    }
    function rowKeyOf(row) {
      return row && row.classList.contains("lt-row") && row.hasAttribute("data-row") ? currentId + ":" + row.getAttribute("data-row") : null;
    }
    function focusContent(el) {
      setFocus(app2, el);
      lastContentFocus = el;
      markHero();
      const row = rowOf(el);
      if (ctl2.cardFocused) ctl2.cardFocused(el.__card || (heroEl && heroEl.contains(el) ? heroCards[heroIndex] : null), rowKeyOf(row));
      if (row && el.classList.contains("lt-card")) {
        const ri = row.getAttribute("data-row");
        rowFocus[ri] = Number(el.getAttribute("data-index"));
        scrollRowTo(row, el);
        setBackground(el.__card);
      }
      scrollToRow(row || el, el);
      const list = rowsList();
      if (row && list.indexOf(row) >= list.length - 3) loadMore();
      if (row && el.classList.contains("lt-card")) {
        const cards = row.querySelectorAll(".lt-card");
        if (Number(el.getAttribute("data-index")) >= cards.length - 8) loadMoreInRow(row);
      }
    }
    function scrollRowTo(row, card) {
      const track = row.querySelector(".lt-track");
      const wrap = row.querySelector(".lt-track-wrap");
      if (!track || !wrap) return;
      const pad = 72;
      const left = card.offsetLeft;
      const right = left + card.offsetWidth;
      const viewW = wrap.offsetWidth;
      let x = track.__x || 0;
      if (left - x < pad) x = Math.max(0, left - pad);
      else if (right - x > viewW - pad) x = right - viewW + pad;
      const max = Math.max(0, track.scrollWidth - viewW + pad);
      x = Math.max(0, Math.min(x, max));
      track.__x = x;
      track.style.transform = "translateX(" + -x + "px)";
    }
    function topInScroll(el) {
      let y = 0;
      for (let n = el; n && n !== scroll; n = n.offsetParent) {
        if (!scroll.contains(n)) return null;
        y += n.offsetTop;
      }
      return y;
    }
    function scrollToRow(row, el) {
      var _a;
      if (!row || !main.contains(row)) return;
      let y;
      if (row.classList.contains("lt-hero") || row === scroll.firstChild || row.previousSibling && row.previousSibling.classList.contains("lt-pagehead") && !row.previousSibling.previousSibling) y = 0;
      else y = Math.max(0, ((_a = topInScroll(row)) != null ? _a : row.offsetTop) - 28);
      const viewH = main.offsetHeight;
      let maxY = Math.max(0, scroll.scrollHeight - viewH + 60);
      const top = el && el !== row ? topInScroll(el) : null;
      if (top != null && viewH > 0) {
        const margin = 48;
        const bottom = top + el.offsetHeight;
        if (bottom + margin > y + viewH) y = bottom + margin - viewH;
        if (top - margin < y) y = Math.max(0, top - margin);
        maxY = Math.max(maxY, bottom + margin - viewH);
      }
      scrollY = Math.max(0, Math.min(y, maxY));
      scroll.style.transform = "translateY(" + -scrollY + "px)";
    }
    function pick(dir, cur, list) {
      const inNav = nav.contains(cur);
      const left = get("menuPosition") === "left";
      if (inNav) {
        const navList = list.filter((el) => nav.contains(el));
        const forward = left ? "down" : "right";
        const backward = left ? "up" : "left";
        if (dir === forward || dir === backward) {
          const i = navList.indexOf(cur);
          return navList[i + (dir === forward ? 1 : -1)] || null;
        }
        if (left && dir === "right" || !left && dir === "down") {
          if (lastContentFocus && lastContentFocus.isConnected && main.contains(lastContentFocus)) return lastContentFocus;
          return scroll.querySelector(".lt-hero .lt-hero-play") || scroll.querySelector(".lt-f") || null;
        }
        return null;
      }
      if (pvBox && cur === pvBox) {
        const back = lastContentFocus && lastContentFocus.isConnected && main.contains(lastContentFocus) ? lastContentFocus : null;
        if (!back) return null;
        if (dir === "up") return back;
        if (dir === "down") return rowStep("down", back, rowOf(back));
        return null;
      }
      const row = rowOf(cur);
      if (dir === "down" && pvBox && pvBox.isConnected && pvRowKey && rowKeyOf(row) === pvRowKey) return pvBox;
      if (cur.classList.contains("lt-card") && (dir === "left" || dir === "right")) {
        const sib = dir === "right" ? cur.nextElementSibling : cur.previousElementSibling;
        const r = row && row.__row;
        if (dir === "right" && r && !r.grid && !r.newest && (r.loadingMore || r.continuation || r.feedMore) && (!sib || sib.classList.contains("lt-card-refresh"))) {
          loadMoreInRow(row);
          return null;
        }
        if (sib) return sib;
        if (dir === "left" && left) return navItemEl(currentId) || nav.querySelector(".lt-f");
        return null;
      }
      if (!row && (dir === "left" || dir === "right")) {
        const box = cur.closest(".lt-status");
        if (box) return nearestInLine(cur, list.filter((el) => box.contains(el)), dir);
      }
      if (row && row.classList.contains("lt-hero") && (dir === "left" || dir === "right")) {
        const inHero = list.filter((el) => row.contains(el) && !el.classList.contains("lt-hero-arrow"));
        const n = nearestInLine(cur, inHero, dir);
        if (n) return n;
        stepHero(dir === "right" ? 1 : -1);
        return null;
      }
      if (dir === "up" || dir === "down") return rowStep(dir, cur, row);
      return null;
    }
    function rowStep(dir, cur, row) {
      const left = get("menuPosition") === "left";
      const rows = rowsList();
      const i = rows.indexOf(row);
      if (i < 0) {
        if (dir === "up") return navItemEl(currentId) || nav.querySelector(".lt-f");
        return null;
      }
      const target = rows[i + (dir === "down" ? 1 : -1)];
      if (!target) {
        if (dir === "up") return left ? null : navItemEl(currentId) || nav.querySelector(".lt-f");
        return null;
      }
      if (target.classList.contains("lt-hero")) return target.querySelector(".lt-hero-play");
      const cards = target.querySelectorAll(".lt-card.lt-f");
      const ri = target.getAttribute("data-row");
      const remembered = rowFocus[ri];
      if (remembered !== void 0 && cards[remembered]) return cards[remembered];
      const curIndex = Number(cur.getAttribute("data-index")) || 0;
      if (target.classList.contains("lt-row-grid") && row && row.classList.contains("lt-row-grid")) return cards[Math.min(curIndex, cards.length - 1)];
      const track = target.querySelector(".lt-track");
      const x = track && track.__x || 0;
      for (const c of cards) if (c.offsetLeft + c.offsetWidth / 2 >= x) return c;
      return cards[0] || null;
    }
    function nearestInLine(cur, list, dir) {
      const a = cur.getBoundingClientRect();
      let best = null;
      let bestD = Infinity;
      for (const el of list) {
        if (el === cur) continue;
        const b = el.getBoundingClientRect();
        const d = dir === "right" ? b.left - a.left : a.left - b.left;
        if (d > 1 && d < bestD) {
          bestD = d;
          best = el;
        }
      }
      return best;
    }
    function dragScroll(wrap, track, axis) {
      let start = null;
      wrap.addEventListener("pointerdown", (ev) => {
        start = { x: ev.clientX, y: ev.clientY, base: track.__x || 0, moved: false };
      });
      wrap.addEventListener("pointermove", (ev) => {
        if (!start) return;
        const s = getMetrics().scale || 1;
        const dx = (ev.clientX - start.x) / s;
        const dy = (ev.clientY - start.y) / s;
        if (!start.moved && Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy)) start.moved = true;
        if (!start.moved) return;
        const max = Math.max(0, track.scrollWidth - wrap.offsetWidth + 72);
        const x = Math.max(0, Math.min(max, start.base - dx));
        track.__x = x;
        track.style.transition = "none";
        track.style.transform = "translateX(" + -x + "px)";
      });
      const end = () => {
        if (start && start.moved) {
          window.__ltDragMoved = Date.now();
          track.style.transition = "";
        }
        start = null;
      };
      wrap.addEventListener("pointerup", end);
      wrap.addEventListener("pointercancel", end);
    }
    (function verticalDrag() {
      let start = null;
      main.addEventListener("pointerdown", (ev) => {
        start = { x: ev.clientX, y: ev.clientY, base: scrollY, moved: false };
      });
      main.addEventListener("pointermove", (ev) => {
        if (!start) return;
        const s = getMetrics().scale || 1;
        const dx = (ev.clientX - start.x) / s;
        const dy = (ev.clientY - start.y) / s;
        if (!start.moved && Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) start.moved = true;
        if (!start.moved) return;
        const maxY = Math.max(0, scroll.scrollHeight - main.offsetHeight + 60);
        scrollY = Math.max(0, Math.min(maxY, start.base - dy));
        scroll.style.transition = "none";
        scroll.style.transform = "translateY(" + -scrollY + "px)";
        if (maxY - scrollY < 400) loadMore();
      });
      const end = () => {
        if (start && start.moved) {
          window.__ltDragMoved = Date.now();
          scroll.style.transition = "";
        }
        start = null;
      };
      main.addEventListener("pointerup", end);
      main.addEventListener("pointercancel", end);
    })();
    onResize(() => {
      if (visible) {
        renderNav();
        const f = currentFocus(app2);
        renderPage();
        if (f && nav.contains(f)) setFocus(app2, f);
        else focusContentStart();
      }
    });
    const api = {
      el: app2,
      isVisible: () => visible,
      currentPage: () => currentId,
      show(opts) {
        if (visible) return;
        visible = true;
        app2.classList.add("lt-visible");
        renderNav();
        if (!pages[currentId] || pages[currentId].status !== "ready") load4(currentId);
        else if (Date.now() - pages[currentId].loadedAt > PAGE_TTL) load4(currentId, true);
        const pg = pages[currentId];
        if (renderedKey !== currentId + ":" + (pg ? pg.status + ":" + pg.loadedAt : "none")) renderPage();
        sc = openScope(app2, {
          name: "home",
          pick,
          onMove: (dir, from, to) => {
            if (main.contains(to)) {
              focusContent(to);
              return false;
            }
            if (pvBox && to === pvBox) {
              setTimeout(markHero, 0);
              return true;
            }
            setTimeout(markHero, 0);
            if (ctl2.cardFocused) ctl2.cardFocused(null);
            return true;
          },
          onBack: () => {
            if (pvBox && currentFocus(app2) === pvBox && lastContentFocus && lastContentFocus.isConnected) return focusContent(lastContentFocus);
            ctl2.homeBack();
          },
          onKey: (key) => {
            if (key === "red" || key === "menu") {
              ctl2.openSettings();
              return true;
            }
            if (key === "green") {
              ctl2.greenKey();
              return true;
            }
            return false;
          }
        });
        const target = opts && opts.focusMenu || !lastContentFocus ? null : lastContentFocus;
        if (target && target.isConnected) focusContent(target);
        else {
          const cur = navItemEl(currentId);
          if (pages[currentId] && pages[currentId].status === "ready") focusContentStart();
          else {
            if (cur) setFocus(app2, cur);
            pendingContentFocus = true;
          }
        }
        restartHeroTimer();
        updateFloating({ homeVisible: true });
      },
      /**
       * The preview box next to the card you're on (or in the banner). Returns where the video
       * goes, in screen pixels; null takes the box away.
       */
      previewBox(card, rowKey) {
        dropPreviewBox();
        const f = card && currentFocus(app2);
        if (!f) return null;
        const m = getMetrics();
        const sr = stage().getBoundingClientRect();
        const toD = (r) => ({ left: (r.left - sr.left) / m.scale, top: (r.top - sr.top) / m.scale, right: (r.right - sr.left) / m.scale, bottom: (r.bottom - sr.top) / m.scale });
        const W = m.width;
        const H = m.height;
        const INFO = 116;
        let x;
        let y;
        let bw;
        let bh;
        const inHero = heroEl && heroEl.contains(f);
        if (inHero) {
          const hr = toD(heroEl.getBoundingClientRect());
          bh = Math.min(hr.bottom - hr.top - 80, (hr.right - hr.left) * 0.5 * 9 / 16);
          bw = bh * 16 / 9;
          x = hr.right - bw - 50;
          y = hr.top + 30;
        } else {
          const fr = toD(f.getBoundingClientRect());
          const navR = toD(nav.getBoundingClientRect());
          const topLimit = get("menuPosition") === "left" ? 30 : navR.bottom + 16;
          const below = H - fr.bottom - 24;
          const above = fr.top - topLimit - 24;
          const room = Math.max(below, above) - INFO - 10;
          bh = Math.max(260, Math.min(600, room));
          bw = bh * 16 / 9;
          if (bw > W - 120) {
            bw = W - 120;
            bh = bw * 9 / 16;
          }
          x = Math.max(60, Math.min(W - 60 - bw, (fr.left + fr.right) / 2 - bw / 2));
          y = below >= above ? fr.bottom + 20 : fr.top - 20 - INFO - bh;
          y = Math.max(topLimit, Math.min(H - bh - INFO - 10, y));
        }
        const frame2 = h("div", { class: "lt-pvbox-frame", style: { width: bw + "px", height: bh + "px" } }, h("div", { class: "lt-spinner" }));
        pvBar = h("div", { class: "lt-pvbox-bar" }, h("div"));
        pvLeft = h("span", { class: "lt-pvbox-left" });
        pvBox = h(
          "div",
          { class: "lt-f lt-pvbox", style: { left: x + "px", top: y + "px", width: bw + "px" } },
          frame2,
          h(
            "div",
            { class: "lt-pvbox-info" + (inHero ? " lt-pvbox-info-hero" : "") },
            h("div", { class: "lt-pvbox-title" }, card.title || ""),
            h("div", { class: "lt-pvbox-meta" }, h("span", null, [card.line1, card.line2].filter(Boolean).join("  •  ")), pvLeft),
            pvBar
          )
        );
        if (!(Number(get("previewOpen")) > 0)) {
          pvBar.style.display = "none";
          pvLeft.textContent = inHero ? "OK: watch" : "Down, OK: full screen  ·  Up: stop";
        }
        onActivate(pvBox, () => ctl2.openPreview && ctl2.openPreview());
        pvRowKey = inHero ? null : rowKey || null;
        app2.appendChild(pvBox);
        app2.classList.add("lt-pv-on");
        const fr2 = frame2.getBoundingClientRect();
        return { left: fr2.left, top: fr2.top, width: fr2.width, height: fr2.height };
      },
      /** How far the preview is before it opens in the player. */
      previewProgress(frac, secondsLeft) {
        if (!pvBox) return;
        pvBar.firstChild.style.width = Math.max(0, Math.min(100, frac * 100)) + "%";
        pvLeft.textContent = secondsLeft > 0 ? "Opens in " + secondsLeft + " s  ·  OK: watch now" : "";
      },
      hide() {
        if (!visible) return;
        visible = false;
        dropPreviewBox();
        if (ctl2.cardFocused) ctl2.cardFocused(null);
        app2.classList.remove("lt-visible");
        clearInterval(heroTimer);
        if (sc) sc.close();
        sc = null;
        updateFloating({ homeVisible: false });
      },
      openPage(id, focus) {
        history.length = 0;
        pendingRowFocus = null;
        currentId = id;
        lastContentFocus = null;
        for (const k in rowFocus) delete rowFocus[k];
        heroIndex = 0;
        renderNav();
        load4(id);
        renderPage();
        if (focus === "content" && pages[id] && pages[id].status === "ready") focusContentStart();
        else {
          const el = navItemEl(id);
          if (el) setFocus(app2, el);
        }
      },
      /** Opens a YouTube page (a channel, a playlist) inside Loltube. */
      openBrowse(title, browseEndpoint) {
        const id = "b:" + browseEndpoint.browseId;
        const def = { browseId: browseEndpoint.browseId, params: browseEndpoint.params || null };
        if (currentId !== id) history.push({ id: currentId, focus: lastContentFocus });
        pages[id] = { status: "loading", rows: [], tabs: [], continuation: null, loadedAt: 0, def, title };
        currentId = id;
        lastContentFocus = null;
        pendingContentFocus = true;
        renderNav();
        renderPage();
        load4(id, true);
      },
      /** Search results as a Loltube page. */
      openSearch(query) {
        const id = "s:" + query;
        const def = { search: query };
        if (currentId !== id && currentId.indexOf("s:") !== 0) history.push({ id: currentId, focus: lastContentFocus });
        pages[id] = { status: "loading", rows: [], tabs: [], continuation: null, loadedAt: 0, def, title: "“" + query + "”" };
        currentId = id;
        lastContentFocus = null;
        pendingContentFocus = true;
        renderNav();
        renderPage();
        load4(id, true);
      },
      /** Back from a channel page to where you were. False when there is nothing to go back to. */
      back() {
        const prev = history.pop();
        if (!prev) return false;
        currentId = prev.id;
        renderNav();
        renderPage();
        const again = prev.focus && prev.focus.__card ? findCard(prev.focus.__card) : null;
        if (again) focusContent(again);
        else focusContentStart();
        return true;
      },
      inSubPage: () => history.length > 0,
      /** Row titles on screen now (for the "Rows on Home" chooser). */
      rowTitles() {
        const pg = pages[currentId];
        return pg && pg.rows ? pg.rows.map((r) => r.title || "") : [];
      },
      refresh(opts) {
        renderNav();
        const hp = pages.home;
        if (currentId === "home" && hp && hp.status === "ready" && (hp.sections || "") !== sectionsKey()) {
          if (opts && opts.content) pendingContentFocus = true;
          load4("home", true, true);
        }
        renderPage();
        if (visible && sc) {
          if (opts && opts.content) return focusContentStart();
          const cur = navItemEl(currentId);
          if (cur) setFocus(app2, cur);
        }
      },
      renderNav,
      focusMenuItem(id) {
        const el = navItemEl(id);
        if (el) setFocus(app2, el);
      },
      reload() {
        load4(currentId, true);
      }
    };
    return api;
  }

  // userscript/src/ui/layout.js
  var SIZED = {
    menu: { name: "Menu", key: "menuScale", min: 60, max: 180, sel: ".lt-app.lt-visible .lt-nav" },
    icons: { name: "Menu icons", key: "iconScale", min: 50, max: 220, sel: ".lt-app.lt-visible .lt-nav-items" },
    banner: { name: "Banner", key: "heroScale", min: 40, max: 160, sel: ".lt-app.lt-visible .lt-hero" },
    cards: { name: "Cards", key: "cardScale", min: 50, max: 200, sel: ".lt-app.lt-visible .lt-row .lt-track-wrap" },
    titles: { name: "Row titles", key: "rowTitleScale", min: 60, max: 180, sel: ".lt-app.lt-visible .lt-row-title" },
    text: { name: "Text", key: "textScale", min: 70, max: 160, sel: ".lt-app.lt-visible .lt-card-meta" }
  };
  var DOCKABLE = { clock: true, logo: true };
  var DEFAULT_POS = { clock: { x: 94, y: 6 }, logo: { x: 5, y: 6 }, toast: { x: 96, y: 90 }, speed: { x: 4, y: 8 } };
  var open = false;
  function openLayoutEditor(onDone) {
    if (open) return;
    open = true;
    const ids = Object.keys(WIDGETS).filter((id) => id !== "logo").concat(Object.keys(SIZED));
    let index = 0;
    let modeName = null;
    const editorLayer = layer("editor");
    const frame = h("div", { class: "lt-edit-frame" }, h("div", { class: "lt-edit-tag" }));
    const previews = {
      toast: h("div", { class: "lt-toasts lt-edit-preview" }, h("div", { class: "lt-toast lt-toast-in" }, icon("skip"), h("span", null, "Skipped: Sponsor"))),
      speed: h("div", { class: "lt-float lt-speed lt-edit-preview" }, icon("speed"), h("span", null, "1.5×"))
    };
    const name = h("div", { class: "lt-edit-name" });
    const help = h("div", { class: "lt-edit-help" });
    const bar = h("div", { class: "lt-edit-bar" });
    const root = h("div", { class: "lt-editor" }, previews.toast, previews.speed, frame, h("div", { class: "lt-edit-dock" }, h("div", { class: "lt-edit-title" }, icon("layout"), h("span", null, "Layout editor")), name, bar, help));
    editorLayer.appendChild(root);
    root.setAttribute("data-scope-root", "");
    function cur() {
      return ids[index];
    }
    function isWidget(id) {
      return !!WIDGETS[id];
    }
    function targetEl(id) {
      const st = stage();
      if (id === "toast" || id === "speed") return previews[id];
      if (id === "clock") return st.querySelector(".lt-float-clock:not(.lt-hidden)") || st.querySelector(".lt-app.lt-visible .lt-nav-clock");
      if (id === "logo") return st.querySelector(".lt-app.lt-visible .lt-float-logo") || st.querySelector(".lt-app.lt-visible .lt-nav-logo");
      const s = SIZED[id];
      return s ? st.querySelector(s.sel) : null;
    }
    function placePreviews() {
      placeStyle(previews.toast, "toast", DEFAULT_POS.toast, true);
      placeStyle(previews.speed, "speed", DEFAULT_POS.speed, true);
      previews.toast.classList.toggle("lt-dim", widgetConf("toast").hidden);
      previews.speed.classList.toggle("lt-dim", widgetConf("speed").hidden);
    }
    function drawFrame() {
      const el = targetEl(cur());
      const m = getMetrics();
      if (!el) {
        frame.style.display = "none";
        return;
      }
      const st = stage().getBoundingClientRect();
      const r = el.getBoundingClientRect();
      frame.style.display = "";
      frame.style.left = (r.left - st.left) / m.scale - 10 + "px";
      frame.style.top = (r.top - st.top) / m.scale - 10 + "px";
      frame.style.width = r.width / m.scale + 20 + "px";
      frame.style.height = r.height / m.scale + 20 + "px";
      const top = (r.top - st.top) / m.scale;
      frame.classList.toggle("lt-tag-below", top < 70);
      root.classList.toggle("lt-dock-top", (r.top + r.height / 2 - st.top) / st.height > 0.55);
      frame.classList.toggle("lt-moving", modeName === "move");
      frame.classList.toggle("lt-resizing", modeName === "resize");
      frame.firstChild.textContent = label(cur());
    }
    function label(id) {
      if (isWidget(id)) {
        const c = widgetConf(id);
        return WIDGETS[id].name + " · " + c.scale + "%" + (c.hidden ? " · hidden" : "");
      }
      const s = SIZED[id];
      return s.name + " · " + get(s.key) + "%";
    }
    function renderBar() {
      clear(bar);
      const id = cur();
      const btn = (ic, text, fn, cls) => {
        const b = h("div", { class: "lt-f lt-btn lt-edit-btn" + (cls ? " " + cls : "") }, icon(ic), h("span", null, text));
        onActivate(b, fn);
        bar.appendChild(b);
        return b;
      };
      btn("chevronLeft", "", () => select(-1), "lt-edit-prev");
      if (isWidget(id)) btn("move", "Move", () => setMode("move"), "lt-default");
      btn("resize", "Resize", () => setMode("resize"), isWidget(id) ? null : "lt-default");
      if (isWidget(id)) {
        const c = widgetConf(id);
        btn(c.hidden ? "show" : "hide", c.hidden ? "Show" : "Hide", () => {
          saveWidget(id, { hidden: !widgetConf(id).hidden });
          renderBar();
        });
        if (DOCKABLE[id] && c.x != null) btn("home", "Back in the menu", () => {
          saveWidget(id, { x: null, y: null });
          renderBar();
        });
      }
      btn("reset", "Reset", () => {
        if (isWidget(id)) saveWidget(id, { x: null, y: null, scale: 100, hidden: false });
        else set(SIZED[id].key, 100);
        if (!DOCKABLE[id] && isWidget(id)) saveWidget(id, DEFAULT_POS[id]);
        renderBar();
      });
      btn("check", "Done", () => close(), "lt-btn-primary");
      btn("chevronRight", "", () => select(1), "lt-edit-next");
      name.textContent = (isWidget(id) ? WIDGETS[id].name : SIZED[id].name) + "  (" + (index + 1) + " / " + ids.length + ")";
      help.textContent = modeName === "move" ? "◀ ▲ ▼ ▶ move  ·  OK or Back when done" : modeName === "resize" ? "▲ ▶ bigger  ·  ▼ ◀ smaller  ·  OK or Back when done" : "‹ › pick what to change  ·  " + (isWidget(id) ? "Move / Resize / Hide" : "Resize") + "  ·  Back when done";
      const def = bar.querySelector(".lt-default") || bar.querySelector(".lt-f");
      setFocus(root, def);
      setTimeout(drawFrame, 30);
    }
    function select(d) {
      index = (index + d + ids.length) % ids.length;
      modeName = null;
      renderBar();
    }
    function saveWidget(id, change) {
      const c = Object.assign(widgetConf(id), change);
      setIn("widgets", id, c);
      afterChange();
    }
    function afterChange() {
      placePreviews();
      updateFloating();
      window.dispatchEvent(new Event("loltube:layout-changed"));
      setTimeout(drawFrame, 30);
    }
    function setMode(m) {
      const id = cur();
      if (m === "move" && isWidget(id)) {
        const c = widgetConf(id);
        if (c.x == null || c.y == null) {
          const el = targetEl(id);
          const st = stage().getBoundingClientRect();
          let pos = DEFAULT_POS[id];
          if (el) {
            const r = el.getBoundingClientRect();
            pos = { x: (r.left + r.width / 2 - st.left) / st.width * 100, y: (r.top + r.height / 2 - st.top) / st.height * 100 };
          }
          saveWidget(id, { x: Math.round(pos.x * 2) / 2, y: Math.round(pos.y * 2) / 2 });
        }
      }
      modeName = m;
      bar.classList.add("lt-dim");
      renderBar();
    }
    function endMode() {
      modeName = null;
      bar.classList.remove("lt-dim");
      renderBar();
    }
    function nudge(key) {
      const id = cur();
      if (modeName === "move") {
        const c = widgetConf(id);
        const stepX = 1;
        const stepY = 1.5;
        let x = c.x == null ? DEFAULT_POS[id].x : c.x;
        let y = c.y == null ? DEFAULT_POS[id].y : c.y;
        if (key === "left") x -= stepX;
        if (key === "right") x += stepX;
        if (key === "up") y -= stepY;
        if (key === "down") y += stepY;
        saveWidget(id, { x: Math.max(1, Math.min(99, x)), y: Math.max(1, Math.min(99, y)) });
      } else if (modeName === "resize") {
        const bigger = key === "up" || key === "right";
        if (isWidget(id)) {
          const c = widgetConf(id);
          saveWidget(id, { scale: Math.max(40, Math.min(300, c.scale + (bigger ? 10 : -10))) });
        } else {
          const s = SIZED[id];
          const v = Math.max(s.min, Math.min(s.max, get(s.key) + (bigger ? 5 : -5)));
          set(s.key, v);
          afterChange();
        }
      }
    }
    let drag2 = null;
    frame.addEventListener("pointerdown", (ev) => {
      if (!isWidget(cur())) return;
      const st = stage().getBoundingClientRect();
      drag2 = { st };
      ev.preventDefault();
    });
    window.addEventListener("pointermove", (ev) => {
      if (!drag2 || !open) return;
      const x = (ev.clientX - drag2.st.left) / drag2.st.width * 100;
      const y = (ev.clientY - drag2.st.top) / drag2.st.height * 100;
      saveWidget(cur(), { x: Math.max(1, Math.min(99, Math.round(x * 2) / 2)), y: Math.max(1, Math.min(99, Math.round(y * 2) / 2)) });
    });
    window.addEventListener("pointerup", () => drag2 = null);
    const closeScope = pushScope({
      name: "layout",
      onKey(key) {
        if (modeName) {
          if (key === "ok" || key === "back" || key === "longok") endMode();
          else nudge(key);
          return;
        }
        const f = currentFocus(root);
        const list = Array.prototype.slice.call(bar.querySelectorAll(".lt-f"));
        const i = list.indexOf(f);
        if (key === "left" || key === "right") {
          const next2 = list[i + (key === "right" ? 1 : -1)];
          if (next2) setFocus(root, next2);
        } else if (key === "up" || key === "down") {
          select(key === "down" ? 1 : -1);
        } else if (key === "ok" || key === "longok") {
          if (f && f.__ltActivate) f.__ltActivate(f);
        } else if (key === "back") close();
      }
    });
    function close() {
      if (!open) return;
      open = false;
      closeScope();
      root.remove();
      toast("Layout saved", { icon: "check" });
      window.dispatchEvent(new Event("loltube:refresh-home"));
      if (onDone && onDone.closed) onDone.closed();
    }
    placePreviews();
    renderBar();
    window.addEventListener("resize", drawFrame);
    return { close };
  }

  // userscript/src/ui/jellyfin.js
  var REPO_URL = "https://github.com/specula-news/Lolishs_Project/releases/latest";
  var FLAVORS = {
    jellyfin: { name: "Jellyfin build", hint: "Recommended. Also works as the player of the official Jellyfin app." },
    standalone: { name: "Standalone build", hint: "Same app under its own name, can sit next to mpv." }
  };
  function mb(bytes) {
    return bytes > 0 ? Math.round(bytes / (1024 * 1024)) + " MB" : "";
  }
  function openJellyfin() {
    if (!isAndroid) {
      message(
        "Lolflix",
        "Lolflix is the Jellyfin app for Android TV (your Lolish server, ExoPlayer + VLC, Li'Server downloads).\n\nGet it on your Android TV from:\n" + REPO_URL
      );
      return;
    }
    const wait = openDialog({ title: "Lolish's Manager", subtitle: "Looking for the newest Lolflix…", icon: "movie", buttons: [{ label: "Cancel" }] });
    call("lolishStatus", {}, 25e3).then(
      (st) => {
        wait.close();
        show(st || {});
      },
      (e) => {
        wait.close();
        show({ error: e.message });
      }
    );
  }
  function show(st) {
    const installed2 = st.installed || [];
    const latest = st.latest || null;
    const lines = [];
    if (installed2.length) lines.push("On this TV: " + installed2.map((i) => i.versionName + " (" + (FLAVORS[i.flavor] ? FLAVORS[i.flavor].name : i.pkg) + ")").join(", "));
    else lines.push("Not installed on this TV yet.");
    if (latest) lines.push("Newest: " + latest.version);
    else if (st.error) lines.push("Couldn't reach GitHub (" + st.error + ").");
    const items = [];
    for (const i of installed2) {
      items.push({ label: "Open " + (FLAVORS[i.flavor] ? FLAVORS[i.flavor].name : "Lolflix"), icon: "play", hint: "Version " + i.versionName, onSelect: () => send("lolishOpen", { pkg: i.pkg }) });
    }
    if (latest) {
      for (const a of latest.assets || []) {
        const have = installed2.find((i) => i.flavor === a.flavor);
        const newer = !have || have.versionName !== latest.version;
        items.push({
          label: (have ? newer ? "Update " : "Reinstall " : "Install ") + (FLAVORS[a.flavor] && FLAVORS[a.flavor].name || a.flavor),
          icon: "download",
          hint: [(FLAVORS[a.flavor] || {}).hint, mb(a.size)].filter(Boolean).join("  ·  "),
          onSelect: () => install(a, latest.version)
        });
      }
      if (latest.notes) items.push({ label: "What's new in " + latest.version, icon: "info", onSelect: () => message(latest.version, latest.notes.slice(0, 1200)) });
    }
    openDialog({ title: "Lolflix", icon: "movie", subtitle: "Lolish’s Manager · Jellyfin for Android TV", body: h("div", { class: "lt-jf-status" }, lines.join("\n")), items, wide: true });
  }
  function install(asset, version) {
    const p = progress("Downloading " + version, (FLAVORS[asset.flavor] || {}).name || asset.name, () => send("cancelDownload", { id: "lolish" }));
    const off = onEvent("download", (ev) => {
      if (!ev || ev.id !== "lolish") return;
      if (ev.state === "downloading") p.set(ev.percent, mb(ev.done) + (ev.total ? " of " + mb(ev.total) : ""));
      else if (ev.state === "installing") p.set(100, "Opening the installer…");
      else if (ev.state === "done" || ev.state === "error" || ev.state === "cancelled") {
        off();
        p.close();
        if (ev.state === "error") failed(ev.message, () => install(asset, version));
      }
    });
    call("lolishInstall", { url: asset.url, size: asset.size, flavor: asset.flavor }, 15 * 60 * 1e3).catch((e) => {
      off();
      p.close();
      failed(e.message, () => install(asset, version));
    });
  }
  function failed(msg, retry) {
    if (msg === "permission") {
      confirm(
        "Allow installing apps",
        'Android needs your OK before Loltube can install apps.\n\nOn the next screen turn on "Allow from this source" for Loltube, then press Back and try again.',
        "Open settings",
        () => send("openInstallPermission"),
        { icon: "shield" }
      );
      return;
    }
    confirm("Download failed", msg || "Something went wrong.", "Try again", retry, { icon: "info" });
  }

  // userscript/src/ui/manager.js
  var APPS = [
    { id: "lolish", name: "Lolflix", hint: "Jellyfin for Android TV: your Lolish server, Live TV, Li’Server downloads", icon: "movie", open: () => openJellyfin() },
    { id: "loltab", name: "Loltab", hint: "Web browser for Android TV, in the Lolish look", icon: "link", repo: "specula-news/loltab", packages: ["app.loltab.browser"], apk: "^loltab.*\\.apk$" }
  ];
  function mb2(bytes) {
    return bytes > 0 ? Math.round(bytes / (1024 * 1024)) + " MB" : "";
  }
  function openManagerApp(app2) {
    if (app2.open) return app2.open();
    const page = "https://github.com/" + app2.repo + "/releases/latest";
    if (!isAndroid) {
      message(app2.name, app2.hint + ".\n\nGet it on your Android TV from:\n" + page);
      return;
    }
    const wait = openDialog({ title: "Lolish's Manager", subtitle: "Looking for the newest " + app2.name + "…", icon: app2.icon, buttons: [{ label: "Cancel" }] });
    call("appStatus", { repo: app2.repo, packages: app2.packages, apk: app2.apk }, 25e3).then(
      (st) => {
        wait.close();
        show2(app2, st || {});
      },
      (e) => {
        wait.close();
        show2(app2, { error: e.message });
      }
    );
  }
  function show2(app2, st) {
    const installed2 = st.installed || [];
    const latest = st.latest || null;
    const lines = [];
    lines.push(installed2.length ? "On this TV: " + installed2.map((i) => i.versionName).join(", ") : "Not installed on this TV yet.");
    if (latest && latest.assets && latest.assets.length) lines.push("Newest: " + latest.version);
    else if (st.error) lines.push("Couldn't reach GitHub (" + st.error + ").");
    else lines.push(app2.name + " has no release yet. It shows up here as soon as its first version is on GitHub.");
    const items = [];
    for (const i of installed2) items.push({ label: "Open " + app2.name, icon: "play", hint: "Version " + i.versionName, onSelect: () => send("appOpen", { pkg: i.pkg }) });
    if (latest) {
      const a = (latest.assets || [])[0];
      if (a) {
        const have = installed2[0];
        const newer = !have || have.versionName !== latest.version;
        items.push({ label: (have ? newer ? "Update to " : "Reinstall " : "Install ") + latest.version, icon: "download", hint: mb2(a.size), onSelect: () => install2(app2, a, latest.version) });
      }
      if (latest.notes) items.push({ label: "What's new in " + latest.version, icon: "info", onSelect: () => message(latest.version, latest.notes.slice(0, 1200)) });
    }
    openDialog({ title: app2.name, icon: app2.icon, subtitle: "Lolish’s Manager · " + app2.hint, body: h("div", { class: "lt-jf-status" }, lines.join("\n")), items, wide: true });
  }
  function install2(app2, asset, version) {
    const p = progress("Downloading " + app2.name + " " + version, asset.name, () => send("cancelDownload", { id: app2.id }));
    const off = onEvent("download", (ev) => {
      if (!ev || ev.id !== app2.id) return;
      if (ev.state === "downloading") p.set(ev.percent, mb2(ev.done) + (ev.total ? " of " + mb2(ev.total) : ""));
      else if (ev.state === "installing") p.set(100, "Opening the installer…");
      else if (ev.state === "done" || ev.state === "error" || ev.state === "cancelled") {
        off();
        p.close();
        if (ev.state === "error") failed(ev.message, () => install2(app2, asset, version));
      }
    });
    call("appInstall", { id: app2.id, url: asset.url, size: asset.size }, 15 * 60 * 1e3).catch((e) => {
      off();
      p.close();
      failed(e.message, () => install2(app2, asset, version));
    });
  }

  // userscript/src/ui/player.js
  var DEFAULT_LAYOUT = {
    left: ["channel", "subscribe", "bell"],
    center: ["back10", "play", "fwd10", "next"],
    right: ["like", "dislike", "comments", "description", "later", "subs", "speed", "quality", "more", "home"]
  };
  var GROUPS = ["left", "center", "right"];
  var KEEP = { play: true, more: true };
  var CC_LANGS = [
    ["sv", "Svenska"],
    ["en", "English"],
    ["no", "Norsk"],
    ["da", "Dansk"],
    ["fi", "Suomi"],
    ["de", "Deutsch"],
    ["fr", "Français"],
    ["es", "Español"],
    ["it", "Italiano"],
    ["nl", "Nederlands"],
    ["pl", "Polski"],
    ["pt", "Português"],
    ["bs", "Bosanski"],
    ["hr", "Hrvatski"],
    ["sr", "Српски"],
    ["tr", "Türkçe"],
    ["ar", "العربية"],
    ["fa", "فارسی"],
    ["ru", "Русский"],
    ["uk", "Українська"],
    ["ja", "日本語"],
    ["ko", "한국어"],
    ["zh-Hans", "中文"]
  ];
  var QUALITY_NAMES = {
    highres: "4320p 8K",
    hd2160: "2160p 4K",
    hd1440: "1440p",
    hd1080: "1080p",
    hd720: "720p",
    large: "480p",
    medium: "360p",
    small: "240p",
    tiny: "144p",
    auto: "Automatic"
  };
  var SPEEDS = [0.25, 0.5, 0.75, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
  function fmtTime(t) {
    if (!isFinite(t) || t < 0) t = 0;
    t = Math.floor(t);
    const s = t % 60;
    const m = Math.floor(t / 60) % 60;
    const hr = Math.floor(t / 3600);
    const ss = (s < 10 ? "0" : "") + s;
    return hr ? hr + ":" + (m < 10 ? "0" : "") + m + ":" + ss : m + ":" + ss;
  }
  function createPlayer(ctl2) {
    let info = null;
    let open2 = false;
    let sc = null;
    let openedAt = 0;
    let started = false;
    let lastT = null;
    let lastAdvance = 0;
    let controlsOn = false;
    let hideTimer = null;
    let tickTimer = null;
    let endState = null;
    let upNext = null;
    let related = [];
    let markersKey = "";
    let errorShown = false;
    let interruptAt = 0;
    const scrub = { target: null, last: 0, count: 0, timer: null };
    let meta = null;
    let act = { like: null, subscribed: null, later: false };
    let cc = null;
    let ccTried = 0;
    const poster = img(null, null, "lt-pl-poster");
    const posterShade = h("div", { class: "lt-pl-poster-shade" });
    const spinner = h("div", { class: "lt-pl-spin" }, h("div", { class: "lt-spinner" }));
    const flash = h("div", { class: "lt-pl-flash" });
    const tap = h("div", { class: "lt-pl-tap" });
    const titleEl = h("div", { class: "lt-pl-title" });
    const subEl = h("div", { class: "lt-pl-sub" });
    const clock = clockEl("lt-pl-clock");
    const top = h("div", { class: "lt-pl-top" }, h("div", { class: "lt-pl-heading" }, titleEl, subEl), clock);
    const buf = h("div", { class: "lt-pl-buf" });
    const played = h("div", { class: "lt-pl-played" });
    const marks = h("div", { class: "lt-pl-marks" });
    const knob = h("div", { class: "lt-pl-knob" });
    const scrubLabel = h("div", { class: "lt-pl-scrub" });
    const track = h("div", { class: "lt-pl-track" }, buf, marks, played, knob, scrubLabel);
    const bar = h("div", { class: "lt-f lt-pl-bar", data: { role: "bar" } }, track);
    const curEl = h("span", { class: "lt-pl-cur" }, "0:00");
    const durEl = h("span", { class: "lt-pl-dur" }, "");
    const times = h("div", { class: "lt-pl-times" }, curEl, durEl);
    const btn = (role, ic, label, fn, cls) => {
      const b = h("div", { class: "lt-f lt-pl-btn" + (cls ? " " + cls : ""), data: { role }, title: label }, icon(ic));
      onActivate(
        b,
        () => {
          poke();
          fn(b);
        },
        () => editButtons(role)
      );
      return b;
    };
    const chip = (role, cls, fn, ...kids) => {
      const b = h("div", { class: "lt-f lt-pl-chip " + cls, data: { role } }, ...kids);
      onActivate(
        b,
        () => {
          poke();
          fn(b);
        },
        () => editButtons(role)
      );
      return b;
    };
    const back10 = btn("back10", "replay", "Back", () => seekBy(-step2()), "lt-pl-seekbtn");
    back10.appendChild(h("span", { class: "lt-pl-num" }, ""));
    const playBtn = btn("play", "pause", "Play / pause", () => togglePlay(), "lt-pl-main");
    const fwd10 = btn("fwd10", "replay", "Forward", () => seekBy(step2()), "lt-pl-seekbtn lt-pl-fwd");
    fwd10.appendChild(h("span", { class: "lt-pl-num" }, ""));
    const nextBtn = btn("next", "skip", "Next video", () => upNext && ctl2.play(upNext));
    const subsBtn = btn("subs", "subtitles", "Subtitles", () => subtitlesMenu());
    const speedBtn = btn("speed", "speed", "Speed", () => speedMenu());
    const qualityBtn = btn("quality", "hd", "Quality", () => qualityMenu());
    const moreBtn = btn("more", "tune", "More", () => moreMenu());
    const homeBtn = btn("home", "home", "Loltube Home", () => exit());
    const chipPic = h("div", { class: "lt-pl-chip-pic" });
    const chipName = h("span", { class: "lt-pl-chip-name" });
    const channelBtn = chip("channel", "lt-pl-channel", () => openChannel(), chipPic, chipName);
    const subLabel = h("span", null, "Subscribe");
    const subscribeBtn = chip("subscribe", "lt-pl-subscribe", () => toggleSubscribe(), subLabel);
    const bellBtn = btn("bell", "bell", "Notifications", () => bellMenu());
    const likeCount = h("span", { class: "lt-pl-count" });
    const likeBtn = btn("like", "thumbUp", "Like", () => doRate("like"));
    likeBtn.appendChild(likeCount);
    const dislikeBtn = btn("dislike", "thumbDown", "Dislike", () => doRate("dislike"));
    const commentsBtn = btn("comments", "comment", "Comments", () => openComments());
    const descBtn = btn("description", "description", "Description", () => openDescription());
    const laterBtn = btn("later", "watchLater", "Watch later", () => toggleLater());
    channelBtn.setAttribute("title", "Channel");
    subscribeBtn.setAttribute("title", "Subscribe");
    const ROLES = {
      home: homeBtn,
      channel: channelBtn,
      subscribe: subscribeBtn,
      bell: bellBtn,
      back10,
      play: playBtn,
      fwd10,
      next: nextBtn,
      like: likeBtn,
      dislike: dislikeBtn,
      comments: commentsBtn,
      description: descBtn,
      later: laterBtn,
      subs: subsBtn,
      speed: speedBtn,
      quality: qualityBtn,
      more: moreBtn
    };
    const groupEls = { left: h("div", { class: "lt-pl-group lt-pl-left" }), center: h("div", { class: "lt-pl-group lt-pl-center" }), right: h("div", { class: "lt-pl-group lt-pl-right" }) };
    const buttons = h("div", { class: "lt-pl-buttons" }, groupEls.left, groupEls.center, groupEls.right);
    const ccText = h("span");
    const ccBox = h("div", { class: "lt-pl-cc lt-hidden" }, ccText);
    const relTrack = h("div", { class: "lt-pl-rel-track lt-scrollx" });
    const relRow = h("div", { class: "lt-pl-related lt-hidden" }, h("div", { class: "lt-pl-rel-title" }, "Up next"), relTrack);
    const bottom = h("div", { class: "lt-pl-bottom" }, bar, times, buttons, relRow);
    const sbPill = h("div", { class: "lt-pl-sbpill lt-hidden" });
    const endBox = h("div", { class: "lt-pl-end lt-hidden" });
    const root = h("div", { class: "lt-player" }, poster, posterShade, tap, spinner, flash, ccBox, top, bottom, sbPill, endBox);
    layer("player").appendChild(root);
    function layoutNow() {
      const saved = get("playerLayout") || {};
      const hidden = get("playerHidden") || [];
      const lay = { left: [], center: [], right: [] };
      const used = {};
      for (const r of hidden) used[r] = 1;
      for (const g of GROUPS) for (const r of saved[g] || DEFAULT_LAYOUT[g]) if (ROLES[r] && !used[r]) lay[g].push(r), used[r] = 1;
      for (const g of GROUPS) for (const r of DEFAULT_LAYOUT[g]) if (!used[r]) lay[g].push(r), used[r] = 1;
      return lay;
    }
    function renderButtons() {
      const lay = layoutNow();
      for (const g of GROUPS) {
        clear(groupEls[g]);
        for (const r of lay[g]) groupEls[g].appendChild(ROLES[r]);
      }
      root.style.setProperty("--pl-s", String(Math.max(30, Math.min(150, Number(get("playerButtonSize")) || 60)) / 100));
    }
    renderButtons();
    onChange2((key) => {
      if (key === "*" || /^player(Layout|Hidden|ButtonSize)$/.test(key)) renderButtons();
      if (key === "ccSize" || key === "*") root.style.setProperty("--cc-s", String((Number(get("ccSize")) || 100) / 100));
    });
    root.style.setProperty("--cc-s", String((Number(get("ccSize")) || 100) / 100));
    let editing = null;
    function editButtons(role) {
      if (editing || !open2) return;
      const target = ROLES[role];
      const rows = [
        { id: "move", label: "Move", hint: "◀ ▶" },
        { id: "size", label: "Size", hint: "◀ ▶" },
        !KEEP[role] && { id: "hide", label: "Hide this button" },
        (get("playerHidden") || []).length && { id: "show", label: "Show hidden buttons" },
        { id: "reset", label: "Start over" },
        { id: "done", label: "Done" }
      ].filter(Boolean);
      const items = rows.map((r) => {
        const el = h("div", { class: "lt-f lt-pl-edit-item", data: { id: r.id } }, h("span", null, r.label), r.hint ? h("span", { class: "lt-pl-edit-hint" }, r.hint) : null);
        onActivate(el, () => act2(r.id));
        return el;
      });
      const sizeLabel = h("span", { class: "lt-pl-edit-size" });
      const panel = h("div", { class: "lt-pl-edit" }, h("div", { class: "lt-pl-edit-title" }, icon("move"), h("span", null, (target.getAttribute("title") || role) + ""), sizeLabel), items);
      root.appendChild(panel);
      target.classList.add("lt-pl-editing");
      clearTimeout(hideTimer);
      const place = () => {
        const m = getMetrics();
        const rr = root.getBoundingClientRect();
        const tr = target.getBoundingClientRect();
        const x = (tr.left + tr.width / 2 - rr.left) / m.scale;
        const w = 420;
        panel.style.left = Math.max(30, Math.min(rr.width / m.scale - w - 30, x - w / 2)) + "px";
        panel.style.bottom = (rr.bottom - tr.top) / m.scale + 24 + "px";
        sizeLabel.textContent = (Number(get("playerButtonSize")) || 60) + "%";
      };
      place();
      const close = () => {
        esc.close();
        panel.remove();
        target.classList.remove("lt-pl-editing");
        editing = null;
        if (target.isConnected) setFocus(root, target);
        else setFocus(root, playBtn);
        poke();
      };
      const act2 = (id) => {
        if (id === "done") return close();
        if (id === "hide") {
          set("playerHidden", (get("playerHidden") || []).concat([role]));
          renderButtons();
          toast("Button hidden. Hold OK on any button › Show hidden buttons.", { icon: "hide" });
          return close();
        }
        if (id === "show") {
          close();
          const hidden = get("playerHidden") || [];
          openDialog({
            title: "Hidden buttons",
            items: hidden.map((r) => ({
              label: ROLES[r] ? ROLES[r].getAttribute("title") || r : r,
              icon: "show",
              onSelect: () => {
                set("playerHidden", (get("playerHidden") || []).filter((x) => x !== r));
                renderButtons();
              }
            }))
          });
          return;
        }
        if (id === "reset") {
          set("playerLayout", null);
          set("playerHidden", []);
          set("playerButtonSize", 60);
          renderButtons();
          place();
        }
      };
      const esc = openScope(panel, {
        name: "player-edit",
        onBack: close,
        onKey: (key) => {
          const cur = esc && esc.current();
          const id = cur && cur.getAttribute("data-id");
          if (key !== "left" && key !== "right") return false;
          const dir = key === "left" ? -1 : 1;
          if (id === "move") moveButton(role, dir);
          else if (id === "size") set("playerButtonSize", Math.max(30, Math.min(150, (Number(get("playerButtonSize")) || 60) + dir * 10)));
          renderButtons();
          place();
          return true;
        }
      });
      editing = esc;
      esc.focusFirst();
    }
    function moveButton(role, dir) {
      const lay = layoutNow();
      let g = GROUPS.find((x) => lay[x].indexOf(role) >= 0);
      if (!g) return;
      const arr = lay[g];
      const i = arr.indexOf(role);
      const j = i + dir;
      arr.splice(i, 1);
      if (j >= 0 && j <= arr.length) arr.splice(j, 0, role);
      else {
        const ng = GROUPS[GROUPS.indexOf(g) + dir];
        if (!ng) arr.splice(i, 0, role);
        else if (dir > 0) lay[ng].unshift(role);
        else lay[ng].push(role);
      }
      set("playerLayout", lay);
    }
    const step2 = () => Number(get("seekStep")) || 10;
    const vid = () => video();
    const ytp = () => player();
    function duration() {
      const v = vid();
      if (v && isFinite(v.duration) && v.duration > 0) return v.duration;
      const p = ytp();
      try {
        if (p && p.getDuration) return p.getDuration() || 0;
      } catch (e) {
      }
      return 0;
    }
    function now() {
      const v = vid();
      return v ? v.currentTime : 0;
    }
    function isPaused() {
      const v = vid();
      return !v || v.paused;
    }
    function togglePlay() {
      const v = vid();
      const p = ytp();
      if (!v) return;
      try {
        if (v.paused) {
          if (p && p.playVideo) p.playVideo();
          else v.play();
          showFlash("play");
        } else {
          if (p && p.pauseVideo) p.pauseVideo();
          else v.pause();
          showFlash("pause");
        }
      } catch (e) {
        if (v.paused) v.play();
        else v.pause();
      }
      setTimeout(updatePlayIcon, 60);
    }
    function seekTo(t) {
      const d = duration();
      t = Math.max(0, d ? Math.min(d - 0.5, t) : t);
      const p = ytp();
      try {
        if (p && p.seekTo) p.seekTo(t, true);
        else vid().currentTime = t;
      } catch (e) {
        const v = vid();
        if (v) v.currentTime = t;
      }
    }
    function seekBy(d) {
      seekTo(now() + d);
      showFlash(d < 0 ? "back" : "fwd", (d > 0 ? "+" : "−") + Math.abs(d) + " s");
    }
    let flashTimer = null;
    function showFlash(kind, text) {
      clear(flash);
      const ic = kind === "back" ? "replay" : kind === "fwd" ? "replay" : kind;
      flash.appendChild(icon(ic, kind === "fwd" ? "lt-flip" : ""));
      if (text) flash.appendChild(h("span", null, text));
      flash.className = "lt-pl-flash lt-on lt-pl-flash-" + kind;
      clearTimeout(flashTimer);
      flashTimer = setTimeout(() => flash.className = "lt-pl-flash", 650);
    }
    function showControls(focusRole) {
      if (!controlsOn) {
        controlsOn = true;
        root.classList.add("lt-pl-on");
      }
      if (focusRole && sc) {
        const el = root.querySelector('.lt-f[data-role="' + focusRole + '"]');
        if (el) setFocus(root, el);
      }
      poke();
    }
    function hideControls() {
      controlsOn = false;
      root.classList.remove("lt-pl-on");
      clearTimeout(hideTimer);
    }
    function poke() {
      clearTimeout(hideTimer);
      const s = Number(get("controlsSeconds")) || 5;
      hideTimer = setTimeout(() => {
        if (open2 && !isPaused() && scrub.target == null && !endState) hideControls();
        else if (open2) poke();
      }, s * 1e3);
    }
    function scrubBy(dir) {
      const d = duration();
      if (!d) return;
      const t = Date.now();
      scrub.count = t - scrub.last < 600 ? scrub.count + 1 : 0;
      scrub.last = t;
      const mult = scrub.count > 24 ? 6 : scrub.count > 10 ? 3 : 1;
      const base = scrub.target == null ? now() : scrub.target;
      scrub.target = Math.max(0, Math.min(d - 1, base + dir * step2() * mult));
      root.classList.add("lt-pl-scrubbing");
      drawBar();
      clearTimeout(scrub.timer);
      scrub.timer = setTimeout(commitScrub, 700);
    }
    function commitScrub() {
      clearTimeout(scrub.timer);
      if (scrub.target == null) return;
      seekTo(scrub.target);
      scrub.target = null;
      root.classList.remove("lt-pl-scrubbing");
      drawBar();
    }
    function onKey(key) {
      if (key === "red" || key === "menu") {
        ctl2.openSettings("player");
        return true;
      }
      if (key === "ff" || key === "rew") {
        if (!endState) seekBy(key === "rew" ? -step2() : step2());
        return true;
      }
      if (key === "nexttrack") {
        if (upNext) ctl2.play(upNext);
        return true;
      }
      if (key === "prevtrack") {
        seekTo(0);
        return true;
      }
      if (endState) {
        if (key === "back") {
          exit();
          return true;
        }
        stopCountdown(true);
        return false;
      }
      const pill = sbPill.__seg && !sbPill.classList.contains("lt-hidden");
      if (!controlsOn) {
        if (key === "ok" && pill) {
          skipSegment(sbPill.__seg);
          sbPill.classList.add("lt-hidden");
          return true;
        }
        if (key === "ok" || key === "playpause" || key === "play" || key === "pause") {
          togglePlay();
          if (isPaused() || key === "ok") showControls("play");
          return true;
        }
        if (key === "left" || key === "right") {
          showControls("bar");
          scrubBy(key === "left" ? -1 : 1);
          return true;
        }
        if (key === "up" || key === "down" || key === "longok") {
          showControls("play");
          return true;
        }
        if (key === "back" || key === "green") {
          exit();
          return true;
        }
        if (key === "yellow") {
          subtitlesMenu();
          return true;
        }
        if (key === "blue") {
          qualityMenu();
          return true;
        }
        return true;
      }
      poke();
      if (key === "back") {
        if (scrub.target != null) {
          scrub.target = null;
          root.classList.remove("lt-pl-scrubbing");
          drawBar();
          return true;
        }
        hideControls();
        return true;
      }
      if (key === "green") {
        exit();
        return true;
      }
      if (key === "playpause" || key === "play" || key === "pause") {
        togglePlay();
        return true;
      }
      const cur = sc && sc.current();
      if (cur === bar) {
        if (key === "left" || key === "right") {
          scrubBy(key === "left" ? -1 : 1);
          return true;
        }
        if (key === "ok") {
          if (scrub.target != null) commitScrub();
          else togglePlay();
          return true;
        }
        if (key === "up") {
          hideControls();
          return true;
        }
      }
      return false;
    }
    function drawBar() {
      const d = duration();
      const t = scrub.target != null ? scrub.target : now();
      const pct2 = d ? Math.max(0, Math.min(100, t / d * 100)) : 0;
      played.style.width = pct2 + "%";
      knob.style.left = pct2 + "%";
      scrubLabel.style.left = pct2 + "%";
      scrubLabel.textContent = scrub.target != null ? fmtTime(scrub.target) : "";
      const v = vid();
      let b = 0;
      if (v && d) {
        try {
          for (let i = 0; i < v.buffered.length; i++) {
            if (v.buffered.start(i) <= v.currentTime + 1 && v.buffered.end(i) >= v.currentTime) b = v.buffered.end(i);
          }
        } catch (e) {
        }
      }
      buf.style.width = (d ? Math.min(100, b / d * 100) : 0) + "%";
      curEl.textContent = fmtTime(t);
      durEl.textContent = d ? fmtTime(d) : "";
    }
    function drawMarkers2() {
      const d = duration();
      const segs = info && get("sponsorBlock") && get("sbMarkers") ? currentSegments(info.videoId) : [];
      const key = (info && info.videoId) + ":" + segs.length + ":" + Math.round(d);
      if (key === markersKey) return;
      markersKey = key;
      clear(marks);
      if (!d) return;
      const modes = get("sbCategories") || {};
      for (const s of segs) {
        if (modes[s.category] === "off") continue;
        const left = s.segment[0] / d * 100;
        const width = Math.max(0.4, (s.segment[1] - s.segment[0]) / d * 100);
        marks.appendChild(h("div", { class: "lt-pl-mark", style: { left: left + "%", width: width + "%", background: (CATEGORIES[s.category] || {}).color || "#fff" } }));
      }
    }
    function drawSbPill() {
      const segs = info && get("sponsorBlock") ? currentSegments(info.videoId) : [];
      const t = now();
      const modes = get("sbCategories") || {};
      const seg = segs.find((s) => modes[s.category] === "show" && t >= s.segment[0] && t < s.segment[1] - 1);
      if (!seg) {
        sbPill.classList.add("lt-hidden");
        sbPill.__seg = null;
        return;
      }
      if (sbPill.__seg !== seg) {
        sbPill.__seg = seg;
        clear(sbPill);
        sbPill.appendChild(icon("skip"));
        sbPill.appendChild(h("span", null, "OK: Skip " + ((CATEGORIES[seg.category] || {}).name || "segment").toLowerCase()));
        sbPill.classList.remove("lt-hidden");
      }
    }
    sbPill.addEventListener("click", () => {
      if (sbPill.__seg) skipSegment(sbPill.__seg);
      sbPill.classList.add("lt-hidden");
    });
    function updatePlayIcon() {
      const paused = isPaused();
      if (playBtn.__paused === paused) return;
      playBtn.__paused = paused;
      playBtn.replaceChild(icon(paused ? "play" : "pause"), playBtn.firstChild);
      root.classList.toggle("lt-pl-paused", paused);
    }
    function setInfo(next2) {
      info = Object.assign({ videoId: null, title: "", channel: "", thumb: null }, next2 || {});
      meta = null;
      act = { like: null, subscribed: null, later: false };
      cc = null;
      ccTried = 0;
      drawCaptions();
      applyMeta();
      titleEl.textContent = info.title || "";
      subEl.textContent = info.channel || "";
      poster.src = info.videoId ? bigThumb({ videoId: info.videoId }) : info.thumb || "";
      poster.onerror = () => {
        if (info.videoId) poster.src = fallbackThumb({ videoId: info.videoId });
      };
      markersKey = "";
      related = [];
      upNext = null;
      clear(relTrack);
      relRow.classList.add("lt-hidden");
      nextBtn.classList.add("lt-hidden");
      if (info.videoId) {
        loadRelated(info.videoId);
        if (get("deArrow")) {
          const id = info.videoId;
          branding(id).then((b) => {
            if (b && b.title && info && info.videoId === id) {
              info.title = b.title;
              titleEl.textContent = b.title;
            }
          });
        }
      }
    }
    function fillFromPlayer() {
      const p = ytp();
      if (!p || !p.getVideoData || !info) return;
      try {
        const d = p.getVideoData() || {};
        if (!info.title && d.title) {
          info.title = d.title;
          titleEl.textContent = d.title;
        }
        if (!info.channel && d.author) {
          info.channel = d.author;
          subEl.textContent = d.author;
        }
      } catch (e) {
      }
    }
    function findAutoplay(node, depth) {
      if (!node || typeof node !== "object" || depth > 12) return null;
      if (node.autoplayVideo && node.autoplayVideo.watchEndpoint) return node.autoplayVideo;
      for (const k in node) {
        const v = node[k];
        if (v && typeof v === "object") {
          const r = findAutoplay(v, depth + 1);
          if (r) return r;
        }
      }
      return null;
    }
    function loadRelated(id) {
      next(id).then((resp) => {
        if (!info || info.videoId !== id) return;
        const rows = extractPage(resp).rows;
        const cards = [];
        const seen = {};
        for (const r of rows) {
          for (const c of r.cards) {
            if (!c.videoId || c.videoId === id || seen[c.videoId] || c.kind === "channel") continue;
            seen[c.videoId] = 1;
            cards.push(c);
          }
        }
        related = cards.slice(0, 16);
        meta = parseNext(resp);
        applyMeta();
        const auto = findAutoplay(resp, 0);
        const autoId = auto && auto.watchEndpoint.videoId;
        upNext = autoId && related.find((c) => c.videoId === autoId) || (autoId ? { videoId: autoId, title: "", command: auto, kind: "video" } : related[0] || null);
        if (!info.title || !info.channel) {
          try {
            const ctx = JSON.stringify(resp);
            const m = ctx.match(/"videoPrimaryInfoRenderer"[\s\S]{0,400}?"text":"([^"]+)"/);
            if (m && !info.title) {
              info.title = JSON.parse('"' + m[1] + '"');
              titleEl.textContent = info.title;
            }
          } catch (e) {
          }
        }
        renderRelated();
      }).catch(() => {
      });
    }
    function relCard(c) {
      const el = h(
        "div",
        { class: "lt-f lt-pl-card" },
        h("div", { class: "lt-pl-card-thumb" }, img(c.thumb || fallbackThumb(c), fallbackThumb(c)), c.duration ? h("div", { class: "lt-dur" }, c.duration) : null),
        h("div", { class: "lt-pl-card-title" }, c.title)
      );
      onActivate(el, () => ctl2.play(c));
      return el;
    }
    function renderRelated() {
      clear(relTrack);
      nextBtn.classList.toggle("lt-hidden", !upNext);
      if (!get("playerRelated") || !related.length) {
        relRow.classList.add("lt-hidden");
        return;
      }
      related.forEach((c) => relTrack.appendChild(relCard(c)));
      relRow.classList.remove("lt-hidden");
    }
    function details() {
      const v = info && info.videoId ? videoInfo(info.videoId) : null;
      return v && v.details || null;
    }
    function channelId() {
      const d = details();
      return meta && meta.channelId || d && d.channelId || null;
    }
    function likeState() {
      return act.like || meta && meta.like || "INDIFFERENT";
    }
    function subscribed() {
      return act.subscribed != null ? act.subscribed : !!(meta && meta.subscribed);
    }
    function applyMeta() {
      const d = details();
      const name = meta && meta.channel || d && d.author || info && info.channel || "";
      chipName.textContent = name;
      clear(chipPic);
      if (meta && meta.avatar) chipPic.appendChild(img(meta.avatar, null, "lt-pl-chip-img"));
      else chipPic.textContent = name ? name.trim().charAt(0).toUpperCase() : "";
      channelBtn.classList.toggle("lt-hidden", !name);
      const subd = subscribed();
      subLabel.textContent = subd ? "Subscribed" : "Subscribe";
      subscribeBtn.classList.toggle("lt-on", subd);
      subscribeBtn.classList.toggle("lt-hidden", !channelId());
      bellBtn.classList.toggle("lt-hidden", !subd);
      const l = likeState();
      likeBtn.classList.toggle("lt-on", l === "LIKE");
      dislikeBtn.classList.toggle("lt-on", l === "DISLIKE");
      likeCount.textContent = meta && meta.likeCount || "";
      laterBtn.classList.toggle("lt-on", !!act.later);
    }
    function needAccount(what) {
      if (signedIn2() === true) return false;
      toast("Sign in to " + what + ".", { icon: "account" });
      if (ctl2.signIn) ctl2.signIn();
      return true;
    }
    const failed2 = () => toast("YouTube didn’t take that. Try again in a moment.", { icon: "info" });
    function doRate(how) {
      if (!info || !info.videoId || needAccount(how === "like" ? "like videos" : "dislike videos")) return;
      const before = act.like;
      const target = likeState() === how.toUpperCase() ? "INDIFFERENT" : how.toUpperCase();
      act.like = target;
      applyMeta();
      toast(target === "LIKE" ? "Liked" : target === "DISLIKE" ? "Disliked" : "Removed", { icon: how === "like" ? "thumbUp" : "thumbDown" });
      rate(info.videoId, target === "INDIFFERENT" ? "none" : how).catch(() => {
        act.like = before;
        applyMeta();
        failed2();
      });
    }
    function toggleSubscribe() {
      const id = channelId();
      if (!id || needAccount("subscribe")) return;
      const name = chipName.textContent || "this channel";
      const go2 = (on) => {
        act.subscribed = on;
        applyMeta();
        toast(on ? "Subscribed to " + name : "Unsubscribed", { icon: "subscriptions" });
        subscribe(id, on).catch(() => {
          act.subscribed = !on;
          applyMeta();
          failed2();
        });
      };
      if (subscribed()) confirm("Unsubscribe?", "Stop following " + name + "?", "Unsubscribe", () => go2(false), { icon: "subscriptions" });
      else go2(true);
    }
    function bellMenu() {
      if (needAccount("change notifications")) return;
      const opts = meta && meta.bell || [];
      if (!opts.length) {
        toast("YouTube didn’t send the bell choices for this channel.", { icon: "bell" });
        return;
      }
      openDialog({
        title: "Notifications",
        icon: "bell",
        subtitle: chipName.textContent || null,
        items: opts.map((o) => ({
          label: o.label,
          icon: /NONE|OFF/.test(o.icon) ? "bellOff" : /ACTIVE|ALL/.test(o.icon) ? "bellRing" : "bell",
          selected: o.selected,
          onSelect: () => {
            opts.forEach((x) => x.selected = x === o);
            setBell(o.params).then(() => toast(o.label, { icon: "bell" }), failed2);
          }
        }))
      });
    }
    function toggleLater() {
      if (!info || !info.videoId || needAccount("save videos")) return;
      const add = !act.later;
      act.later = add;
      applyMeta();
      toast(add ? "Saved to Watch later" : "Removed from Watch later", { icon: "watchLater" });
      watchLater(info.videoId, add).catch(() => {
        act.later = !add;
        applyMeta();
        failed2();
      });
    }
    function openChannel() {
      const id = channelId();
      if (!id) return toast("No channel for this video yet.", { icon: "info" });
      if (ctl2.openChannel) ctl2.openChannel(chipName.textContent || "Channel", id);
    }
    function sidePanel(title, ic, fill2) {
      const list = h("div", { class: "lt-pl-panel-list lt-scrolly" });
      const panel = h("div", { class: "lt-pl-panel" }, h("div", { class: "lt-pl-panel-head" }, icon(ic), h("span", null, title)), list);
      root.appendChild(panel);
      hideControls();
      root.classList.add("lt-pl-paneled");
      let psc = null;
      const close = () => {
        psc.close();
        panel.remove();
        root.classList.remove("lt-pl-paneled");
        showControls(null);
      };
      psc = openScope(panel, {
        name: "player-panel",
        onBack: close,
        onKey: (key) => {
          if (key === "left" || key === "green") {
            close();
            return true;
          }
          if (key === "playpause") {
            togglePlay();
            return true;
          }
          return false;
        }
      });
      fill2(list, psc);
      return { list, scope: psc, close };
    }
    function panelItem(cls, ...kids) {
      return h("div", { class: "lt-f lt-pl-panel-item " + (cls || "") }, ...kids);
    }
    function openDescription() {
      const d = details();
      const text = meta && meta.description || d && d.shortDescription || "";
      sidePanel("Description", "description", (list, psc) => {
        const facts = [meta && meta.views || (d && d.viewCount ? Number(d.viewCount).toLocaleString() + " views" : ""), meta && meta.date || ""].filter(Boolean).join("  •  ");
        list.appendChild(panelItem("lt-pl-panel-top", h("div", { class: "lt-pl-panel-title" }, info && info.title || ""), h("div", { class: "lt-pl-panel-meta" }, [chipName.textContent, facts].filter(Boolean).join("  •  "))));
        const paras = text.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
        if (!paras.length) list.appendChild(panelItem("", h("div", { class: "lt-pl-panel-text lt-dim" }, "This video has no description.")));
        for (const t of paras) list.appendChild(panelItem("", h("div", { class: "lt-pl-panel-text" }, t)));
        psc.focusFirst();
      });
    }
    function commentEl(c) {
      const pic = c.avatar ? img(c.avatar, null, "lt-pl-cm-pic") : h("div", { class: "lt-pl-cm-pic" }, (c.author || "?").replace(/^@/, "").charAt(0).toUpperCase());
      return panelItem(
        "lt-pl-cm",
        pic,
        h(
          "div",
          { class: "lt-pl-cm-body" },
          h("div", { class: "lt-pl-cm-head" }, h("b", null, c.author || ""), c.time ? h("span", null, "  •  " + c.time) : null),
          h("div", { class: "lt-pl-panel-text" }, c.text),
          c.likes || c.replies ? h("div", { class: "lt-pl-cm-foot" }, c.likes ? h("span", null, icon("thumbUp"), " " + c.likes) : null, c.replies ? h("span", null, icon("comment"), " " + c.replies) : null) : null
        )
      );
    }
    function openComments() {
      if (!info || !info.videoId) return;
      const id = info.videoId;
      sidePanel("Comments" + (meta && meta.commentsCount ? " · " + meta.commentsCount : ""), "comment", (list, psc) => {
        const wait = h("div", { class: "lt-pl-panel-wait" }, h("div", { class: "lt-spinner" }));
        list.appendChild(wait);
        let next2 = null;
        let viaWeb = false;
        let busy = false;
        const add = (comments) => {
          for (const c of comments) {
            const el = commentEl(c);
            el.__ltOnFocus = () => {
              const all2 = list.querySelectorAll(".lt-pl-cm");
              if (next2 && !busy && Array.prototype.indexOf.call(all2, el) >= all2.length - 4) more();
            };
            list.insertBefore(el, wait);
          }
        };
        const more = () => {
          busy = true;
          wait.classList.remove("lt-hidden");
          moreComments(next2, viaWeb).then((r) => {
            next2 = r.next;
            add(r.comments);
          }).catch(() => next2 = null).then(() => {
            busy = false;
            wait.classList.toggle("lt-hidden", !next2);
          });
        };
        firstComments(id, meta && meta.commentsToken).then((r) => {
          if (!info || info.videoId !== id) return;
          next2 = r.next;
          viaWeb = r.viaWeb;
          if (!r.comments.length) list.insertBefore(panelItem("", h("div", { class: "lt-pl-panel-text lt-dim" }, "No comments here (or they are turned off).")), wait);
          add(r.comments);
          wait.classList.toggle("lt-hidden", !next2);
          psc.focusFirst();
        }).catch(() => {
          wait.classList.add("lt-hidden");
          list.insertBefore(panelItem("", h("div", { class: "lt-pl-panel-text lt-dim" }, "Couldn’t load the comments.")), wait);
          psc.focusFirst();
        });
      });
    }
    function ccClass(on) {
      document.documentElement.classList.toggle("lt-own-cc", !!on);
    }
    function startCaptions(choice) {
      if (!info || !info.videoId) return Promise.resolve(false);
      const id = info.videoId;
      const { tracks } = captionTracks(id);
      if (!tracks.length) return Promise.resolve(false);
      let track2 = choice && choice.track;
      let tlang = choice ? choice.tlang || "" : get("ccTranslate") || "";
      if (!track2) {
        const want = tlang || get("ccLang") || "";
        track2 = want && (tracks.find((t) => t.lang === want && !t.auto) || tracks.find((t) => t.lang === want)) || tracks.find((t) => !t.auto) || tracks[0];
      }
      if (track2.lang === tlang || !track2.translatable) tlang = "";
      return loadCues(track2, tlang).then(
        (cues) => {
          if (!info || info.videoId !== id) return false;
          cc = { videoId: id, cues, track: track2, tlang };
          ccClass(true);
          youTubeCaptions(null);
          drawCaptions();
          return true;
        },
        () => {
          cc = null;
          ccClass(false);
          drawCaptions();
          return youTubeCaptions(track2, tlang);
        }
      );
    }
    function youTubeCaptions(track2, tlang) {
      const p = ytp();
      if (!p || !p.setOption) return false;
      try {
        if (!track2) {
          p.setOption("captions", "track", {});
          return true;
        }
        if (p.loadModule) p.loadModule("captions");
        p.setOption("captions", "track", Object.assign({ languageCode: track2.lang }, track2.auto ? { kind: "asr" } : {}, tlang ? { translationLanguage: { languageCode: tlang } } : {}));
        return true;
      } catch (e) {
        return false;
      }
    }
    function stopCaptions() {
      cc = null;
      ccClass(false);
      youTubeCaptions(null);
      drawCaptions();
    }
    function drawCaptions() {
      let text = "";
      if (cc && info && cc.videoId === info.videoId) {
        const t = now();
        const lines = [];
        for (const c of cc.cues) {
          if (c.start > t) break;
          if (t < c.end) lines.push(c.text);
        }
        text = lines.slice(-2).join("\n");
      }
      if (text) {
        const b = controlsOn ? Math.round(bottom.offsetHeight) + 12 + "px" : "";
        if (ccBox.__b !== b) {
          ccBox.__b = b;
          ccBox.style.bottom = b;
        }
      }
      if (ccBox.__t === text) return;
      ccBox.__t = text;
      ccText.textContent = text;
      ccBox.classList.toggle("lt-hidden", !text);
    }
    function onEnded() {
      if (endState) return;
      ctl2.detach();
      hideControls();
      const auto = get("autoplayNext") && upNext;
      endState = { countdown: auto ? Math.max(1, Number(get("autoplaySeconds")) || 8) : 0, timer: null };
      clear(endBox);
      const nx = upNext;
      const head = h("div", { class: "lt-pl-end-head" }, auto ? "Up next" : "Finished");
      const cardBox = h("div", { class: "lt-pl-end-card" });
      if (nx) {
        cardBox.appendChild(img(bigThumb(nx), fallbackThumb(nx), "lt-pl-end-art"));
        cardBox.appendChild(h("div", { class: "lt-pl-end-title" }, nx.title || ""));
      }
      const count = h("div", { class: "lt-pl-end-count" });
      const playNext = nx && h("div", { class: "lt-f lt-btn lt-btn-primary lt-default", data: { role: "endplay" } }, icon("play"), h("span", null, "Play next"));
      if (playNext) onActivate(playNext, () => ctl2.play(nx));
      const again = h("div", { class: "lt-f lt-btn", data: { role: "again" } }, icon("replay"), h("span", null, "Watch again"));
      onActivate(again, () => ctl2.play({ videoId: info.videoId, title: info.title, line2: info.channel, kind: "video", command: { watchEndpoint: { videoId: info.videoId, startTimeSeconds: 0 } } }));
      const home2 = h("div", { class: "lt-f lt-btn" + (playNext ? "" : " lt-default"), data: { role: "endhome" } }, icon("home"), h("span", null, "Home"));
      onActivate(home2, () => exit());
      endBox.appendChild(head);
      if (nx) endBox.appendChild(cardBox);
      endBox.appendChild(count);
      endBox.appendChild(h("div", { class: "lt-pl-end-buttons" }, playNext, again, home2));
      if (related.length > 1 && get("playerRelated")) {
        const t = h("div", { class: "lt-pl-rel-track lt-scrollx" });
        related.slice(0, 12).forEach((c) => t.appendChild(relCard(c)));
        endBox.appendChild(h("div", { class: "lt-pl-related" }, h("div", { class: "lt-pl-rel-title" }, "More videos"), t));
      }
      endBox.classList.remove("lt-hidden");
      root.classList.add("lt-pl-ended");
      if (sc) sc.focusFirst();
      if (auto) {
        const tickDown = () => {
          if (!endState) return;
          if (endState.countdown <= 0) {
            endState = null;
            ctl2.play(nx);
            return;
          }
          count.textContent = "Starts in " + endState.countdown + " s";
          endState.countdown--;
          endState.timer = setTimeout(tickDown, 1e3);
        };
        tickDown();
      }
    }
    function stopCountdown(keepScreen) {
      if (!endState) return;
      clearTimeout(endState.timer);
      const c = endBox.querySelector(".lt-pl-end-count");
      if (c) c.textContent = "";
      if (!keepScreen) {
        endState = null;
        endBox.classList.add("lt-hidden");
        root.classList.remove("lt-pl-ended");
      }
    }
    function qualityMenu() {
      const p = ytp();
      let levels = [];
      let cur = "auto";
      try {
        levels = p && p.getAvailableQualityLevels && p.getAvailableQualityLevels() || [];
        cur = p && p.getPlaybackQuality && p.getPlaybackQuality() || "auto";
      } catch (e) {
      }
      const v = vid();
      if (!levels.length) {
        toast("Resolution: " + (v && v.videoHeight ? v.videoHeight + "p" : "automatic") + ". YouTube offers no other choice right now.", { icon: "hd" });
        return;
      }
      if (levels.indexOf("auto") < 0) levels = levels.concat(["auto"]);
      const pref = get("preferredQuality");
      const heightOf = (q) => {
        for (const hgt in QUALITY_IDS) if (QUALITY_IDS[hgt] === q) return hgt;
        return null;
      };
      const items = levels.map((q) => ({
        label: QUALITY_NAMES[q] || q,
        selected: q === cur,
        onSelect: () => {
          if (setQuality(q)) {
            holdQuality(q);
            toast("Resolution: " + (QUALITY_NAMES[q] || q), { icon: "hd" });
          } else toast("YouTube didn't accept that resolution.", { icon: "info" });
        }
      }));
      const h2 = heightOf(cur);
      if (h2 || cur === "auto") {
        const always = cur === "auto" ? pref === "auto" : (String(pref) === h2 || pref === "max" && cur === levels.find((x) => heightOf(x))) && get("forceQuality");
        items.push({
          label: always ? "Used for every video" : "Use " + (QUALITY_NAMES[cur] || cur) + " for every video",
          icon: "check",
          hint: "Settings › Player › Resolution",
          disabled: always,
          onSelect: () => {
            set("preferredQuality", cur === "auto" ? "auto" : h2);
            if (cur !== "auto") set("forceQuality", true);
            toast(cur === "auto" ? "Resolution: automatic for every video" : "Every video in " + (QUALITY_NAMES[cur] || cur), { icon: "hd" });
          }
        });
      }
      openDialog({
        title: "Resolution",
        icon: "hd",
        subtitle: v && v.videoHeight ? "Now playing at " + v.videoHeight + "p" : null,
        items
      });
    }
    function speedMenu() {
      const v = vid();
      const cur = v ? v.playbackRate : 1;
      openDialog({
        title: "Speed",
        icon: "speed",
        items: SPEEDS.map((s) => ({ label: s === 1 ? "Normal" : s + "×", selected: Math.abs(cur - s) < 0.01, onSelect: () => setSpeed(s) }))
      });
    }
    function subtitlesMenu() {
      const id = info && info.videoId;
      const { tracks, languages } = id ? captionTracks(id) : { tracks: [], languages: [] };
      if (!tracks.length) {
        toast("No subtitles for this video.", { icon: "subtitles" });
        return;
      }
      const on = !!cc && cc.videoId === id;
      const curT = on ? cc.tlang : "";
      const items = [
        {
          label: "Off",
          selected: !on,
          onSelect: () => {
            set("ccOn", false);
            stopCaptions();
          }
        }
      ].concat(
        tracks.map((t) => ({
          label: t.name,
          hint: t.auto ? "Made automatically by YouTube" : null,
          selected: on && !curT && cc.track.url === t.url,
          onSelect: () => {
            set("ccOn", true);
            set("ccLang", t.lang);
            set("ccTranslate", "");
            startCaptions({ track: t, tlang: "" }).then((ok) => ok || toast("These subtitles didn’t load.", { icon: "info" }));
          }
        })),
        [
          {
            label: "Translate automatically",
            icon: "translate",
            hint: curT ? "Now: " + langName(curT, languages) : "Live translation into your language",
            onSelect: () => setTimeout(() => translateMenu(languages), 150)
          }
        ]
      );
      openDialog({ title: "Subtitles", icon: "subtitles", items });
    }
    function langName(code, languages) {
      const known = CC_LANGS.find((l) => l[0] === code) || (languages || []).map((l) => [l.lang, l.name]).find((l) => l[0] === code);
      return known ? known[1] : code;
    }
    function translateMenu(languages) {
      const offered = {};
      for (const l of languages || []) offered[l.lang] = l.name;
      const list = CC_LANGS.filter((l) => !languages || !languages.length || offered[l[0]]).map((l) => [l[0], l[1]]);
      for (const l of languages || []) if (!list.some((x) => x[0] === l.lang)) list.push([l.lang, l.name]);
      const cur = get("ccTranslate");
      openDialog({
        title: "Translate subtitles to",
        icon: "translate",
        items: list.map((l) => ({
          label: l[1],
          selected: cur === l[0],
          onSelect: () => {
            set("ccOn", true);
            set("ccTranslate", l[0]);
            startCaptions({ tlang: l[0] }).then((ok) => ok || toast("YouTube can’t translate these subtitles.", { icon: "info" }));
          }
        }))
      });
    }
    function moreMenu() {
      const v = vid();
      const items = [
        {
          label: v && v.loop ? "Stop repeating this video" : "Repeat this video",
          icon: "repeat",
          onSelect: () => {
            if (v) v.loop = !v.loop;
            toast(v && v.loop ? "Repeating this video" : "Not repeating", { icon: "repeat" });
          }
        },
        upNext && { label: "Play next video", icon: "skip", hint: upNext.title || null, onSelect: () => ctl2.play(upNext) },
        {
          label: "Autoplay",
          icon: "playlist",
          hint: get("autoplayNext") ? "On: the next video starts by itself" : "Off",
          onSelect: () => set("autoplayNext", !get("autoplayNext"))
        },
        { label: "Description", icon: "description", onSelect: () => setTimeout(openDescription, 150) },
        { label: "Comments", icon: "comment", onSelect: () => setTimeout(openComments, 150) },
        { label: "Move or resize the buttons", icon: "move", hint: "Or hold OK on any button", onSelect: () => setTimeout(() => editButtons("more"), 150) },
        { label: "Video details", icon: "info", onSelect: () => detailsDialog() },
        { label: "Player settings", icon: "settings", onSelect: () => ctl2.openSettings("player") },
        { label: "Back to Home", icon: "home", onSelect: () => exit() }
      ].filter(Boolean);
      openDialog({ title: info && info.title ? info.title : "Video", icon: "tune", items });
    }
    function detailsDialog() {
      const v = vid();
      const p = ytp();
      const lines = [];
      if (info && info.channel) lines.push("Channel: " + info.channel);
      if (v) lines.push("Picture: " + v.videoWidth + "×" + v.videoHeight + (v.playbackRate !== 1 ? "  ·  " + v.playbackRate + "×" : ""));
      try {
        const q = v && v.getVideoPlaybackQuality && v.getVideoPlaybackQuality();
        if (q) lines.push("Dropped frames: " + q.droppedVideoFrames + " of " + q.totalVideoFrames);
      } catch (e) {
      }
      try {
        if (p && p.getPlaybackQuality) lines.push("YouTube quality: " + (QUALITY_NAMES[p.getPlaybackQuality()] || p.getPlaybackQuality()));
      } catch (e) {
      }
      const segs = info ? currentSegments(info.videoId) : [];
      lines.push("SponsorBlock: " + (segs.length ? segs.length + " segment" + (segs.length > 1 ? "s" : "") : "nothing marked"));
      if (info && info.videoId) lines.push("Video id: " + info.videoId);
      openDialog({ title: info && info.title || "Video details", icon: "info", subtitle: lines.join("\n"), buttons: [{ label: "OK", primary: true }] });
    }
    let lastTap = 0;
    let tapTimer = null;
    tap.addEventListener("click", (ev) => {
      const t = Date.now();
      const r = tap.getBoundingClientRect();
      const x = (ev.clientX - r.left) / (r.width || 1);
      if (t - lastTap < 320 && (x < 0.35 || x > 0.65)) {
        clearTimeout(tapTimer);
        lastTap = 0;
        seekBy(x < 0.35 ? -step2() : step2());
        return;
      }
      lastTap = t;
      clearTimeout(tapTimer);
      tapTimer = setTimeout(() => {
        if (endState) return;
        if (controlsOn) hideControls();
        else showControls("play");
      }, 260);
    });
    bar.addEventListener("pointerdown", (ev) => {
      const r = track.getBoundingClientRect();
      const d = duration();
      if (!d || !r.width) return;
      const f = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
      seekTo(f * d);
      poke();
      ev.stopPropagation();
    });
    function tick() {
      if (!open2) return;
      const v = vid();
      const t = v ? v.currentTime : 0;
      if (endState) return;
      const r = route();
      if (r.kind === "watch" && r.videoId && info && r.videoId !== info.videoId && Date.now() - openedAt > 1500) {
        setInfo({ videoId: r.videoId });
        started = false;
        lastT = null;
        openedAt = Date.now();
        root.classList.remove("lt-pl-started");
      }
      if (v && lastT != null && t !== lastT && !v.paused) lastAdvance = Date.now();
      if (v && !v.paused && t > 0.1 && lastT != null && t !== lastT) {
        if (!started) {
          started = true;
          root.classList.add("lt-pl-started");
          ctl2.playing();
          if (!controlsOn) {
            showControls(null);
            poke();
          }
        }
      }
      lastT = t;
      const buffering = !started || v && !v.paused && (v.readyState < 3 || Date.now() - lastAdvance > 1500);
      spinner.classList.toggle("lt-on", !!buffering && !errorShown);
      updatePlayIcon();
      fillFromPlayer();
      drawBar();
      drawMarkers2();
      drawSbPill();
      drawCaptions();
      if (started && !cc && get("ccOn") && ccTried < 3 && Date.now() - openedAt > 1200 + ccTried * 3e3 && info && captionTracks(info.videoId).tracks.length) {
        ccTried++;
        startCaptions(null);
      }
      if (!chipName.textContent && info && details()) applyMeta();
      if (v && v.ended && !v.loop && started) {
        onEnded();
        return;
      }
      if (!started && Date.now() - openedAt > 3500 && Date.now() - interruptAt > 1500) {
        interruptAt = Date.now();
        if (ctl2.interrupt()) return;
      }
      if (!started && !errorShown && Date.now() - openedAt > 3e4) {
        errorShown = true;
        spinner.classList.remove("lt-on");
        ctl2.failed(info);
      }
    }
    function exit() {
      ctl2.exit();
    }
    return {
      el: root,
      isOpen: () => open2,
      info: () => info,
      started: () => started,
      /** Shows the player for a video that YouTube is about to play. */
      open(next2) {
        stopCountdown(false);
        setInfo(next2);
        started = false;
        errorShown = false;
        lastT = null;
        lastAdvance = Date.now();
        openedAt = Date.now();
        interruptAt = 0;
        scrub.target = null;
        root.classList.remove("lt-pl-started", "lt-pl-scrubbing", "lt-pl-ended");
        root.classList.toggle("lt-pl-noclock", !get("playerClock"));
        back10.querySelector(".lt-pl-num").textContent = step2();
        fwd10.querySelector(".lt-pl-num").textContent = step2();
        hideControls();
        root.classList.add("lt-visible");
        if (!open2) {
          open2 = true;
          sc = openScope(root, { name: "player", onKey });
          clearInterval(tickTimer);
          tickTimer = setInterval(tick, 250);
        }
        setFocus(root, playBtn);
      },
      close() {
        if (!open2) return;
        open2 = false;
        cc = null;
        ccClass(false);
        ccBox.classList.add("lt-hidden");
        ccBox.__t = "";
        stopCountdown(false);
        clearInterval(tickTimer);
        clearTimeout(hideTimer);
        if (sc) sc.close();
        sc = null;
        hideControls();
        root.classList.remove("lt-visible");
      },
      /** Restarts the "is it playing yet?" clock (after YouTube's question was answered). */
      retry() {
        openedAt = Date.now();
        errorShown = false;
      },
      showControls
    };
  }

  // userscript/src/ui/qr.js
  var ECC_PER_BLOCK = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
  var BLOCKS = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
  var FORMAT_M = 0;
  function rawModules(ver) {
    let r = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      const n = Math.floor(ver / 7) + 2;
      r -= (25 * n - 10) * n - 55;
      if (ver >= 7) r -= 36;
    }
    return r;
  }
  function dataCodewords(ver) {
    return Math.floor(rawModules(ver) / 8) - ECC_PER_BLOCK[ver] * BLOCKS[ver];
  }
  function gfMul(x, y) {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = z << 1 ^ (z >>> 7) * 285;
      z ^= (y >>> i & 1) * x;
    }
    return z & 255;
  }
  function rsDivisor(degree) {
    const result = [];
    for (let i = 0; i < degree - 1; i++) result.push(0);
    result.push(1);
    let root = 1;
    for (let i = 0; i < degree; i++) {
      for (let j = 0; j < result.length; j++) {
        result[j] = gfMul(result[j], root);
        if (j + 1 < result.length) result[j] ^= result[j + 1];
      }
      root = gfMul(root, 2);
    }
    return result;
  }
  function rsRemainder(data2, divisor) {
    const result = divisor.map(() => 0);
    for (const b of data2) {
      const factor = b ^ result.shift();
      result.push(0);
      divisor.forEach((coef, i) => {
        result[i] ^= gfMul(coef, factor);
      });
    }
    return result;
  }
  function utf8(text) {
    const out = [];
    const s = unescape(encodeURIComponent(text));
    for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    return out;
  }
  function qrMatrix(text) {
    const bytes = utf8(text);
    let ver = 1;
    for (; ver <= 10; ver++) {
      const countBits = ver < 10 ? 8 : 16;
      if (4 + countBits + bytes.length * 8 <= dataCodewords(ver) * 8) break;
    }
    if (ver > 10) return null;
    const size = ver * 4 + 17;
    const bits = [];
    const put = (val, len) => {
      for (let i2 = len - 1; i2 >= 0; i2--) bits.push(val >>> i2 & 1);
    };
    put(4, 4);
    put(bytes.length, ver < 10 ? 8 : 16);
    for (const b of bytes) put(b, 8);
    const capacity = dataCodewords(ver) * 8;
    put(0, Math.min(4, capacity - bits.length));
    put(0, (8 - bits.length % 8) % 8);
    for (let pad = 236; bits.length < capacity; pad ^= 236 ^ 17) put(pad, 8);
    const data2 = [];
    for (let i2 = 0; i2 < bits.length; i2 += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = b << 1 | bits[i2 + j];
      data2.push(b);
    }
    const numBlocks = BLOCKS[ver];
    const eccLen = ECC_PER_BLOCK[ver];
    const raw = Math.floor(rawModules(ver) / 8);
    const numShort = numBlocks - raw % numBlocks;
    const shortLen = Math.floor(raw / numBlocks);
    const div = rsDivisor(eccLen);
    const blocks = [];
    for (let i2 = 0, k = 0; i2 < numBlocks; i2++) {
      const dat = data2.slice(k, k + shortLen - eccLen + (i2 < numShort ? 0 : 1));
      k += dat.length;
      const ecc = rsRemainder(dat, div);
      if (i2 < numShort) dat.push(0);
      blocks.push(dat.concat(ecc));
    }
    const codewords = [];
    for (let i2 = 0; i2 < blocks[0].length; i2++) {
      for (let j = 0; j < blocks.length; j++) {
        if (i2 !== shortLen - eccLen || j >= numShort) codewords.push(blocks[j][i2]);
      }
    }
    const mods = [];
    const fn = [];
    for (let y = 0; y < size; y++) {
      mods.push(new Array(size).fill(false));
      fn.push(new Array(size).fill(false));
    }
    const set2 = (x, y, dark) => {
      mods[y][x] = dark;
      fn[y][x] = true;
    };
    for (let i2 = 0; i2 < size; i2++) {
      set2(6, i2, i2 % 2 === 0);
      set2(i2, 6, i2 % 2 === 0);
    }
    const finder = (x, y) => {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const d = Math.max(Math.abs(dx), Math.abs(dy));
          const xx = x + dx;
          const yy = y + dy;
          if (xx >= 0 && xx < size && yy >= 0 && yy < size) set2(xx, yy, d !== 2 && d !== 4);
        }
      }
    };
    finder(3, 3);
    finder(size - 4, 3);
    finder(3, size - 4);
    if (ver > 1) {
      const n = Math.floor(ver / 7) + 2;
      const step2 = Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2;
      const pos = [6];
      for (let p = size - 7; pos.length < n; p -= step2) pos.splice(1, 0, p);
      for (let i2 = 0; i2 < n; i2++) {
        for (let j = 0; j < n; j++) {
          if (i2 === 0 && j === 0 || i2 === 0 && j === n - 1 || i2 === n - 1 && j === 0) continue;
          for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set2(pos[i2] + dx, pos[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
    const formatBits = (mask) => {
      const d = FORMAT_M << 3 | mask;
      let rem = d;
      for (let i2 = 0; i2 < 10; i2++) rem = rem << 1 ^ (rem >>> 9) * 1335;
      const b = (d << 10 | rem) ^ 21522;
      const bit = (i2) => (b >>> i2 & 1) !== 0;
      for (let i2 = 0; i2 <= 5; i2++) set2(8, i2, bit(i2));
      set2(8, 7, bit(6));
      set2(8, 8, bit(7));
      set2(7, 8, bit(8));
      for (let i2 = 9; i2 < 15; i2++) set2(14 - i2, 8, bit(i2));
      for (let i2 = 0; i2 < 8; i2++) set2(size - 1 - i2, 8, bit(i2));
      for (let i2 = 8; i2 < 15; i2++) set2(8, size - 15 + i2, bit(i2));
      set2(8, size - 8, true);
    };
    formatBits(0);
    if (ver >= 7) {
      let rem = ver;
      for (let i2 = 0; i2 < 12; i2++) rem = rem << 1 ^ (rem >>> 11) * 7973;
      const b = ver << 12 | rem;
      for (let i2 = 0; i2 < 18; i2++) {
        const dark = (b >>> i2 & 1) !== 0;
        const a = size - 11 + i2 % 3;
        const c = Math.floor(i2 / 3);
        set2(a, c, dark);
        set2(c, a, dark);
      }
    }
    let i = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let v = 0; v < size; v++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const up = (right + 1 & 2) === 0;
          const y = up ? size - 1 - v : v;
          if (!fn[y][x] && i < codewords.length * 8) {
            mods[y][x] = (codewords[i >>> 3] >>> 7 - (i & 7) & 1) !== 0;
            i++;
          }
        }
      }
    }
    const MASKS = [
      (x, y) => (x + y) % 2 === 0,
      (x, y) => y % 2 === 0,
      (x) => x % 3 === 0,
      (x, y) => (x + y) % 3 === 0,
      (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
      (x, y) => x * y % 2 + x * y % 3 === 0,
      (x, y) => (x * y % 2 + x * y % 3) % 2 === 0,
      (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0
    ];
    const applyMask = (m) => {
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && MASKS[m](x, y)) mods[y][x] = !mods[y][x];
    };
    const penalty = () => {
      let p = 0;
      let dark = 0;
      for (let y = 0; y < size; y++) {
        let runX = 1;
        let runY = 1;
        for (let x = 0; x < size; x++) {
          if (mods[y][x]) dark++;
          if (x > 0) {
            if (mods[y][x] === mods[y][x - 1]) runX++;
            else runX = 1;
            if (runX === 5) p += 3;
            else if (runX > 5) p++;
            if (mods[x][y] === mods[x - 1][y]) runY++;
            else runY = 1;
            if (runY === 5) p += 3;
            else if (runY > 5) p++;
          }
          if (x > 0 && y > 0) {
            const c = mods[y][x];
            if (c === mods[y][x - 1] && c === mods[y - 1][x] && c === mods[y - 1][x - 1]) p += 3;
          }
        }
      }
      const total = size * size;
      p += Math.floor(Math.abs(dark * 20 - total * 10) / total) * 10;
      return p;
    };
    let best = 0;
    let bestScore = Infinity;
    for (let m = 0; m < 8; m++) {
      applyMask(m);
      formatBits(m);
      const s = penalty();
      if (s < bestScore) {
        bestScore = s;
        best = m;
      }
      applyMask(m);
    }
    applyMask(best);
    formatBits(best);
    return mods;
  }
  function qrSvg(text) {
    const m = qrMatrix(text);
    if (!m) return null;
    const n = m.length;
    const q = 4;
    let d = "";
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (m[y][x]) d += "M" + (x + q) + " " + (y + q) + "h1v1h-1z";
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 " + (n + 2 * q) + " " + (n + 2 * q));
    svg.setAttribute("shape-rendering", "crispEdges");
    svg.setAttribute("class", "lt-qr");
    const bg = document.createElementNS(ns, "rect");
    bg.setAttribute("width", "100%");
    bg.setAttribute("height", "100%");
    bg.setAttribute("fill", "#fff");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    path.setAttribute("fill", "#000");
    svg.appendChild(bg);
    svg.appendChild(path);
    return svg;
  }

  // userscript/src/ui/signin.js
  function refreshAccount() {
    if (!signedIn()) return Promise.resolve(null);
    return ready().then(() => innertube("/youtubei/v1/account/accounts_list", {}, 15e3)).then((resp) => {
      const a = accountFrom(resp);
      if (a) setAccount(a);
      return a;
    }).catch(() => null);
  }
  function openSignIn(onDone) {
    let session = null;
    let closed = false;
    let clock = null;
    const codeEl = h("div", { class: "lt-si-code" }, "…");
    const status = h("div", { class: "lt-si-status" }, "Getting a code from YouTube…");
    const qrBox = h("div", { class: "lt-si-qr" });
    const body = h(
      "div",
      { class: "lt-si" },
      h(
        "div",
        { class: "lt-si-steps" },
        h("div", { class: "lt-si-step" }, h("span", { class: "lt-si-n" }, "1"), h("span", null, "On your phone or computer, go to"), h("b", { class: "lt-si-url" }, "youtube.com/activate")),
        h("div", { class: "lt-si-step" }, h("span", { class: "lt-si-n" }, "2"), h("span", null, "Enter this code and pick your account:")),
        codeEl,
        status
      ),
      h("div", { class: "lt-si-side" }, qrBox, h("div", { class: "lt-si-qrhint" }, "Or scan with your phone"))
    );
    function finish(close) {
      if (session) session.cancel();
      clearInterval(clock);
      closed = true;
      if (close) d.close();
    }
    async function start() {
      if (session) session.cancel();
      clearInterval(clock);
      codeEl.textContent = "…";
      status.textContent = "Getting a code from YouTube…";
      clear(qrBox);
      try {
        session = await startSignIn({
          done: () => {
            if (closed) return;
            status.textContent = "Signed in. One moment…";
            refreshAccount().then((a) => {
              finish(true);
              toast(a && a.name ? "Signed in as " + a.name : "Signed in to YouTube", { icon: "account" });
              if (onDone) onDone(a);
            });
          },
          fail: (msg) => {
            if (!closed) status.textContent = msg;
          },
          expired: () => {
            if (!closed) start();
          }
        });
      } catch (e) {
        if (closed) return;
        codeEl.textContent = "—";
        status.textContent = "Couldn’t get a code (" + (e && e.message || "no connection") + "). Try “New code”.";
        return;
      }
      if (closed) return session.cancel();
      codeEl.textContent = session.code;
      const link = (session.url || "https://www.youtube.com/activate").replace(/^http:/, "https:");
      const svg = qrSvg(link + (link.indexOf("?") < 0 ? "?" : "&") + "user_code=" + encodeURIComponent(session.code));
      if (svg) qrBox.appendChild(svg);
      const tick = () => {
        const left = Math.max(0, Math.round((session.expiresAt - Date.now()) / 6e4));
        status.textContent = "Waiting for you to say yes on your phone… (the code works for " + left + " more minute" + (left === 1 ? "" : "s") + ")";
      };
      tick();
      clock = setInterval(tick, 2e4);
    }
    const d = openDialog({
      title: "Sign in to YouTube",
      icon: "account",
      cls: "lt-si-dialog",
      wide: true,
      body,
      buttons: [
        { label: "New code", icon: "refresh", keep: true, onSelect: () => start() },
        { label: "Cancel", primary: true }
      ],
      onClose: () => finish(false)
    });
    start();
    return d;
  }
  function accountDialog(onChange3) {
    const a = account();
    if (!signedIn()) return openSignIn(onChange3);
    const pic = a && a.photo ? h("img", { class: "lt-si-avatar", src: a.photo, alt: "" }) : h("div", { class: "lt-si-avatar lt-si-avatar-empty" }, icon("account"));
    return openDialog({
      title: "YouTube account",
      icon: "account",
      body: h("div", { class: "lt-si-who" }, pic, h("div", null, h("div", { class: "lt-si-name" }, a && a.name || "Signed in"), a && a.handle ? h("div", { class: "lt-si-handle" }, a.handle) : null)),
      buttons: [
        { label: "OK", primary: true },
        {
          label: "Sign out",
          icon: "logout",
          onSelect: () => setTimeout(
            () => confirm("Sign out?", "Loltube forgets your YouTube account on this TV. You can sign in again with a code.", "Sign out", () => {
              signOut();
              toast("Signed out of YouTube", { icon: "account" });
              if (onChange3) onChange3(null);
            }),
            150
          )
        }
      ]
    });
  }

  // userscript/src/ui/updates.js
  var AUTO_INTERVAL = 12 * 60 * 60 * 1e3;
  function checkUpdatesOnStart() {
    const prefs = nativeSettings.prefs || {};
    if (prefs.autoUpdate === false) return;
    const last = get("lastUpdateCheck") || 0;
    if (Date.now() - last < AUTO_INTERVAL) return;
    checkForUpdates(false);
  }
  function checkForUpdates(manual) {
    if (!isAndroid) return;
    let wait = null;
    if (manual) wait = openDialog({ title: "Updates", subtitle: "Checking GitHub…", icon: "sync", buttons: [{ label: "Cancel" }] });
    call("checkUpdate", {}, 25e3).then(
      (u) => {
        if (wait) wait.close();
        set("lastUpdateCheck", Date.now());
        if (!u || !u.newer) {
          if (manual) message("Up to date", "You have the newest Loltube (" + (u && u.current || "?") + ").");
          return;
        }
        if (!manual && get("skippedUpdate") === u.latest) return;
        offer(u);
      },
      (e) => {
        if (wait) wait.close();
        if (manual) message("Couldn't check for updates", e.message);
      }
    );
  }
  function offer(u) {
    const notes = (u.notes || "").split("\n").filter((l) => l.trim()).slice(0, 8).join("\n");
    openDialog({
      title: "Update available",
      icon: "sync",
      subtitle: "Loltube " + u.latest + " is ready (you have " + u.current + ")." + (u.size ? "  " + Math.round(u.size / 1048576) + " MB" : "") + (u.from ? ", from " + u.from : "") + (notes ? "\n\n" + notes : ""),
      buttons: [
        { label: "Update now", primary: true, onSelect: () => install3(u) },
        { label: "Later" },
        { label: "Skip this version", onSelect: () => set("skippedUpdate", u.latest) }
      ]
    });
  }
  function install3(u) {
    const p = progress("Updating Loltube", "Downloading " + u.latest + "…", () => call("cancelDownload", { id: "loltube" }).catch(() => {
    }));
    const off = onEvent("download", (ev) => {
      if (!ev || ev.id !== "loltube") return;
      if (ev.state === "downloading") p.set(ev.percent);
      else if (ev.state === "installing") p.set(100, "Opening the installer…");
      else if (ev.state === "done" || ev.state === "error" || ev.state === "cancelled") {
        off();
        p.close();
        if (ev.state === "error") failed(ev.message, () => install3(u));
      }
    });
    call("installUpdate", {}, 15 * 60 * 1e3).catch((e) => {
      off();
      p.close();
      failed(e.message, () => install3(u));
    });
  }

  // userscript/src/ui/report.js
  function trim(node, depth = 0) {
    if (depth > 16) return "…";
    if (Array.isArray(node)) return node.slice(0, 6).map((x) => trim(x, depth + 1)).concat(node.length > 6 ? ["… ".concat(node.length - 6, " more")] : []);
    if (node && typeof node === "object") {
      const o = {};
      for (const k of Object.keys(node).slice(0, 50)) {
        o[k] = /token|trackingParams|serializedShareEntity|loggingDirectives|visitorData/i.test(k) ? "…" : trim(node[k], depth + 1);
      }
      return o;
    }
    if (typeof node === "string") return node.length > 160 ? node.slice(0, 160) + "…" : node;
    return node;
  }
  function layout() {
    const vv = window.visualViewport;
    const out = {
      inner: [innerWidth, innerHeight],
      outer: [outerWidth, outerHeight],
      screen: [screen.width, screen.height],
      dpr: devicePixelRatio,
      visual: vv ? { w: vv.width, h: vv.height, scale: vv.scale, top: vv.offsetTop, left: vv.offsetLeft } : null,
      doc: [document.documentElement.clientWidth, document.documentElement.clientHeight],
      viewportMeta: (document.querySelector("meta[name=viewport]") || {}).content || null
    };
    out.scrollers = Array.from(document.querySelectorAll(".lt-app *, .lt-dialog *, .lt-settings *")).filter((el) => el.scrollHeight > el.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)).slice(0, 15).map((el) => {
      const r = el.getBoundingClientRect();
      const f2 = el.querySelector(".lt-focus, .lt-set-focus, :focus");
      const fr = f2 && f2.getBoundingClientRect();
      return {
        cls: String(el.className).slice(0, 60),
        box: [r.top, r.bottom, r.height].map(Math.round),
        scrollTop: Math.round(el.scrollTop),
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        selected: fr ? [Math.round(fr.top), Math.round(fr.bottom)] : null
      };
    });
    const f = document.querySelector(".lt-focus");
    if (f) {
      const r = f.getBoundingClientRect();
      out.selected = { cls: String(f.className).slice(0, 60), top: Math.round(r.top), bottom: Math.round(r.bottom) };
    }
    return out;
  }
  function within(p, ms) {
    return Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("no answer in " + ms / 1e3 + " s")), ms))]);
  }
  async function subscriptions() {
    const out = { signedIn: signedIn() };
    const ways = [["throughThePage", () => browse("FEsubscriptions")], ["straight", () => browseSignedIn("FEsubscriptions")]];
    for (const [name, ask] of ways) {
      try {
        const r = await within(ask(), 15e3);
        out[name] = { answeredSignedIn: answeredSignedIn(r), shapes: shapesOf(r), answer: trim(r) };
      } catch (e) {
        out[name] = { error: String(e && e.message || e) };
      }
    }
    return out;
  }
  function player2() {
    const p = player();
    const v = video();
    const out = { formats: lastFormats() };
    try {
      out.quality = p && p.getPlaybackQuality && p.getPlaybackQuality();
      out.levels = p && p.getAvailableQualityLevels && p.getAvailableQualityLevels();
    } catch (e) {
    }
    if (v) {
      out.video = { picture: [v.videoWidth, v.videoHeight], element: [v.clientWidth, v.clientHeight] };
      try {
        const q = v.getVideoPlaybackQuality();
        out.video.frames = q.totalVideoFrames;
        out.video.dropped = q.droppedVideoFrames;
      } catch (e) {
      }
    }
    return out;
  }
  async function sendReport() {
    if (!isAndroid) {
      toast("Reports are sent by the Android app");
      return;
    }
    toast("Collecting what the TV sees…");
    const report = {
      app: "loltube",
      version: nativeSettings.appVersion,
      platform: platformName,
      at: (/* @__PURE__ */ new Date()).toISOString(),
      route: route(),
      native: nativeSettings,
      layout: layout(),
      player: player2(),
      subscriptions: await subscriptions(),
      settings: all()
    };
    try {
      const r = await call("sendReport", { report }, 4e4);
      toast(r && r.saved ? "Report sent to Li’Server" : "Report sent");
    } catch (e) {
      toast("Couldn’t send it: " + (e && e.message || e));
    }
  }

  // userscript/src/ui/settings.js
  var VERSION = true ? "1.0.25" : "dev";
  var pct = (v) => v + "%";
  var range = (a, b, step2) => {
    const out = [];
    for (let v = a; v <= b + 1e-9; v += step2) out.push(Math.round(v * 100) / 100);
    return out;
  };
  var updateServer = null;
  function updateServerHint() {
    const s = updateServer;
    if (!s) return "Your Li’Server first, GitHub when it can’t be reached";
    if (!s.host) return "GitHub · Lolflix shares your Li’Server here once it has one, or type its address";
    return "Li’Server at " + s.host + (s.fromLolflix ? ", from Lolflix" : "") + " · GitHub as backup";
  }
  var nativeLocal = Object.assign({}, nativeSettings.prefs || {});
  function nget(key, def) {
    return nativeLocal[key] !== void 0 ? nativeLocal[key] : def;
  }
  function nset(key, value, restart) {
    nativeLocal[key] = value;
    send("setPref", { key, value });
    if (restart) {
      confirm("Restart Loltube?", "This change takes effect after Loltube restarts.", "Restart now", () => send("restart"), { icon: "refresh", cancelLabel: "Later" });
    }
  }
  var ACCENTS = [
    ["#F0A63A", "Amber"],
    ["#FF0033", "YouTube red"],
    ["#B48CFF", "Purple"],
    ["#3FD6C0", "Teal"],
    ["#46D369", "Green"],
    ["#4DA3FF", "Blue"],
    ["#FF6FAE", "Pink"],
    ["#FFD84D", "Yellow"],
    ["#FFFFFF", "White"]
  ];
  var BACKGROUNDS = [
    ["#131110", "Lolish brown"],
    ["#0C0E0D", "Black"],
    ["#0F0F0F", "YouTube dark"],
    ["#120F1A", "Night purple"],
    ["#0B1320", "Deep blue"],
    ["#10170F", "Forest"],
    ["#1B1B1F", "Graphite"],
    ["#F3F0EA", "Light"]
  ];
  function sections() {
    const list = [
      {
        id: "look",
        title: "Look",
        icon: "cat_palette",
        options: [
          { key: "theme", label: "Theme", type: "choice", choices: Object.keys(THEMES).map((k) => [k, THEMES[k].name]).concat([["custom", "My own colors"]]) },
          { key: "customAccent", label: "Accent color", type: "choice", choices: ACCENTS, swatch: true, show: () => get("theme") === "custom" },
          { key: "customBg", label: "Background", type: "choice", choices: BACKGROUNDS, swatch: true, show: () => get("theme") === "custom" },
          { key: "font", label: "Font", type: "choice", choices: [["lolish", "Lolish (DM Sans)"], ["system", "The TV’s own"]] },
          { key: "displayFont", label: "Italic display titles", hint: "Fraunces for big titles, in the Lolish amber theme", type: "toggle" },
          { key: "textScale", label: "Text size", type: "slider", values: range(80, 150, 5), format: pct },
          { key: "corners", label: "Rounded corners", type: "slider", values: range(0, 32, 2), format: (v) => v + " px" },
          { key: "glow", label: "Artwork glow behind Home", type: "toggle" },
          { key: "blur", label: "Frosted glass blur", hint: "Looks great, but slow on cheap TV sticks", type: "toggle" },
          { key: "animations", label: "Animations", type: "toggle" },
          { key: "clock", label: "Clock", type: "toggle" },
          { key: "clock24h", label: "24-hour clock", type: "toggle" },
          { key: "clockOverYouTube", label: "Clock on YouTube’s screens", hint: "Never while a video plays", type: "toggle" }
        ]
      },
      {
        id: "screen",
        title: "Screen & touch",
        icon: "tv",
        options: [
          { key: "uiScale", label: "Interface size", hint: "Bigger for car screens and phones", type: "slider", values: ["auto"].concat(range(60, 220, 10)), format: (v) => v === "auto" ? "Automatic" : v + "%" },
          {
            key: "screenEdges",
            label: "Screen edges",
            hint: "If your TV cuts off the edges of the picture, more space keeps menus and buttons on the screen.",
            type: "choice",
            choices: [[0, "None"], [2, "Small (2%)"], [4, "Medium (4%)"], [6, "Large (6%)"], [8, "Larger (8%)"], [10, "Largest (10%)"]]
          },
          { key: "layoutMode", label: "Layout", type: "choice", choices: [["auto", "Automatic"], ["tv", "TV (wide)"], ["compact", "Compact (small screens)"]] },
          { key: "touchControls", label: "Touch buttons over videos", type: "choice", choices: [["auto", "When the screen is touch"], ["on", "Always"], ["off", "Never"]] },
          isAndroid && {
            native: "viewport",
            def: nativeSettings.tv ? "4k" : "device",
            label: "Picture mode",
            hint: '4K lets YouTube offer 4K videos. Pick "This screen" if the layout looks wrong.',
            type: "choice",
            restart: true,
            choices: [["4k", "4K"], ["hd", "Full HD"], ["device", "This screen"]]
          },
          isAndroid && {
            native: "orientation",
            def: "auto",
            label: "Screen orientation",
            type: "choice",
            restart: true,
            choices: [["auto", "Automatic"], ["landscape", "Landscape"], ["portrait", "Portrait"]]
          },
          isAndroid && {
            native: "userAgent",
            def: "default",
            label: "Identify as",
            hint: "Which TV YouTube thinks it talks to",
            type: "choice",
            restart: true,
            choices: [["default", "Living-room TV (recommended)"], ["tizen", "Samsung TV"], ["webos", "LG TV"]]
          }
        ]
      },
      {
        id: "menu",
        title: "Menu & icons",
        icon: "tune",
        options: [
          { key: "menuPosition", label: "Menu", type: "choice", choices: [["top", "On top"], ["left", "On the left"]] },
          { key: "menuScale", label: "Menu size", type: "slider", values: range(70, 160, 5), format: pct },
          { key: "iconScale", label: "Icon size", type: "slider", values: range(60, 200, 10), format: pct },
          { key: "menuLabels", label: "Names next to icons", type: "toggle" },
          { label: "Menu items", hint: "Move, rename, hide or change icons (or hold OK on an item in the menu)", type: "action", icon: "edit", run: (ctx) => menuItemsDialog(ctx) },
          { label: "Reset the menu", type: "action", icon: "reset", run: () => confirm("Reset the menu?", "Order, names, icons and hidden items go back to the start.", "Reset", () => resetMenu()) }
        ]
      },
      {
        id: "home",
        title: "Home & cards",
        icon: "home",
        options: [
          { key: "hero", label: "Big banner", type: "toggle" },
          { key: "heroScale", label: "Banner height", type: "slider", values: range(50, 140, 5), format: pct },
          { key: "heroSeconds", label: "Banner turns every", type: "choice", choices: [[0, "Never"], [5, "5 seconds"], [10, "10 seconds"], [15, "15 seconds"], [20, "20 seconds"], [30, "30 seconds"]] },
          { key: "heroCount", label: "Videos in the banner", type: "slider", values: range(3, 12, 1), format: (v) => String(v) },
          { key: "cardScale", label: "Card size", type: "slider", values: range(60, 170, 5), format: pct },
          { key: "focusZoom", label: "Selected card grows", type: "slider", values: range(100, 125, 1), format: (v) => v === 100 ? "Off" : "+" + (v - 100) + "%" },
          { key: "rowTitleScale", label: "Row title size", type: "slider", values: range(70, 160, 5), format: pct },
          { key: "cardTitles", label: "Titles on cards", type: "toggle" },
          { key: "cardChannel", label: "Channel and views on cards", type: "toggle" },
          { key: "cardDuration", label: "Length on cards", type: "toggle" },
          { key: "cardProgress", label: "Watched bar on cards", type: "toggle" },
          {
            label: "Rows on Home",
            hint: () => {
              const known = get("knownHomeRows") || [];
              const shown2 = known.filter((t) => homeRowShown(t));
              return known.length ? shown2.length + " of " + known.length + " rows shown" + (get("newRows") === false ? ", new rows hidden" : "") : "Choose which rows Home shows";
            },
            type: "action",
            icon: "tune",
            run: () => openRowChooser([])
          },
          { key: "previews", label: "Preview a video when its card stays selected", hint: "Plays in a box under the row and keeps playing while you move along it. Down, then OK: full screen. Up or Back: stop. Previews count in your YouTube watch history.", type: "toggle" },
          { key: "previewDelay", label: "Preview starts after", type: "choice", choices: [1, 2, 3, 4, 5, 6, 8, 10, 15].map((v) => [v, v + (v === 1 ? " second" : " seconds")]) },
          { key: "previewOpen", label: "Open in the player by itself", hint: "Never: it keeps playing while you browse, until you open it or stop it", type: "choice", choices: [[0, "Never"], [8, "After 8 seconds"], [10, "After 10 seconds"], [15, "After 15 seconds"], [20, "After 20 seconds"], [30, "After 30 seconds"]] },
          { key: "previewSound", label: "Sound in previews", type: "toggle" },
          { key: "rowRefresh", label: "Refresh card at the end of rows", hint: "Get new videos and start the row again", type: "toggle" },
          { label: "Rows hidden on other pages", hint: () => (get("hiddenRows") || []).length ? (get("hiddenRows") || []).join(", ") : "None", type: "action", icon: "show", run: () => hiddenRowsDialog() },
          { label: "Reset row order", type: "action", icon: "reset", run: () => {
            set("rowOrder", []);
            message("Row order reset", "Rows are back in YouTube’s order.");
          } }
        ]
      },
      {
        id: "layout",
        title: "Layout editor",
        icon: "layout",
        options: [
          { label: "Move & resize on screen", hint: "Clock, notifications and the speed badge, plus the size of the menu, banner and cards", type: "action", icon: "move", run: (ctx) => {
            ctx.close();
            openLayoutEditor();
          } }
        ].concat(
          Object.keys(WIDGETS).map((id) => ({
            label: "Show " + WIDGETS[id].name.toLowerCase(),
            type: "toggle",
            get: () => !widgetConf(id).hidden,
            set: (v) => setIn("widgets", id, Object.assign(widgetConf(id), { hidden: !v }))
          })),
          [{ label: "Reset positions and sizes", type: "action", icon: "reset", run: () => confirm("Reset the layout?", "Widgets go back to their places and every size to 100%.", "Reset", () => reset(["widgets", "menuScale", "iconScale", "cardScale", "heroScale", "rowTitleScale", "focusZoom"])) }]
        )
      },
      {
        id: "block",
        title: "Ads & sponsors",
        icon: "shield",
        options: [
          { label: "Ads", type: "heading" },
          { key: "adblock", label: "Block ads", hint: "Video ads, home page ads and ads between Shorts", type: "toggle" },
          { key: "hidePaidPromo", label: 'Hide "Includes paid promotion"', type: "toggle" },
          { key: "hideShopping", label: "Hide shopping buttons", type: "toggle" },
          { key: "hideSigninNudges", label: "Hide sign-in reminders", type: "toggle" },
          { key: "hideEndCards", label: "Hide end-screen cards", type: "toggle" },
          { key: "skipStillWatching", label: 'Never ask "Are you still watching?"', type: "toggle" },
          { key: "hideShorts", label: "Hide Shorts", type: "toggle" },
          { label: "SponsorBlock", type: "heading" },
          { key: "sponsorBlock", label: "Skip sponsors", hint: "Skips parts other viewers marked", type: "toggle" },
          { key: "sbToast", label: "Tell me when it skips", type: "toggle", show: () => get("sponsorBlock") },
          { key: "sbMarkers", label: "Show segments on the timeline", type: "toggle", show: () => get("sponsorBlock") }
        ].concat(
          Object.keys(CATEGORIES).map((c) => ({
            label: CATEGORIES[c].name,
            type: "choice",
            dot: CATEGORIES[c].color,
            choices: [["skip", "Skip"], ["show", "Only show"], ["off", "Off"]],
            show: () => get("sponsorBlock"),
            get: () => (get("sbCategories") || {})[c] || "off",
            set: (v) => setIn("sbCategories", c, v)
          }))
        ).concat([
          { label: "DeArrow", type: "heading" },
          { key: "deArrow", label: "Better titles", hint: "Titles written by viewers instead of clickbait", type: "toggle" },
          { key: "deArrowThumbs", label: "Better thumbnails", hint: "A real frame from the video", type: "toggle" }
        ])
      },
      {
        id: "player",
        title: "Player",
        icon: "play",
        options: [
          { label: "Playback", type: "heading" },
          { key: "defaultSpeed", label: "Speed", type: "choice", choices: [0.5, 0.75, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3].map((v) => [v, v + "×"]) },
          { key: "rememberSpeed", label: "Remember the last speed", type: "toggle" },
          {
            key: "preferredQuality",
            label: "Resolution",
            hint: "Or the best one below it, when a video doesn’t have it. 4K also needs Screen & touch › Picture mode: 4K.",
            type: "choice",
            choices: [["max", "Highest the TV plays smoothly"], ["auto", "Automatic (YouTube picks)"], ["4320", "8K (4320p)"], ["2160", "4K (2160p)"], ["1440", "1440p"], ["1080", "1080p"], ["720", "720p"], ["480", "480p"], ["360", "360p"]]
          },
          { key: "forceQuality", label: "Keep this resolution", hint: "YouTube may not lower it (only lowered when the video keeps stopping to load)", type: "toggle" },
          {
            key: "preferredCodec",
            label: "Video format",
            hint: "What the TV plays: only formats its video chip decodes, so videos don’t stutter",
            type: "choice",
            choices: [["hw", "What the TV plays (recommended)"], ["any", "Any (YouTube picks)"], ["vp9", "VP9"], ["av01", "AV1"], ["avc1", "H.264"]]
          },
          { key: "seekStep", label: "◀ ▶ jump", hint: "How far the arrows and the jump buttons go", type: "choice", choices: [5, 10, 15, 30, 60].map((v) => [v, v + " seconds"]) },
          { key: "autoplayNext", label: "Play the next video by itself", type: "toggle" },
          { key: "autoplaySeconds", label: "Countdown before the next video", type: "choice", choices: [3, 5, 8, 10, 15, 20].map((v) => [v, v + " seconds"]) },
          { key: "controlsSeconds", label: "Hide the controls after", type: "choice", choices: [3, 5, 8, 12].map((v) => [v, v + " seconds"]) },
          { label: "Buttons", type: "heading" },
          { key: "playerButtonSize", label: "Size of the buttons", hint: "Hold OK on a button in the player to move, resize or hide it", type: "slider", values: range(30, 150, 10), format: (v) => v + "%" },
          { label: "Show every button again", hint: () => (get("playerHidden") || []).length ? (get("playerHidden") || []).length + " hidden" : "All shown", type: "action", icon: "show", run: () => {
            set("playerHidden", []);
            set("playerLayout", null);
            message("Player buttons", "Every button is back, in its first place.");
          } },
          { label: "Subtitles", type: "heading" },
          { key: "ccOn", label: "Subtitles in every video", hint: "When the video has them. Yellow button: choose in the player.", type: "toggle" },
          { key: "ccTranslate", label: "Translate subtitles to", hint: "YouTube’s live translation, for videos in other languages", type: "choice", choices: [["", "No translation"]].concat(CC_LANGS) },
          { key: "ccSize", label: "Subtitle size", type: "slider", values: range(60, 200, 10), format: (v) => v + "%" },
          { label: "More", type: "heading" },
          { key: "playerRelated", label: '"Up next" row in the player', type: "toggle" },
          { key: "playerClock", label: "Clock in the player", type: "toggle" }
        ]
      },
      {
        id: "account",
        title: "Account & search",
        icon: "account",
        options: [
          {
            label: () => signedIn() ? account() && account().name || "Signed in to YouTube" : "Sign in to YouTube",
            hint: () => signedIn() ? (account() && account().handle || "Signed in") + " · OK to sign out" : "With your phone: a code or a QR code",
            type: "action",
            icon: "account",
            run: (ctx) => {
              if (signedIn() || get("signInWith") !== "youtube") accountDialog();
              else {
                ctx.close();
                ctx.signIn();
              }
            }
          },
          { key: "signInWith", label: "Sign in with", hint: "YouTube’s own TV screens often stay in guest mode", type: "choice", choices: [["loltube", "Loltube (a code on your phone)"], ["youtube", "YouTube’s TV screens"]] },
          { key: "keepSearchHistory", label: "Remember my searches", type: "toggle" },
          { label: "Clear recent searches", type: "action", icon: "remove", run: () => {
            set("searchHistory", []);
            message("Search", "Recent searches cleared.");
          } }
        ]
      },
      {
        id: "dev",
        title: "Developer",
        icon: "tune",
        options: [
          { key: "youtubeScreens", label: "Show YouTube’s own screens", hint: "Off: Loltube draws every screen itself (recommended)", type: "toggle" },
          get("youtubeScreens") && { key: "startIn", label: "Start in", type: "choice", choices: [["home", "Loltube Home"], ["classic", "YouTube’s own screens"]] },
          get("youtubeScreens") && { label: "Open YouTube’s own screens", type: "action", icon: "youtube", run: (ctx) => {
            ctx.close();
            ctx.openClassic();
          } },
          get("youtubeScreens") && { key: "classicColors", label: "Loltube colors on YouTube’s screens", type: "toggle" },
          get("youtubeScreens") && { label: "YouTube’s side menu", hint: "Hide entries in YouTube’s own menu", type: "action", icon: "tune", run: () => guideDialog() }
        ]
      },
      {
        id: "about",
        title: "Updates & about",
        icon: "sync",
        options: [
          { label: "Version", hint: () => "Loltube " + VERSION + (nativeSettings.appVersion ? " · app " + nativeSettings.appVersion : "") + " · " + platformName, type: "info" },
          isAndroid && { label: "Check for updates", type: "action", icon: "sync", run: () => checkForUpdates(true) },
          isAndroid && { native: "autoUpdate", def: true, label: "Check for updates automatically", type: "toggle" },
          // Typed in the app's own dialog (not in this page); empty = the Li'Server that Lolflix uses.
          isAndroid && { label: "Update server", hint: () => updateServerHint(), type: "action", icon: "link", run: () => send("editUpdateServer") },
          !isAndroid && { label: "Updates", hint: "TizenBrew updates Loltube by itself from GitHub", type: "info" },
          isAndroid && { label: "Send a report to Li’Server", hint: "What this TV sees (screen sizes, YouTube’s answers, video formats), so problems can be fixed. No passwords.", type: "action", icon: "description", run: () => sendReport() },
          { label: "Lolish’s Manager", type: "heading" },
          ...APPS.map((app2) => ({ label: app2.name, hint: isAndroid ? "Install, update or open · " + app2.hint : app2.hint, type: "action", icon: app2.icon, run: () => openManagerApp(app2) })),
          { label: "More", type: "heading" },
          { label: "Credits", type: "action", icon: "star", run: () => credits() },
          { label: "Reset to default…", hint: "Pick what goes back to default: only the look, only the sizes, the menu… or everything", type: "action", icon: "reset", danger: true, run: () => resetDialog() }
        ]
      }
    ];
    for (const s of list) {
      s.options = s.options.filter(Boolean);
      const keys = s.options.map((o) => o.key).filter((k) => k && k in DEFAULTS).concat(SECTION_EXTRA[s.id] || []);
      if (s.id !== "about" && keys.length) {
        s.options.push({
          label: "Reset “" + s.title + "” to default",
          hint: "Only this section; everything else stays as it is",
          type: "action",
          icon: "reset",
          run: () => confirm("Reset “" + s.title + "”?", "Only the settings in “" + s.title + "” go back to default. Your other settings, and your sign-in, stay.", "Reset", () => reset(keys), { icon: "reset" })
        });
      }
    }
    return list;
  }
  var SECTION_EXTRA = { menu: ["menu"], layout: ["widgets"], home: ["rowOrder", "hiddenRows", "newRows", "knownHomeRows"], player: ["playerLayout", "playerHidden", "playerButtonSize"] };
  function resetDialog() {
    const items = RESET_GROUPS.map((g) => ({
      label: g.label,
      hint: g.hint,
      icon: g.icon,
      onSelect: () => confirm("Reset “" + g.label + "”?", g.hint + "\n\nOnly this goes back to default; everything else stays.", "Reset", () => resetGroups([g.id]), { icon: "reset" })
    }));
    items.push({
      label: "Everything",
      hint: "All Loltube settings go back to how they were at the start (you stay signed in)",
      icon: "reset",
      onSelect: () => confirm("Reset everything?", "All Loltube settings go back to how they were at the start. You stay signed in.", "Reset everything", () => reset(), { icon: "reset" })
    });
    openDialog({ title: "Reset to default", subtitle: "Pick what goes back to default", icon: "reset", items, wide: true });
  }
  function credits() {
    message(
      "Credits",
      "Loltube is free software (GPL-3.0).\n\n• Look and fonts from Lolish's Project (DM Sans and Fraunces, SIL Open Font License).\n• Ad blocking and YouTube TV hooks build on TizenTube by reisxd and youtube-webos.\n• SponsorBlock and DeArrow by Ajay Ramachandran and their communities.\n• Icons: Material Icons (Apache-2.0)."
    );
  }
  function hiddenRowsDialog() {
    const hidden = get("hiddenRows") || [];
    if (!hidden.length) return message("Hidden rows", "No hidden rows. Hold OK on a card to hide its row.");
    openDialog({
      title: "Hidden rows",
      subtitle: "Pick a row to show it again.",
      items: hidden.map((t) => ({
        label: t,
        icon: "show",
        onSelect: () => set("hiddenRows", (get("hiddenRows") || []).filter((x) => x !== t))
      }))
    });
  }
  function menuItemsDialog(ctx) {
    openDialog({
      title: "Menu items",
      subtitle: "Pick an item to change it.",
      items: menuItems().map((m) => ({
        label: m.label,
        icon: m.icon,
        hint: m.hidden ? "Hidden" : null,
        onSelect: () => ctx.editMenuItem(m)
      }))
    });
  }
  function guideDialog() {
    const entries = guideEntries().filter((e) => !/^UC/.test(e.key));
    if (!entries.length) return message("YouTube’s side menu", "Open YouTube’s own screens once so Loltube can see its menu, then try again.");
    const render = () => entries.map((e) => {
      const hidden = (get("classicGuideHidden") || []).indexOf(e.key) >= 0;
      return {
        label: e.title,
        hint: hidden ? "Hidden" : "Shown",
        icon: hidden ? "hide" : "show",
        keep: true,
        onSelect: () => {
          const list = get("classicGuideHidden") || [];
          const i = list.indexOf(e.key);
          if (i >= 0) list.splice(i, 1);
          else list.push(e.key);
          set("classicGuideHidden", list);
          d.setItems(render());
        }
      };
    });
    const d = openDialog({ title: "YouTube’s side menu", subtitle: "Takes effect the next time YouTube loads its menu.", items: render() });
  }
  function valueOf(o) {
    if (o.get) return o.get();
    if (o.native) return nget(o.native, o.def);
    return get(o.key);
  }
  function setValue(o, v) {
    if (o.set) o.set(v);
    else if (o.native) nset(o.native, v, o.restart);
    else set(o.key, v);
  }
  function choiceLabel(o, v) {
    const c = (o.choices || []).find((x) => String(x[0]) === String(v));
    return c ? c[1] : String(v);
  }
  function step(o, dir) {
    const v = valueOf(o);
    if (o.type === "toggle") {
      setValue(o, !v);
      return;
    }
    const values = o.type === "slider" ? o.values : o.choices.map((c) => c[0]);
    let i = values.findIndex((x) => String(x) === String(v));
    if (i < 0) i = 0;
    const j = o.type === "slider" ? Math.max(0, Math.min(values.length - 1, i + dir)) : (i + dir + values.length) % values.length;
    setValue(o, values[j]);
  }
  function openSettings(ctx) {
    const panel = h("div", { class: "lt-settings" });
    const side = h("div", { class: "lt-set-side lt-scrolly" });
    const body = h("div", { class: "lt-set-body lt-scrolly" });
    panel.appendChild(h("div", { class: "lt-set-head" }, icon("settings"), h("span", null, "Settings")));
    panel.appendChild(h("div", { class: "lt-set-cols" }, side, body));
    layer("panel").appendChild(panel);
    setTimeout(() => panel.classList.add("lt-in"), 10);
    const ALIAS = { ads: "block", sb: "block", dearrow: "block", jellyfin: "about" };
    const wanted = ctx.section && (ALIAS[ctx.section] || ctx.section);
    let sectionId = wanted && sections().some((x) => x.id === wanted) ? wanted : "look";
    let sc = null;
    const api = {
      close() {
        sc.close();
        unsub();
        panel.classList.remove("lt-in");
        setTimeout(() => panel.remove(), 200);
        if (ctx.onClose) ctx.onClose();
      },
      openClassic: ctx.openClassic,
      editMenuItem: ctx.editMenuItem,
      signIn: ctx.signIn
    };
    function renderSide() {
      clear(side);
      for (const s of sections()) {
        const el = h("div", { class: "lt-f lt-set-section" + (s.id === sectionId ? " lt-current" : ""), data: { id: s.id } }, icon(s.icon), h("span", null, s.title));
        onActivate(el, () => {
          sectionId = s.id;
          renderSide();
          renderBody();
          const first2 = body.querySelector(".lt-f");
          if (first2) setFocus(panel, first2);
        });
        el.__ltOnFocus = () => {
          if (sectionId !== s.id) {
            sectionId = s.id;
            side.querySelectorAll(".lt-set-section").forEach((x) => x.classList.toggle("lt-current", x.getAttribute("data-id") === s.id));
            renderBody();
          }
        };
        side.appendChild(el);
      }
    }
    function renderValue(o) {
      const v = valueOf(o);
      if (o.type === "toggle") return h("div", { class: "lt-switch" + (v ? " lt-on" : "") }, h("div", { class: "lt-switch-knob" }));
      if (o.type === "slider") {
        const values = o.values;
        const i = Math.max(0, values.findIndex((x) => String(x) === String(v)));
        const frac = values.length > 1 ? i / (values.length - 1) : 0;
        return h(
          "div",
          { class: "lt-slider" },
          h("span", { class: "lt-arrow" }, "‹"),
          h("span", { class: "lt-slider-value" }, o.format ? o.format(v) : String(v)),
          h("span", { class: "lt-arrow" }, "›"),
          h("div", { class: "lt-slider-bar" }, h("div", { style: { width: frac * 100 + "%" } }))
        );
      }
      if (o.type === "choice") {
        return h(
          "div",
          { class: "lt-choice" },
          h("span", { class: "lt-arrow" }, "‹"),
          o.swatch ? h("span", { class: "lt-swatch", style: { background: v } }) : null,
          h("span", null, choiceLabel(o, v)),
          h("span", { class: "lt-arrow" }, "›")
        );
      }
      if (o.type === "action") return icon("chevronRight", "lt-set-go");
      return null;
    }
    function renderBody() {
      const focused = currentFocus(panel);
      const focusedIndex = focused && body.contains(focused) ? Number(focused.getAttribute("data-i")) : -1;
      clear(body);
      const s = sections().find((x) => x.id === sectionId) || sections()[0];
      body.appendChild(h("div", { class: "lt-set-title" }, s.title));
      s.options.forEach((o, i) => {
        if (o.show && !o.show()) return;
        if (o.type === "heading") {
          body.appendChild(h("div", { class: "lt-set-sub" }, o.label));
          return;
        }
        const hint = typeof o.hint === "function" ? o.hint() : o.hint;
        const row = h(
          "div",
          { class: (o.type === "info" ? "" : "lt-f ") + "lt-set-row lt-set-" + o.type + (o.danger ? " lt-danger" : ""), data: { i } },
          o.dot ? h("span", { class: "lt-dot", style: { background: o.dot } }) : o.icon ? icon(o.icon, "lt-set-icon") : null,
          h("div", { class: "lt-set-text" }, h("div", { class: "lt-set-label" }, typeof o.label === "function" ? o.label() : o.label), hint ? h("div", { class: "lt-set-hint" }, hint) : null),
          h("div", { class: "lt-set-value" }, renderValue(o))
        );
        row.__opt = o;
        onActivate(row, () => press(o, row));
        body.appendChild(row);
      });
      if (focusedIndex >= 0) {
        const again = body.querySelector('[data-i="' + focusedIndex + '"]');
        if (again) setFocus(panel, again);
      }
    }
    function press(o) {
      if (o.type === "toggle") step(o, 1);
      else if (o.type === "choice") openChoice(o);
      else if (o.type === "slider") step(o, 1);
      else if (o.type === "action") o.run(api);
    }
    function openChoice(o) {
      const v = valueOf(o);
      openDialog({
        title: o.label,
        items: o.choices.map((c) => ({
          label: c[1],
          selected: String(c[0]) === String(v),
          right: o.swatch ? h("span", { class: "lt-swatch", style: { background: c[0] } }) : null,
          onSelect: () => setValue(o, c[0])
        }))
      });
    }
    const unsubConfig = onChange2(() => renderBody());
    const unsubAuth = onChange(() => renderBody());
    const serverShown = (s) => {
      updateServer = s;
      if (sectionId === "about") renderBody();
    };
    const unsubServer = isAndroid ? onEvent("updateServer", serverShown) : () => {
    };
    if (isAndroid) call("updateServer", {}, 1e4).then(serverShown, () => {
    });
    const unsub = () => {
      unsubConfig();
      unsubAuth();
      unsubServer();
    };
    renderSide();
    renderBody();
    sc = openScope(panel, {
      name: "settings",
      onBack: () => {
        const f = currentFocus(panel);
        if (f && body.contains(f)) {
          const sec = side.querySelector(".lt-set-section.lt-current");
          if (sec) setFocus(panel, sec);
        } else api.close();
      },
      onKey: (key) => {
        const f = currentFocus(panel);
        if (!f) return false;
        if (body.contains(f) && (key === "left" || key === "right")) {
          const o = f.__opt;
          if (o && (o.type === "slider" || o.type === "choice")) {
            step(o, key === "right" ? 1 : -1);
            return true;
          }
          if (key === "left") {
            const sec = side.querySelector(".lt-set-section.lt-current");
            if (sec) setFocus(panel, sec);
            return true;
          }
          return true;
        }
        if (side.contains(f) && key === "right") {
          const first2 = body.querySelector(".lt-f");
          if (first2) setFocus(panel, first2);
          return true;
        }
        if ((key === "up" || key === "down") && (side.contains(f) || body.contains(f))) {
          const col = side.contains(f) ? side : body;
          const list = focusables(panel).filter((el) => col.contains(el));
          const i = list.indexOf(f);
          const next2 = list[i + (key === "down" ? 1 : -1)];
          if (next2) setFocus(panel, next2);
          return true;
        }
        return false;
      }
    });
    const first = side.querySelector(".lt-set-section.lt-current");
    if (first) setFocus(panel, first);
    return api;
  }

  // userscript/src/ui/touch.js
  function sendKey(key, code) {
    const opts = { key, code: key, keyCode: code, which: code, bubbles: true, cancelable: true };
    document.dispatchEvent(new KeyboardEvent("keydown", opts));
    document.dispatchEvent(new KeyboardEvent("keyup", opts));
  }
  function initTouch(app2) {
    const root = layer("touch");
    let hideTimer = null;
    const btn = (ic, title, fn, cls) => {
      const b = h("div", { class: "lt-touch-btn" + (cls ? " " + cls : ""), title }, icon(ic));
      b.addEventListener("click", (ev) => {
        ev.stopPropagation();
        fn();
        showBar();
      });
      return b;
    };
    const playBtn = btn("pause", "Play / pause", () => {
      const v = video();
      if (!v) return;
      if (v.paused) v.play();
      else v.pause();
    }, "lt-touch-main");
    const bar = h(
      "div",
      { class: "lt-touch-bar lt-hidden" },
      btn("back", "Back", () => sendKey("Escape", 27)),
      btn("replay", "Back 10 seconds", () => {
        const v = video();
        if (v) v.currentTime = Math.max(0, v.currentTime - 10);
      }),
      playBtn,
      btn("next", "Forward 10 seconds", () => {
        const v = video();
        if (v) v.currentTime = Math.min(v.duration || 1e9, v.currentTime + 10);
      }),
      btn("remove", "Slower", () => changeSpeed(-0.25)),
      btn("add", "Faster", () => changeSpeed(0.25)),
      btn("home", "Loltube Home", () => {
        sendKey("Escape", 27);
        setTimeout(() => app2.showHome(), 400);
      })
    );
    const catcher = h("div", { class: "lt-touch-catcher lt-hidden" });
    catcher.addEventListener("click", () => {
      if (bar.classList.contains("lt-hidden")) showBar();
      else hideBar();
    });
    const corner = h(
      "div",
      { class: "lt-touch-corner lt-hidden" },
      btn("back", "Back", () => sendKey("Escape", 27)),
      btn("home", "Loltube Home", () => app2.showHome())
    );
    root.appendChild(catcher);
    root.appendChild(bar);
    root.appendChild(corner);
    function showBar() {
      const v = video();
      playBtn.replaceChild(icon(v && v.paused ? "play" : "pause"), playBtn.firstChild);
      bar.classList.remove("lt-hidden");
      clearTimeout(hideTimer);
      hideTimer = setTimeout(hideBar, 4e3);
    }
    function hideBar() {
      bar.classList.add("lt-hidden");
    }
    setInterval(() => {
      const touch = getMetrics().touch;
      const onYouTube2 = app2.mode() === "youtube";
      const watching = route().kind === "watch";
      catcher.classList.toggle("lt-hidden", !(touch && onYouTube2 && watching));
      corner.classList.toggle("lt-hidden", !(touch && onYouTube2 && !watching));
      if (!(touch && onYouTube2 && watching)) hideBar();
    }, 500);
  }

  // userscript/src/ui/hide.js
  var CAPTIONS = '.ytp-caption-window-container, .caption-window, ytlr-captions-renderer, [class*="caption-window"], [class*="captions-text"]';
  var PATH = "data-lt-vpath";
  var SHOW = "data-lt-show";
  var captionEls = [];
  var runs = 0;
  function mark() {
    const keep = /* @__PURE__ */ new Set();
    const add = (el) => {
      for (let e = el; e && e !== document.body && e !== document.documentElement; e = e.parentElement) keep.add(e);
    };
    document.querySelectorAll("video").forEach(add);
    if (runs++ % 3 === 0) captionEls = Array.prototype.filter.call(document.querySelectorAll(CAPTIONS), (el) => !el.closest("#loltube-stage"));
    captionEls.forEach((el) => {
      if (!el.isConnected) return;
      add(el.parentElement);
      if (!el.hasAttribute(SHOW)) el.setAttribute(SHOW, "");
    });
    document.querySelectorAll("[" + PATH + "]").forEach((e) => {
      if (!keep.has(e)) e.removeAttribute(PATH);
    });
    keep.forEach((e) => {
      if (!e.hasAttribute(PATH)) e.setAttribute(PATH, "");
    });
  }
  function installHide(active2) {
    mark();
    setInterval(() => {
      if (active2()) mark();
    }, 400);
  }
  function withYouTubeShown(fn) {
    const root = document.documentElement;
    if (!root.classList.contains("lt-own")) return fn();
    root.classList.remove("lt-own");
    try {
      return fn();
    } finally {
      root.classList.add("lt-own");
    }
  }

  // userscript/src/ui/screen.js
  var ACTION_ROLES = /^(button|link|option|menuitem|tab|checkbox|radio|switch)$/;
  var INTERRUPT_PAGE = /(welcome|account|sign-?in|identity|consent|onboard|age-?gate|kids|profile|setup|survey|upsell|privacy|terms)/i;
  var CODE_RE = /^[A-Z0-9]{3,5}([- ][A-Z0-9]{3,5}){1,3}$/;
  var MAX_NODES = 4e3;
  function stageEl3() {
    return document.getElementById("loltube-stage");
  }
  function shown(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === "none" || parseFloat(cs.opacity) < 0.08) return false;
    }
    return true;
  }
  function findInterrupt(context) {
    if (!maybeInterrupt(context)) return null;
    return withYouTubeShown(() => findInterruptNow(context));
  }
  var DIALOGS = 'yt-unified-overlay-stage [role="dialog"], ytlr-overlay-section-renderer, [role="alertdialog"]';
  function maybeInterrupt(context) {
    if (!document.body) return false;
    const stage2 = stageEl3();
    const dialogs = document.querySelectorAll(DIALOGS);
    for (let i = 0; i < dialogs.length; i++) if (!(stage2 && stage2.contains(dialogs[i])) && hasContent(dialogs[i])) return true;
    const pages = document.querySelectorAll("yt-route > *");
    for (let i = 0; i < pages.length; i++) if (INTERRUPT_PAGE.test(pages[i].tagName) && hasContent(pages[i])) return true;
    return context === "player" && !!document.querySelector("ytlr-watch-page-error");
  }
  function findInterruptNow(context) {
    if (!document.body) return null;
    const dialogs = document.querySelectorAll(DIALOGS);
    for (let i = dialogs.length - 1; i >= 0; i--) {
      const d = dialogs[i];
      if (stageEl3() && stageEl3().contains(d)) continue;
      if (shown(d) && hasContent(d)) return d;
    }
    const pages = document.querySelectorAll("yt-route > *");
    for (const pg of pages) {
      if (INTERRUPT_PAGE.test(pg.tagName) && shown(pg) && hasContent(pg)) return pg;
    }
    if (context === "player") {
      const err = document.querySelector("ytlr-watch-page-error");
      if (err && shown(err) && hasContent(err)) return err;
    }
    return null;
  }
  function hasContent(el) {
    const t = (el.textContent || "").replace(/\s+/g, "");
    return t.length > 1;
  }
  function directText(el) {
    let t = "";
    for (const n of el.childNodes) if (n.nodeType === 3) t += n.textContent;
    return t.replace(/\s+/g, " ").trim();
  }
  function isAction(el) {
    const role = el.getAttribute("role");
    if (role && ACTION_ROLES.test(role)) return true;
    const tag = el.tagName;
    if (tag === "BUTTON" || tag === "A") return true;
    const ti = el.getAttribute("tabindex");
    if (ti !== null && ti !== "-1" && tag.indexOf("-") > 0) return true;
    return /-(button|tile|item|option|chip)$/i.test(tag) && !/-(text|title|label|icon|image)$/i.test(tag);
  }
  function bgImage(cs) {
    const b = cs.backgroundImage;
    if (!b || b === "none") return null;
    const m = b.match(/url\(["']?([^"')]+)["']?\)/);
    return m ? m[1] : null;
  }
  function readYouTubeScreen(context) {
    return withYouTubeShown(() => readNow(context));
  }
  function readNow(context) {
    const target = findInterruptNow(context);
    if (!target) return null;
    const vw = window.innerWidth || 1920;
    const vh = window.innerHeight || 1080;
    const texts = [];
    const images = [];
    const actions = [];
    let count = 0;
    let focused = null;
    function inView(r) {
      return r.width >= 2 && r.height >= 2 && r.right > 0 && r.bottom > 0 && r.left < vw && r.top < vh;
    }
    function walk2(el, opacity, action, qr) {
      if (count++ > MAX_NODES) return;
      let cs;
      try {
        cs = getComputedStyle(el);
      } catch (e) {
        return;
      }
      if (cs.display === "none") return;
      const op = opacity * (parseFloat(cs.opacity) || 0);
      if (op < 0.08) return;
      const tag = el.tagName;
      if (tag === "SCRIPT" || tag === "STYLE" || tag === "VIDEO" || tag === "TEMPLATE") return;
      const r = el.getBoundingClientRect();
      let act = action;
      if (act && !act.el.getAttribute("role") && ACTION_ROLES.test(el.getAttribute("role") || "") && act.el.contains(el)) act.el = el;
      if (!act && isAction(el) && inView(r)) {
        act = { el, texts: [], images: [], rect: r, label: (el.getAttribute("aria-label") || "").trim(), selected: el.getAttribute("aria-selected") === "true" || el.getAttribute("aria-checked") === "true" };
        actions.push(act);
      }
      if (document.activeElement === el || el.classList.contains("zylon-focus") || el.hasAttribute("focused")) focused = act || focused;
      const t = directText(el);
      if (t && inView(r)) {
        const item = { text: t, size: parseFloat(cs.fontSize) || 16, weight: parseInt(cs.fontWeight, 10) || 400, top: r.top, left: r.left, el };
        if (act) act.texts.push(item);
        else texts.push(item);
      }
      if (inView(r) && r.width >= 40 && r.height >= 40) {
        let src = null;
        if (tag === "IMG") src = el.currentSrc || el.src;
        else if (tag === "CANVAS" && r.width >= 100) {
          try {
            src = el.toDataURL();
          } catch (e) {
          }
        } else if (tag === "svg" || tag === "SVG") {
          if (r.width >= 120 && Math.abs(r.width - r.height) < r.width * 0.15) {
            try {
              src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(el));
            } catch (e) {
            }
          }
        } else src = bgImage(cs);
        if (src && !/^data:image\/gif/.test(src)) {
          const square = Math.abs(r.width - r.height) < r.width * 0.12;
          const im = { src, w: r.width, h: r.height, square, qr: qr || /qr/i.test(tag), top: r.top, left: r.left };
          if (act) act.images.push(im);
          else images.push(im);
        }
      }
      if (tag === "svg" || tag === "SVG") return;
      const inQr = qr || /qr/i.test(tag);
      for (const c of el.children) walk2(c, op, act, inQr);
    }
    walk2(target, 1, null, false);
    const order = (a, b) => a.top - b.top || a.left - b.left;
    texts.sort(order);
    images.sort(order);
    actions.sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
    for (const a of actions) {
      a.texts.sort(order);
      a.text = a.texts.map((x) => x.text).join(" · ") || a.label;
    }
    return { root: target, texts, images, actions: actions.filter((a) => a.text || a.images.length), focused, nodes: count };
  }
  function fallbackTitle(root) {
    const tag = root && root.tagName || "";
    if (/account/i.test(tag)) return "Who’s watching?";
    if (/welcome/i.test(tag)) return "Welcome to YouTube";
    if (/sign-?in/i.test(tag)) return "Sign in to YouTube";
    if (/error/i.test(tag)) return "Something went wrong";
    return "";
  }
  function describe(snap, opts) {
    if (!snap) return null;
    const ignore = opts && opts.ignoreTexts || [];
    const texts = snap.texts.filter((t) => t.text.length > 1 && !/^\d{1,2}:\d{2}(:\d{2})?$/.test(t.text) && ignore.indexOf(t.text) < 0);
    const actions = snap.actions.filter((a) => a.text && a.text.length < 80);
    if (!texts.length && !actions.length) return null;
    let title = null;
    let biggest = 0;
    for (const t of texts) {
      if (CODE_RE.test(t.text)) continue;
      if (t.size > biggest + 0.5) {
        biggest = t.size;
        title = t;
      }
    }
    const code = texts.find((t) => CODE_RE.test(t.text)) || null;
    const lines = texts.filter((t) => t !== title && t !== code).map((t) => t.text);
    const qr = snap.images.find((i) => i.qr) || snap.images.find((i) => i.square && i.w >= 120) || null;
    return {
      title: title ? title.text : fallbackTitle(snap.root),
      lines,
      code: code ? code.text : null,
      qr: qr ? qr.src : null,
      root: snap.root,
      buttons: actions.slice(0, 12).map((a) => ({ text: a.text, el: a.el, pic: (a.images.find((i) => i.square) || {}).src || null, focused: snap.focused === a, selected: a.selected })),
      key: [title && title.text, code && code.text, lines.join("|"), actions.map((a) => a.text).join("|")].join("#")
    };
  }
  function pointTarget(el) {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    let target = el;
    for (; ; ) {
      let next2 = null;
      for (const c of target.children) {
        const cr = c.getBoundingClientRect();
        if (cr.width > 0 && cr.height > 0 && x >= cr.left && x <= cr.right && y >= cr.top && y <= cr.bottom) next2 = c;
      }
      if (!next2) return target;
      target = next2;
    }
  }
  function pressYouTube(button) {
    if (!button || !button.isConnected) return false;
    const el = pointTarget(button);
    const r = button.getBoundingClientRect();
    const base = { bubbles: true, cancelable: true, composed: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
    const P = typeof PointerEvent === "function" ? PointerEvent : MouseEvent;
    const pt = { pointerId: 1, pointerType: "mouse", isPrimary: true };
    try {
      el.dispatchEvent(new P("pointerover", Object.assign({}, pt, base)));
      el.dispatchEvent(new MouseEvent("mouseover", base));
      el.dispatchEvent(new MouseEvent("mousemove", base));
      el.dispatchEvent(new P("pointerdown", Object.assign({ buttons: 1 }, pt, base)));
      el.dispatchEvent(new MouseEvent("mousedown", Object.assign({ buttons: 1 }, base)));
      el.dispatchEvent(new P("pointerup", Object.assign({}, pt, base)));
      el.dispatchEvent(new MouseEvent("mouseup", base));
      el.dispatchEvent(new MouseEvent("click", base));
    } catch (e) {
      try {
        el.click();
      } catch (e2) {
        return false;
      }
    }
    return true;
  }
  var pressLog = window.__ltPressLog = window.__ltPressLog || [];
  function log(msg) {
    pressLog.push(Math.round(performance.now()) + " " + msg);
    if (pressLog.length > 80) pressLog.shift();
  }
  function keyToYouTube(name) {
    passKeysToYouTube(1);
    if (nativeKey(name)) return "native";
    const codes = { ok: [13, "Enter"], back: [27, "Escape"], up: [38, "ArrowUp"], down: [40, "ArrowDown"], left: [37, "ArrowLeft"], right: [39, "ArrowRight"] };
    const c = codes[name];
    if (!c) return null;
    const a = document.activeElement;
    const target = a && a !== document.body && !(stageEl3() && stageEl3().contains(a)) ? a : document;
    for (const type of ["keydown", "keyup"]) {
      const ev = new KeyboardEvent(type, { key: c[1], code: c[1], keyCode: c[0], which: c[0], bubbles: true, cancelable: true });
      ev.__lt = true;
      target.dispatchEvent(ev);
    }
    return "event";
  }
  function youTubeFocus() {
    const a = document.activeElement;
    if (a && a !== document.body && a !== document.documentElement && !(stageEl3() && stageEl3().contains(a))) {
      const inner = a.querySelectorAll ? a.querySelectorAll(".zylon-focus") : [];
      return inner.length ? inner[inner.length - 1] : a;
    }
    const z = document.querySelectorAll(".zylon-focus");
    for (let i = z.length - 1; i >= 0; i--) if (!z[i].querySelector(".zylon-focus")) return z[i];
    return null;
  }
  var CMD_KEY = /^(onSelectCommand|command|navigationEndpoint|serviceEndpoint|onTap|onClickCommand|onSelect|endpoint)$/;
  var looksLikeCommand = (v) => v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).some((k) => /(Endpoint|Command)$/.test(k));
  function commandOf(el) {
    let budget = 4e3;
    const seen = /* @__PURE__ */ new Set();
    function look(obj, depth) {
      if (!obj || typeof obj !== "object" || depth > 5 || budget-- <= 0 || seen.has(obj)) return null;
      if (typeof Node === "function" && obj instanceof Node || obj === window) return null;
      seen.add(obj);
      let keys;
      try {
        keys = Object.keys(obj);
      } catch (e) {
        return null;
      }
      for (const k of keys) {
        let v;
        try {
          v = obj[k];
        } catch (e) {
          continue;
        }
        if (CMD_KEY.test(k) && looksLikeCommand(v)) return v;
      }
      for (const k of keys.slice(0, 60)) {
        let v;
        try {
          v = obj[k];
        } catch (e) {
          continue;
        }
        if (v && typeof v === "object") {
          const r = look(v, depth + 1);
          if (r) return r;
        }
      }
      return null;
    }
    for (let e = el, i = 0; e && i < 3; e = e.parentElement, i++) {
      for (const k of Object.keys(e)) {
        const r = look(e[k], 0);
        if (r) return r;
      }
    }
    return null;
  }
  function activateYouTube(el, changed, label, onFail) {
    log('press "' + (label || el.tagName) + '"');
    let steps = 0;
    let lastFocus = null;
    let stuck = 0;
    const done = (how) => {
      if (changed() || !el.isConnected) {
        log("answered (" + how + ")");
        return true;
      }
      return false;
    };
    const viaKeys = () => {
      if (done("keys")) return;
      const f = youTubeFocus();
      if (f && (f === el || el.contains(f))) {
        log("OK on it (" + keyToYouTube("ok") + ")");
        setTimeout(() => done("ok") || viaCommand(), 1300);
        return;
      }
      if (!f || steps++ > 12 || stuck > 2) {
        log(f ? "the arrows don’t reach it" : "no YouTube focus");
        viaCommand();
        return;
      }
      stuck = f === lastFocus ? stuck + 1 : 0;
      lastFocus = f;
      const a = f.getBoundingClientRect();
      const b = el.getBoundingClientRect();
      const dx = b.left + b.width / 2 - (a.left + a.width / 2);
      const dy = b.top + b.height / 2 - (a.top + a.height / 2);
      const dir = Math.abs(dy) > Math.abs(dx) * 0.6 && Math.abs(dy) > 4 ? dy > 0 ? "down" : "up" : dx > 0 ? "right" : "left";
      log(dir + " (" + keyToYouTube(dir) + ")");
      setTimeout(viaKeys, 280);
    };
    const viaCommand = () => {
      if (done("keys")) return;
      const cmd = commandOf(el);
      if (cmd && resolve(cmd)) {
        log("command " + Object.keys(cmd).join(","));
        setTimeout(() => done("command") || viaPointer(), 1500);
        return;
      }
      viaPointer();
    };
    const viaPointer = () => {
      if (done("command")) return;
      log("pointer");
      pressYouTube(el);
      setTimeout(() => {
        if (done("pointer")) return;
        log("nothing worked");
        if (onFail) onFail();
      }, 1500);
    };
    viaKeys();
  }
  window.__ltCommands = (context) => {
    const snap = readYouTubeScreen(context);
    if (!snap) return null;
    return snap.actions.map((a) => {
      const c = commandOf(a.el);
      return { text: a.text, tag: a.el.tagName.toLowerCase(), command: c ? JSON.stringify(c).slice(0, 160) : null, props: Object.keys(a.el).slice(0, 12) };
    });
  };
  function createScreen(ctl2) {
    const root = h("div", { class: "lt-screen" });
    const box = h("div", { class: "lt-screen-box" });
    root.appendChild(h("div", { class: "lt-screen-glow" }));
    root.appendChild(box);
    layer("screen").appendChild(root);
    let open2 = false;
    let sc = null;
    let opts = null;
    let lastKey = null;
    let timer = null;
    let emptySince = 0;
    let pressedAt = 0;
    let seen = false;
    let shownAt = 0;
    let shownRoot = null;
    let shownTitle = null;
    function render(d) {
      shownRoot = d.root || null;
      shownTitle = d.title || "";
      const focusedText = (() => {
        const f = box.querySelector(".lt-focus");
        return f ? f.getAttribute("data-text") : null;
      })();
      clear(box);
      const head = h("div", { class: "lt-screen-head" }, icon(opts.icon || "youtube", "lt-screen-icon"), h("span", null, opts.label || "YouTube"));
      box.appendChild(head);
      if (d.title) box.appendChild(h("div", { class: "lt-screen-title" }, d.title));
      const body = h("div", { class: "lt-screen-body" });
      const textCol = h("div", { class: "lt-screen-text" });
      for (const l of d.lines) textCol.appendChild(h("div", { class: "lt-screen-line" + (/^(yt\.be|youtube\.com|www\.)/i.test(l) ? " lt-screen-url" : "") }, l));
      if (d.code) textCol.appendChild(h("div", { class: "lt-screen-code" }, d.code));
      body.appendChild(textCol);
      if (d.qr) body.appendChild(h("div", { class: "lt-screen-qr" }, h("img", { src: d.qr, alt: "" })));
      box.appendChild(body);
      const btns = h("div", { class: "lt-screen-buttons" });
      let first = null;
      let again = null;
      d.buttons.forEach((b, i) => {
        const el = h(
          "div",
          { class: "lt-f lt-btn" + (i === 0 ? " lt-btn-primary" : "") + (b.pic ? " lt-screen-account" : ""), data: { text: b.text } },
          b.pic ? h("img", { class: "lt-screen-avatar", src: b.pic, alt: "" }) : null,
          h("span", null, b.text)
        );
        onActivate(el, () => {
          pressedAt = Date.now();
          const root2 = shownRoot;
          const title = shownTitle;
          activateYouTube(b.el, () => !open2 || shownRoot !== root2 || shownTitle !== title || !b.el.isConnected, b.text, () => {
            if (open2) toast("YouTube didn’t react. “Answer on YouTube’s screen” lets you use the remote there.", { icon: "info", ms: 6e3 });
          });
        });
        btns.appendChild(el);
        if (!first) first = el;
        if (focusedText && focusedText === b.text) again = el;
      });
      if (ctl2.answerOnYouTube) {
        const yt = h("div", { class: "lt-f lt-btn lt-screen-yt", data: { text: "__yt" } }, icon("youtube"), h("span", null, "Answer on YouTube’s screen"));
        onActivate(yt, () => {
          const o = opts;
          hide();
          ctl2.answerOnYouTube(o);
        });
        btns.appendChild(yt);
        if (focusedText === "__yt") again = yt;
      }
      const back = h("div", { class: "lt-f lt-btn lt-screen-back", data: { text: "__back" } }, icon("home"), h("span", null, opts.backLabel || "Loltube Home"));
      onActivate(back, () => goBack());
      btns.appendChild(back);
      if (focusedText === "__back") again = back;
      box.appendChild(btns);
      if (sc) setFocus(box, again || first || back);
    }
    function goBack() {
      const o = opts;
      hide();
      if (o && o.onBack) o.onBack();
      else ctl2.home();
    }
    function poll() {
      if (!open2) return;
      const d = describe(readYouTubeScreen(opts.context), opts);
      if (!d) {
        if (!emptySince) emptySince = Date.now();
        if (!seen && Date.now() - shownAt < (opts.waitMs || 0)) return;
        if (Date.now() - emptySince > (opts.keepMs || 1600)) {
          const o = opts;
          hide();
          if (o.onDone) o.onDone();
        }
        return;
      }
      emptySince = 0;
      seen = true;
      if (d.key !== lastKey) {
        lastKey = d.key;
        render(d);
      }
    }
    function show3(o) {
      const d = describe(readYouTubeScreen(o.context), o);
      if (!d && !o.force) return false;
      opts = o;
      lastKey = null;
      emptySince = 0;
      seen = !!d;
      shownAt = Date.now();
      if (!open2) {
        open2 = true;
        root.classList.add("lt-visible");
        sc = openScope(box, {
          name: "screen",
          onBack: () => goBack(),
          onKey: (key) => {
            if (key === "red" || key === "menu") return false;
            return false;
          }
        });
      }
      if (d) {
        lastKey = d.key;
        render(d);
      } else render({ title: o.waitTitle || "One moment…", lines: o.waitLines || [], code: null, qr: null, buttons: [], key: "" });
      clearInterval(timer);
      timer = setInterval(poll, 700);
      return true;
    }
    function hide() {
      if (!open2) return;
      open2 = false;
      clearInterval(timer);
      if (sc) sc.close();
      sc = null;
      root.classList.remove("lt-visible");
      opts = null;
    }
    return {
      show: show3,
      hide,
      isOpen: () => open2,
      reason: () => opts ? opts.reason : null,
      lastPress: () => pressedAt
    };
  }
  window.__ltReadYouTube = (context) => {
    const snap = readYouTubeScreen(context);
    const d = describe(snap);
    return d ? Object.assign({}, d, { buttons: d.buttons.map((b) => b.text), root: snap.root.tagName }) : null;
  };
  var PRESTART_TAG = /(welcome|account|sign-?in|identity|onboard|profile|setup|upsell)/i;
  var PRESTART_TITLE = /(who.?s watching|welcome|sign in|signed in|guest|choose an account|account)/i;
  var GUEST_BUTTON = /(guest|signed out|not now|skip|no thanks|maybe later|later|without|continue|get started|dismiss|close|cancel)/i;
  var NOT_GUEST = /(add account|add a kid|sign in|use another|kid)/i;
  var MORE_BUTTON = /^\s*(more options|more ways to watch|other options|more|options)\s*$/i;
  var quietTry = 0;
  var moreTries = [];
  function answerAsGuest() {
    const snap = readYouTubeScreen("start");
    const d = describe(snap);
    if (!d || !d.root) return false;
    const page = d.root.parentElement && d.root.parentElement.tagName === "YT-ROUTE";
    if (!page || !(PRESTART_TAG.test(d.root.tagName) || PRESTART_TITLE.test(d.title || ""))) return false;
    const b = d.buttons.find((x) => GUEST_BUTTON.test(x.text) && !NOT_GUEST.test(x.text));
    const root = d.root;
    if (!b) {
      const more = d.buttons.find((x) => MORE_BUTTON.test(x.text));
      const now = Date.now();
      moreTries = moreTries.filter((t) => now - t < 6e4);
      if (!more || moreTries.length >= 3 && now - quietTry >= 4e3) return false;
      if (now - quietTry < 4e3) return true;
      quietTry = now;
      moreTries.push(now);
      log('start screen: "' + more.text + '" by itself, for "Watch as guest"');
      const opened = () => {
        if (!root.isConnected || !findInterrupt("start")) return true;
        const now2 = describe(readYouTubeScreen("start"));
        return !!(now2 && now2.buttons.some((x) => GUEST_BUTTON.test(x.text) && !NOT_GUEST.test(x.text)));
      };
      activateYouTube(more.el, opened, more.text, null);
      return true;
    }
    if (Date.now() - quietTry < 4e3) return true;
    quietTry = Date.now();
    log('start screen: "' + b.text + '" by itself');
    activateYouTube(b.el, () => !root.isConnected || !findInterrupt("start"), b.text, null);
    return true;
  }

  // userscript/src/ui/search.js
  var SEARCH_DELAY = 650;
  var SUGGEST_DELAY = 140;
  var state2 = { query: "", results: [], resultsFor: null, focusKey: null };
  function remember(q) {
    if (!get("keepSearchHistory") || !q) return;
    const list = (get("searchHistory") || []).filter((x) => x.toLowerCase() !== q.toLowerCase());
    list.unshift(q);
    set("searchHistory", list.slice(0, 12));
  }
  function openSearch(ctx) {
    const root = h("div", { class: "lt-search" });
    const left = h("div", { class: "lt-sk" });
    const right = h("div", { class: "lt-sres lt-scrolly" });
    root.appendChild(left);
    root.appendChild(right);
    const input = h("input", {
      class: "lt-sq-input",
      type: "search",
      spellcheck: "false",
      autocomplete: "off",
      autocapitalize: "off",
      enterkeyhint: "search",
      placeholder: "Search YouTube"
    });
    const box = h("div", { class: "lt-f lt-sq", data: { key: "box" } }, icon("search", "lt-sq-icon"), input);
    const typeHint = h("div", { class: "lt-sq-hint" }, "OK opens the keyboard");
    onActivate(box, () => startTyping());
    input.addEventListener("input", () => setQuery(input.value));
    input.addEventListener("keydown", (ev) => {
      if (ev.keyCode === 13) {
        ev.preventDefault();
        input.blur();
        runSearch(true, true);
      }
    });
    input.addEventListener("focus", () => box.classList.add("lt-typing"));
    input.addEventListener("blur", () => box.classList.remove("lt-typing"));
    left.appendChild(box);
    left.appendChild(typeHint);
    const sugTitle = h("div", { class: "lt-ssug-title" });
    const sugList = h("div", { class: "lt-ssug lt-scrolly" });
    left.appendChild(sugTitle);
    left.appendChild(sugList);
    layer("panel").appendChild(root);
    setTimeout(() => root.classList.add("lt-in"), 10);
    let closed = false;
    let searchTimer = null;
    let sugTimer = null;
    let seq2 = 0;
    let sugSeq = 0;
    function startTyping() {
      setFocus(root, box);
      input.value = state2.query;
      input.focus();
      try {
        input.setSelectionRange(input.value.length, input.value.length);
      } catch (e) {
      }
    }
    function setQuery(q) {
      q = q.replace(/\s+/g, " ").replace(/^\s+/, "").slice(0, 120);
      if (q === state2.query) return;
      state2.query = q;
      if (input.value !== q && document.activeElement !== input) input.value = q;
      clearTimeout(searchTimer);
      clearTimeout(sugTimer);
      searchTimer = setTimeout(() => runSearch(false), SEARCH_DELAY);
      sugTimer = setTimeout(loadSuggestions, SUGGEST_DELAY);
    }
    function drawSuggestions(title, list, kind) {
      const q = state2.query.trim().toLowerCase();
      sugTitle.textContent = list.length ? title : "";
      clear(sugList);
      list.slice(0, getMetrics().compact ? 6 : 9).forEach((s) => {
        const low = s.toLowerCase();
        const label = kind === "suggest" && q && low.indexOf(q) === 0 ? [h("span", { class: "lt-ssug-typed" }, s.slice(0, q.length)), s.slice(q.length)] : [s];
        const el = h("div", { class: "lt-f lt-ssug-item", data: { key: "s:" + s } }, icon(kind === "recent" ? "history" : "search", "lt-ssug-icon"), h("span", { class: "lt-ssug-text" }, label));
        onActivate(el, () => {
          state2.query = s;
          input.value = s;
          runSearch(true, true);
        });
        sugList.appendChild(el);
      });
    }
    function loadSuggestions() {
      const q = state2.query.trim();
      if (!q) {
        const recent = get("keepSearchHistory") ? get("searchHistory") || [] : [];
        drawSuggestions("Recent searches", recent, "recent");
        return;
      }
      const mine = ++sugSeq;
      httpJson("https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&q=" + encodeURIComponent(q)).then((r) => {
        if (mine !== sugSeq || closed) return;
        const list = (Array.isArray(r) && Array.isArray(r[1]) ? r[1] : []).filter((s) => typeof s === "string" && s.toLowerCase() !== q.toLowerCase());
        drawSuggestions("Suggestions", list, "suggest");
      }).catch(() => {
        if (mine === sugSeq && !closed) drawSuggestions("", [], "suggest");
      });
    }
    function drawMessage(ic, text, spin) {
      clear(right);
      right.appendChild(h("div", { class: "lt-sres-msg" }, spin ? h("div", { class: "lt-spinner" }) : icon(ic, "lt-sres-msg-icon"), h("div", null, text)));
    }
    function resultCard(c, i) {
      const isChannel = c.kind === "channel";
      const title = h("div", { class: "lt-scard-title" }, c.title);
      const el = h(
        "div",
        { class: "lt-f lt-scard" + (isChannel ? " lt-scard-channel" : ""), data: { key: "r:" + c.key, index: i } },
        h("div", { class: "lt-scard-thumb" }, img(c.thumb || fallbackThumb(c), fallbackThumb(c)), c.duration ? h("div", { class: "lt-dur" + (c.kind === "live" ? " lt-live" : "") }, c.kind === "live" ? "LIVE" : c.duration) : null),
        title,
        h("div", { class: "lt-scard-sub" }, isChannel ? "Channel" : [c.line1, c.line2].filter(Boolean).join("  •  "))
      );
      onActivate(el, () => pick(c));
      if (get("deArrow") && c.videoId && !isChannel) {
        branding(c.videoId).then((b) => {
          if (b && b.title) title.textContent = b.title;
        });
      }
      return el;
    }
    function drawResults() {
      clear(right);
      const q = state2.resultsFor || "";
      if (!state2.results.length) {
        drawMessage("info", "Nothing found for “" + q + "”.");
        return;
      }
      right.appendChild(h("div", { class: "lt-sres-head" }, "Results for “" + q + "”"));
      const grid = h("div", { class: "lt-sres-grid" });
      state2.results.forEach((c, i) => grid.appendChild(resultCard(c, i)));
      right.appendChild(grid);
    }
    function runSearch(now, focusResults) {
      clearTimeout(searchTimer);
      const q = state2.query.trim();
      if (!q) {
        state2.results = [];
        state2.resultsFor = null;
        drawMessage("search", "Type what you are looking for. Suggestions show up on the left, results here.");
        return;
      }
      if (q === state2.resultsFor && state2.results.length) {
        if (now) remember(q);
        if (focusResults) focusFirstResult();
        return;
      }
      const mine = ++seq2;
      if (!state2.results.length || state2.resultsFor !== q) drawMessage("", "Searching…", true);
      search(q).then((resp) => {
        if (mine !== seq2 || closed) return;
        const seen = {};
        const cards = [];
        for (const r of extractPage(resp).rows) {
          for (const c of r.cards) {
            if (seen[c.key] || c.kind === "short") continue;
            seen[c.key] = 1;
            cards.push(c);
          }
        }
        state2.results = cards.slice(0, 48);
        state2.resultsFor = q;
        const hadFocus = right.contains(currentFocus(root));
        drawResults();
        if (focusResults || hadFocus) focusFirstResult();
        if (now) remember(q);
      }).catch((e) => {
        if (mine !== seq2 || closed) return;
        drawMessage("info", "Couldn't search right now" + (e && e.message ? " (" + e.message + ")" : "") + ".");
      });
    }
    function focusFirstResult() {
      const first = right.querySelector(".lt-scard");
      if (first) setFocus(root, first);
    }
    function pick(c) {
      remember(state2.query.trim());
      const cur = currentFocus(root);
      state2.focusKey = cur && cur.getAttribute("data-key");
      const cmd = c.command || {};
      close(true);
      if (cmd.watchEndpoint && c.kind !== "channel") ctx.play(c);
      else ctx.openCard(c);
    }
    function keyEl(k) {
      const all2 = root.querySelectorAll(".lt-f");
      for (let i = 0; i < all2.length; i++) if (all2[i].getAttribute("data-key") === k) return all2[i];
      return null;
    }
    const sc = openScope(root, {
      name: "search",
      onKey(k, ev) {
        if (document.activeElement === input && (k === "up" || k === "down")) input.blur();
        if (k === "back" && ev && ev.keyCode === 8 && document.activeElement !== input) {
          setQuery(state2.query.slice(0, -1));
          input.value = state2.query;
          return true;
        }
        if (k === "back" && document.activeElement === input) {
          input.blur();
          return true;
        }
        if (k === "green") {
          close();
          return true;
        }
        return false;
      },
      onBack: () => close()
    });
    sc.scope.onChar = (c) => {
      startTyping();
      setQuery(state2.query + c);
      input.value = state2.query;
    };
    function close(keep) {
      if (closed) return;
      closed = true;
      clearTimeout(searchTimer);
      clearTimeout(sugTimer);
      input.blur();
      sc.close();
      root.classList.remove("lt-in");
      setTimeout(() => root.remove(), 180);
      if (!keep && ctx.onClose) ctx.onClose();
    }
    input.value = state2.query;
    loadSuggestions();
    if (state2.resultsFor && state2.resultsFor === state2.query.trim() && state2.results.length) drawResults();
    else runSearch(false);
    const again = state2.focusKey && keyEl(state2.focusKey);
    state2.focusKey = null;
    if (again) sc.focus(again);
    else startTyping();
    return { close: () => close() };
  }

  // userscript/src/ui/app.js
  var home = null;
  var player3 = null;
  var screen2 = null;
  var mode = "home";
  var handoff = null;
  var dismissed = /* @__PURE__ */ new WeakSet();
  var retried = null;
  var afterPlayer = null;
  var own2 = () => !get("youtubeScreens");
  function applyOwn() {
    document.documentElement.classList.toggle("lt-own", own2());
  }
  function showHome(opts) {
    if (onYouTube) {
      onYouTube = null;
      applyOwn();
    }
    const fromPlayer = mode === "player" || player3 && player3.isOpen();
    mode = "home";
    handoff = null;
    if (player3) player3.close();
    if (fromPlayer) detachYouTube();
    if (screen2 && !(opts && opts.keepScreen)) screen2.hide();
    home.show(opts);
    pauseStrayVideo();
    if (fromPlayer && afterPlayer) {
      const after = afterPlayer;
      afterPlayer = null;
      setTimeout(after, 30);
    }
  }
  function detachYouTube() {
    const v = video();
    try {
      if (v && !v.paused) v.pause();
    } catch (e) {
    }
    if (route().kind === "watch" && !resolve({ browseEndpoint: { browseId: "default" } })) keyToYouTube("back");
  }
  function play(cmd, info, opts) {
    const id = cmd && cmd.watchEndpoint && cmd.watchEndpoint.videoId;
    if (!own2() || !id) return handOff(cmd);
    if (opts && opts.after) afterPlayer = opts.after;
    else if (mode !== "player") afterPlayer = null;
    const fromPreview = !!(preview && preview.playing && preview.videoId === id && route().videoId === id && cmd.watchEndpoint.startTimeSeconds !== 0);
    stopPreview(true);
    clearTimeout(previewDetach);
    mode = "player";
    handoff = null;
    home.hide();
    screen2.hide();
    player3.open(Object.assign({ videoId: id }, info || {}));
    if (fromPreview) {
      const v = video();
      if (v) v.muted = false;
      return;
    }
    if (!resolve(cmd)) go("/watch?v=" + encodeURIComponent(id) + (cmd.watchEndpoint.startTimeSeconds ? "&t=" + cmd.watchEndpoint.startTimeSeconds : ""));
  }
  var preview = null;
  var previewTimer = null;
  var previewOff = false;
  var previewDetach = null;
  function homeScopeOf() {
    const t = topScope();
    return t && t.name === "home" ? t : null;
  }
  function cardFocused(card, rowKey) {
    clearTimeout(previewTimer);
    if (preview) {
      if (card && card.key === preview.card.key && (rowKey || null) === preview.rowKey) return;
      if (card && rowKey && rowKey === preview.rowKey) return;
      stopPreview();
    }
    if (!card || !card.videoId || card.kind === "channel" || card.kind === "playlist" || card.kind === "short") return;
    if (!get("previews") || previewOff || !own2() || mode !== "home") return;
    previewTimer = setTimeout(() => startPreview(card, rowKey || null), Math.max(1, Number(get("previewDelay")) || 5) * 1e3);
  }
  function startPreview(card, rowKey) {
    if (mode !== "home" || !home.isVisible() || !homeScopeOf()) return;
    const cmd = card.command && card.command.watchEndpoint ? card.command : { watchEndpoint: { videoId: card.videoId } };
    clearTimeout(previewDetach);
    preview = { videoId: card.videoId, at: Date.now(), playing: false, lastT: null, card, playAt: 0, rowKey: rowKey || null };
    document.documentElement.classList.add("lt-previewing");
    if (!resolve(cmd)) stopPreview();
  }
  var fitted = null;
  function videoRoot() {
    const v = video();
    if (!v || !document.body) return null;
    let e = v;
    while (e.parentElement && e.parentElement !== document.body) e = e.parentElement;
    return e.parentElement === document.body ? e : null;
  }
  function fitVideo(rect) {
    const r = videoRoot();
    if (!r) return;
    unfitVideo();
    const st = r.style;
    fitted = { el: r, keep: [st.transform, st.transformOrigin, st.zIndex, st.position, st.pointerEvents, st.transition] };
    st.transition = "none";
    st.transform = "none";
    const base = r.getBoundingClientRect();
    if (!base.width || !base.height) return;
    const k = Math.min(rect.width / base.width, rect.height / base.height);
    const x = rect.left + (rect.width - base.width * k) / 2 - base.left;
    const y = rect.top + (rect.height - base.height * k) / 2 - base.top;
    if (getComputedStyle(r).position === "static") st.position = "relative";
    st.transformOrigin = "0 0";
    st.transform = "translate(" + x + "px," + y + "px) scale(" + k + ")";
    st.zIndex = "2147483001";
    st.pointerEvents = "none";
    document.documentElement.classList.add("lt-pv-video");
  }
  function unfitVideo() {
    document.documentElement.classList.remove("lt-pv-video");
    if (!fitted) return;
    const st = fitted.el.style;
    [st.transform, st.transformOrigin, st.zIndex, st.position, st.pointerEvents, st.transition] = fitted.keep;
    fitted = null;
  }
  function stopPreview(keepVideo) {
    clearTimeout(previewTimer);
    if (!preview) return;
    preview = null;
    unfitVideo();
    home.previewBox(null);
    document.documentElement.classList.remove("lt-previewing");
    if (keepVideo) return;
    const v = video();
    try {
      if (v && !v.paused) v.pause();
    } catch (e) {
    }
    clearTimeout(previewDetach);
    previewDetach = setTimeout(() => {
      if (!preview && mode === "home" && route().kind === "watch") detachYouTube();
    }, 1500);
  }
  function watchPreview() {
    if (!preview) return;
    if (mode !== "home" || !home.isVisible() || !homeScopeOf()) return stopPreview();
    const v = video();
    const r = route();
    if (v) {
      const mute = !get("previewSound");
      if (v.muted !== mute) v.muted = mute;
      if (!mute && v.volume === 0) v.volume = 1;
    }
    if (findInterrupt("player")) {
      previewOff = true;
      stopPreview();
      return;
    }
    if (r.kind === "watch" && r.videoId && r.videoId !== preview.videoId && Date.now() - preview.at > 2e3) return stopPreview();
    if (v && !v.paused && preview.lastT != null && v.currentTime !== preview.lastT && r.videoId === preview.videoId && !preview.playing) {
      preview.playing = true;
      preview.playAt = Date.now();
      const rect = home.previewBox(preview.card, preview.rowKey);
      if (rect) fitVideo(rect);
    }
    if (v) preview.lastT = v.currentTime;
    const openAfter = Number(get("previewOpen")) || 0;
    if (preview.playing && openAfter > 0) {
      const left = openAfter * 1e3 - (Date.now() - preview.playAt);
      home.previewProgress(1 - left / (openAfter * 1e3), Math.ceil(left / 1e3));
      if (left <= 0) {
        const c = preview.card;
        play(c.command && c.command.watchEndpoint ? c.command : { watchEndpoint: { videoId: c.videoId } }, cardInfo(c));
        return;
      }
    }
    if (v && v.ended && preview.playing) stopPreview();
    else if (!preview.playing && Date.now() - preview.at > 15e3) stopPreview();
  }
  function openSearchPage() {
    openSearch({
      play: (card) => play(card.command, cardInfo(card), { after: () => openSearchPage() }),
      openCard: (card) => {
        if (mode !== "home") showHome();
        ctl.openCard(card);
      }
    });
  }
  function cardInfo(card) {
    return card ? { title: card.title || "", channel: card.line1 || "", thumb: card.thumb || null } : {};
  }
  function showQuestion(context, extra) {
    if (!own2() || screen2.isOpen()) return screen2.isOpen();
    const info = player3.isOpen() ? player3.info() : null;
    const inPlayer = mode === "player";
    return screen2.show(
      Object.assign(
        {
          reason: context,
          context,
          label: "YouTube",
          icon: "youtube",
          ignoreTexts: info ? [info.title, info.channel].filter(Boolean) : [],
          onDone: () => {
            if (!player3.isOpen()) return home.reload();
            player3.retry();
            const pi = player3.info();
            if (pi && pi.videoId && route().kind !== "watch" && retried !== pi.videoId) {
              retried = pi.videoId;
              resolve({ watchEndpoint: { videoId: pi.videoId } });
            }
          },
          onBack: () => {
            const q = findInterrupt(context);
            if (q) dismissed.add(q);
            if (mode === "player") showHome();
          },
          backLabel: inPlayer ? "Back to Home" : "Not now"
        },
        extra || {}
      )
    );
  }
  var onYouTube = null;
  function answerOnYouTube(o) {
    const video2 = player3.isOpen() ? player3.info() : null;
    if (player3.isOpen()) player3.close();
    home.hide();
    mode = "youtube";
    handoff = null;
    onYouTube = { context: o && o.context || "start", video: video2, at: Date.now(), quiet: 0 };
    document.documentElement.classList.remove("lt-own");
    toast("YouTube’s own screen: use the remote. Loltube comes back when it’s answered (green: back now).", { icon: "youtube", ms: 7e3 });
  }
  function backFromYouTube() {
    const o = onYouTube;
    onYouTube = null;
    applyOwn();
    if (o && o.video && route().kind === "watch") {
      mode = "player";
      player3.open(o.video);
    } else showHome();
  }
  function signIn() {
    if (get("signInWith") !== "youtube") {
      if (mode === "player") showHome();
      screen2.hide();
      openSignIn(() => {
        home.renderNav();
        home.reload();
      });
      return;
    }
    if (!own2()) {
      showYouTube(true);
      resolve(SIGN_IN_COMMAND);
      return;
    }
    if (mode === "player") showHome();
    screen2.hide();
    resolve(SIGN_IN_COMMAND);
    screen2.show({
      reason: "signin",
      context: "signin",
      force: true,
      label: "Sign in",
      icon: "account",
      waitTitle: "Opening sign-in…",
      waitMs: 15e3,
      keepMs: 2500,
      backLabel: "Cancel",
      onDone: () => {
        setTimeout(() => {
          if (signedIn2()) toast("Signed in. Welcome!", { icon: "account" });
          home.reload();
        }, 1500);
      },
      onBack: () => keyToYouTube("back")
    });
  }
  function videoFailed(info) {
    openDialog({
      title: "This video didn't start",
      icon: "info",
      subtitle: "YouTube did not start playing it. Check the connection, or sign in to YouTube if it keeps happening.",
      buttons: [
        { label: "Try again", primary: true, onSelect: () => info && info.videoId && play({ watchEndpoint: { videoId: info.videoId } }, info) },
        signedIn2() !== true ? { label: "Sign in", onSelect: () => signIn() } : null,
        { label: "Home", onSelect: () => showHome() }
      ].filter(Boolean)
    });
  }
  function showYouTube(returnToHome) {
    mode = "youtube";
    home.hide();
    handoff = { at: Date.now(), sawAway: false, back: returnToHome ? "home" : null };
  }
  function pauseStrayVideo() {
    const v = video();
    if (v && !v.paused && route().kind !== "watch") {
      try {
        v.pause();
      } catch (e) {
      }
    }
  }
  function handOff(cmd) {
    if (own2()) {
      if (cmd && cmd.browseEndpoint) {
        if (!home.isVisible()) showHome();
        home.openBrowse("", cmd.browseEndpoint);
        return;
      }
      if (!resolve(cmd)) toast("YouTube isn't ready yet. Try again in a moment.", { icon: "info" });
      setTimeout(() => showQuestion("command"), 1200);
      return;
    }
    showYouTube(true);
    if (resolve(cmd)) return;
    const id = cmd && cmd.watchEndpoint && cmd.watchEndpoint.videoId;
    if (id) go("/watch?v=" + encodeURIComponent(id));
    else {
      showHome();
      toast("YouTube isn't ready yet. Try again in a moment.", { icon: "info" });
    }
  }
  function searchEndpoint() {
    const g = guideEntries().find((e) => e.key === "search");
    return g ? g.endpoint : null;
  }
  var ctl = {
    menuSelect(m) {
      if (m.page) {
        if (home.currentPage() === m.id && !home.inSubPage()) {
          home.reload();
          return;
        }
        home.openPage(m.id);
        return;
      }
      if (m.action === "settings") return ctl.openSettings();
      if (m.action === "search") return ctl.search();
      if (m.action === "jellyfin") return openJellyfin();
      if (m.action === "classic") return ctl.openClassic();
      if (m.action === "handoff" && m.endpoint) return handOff(m.endpoint);
    },
    search() {
      if (!own2()) {
        const ep = searchEndpoint();
        showYouTube(true);
        if (!(ep && resolve(ep))) go("/search");
        return;
      }
      openSearchPage();
    },
    greenKey() {
      if (own2()) ctl.search();
      else ctl.openClassic();
    },
    signIn: () => signIn(),
    cardFocused: (card, rowKey) => cardFocused(card, rowKey),
    /** OK on the preview box: full screen, carrying on from where the preview is. */
    openPreview() {
      if (!preview) return;
      const c = preview.card;
      play(c.command && c.command.watchEndpoint ? c.command : { watchEndpoint: { videoId: c.videoId } }, cardInfo(c));
    },
    openCard(card, opts) {
      const cmd = card.command || {};
      if (cmd.browseEndpoint && (card.kind === "channel" || card.kind === "playlist" || !cmd.watchEndpoint)) {
        home.openBrowse(card.title, cmd.browseEndpoint);
        return;
      }
      if (opts && opts.fromStart && cmd.watchEndpoint) {
        const copy = JSON.parse(JSON.stringify(cmd));
        copy.watchEndpoint.startTimeSeconds = 0;
        play(copy, cardInfo(card));
        return;
      }
      if (cmd.watchEndpoint) play(cmd, cardInfo(card));
      else handOff(cmd);
    },
    cardMenu(card) {
      const row = rowTitleOf(card);
      const items = [
        { label: card.progress > 0 ? "Resume" : "Play", icon: "play", onSelect: () => ctl.openCard(card) }
      ];
      if (card.progress > 0) items.push({ label: "Play from the start", icon: "replay", onSelect: () => ctl.openCard(card, { fromStart: true }) });
      if (row) {
        items.push({ label: "Move this row up", icon: "up", hint: row, onSelect: () => moveRow(row, -1) });
        items.push({ label: "Move this row down", icon: "down", hint: row, onSelect: () => moveRow(row, 1) });
        items.push({
          label: "Hide this row",
          icon: "hide",
          hint: row,
          onSelect: () => {
            if (home.currentPage() === "home") setHomeRow(row, false);
            else {
              const hidden = get("hiddenRows") || [];
              if (hidden.indexOf(row) < 0) hidden.push(row);
              set("hiddenRows", hidden);
            }
            home.refresh();
            toast("Row hidden. Settings › Home & cards › Rows on Home brings it back.", { icon: "hide" });
          }
        });
      }
      if (home.currentPage() === "home") {
        items.push({ label: "Choose rows on Home…", icon: "tune", hint: "Keep only the rows you want", onSelect: () => setTimeout(() => ctl.chooseRows(), 200) });
      }
      openDialog({ title: card.title, subtitle: [card.line1, card.line2].filter(Boolean).join("  •  "), items });
    },
    menuEdit(m, el) {
      openMenuEditor(m, el);
    },
    account() {
      if (signedIn()) accountDialog();
      else signIn();
    },
    chooseRows() {
      openRowChooser(home.rowTitles(), () => {
        if (home.isVisible()) home.refresh({ content: true });
      });
    },
    homeBack() {
      if (preview) {
        stopPreview();
        return;
      }
      if (home.inSubPage()) {
        home.back();
        return;
      }
      const focused = home.el.querySelector(".lt-focus");
      const inMenu = focused && focused.classList.contains("lt-nav-item");
      if (home.currentPage() !== "home") {
        home.openPage("home");
        return;
      }
      if (!inMenu) {
        home.focusMenuItem("home");
        return;
      }
      askExit();
    },
    openSettings(section) {
      openSettings({
        section: typeof section === "string" ? section : null,
        onClose: () => {
          refreshClocks();
          if (home.isVisible()) home.refresh();
        },
        openClassic: () => ctl.openClassic(),
        editMenuItem: (m) => openMenuEditor(m, null),
        signIn: () => signIn()
      });
    },
    openClassic() {
      if (own2()) {
        toast("YouTube’s own screens are switched off. Settings › Developer switches them on.", { icon: "info", ms: 4500 });
        return;
      }
      showYouTube(false);
      toast("Classic YouTube. Back on its Home brings you to Loltube again.", { icon: "youtube", ms: 4500 });
    },
    openInClassic(pageId) {
      const m = menuItems().find((x) => x.id === pageId);
      if (m && m.page) handOff({ browseEndpoint: { browseId: m.page.browseId, params: m.page.params || void 0 } });
      else ctl.openClassic();
    }
  };
  function rowTitleOf(card) {
    const el = home.el.querySelector(".lt-card.lt-focus");
    const row = el && el.closest(".lt-row");
    const r = row && row.__row;
    const t = r && (r.source ? r.source.title : r.title);
    return t || null;
  }
  function moveRow(title, dir) {
    const titles = [];
    home.el.querySelectorAll(".lt-row").forEach((row) => {
      const r = row.__row;
      const t = r && (r.source ? r.source.title : r.title);
      if (t && titles.indexOf(t) < 0) titles.push(t);
    });
    const i = titles.indexOf(title);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= titles.length) return;
    titles[i] = titles[j];
    titles[j] = title;
    set("rowOrder", titles);
    home.refresh();
  }
  function askExit() {
    openDialog({
      title: "Exit Loltube?",
      icon: "exit",
      buttons: [
        { label: "Exit", primary: true, onSelect: () => exitApp() },
        own2() ? null : { label: "Classic YouTube", onSelect: () => ctl.openClassic() },
        { label: "Cancel" }
      ].filter(Boolean)
    });
  }
  function openMenuEditor(m) {
    const hidden = menuItems().filter((x) => x.hidden);
    const items = [
      { label: "Move", icon: "move", hint: get("menuPosition") === "left" ? "Then ▲ ▼, OK when done" : "Then ◀ ▶, OK when done", onSelect: () => startMove(m.id) },
      {
        label: "Rename",
        icon: "edit",
        hint: m.label !== m.defaultLabel ? "Original: " + m.defaultLabel : null,
        onSelect: () => prompt('Rename "' + m.label + '"', m.label, (v) => {
          updateItem(m.id, { label: v || m.defaultLabel });
          home.renderNav();
          home.focusMenuItem(m.id);
        }, { resetLabel: "Original name" })
      },
      { label: "Change icon", icon: m.icon, onSelect: () => pickIcon(m) },
      {
        label: m.iconOnly ? "Show the name" : "Icon only",
        icon: "tune",
        onSelect: () => {
          updateItem(m.id, { iconOnly: !m.iconOnly });
          home.renderNav();
          home.focusMenuItem(m.id);
        }
      }
    ];
    if (m.id !== "settings") {
      items.push({
        label: "Hide",
        icon: "hide",
        onSelect: () => {
          updateItem(m.id, { hidden: true });
          home.renderNav();
          home.focusMenuItem("home");
          toast('"' + m.label + '" hidden. Hold OK on any menu item › Show hidden items.', { icon: "hide" });
        }
      });
    }
    if (hidden.length) {
      items.push({ label: "Show hidden items", icon: "show", hint: hidden.map((x) => x.label).join(", "), onSelect: () => showHidden() });
    }
    items.push({ label: "Layout editor", icon: "layout", hint: "Sizes of the menu, icons, banner and cards; move the clock", onSelect: () => setTimeout(() => openLayoutEditor(() => home.refresh()), 150) });
    items.push({
      label: "Reset the menu",
      icon: "reset",
      danger: true,
      onSelect: () => {
        resetMenu();
        home.renderNav();
        home.focusMenuItem("home");
      }
    });
    openDialog({ title: m.label, icon: m.icon, items });
  }
  function showHidden() {
    const hidden = menuItems().filter((x) => x.hidden);
    openDialog({
      title: "Hidden menu items",
      items: hidden.map((x) => ({
        label: x.label,
        icon: x.icon,
        hint: "Show in the menu again",
        onSelect: () => {
          updateItem(x.id, { hidden: false });
          home.renderNav();
          home.focusMenuItem(x.id);
        }
      }))
    });
  }
  function pickIcon(m) {
    const grid = h("div", { class: "lt-icon-grid lt-scrolly" });
    let d = null;
    for (const name of ICON_CHOICES) {
      const cell = h("div", { class: "lt-f lt-icon-cell" + (name === m.icon ? " lt-selected lt-default" : "") }, icon(name));
      cell.addEventListener("click", () => choose(name));
      cell.__ltActivate = () => choose(name);
      grid.appendChild(cell);
    }
    function choose(name) {
      updateItem(m.id, { icon: name });
      d.close();
      home.renderNav();
      home.focusMenuItem(m.id);
    }
    d = openDialog({ title: 'Icon for "' + m.label + '"', body: grid, wide: true });
    const sel = grid.querySelector(".lt-selected") || grid.firstChild;
    d.focus(sel);
  }
  function startMove(id) {
    const left = get("menuPosition") === "left";
    const mark2 = () => {
      const el = home.el.querySelector('.lt-nav-item[data-id="' + id + '"]');
      if (el) {
        el.classList.add("lt-moving");
        setFocus(home.el, el);
      }
    };
    mark2();
    const close = pushScope({
      name: "menu-move",
      onKey(key) {
        const back = left ? "up" : "left";
        const fwd = left ? "down" : "right";
        if (key === back || key === fwd) {
          moveItem(id, key === fwd ? 1 : -1);
          home.renderNav();
          mark2();
        } else if (key === "ok" || key === "back" || key === "longok") {
          close();
          const el = home.el.querySelector(".lt-moving");
          if (el) el.classList.remove("lt-moving");
          home.focusMenuItem(id);
        }
      }
    });
    toast(left ? "Move with ▲ ▼, press OK when done" : "Move with ◀ ▶, press OK when done", { icon: "move" });
  }
  function watchRoutes() {
    let lastKind = null;
    const tick = () => {
      const r = route();
      if (r.kind !== lastKind) {
        lastKind = r.kind;
        updateFloating({ watching: r.kind === "watch" });
      }
      if (mode !== "youtube" || !handoff) return;
      if (r.kind !== "home") {
        if (!handoff.first) handoff.first = r.kind;
        handoff.sawAway = true;
      }
      if (handoff.back !== "home") return;
      if (handoff.sawAway && r.kind === "home") showHome();
      else if (handoff.first === "watch" && r.kind !== "watch" && r.kind !== "search") showHome();
      else if (!handoff.sawAway && Date.now() - handoff.at > 8e3) showHome();
    };
    window.addEventListener("hashchange", tick);
    setInterval(tick, 400);
    setInterval(watchPreview, 300);
    setInterval(() => {
      if (!onYouTube || Date.now() - onYouTube.at < 3e3) return;
      onYouTube.quiet = findInterrupt(onYouTube.context === "player" ? "player" : "start") ? 0 : onYouTube.quiet + 1;
      if (onYouTube.quiet >= 2) backFromYouTube();
    }, 1e3);
    setInterval(() => {
      if (!own2() || mode === "youtube" || preview) return;
      if (mode === "home") pauseStrayVideo();
      if (screen2.isOpen()) return;
      if (mode === "player" && !player3.started()) return;
      const ctx = mode === "player" ? "player" : "start";
      const q = findInterrupt(ctx);
      if (!q || dismissed.has(q)) return;
      if (get("signInWith") !== "youtube" && answerAsGuest()) return;
      showQuestion(ctx);
    }, 1500);
    onPassiveKey((key) => {
      if (key === "red" || key === "menu") {
        if (mode !== "home") showHome();
        ctl.openSettings();
        return true;
      }
      if (key === "green" && mode === "youtube") {
        if (onYouTube) backFromYouTube();
        else showHome();
        return true;
      }
      if (key !== "back" || mode !== "youtube") return false;
      if (route().kind === "home" && get("startIn") === "home") {
        showHome();
        return true;
      }
      return false;
    });
  }
  function offerSignIn() {
    if (screen2.isOpen() || mode !== "home" || signedIn2() === true) return;
    const top = topScope();
    if (top && top.name !== "home") return;
    const last = get("signInOffered") || 0;
    if (Date.now() - last < 3 * 24 * 3600 * 1e3) return;
    set("signInOffered", Date.now());
    openDialog({
      title: "Sign in to YouTube?",
      icon: "account",
      subtitle: "Newest uploads from your subscriptions, your recommendations, likes and Watch later. You sign in with a code on your phone; YouTube may also ask less often whether you are a bot.",
      buttons: [
        { label: "Sign in", primary: true, onSelect: () => signIn() },
        { label: "Not now" }
      ]
    });
  }
  function startupScreen() {
    if (own2()) {
      const started2 = Date.now();
      const t2 = setInterval(() => {
        if (Date.now() - started2 > 25e3) return clearInterval(t2);
        if (Date.now() - started2 > 6e3 && signedIn2() === false) {
          clearInterval(t2);
          offerSignIn();
        }
      }, 1e3);
      return;
    }
    const started = Date.now();
    let askedSignIn = false;
    const t = setInterval(() => {
      if (Date.now() - started > 2e4) return clearInterval(t);
      if (mode === "home" && !askedSignIn && signedIn2() === false) {
        askedSignIn = true;
        showYouTube(false);
        toast("Sign in to YouTube first. Back on YouTube Home (or the green button) opens Loltube.", { icon: "star", ms: 8e3 });
        return;
      }
      const r = route();
      if (mode === "home" && /sign|account|identity|onboard|welcome|select|consent/i.test(r.path)) {
        showYouTube(true);
        handoff.sawAway = true;
      }
    }, 500);
  }
  function customAction(action) {
    if (action === "LOLTUBE_HOME") showHome({ focusMenu: false });
    else if (action === "LOLTUBE_SETTINGS") {
      if (mode !== "home") showHome();
      ctl.openSettings();
    }
  }
  function startApp() {
    createStage();
    applyTheme();
    loadFonts();
    installInput();
    installDragScroll();
    installScrollbars();
    home = createHome(ctl);
    player3 = createPlayer({
      play: (card) => ctl.openCard(card),
      exit: () => showHome(),
      openSettings: (section) => ctl.openSettings(section),
      detach: () => detachYouTube(),
      playing: () => {
        if (screen2.isOpen() && screen2.reason() === "player") screen2.hide();
      },
      interrupt: () => showQuestion("player"),
      failed: (info) => videoFailed(info),
      signIn: () => signIn(),
      openChannel: (name, id) => {
        showHome();
        home.openBrowse(name, { browseId: id });
      }
    });
    screen2 = createScreen({ home: () => showHome(), answerOnYouTube: (o) => answerOnYouTube(o) });
    applyOwn();
    installHide(own2);
    onChange2((key) => {
      if (key !== "youtubeScreens" && key !== "*") return;
      applyOwn();
      if (own2() && mode === "youtube") showHome();
    });
    initTouch({ showHome: () => showHome(), mode: () => mode });
    onChange2((key) => {
      if (key === "*" || /^(theme|custom|font|displayFont|textScale|corners|animations|glow|blur|menuScale|iconScale|cardScale|heroScale|focusZoom|rowTitleScale|classicColors)/.test(key)) applyTheme();
    });
    window.addEventListener("loltube:refresh-home", () => {
      if (home.isVisible()) home.refresh();
    });
    window.addEventListener("loltube:layout-changed", () => {
      if (home.isVisible()) home.renderNav();
    });
    onChange2((key) => {
      if (/^(menu|menuPosition|menuLabels|clock|clock24h)$/.test(key) && home.isVisible()) home.renderNav();
    });
    onGuide(() => {
      if (home.isVisible()) home.renderNav();
    });
    whenReady(6e4).then((ok) => {
      if (!ok) return;
      patchResolveCommand(customAction);
      if (!guideEntries().length) guide().catch(() => {
      });
    });
    if (signedIn() && !account()) ready().then(() => refreshAccount()).then(() => home.renderNav());
    let wasSignedIn = signedIn();
    onChange(() => {
      home.renderNav();
      if (signedIn() !== wasSignedIn) {
        wasSignedIn = signedIn();
        home.reload();
      }
    });
    watchRoutes();
    if (get("startIn") === "classic" && !own2()) showYouTube(false);
    else if (route().kind === "watch") {
      if (own2()) {
        mode = "player";
        player3.open({ videoId: route().videoId });
      } else showYouTube(true);
    } else {
      showHome();
      startupScreen();
    }
    if (!get("welcomeShown")) {
      setTimeout(() => {
        toast("Welcome to Loltube! Hold OK on a menu item to move, rename or hide it.", { icon: "star", ms: 6e3 });
        set("welcomeShown", true);
      }, 4e3);
    }
    if (isAndroid) setTimeout(checkUpdatesOnStart, 8e3);
    return { home, showHome, ctl, player: player3, screen: screen2, play };
  }

  // userscript/src/css/loltube.css
  var loltube_default = "/* Loltube: the Lolish's Project look, on a 1080-pixel-high canvas that is scaled to the screen.\r\n   Colors come from CSS variables set by theme.js; sizes multiply with the settings' scales. */\r\n\r\n.lt-stage {\r\n	position: fixed;\r\n	left: 0;\r\n	top: 0;\r\n	width: 1920px;\r\n	height: 1080px;\r\n	transform-origin: 0 0;\r\n	z-index: 2147483000;\r\n	pointer-events: none;\r\n	font-family: var(--font);\r\n	color: var(--text);\r\n	font-size: calc(26px * var(--text-scale, 1));\r\n	line-height: 1.25;\r\n	-webkit-font-smoothing: antialiased;\r\n	-webkit-user-select: none;\r\n	user-select: none;\r\n	-webkit-tap-highlight-color: transparent;\r\n	contain: layout;\r\n}\r\n.lt-stage *,\r\n.lt-stage *::before,\r\n.lt-stage *::after {\r\n	box-sizing: border-box;\r\n}\r\n.lt-layer {\r\n	position: absolute;\r\n	left: 0;\r\n	top: 0;\r\n	right: 0;\r\n	bottom: 0;\r\n	pointer-events: none;\r\n}\r\n.lt-hidden {\r\n	display: none !important;\r\n}\r\n.lt-layer-home { z-index: 1; }\r\n.lt-layer-widgets { z-index: 2; }\r\n.lt-layer-touch { z-index: 3; }\r\n.lt-layer-panel { z-index: 4; }\r\n.lt-layer-dialog { z-index: 5; }\r\n.lt-layer-editor { z-index: 6; }\r\n.lt-layer-toast { z-index: 7; }\r\n.lt-icon {\r\n	width: 1em;\r\n	height: 1em;\r\n	flex: none;\r\n	display: block;\r\n}\r\n.lt-scrolly {\r\n	overflow-y: auto;\r\n	scrollbar-width: none;\r\n	/* Loltube drags these itself (ui/scroll.js), the same on every WebView. */\r\n	touch-action: none;\r\n	overscroll-behavior: contain;\r\n}\r\n.lt-scrollx {\r\n	touch-action: none;\r\n}\r\n.lt-scrolly::-webkit-scrollbar {\r\n	display: none;\r\n}\r\n.lt-theme-noanim *,\r\n.lt-theme-noanim *::after {\r\n	transition: none !important;\r\n	animation: none !important;\r\n}\r\n\r\n/* ── App frame ─────────────────────────────────────────────────────────────── */\r\n.lt-app {\r\n	position: absolute;\r\n	left: 0;\r\n	top: 0;\r\n	right: 0;\r\n	bottom: 0;\r\n	display: none;\r\n	overflow: hidden;\r\n	background: var(--bg);\r\n	pointer-events: auto;\r\n	touch-action: none;\r\n}\r\n.lt-app.lt-visible {\r\n	display: block;\r\n}\r\n.lt-bg {\r\n	position: absolute;\r\n	left: 0;\r\n	top: 0;\r\n	right: 0;\r\n	bottom: 0;\r\n	overflow: hidden;\r\n}\r\n.lt-bg-art {\r\n	position: absolute;\r\n	left: -8%;\r\n	top: -35%;\r\n	width: 116%;\r\n	height: 110%;\r\n	opacity: 0;\r\n	transition: opacity 0.6s;\r\n}\r\n.lt-bg-art.lt-on {\r\n	opacity: 0.5;\r\n}\r\n.lt-bg-shade {\r\n	position: absolute;\r\n	left: 0;\r\n	top: 0;\r\n	right: 0;\r\n	bottom: 0;\r\n	background: linear-gradient(to bottom, rgba(0, 0, 0, 0) 0%, var(--bg) 78%);\r\n}\r\n.lt-frame {\r\n	position: absolute;\r\n	left: 0;\r\n	top: 0;\r\n	right: 0;\r\n	bottom: 0;\r\n}\r\n.lt-theme-frame .lt-frame {\r\n	left: 20px;\r\n	top: 18px;\r\n	right: 20px;\r\n	bottom: 18px;\r\n	border-radius: 46px;\r\n	border: 1px solid rgba(255, 255, 255, 0.2);\r\n	background: rgba(20, 23, 22, 0.55);\r\n	overflow: hidden;\r\n}\r\n.lt-theme-blur .lt-frame,\r\n.lt-theme-blur .lt-dialog,\r\n.lt-theme-blur .lt-toast {\r\n	-webkit-backdrop-filter: blur(28px);\r\n	backdrop-filter: blur(28px);\r\n}\r\n\r\n/* ── Logo ───────────────────────────────────────────────────────────────────── */\r\n.lt-logo {\r\n	position: relative;\r\n	width: 78px;\r\n	height: 78px;\r\n	flex: none;\r\n	border-radius: 18px;\r\n	/* the app's own colours (follows the theme); only the little play button is YouTube red */\r\n	background: linear-gradient(160deg, var(--surface2), var(--bg, #131110));\r\n	border: 1px solid var(--hairline, rgba(255, 255, 255, 0.16));\r\n	display: flex;\r\n	align-items: center;\r\n	justify-content: center;\r\n	box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);\r\n}\r\n.lt-logo-l {\r\n	font-family: 'Fraunces', Georgia, serif;\r\n	font-style: italic;\r\n	font-weight: 900;\r\n	font-size: 56px;\r\n	line-height: 1;\r\n	color: var(--accent);\r\n	margin-left: -4px;\r\n	margin-top: -2px;\r\n}\r\n.lt-logo-dot {\r\n	position: absolute;\r\n	right: 9px;\r\n	top: 9px;\r\n	width: 11px;\r\n	height: 11px;\r\n	border-radius: 50%;\r\n	background: #8ed3a2;\r\n}\r\n.lt-logo-play {\r\n	position: absolute;\r\n	right: 5px;\r\n	bottom: 5px;\r\n	width: 26px;\r\n	height: 26px;\r\n	border-radius: 50%;\r\n	background: #ff0000;\r\n	color: #fff;\r\n	display: flex;\r\n	align-items: center;\r\n	justify-content: center;\r\n	font-size: 18px;\r\n	box-shadow: 0 2px 6px rgba(0, 0, 0, 0.35);\r\n}\r\n.lt-float {\r\n	position: absolute;\r\n	pointer-events: none;\r\n	transform-origin: 50% 50%;\r\n}\r\n\r\n/* ── Menu ───────────────────────────────────────────────────────────────────── */\r\n.lt-nav {\r\n	position: absolute;\r\n	display: flex;\r\n	z-index: 3;\r\n	background: var(--sidebar);\r\n}\r\n.lt-nav-items {\r\n	display: flex;\r\n	min-width: 0;\r\n	flex: 1;\r\n}\r\n.lt-nav-item {\r\n	display: flex;\r\n	align-items: center;\r\n	flex: none;\r\n	height: calc(66px * var(--menu-scale));\r\n	padding: 0 calc(24px * var(--menu-scale));\r\n	margin-right: calc(8px * var(--menu-scale));\r\n	border-radius: calc(18px * var(--menu-scale));\r\n	border: 2px solid transparent;\r\n	color: var(--text2);\r\n	font-weight: 700;\r\n	font-size: calc(31px * var(--menu-scale) * var(--text-scale));\r\n	white-space: nowrap;\r\n	cursor: pointer;\r\n	transition: background-color 0.14s, border-color 0.14s, color 0.14s;\r\n}\r\n.lt-nav-icon {\r\n	width: calc(36px * var(--menu-scale) * var(--icon-scale));\r\n	height: calc(36px * var(--menu-scale) * var(--icon-scale));\r\n}\r\n.lt-nav-label {\r\n	margin-left: calc(14px * var(--menu-scale));\r\n}\r\n.lt-nav-item.lt-icon-only {\r\n	padding: 0 calc(16px * var(--menu-scale));\r\n}\r\n.lt-nav-item.lt-icon-only .lt-nav-label,\r\n.lt-no-labels .lt-nav-label {\r\n	display: none;\r\n}\r\n.lt-nav-item.lt-current {\r\n	background: var(--accent-dim);\r\n	color: var(--label);\r\n}\r\n.lt-nav-item.lt-focus {\r\n	border-color: var(--accent);\r\n	background: var(--accent-dim);\r\n	color: var(--label);\r\n}\r\n.lt-nav-item.lt-moving {\r\n	border: 3px dashed var(--green);\r\n	background: var(--accent-dim);\r\n	color: var(--text);\r\n}\r\n.lt-nav-end {\r\n	display: flex;\r\n	align-items: center;\r\n	flex: none;\r\n}\r\n.lt-nav-clock {\r\n	font-size: calc(48px * var(--menu-scale) * var(--text-scale));\r\n	font-weight: 700;\r\n	color: var(--text);\r\n	letter-spacing: 0.5px;\r\n	font-variant-numeric: tabular-nums;\r\n}\r\n.lt-nav-logo {\r\n	margin-right: calc(30px * var(--menu-scale));\r\n	transform: scale(var(--menu-scale));\r\n	transform-origin: 0 50%;\r\n}\r\n\r\n/* Menu on top */\r\n.lt-menu-top .lt-nav {\r\n	left: 0;\r\n	right: 0;\r\n	top: 0;\r\n	height: calc(118px * var(--menu-scale));\r\n	align-items: center;\r\n	padding: 0 52px;\r\n	border-bottom: 1px solid var(--hairline);\r\n}\r\n.lt-menu-top .lt-nav-items {\r\n	align-items: center;\r\n	overflow-x: auto;\r\n	overflow-y: hidden;\r\n	padding: 6px 0;\r\n	touch-action: pan-x;\r\n	scrollbar-width: none;\r\n}\r\n.lt-menu-top .lt-nav-items::-webkit-scrollbar {\r\n	display: none;\r\n}\r\n/* Too many items for one line: only the current page keeps its name. */\r\n.lt-menu-top .lt-nav-tight .lt-nav-item .lt-nav-label {\r\n	display: none;\r\n}\r\n.lt-menu-top .lt-nav-tight .lt-nav-item.lt-current .lt-nav-label,\r\n.lt-menu-top .lt-nav-tight .lt-nav-item.lt-focus .lt-nav-label {\r\n	display: inline;\r\n}\r\n.lt-menu-top .lt-nav-tight .lt-nav-item {\r\n	padding: 0 calc(16px * var(--menu-scale));\r\n}\r\n.lt-portrait .lt-menu-top .lt-nav-clock {\r\n	display: none;\r\n}\r\n.lt-menu-top .lt-nav-end {\r\n	margin-left: 20px;\r\n}\r\n.lt-menu-top .lt-main {\r\n	top: calc(118px * var(--menu-scale));\r\n}\r\n.lt-theme-frame.lt-stage .lt-menu-top .lt-nav,\r\n.lt-theme-frame .lt-menu-top .lt-nav {\r\n	background: rgba(255, 255, 255, 0.03);\r\n}\r\n\r\n/* Menu on the left */\r\n.lt-menu-left .lt-nav {\r\n	left: 0;\r\n	top: 0;\r\n	bottom: 0;\r\n	width: calc(340px * var(--menu-scale));\r\n	flex-direction: column;\r\n	padding: 34px 22px 30px;\r\n	border-right: 1px solid var(--hairline);\r\n}\r\n.lt-menu-left .lt-nav-items {\r\n	flex-direction: column;\r\n	margin-top: 26px;\r\n}\r\n.lt-menu-left .lt-nav-item {\r\n	margin: 0 0 calc(8px * var(--menu-scale));\r\n}\r\n.lt-menu-left .lt-nav-item.lt-icon-only {\r\n	padding: 0 calc(24px * var(--menu-scale));\r\n}\r\n.lt-menu-left .lt-nav-item.lt-icon-only .lt-nav-label {\r\n	display: inline;\r\n}\r\n.lt-menu-left .lt-nav-end {\r\n	justify-content: center;\r\n}\r\n.lt-menu-left .lt-main {\r\n	left: calc(340px * var(--menu-scale));\r\n	top: 0;\r\n}\r\n.lt-menu-left.lt-no-labels .lt-nav,\r\n.lt-compact .lt-menu-left .lt-nav {\r\n	width: calc(132px * var(--menu-scale));\r\n	align-items: center;\r\n}\r\n.lt-menu-left.lt-no-labels .lt-main,\r\n.lt-compact .lt-menu-left .lt-main {\r\n	left: calc(132px * var(--menu-scale));\r\n}\r\n.lt-menu-left.lt-no-labels .lt-nav-label,\r\n.lt-compact .lt-menu-left .lt-nav-label {\r\n	display: none !important;\r\n}\r\n.lt-compact .lt-menu-left .lt-nav-clock {\r\n	font-size: calc(32px * var(--menu-scale));\r\n}\r\n\r\n/* Small screens: icon-only menu, the current page keeps its name. */\r\n.lt-compact .lt-menu-top .lt-nav {\r\n	padding: 0 28px;\r\n}\r\n.lt-compact .lt-menu-top .lt-nav-label {\r\n	display: none;\r\n}\r\n.lt-compact .lt-menu-top .lt-nav-item.lt-current .lt-nav-label {\r\n	display: inline;\r\n}\r\n.lt-compact .lt-menu-top .lt-nav-item {\r\n	padding: 0 calc(16px * var(--menu-scale));\r\n}\r\n\r\n/* ── Content ────────────────────────────────────────────────────────────────── */\r\n.lt-main {\r\n	position: absolute;\r\n	left: 0;\r\n	right: 0;\r\n	bottom: 0;\r\n	overflow: hidden;\r\n}\r\n.lt-scroll {\r\n	position: absolute;\r\n	left: 0;\r\n	right: 0;\r\n	top: 0;\r\n	padding-bottom: 140px;\r\n	transition: transform 0.3s cubic-bezier(0.2, 0.7, 0.2, 1);\r\n	will-change: transform;\r\n}\r\n.lt-pagehead {\r\n	margin: 44px 88px 4px;\r\n	font-family: var(--font-display);\r\n	font-size: calc(64px * var(--text-scale));\r\n	font-weight: 800;\r\n	color: var(--text);\r\n}\r\n.lt-theme-display .lt-pagehead,\r\n.lt-theme-display .lt-hero-title {\r\n	font-style: italic;\r\n	font-weight: 900;\r\n}\r\n\r\n/* Banner */\r\n.lt-hero {\r\n	position: relative;\r\n	margin: 40px 64px 6px;\r\n	height: calc(640px * var(--hero-scale));\r\n	border-radius: 32px;\r\n	overflow: hidden;\r\n	background: var(--surface);\r\n	border: 1px solid var(--hairline);\r\n	transition: box-shadow 0.18s;\r\n}\r\n.lt-hero.lt-active {\r\n	box-shadow: 0 0 0 6px var(--accent);\r\n}\r\n.lt-hero-art {\r\n	position: absolute;\r\n	left: 0;\r\n	top: 0;\r\n	width: 100%;\r\n	height: 100%;\r\n	object-fit: cover;\r\n}\r\n.lt-hero-scrim {\r\n	position: absolute;\r\n	left: 0;\r\n	top: 0;\r\n	right: 0;\r\n	bottom: 0;\r\n	background: linear-gradient(90deg, rgba(0, 0, 0, 0.82) 0%, rgba(0, 0, 0, 0.5) 38%, rgba(0, 0, 0, 0) 72%),\r\n		linear-gradient(0deg, rgba(0, 0, 0, 0.6) 0%, rgba(0, 0, 0, 0) 45%);\r\n}\r\n.lt-hero-text {\r\n	position: absolute;\r\n	left: 128px;\r\n	right: 38%;\r\n	bottom: calc(96px * var(--hero-scale));\r\n}\r\n.lt-hero-label {\r\n	font-size: 26px;\r\n	font-weight: 700;\r\n	letter-spacing: 6px;\r\n	color: var(--label);\r\n	white-space: nowrap;\r\n	overflow: hidden;\r\n	text-overflow: ellipsis;\r\n}\r\n.lt-hero-title {\r\n	margin: 14px 0 16px;\r\n	font-family: var(--font-display);\r\n	font-size: calc(80px * var(--text-scale) * var(--hero-scale));\r\n	font-weight: 800;\r\n	line-height: 1.08;\r\n	color: #fff;\r\n	text-shadow: 0 2px 24px rgba(0, 0, 0, 0.45);\r\n	display: -webkit-box;\r\n	-webkit-line-clamp: 2;\r\n	-webkit-box-orient: vertical;\r\n	overflow: hidden;\r\n}\r\n.lt-hero-meta {\r\n	font-size: calc(30px * var(--text-scale));\r\n	font-weight: 700;\r\n	color: #fff;\r\n	margin-bottom: 30px;\r\n	white-space: nowrap;\r\n	overflow: hidden;\r\n	text-overflow: ellipsis;\r\n}\r\n.lt-hero-buttons {\r\n	display: flex;\r\n	flex-wrap: wrap;\r\n}\r\n.lt-hero-buttons .lt-btn {\r\n	margin: 0 22px 10px 0;\r\n}\r\n.lt-hero-arrow {\r\n	position: absolute;\r\n	top: 50%;\r\n	width: 76px;\r\n	height: 112px;\r\n	margin-top: -56px;\r\n	border-radius: 26px;\r\n	background: rgba(0, 0, 0, 0.45);\r\n	border: 2px solid rgba(255, 255, 255, 0.12);\r\n	display: flex;\r\n	align-items: center;\r\n	justify-content: center;\r\n	color: #fff;\r\n	font-size: 48px;\r\n	cursor: pointer;\r\n}\r\n.lt-hero-prev {\r\n	left: 16px;\r\n}\r\n.lt-hero-next {\r\n	right: 16px;\r\n}\r\n.lt-hero-arrow.lt-focus {\r\n	border-color: var(--accent);\r\n}\r\n.lt-hero-dots {\r\n	position: absolute;\r\n	left: 0;\r\n	right: 0;\r\n	bottom: 26px;\r\n	text-align: center;\r\n}\r\n.lt-hero-dots span {\r\n	display: inline-block;\r\n	width: 14px;\r\n	height: 14px;\r\n	margin: 0 8px;\r\n	border-radius: 7px;\r\n	background: rgba(255, 255, 255, 0.4);\r\n	transition: width 0.2s, background-color 0.2s;\r\n}\r\n.lt-hero-dots span.lt-on {\r\n	width: 26px;\r\n	background: #fff;\r\n}\r\n.lt-hero-badge {\r\n	position: absolute;\r\n	right: 44px;\r\n	bottom: 54px;\r\n	padding: 14px 28px;\r\n	border-radius: 40px;\r\n	background: rgba(0, 0, 0, 0.55);\r\n	border: 2px solid rgba(255, 255, 255, 0.14);\r\n	font-weight: 700;\r\n	font-size: 28px;\r\n	color: #fff;\r\n}\r\n\r\n/* Buttons */\r\n.lt-btn {\r\n	display: inline-flex;\r\n	align-items: center;\r\n	height: 84px;\r\n	padding: 0 40px;\r\n	border-radius: 42px;\r\n	font-size: 34px;\r\n	font-weight: 700;\r\n	color: #fff;\r\n	background: rgba(0, 0, 0, 0.38);\r\n	border: 2px solid rgba(255, 255, 255, 0.16);\r\n	white-space: nowrap;\r\n	cursor: pointer;\r\n	transition: background-color 0.14s, border-color 0.14s, color 0.14s, transform 0.14s;\r\n}\r\n.lt-btn .lt-icon {\r\n	width: 38px;\r\n	height: 38px;\r\n	margin-right: 16px;\r\n}\r\n.lt-btn .lt-icon:last-child {\r\n	margin-right: 0;\r\n}\r\n.lt-btn-primary {\r\n	background: var(--text);\r\n	color: var(--bg);\r\n	border-color: transparent;\r\n}\r\n.lt-btn.lt-focus {\r\n	border-color: var(--accent);\r\n	background: var(--accent-dim);\r\n	color: var(--text);\r\n}\r\n.lt-btn-primary.lt-focus {\r\n	background: var(--accent);\r\n	color: var(--on-focus);\r\n	border-color: var(--text);\r\n}\r\n\r\n/* Rows */\r\n.lt-row {\r\n	margin-top: 34px;\r\n}\r\n.lt-row-part {\r\n	margin-top: 0;\r\n}\r\n.lt-row-title {\r\n	margin: 0 0 6px 88px;\r\n	font-size: calc(44px * var(--row-title-scale) * var(--text-scale));\r\n	font-weight: 700;\r\n	color: var(--text);\r\n	display: flex;\r\n	align-items: center;\r\n	white-space: nowrap;\r\n}\r\n.lt-row-chev {\r\n	margin-left: 18px;\r\n	color: var(--text2);\r\n	font-size: 0.8em;\r\n}\r\n.lt-track-wrap {\r\n	position: relative;\r\n	padding: 22px 0 26px;\r\n}\r\n.lt-track {\r\n	position: relative;\r\n	display: flex;\r\n	padding: 0 72px;\r\n	transition: transform 0.3s cubic-bezier(0.2, 0.7, 0.2, 1);\r\n	will-change: transform;\r\n}\r\n\r\n/* Cards */\r\n.lt-card {\r\n	position: relative;\r\n	flex: none;\r\n	width: calc(470px * var(--card-scale));\r\n	margin-right: calc(30px * var(--card-scale));\r\n	border-radius: var(--radius);\r\n	transition: transform 0.18s ease;\r\n	cursor: pointer;\r\n}\r\n.lt-thumb {\r\n	position: relative;\r\n	width: 100%;\r\n	padding-top: 56.25%;\r\n	border-radius: var(--radius);\r\n	overflow: hidden;\r\n	background: var(--surface);\r\n	border: 1px solid var(--hairline);\r\n}\r\n.lt-thumb-img {\r\n	position: absolute;\r\n	left: 0;\r\n	top: 0;\r\n	width: 100%;\r\n	height: 100%;\r\n	object-fit: cover;\r\n}\r\n.lt-thumb-shade {\r\n	position: absolute;\r\n	left: 0;\r\n	top: 0;\r\n	right: 0;\r\n	bottom: 0;\r\n	background: linear-gradient(to top, rgba(0, 0, 0, 0.88) 0%, rgba(0, 0, 0, 0.45) 40%, rgba(0, 0, 0, 0) 68%);\r\n}\r\n.lt-card-meta {\r\n	position: absolute;\r\n	left: calc(22px * var(--card-scale));\r\n	right: calc(22px * var(--card-scale));\r\n	bottom: calc(26px * var(--card-scale));\r\n	color: #fff;\r\n	text-shadow: 0 1px 8px rgba(0, 0, 0, 0.6);\r\n}\r\n.lt-card-label {\r\n	font-size: calc(18px * var(--card-scale) * var(--text-scale));\r\n	font-weight: 700;\r\n	letter-spacing: 3px;\r\n	text-transform: uppercase;\r\n	opacity: 0.85;\r\n	white-space: nowrap;\r\n	overflow: hidden;\r\n	text-overflow: ellipsis;\r\n}\r\n.lt-card-title {\r\n	margin-top: 4px;\r\n	font-size: calc(29px * var(--card-scale) * var(--text-scale));\r\n	font-weight: 700;\r\n	line-height: 1.18;\r\n	display: -webkit-box;\r\n	-webkit-line-clamp: 2;\r\n	-webkit-box-orient: vertical;\r\n	overflow: hidden;\r\n}\r\n.lt-card-sub {\r\n	margin-top: 4px;\r\n	font-size: calc(21px * var(--card-scale) * var(--text-scale));\r\n	opacity: 0.85;\r\n	white-space: nowrap;\r\n	overflow: hidden;\r\n	text-overflow: ellipsis;\r\n}\r\n.lt-dur {\r\n	position: absolute;\r\n	right: 14px;\r\n	top: 14px;\r\n	padding: 4px 12px;\r\n	border-radius: 10px;\r\n	background: rgba(0, 0, 0, 0.75);\r\n	color: #fff;\r\n	font-weight: 700;\r\n	font-size: calc(20px * var(--card-scale));\r\n}\r\n.lt-dur.lt-live {\r\n	background: #e5323f;\r\n}\r\n.lt-prog {\r\n	position: absolute;\r\n	left: calc(22px * var(--card-scale));\r\n	right: calc(22px * var(--card-scale));\r\n	bottom: 12px;\r\n	height: 6px;\r\n	border-radius: 3px;\r\n	background: rgba(255, 255, 255, 0.28);\r\n	overflow: hidden;\r\n}\r\n.lt-prog div {\r\n	height: 100%;\r\n	background: #fff;\r\n	border-radius: 3px;\r\n}\r\n.lt-card.lt-focus {\r\n	transform: scale(var(--focus-zoom));\r\n	z-index: 2;\r\n}\r\n.lt-card.lt-focus::after {\r\n	content: '';\r\n	position: absolute;\r\n	left: -8px;\r\n	top: -8px;\r\n	right: -8px;\r\n	bottom: -8px;\r\n	border-radius: calc(var(--radius) + 8px);\r\n	border: 5px solid var(--accent);\r\n	box-shadow: 0 18px 50px rgba(0, 0, 0, 0.55);\r\n	pointer-events: none;\r\n}\r\n.lt-card-short {\r\n	width: calc(260px * var(--card-scale));\r\n}\r\n.lt-card-short .lt-thumb {\r\n	padding-top: 168%;\r\n}\r\n.lt-card-channel {\r\n	width: calc(220px * var(--card-scale));\r\n}\r\n.lt-card-channel .lt-thumb {\r\n	padding-top: 100%;\r\n	border-radius: 50%;\r\n}\r\n.lt-card-channel .lt-card-meta {\r\n	position: static;\r\n	margin-top: 16px;\r\n	text-align: center;\r\n	color: var(--text);\r\n	text-shadow: none;\r\n}\r\n.lt-card-channel .lt-card-title {\r\n	font-size: calc(24px * var(--card-scale) * var(--text-scale));\r\n	-webkit-line-clamp: 1;\r\n}\r\n.lt-card-channel.lt-focus::after {\r\n	display: none;\r\n}\r\n.lt-card-channel.lt-focus .lt-thumb {\r\n	box-shadow: 0 0 0 5px var(--accent);\r\n}\r\n.lt-compact .lt-card {\r\n	width: calc(400px * var(--card-scale));\r\n}\r\n.lt-compact .lt-card-short {\r\n	width: calc(230px * var(--card-scale));\r\n}\r\n.lt-compact .lt-card-channel {\r\n	width: calc(190px * var(--card-scale));\r\n}\r\n.lt-compact .lt-hero {\r\n	margin: 28px 32px 6px;\r\n	height: calc(520px * var(--hero-scale));\r\n}\r\n.lt-compact .lt-hero-text {\r\n	left: 48px;\r\n	right: 12%;\r\n	bottom: calc(80px * var(--hero-scale));\r\n}\r\n.lt-compact .lt-hero-title {\r\n	font-size: calc(62px * var(--text-scale) * var(--hero-scale));\r\n}\r\n.lt-compact .lt-hero-arrow {\r\n	display: none;\r\n}\r\n.lt-compact .lt-row-title,\r\n.lt-compact .lt-pagehead {\r\n	margin-left: 48px;\r\n}\r\n.lt-compact .lt-track {\r\n	padding: 0 40px;\r\n}\r\n.lt-portrait .lt-hero {\r\n	height: calc(780px * var(--hero-scale));\r\n}\r\n.lt-portrait .lt-hero-text {\r\n	left: 40px;\r\n	right: 40px;\r\n	bottom: 80px;\r\n}\r\n.lt-portrait .lt-hero-title {\r\n	font-size: calc(54px * var(--text-scale));\r\n	-webkit-line-clamp: 3;\r\n}\r\n.lt-portrait .lt-hero-buttons .lt-btn {\r\n	height: 72px;\r\n	padding: 0 30px;\r\n	font-size: 30px;\r\n}\r\n.lt-portrait .lt-hero-badge {\r\n	display: none;\r\n}\r\n\r\n/* Loading / empty */\r\n.lt-shimmer {\r\n	background: linear-gradient(90deg, var(--surface) 0%, var(--surface2) 50%, var(--surface) 100%);\r\n	background-size: 200% 100%;\r\n	animation: lt-shimmer 1.4s infinite linear;\r\n}\r\n.lt-card.lt-shimmer {\r\n	border-radius: var(--radius);\r\n}\r\n.lt-card.lt-shimmer .lt-thumb {\r\n	background: transparent;\r\n	border: 0;\r\n}\r\n.lt-shimmer-text {\r\n	width: 360px;\r\n	height: 44px;\r\n	border-radius: 12px;\r\n	background: var(--surface);\r\n}\r\n@keyframes lt-shimmer {\r\n	from {\r\n		background-position: 100% 0;\r\n	}\r\n	to {\r\n		background-position: -100% 0;\r\n	}\r\n}\r\n.lt-status {\r\n	margin: 140px auto 0;\r\n	max-width: 1100px;\r\n	text-align: center;\r\n	color: var(--text2);\r\n}\r\n.lt-status-icon {\r\n	width: 90px;\r\n	height: 90px;\r\n	margin: 0 auto 26px;\r\n	color: var(--text3);\r\n}\r\n.lt-status-text {\r\n	font-size: 34px;\r\n	margin-bottom: 40px;\r\n}\r\n.lt-status-buttons .lt-btn {\r\n	margin: 0 12px;\r\n}\r\n.lt-status .lt-btn {\r\n	color: var(--text);\r\n	background: var(--surface2);\r\n}\r\n.lt-status .lt-btn-primary {\r\n	background: var(--text);\r\n	color: var(--bg);\r\n}\r\n.lt-status .lt-btn-primary.lt-focus {\r\n	background: var(--accent);\r\n	color: var(--on-focus);\r\n}\r\n.lt-more {\r\n	height: 120px;\r\n	display: flex;\r\n	align-items: center;\r\n	justify-content: center;\r\n}\r\n.lt-spinner {\r\n	width: 54px;\r\n	height: 54px;\r\n	border-radius: 50%;\r\n	border: 6px solid var(--surface2);\r\n	border-top-color: var(--accent);\r\n	animation: lt-spin 0.9s linear infinite;\r\n}\r\n@keyframes lt-spin {\r\n	to {\r\n		transform: rotate(360deg);\r\n	}\r\n}\r\n\r\n/* ── Clock / speed / toasts ─────────────────────────────────────────────────── */\r\n.lt-float-clock {\r\n	font-size: 46px;\r\n	font-weight: 700;\r\n	color: #fff;\r\n	padding: 8px 20px;\r\n	border-radius: 18px;\r\n	background: rgba(0, 0, 0, 0.4);\r\n	text-shadow: 0 2px 10px rgba(0, 0, 0, 0.6);\r\n	font-variant-numeric: tabular-nums;\r\n	white-space: nowrap;\r\n}\r\n.lt-app .lt-float-clock {\r\n	background: transparent;\r\n}\r\n.lt-speed {\r\n	display: flex;\r\n	align-items: center;\r\n	padding: 14px 26px;\r\n	border-radius: 40px;\r\n	background: rgba(0, 0, 0, 0.7);\r\n	color: #fff;\r\n	font-size: 34px;\r\n	font-weight: 700;\r\n	white-space: nowrap;\r\n}\r\n.lt-speed .lt-icon {\r\n	width: 38px;\r\n	height: 38px;\r\n	margin-right: 14px;\r\n	color: var(--accent);\r\n}\r\n.lt-toasts {\r\n	position: absolute;\r\n	width: -webkit-max-content;\r\n	width: max-content;\r\n	max-width: calc(var(--lt-w, 1920px) * 0.9);\r\n	display: flex;\r\n	flex-direction: column;\r\n	align-items: center;\r\n	pointer-events: none;\r\n	transform-origin: 50% 50%;\r\n}\r\n.lt-toast {\r\n	display: flex;\r\n	align-items: center;\r\n	margin: 6px 0;\r\n	padding: 18px 30px;\r\n	border-radius: 40px;\r\n	background: var(--panel);\r\n	border: 1px solid var(--border);\r\n	color: var(--text);\r\n	font-size: 27px;\r\n	font-weight: 500;\r\n	box-shadow: 0 10px 40px rgba(0, 0, 0, 0.5);\r\n	max-width: 100%;\r\n	opacity: 0;\r\n	transform: translateY(16px);\r\n	transition: opacity 0.25s, transform 0.25s;\r\n}\r\n.lt-toast-in {\r\n	opacity: 1;\r\n	transform: none;\r\n}\r\n.lt-toast .lt-icon {\r\n	width: 32px;\r\n	height: 32px;\r\n	margin-right: 14px;\r\n	color: var(--accent);\r\n}\r\n.lt-toast-sb .lt-icon {\r\n	color: var(--green);\r\n}\r\n\r\n/* ── Dialogs ────────────────────────────────────────────────────────────────── */\r\n.lt-backdrop {\r\n	position: absolute;\r\n	left: 0;\r\n	top: 0;\r\n	right: 0;\r\n	bottom: 0;\r\n	background: rgba(0, 0, 0, 0.62);\r\n	display: flex;\r\n	align-items: center;\r\n	justify-content: center;\r\n	pointer-events: auto;\r\n	opacity: 0;\r\n	transition: opacity 0.16s;\r\n}\r\n.lt-backdrop.lt-in {\r\n	opacity: 1;\r\n}\r\n.lt-dialog {\r\n	width: 880px;\r\n	max-width: 92%;\r\n	max-height: 90%;\r\n	display: flex;\r\n	flex-direction: column;\r\n	background: var(--panel);\r\n	border: 1px solid var(--border);\r\n	border-radius: 34px;\r\n	padding: 40px 44px 36px;\r\n	box-shadow: 0 30px 90px rgba(0, 0, 0, 0.6);\r\n}\r\n.lt-dialog-wide {\r\n	width: 1200px;\r\n}\r\n.lt-dialog-title {\r\n	display: flex;\r\n	align-items: center;\r\n	font-size: 42px;\r\n	font-weight: 700;\r\n	color: var(--text);\r\n}\r\n.lt-dialog-title .lt-icon {\r\n	width: 48px;\r\n	height: 48px;\r\n	margin-right: 20px;\r\n	color: var(--accent);\r\n}\r\n.lt-dialog-sub {\r\n	margin-top: 14px;\r\n	font-size: 27px;\r\n	color: var(--text2);\r\n	white-space: pre-line;\r\n}\r\n.lt-dialog-body {\r\n	margin-top: 24px;\r\n}\r\n.lt-dialog-list {\r\n	margin-top: 22px;\r\n	max-height: 640px;\r\n	padding: 6px;\r\n}\r\n.lt-item {\r\n	display: flex;\r\n	align-items: center;\r\n	min-height: 88px;\r\n	padding: 14px 24px;\r\n	margin-bottom: 6px;\r\n	border-radius: 20px;\r\n	border: 2px solid transparent;\r\n	color: var(--text);\r\n	cursor: pointer;\r\n}\r\n.lt-item.lt-focus {\r\n	border-color: var(--accent);\r\n	background: var(--accent-dim);\r\n}\r\n.lt-item.lt-selected .lt-item-label {\r\n	color: var(--label);\r\n}\r\n.lt-item.lt-danger .lt-item-label {\r\n	color: var(--red);\r\n}\r\n.lt-item.lt-disabled {\r\n	opacity: 0.45;\r\n}\r\n.lt-item-icon {\r\n	width: 38px;\r\n	height: 38px;\r\n	margin-right: 22px;\r\n	color: var(--text2);\r\n}\r\n.lt-item-text {\r\n	flex: 1;\r\n	min-width: 0;\r\n}\r\n.lt-item-label {\r\n	font-size: 30px;\r\n	font-weight: 500;\r\n}\r\n.lt-item-hint {\r\n	margin-top: 4px;\r\n	font-size: 22px;\r\n	color: var(--text3);\r\n	white-space: nowrap;\r\n	overflow: hidden;\r\n	text-overflow: ellipsis;\r\n}\r\n.lt-item-right {\r\n	margin-left: 20px;\r\n}\r\n.lt-item-check {\r\n	width: 36px;\r\n	height: 36px;\r\n	margin-left: 20px;\r\n	color: var(--accent);\r\n}\r\n.lt-dialog-buttons {\r\n	display: flex;\r\n	flex-wrap: wrap;\r\n	margin-top: 30px;\r\n}\r\n.lt-dialog-buttons .lt-btn,\r\n.lt-status-buttons .lt-btn {\r\n	height: 76px;\r\n	font-size: 30px;\r\n	padding: 0 34px;\r\n	margin: 0 18px 10px 0;\r\n	color: var(--text);\r\n	background: var(--surface2);\r\n	border-color: var(--border);\r\n}\r\n.lt-dialog-buttons .lt-btn-primary {\r\n	background: var(--text);\r\n	color: var(--bg);\r\n}\r\n.lt-dialog-buttons .lt-btn.lt-focus {\r\n	border-color: var(--accent);\r\n	background: var(--accent-dim);\r\n	color: var(--text);\r\n}\r\n.lt-dialog-buttons .lt-btn-primary.lt-focus {\r\n	background: var(--accent);\r\n	color: var(--on-focus);\r\n	border-color: var(--text);\r\n}\r\n.lt-field {\r\n	border-radius: 18px;\r\n	border: 2px solid var(--border);\r\n	padding: 16px 24px;\r\n	background: var(--surface);\r\n}\r\n.lt-field.lt-focus {\r\n	border-color: var(--accent);\r\n}\r\n.lt-input {\r\n	width: 100%;\r\n	background: transparent;\r\n	border: 0;\r\n	outline: 0;\r\n	color: var(--text);\r\n	font: inherit;\r\n	font-size: 34px;\r\n	-webkit-user-select: text;\r\n	user-select: text;\r\n}\r\n.lt-progress {\r\n	margin-top: 18px;\r\n	height: 16px;\r\n	border-radius: 8px;\r\n	background: var(--surface2);\r\n	overflow: hidden;\r\n}\r\n.lt-progress-fill {\r\n	width: 0;\r\n	height: 100%;\r\n	background: var(--accent);\r\n	border-radius: 8px;\r\n	transition: width 0.3s;\r\n}\r\n.lt-progress-label {\r\n	font-size: 26px;\r\n	color: var(--text2);\r\n}\r\n.lt-jf-status {\r\n	font-size: 27px;\r\n	color: var(--text2);\r\n	white-space: pre-line;\r\n}\r\n.lt-icon-grid {\r\n	display: flex;\r\n	flex-wrap: wrap;\r\n	max-height: 600px;\r\n	padding: 8px;\r\n}\r\n.lt-icon-cell {\r\n	width: 112px;\r\n	height: 112px;\r\n	margin: 0 12px 12px 0;\r\n	border-radius: 22px;\r\n	border: 2px solid var(--border);\r\n	display: flex;\r\n	align-items: center;\r\n	justify-content: center;\r\n	color: var(--text);\r\n	font-size: 56px;\r\n	cursor: pointer;\r\n}\r\n.lt-icon-cell.lt-selected {\r\n	background: var(--accent-dim);\r\n	color: var(--label);\r\n}\r\n.lt-icon-cell.lt-focus {\r\n	border-color: var(--accent);\r\n	border-width: 4px;\r\n}\r\n.lt-swatch {\r\n	display: inline-block;\r\n	width: 34px;\r\n	height: 34px;\r\n	border-radius: 50%;\r\n	border: 2px solid rgba(255, 255, 255, 0.5);\r\n	margin-right: 12px;\r\n	vertical-align: middle;\r\n}\r\n\r\n/* ── Settings ───────────────────────────────────────────────────────────────── */\r\n.lt-settings {\r\n	position: absolute;\r\n	left: 0;\r\n	top: 0;\r\n	right: 0;\r\n	bottom: 0;\r\n	background: var(--bg);\r\n	pointer-events: auto;\r\n	display: flex;\r\n	flex-direction: column;\r\n	opacity: 0;\r\n	transition: opacity 0.18s;\r\n}\r\n.lt-settings.lt-in {\r\n	opacity: 1;\r\n}\r\n.lt-set-head {\r\n	display: flex;\r\n	align-items: center;\r\n	height: 130px;\r\n	padding: 0 72px;\r\n	border-bottom: 1px solid var(--hairline);\r\n	font-family: var(--font-display);\r\n	font-size: 54px;\r\n	font-weight: 800;\r\n	flex: none;\r\n}\r\n.lt-theme-display .lt-set-head {\r\n	font-style: italic;\r\n	font-weight: 900;\r\n}\r\n.lt-set-head .lt-icon {\r\n	width: 52px;\r\n	height: 52px;\r\n	margin-right: 22px;\r\n	color: var(--accent);\r\n}\r\n.lt-set-cols {\r\n	flex: 1;\r\n	display: flex;\r\n	min-height: 0;\r\n}\r\n.lt-set-side {\r\n	width: 470px;\r\n	flex: none;\r\n	padding: 24px 22px 40px 40px;\r\n	border-right: 1px solid var(--hairline);\r\n	/* fade at the edges, so it shows there is more to scroll to */\r\n	-webkit-mask-image: linear-gradient(to bottom, transparent 0, #000 24px, #000 calc(100% - 40px), transparent 100%);\r\n	mask-image: linear-gradient(to bottom, transparent 0, #000 24px, #000 calc(100% - 40px), transparent 100%);\r\n}\r\n.lt-set-section {\r\n	display: flex;\r\n	align-items: center;\r\n	height: 74px;\r\n	padding: 0 24px;\r\n	margin-bottom: 6px;\r\n	border-radius: 20px;\r\n	border: 2px solid transparent;\r\n	color: var(--text2);\r\n	font-size: 30px;\r\n	font-weight: 700;\r\n	white-space: nowrap;\r\n	cursor: pointer;\r\n}\r\n.lt-set-section .lt-icon {\r\n	width: 38px;\r\n	height: 38px;\r\n	margin-right: 20px;\r\n}\r\n.lt-set-section.lt-current {\r\n	background: var(--accent-dim);\r\n	color: var(--label);\r\n}\r\n.lt-set-section.lt-focus {\r\n	border-color: var(--accent);\r\n	color: var(--label);\r\n}\r\n.lt-set-body {\r\n	flex: 1;\r\n	padding: 24px 60px 120px;\r\n}\r\n.lt-set-title {\r\n	font-size: 46px;\r\n	font-weight: 700;\r\n	margin: 6px 0 22px 24px;\r\n}\r\n.lt-set-row {\r\n	display: flex;\r\n	align-items: center;\r\n	min-height: 98px;\r\n	padding: 16px 28px;\r\n	margin-bottom: 6px;\r\n	border-radius: 22px;\r\n	border: 2px solid transparent;\r\n	cursor: pointer;\r\n}\r\n.lt-set-row.lt-focus {\r\n	border-color: var(--accent);\r\n	background: var(--accent-dim);\r\n}\r\n.lt-set-icon {\r\n	width: 36px;\r\n	height: 36px;\r\n	margin-right: 22px;\r\n	color: var(--text2);\r\n}\r\n.lt-dot {\r\n	width: 22px;\r\n	height: 22px;\r\n	border-radius: 50%;\r\n	margin: 0 28px 0 8px;\r\n	flex: none;\r\n}\r\n.lt-set-text {\r\n	flex: 1;\r\n	min-width: 0;\r\n}\r\n.lt-set-label {\r\n	font-size: 30px;\r\n	font-weight: 500;\r\n	color: var(--text);\r\n}\r\n.lt-set-row.lt-danger .lt-set-label {\r\n	color: var(--red);\r\n}\r\n.lt-set-hint {\r\n	margin-top: 4px;\r\n	font-size: 22px;\r\n	color: var(--text3);\r\n}\r\n.lt-set-value {\r\n	margin-left: 24px;\r\n	flex: none;\r\n	font-size: 28px;\r\n	color: var(--text2);\r\n	font-weight: 700;\r\n}\r\n.lt-set-go {\r\n	width: 40px;\r\n	height: 40px;\r\n	color: var(--text3);\r\n}\r\n.lt-switch {\r\n	position: relative;\r\n	width: 86px;\r\n	height: 46px;\r\n	border-radius: 23px;\r\n	background: var(--surface2);\r\n	border: 2px solid var(--border);\r\n	transition: background-color 0.15s;\r\n}\r\n.lt-switch-knob {\r\n	position: absolute;\r\n	left: 4px;\r\n	top: 4px;\r\n	width: 34px;\r\n	height: 34px;\r\n	border-radius: 50%;\r\n	background: var(--text2);\r\n	transition: left 0.15s, background-color 0.15s;\r\n}\r\n.lt-switch.lt-on {\r\n	background: var(--accent);\r\n	border-color: var(--accent);\r\n}\r\n.lt-switch.lt-on .lt-switch-knob {\r\n	left: 44px;\r\n	background: var(--on-focus);\r\n}\r\n.lt-choice,\r\n.lt-slider {\r\n	display: flex;\r\n	align-items: center;\r\n	white-space: nowrap;\r\n}\r\n.lt-arrow {\r\n	color: var(--text3);\r\n	font-size: 40px;\r\n	margin: 0 14px;\r\n	visibility: hidden;\r\n}\r\n.lt-set-row.lt-focus .lt-arrow {\r\n	visibility: visible;\r\n	color: var(--accent);\r\n}\r\n.lt-slider {\r\n	flex-wrap: wrap;\r\n	justify-content: flex-end;\r\n	width: 280px;\r\n}\r\n.lt-slider-value {\r\n	min-width: 120px;\r\n	text-align: center;\r\n}\r\n.lt-slider-bar {\r\n	width: 100%;\r\n	height: 6px;\r\n	margin-top: 10px;\r\n	border-radius: 3px;\r\n	background: var(--surface2);\r\n}\r\n.lt-slider-bar div {\r\n	height: 100%;\r\n	border-radius: 3px;\r\n	background: var(--accent);\r\n}\r\n.lt-compact .lt-set-side {\r\n	width: 120px;\r\n	padding: 24px 12px;\r\n}\r\n.lt-compact .lt-set-section span {\r\n	display: none;\r\n}\r\n.lt-compact .lt-set-body {\r\n	padding: 20px 28px 100px;\r\n}\r\n\r\n/* ── Layout editor ──────────────────────────────────────────────────────────── */\r\n.lt-editor {\r\n	position: absolute;\r\n	left: 0;\r\n	top: 0;\r\n	right: 0;\r\n	bottom: 0;\r\n	pointer-events: auto;\r\n}\r\n.lt-edit-preview {\r\n	pointer-events: none;\r\n}\r\n.lt-edit-preview.lt-dim {\r\n	opacity: 0.35;\r\n}\r\n.lt-edit-frame {\r\n	position: absolute;\r\n	border: 4px dashed var(--green);\r\n	border-radius: 22px;\r\n	transition: left 0.12s, top 0.12s, width 0.12s, height 0.12s;\r\n	touch-action: none;\r\n}\r\n.lt-edit-frame.lt-moving,\r\n.lt-edit-frame.lt-resizing {\r\n	border-style: solid;\r\n	box-shadow: 0 0 0 8px rgba(142, 211, 162, 0.25);\r\n}\r\n.lt-edit-tag {\r\n	position: absolute;\r\n	left: -4px;\r\n	top: -58px;\r\n	padding: 8px 18px;\r\n	border-radius: 14px;\r\n	background: var(--green);\r\n	color: #111;\r\n	font-size: 24px;\r\n	font-weight: 700;\r\n	white-space: nowrap;\r\n}\r\n.lt-edit-frame.lt-tag-below .lt-edit-tag {\r\n	top: auto;\r\n	bottom: -58px;\r\n}\r\n.lt-edit-dock {\r\n	position: absolute;\r\n	left: 50%;\r\n	bottom: 34px;\r\n	transform: translateX(-50%);\r\n	display: flex;\r\n	flex-direction: column;\r\n	align-items: center;\r\n	padding: 20px 30px 18px;\r\n	border-radius: 32px;\r\n	background: var(--panel);\r\n	border: 1px solid var(--border);\r\n	box-shadow: 0 20px 60px rgba(0, 0, 0, 0.6);\r\n	max-width: 96%;\r\n}\r\n.lt-editor.lt-dock-top .lt-edit-dock {\r\n	top: 30px;\r\n	bottom: auto;\r\n}\r\n.lt-edit-title {\r\n	display: flex;\r\n	align-items: center;\r\n	font-size: 26px;\r\n	color: var(--text2);\r\n	font-weight: 700;\r\n	letter-spacing: 2px;\r\n	text-transform: uppercase;\r\n}\r\n.lt-edit-title .lt-icon {\r\n	width: 30px;\r\n	height: 30px;\r\n	margin-right: 12px;\r\n	color: var(--green);\r\n}\r\n.lt-edit-name {\r\n	margin: 6px 0 14px;\r\n	font-size: 36px;\r\n	font-weight: 700;\r\n}\r\n.lt-edit-bar {\r\n	display: flex;\r\n	flex-wrap: wrap;\r\n	justify-content: center;\r\n}\r\n.lt-edit-bar .lt-btn {\r\n	height: 70px;\r\n	padding: 0 26px;\r\n	margin: 0 6px 8px;\r\n	font-size: 26px;\r\n	color: var(--text);\r\n	background: var(--surface2);\r\n	border-color: var(--border);\r\n}\r\n.lt-edit-bar .lt-btn .lt-icon {\r\n	width: 32px;\r\n	height: 32px;\r\n}\r\n.lt-edit-bar .lt-btn-primary {\r\n	background: var(--text);\r\n	color: var(--bg);\r\n}\r\n.lt-edit-bar .lt-btn.lt-focus {\r\n	border-color: var(--accent);\r\n	background: var(--accent-dim);\r\n	color: var(--text);\r\n}\r\n.lt-edit-bar.lt-dim .lt-btn {\r\n	opacity: 0.45;\r\n}\r\n.lt-edit-help {\r\n	margin-top: 8px;\r\n	font-size: 23px;\r\n	color: var(--text3);\r\n}\r\n\r\n/* ── Touch controls ─────────────────────────────────────────────────────────── */\r\n.lt-touch-catcher {\r\n	position: absolute;\r\n	left: 0;\r\n	top: 0;\r\n	right: 0;\r\n	bottom: 0;\r\n	pointer-events: auto;\r\n}\r\n.lt-touch-bar {\r\n	position: absolute;\r\n	left: 50%;\r\n	bottom: 60px;\r\n	transform: translateX(-50%);\r\n	display: flex;\r\n	align-items: center;\r\n	padding: 22px 26px;\r\n	border-radius: 80px;\r\n	background: rgba(0, 0, 0, 0.66);\r\n	pointer-events: auto;\r\n}\r\n.lt-touch-btn {\r\n	width: 112px;\r\n	height: 112px;\r\n	margin: 0 12px;\r\n	border-radius: 50%;\r\n	background: rgba(255, 255, 255, 0.14);\r\n	color: #fff;\r\n	display: flex;\r\n	align-items: center;\r\n	justify-content: center;\r\n	cursor: pointer;\r\n}\r\n.lt-touch-btn .lt-icon {\r\n	width: 54px;\r\n	height: 54px;\r\n}\r\n.lt-touch-main {\r\n	width: 144px;\r\n	height: 144px;\r\n	background: var(--accent);\r\n	color: var(--on-focus);\r\n}\r\n.lt-touch-corner {\r\n	position: absolute;\r\n	left: 30px;\r\n	top: 30px;\r\n	display: flex;\r\n	pointer-events: auto;\r\n}\r\n.lt-touch-corner .lt-touch-btn {\r\n	width: 96px;\r\n	height: 96px;\r\n	margin: 0 16px 0 0;\r\n	background: rgba(0, 0, 0, 0.6);\r\n}\r\n\r\n/* ── Loltube-only: YouTube's own screens stay hidden, only its video shows ──────── */\r\nhtml.lt-own body {\r\n	background: #000 !important;\r\n}\r\n/* Transparent, not hidden: YouTube keeps its keyboard focus (see ui/hide.js). Only the way\r\n   down to the video (data-lt-vpath, kept up to date by ui/hide.js) and the subtitles stay. */\r\nhtml.lt-own body > *:not(#loltube-stage):not([data-lt-vpath]),\r\nhtml.lt-own [data-lt-vpath] > *:not([data-lt-vpath]):not(video):not([data-lt-show]) {\r\n	opacity: 0 !important;\r\n}\r\nhtml.lt-own.lt-no-video video {\r\n	opacity: 0 !important;\r\n}\r\n.lt-flip {\r\n	transform: scaleX(-1);\r\n}\r\n\r\n/* ── Player ─────────────────────────────────────────────────────────────────── */\r\n.lt-layer-player { z-index: 1; }\r\n.lt-layer-screen { z-index: 3; }\r\n.lt-player {\r\n	position: absolute;\r\n	left: 0;\r\n	top: 0;\r\n	right: 0;\r\n	bottom: 0;\r\n	display: none;\r\n	overflow: hidden;\r\n	pointer-events: auto;\r\n	touch-action: none;\r\n	color: #fff;\r\n}\r\n.lt-player.lt-visible {\r\n	display: block;\r\n}\r\n.lt-pl-poster,\r\n.lt-pl-poster-shade {\r\n	position: absolute;\r\n	left: 0;\r\n	top: 0;\r\n	width: 100%;\r\n	height: 100%;\r\n	object-fit: cover;\r\n	transition: opacity 0.5s;\r\n}\r\n.lt-pl-poster {\r\n	filter: blur(18px) brightness(0.5);\r\n	transform: scale(1.06);\r\n}\r\n.lt-pl-poster-shade {\r\n	background: radial-gradient(ellipse at 50% 45%, transparent 0%, var(--bg) 95%);\r\n	opacity: 0.85;\r\n}\r\n.lt-pl-started .lt-pl-poster,\r\n.lt-pl-started .lt-pl-poster-shade {\r\n	opacity: 0;\r\n}\r\n.lt-pl-tap {\r\n	position: absolute;\r\n	left: 0;\r\n	top: 0;\r\n	right: 0;\r\n	bottom: 0;\r\n}\r\n.lt-pl-spin {\r\n	position: absolute;\r\n	left: 50%;\r\n	top: 50%;\r\n	transform: translate(-50%, -50%);\r\n	display: none;\r\n	pointer-events: none;\r\n}\r\n.lt-pl-spin.lt-on {\r\n	display: block;\r\n}\r\n.lt-pl-spin .lt-spinner {\r\n	width: 96px;\r\n	height: 96px;\r\n	border-width: 7px;\r\n}\r\n.lt-pl-flash {\r\n	position: absolute;\r\n	left: 50%;\r\n	top: 50%;\r\n	transform: translate(-50%, -50%) scale(0.9);\r\n	display: flex;\r\n	flex-direction: column;\r\n	align-items: center;\r\n	padding: 34px;\r\n	border-radius: 50%;\r\n	background: rgba(0, 0, 0, 0.5);\r\n	opacity: 0;\r\n	pointer-events: none;\r\n	transition: opacity 0.2s, transform 0.2s;\r\n}\r\n.lt-pl-flash.lt-on {\r\n	opacity: 1;\r\n	transform: translate(-50%, -50%) scale(1);\r\n}\r\n.lt-pl-flash .lt-icon {\r\n	width: 92px;\r\n	height: 92px;\r\n}\r\n.lt-pl-flash span {\r\n	font-size: 30px;\r\n	font-weight: 700;\r\n	margin-top: 4px;\r\n}\r\n.lt-pl-flash-back {\r\n	left: 22%;\r\n}\r\n.lt-pl-flash-fwd {\r\n	left: 78%;\r\n}\r\n.lt-pl-top,\r\n.lt-pl-bottom {\r\n	position: absolute;\r\n	left: 0;\r\n	right: 0;\r\n	opacity: 0;\r\n	transition: opacity 0.25s, transform 0.25s;\r\n	pointer-events: none;\r\n}\r\n.lt-pl-on .lt-pl-top,\r\n.lt-pl-on .lt-pl-bottom,\r\n.lt-player:not(.lt-pl-started) .lt-pl-top {\r\n	opacity: 1;\r\n}\r\n/* Taps on the shaded areas reach the video (show / hide the controls); only the controls take them. */\r\n.lt-pl-on .lt-pl-bar,\r\n.lt-pl-on .lt-pl-btn,\r\n.lt-pl-on .lt-pl-card {\r\n	pointer-events: auto;\r\n}\r\n.lt-pl-top {\r\n	top: 0;\r\n	display: flex;\r\n	align-items: flex-start;\r\n	padding: 40px 70px 90px;\r\n	background: linear-gradient(to bottom, rgba(0, 0, 0, 0.78), transparent);\r\n	transform: translateY(-20px);\r\n}\r\n.lt-pl-on .lt-pl-top,\r\n.lt-player:not(.lt-pl-started) .lt-pl-top {\r\n	transform: none;\r\n}\r\n.lt-pl-heading {\r\n	flex: 1;\r\n	min-width: 0;\r\n}\r\n.lt-pl-title {\r\n	font-family: var(--font-display);\r\n	font-size: 42px;\r\n	font-weight: 700;\r\n	line-height: 1.12;\r\n	display: -webkit-box;\r\n	-webkit-line-clamp: 2;\r\n	-webkit-box-orient: vertical;\r\n	overflow: hidden;\r\n	text-shadow: 0 2px 14px rgba(0, 0, 0, 0.6);\r\n}\r\n.lt-theme-display .lt-pl-title {\r\n	font-style: italic;\r\n	font-weight: 600;\r\n}\r\n.lt-pl-sub {\r\n	margin-top: 8px;\r\n	font-size: 26px;\r\n	color: rgba(255, 255, 255, 0.78);\r\n}\r\n.lt-pl-clock {\r\n	margin-left: 40px;\r\n	font-size: 40px;\r\n	font-weight: 700;\r\n}\r\n.lt-pl-noclock .lt-pl-clock {\r\n	display: none;\r\n}\r\n.lt-pl-bottom {\r\n	bottom: 0;\r\n	padding: 90px 70px 30px;\r\n	background: linear-gradient(to top, rgba(0, 0, 0, 0.88) 0%, rgba(0, 0, 0, 0.6) 55%, transparent);\r\n	transform: translateY(24px);\r\n}\r\n.lt-pl-on .lt-pl-bottom {\r\n	transform: none;\r\n}\r\n.lt-pl-bar {\r\n	position: relative;\r\n	height: 44px;\r\n	display: flex;\r\n	align-items: center;\r\n	cursor: pointer;\r\n	border-radius: 22px;\r\n}\r\n.lt-pl-track {\r\n	position: relative;\r\n	width: 100%;\r\n	height: 8px;\r\n	border-radius: 4px;\r\n	background: rgba(255, 255, 255, 0.22);\r\n	transition: height 0.15s;\r\n}\r\n.lt-pl-bar.lt-focus .lt-pl-track {\r\n	height: 14px;\r\n	border-radius: 7px;\r\n}\r\n.lt-pl-buf,\r\n.lt-pl-played,\r\n.lt-pl-marks,\r\n.lt-pl-mark {\r\n	position: absolute;\r\n	left: 0;\r\n	top: 0;\r\n	bottom: 0;\r\n	border-radius: inherit;\r\n}\r\n.lt-pl-buf {\r\n	background: rgba(255, 255, 255, 0.35);\r\n}\r\n.lt-pl-played {\r\n	background: var(--accent);\r\n}\r\n.lt-pl-marks {\r\n	right: 0;\r\n	z-index: 1;\r\n}\r\n.lt-pl-mark {\r\n	border-radius: 0;\r\n	opacity: 0.9;\r\n}\r\n.lt-pl-knob {\r\n	position: absolute;\r\n	top: 50%;\r\n	width: 26px;\r\n	height: 26px;\r\n	margin: -13px 0 0 -13px;\r\n	border-radius: 50%;\r\n	background: #fff;\r\n	box-shadow: 0 0 0 0 var(--accent);\r\n	z-index: 2;\r\n	transform: scale(0.6);\r\n	transition: transform 0.15s, box-shadow 0.15s;\r\n}\r\n.lt-pl-bar.lt-focus .lt-pl-knob {\r\n	transform: scale(1.15);\r\n	box-shadow: 0 0 0 8px var(--accent-dim);\r\n}\r\n.lt-pl-scrub {\r\n	position: absolute;\r\n	bottom: 34px;\r\n	transform: translateX(-50%);\r\n	padding: 8px 18px;\r\n	border-radius: 12px;\r\n	background: var(--accent);\r\n	color: var(--on-focus);\r\n	font-size: 30px;\r\n	font-weight: 700;\r\n	display: none;\r\n	white-space: nowrap;\r\n}\r\n.lt-pl-scrubbing .lt-pl-scrub {\r\n	display: block;\r\n}\r\n.lt-pl-times {\r\n	display: flex;\r\n	justify-content: space-between;\r\n	margin-top: 2px;\r\n	font-size: 24px;\r\n	font-weight: 600;\r\n	color: rgba(255, 255, 255, 0.85);\r\n	font-variant-numeric: tabular-nums;\r\n}\r\n.lt-pl-buttons {\r\n	display: flex;\r\n	align-items: center;\r\n	justify-content: space-between;\r\n	margin-top: 8px;\r\n}\r\n.lt-pl-group {\r\n	display: flex;\r\n	align-items: center;\r\n	flex: 1;\r\n	min-width: 0;\r\n}\r\n.lt-pl-center {\r\n	flex: none;\r\n}\r\n.lt-pl-group:last-child {\r\n	justify-content: flex-end;\r\n}\r\n.lt-pl-center {\r\n	justify-content: center;\r\n	min-width: 0;\r\n}\r\n.lt-pl-btn {\r\n	position: relative;\r\n	width: calc(92px * var(--pl-s, 0.6));\r\n	height: calc(92px * var(--pl-s, 0.6));\r\n	margin: 0 calc(8px * var(--pl-s, 0.6) + 3px);\r\n	flex: none;\r\n	border-radius: 50%;\r\n	display: flex;\r\n	align-items: center;\r\n	justify-content: center;\r\n	color: #fff;\r\n	background: rgba(255, 255, 255, 0.1);\r\n	border: 2px solid transparent;\r\n	cursor: pointer;\r\n	transition: background-color 0.14s, transform 0.14s, border-color 0.14s;\r\n}\r\n.lt-pl-btn .lt-icon {\r\n	width: calc(46px * var(--pl-s, 0.6));\r\n	height: calc(46px * var(--pl-s, 0.6));\r\n}\r\n.lt-pl-btn.lt-focus {\r\n	background: var(--accent);\r\n	color: var(--on-focus);\r\n	border-color: var(--text);\r\n	transform: scale(1.08);\r\n}\r\n.lt-pl-main {\r\n	width: calc(124px * var(--pl-s, 0.6));\r\n	height: calc(124px * var(--pl-s, 0.6));\r\n	margin: 0 calc(20px * var(--pl-s, 0.6) + 4px);\r\n	background: rgba(255, 255, 255, 0.92);\r\n	color: #000;\r\n}\r\n.lt-pl-main .lt-icon {\r\n	width: calc(66px * var(--pl-s, 0.6));\r\n	height: calc(66px * var(--pl-s, 0.6));\r\n}\r\n.lt-pl-fwd .lt-icon {\r\n	transform: scaleX(-1);\r\n}\r\n.lt-pl-num {\r\n	position: absolute;\r\n	font-size: calc(17px * var(--pl-s, 0.6) + 2px);\r\n	font-weight: 800;\r\n	top: 50%;\r\n	left: 50%;\r\n	transform: translate(-50%, -38%);\r\n}\r\n.lt-pl-related {\r\n	margin-top: 18px;\r\n}\r\n.lt-pl-rel-title {\r\n	font-size: 24px;\r\n	font-weight: 700;\r\n	color: rgba(255, 255, 255, 0.8);\r\n	margin-bottom: 12px;\r\n}\r\n.lt-pl-rel-track {\r\n	display: flex;\r\n	overflow-x: auto;\r\n	scrollbar-width: none;\r\n	padding: 10px 6px 14px;\r\n	margin: -10px -6px 0;\r\n}\r\n.lt-pl-rel-track::-webkit-scrollbar {\r\n	display: none;\r\n}\r\n.lt-pl-card {\r\n	flex: none;\r\n	width: 240px;\r\n	margin-right: 18px;\r\n	border-radius: var(--radius);\r\n	cursor: pointer;\r\n	transition: transform 0.14s;\r\n}\r\n.lt-pl-card-thumb {\r\n	position: relative;\r\n	height: 135px;\r\n	border-radius: var(--radius);\r\n	overflow: hidden;\r\n	background: rgba(255, 255, 255, 0.08);\r\n	border: 3px solid transparent;\r\n}\r\n.lt-pl-card-thumb img {\r\n	width: 100%;\r\n	height: 100%;\r\n	object-fit: cover;\r\n	display: block;\r\n}\r\n.lt-pl-card.lt-focus {\r\n	transform: scale(1.05);\r\n}\r\n.lt-pl-card.lt-focus .lt-pl-card-thumb {\r\n	border-color: var(--accent);\r\n}\r\n.lt-pl-card-title {\r\n	margin-top: 8px;\r\n	font-size: 20px;\r\n	font-weight: 600;\r\n	line-height: 1.2;\r\n	display: -webkit-box;\r\n	-webkit-line-clamp: 2;\r\n	-webkit-box-orient: vertical;\r\n	overflow: hidden;\r\n}\r\n.lt-pl-sbpill {\r\n	position: absolute;\r\n	right: 80px;\r\n	bottom: 200px;\r\n	display: flex;\r\n	align-items: center;\r\n	padding: 18px 30px;\r\n	border-radius: 40px;\r\n	background: rgba(0, 0, 0, 0.72);\r\n	border: 2px solid var(--accent);\r\n	font-size: 30px;\r\n	font-weight: 700;\r\n	pointer-events: auto;\r\n	cursor: pointer;\r\n}\r\n.lt-pl-sbpill .lt-icon {\r\n	width: 36px;\r\n	height: 36px;\r\n	margin-right: 14px;\r\n	color: var(--accent);\r\n}\r\n.lt-pl-on .lt-pl-sbpill {\r\n	bottom: 400px;\r\n}\r\n.lt-pl-end {\r\n	position: absolute;\r\n	left: 0;\r\n	top: 0;\r\n	right: 0;\r\n	bottom: 0;\r\n	padding: 90px 100px 50px;\r\n	background: linear-gradient(to right, rgba(0, 0, 0, 0.92), rgba(0, 0, 0, 0.72));\r\n	display: flex;\r\n	flex-direction: column;\r\n	pointer-events: auto;\r\n}\r\n.lt-pl-end-head {\r\n	font-size: 34px;\r\n	font-weight: 700;\r\n	letter-spacing: 0.06em;\r\n	text-transform: uppercase;\r\n	color: var(--accent);\r\n}\r\n.lt-pl-end-card {\r\n	display: flex;\r\n	align-items: flex-end;\r\n	margin-top: 26px;\r\n}\r\n.lt-pl-end-art {\r\n	width: 560px;\r\n	height: 315px;\r\n	object-fit: cover;\r\n	border-radius: var(--radius);\r\n	flex: none;\r\n}\r\n.lt-pl-end-title {\r\n	margin-left: 44px;\r\n	font-family: var(--font-display);\r\n	font-size: 54px;\r\n	font-weight: 700;\r\n	line-height: 1.12;\r\n	max-width: 1000px;\r\n}\r\n.lt-pl-end-count {\r\n	margin-top: 22px;\r\n	font-size: 30px;\r\n	color: rgba(255, 255, 255, 0.8);\r\n	min-height: 38px;\r\n}\r\n.lt-pl-end-buttons {\r\n	margin-top: 18px;\r\n	display: flex;\r\n}\r\n.lt-pl-end-buttons .lt-btn {\r\n	margin-right: 22px;\r\n}\r\n.lt-pl-end .lt-pl-related {\r\n	margin-top: auto;\r\n}\r\n.lt-compact .lt-pl-top {\r\n	padding: 40px 50px 100px;\r\n}\r\n.lt-compact .lt-pl-bottom {\r\n	padding: 110px 50px 36px;\r\n}\r\n.lt-compact .lt-pl-group {\r\n	min-width: 0;\r\n}\r\n.lt-compact .lt-pl-end-art {\r\n	width: 400px;\r\n	height: 225px;\r\n}\r\n.lt-portrait .lt-pl-buttons {\r\n	flex-wrap: wrap;\r\n	justify-content: center;\r\n}\r\n.lt-portrait .lt-pl-group {\r\n	margin: 8px 0;\r\n}\r\n.lt-portrait .lt-pl-end-card {\r\n	flex-direction: column;\r\n	align-items: flex-start;\r\n}\r\n.lt-portrait .lt-pl-end-title {\r\n	margin: 20px 0 0;\r\n}\r\n\r\n/* ── YouTube's questions, in Loltube's style (sign in, not a bot, who's watching…) ── */\r\n.lt-screen {\r\n	position: absolute;\r\n	left: 0;\r\n	top: 0;\r\n	right: 0;\r\n	bottom: 0;\r\n	display: none;\r\n	align-items: center;\r\n	justify-content: center;\r\n	background: var(--bg);\r\n	pointer-events: auto;\r\n	overflow: hidden;\r\n}\r\n.lt-screen.lt-visible {\r\n	display: flex;\r\n}\r\n.lt-screen-glow {\r\n	position: absolute;\r\n	left: -10%;\r\n	top: -30%;\r\n	width: 120%;\r\n	height: 90%;\r\n	background: radial-gradient(ellipse at 50% 40%, var(--glow), transparent 65%);\r\n	opacity: 0.7;\r\n	pointer-events: none;\r\n}\r\n.lt-screen-box {\r\n	position: relative;\r\n	width: min(1500px, calc(var(--lt-w) - 160px));\r\n	max-height: calc(var(--lt-h) - 120px);\r\n	padding: 64px 80px 60px;\r\n	border-radius: calc(var(--radius) * 2);\r\n	background: var(--surface);\r\n	border: 2px solid var(--border);\r\n	box-shadow: 0 40px 120px rgba(0, 0, 0, 0.45);\r\n}\r\n.lt-screen-head {\r\n	display: flex;\r\n	align-items: center;\r\n	font-size: 26px;\r\n	font-weight: 700;\r\n	letter-spacing: 0.08em;\r\n	text-transform: uppercase;\r\n	color: var(--label);\r\n}\r\n.lt-screen-icon {\r\n	width: 40px;\r\n	height: 40px;\r\n	margin-right: 16px;\r\n	color: var(--accent);\r\n}\r\n.lt-screen-title {\r\n	margin-top: 22px;\r\n	font-family: var(--font-display);\r\n	font-size: 64px;\r\n	font-weight: 700;\r\n	line-height: 1.1;\r\n}\r\n.lt-theme-display .lt-screen-title {\r\n	font-style: italic;\r\n	font-weight: 600;\r\n}\r\n.lt-screen-body {\r\n	display: flex;\r\n	align-items: center;\r\n	margin-top: 30px;\r\n}\r\n.lt-screen-text {\r\n	flex: 1;\r\n	min-width: 0;\r\n}\r\n.lt-screen-line {\r\n	font-size: 34px;\r\n	line-height: 1.35;\r\n	color: var(--text2);\r\n	margin-bottom: 10px;\r\n}\r\n.lt-screen-url {\r\n	color: var(--text);\r\n	font-weight: 700;\r\n	font-size: 44px;\r\n}\r\n.lt-screen-code {\r\n	display: inline-block;\r\n	margin-top: 22px;\r\n	padding: 18px 36px;\r\n	border-radius: var(--radius);\r\n	background: var(--surface2);\r\n	border: 2px solid var(--accent);\r\n	font-size: 72px;\r\n	font-weight: 800;\r\n	letter-spacing: 0.12em;\r\n	font-variant-numeric: tabular-nums;\r\n	color: var(--text);\r\n}\r\n.lt-screen-qr {\r\n	flex: none;\r\n	margin-left: 60px;\r\n	padding: 22px;\r\n	border-radius: var(--radius);\r\n	background: #fff;\r\n}\r\n.lt-screen-qr img {\r\n	display: block;\r\n	width: 300px;\r\n	height: 300px;\r\n	image-rendering: pixelated;\r\n}\r\n.lt-screen-buttons {\r\n	display: flex;\r\n	flex-wrap: wrap;\r\n	margin-top: 44px;\r\n}\r\n.lt-screen-buttons .lt-btn {\r\n	margin: 0 22px 18px 0;\r\n	color: var(--text);\r\n	background: var(--surface2);\r\n}\r\n.lt-screen-buttons .lt-btn-primary {\r\n	background: var(--text);\r\n	color: var(--bg);\r\n}\r\n.lt-screen-buttons .lt-btn.lt-focus {\r\n	background: var(--accent);\r\n	color: var(--on-focus);\r\n	border-color: var(--text);\r\n}\r\n.lt-screen-avatar {\r\n	width: 52px;\r\n	height: 52px;\r\n	border-radius: 50%;\r\n	margin: 0 18px 0 -18px;\r\n	object-fit: cover;\r\n}\r\n.lt-screen-back {\r\n	margin-left: auto !important;\r\n}\r\n.lt-compact .lt-screen-box {\r\n	padding: 44px 50px 40px;\r\n}\r\n.lt-portrait .lt-screen-body {\r\n	flex-direction: column;\r\n	align-items: flex-start;\r\n}\r\n.lt-portrait .lt-screen-qr {\r\n	margin: 30px 0 0;\r\n}\r\n\r\n/* ── Search (Netflix-style: compact keyboard left, results right) ───────────── */\r\n.lt-search {\r\n	position: absolute;\r\n	left: 0;\r\n	top: 0;\r\n	right: 0;\r\n	bottom: 0;\r\n	display: flex;\r\n	background: var(--bg);\r\n	pointer-events: auto;\r\n	opacity: 0;\r\n	transition: opacity 0.18s;\r\n}\r\n.lt-search.lt-in {\r\n	opacity: 1;\r\n}\r\n.lt-sk {\r\n	flex: none;\r\n	width: 600px;\r\n	padding: 56px 34px 30px 72px;\r\n	display: flex;\r\n	flex-direction: column;\r\n	border-right: 1px solid var(--hairline);\r\n	background: var(--sidebar);\r\n}\r\n.lt-sq {\r\n	position: relative;\r\n	display: flex;\r\n	align-items: center;\r\n	height: 84px;\r\n	padding: 0 24px;\r\n	border-radius: 16px;\r\n	background: var(--surface);\r\n	border: 2px solid var(--border);\r\n	font-size: 36px;\r\n	font-weight: 700;\r\n	overflow: hidden;\r\n	cursor: text;\r\n}\r\n.lt-sq.lt-focus,\r\n.lt-sq.lt-typing {\r\n	border-color: var(--accent);\r\n}\r\n.lt-sq-icon {\r\n	width: 38px;\r\n	height: 38px;\r\n	margin-right: 16px;\r\n	flex: none;\r\n	color: var(--text3);\r\n}\r\n.lt-sq-input {\r\n	flex: 1;\r\n	min-width: 0;\r\n	height: 100%;\r\n	background: transparent;\r\n	border: 0;\r\n	outline: 0;\r\n	padding: 0;\r\n	color: var(--text);\r\n	font: inherit;\r\n	font-size: 36px;\r\n	font-weight: 700;\r\n	-webkit-appearance: none;\r\n	appearance: none;\r\n	-webkit-user-select: text;\r\n	user-select: text;\r\n}\r\n.lt-sq-input::placeholder {\r\n	color: var(--text3);\r\n	font-weight: 500;\r\n}\r\n.lt-sq-input::-webkit-search-cancel-button {\r\n	display: none;\r\n}\r\n.lt-sq-hint {\r\n	margin: 12px 0 0 4px;\r\n	font-size: 22px;\r\n	color: var(--text3);\r\n}\r\n.lt-sq.lt-typing + .lt-sq-hint {\r\n	visibility: hidden;\r\n}\r\n.lt-ssug-title {\r\n	margin: 22px 0 8px;\r\n	font-size: 22px;\r\n	font-weight: 700;\r\n	letter-spacing: 0.06em;\r\n	text-transform: uppercase;\r\n	color: var(--label);\r\n	min-height: 26px;\r\n}\r\n.lt-ssug {\r\n	flex: 1;\r\n	min-height: 0;\r\n	margin: 0 -10px 0 -20px;\r\n	padding: 4px 10px 20px 20px;\r\n}\r\n.lt-ssug-text {\r\n	overflow: hidden;\r\n	text-overflow: ellipsis;\r\n	font-weight: 700;\r\n	color: var(--text);\r\n}\r\n.lt-ssug-typed {\r\n	font-weight: 400;\r\n	color: var(--text3);\r\n}\r\n.lt-ssug-item {\r\n	display: flex;\r\n	align-items: center;\r\n	height: 54px;\r\n	padding: 0 16px;\r\n	margin: 0 0 4px -16px;\r\n	border-radius: 12px;\r\n	font-size: 28px;\r\n	color: var(--text2);\r\n	border: 2px solid transparent;\r\n	white-space: nowrap;\r\n	overflow: hidden;\r\n	cursor: pointer;\r\n}\r\n.lt-ssug-icon {\r\n	width: 28px;\r\n	height: 28px;\r\n	margin-right: 14px;\r\n	flex: none;\r\n	color: var(--text3);\r\n}\r\n.lt-ssug-item.lt-focus {\r\n	border-color: var(--accent);\r\n	color: var(--text);\r\n	background: var(--accent-dim);\r\n}\r\n.lt-sres {\r\n	flex: 1;\r\n	min-width: 0;\r\n	padding: 56px 60px 80px 56px;\r\n}\r\n.lt-sres-head {\r\n	font-family: var(--font-display);\r\n	font-size: 44px;\r\n	font-weight: 700;\r\n	margin-bottom: 26px;\r\n	min-height: 10px;\r\n}\r\n.lt-theme-display .lt-sres-head {\r\n	font-style: italic;\r\n}\r\n.lt-sres-msg {\r\n	margin-top: 200px;\r\n	text-align: center;\r\n	font-size: 32px;\r\n	color: var(--text3);\r\n}\r\n.lt-sres-msg .lt-spinner {\r\n	margin: 0 auto 26px;\r\n}\r\n.lt-sres-msg-icon {\r\n	width: 80px;\r\n	height: 80px;\r\n	margin: 0 auto 22px;\r\n}\r\n.lt-sres-grid {\r\n	display: flex;\r\n	flex-wrap: wrap;\r\n	margin-right: -28px;\r\n}\r\n.lt-scard {\r\n	width: calc(33.333% - 28px);\r\n	margin: 0 28px 34px 0;\r\n	cursor: pointer;\r\n	transition: transform 0.14s;\r\n}\r\n.lt-scard-thumb {\r\n	position: relative;\r\n	padding-top: 56.25%;\r\n	border-radius: var(--radius);\r\n	overflow: hidden;\r\n	background: var(--surface);\r\n	border: 3px solid transparent;\r\n}\r\n.lt-scard-thumb img {\r\n	position: absolute;\r\n	left: 0;\r\n	top: 0;\r\n	width: 100%;\r\n	height: 100%;\r\n	object-fit: cover;\r\n}\r\n.lt-scard-channel .lt-scard-thumb img {\r\n	left: 50%;\r\n	top: 50%;\r\n	width: 52%;\r\n	height: auto;\r\n	padding-top: 0;\r\n	border-radius: 50%;\r\n	transform: translate(-50%, -50%);\r\n	aspect-ratio: 1;\r\n}\r\n.lt-scard.lt-focus {\r\n	transform: scale(1.04);\r\n}\r\n.lt-scard.lt-focus .lt-scard-thumb {\r\n	border-color: var(--accent);\r\n}\r\n.lt-scard-title {\r\n	margin-top: 12px;\r\n	font-size: 26px;\r\n	font-weight: 700;\r\n	line-height: 1.2;\r\n	display: -webkit-box;\r\n	-webkit-line-clamp: 2;\r\n	-webkit-box-orient: vertical;\r\n	overflow: hidden;\r\n}\r\n.lt-scard-sub {\r\n	margin-top: 6px;\r\n	font-size: 21px;\r\n	color: var(--text3);\r\n	white-space: nowrap;\r\n	overflow: hidden;\r\n	text-overflow: ellipsis;\r\n}\r\n.lt-compact .lt-sk {\r\n	width: 520px;\r\n	padding: 36px 24px 20px 36px;\r\n}\r\n.lt-compact .lt-sres {\r\n	padding: 36px 30px 60px 32px;\r\n}\r\n.lt-compact .lt-scard {\r\n	width: calc(50% - 28px);\r\n}\r\n.lt-portrait .lt-search {\r\n	flex-direction: column;\r\n}\r\n.lt-portrait .lt-sk {\r\n	width: auto;\r\n	border-right: 0;\r\n	border-bottom: 1px solid var(--hairline);\r\n}\r\n.lt-portrait .lt-ssug {\r\n	max-height: 380px;\r\n}\r\n\r\n/* ── Refresh card at the end of a row ───────────────────────────────────────── */\r\n.lt-refresh-box {\r\n	background: var(--surface2);\r\n	border: 2px dashed var(--border);\r\n}\r\n.lt-refresh-box .lt-refresh-icon,\r\n.lt-refresh-box .lt-refresh-label,\r\n.lt-refresh-box .lt-refresh-sub {\r\n	position: absolute;\r\n	left: 50%;\r\n	transform: translateX(-50%);\r\n}\r\n.lt-refresh-sub {\r\n	top: 70%;\r\n	font-size: 22px;\r\n	color: var(--text3);\r\n	white-space: nowrap;\r\n}\r\n.lt-refresh-icon {\r\n	top: 20%;\r\n	width: 64px;\r\n	height: 64px;\r\n	margin-left: -32px;\r\n	transform: none !important;\r\n	color: var(--accent);\r\n}\r\n.lt-refresh-label {\r\n	top: 50%;\r\n	font-size: 30px;\r\n	font-weight: 700;\r\n	white-space: nowrap;\r\n}\r\n.lt-card-refresh.lt-loading .lt-refresh-icon {\r\n	animation: lt-spin 0.9s linear infinite;\r\n}\r\n.lt-card-refresh.lt-focus .lt-refresh-box {\r\n	border-color: var(--accent);\r\n	background: var(--accent-dim);\r\n}\r\n\r\n/* ── Screen edges (Settings › Screen & touch): TVs cut the picture's edges off ─────────\r\n   Backgrounds still fill the screen; menus, buttons and text keep clear of the edges. */\r\n.lt-frame {\r\n	left: var(--safe-x, 0px);\r\n	top: var(--safe-y, 0px);\r\n	right: var(--safe-x, 0px);\r\n	bottom: var(--safe-y, 0px);\r\n}\r\n.lt-theme-frame .lt-frame {\r\n	left: calc(20px + var(--safe-x, 0px));\r\n	top: calc(18px + var(--safe-y, 0px));\r\n	right: calc(20px + var(--safe-x, 0px));\r\n	bottom: calc(18px + var(--safe-y, 0px));\r\n}\r\n.lt-settings,\r\n.lt-search,\r\n.lt-screen,\r\n.lt-backdrop {\r\n	padding: var(--safe-y, 0px) var(--safe-x, 0px);\r\n}\r\n.lt-set-side,\r\n.lt-set-body {\r\n	padding-bottom: 90px;\r\n}\r\n.lt-pl-top {\r\n	padding: calc(56px + var(--safe-y, 0px)) calc(80px + var(--safe-x, 0px)) 120px;\r\n}\r\n.lt-pl-bottom {\r\n	padding: 140px calc(80px + var(--safe-x, 0px)) calc(46px + var(--safe-y, 0px));\r\n}\r\n.lt-pl-end {\r\n	padding: calc(90px + var(--safe-y, 0px)) calc(100px + var(--safe-x, 0px)) calc(50px + var(--safe-y, 0px));\r\n}\r\n.lt-pl-sbpill {\r\n	right: calc(80px + var(--safe-x, 0px));\r\n}\r\n.lt-compact .lt-pl-top {\r\n	padding: calc(40px + var(--safe-y, 0px)) calc(50px + var(--safe-x, 0px)) 100px;\r\n}\r\n.lt-compact .lt-pl-bottom {\r\n	padding: 110px calc(50px + var(--safe-x, 0px)) calc(36px + var(--safe-y, 0px));\r\n}\r\n.lt-screen-box {\r\n	max-height: calc(var(--lt-h) - 120px - 2 * var(--safe-y, 0px));\r\n}\r\n\r\n\r\n/* ── Scroll bars beside long lists (ui/scroll.js) ───────────────────────────────── */\r\n.lt-sbar {\r\n	position: absolute;\r\n	width: 6px;\r\n	border-radius: 3px;\r\n	background: var(--hairline);\r\n	pointer-events: none;\r\n	z-index: 3;\r\n}\r\n.lt-sbar-thumb {\r\n	width: 100%;\r\n	border-radius: 3px;\r\n	background: var(--accent);\r\n	opacity: 0.9;\r\n	transition: transform 0.15s;\r\n}\r\n.lt-theme-noanim .lt-sbar-thumb {\r\n	transition: none;\r\n}\r\n\r\n/* Sub-headings inside a Settings section */\r\n.lt-set-sub {\r\n	margin: 30px 0 8px 24px;\r\n	font-size: 22px;\r\n	font-weight: 700;\r\n	letter-spacing: 0.14em;\r\n	text-transform: uppercase;\r\n	color: var(--accent);\r\n}\r\n.lt-set-title + .lt-set-sub {\r\n	margin-top: 6px;\r\n}\r\n\r\n/* ── Loltube's own sign-in ─────────────────────────────────────────────────────── */\r\n.lt-si {\r\n	display: flex;\r\n	align-items: center;\r\n	gap: 56px;\r\n	padding: 10px 6px 4px;\r\n}\r\n.lt-si-steps {\r\n	flex: 1;\r\n	min-width: 0;\r\n}\r\n.lt-si-step {\r\n	display: flex;\r\n	align-items: center;\r\n	flex-wrap: wrap;\r\n	gap: 14px;\r\n	font-size: 28px;\r\n	color: var(--text2);\r\n	margin-bottom: 18px;\r\n}\r\n.lt-si-n {\r\n	width: 42px;\r\n	height: 42px;\r\n	border-radius: 50%;\r\n	background: var(--accent-dim);\r\n	color: var(--label);\r\n	font-weight: 800;\r\n	display: flex;\r\n	align-items: center;\r\n	justify-content: center;\r\n	flex: none;\r\n}\r\n.lt-si-url {\r\n	color: var(--label);\r\n	font-weight: 800;\r\n}\r\n.lt-si-code {\r\n	margin: 8px 0 22px 56px;\r\n	font-size: 72px;\r\n	font-weight: 800;\r\n	letter-spacing: 0.12em;\r\n	color: var(--accent);\r\n	font-variant-numeric: tabular-nums;\r\n}\r\n.lt-si-status {\r\n	margin-left: 56px;\r\n	font-size: 22px;\r\n	color: var(--text3, var(--text2));\r\n}\r\n.lt-si-side {\r\n	flex: none;\r\n	text-align: center;\r\n}\r\n.lt-si-qr {\r\n	width: 260px;\r\n	height: 260px;\r\n	border-radius: 18px;\r\n	overflow: hidden;\r\n	background: #fff;\r\n}\r\n.lt-si-qr svg {\r\n	width: 100%;\r\n	height: 100%;\r\n	display: block;\r\n}\r\n.lt-si-qrhint {\r\n	margin-top: 12px;\r\n	font-size: 20px;\r\n	color: var(--text2);\r\n}\r\n.lt-si-who {\r\n	display: flex;\r\n	align-items: center;\r\n	gap: 26px;\r\n	padding: 8px 4px 4px;\r\n}\r\n.lt-si-avatar {\r\n	width: 110px;\r\n	height: 110px;\r\n	border-radius: 50%;\r\n	object-fit: cover;\r\n	background: var(--accent-dim);\r\n	display: flex;\r\n	align-items: center;\r\n	justify-content: center;\r\n	font-size: 60px;\r\n	color: var(--label);\r\n}\r\n.lt-si-name {\r\n	font-size: 36px;\r\n	font-weight: 800;\r\n}\r\n.lt-si-handle {\r\n	margin-top: 6px;\r\n	font-size: 24px;\r\n	color: var(--text2);\r\n}\r\n.lt-nav-avatar {\r\n	width: 64px;\r\n	height: 64px;\r\n	border-radius: 50%;\r\n	flex: none;\r\n	margin-left: 24px;\r\n	display: flex;\r\n	align-items: center;\r\n	justify-content: center;\r\n	background: linear-gradient(135deg, var(--accent), #c04bd6);\r\n	color: #fff;\r\n	font-size: 30px;\r\n	font-weight: 800;\r\n	border: 3px solid transparent;\r\n	overflow: hidden;\r\n	cursor: pointer;\r\n}\r\n.lt-nav-avatar:not(.lt-signed-in) {\r\n	background: var(--accent-dim);\r\n	color: var(--text2);\r\n}\r\n.lt-nav-avatar .lt-icon {\r\n	width: 34px;\r\n	height: 34px;\r\n}\r\n.lt-nav-avatar.lt-focus {\r\n	border-color: var(--accent);\r\n	transform: scale(1.08);\r\n}\r\n.lt-nav-avatar-img {\r\n	width: 100%;\r\n	height: 100%;\r\n	object-fit: cover;\r\n}\r\n\r\n/* ── Player: channel, subscribe, likes, edit menu, panels, subtitles ─────────────── */\r\n.lt-pl-right {\r\n	justify-content: flex-end;\r\n}\r\n.lt-pl-btn.lt-on {\r\n	color: var(--accent);\r\n}\r\n.lt-pl-btn.lt-on.lt-focus {\r\n	color: var(--on-focus);\r\n}\r\n.lt-pl-count {\r\n	position: absolute;\r\n	top: 100%;\r\n	left: 50%;\r\n	transform: translateX(-50%);\r\n	margin-top: 4px;\r\n	font-size: calc(18px * var(--pl-s, 0.6) + 6px);\r\n	font-weight: 700;\r\n	white-space: nowrap;\r\n	color: rgba(255, 255, 255, 0.8);\r\n}\r\n.lt-pl-chip {\r\n	display: flex;\r\n	align-items: center;\r\n	flex: none;\r\n	max-width: 420px;\r\n	height: calc(92px * var(--pl-s, 0.6));\r\n	margin: 0 6px;\r\n	padding: 0 calc(22px * var(--pl-s, 0.6) + 6px);\r\n	border-radius: 999px;\r\n	background: rgba(255, 255, 255, 0.1);\r\n	border: 2px solid transparent;\r\n	font-size: calc(28px * var(--pl-s, 0.6) + 8px);\r\n	font-weight: 700;\r\n	white-space: nowrap;\r\n	cursor: pointer;\r\n	transition: background-color 0.14s, transform 0.14s;\r\n}\r\n.lt-pl-chip.lt-focus {\r\n	background: var(--accent);\r\n	color: var(--on-focus);\r\n	border-color: var(--text);\r\n	transform: scale(1.05);\r\n}\r\n.lt-pl-channel {\r\n	padding-left: 6px;\r\n}\r\n.lt-pl-chip-pic {\r\n	width: calc(76px * var(--pl-s, 0.6));\r\n	height: calc(76px * var(--pl-s, 0.6));\r\n	border-radius: 50%;\r\n	flex: none;\r\n	margin-right: 12px;\r\n	overflow: hidden;\r\n	background: var(--accent-dim);\r\n	display: flex;\r\n	align-items: center;\r\n	justify-content: center;\r\n	font-size: calc(36px * var(--pl-s, 0.6));\r\n}\r\n.lt-pl-chip-img {\r\n	width: 100%;\r\n	height: 100%;\r\n	object-fit: cover;\r\n}\r\n.lt-pl-chip-name {\r\n	overflow: hidden;\r\n	text-overflow: ellipsis;\r\n}\r\n.lt-pl-subscribe {\r\n	background: #fff;\r\n	color: #0f0f0f;\r\n}\r\n.lt-pl-subscribe.lt-on {\r\n	background: rgba(255, 255, 255, 0.14);\r\n	color: #fff;\r\n}\r\n.lt-pl-editing {\r\n	outline: 4px dashed var(--accent);\r\n	outline-offset: 6px;\r\n}\r\n.lt-pl-edit {\r\n	position: absolute;\r\n	width: 420px;\r\n	padding: 18px;\r\n	border-radius: 24px;\r\n	background: var(--panel, rgba(20, 18, 16, 0.96));\r\n	border: 1px solid var(--hairline);\r\n	box-shadow: 0 18px 60px rgba(0, 0, 0, 0.55);\r\n	z-index: 6;\r\n}\r\n.lt-pl-edit-title {\r\n	display: flex;\r\n	align-items: center;\r\n	gap: 12px;\r\n	font-size: 24px;\r\n	font-weight: 800;\r\n	margin: 0 6px 10px;\r\n}\r\n.lt-pl-edit-title .lt-icon {\r\n	width: 30px;\r\n	height: 30px;\r\n	color: var(--accent);\r\n}\r\n.lt-pl-edit-size {\r\n	margin-left: auto;\r\n	color: var(--text2);\r\n	font-weight: 600;\r\n}\r\n.lt-pl-edit-item {\r\n	display: flex;\r\n	justify-content: space-between;\r\n	align-items: center;\r\n	height: 56px;\r\n	padding: 0 18px;\r\n	border-radius: 14px;\r\n	font-size: 24px;\r\n	font-weight: 600;\r\n	border: 2px solid transparent;\r\n	cursor: pointer;\r\n}\r\n.lt-pl-edit-item.lt-focus {\r\n	background: var(--accent);\r\n	color: var(--on-focus);\r\n}\r\n.lt-pl-edit-hint {\r\n	font-weight: 800;\r\n	letter-spacing: 0.2em;\r\n}\r\n.lt-pl-panel {\r\n	position: absolute;\r\n	top: 0;\r\n	right: 0;\r\n	bottom: 0;\r\n	width: 760px;\r\n	display: flex;\r\n	flex-direction: column;\r\n	background: rgba(12, 11, 10, 0.92);\r\n	border-left: 1px solid var(--hairline);\r\n	z-index: 5;\r\n	padding: 40px 0 0;\r\n}\r\n.lt-pl-panel-head {\r\n	display: flex;\r\n	align-items: center;\r\n	gap: 16px;\r\n	padding: 0 44px 18px;\r\n	font-size: 34px;\r\n	font-weight: 800;\r\n	border-bottom: 1px solid var(--hairline);\r\n}\r\n.lt-pl-panel-head .lt-icon {\r\n	width: 38px;\r\n	height: 38px;\r\n	color: var(--accent);\r\n}\r\n.lt-pl-panel-list {\r\n	flex: 1;\r\n	min-height: 0;\r\n	padding: 16px 28px 60px;\r\n}\r\n.lt-pl-panel-item {\r\n	padding: 16px 18px;\r\n	margin-bottom: 6px;\r\n	border-radius: 18px;\r\n	border: 2px solid transparent;\r\n}\r\n.lt-pl-panel-item.lt-focus {\r\n	border-color: var(--accent);\r\n	background: rgba(255, 255, 255, 0.05);\r\n}\r\n.lt-pl-panel-title {\r\n	font-size: 32px;\r\n	font-weight: 800;\r\n	line-height: 1.2;\r\n}\r\n.lt-pl-panel-meta {\r\n	margin-top: 8px;\r\n	font-size: 22px;\r\n	color: var(--text2);\r\n}\r\n.lt-pl-panel-text {\r\n	font-size: 24px;\r\n	line-height: 1.45;\r\n	white-space: pre-wrap;\r\n	word-wrap: break-word;\r\n}\r\n.lt-pl-panel-text.lt-dim {\r\n	color: var(--text2);\r\n}\r\n.lt-pl-panel-wait {\r\n	display: flex;\r\n	justify-content: center;\r\n	padding: 24px;\r\n}\r\n.lt-pl-cm {\r\n	display: flex;\r\n	gap: 18px;\r\n}\r\n.lt-pl-cm-pic {\r\n	width: 54px;\r\n	height: 54px;\r\n	border-radius: 50%;\r\n	flex: none;\r\n	object-fit: cover;\r\n	background: var(--accent-dim);\r\n	display: flex;\r\n	align-items: center;\r\n	justify-content: center;\r\n	font-weight: 800;\r\n	font-size: 24px;\r\n}\r\n.lt-pl-cm-body {\r\n	min-width: 0;\r\n	flex: 1;\r\n}\r\n.lt-pl-cm-head {\r\n	font-size: 21px;\r\n	color: var(--text2);\r\n	margin-bottom: 6px;\r\n}\r\n.lt-pl-cm-head b {\r\n	color: var(--label);\r\n}\r\n.lt-pl-cm-foot {\r\n	display: flex;\r\n	gap: 22px;\r\n	margin-top: 8px;\r\n	font-size: 20px;\r\n	color: var(--text2);\r\n}\r\n.lt-pl-cm-foot .lt-icon {\r\n	width: 20px;\r\n	height: 20px;\r\n	display: inline-block;\r\n	vertical-align: -3px;\r\n}\r\n.lt-pl-paneled .lt-pl-cc {\r\n	right: 760px;\r\n}\r\n.lt-pl-cc {\r\n	position: absolute;\r\n	left: 0;\r\n	right: 0;\r\n	bottom: 80px;\r\n	display: flex;\r\n	justify-content: center;\r\n	pointer-events: none;\r\n	z-index: 3;\r\n	transition: bottom 0.25s;\r\n}\r\n.lt-pl-cc span {\r\n	max-width: 80%;\r\n	padding: 6px 18px;\r\n	border-radius: 10px;\r\n	background: rgba(0, 0, 0, 0.78);\r\n	color: #fff;\r\n	font-size: calc(44px * var(--cc-s, 1));\r\n	line-height: 1.3;\r\n	text-align: center;\r\n	white-space: pre-line;\r\n}\r\n/* Loltube draws the subtitles: YouTube's own stay out of sight. */\r\nhtml.lt-own-cc [data-lt-show] {\r\n	opacity: 0 !important;\r\n}\r\n.lt-pl-on .lt-pl-chip,\r\n.lt-pl-panel,\r\n.lt-pl-edit {\r\n	pointer-events: auto;\r\n}\r\n\r\n/* ── Preview box: the video plays in it (YouTube's picture is scaled into the frame) ── */\r\n.lt-pvbox {\r\n	position: absolute;\r\n	z-index: 4;\r\n	pointer-events: none;\r\n	animation: lt-pv-in 0.28s ease-out;\r\n}\r\n@keyframes lt-pv-in {\r\n	from {\r\n		opacity: 0;\r\n		transform: scale(0.94);\r\n	}\r\n}\r\n.lt-pvbox-frame {\r\n	border-radius: 18px;\r\n	background: #000;\r\n	box-shadow: 0 0 0 3px var(--accent), 0 24px 70px rgba(0, 0, 0, 0.7);\r\n	display: flex;\r\n	align-items: center;\r\n	justify-content: center;\r\n}\r\n/* Selected (Down from its row): OK opens it full screen. */\r\n.lt-pvbox.lt-focus .lt-pvbox-frame {\r\n	box-shadow: 0 0 0 6px #fff, 0 0 0 10px var(--accent), 0 0 60px var(--accent), 0 24px 70px rgba(0, 0, 0, 0.7);\r\n}\r\n.lt-pvbox.lt-focus .lt-pvbox-info {\r\n	border-color: var(--accent);\r\n	background: rgba(24, 20, 16, 0.96);\r\n}\r\n.lt-pvbox-info {\r\n	margin-top: 12px;\r\n	padding: 14px 20px 16px;\r\n	border-radius: 16px;\r\n	background: rgba(12, 11, 10, 0.92);\r\n	border: 1px solid var(--hairline);\r\n}\r\n.lt-pvbox-title {\r\n	font-size: 30px;\r\n	font-weight: 800;\r\n	white-space: nowrap;\r\n	overflow: hidden;\r\n	text-overflow: ellipsis;\r\n}\r\n.lt-pvbox-meta {\r\n	display: flex;\r\n	justify-content: space-between;\r\n	gap: 20px;\r\n	margin-top: 6px;\r\n	font-size: 21px;\r\n	color: var(--text2);\r\n	white-space: nowrap;\r\n}\r\n.lt-pvbox-meta span:first-child {\r\n	overflow: hidden;\r\n	text-overflow: ellipsis;\r\n}\r\n.lt-pvbox-left {\r\n	color: var(--accent);\r\n	font-weight: 700;\r\n	flex: none;\r\n}\r\n.lt-pvbox-bar {\r\n	height: 5px;\r\n	margin-top: 10px;\r\n	border-radius: 3px;\r\n	background: rgba(255, 255, 255, 0.14);\r\n	overflow: hidden;\r\n}\r\n.lt-pvbox-bar div {\r\n	height: 100%;\r\n	width: 0;\r\n	background: var(--accent);\r\n	transition: width 0.3s linear;\r\n}\r\n";

  // userscript/src/main.js
  function spoofViewport() {
    const mode2 = nativeSettings.viewport;
    if (!mode2 || mode2 === "device") return;
    const content = "width=" + (mode2 === "4k" ? 3840 : 1920);
    const apply = () => {
      const parent = document.head || document.documentElement;
      if (!parent) return;
      let m = document.querySelector('meta[name="viewport"]');
      if (!m) {
        m = document.createElement("meta");
        m.setAttribute("name", "viewport");
        parent.appendChild(m);
      }
      if (m.getAttribute("content") !== content) m.setAttribute("content", content);
    };
    const watch = () => {
      apply();
      const obs = new MutationObserver(apply);
      obs.observe(document.documentElement, { childList: true, subtree: true });
      setTimeout(() => obs.disconnect(), 2e4);
    };
    document.addEventListener("DOMContentLoaded", apply);
    if (document.documentElement) watch();
    else {
      const t = setInterval(() => {
        if (!document.documentElement) return;
        clearInterval(t);
        watch();
      }, 5);
    }
  }
  function safely(name, fn) {
    try {
      fn();
    } catch (e) {
      console.error("[Loltube] " + name + " failed", e);
      const api = window.__loltube;
      if (api) (api.errors = api.errors || []).push(name + ": " + String(e && e.message || e));
    }
  }
  (function loltube() {
    if (window.__loltube) return;
    if (!/(^|\.)youtube\.com$/.test(location.hostname) && !window.__LOLTUBE_TEST__) return;
    const api = window.__loltube = { version: "1.0.25", started: false, auth: { signedIn, signOut }, playableFormats };
    safely("viewport", spoofViewport);
    safely("hooks", installHooks);
    safely("auth", installAuthHeader);
    safely("adblock", initAdblock);
    safely("guide", initGuide);
    safely("dearrow", initDeArrow);
    safely("videoinfo", initVideoInfo);
    api.onBack = () => api.started ? nativeBack() : false;
    function start() {
      if (api.started || !document.body) return;
      api.started = true;
      try {
        addStyle(loltube_default);
        const app2 = startApp();
        initSponsorBlock();
        initPlayer();
        api.app = app2;
        send("ready", { version: "1.0.25" });
      } catch (e) {
        console.error("[Loltube] failed to start", e);
        (api.errors = api.errors || []).push("start: " + String(e && e.message || e));
        send("ready", { version: "1.0.25", error: String(e && e.message) });
      }
    }
    if (document.body) start();
    else {
      document.addEventListener("DOMContentLoaded", start);
      const t = setInterval(() => {
        if (document.body) {
          clearInterval(t);
          start();
        }
      }, 100);
    }
  })();
})();
