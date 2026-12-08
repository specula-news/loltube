// Where Loltube runs and what the TV around it can do.
//
//  • Android TV app: the app adds `window.LoltubeAndroid` (a Java bridge). Calls are asynchronous:
//      LoltubeAndroid.call(id, method, argsJson)
//    and the app answers with
//      window.__loltubeBridge.resolve(id, ok, resultJson)
//    It also sends events (download progress and the like) with
//      window.__loltubeBridge.event(name, dataJson)
//  • Samsung TV (TizenBrew): no bridge; plain fetch() works there.
//  • A normal browser (development / tests): no bridge either.

const native = window.LoltubeAndroid;
let seq = 0;
const pending = {};
const eventListeners = {};

export const isAndroid = !!(native && typeof native.call === 'function');
export const isTizen = !isAndroid && typeof window.tizen !== 'undefined';
export const platformName = isAndroid ? 'Android TV' : isTizen ? 'Samsung TV' : 'Browser';

/** Settings the Android app put in the page before Loltube started (user agent, 4K mode…). */
export const nativeSettings = window.__LOLTUBE_NATIVE__ || {};

// The app's own storage (Android SharedPreferences, written to disk at once). The page's localStorage
// can be lost: the TV kills the app before the WebView writes it to disk, or YouTube's own script
// clears it (guest mode, its sign-out). Sign-in and settings are kept in both places, and read back
// from the app when the page's copy is gone.
const keeps = !!(native && typeof native.kept === 'function' && typeof native.keep === 'function');

/** A value kept by the app (null when there is none, or outside the Android app). */
export function keptGet(key) {
	if (!keeps) return null;
	try {
		const v = native.kept(String(key));
		return v === undefined ? null : v;
	} catch (e) {
		return null;
	}
}

/** Keeps a value in the app (null removes it). Does nothing outside the Android app. */
export function keptSet(key, value) {
	if (!keeps) return;
	try {
		native.keep(String(key), value == null ? null : String(value));
	} catch (e) {
		/* the app is too old for this: the page's own storage still has it */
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
		else p.reject(new Error((value && value.message) || String(value || 'failed')));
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
				console.warn('[Loltube] bridge event listener failed', e);
			}
		}
	},
};

/** Calls a method in the Android app. Rejects when there is no app around (TizenBrew / browser). */
export function call(method, args, timeoutMs) {
	if (!isAndroid) return Promise.reject(new Error('Only available in the Android TV app'));
	return new Promise((resolve, reject) => {
		const id = ++seq;
		const timer = setTimeout(() => {
			if (pending[id]) {
				delete pending[id];
				reject(new Error('The app did not answer'));
			}
		}, timeoutMs || 30000);
		pending[id] = { resolve, reject, timer };
		try {
			native.call(id, method, JSON.stringify(args || {}));
		} catch (e) {
			clearTimeout(timer);
			delete pending[id];
			reject(e);
		}
	});
}

/** Fire-and-forget call (no answer expected). */
export function send(method, args) {
	if (!isAndroid) return;
	call(method, args, 120000).catch(() => {});
}

export function onEvent(name, fn) {
	(eventListeners[name] = eventListeners[name] || []).push(fn);
	return () => {
		const list = eventListeners[name] || [];
		const i = list.indexOf(fn);
		if (i >= 0) list.splice(i, 1);
	};
}

/**
 * GET a URL and return { status, body } as text.
 * YouTube's content security policy blocks requests to other sites (SponsorBlock, DeArrow, GitHub)
 * from inside the page, so on Android the app makes them for us.
 */
export function httpGet(url) {
	if (isAndroid) return call('http', { url }, 20000);
	return fetch(url, { credentials: 'omit' }).then((res) => res.text().then((body) => ({ status: res.status, body })));
}

export function httpJson(url) {
	return httpGet(url).then((r) => {
		if (!r || r.status < 200 || r.status >= 300) throw new Error('HTTP ' + (r ? r.status : '?'));
		return JSON.parse(r.body);
	});
}

/** Leaves the app (Android: closes Loltube, Tizen: closes the TizenBrew app). */
export function exitApp() {
	if (isAndroid) return send('exit');
	try {
		window.tizen.application.getCurrentApplication().exit();
	} catch (e) {
		try {
			window.close();
		} catch (e2) {
			/* nothing else to try */
		}
	}
}

/**
 * A real remote key (ok, up, down, left, right) for YouTube's hidden screens. Android only: the
 * app types it into the page like the remote does. Returns false when it can't.
 */
export function nativeKey(name) {
	if (!isAndroid || !nativeSettings.keys) return false;
	send('key', { key: name });
	return true;
}

/** Keeps the TV from going to its screensaver while a video plays. */
export function keepScreenOn(on) {
	send('keepScreenOn', { on: !!on });
}
