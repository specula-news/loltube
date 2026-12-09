// Loltube: YouTube on the TV in the Lolish look.
// Runs inside youtube.com/tv: the Android TV app injects it at document start, and TizenBrew
// does the same on Samsung TVs. Hooks go in first (before YouTube's own scripts), the screens
// follow as soon as the page has a <body>.
import { installHooks } from './hooks.js';
import { installAuthHeader, signedIn, signOut } from './auth.js';
import { initAdblock, playableFormats } from './features/adblock.js';
import { initGuide } from './features/guide.js';
import { initDeArrow } from './features/dearrow.js';
import { initSponsorBlock } from './features/sponsorblock.js';
import { initPlayer } from './features/player.js';
import { initVideoInfo } from './features/videoinfo.js';
import { nativeBack } from './ui/input.js';
import { startApp } from './ui/app.js';
import css from './css/loltube.css';
import { addStyle } from './ui/dom.js';
import { send, nativeSettings } from './platform.js';

/* global __LOLTUBE_VERSION__ */

/**
 * Android app "Picture mode": lay YouTube out as a 4K (or 1080p) screen, so it offers 4K videos.
 * The app zooms the WebView out to fit (the trick NoTubeTV uses).
 */
function spoofViewport() {
	const mode = nativeSettings.viewport;
	if (!mode || mode === 'device') return;
	const content = 'width=' + (mode === '4k' ? 3840 : 1920);
	const apply = () => {
		// At document start the page may not even have an <html> element yet.
		const parent = document.head || document.documentElement;
		if (!parent) return;
		let m = document.querySelector('meta[name="viewport"]');
		if (!m) {
			m = document.createElement('meta');
			m.setAttribute('name', 'viewport');
			parent.appendChild(m);
		}
		if (m.getAttribute('content') !== content) m.setAttribute('content', content);
	};
	const watch = () => {
		apply();
		// YouTube may write its own viewport tag while starting; keep ours for a while.
		const obs = new MutationObserver(apply);
		obs.observe(document.documentElement, { childList: true, subtree: true });
		setTimeout(() => obs.disconnect(), 20000);
	};
	document.addEventListener('DOMContentLoaded', apply);
	if (document.documentElement) watch();
	else {
		const t = setInterval(() => {
			if (!document.documentElement) return;
			clearInterval(t);
			watch();
		}, 5);
	}
}

/** One part failing (a YouTube change, an old TV) must not stop the rest of Loltube. */
function safely(name, fn) {
	try {
		fn();
	} catch (e) {
		console.error('[Loltube] ' + name + ' failed', e);
		const api = window.__loltube;
		if (api) (api.errors = api.errors || []).push(name + ': ' + String((e && e.message) || e));
	}
}

(function loltube() {
	if (window.__loltube) return;
	if (!/(^|\.)youtube\.com$/.test(location.hostname) && !window.__LOLTUBE_TEST__) return;
	const api = (window.__loltube = { version: __LOLTUBE_VERSION__, started: false, auth: { signedIn, signOut }, playableFormats });

	safely('viewport', spoofViewport);
	safely('hooks', installHooks);
	safely('auth', installAuthHeader);
	safely('adblock', initAdblock);
	safely('guide', initGuide);
	safely('dearrow', initDeArrow);
	safely('videoinfo', initVideoInfo);

	// The Android app asks this when the remote's Back is pressed: true = Loltube used it.
	api.onBack = () => (api.started ? nativeBack() : false);

	function start() {
		if (api.started || !document.body) return;
		api.started = true;
		try {
			addStyle(css);
			const app = startApp();
			initSponsorBlock();
			initPlayer();
			api.app = app;
			send('ready', { version: __LOLTUBE_VERSION__ });
		} catch (e) {
			console.error('[Loltube] failed to start', e);
			(api.errors = api.errors || []).push('start: ' + String((e && e.message) || e));
			send('ready', { version: __LOLTUBE_VERSION__, error: String(e && e.message) });
		}
	}

	if (document.body) start();
	else {
		document.addEventListener('DOMContentLoaded', start);
		// Some TVs fire DOMContentLoaded before Loltube gets here; poll as a fallback.
		const t = setInterval(() => {
			if (document.body) {
				clearInterval(t);
				start();
			}
		}, 100);
	}
})();
