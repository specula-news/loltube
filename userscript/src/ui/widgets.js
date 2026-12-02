// Floating widgets you can move and resize in the Layout editor: clock, logo, notifications
// (toasts) and the playback-speed badge. Positions are % of the screen (the widget's center).
import * as config from '../config.js';
import { h, icon, clear } from './dom.js';
import { layer } from './stage.js';

export const WIDGETS = {
	clock: { name: 'Clock', icon: 'clock' },
	logo: { name: 'Logo', icon: 'cat_play_box' },
	toast: { name: 'Notifications', icon: 'info' },
	speed: { name: 'Speed badge', icon: 'speed' },
};

export function widgetConf(id) {
	const all = config.get('widgets') || {};
	return Object.assign({ x: null, y: null, scale: 100, hidden: false }, all[id] || {});
}

/**
 * Position + size style for a free-floating widget. Wide widgets (notifications, speed badge)
 * hang from their side of the screen so they never run off it; small ones are centered.
 */
export function placeStyle(el, id, fallback, edgeAnchored) {
	const c = widgetConf(id);
	const x = c.x == null ? fallback.x : c.x;
	const y = c.y == null ? fallback.y : c.y;
	const ax = edgeAnchored ? (x > 66 ? -100 : x < 33 ? 0 : -50) : -50;
	el.style.left = x + '%';
	el.style.top = y + '%';
	el.style.transformOrigin = (ax === -100 ? '100%' : ax === 0 ? '0%' : '50%') + ' 50%';
	el.style.transform = 'translate(' + ax + '%, -50%) scale(' + c.scale / 100 + ')';
	el.style.alignItems = ax === -100 ? 'flex-end' : ax === 0 ? 'flex-start' : 'center';
}

// ── Clock ──
export function timeText() {
	const d = new Date();
	const h24 = config.get('clock24h');
	let hr = d.getHours();
	const min = ('0' + d.getMinutes()).slice(-2);
	if (h24) return ('0' + hr).slice(-2) + ':' + min;
	const pm = hr >= 12;
	hr = hr % 12 || 12;
	return hr + ':' + min + (pm ? ' PM' : ' AM');
}

const clocks = new Set();
setInterval(() => {
	const t = timeText();
	clocks.forEach((el) => {
		if (!el.isConnected) clocks.delete(el);
		else if (el.textContent !== t) el.textContent = t;
	});
}, 5000);

export function clockEl(cls) {
	const el = h('div', { class: 'lt-clock ' + (cls || '') }, timeText());
	clocks.add(el);
	return el;
}

export function refreshClocks() {
	const t = timeText();
	clocks.forEach((el) => (el.textContent = t));
}

// ── Logo ──
export function logoEl(cls) {
	return h('div', { class: 'lt-logo ' + (cls || '') }, h('span', { class: 'lt-logo-l' }, 'L'), h('span', { class: 'lt-logo-dot' }), h('span', { class: 'lt-logo-play' }, icon('play')));
}

// ── Floating layer (over Home and YouTube) ──
let floating = null;
let floatingState = { homeVisible: true, watching: false };

export function updateFloating(state) {
	if (state) floatingState = Object.assign(floatingState, state);
	const root = layer('widgets');
	if (!root) return;
	if (!floating) {
		floating = { clock: clockEl('lt-float lt-float-clock') };
		root.appendChild(floating.clock);
	}
	const c = widgetConf('clock');
	const free = c.x != null && c.y != null;
	// The clock floats when you moved it, or over YouTube's own screens when you asked for that.
	const showOverYouTube = !floatingState.homeVisible && config.get('clockOverYouTube') && !floatingState.watching;
	const show = config.get('clock') && !c.hidden && ((floatingState.homeVisible && free) || showOverYouTube);
	floating.clock.classList.toggle('lt-hidden', !show);
	if (show) placeStyle(floating.clock, 'clock', { x: 94, y: 6 });
}

// ── Speed badge ──
let speedEl = null;
let speedTimer = null;
export function showSpeed(rate) {
	const root = layer('widgets');
	if (!root || widgetConf('speed').hidden) return;
	if (!speedEl) {
		speedEl = h('div', { class: 'lt-float lt-speed' });
		root.appendChild(speedEl);
	}
	clear(speedEl);
	speedEl.appendChild(icon('speed'));
	speedEl.appendChild(h('span', null, (Math.round(rate * 100) / 100) + '×'));
	placeStyle(speedEl, 'speed', { x: 4, y: 8 }, true);
	speedEl.classList.remove('lt-hidden');
	clearTimeout(speedTimer);
	speedTimer = setTimeout(() => speedEl.classList.add('lt-hidden'), 3500);
}

// ── Toasts ──
let toastBox = null;
export function toast(text, opts) {
	const root = layer('toast');
	if (!root) return;
	const conf = widgetConf('toast');
	if (conf.hidden && !(opts && opts.force)) return;
	if (!toastBox) {
		toastBox = h('div', { class: 'lt-toasts' });
		root.appendChild(toastBox);
	}
	placeStyle(toastBox, 'toast', { x: 96, y: 90 }, true);
	const el = h(
		'div',
		{ class: 'lt-toast' + (opts && opts.kind ? ' lt-toast-' + opts.kind : '') },
		icon((opts && opts.icon) || 'info'),
		h('span', null, text)
	);
	toastBox.appendChild(el);
	while (toastBox.children.length > 3) toastBox.removeChild(toastBox.firstChild);
	setTimeout(() => el.classList.add('lt-toast-in'), 20);
	setTimeout(() => {
		el.classList.remove('lt-toast-in');
		setTimeout(() => el.parentNode && el.parentNode.removeChild(el), 400);
	}, (opts && opts.ms) || 3200);
}
