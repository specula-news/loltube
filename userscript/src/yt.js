// Small window into the YouTube TV app's own machinery (the same parts TizenTube uses):
//  • window._yttv … instance.resolveCommand(cmd) runs any YouTube command (play a video, open a page)
//  • window._yttv … mappings.get('KabukiInnerTubeClient') talks to YouTube's servers as the signed-in user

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
		return m.get(name);
	} catch (e) {
		return null;
	}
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

/** Calls YouTube's InnerTube API through the app's own client (so it is signed in as the user). */
export function innertube(path, payload, timeoutMs) {
	const m = mappings();
	const client = m && safeGet(m, 'KabukiInnerTubeClient');
	if (!client) return Promise.reject(new Error('YouTube is not ready yet'));
	const identityService = safeGet(m, 'CurrentIdentityService');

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
}

export function browse(browseId, params) {
	const payload = { browseId };
	if (params) payload.params = params;
	return innertube('/youtubei/v1/browse', payload);
}

export function browseContinuation(token) {
	return innertube('/youtubei/v1/browse', { continuation: token });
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
	return document.querySelector('video');
}

/** Opens a page in YouTube's own screens by address, the fallback when commands are unavailable. */
export function go(hashPath) {
	location.hash = hashPath;
}
