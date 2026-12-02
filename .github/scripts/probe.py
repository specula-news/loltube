#!/usr/bin/env python3
"""Looks inside the YouTube page running in Loltube's WebView (Chrome DevTools protocol on
localhost:9222) and prints what it finds as JSON: YouTube's internal services, whether
Loltube started, and any error it shows. Used by the device test to check real YouTube."""
import json
import sys
import time
import urllib.request

import websocket  # websocket-client

PROBE = r"""
(async () => {
  const r = { url: location.href, ua: navigator.userAgent, loltube: !!window.__loltube };
  const describe = (o) => {
    if (o === null || o === undefined) return String(o);
    const t = typeof o;
    if (t !== 'object' && t !== 'function') return t + ':' + String(o).slice(0, 80);
    const names = (x) => { try { return Object.getOwnPropertyNames(x).slice(0, 80); } catch (e) { return ['?' + e]; } };
    const chain = [];
    let p = Object.getPrototypeOf(o);
    for (let i = 0; p && p !== Object.prototype && p !== Function.prototype && i < 4; i++) { chain.push(names(p)); p = Object.getPrototypeOf(p); }
    return { type: t, ctor: o.constructor && o.constructor.name, then: typeof o.then === 'function', own: names(o), protos: chain };
  };
  const y = window._yttv;
  r.yttvKeys = y ? Object.keys(y).slice(0, 50) : null;
  const holder = y && Object.values(y).find((a) => a && a.mappings);
  r.holderKeys = holder ? Object.keys(holder).slice(0, 50) : null;
  const m = holder && holder.mappings;
  r.mappings = describe(m);
  try {
    for (const k of Object.getOwnPropertyNames(m || {})) {
      const v = m[k];
      if (v instanceof Map) r['mapKeys_' + k] = [...v.keys()].map((x) => (typeof x === 'string' ? x : (x && (x.name || x.toString().slice(0, 40))) || String(x))).slice(0, 400);
    }
  } catch (e) { r.mapKeysErr = String(e); }
  const get = async (name) => {
    try {
      let v = m.get(name);
      const out = { value: describe(v) };
      if (v && typeof v.then === 'function') {
        v = await Promise.race([v, new Promise((res) => setTimeout(() => res('timeout'), 5000))]);
        out.resolved = describe(v);
      }
      return out;
    } catch (e) { return { error: String(e) }; }
  };
  for (const n of ['KabukiInnerTubeClient', 'CurrentIdentityService', 'InnerTubeClient', 'NetworkService', 'PlayerService']) r['svc_' + n] = await get(n);
  try { r.ytcfg = !!(window.ytcfg && window.ytcfg.get); r.apiKey = window.ytcfg && window.ytcfg.get && !!window.ytcfg.get('INNERTUBE_API_KEY'); r.ctx = window.ytcfg && window.ytcfg.get && JSON.stringify(window.ytcfg.get('INNERTUBE_CONTEXT')).slice(0, 300); } catch (e) { r.ytcfgErr = String(e); }
  try { r.ytcfgDataKeys = window.ytcfg && window.ytcfg.data_ ? Object.keys(window.ytcfg.data_).slice(0, 120) : null; } catch (e) {}
  // YouTube's own answers (home, search, menu), to check Loltube's reading of them.
  const unwrap = (v) => (v && typeof v === 'object' && typeof v.fetch !== 'function' && typeof v.get !== 'function' && 'value' in v && 'type' in v ? v.value : v);
  let client = null;
  let idSvc = null;
  try { const raw = m.get('KabukiInnerTubeClient'); r.clientEntryType = raw && raw.type; client = unwrap(raw); r.client = describe(client); } catch (e) { r.clientErr = String(e); }
  try { idSvc = unwrap(m.get('CurrentIdentityService')); r.identityService = describe(idSvc); } catch (e) {}
  const cut = (o) => { const s = JSON.stringify(o); return s && s.length > 300000 ? { truncated: s.length, head: s.slice(0, 300000) } : o; };
  const viaClient = (path, payload) => new Promise((res) => {
    const timer = setTimeout(() => res({ timeout: true }), 15000);
    const go = (identity) => {
      try {
        const req = { path };
        if (payload) req.payload = payload;
        if (identity) req.identity = identity;
        client.fetch(req).subscribe((x) => { clearTimeout(timer); res(x); }, (e) => { clearTimeout(timer); res({ error: String((e && e.message) || e) }); });
      } catch (e) { clearTimeout(timer); res({ error: String(e) }); }
    };
    try { const p = idSvc && idSvc.get && idSvc.get(); if (p && p.then) p.then(go, () => go(null)); else go(null); } catch (e) { go(null); }
  });
  if (client && typeof client.fetch === 'function') {
    r.homeViaClient = cut(await viaClient('/youtubei/v1/browse', { browseId: 'FEwhat_to_watch' }));
    r.searchViaClient = cut(await viaClient('/youtubei/v1/search', { query: 'music' }));
    r.guideViaClient = cut(await viaClient('/youtubei/v1/guide'));
  }
  try {
    const c = (k) => window.ytcfg.get(k);
    const resp = await fetch('/youtubei/v1/browse?prettyPrint=false&key=' + c('INNERTUBE_API_KEY'), { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Youtube-Client-Name': String(c('INNERTUBE_CONTEXT_CLIENT_NAME')), 'X-Youtube-Client-Version': String(c('INNERTUBE_CONTEXT_CLIENT_VERSION')) }, body: JSON.stringify({ context: c('INNERTUBE_CONTEXT'), browseId: 'FEwhat_to_watch' }) });
    r.homeDirectStatus = resp.status;
    r.homeDirect = cut(await resp.json());
  } catch (e) { r.homeDirectErr = String(e); }
  try { r.loggedIn = window.ytcfg.get('LOGGED_IN'); } catch (e) {}
  r.loltubeHomeVisible = !!document.querySelector('.lt-app.lt-visible');
  r.ltStartedOk = !!(window.__loltube && window.__loltube.started);
  r.ltErrors = (window.__loltube && window.__loltube.errors) || [];
  try { r.loltubeError = (document.querySelector('.lt-status, .lt-error, [class*="lt-err"]') || {}).textContent || null; } catch (e) {}
  try { r.bodyText = document.body.innerText.slice(0, 400); } catch (e) {}
  try { r.dom = (() => {
    const out = [];
    const walk = (el, depth) => {
      if (out.length >= 700 || !el || el.id === 'loltube-stage') return;
      let cs;
      try { cs = getComputedStyle(el); } catch (e) { return; }
      if (cs.display === 'none') return;
      const r = el.getBoundingClientRect();
      const visible = r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.opacity !== '0';
      let text = '';
      for (const n of el.childNodes) if (n.nodeType === 3) text += n.textContent;
      text = text.trim().slice(0, 80);
      if (visible && (text || el.tagName === 'IMG' || el.tagName === 'CANVAS' || el.tagName === 'VIDEO' || el.getAttribute('tabindex') !== null || el.getAttribute('role') || el.tagName.indexOf('-') > 0)) {
        out.push([depth, el.tagName.toLowerCase(), (el.id || ''), (typeof el.className === 'string' ? el.className : '').slice(0, 60),
          el.getAttribute('role') || '', el.getAttribute('tabindex') || '', (el.getAttribute('aria-label') || '').slice(0, 60), text,
          el.tagName === 'IMG' ? (el.currentSrc || el.src || '').slice(0, 60) : '', [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)].join(','),
          (document.activeElement === el ? 'FOCUS' : '')]);
      }
      for (const c of el.children) walk(c, depth + 1);
    };
    walk(document.body, 0);
    return out;
  })(); } catch (e) { r.domErr = String(e); }
  return JSON.stringify(r);
})()
"""


PLAYBACK = r"""
(async () => {
  const snap = () => {
    const v = document.querySelector('video');
    if (!v) return null;
    return { paused: v.paused, time: v.currentTime, readyState: v.readyState, network: v.networkState,
      error: v.error ? { code: v.error.code, message: v.error.message } : null,
      size: v.videoWidth + 'x' + v.videoHeight, src: (v.currentSrc || '').slice(0, 30) };
  };
  const r = { url: location.href, ua: navigator.userAgent, first: snap() };
  await new Promise((res) => setTimeout(res, 10000));
  r.second = snap();
  r.playing = !!(r.first && r.second && r.second.time > r.first.time + 1);
  try {
    const p = document.querySelector('.html5-video-player');
    if (p && p.getPlayerState) r.playerState = p.getPlayerState();
    if (p && p.getVideoData) { const d = p.getVideoData(); r.videoData = { id: d.video_id, title: d.title, errorCode: d.errorCode }; }
  } catch (e) { r.playerErr = String(e); }
  try {
    r.mse = {
      vp9: MediaSource.isTypeSupported('video/webm; codecs="vp9"'),
      vp9_4k: MediaSource.isTypeSupported('video/webm; codecs="vp9"; width=3840; height=2160; framerate=60'),
      h264: MediaSource.isTypeSupported('video/mp4; codecs="avc1.4d401f"'),
      av1: MediaSource.isTypeSupported('video/mp4; codecs="av01.0.08M.08"'),
      opus: MediaSource.isTypeSupported('audio/webm; codecs="opus"'),
      aac: MediaSource.isTypeSupported('audio/mp4; codecs="mp4a.40.2"'),
    };
  } catch (e) { r.mseErr = String(e); }
  r.loltubeHomeVisible = !!document.querySelector('.lt-app.lt-visible');
  r.ltStartedOk = !!(window.__loltube && window.__loltube.started);
  r.ltErrors = (window.__loltube && window.__loltube.errors) || [];
  r.ltOwn = document.documentElement.classList.contains('lt-own');
  r.ltPressLog = (window.__ltPressLog || []).slice(-30);
  try { r.ltCommands = window.__ltCommands ? window.__ltCommands('player') : null; } catch (e) { r.ltCommands = String(e); }
  r.ltPlayer = !!document.querySelector('.lt-player.lt-visible');
  r.ltStarted = !!document.querySelector('.lt-player.lt-pl-started');
  r.ltScreen = !!document.querySelector('.lt-screen.lt-visible');
  try { r.ltScreenText = (document.querySelector('.lt-screen') || {}).innerText || ''; } catch (e) {}
  try { r.ltRead = window.__ltReadYouTube ? window.__ltReadYouTube('player') : 'n/a'; } catch (e) { r.ltRead = String(e); }
  try { r.bodyText = document.body.innerText.slice(0, 700); } catch (e) {}
  try { r.dom = (() => {
    const out = [];
    const walk = (el, depth) => {
      if (out.length >= 700 || !el || el.id === 'loltube-stage') return;
      let cs;
      try { cs = getComputedStyle(el); } catch (e) { return; }
      if (cs.display === 'none') return;
      const r = el.getBoundingClientRect();
      const visible = r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.opacity !== '0';
      let text = '';
      for (const n of el.childNodes) if (n.nodeType === 3) text += n.textContent;
      text = text.trim().slice(0, 80);
      if (visible && (text || el.tagName === 'IMG' || el.tagName === 'CANVAS' || el.tagName === 'VIDEO' || el.getAttribute('tabindex') !== null || el.getAttribute('role') || el.tagName.indexOf('-') > 0)) {
        out.push([depth, el.tagName.toLowerCase(), (el.id || ''), (typeof el.className === 'string' ? el.className : '').slice(0, 60),
          el.getAttribute('role') || '', el.getAttribute('tabindex') || '', (el.getAttribute('aria-label') || '').slice(0, 60), text,
          el.tagName === 'IMG' ? (el.currentSrc || el.src || '').slice(0, 60) : '', [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)].join(','),
          (document.activeElement === el ? 'FOCUS' : '')]);
      }
      for (const c of el.children) walk(c, depth + 1);
    };
    walk(document.body, 0);
    return out;
  })(); } catch (e) { r.domErr = String(e); }
  return JSON.stringify(r);
})()
"""

# Answers YouTube's question through Loltube's own screen (presses Loltube's button, which
# presses YouTube's hidden one), like a person with the remote would.
ANSWER = r"""
(() => {
  const want = [__LABEL__];
  const btns = Array.from(document.querySelectorAll('.lt-screen.lt-visible .lt-screen-buttons .lt-btn'));
  const b = btns.find((x) => want.indexOf(x.textContent.trim()) >= 0);
  if (!b || !b.__ltActivate) return JSON.stringify({ pressed: null, buttons: btns.map((x) => x.textContent.trim()) });
  b.__ltActivate(b);
  return JSON.stringify({ pressed: b.textContent.trim() });
})()
"""


def main():
    if "--answer" in sys.argv:
        i = sys.argv.index("--answer")
        label = sys.argv[i + 1] if len(sys.argv) > i + 1 else "Watch as guest"
        expression = ANSWER.replace("__LABEL__", json.dumps(label))
    else:
        expression = PLAYBACK if "--playback" in sys.argv else PROBE
    pages = []
    for _ in range(10):
        try:
            pages = json.load(urllib.request.urlopen("http://127.0.0.1:9222/json", timeout=10))
            break
        except Exception as e:  # DevTools socket not ready yet
            time.sleep(2)
    page = next((p for p in pages if "youtube.com" in p.get("url", "")), pages[0] if pages else None)
    if not page:
        print(json.dumps({"error": "no page", "pages": pages}))
        return
    ws = websocket.create_connection(page["webSocketDebuggerUrl"], timeout=30, suppress_origin=True)
    ws.send(json.dumps({"id": 1, "method": "Runtime.evaluate", "params": {"expression": expression, "awaitPromise": True, "returnByValue": True}}))
    while True:
        msg = json.loads(ws.recv())
        if msg.get("id") == 1:
            break
    ws.close()
    value = msg.get("result", {}).get("result", {}).get("value")
    try:
        print(json.dumps(json.loads(value), indent=1))
    except Exception:
        print(json.dumps(msg, indent=1))


if __name__ == "__main__":
    sys.exit(main())
