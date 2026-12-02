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
  try { r.loltubeError = (document.querySelector('.lt-status, .lt-error, [class*="lt-err"]') || {}).textContent || null; } catch (e) {}
  try { r.bodyText = document.body.innerText.slice(0, 400); } catch (e) {}
  return JSON.stringify(r);
})()
"""


def main():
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
    ws.send(json.dumps({"id": 1, "method": "Runtime.evaluate", "params": {"expression": PROBE, "awaitPromise": True, "returnByValue": True}}))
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
