// The "stage": one fixed layer over YouTube where all of Loltube is drawn.
//
// Loltube is designed on a 1080-pixel-high canvas. The canvas is scaled to the real screen,
// and its width follows the screen's shape, so it fills TVs (16:9), car screens (often ~16:10
// or wider) and phones/tablets in any orientation without black bars.
// Settings › Screen & touch › Interface size makes everything bigger or smaller on top of that.
import * as config from '../config.js';
import { nativeSettings } from '../platform.js';
import { h } from './dom.js';

const BASE_HEIGHT = 1080;
let stageEl = null;
const layers = {};
const resizeListeners = [];
let metrics = { width: 1920, height: 1080, scale: 1, compact: false, portrait: false, touch: false };

/** Pixel size of a "design pixel" and the design canvas size. */
export function getMetrics() {
	return metrics;
}

export function onResize(fn) {
	resizeListeners.push(fn);
}

function isTouchDevice() {
	const pref = config.get('touchControls');
	if (pref === 'on') return true;
	if (pref === 'off') return false;
	if (nativeSettings.touch !== undefined) return !!nativeSettings.touch && !nativeSettings.tv;
	return 'ontouchstart' in window && (navigator.maxTouchPoints || 0) > 0;
}

/** Interface size in %, "auto" picks bigger sizes for small screens (car units, phones). */
function interfaceScale() {
	const pref = config.get('uiScale');
	if (pref && pref !== 'auto') return Math.max(50, Math.min(250, Number(pref))) / 100;
	const inches = nativeSettings.screenInches || 0;
	if (nativeSettings.tv) return 1;
	if (inches && inches < 7.5) return 1.55; // phones
	if (inches && inches < 11.5) return 1.3; // car head units, small tablets
	return 1;
}

/** Space (%) kept free at the screen's edges: TVs often cut the edges of the picture off. */
function edgePercent() {
	const pref = config.get('screenEdges');
	if (pref !== 'auto' && pref !== undefined && pref !== null) return Math.max(0, Math.min(15, Number(pref) || 0));
	return nativeSettings.tv ? 4 : 0;
}

function measure() {
	const vw = window.innerWidth || document.documentElement.clientWidth || 1920;
	const vh = window.innerHeight || document.documentElement.clientHeight || 1080;
	const ui = interfaceScale();
	const designHeight = BASE_HEIGHT / ui;
	const scale = vh / designHeight;
	const width = vw / scale;
	const layout = config.get('layoutMode');
	const portrait = vh > vw;
	const compact = layout === 'compact' || (layout !== 'tv' && (width < 1500 || portrait));
	const edge = edgePercent();
	metrics = {
		width: Math.round(width),
		height: Math.round(designHeight),
		scale,
		compact,
		portrait,
		touch: isTouchDevice(),
		safeX: Math.round((width * edge) / 100),
		safeY: Math.round((designHeight * edge) / 100),
	};
	return metrics;
}

function applyMetrics() {
	if (!stageEl) return;
	const m = measure();
	stageEl.style.width = m.width + 'px';
	stageEl.style.height = m.height + 'px';
	stageEl.style.transform = 'scale(' + m.scale + ')';
	stageEl.classList.toggle('lt-compact', m.compact);
	stageEl.classList.toggle('lt-portrait', m.portrait);
	stageEl.classList.toggle('lt-touch', m.touch);
	stageEl.style.setProperty('--lt-w', m.width + 'px');
	stageEl.style.setProperty('--lt-h', m.height + 'px');
	stageEl.style.setProperty('--safe-x', m.safeX + 'px');
	stageEl.style.setProperty('--safe-y', m.safeY + 'px');
	for (const fn of resizeListeners.slice()) {
		try {
			fn(m);
		} catch (e) {
			console.warn('[Loltube] resize listener failed', e);
		}
	}
}

export function createStage() {
	if (stageEl) return stageEl;
	stageEl = h('div', { id: 'loltube-stage', class: 'lt-stage' });
	// Layers, bottom to top.
	for (const name of ['home', 'player', 'widgets', 'screen', 'touch', 'panel', 'dialog', 'editor', 'toast']) {
		layers[name] = h('div', { class: 'lt-layer lt-layer-' + name });
		stageEl.appendChild(layers[name]);
	}
	(document.body || document.documentElement).appendChild(stageEl);
	applyMetrics();
	window.addEventListener('resize', () => applyMetrics());
	window.addEventListener('orientationchange', () => setTimeout(applyMetrics, 200));
	config.onChange((key) => {
		if (key === 'uiScale' || key === 'layoutMode' || key === 'touchControls' || key === 'screenEdges' || key === '*') applyMetrics();
	});
	// YouTube may rebuild <body>; keep the stage attached and on top.
	setInterval(() => {
		if (stageEl && !stageEl.isConnected) (document.body || document.documentElement).appendChild(stageEl);
	}, 2000);
	return stageEl;
}

export function stage() {
	return stageEl;
}

export function layer(name) {
	return layers[name];
}

export function setThemeClass(cls) {
	if (!stageEl) return;
	stageEl.className = stageEl.className.replace(/\blt-theme-\S+/g, '').trim() + ' ' + cls;
}
