// Small window into the YouTube TV app's own machinery (the same parts TizenTube uses):
//  • window._yttv … instance.resolveCommand(cmd) runs any YouTube command (play a video, open a page)
//  • window._yttv … mappings.get('KabukiInnerTubeClient') talks to YouTube's servers as the signed-in user
import { signedIn as ownSignedIn, freshToken } from './auth.js';

function yttv() {
	return window._yttv || null;
}

export function app() {
	const y = yttv();
	if (!y) return null;
	for (const key in y) {
		const v = y[key];
		if (v && v.instance && typeof v.instance.resolveCommand === 'function') return v.instance;
	}
	return null;
}

export function mappings() {
	const y = yttv();
	if (!y) return null;
	for (const key in y) {
		const v = y[key];
		if (v && v.mappings && typeof v.mappings.get === 'function') return v.mappings;
	}
	return null;
}

export function isReady() {
	const m = mappings();
	return !!(app() && m && safeGet(m, 'KabukiInnerTubeClient'));
}

function safeGet(m, name) {
	try {
		return unwrap(m.get(name));
	} catch (e) {
		return null;
	}
}

/** Newer YouTube TV builds keep { type, value } entries in their service registry. */
function unwrap(v) {
	if (v && typeof v === 'object' && typeof v.fetch !== 'function' && typeof v.get !== 'function' && 'value' in v && 'type' in v) return v.value;
	return v;
}

/**
 * true when Loltube's own sign-in has an account, else true / false when YouTube says whether
 * someone is signed in, null while it is unknown.
 */
export function signedIn() {
	if (ownSignedIn()) return true;
	const v = cfg('LOGGED_IN');
	return typeof v === 'boolean' ? v : null;
}

/** Waits until the YouTube app has started (or gives up after timeoutMs). */
export function whenReady(timeoutMs) {
	return new Promise((resolve) => {
		const start = Date.now();
		(function poll() {
			if (isReady()) return resolve(true);
			if (Date.now() - start > (timeoutMs || 30000)) return resolve(false);
			setTimeout(poll, 250);
		})();
	});
}

/** Runs a YouTube command, e.g. a tile's onSelectCommand (plays the video). */
export function resolve(cmd) {
	const a = app();
	if (!a || !cmd) return false;
	try {
		a.resolveCommand(cmd);
		return true;
	} catch (e) {
		console.warn('[Loltube] resolveCommand failed', e);
		return false;
	}
}

/**
 * Lets Loltube answer its own commands: YouTube's menus can carry
 * { signalAction: { customAction: { action: 'LOLTUBE_…' } } } and Loltube handles them.
 */
export function patchResolveCommand(handler) {
	const a = app();
	if (!a || a.__loltubePatched) return !!(a && a.__loltubePatched);
	const orig = a.resolveCommand;
	a.resolveCommand = function (cmd, extra) {
		const custom = cmd && ((cmd.signalAction && cmd.signalAction.customAction) || cmd.customAction);
		if (custom && typeof custom.action === 'string' && custom.action.indexOf('LOLTUBE_') === 0) {
			try {
				handler(custom.action, custom.parameters);
			} catch (e) {
				console.warn('[Loltube] custom action failed', e);
			}
			return true;
		}
		return orig.call(this, cmd, extra);
	};
	a.__loltubePatched = true;
	return true;
}

/** YouTube's own InnerTube client (signed in as the user); some builds hand it over as a promise. */
async function innerTubeClient() {
	const m = mappings();
	let client = m && safeGet(m, 'KabukiInnerTubeClient');
	if (client && typeof client.fetch !== 'function' && typeof client.then === 'function') {
		try {
			client = await client;
		} catch (e) {
			client = null;
		}
	}
	return client && typeof client.fetch === 'function' ? client : null;
}

/** Calls YouTube's InnerTube API through the app's own client (so it is signed in as the user). */
export function innertube(path, payload, timeoutMs) {
	return innerTubeClient().then((client) => {
		if (!client) return direct(path, payload, timeoutMs);
		const identityService = safeGet(mappings(), 'CurrentIdentityService');

		const send = (identity) =>
			new Promise((res, rej) => {
				const timer = setTimeout(() => rej(new Error('YouTube did not answer')), timeoutMs || 20000);
				const request = { path };
				if (payload) request.payload = payload;
				if (identity) request.identity = identity;
				try {
					client.fetch(request).subscribe(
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

		if (identityService && typeof identityService.get === 'function') {
			let p;
			try {
				p = identityService.get();
			} catch (e) {
				p = null;
			}
			if (p && typeof p.then === 'function') return p.then(send, () => send(null));
		}
		return send(null);
	});
}

function cfg(name) {
	try {
		if (window.ytcfg && typeof window.ytcfg.get === 'function') {
			const v = window.ytcfg.get(name);
			if (v !== undefined) return v;
		}
	} catch (e) {}
	try {
		return window.yt && window.yt.config_ ? window.yt.config_[name] : undefined;
	} catch (e) {
		return undefined;
	}
}

/** Without the app's client: the public InnerTube endpoint with the page's own settings (and cookies). */
function direct(path, payload, timeoutMs, bearer) {
	const context = cfg('INNERTUBE_CONTEXT');
	if (!context) return Promise.reject(new Error('YouTube is not ready yet'));
	const key = cfg('INNERTUBE_API_KEY');
	const url = 'https://www.youtube.com' + path + '?prettyPrint=false' + (key ? '&key=' + encodeURIComponent(key) : '');
	const headers = { 'Content-Type': 'application/json' };
	if (bearer) headers.Authorization = 'Bearer ' + bearer;
	const name = cfg('INNERTUBE_CONTEXT_CLIENT_NAME');
	const version = cfg('INNERTUBE_CONTEXT_CLIENT_VERSION');
	if (name) headers['X-Youtube-Client-Name'] = String(name);
	if (version) headers['X-Youtube-Client-Version'] = String(version);
	const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
	const timer = setTimeout(() => ctrl && ctrl.abort(), timeoutMs || 20000);
	return fetch(url, {
		method: 'POST',
		credentials: bearer ? 'omit' : 'include', // signed in by the token alone, not the TV page's guest cookies
		headers,
		body: JSON.stringify(Object.assign({ context }, payload || {})),
		signal: ctrl ? ctrl.signal : undefined,
	}).then(
		(r) => {
			clearTimeout(timer);
			if (!r.ok) throw new Error('YouTube answered ' + r.status);
			return r.json();
		},
		(e) => {
			clearTimeout(timer);
			throw e;
		}
	);
}

export function browse(browseId, params) {
	const payload = { browseId };
	if (params) payload.params = params;
	return innertube('/youtubei/v1/browse', payload);
}

/**
 * The same browse, sent straight to YouTube with Loltube's own sign-in (the way SmartTube asks), for when the
 * answer through YouTube's TV page comes back as signed out. Rejects when there is no usable sign-in.
 */
export async function browseSignedIn(browseId, params) {
	const bearer = await freshToken();
	if (!bearer) throw new Error('signin-expired');
	const payload = { browseId };
	if (params) payload.params = params;
	return direct('/youtubei/v1/browse', payload, 20000, bearer);
}

/** 'yes' / 'no' when YouTube says whether the answer was for a signed-in viewer, else null. */
export function answeredSignedIn(resp) {
	try {
		for (const s of (resp && resp.responseContext && resp.responseContext.serviceTrackingParams) || []) {
			for (const p of s.params || []) if (p.key === 'logged_in') return p.value === '1' ? 'yes' : 'no';
		}
	} catch (e) {
		/* no such field */
	}
	return null;
}

/** The kinds of things in an answer (for the "couldn't load" card), e.g. "tvSecondaryNavRenderer, gridRenderer". */
export function shapesOf(resp) {
	const out = [];
	(function walk(n, depth) {
		if (!n || typeof n !== 'object' || depth > 9 || out.length >= 6) return;
		if (Array.isArray(n)) {
			for (let i = 0; i < n.length && i < 3; i++) walk(n[i], depth + 1);
			return;
		}
		for (const k in n) {
			if (k === 'responseContext' || k === 'frameworkUpdates') continue;
			if (/(Renderer|ViewModel)$/.test(k) && out.indexOf(k) < 0) out.push(k);
			walk(n[k], depth + 1);
		}
	})(resp && resp.contents ? resp.contents : resp, 0);
	return out.join(', ');
}

export function browseContinuation(token) {
	return innertube('/youtubei/v1/browse', { continuation: token });
}

/** The next part of a page that came from browseSignedIn (asked the same way). */
export async function browseContinuationSignedIn(token) {
	const bearer = await freshToken();
	if (!bearer) throw new Error('signin-expired');
	return direct('/youtubei/v1/browse', { continuation: token }, 20000, bearer);
}

export function search(query) {
	return innertube('/youtubei/v1/search', { query });
}

export function guide() {
	return innertube('/youtubei/v1/guide');
}

/** The page YouTube shows right now, from the address (#/watch?v=…, #/search, #/browse?c=…). */
export function route() {
	const hash = (location.hash || '').replace(/^#/, '');
	const qIndex = hash.indexOf('?');
	const path = (qIndex >= 0 ? hash.slice(0, qIndex) : hash) || '/';
	const query = {};
	if (qIndex >= 0) {
		hash
			.slice(qIndex + 1)
			.split('&')
			.forEach((pair) => {
				const i = pair.indexOf('=');
				const k = decodeURIComponent(i >= 0 ? pair.slice(0, i) : pair);
				if (k) query[k] = decodeURIComponent(i >= 0 ? pair.slice(i + 1) : '');
			});
	}
	let kind = 'other';
	if (path.indexOf('/watch') === 0) kind = 'watch';
	else if (path.indexOf('/search') === 0) kind = 'search';
	else if (path === '/' || path === '') kind = 'home';
	else if (path.indexOf('/browse') === 0) {
		const c = query.c || '';
		kind = !c || c === 'default' || c === 'FEwhat_to_watch' || c === 'FEtopics' ? 'home' : 'browse';
	}
	return { path, query, kind, videoId: query.v || null };
}

/** YouTube's player element (it carries the player API: getVideoData, setPlaybackQualityRange…). */
export function player() {
	return document.querySelector('.html5-video-player');
}

export function video() {
	const p = player();
	return (p && p.querySelector('video')) || document.querySelector('video');
}

/** Related videos and the autoplay pick for a video. */
export function next(videoId) {
	return innertube('/youtubei/v1/next', { videoId });
}

/** The command behind YouTube's own "Sign in" button (shows the code / QR sign-in screen). */
export const SIGN_IN_COMMAND = { signInEndpoint: { nextEndpoint: { browseEndpoint: { browseId: 'FEwhat_to_watch' } } } };

/** Opens a page in YouTube's own screens by address, the fallback when commands are unavailable. */
export function go(hashPath) {
	location.hash = hashPath;
}
