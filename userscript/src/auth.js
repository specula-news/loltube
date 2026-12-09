// Loltube's own YouTube sign-in.
//
// YouTube's TV screens underneath keep their own idea of who is watching, and on many devices
// picking your account there doesn't work ("You are in guest mode"). So Loltube signs in by
// itself, the way YouTube's TV app does it: a code you enter at youtube.com/activate on your
// phone or computer. The token stays on this device and goes with the requests to YouTube's
// servers (Loltube's and the player's), so the app is signed in whatever YouTube's screens think.

import { keptGet, keptSet } from './platform.js';

const KEY = 'loltube-auth';
const SCOPE = 'http://gdata.youtube.com https://www.googleapis.com/auth/youtube-paid-content';
// YouTube's TV app identifies itself with these (they are in its own script, read from there
// first); the fallback is for builds where Loltube can't find them.
const FALLBACK_CLIENT = { id: '861556708454-d6dlm3lh05idd8npek18k6be8ba3oc68.apps.googleusercontent.com', secret: 'SboVhoG9s0rNafixCSGGKXAT' };
const AUTH_URL = /^(https:\/\/(www|m)\.youtube\.com)?\/(youtubei\/v1\/|api\/stats\/)/;

let state = load(); // { access, refresh, expires, account: { name, handle, photo } }
let client = null;
let refreshing = null;
let refreshTimer = null;
const listeners = [];

function parse(raw) {
	try {
		const s = JSON.parse(raw || 'null');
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
		/* storage blocked */
	}
	const page = parse(raw);
	if (page) {
		if (!keptGet(KEY)) keptSet(KEY, raw); // signed in before the app kept a copy
		return page;
	}
	// The page lost it (app killed before it was written, or YouTube cleared its storage): the app's copy.
	const app = parse(keptGet(KEY));
	if (app) {
		try {
			window.localStorage.setItem(KEY, JSON.stringify(app));
		} catch (e) {
			/* fine: the app keeps it */
		}
	}
	return app;
}

function save() {
	const raw = state ? JSON.stringify(state) : null;
	try {
		if (raw) window.localStorage.setItem(KEY, raw);
		else window.localStorage.removeItem(KEY);
	} catch (e) {
		/* storage blocked: the app's copy below still keeps it */
	}
	keptSet(KEY, raw);
	for (const fn of listeners.slice()) {
		try {
			fn(state);
		} catch (e) {
			/* a listener failing doesn't matter here */
		}
	}
}

export function signedIn() {
	return !!(state && state.refresh);
}

export function account() {
	return (state && state.account) || null;
}

export function onChange(fn) {
	listeners.push(fn);
	return () => {
		const i = listeners.indexOf(fn);
		if (i >= 0) listeners.splice(i, 1);
	};
}

/** The token to send now (null when signed out or while it is being renewed). */
function token() {
	if (!state || !state.access) return null;
	if (state.expires && Date.now() > state.expires - 5000) {
		renew();
		return null;
	}
	return state.access;
}

/** The token now, renewed first when it is (nearly) out of date. null = not signed in, or renewing failed. */
export async function freshToken() {
	if (!state || !state.refresh) return null;
	if (!state.expires || Date.now() > state.expires - 60000) await renew();
	return state && state.access && Date.now() < (state.expires || 0) ? state.access : null;
}

// ── Requests to YouTube carry the token ────────────────────────────────────────────
function wantsToken(url) {
	if (typeof url !== 'string') url = url && url.url ? url.url : String(url || '');
	return AUTH_URL.test(url);
}

/** Must run before YouTube's scripts (document start), so the player's own requests get it too. */
export function installAuthHeader() {
	const XHR = window.XMLHttpRequest && window.XMLHttpRequest.prototype;
	if (XHR && !XHR.__ltAuth) {
		XHR.__ltAuth = true;
		const open = XHR.open;
		const setHeader = XHR.setRequestHeader;
		const send = XHR.send;
		XHR.open = function (method, url) {
			this.__ltUrl = url;
			this.__ltHasAuth = false;
			return open.apply(this, arguments);
		};
		XHR.setRequestHeader = function (name) {
			if (/^authorization$/i.test(name)) this.__ltHasAuth = true;
			return setHeader.apply(this, arguments);
		};
		XHR.send = function () {
			if (!this.__ltHasAuth && wantsToken(this.__ltUrl)) {
				const t = token();
				if (t) {
					try {
						setHeader.call(this, 'Authorization', 'Bearer ' + t);
					} catch (e) {
						/* already sent */
					}
				}
			}
			return send.apply(this, arguments);
		};
	}
	if (typeof window.fetch === 'function' && !window.fetch.__ltAuth) {
		const orig = window.fetch;
		const wrapped = function (input, init) {
			try {
				const url = typeof input === 'string' ? input : input && input.url;
				// ltNoAuth: a call as another YouTube client (the web one), which the TV sign-in doesn't fit.
				const t = !(init && init.ltNoAuth) && wantsToken(url) ? token() : null;
				if (t) {
					const headers = new Headers((init && init.headers) || (input && typeof input !== 'string' && input.headers) || undefined);
					if (!headers.has('Authorization')) {
						headers.set('Authorization', 'Bearer ' + t);
						init = Object.assign({}, init || {}, { headers });
					}
				}
			} catch (e) {
				/* leave the request as it was */
			}
			return orig.call(this, input, init);
		};
		wrapped.__ltAuth = true;
		window.fetch = wrapped;
	}
	if (state) schedule();
}

// ── Talking to YouTube's sign-in server ─────────────────────────────────────────────
async function clientInfo() {
	if (client) return client;
	try {
		const s = document.getElementById('base-js') || Array.prototype.find.call(document.scripts, (x) => /kabuki|\/base\.js|_app/.test(x.src || ''));
		if (s && s.src) {
			const text = await (await fetch(s.src)).text();
			const m = /clientId:"([^"]+)",[^"]*?:"([^"]+)"/.exec(text);
			if (m) client = { id: m[1], secret: m[2] };
		}
	} catch (e) {
		/* use the fallback */
	}
	if (!client) client = FALLBACK_CLIENT;
	return client;
}

async function post(path, body) {
	const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'omit' });
	let data = null;
	try {
		data = await r.json();
	} catch (e) {
		data = null;
	}
	if (!data) throw new Error('YouTube answered ' + r.status);
	return data;
}

function deviceId() {
	let id = null;
	try {
		id = window.localStorage.getItem('loltube-device');
		if (!id) {
			id = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
				const r = (Math.random() * 16) | 0;
				return (c === 'x' ? r : (r & 3) | 8).toString(16);
			});
			window.localStorage.setItem('loltube-device', id);
		}
	} catch (e) {
		id = String(Date.now());
	}
	return id;
}

/**
 * Starts a sign-in. Returns { code, url, expiresAt, cancel() } and calls
 * on.done(account) / on.fail(message) / on.expired() later.
 */
export async function startSignIn(on) {
	const c = await clientInfo();
	const d = await post('/o/oauth2/device/code', { client_id: c.id, scope: SCOPE, device_id: deviceId(), device_model: 'ytlr::' });
	if (!d.device_code || !d.user_code) throw new Error(d.error_description || d.error || 'No sign-in code');
	let stopped = false;
	let interval = Math.max(2, Number(d.interval) || 5) * 1000;
	const expiresAt = Date.now() + (Number(d.expires_in) || 1800) * 1000;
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
			t = await post('/o/oauth2/token', { client_id: c.id, client_secret: c.secret, code: d.device_code, grant_type: 'http://oauth.net/grant_type/device/1.0' });
		} catch (e) {
			t = { error: 'network' };
		}
		if (stopped) return;
		if (t.access_token) {
			stopped = true;
			state = { access: t.access_token, refresh: t.refresh_token, expires: Date.now() + (Number(t.expires_in) || 3600) * 1000, account: null };
			save();
			schedule();
			if (on.done) on.done();
			return;
		}
		if (t.error === 'slow_down') interval += 3000;
		else if (t.error === 'access_denied') {
			stopped = true;
			if (on.fail) on.fail('You said no on your phone. Start again to sign in.');
			return;
		} else if (t.error === 'expired_token') {
			stopped = true;
			if (on.expired) on.expired();
			return;
		}
		timer = setTimeout(poll, interval);
	};
	timer = setTimeout(poll, interval);
	return {
		code: d.user_code,
		url: d.verification_url || 'https://www.youtube.com/activate',
		expiresAt,
		cancel() {
			stopped = true;
			clearTimeout(timer);
		},
	};
}

/** Gets a new token with the stored refresh token (tokens last about an hour). */
export function renew() {
	if (refreshing) return refreshing;
	if (!state || !state.refresh) return Promise.resolve(false);
	refreshing = (async () => {
		try {
			const c = await clientInfo();
			const t = await post('/o/oauth2/token', { client_id: c.id, client_secret: c.secret, refresh_token: state.refresh, grant_type: 'refresh_token' });
			if (t.access_token) {
				state.access = t.access_token;
				state.expires = Date.now() + (Number(t.expires_in) || 3600) * 1000;
				save();
				schedule();
				return true;
			}
			if (t.error === 'invalid_grant' || t.error === 'unauthorized_client') {
				// Signed out elsewhere (or the access was removed in the Google account).
				state = null;
				save();
			}
			return false;
		} catch (e) {
			schedule(60000);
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
	const wait = ms || Math.max(10000, (state.expires || 0) - Date.now() - 5 * 60000);
	refreshTimer = setTimeout(() => renew(), wait);
}

/** Resolves once a usable token is there (or it's clear there won't be one). */
export function ready() {
	if (!state) return Promise.resolve(false);
	if (state.expires && Date.now() < state.expires - 30000) return Promise.resolve(true);
	return Promise.race([renew(), new Promise((r) => setTimeout(() => r(false), 8000))]);
}

export function setAccount(a) {
	if (!state) return;
	state.account = a;
	save();
}

export function signOut() {
	const old = state;
	state = null;
	clearTimeout(refreshTimer);
	save();
	if (old && old.refresh) fetch('/o/oauth2/revoke?token=' + encodeURIComponent(old.refresh), { method: 'POST', credentials: 'omit' }).catch(() => {});
}

/** Name, @handle and picture from InnerTube's account/accounts_list answer. */
export function accountFrom(resp) {
	let found = null;
	const text = (t) => (!t ? '' : typeof t === 'string' ? t : t.simpleText || (Array.isArray(t.runs) ? t.runs.map((r) => r.text || '').join('') : ''));
	(function walk(n, depth) {
		if (found || !n || typeof n !== 'object' || depth > 14) return;
		if (n.accountName && (n.isSelected !== false || !found)) {
			const thumbs = (n.accountPhoto && n.accountPhoto.thumbnails) || [];
			found = { name: text(n.accountName), handle: text(n.channelHandle) || text(n.accountByline), photo: thumbs.length ? thumbs[thumbs.length - 1].url : null };
			return;
		}
		for (const k in n) if (n[k] && typeof n[k] === 'object') walk(n[k], depth + 1);
	})(resp, 0);
	if (found && found.photo && found.photo.indexOf('//') === 0) found.photo = 'https:' + found.photo;
	return found;
}
