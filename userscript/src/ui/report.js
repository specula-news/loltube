// Settings › Updates & about › Send a report: what this TV really sees, sent to Li'Server (its Claude folder), so a
// problem is fixed from the TV's real answers instead of guesses. No passwords or sign-in tokens are in it.
import * as config from '../config.js';
import * as yt from '../yt.js';
import { nativeSettings, call, isAndroid, platformName } from '../platform.js';
import { signedIn } from '../auth.js';
import { lastFormats } from '../features/adblock.js';
import { toast } from './widgets.js';

/** YouTube's answer, shortened: its shape is kept, long lists and texts are cut, tracking data left out. */
function trim(node, depth = 0) {
	if (depth > 16) return '…';
	if (Array.isArray(node)) return node.slice(0, 6).map((x) => trim(x, depth + 1)).concat(node.length > 6 ? [`… ${node.length - 6} more`] : []);
	if (node && typeof node === 'object') {
		const o = {};
		for (const k of Object.keys(node).slice(0, 50)) {
			o[k] = /token|trackingParams|serializedShareEntity|loggingDirectives|visitorData/i.test(k) ? '…' : trim(node[k], depth + 1);
		}
		return o;
	}
	if (typeof node === 'string') return node.length > 160 ? node.slice(0, 160) + '…' : node;
	return node;
}

/** Sizes as the page sees them, and every scroll area of Loltube's with where its selected item is. */
function layout() {
	const vv = window.visualViewport;
	const out = {
		inner: [innerWidth, innerHeight],
		outer: [outerWidth, outerHeight],
		screen: [screen.width, screen.height],
		dpr: devicePixelRatio,
		visual: vv ? { w: vv.width, h: vv.height, scale: vv.scale, top: vv.offsetTop, left: vv.offsetLeft } : null,
		doc: [document.documentElement.clientWidth, document.documentElement.clientHeight],
		viewportMeta: (document.querySelector('meta[name=viewport]') || {}).content || null,
	};
	out.scrollers = Array.from(document.querySelectorAll('.lt-app *, .lt-dialog *, .lt-settings *'))
		.filter((el) => el.scrollHeight > el.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(el).overflowY))
		.slice(0, 15)
		.map((el) => {
			const r = el.getBoundingClientRect();
			const f = el.querySelector('.lt-focus, .lt-set-focus, :focus');
			const fr = f && f.getBoundingClientRect();
			return {
				cls: String(el.className).slice(0, 60),
				box: [r.top, r.bottom, r.height].map(Math.round),
				scrollTop: Math.round(el.scrollTop),
				scrollHeight: el.scrollHeight,
				clientHeight: el.clientHeight,
				selected: fr ? [Math.round(fr.top), Math.round(fr.bottom)] : null,
			};
		});
	const f = document.querySelector('.lt-focus');
	if (f) {
		const r = f.getBoundingClientRect();
		out.selected = { cls: String(f.className).slice(0, 60), top: Math.round(r.top), bottom: Math.round(r.bottom) };
	}
	return out;
}

function within(p, ms) {
	return Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('no answer in ' + ms / 1000 + ' s')), ms))]);
}

/** Subscriptions asked both ways (through YouTube's TV page, and straight with the sign-in). */
async function subscriptions() {
	const out = { signedIn: signedIn() };
	const ways = [['throughThePage', () => yt.browse('FEsubscriptions')], ['straight', () => yt.browseSignedIn('FEsubscriptions')]];
	for (const [name, ask] of ways) {
		try {
			const r = await within(ask(), 15000);
			out[name] = { answeredSignedIn: yt.answeredSignedIn(r), shapes: yt.shapesOf(r), answer: trim(r) };
		} catch (e) {
			out[name] = { error: String((e && e.message) || e) };
		}
	}
	return out;
}

function player() {
	const p = yt.player();
	const v = yt.video();
	const out = { formats: lastFormats() };
	try {
		out.quality = p && p.getPlaybackQuality && p.getPlaybackQuality();
		out.levels = p && p.getAvailableQualityLevels && p.getAvailableQualityLevels();
	} catch (e) {
		/* the player API changed */
	}
	if (v) {
		out.video = { picture: [v.videoWidth, v.videoHeight], element: [v.clientWidth, v.clientHeight] };
		try {
			const q = v.getVideoPlaybackQuality();
			out.video.frames = q.totalVideoFrames;
			out.video.dropped = q.droppedVideoFrames;
		} catch (e) {
			/* not there */
		}
	}
	return out;
}

export async function sendReport() {
	if (!isAndroid) {
		toast('Reports are sent by the Android app');
		return;
	}
	toast('Collecting what the TV sees…');
	const report = {
		app: 'loltube',
		version: nativeSettings.appVersion,
		platform: platformName,
		at: new Date().toISOString(),
		route: yt.route(),
		native: nativeSettings,
		layout: layout(),
		player: player(),
		subscriptions: await subscriptions(),
		settings: config.all(),
	};
	try {
		const r = await call('sendReport', { report }, 40000);
		toast(r && r.saved ? 'Report sent to Li’Server' : 'Report sent');
	} catch (e) {
		toast('Couldn’t send it: ' + ((e && e.message) || e));
	}
}
