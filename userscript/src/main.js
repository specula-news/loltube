// Loltube: YouTube on the TV in the Lolish look.
// Runs inside youtube.com/tv: the Android TV app injects it at document start, and TizenBrew
// does the same on Samsung TVs. Hooks go in first (before YouTube's own scripts), the screens
// follow as soon as the page has a <body>.
import { installHooks } from './hooks.js';
import { initAdblock } from './features/adblock.js';
import { initGuide } from './features/guide.js';
import { initDeArrow } from './features/dearrow.js';
import { initSponsorBlock } from './features/sponsorblock.js';
import { initPlayer } from './features/player.js';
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
		let m = document.querySelector('meta[name="viewport"]');
		if (!m) {
			m = document.createElement('meta');
			m.setAttribute('name', 'viewport');
			(document.head || document.documentElement).appendChild(m);
		}
		if (m.getAttribute('content') !== content) m.setAttribute('content', content);
	};
	apply();
	document.addEventListener('DOMContentLoaded', apply);
	// YouTube may write its own viewport tag while starting; keep ours for a while.
	const obs = new MutationObserver(() => {
		const m = document.querySelector('meta[name="viewport"]');
		if (m && m.getAttribute('content') !== content) m.setAttribute('content', content);
	});
	obs.observe(document.documentElement, { childList: true, subtree: true });
	setTimeout(() => obs.disconnect(), 20000);
}

(function loltube() {
	if (window.__loltube) return;
	if (!/(^|\.)youtube\.com$/.test(location.hostname) && !window.__LOLTUBE_TEST__) return;
	const api = (window.__loltube = { version: __LOLTUBE_VERSION__, started: false });

	spoofViewport();
	installHooks();
	initAdblock();
	initGuide();
	initDeArrow();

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
