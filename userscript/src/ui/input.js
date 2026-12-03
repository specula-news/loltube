// Remote control, keyboard and touch input for Loltube's screens.
//
// Loltube keeps a stack of "scopes" (Home, Settings, a dialog…). The top scope gets every key
// first and YouTube never sees it. When no scope is open, keys go to YouTube as usual.
//
// Keys: up/down/left/right, ok, longok (OK held ~½ s), back, red/green/yellow/blue, playpause.

import { updateScrollbar } from './scroll.js';

const KEYMAP = {
	37: 'left',
	38: 'up',
	39: 'right',
	40: 'down',
	13: 'ok',
	27: 'back',
	8: 'back',
	461: 'back', // LG
	10009: 'back', // Samsung
	166: 'back', // BrowserBack
	403: 'red',
	404: 'green',
	405: 'yellow',
	406: 'blue',
	112: 'red', // F1–F4 on a keyboard, for testing
	113: 'green',
	114: 'yellow',
	115: 'blue',
	179: 'playpause',
	415: 'play',
	19: 'pause',
	10252: 'playpause',
	417: 'ff', // FastForward
	412: 'rew', // Rewind
	93: 'menu', // ContextMenu
};

const KEYNAMES = {
	ArrowLeft: 'left',
	ArrowUp: 'up',
	ArrowRight: 'right',
	ArrowDown: 'down',
	Enter: 'ok',
	Escape: 'back',
	GoBack: 'back',
	BrowserBack: 'back',
	ColorF0Red: 'red',
	ColorF1Green: 'green',
	ColorF2Yellow: 'yellow',
	ColorF3Blue: 'blue',
	MediaPlayPause: 'playpause',
	MediaPlay: 'play',
	MediaPause: 'pause',
	MediaFastForward: 'ff',
	MediaRewind: 'rew',
	MediaTrackNext: 'nexttrack',
	MediaTrackPrevious: 'prevtrack',
	ContextMenu: 'menu',
};

const scopes = [];
const passiveListeners = [];
// Keys Loltube sends to YouTube on purpose (to answer its questions) pass straight through.
let passCount = 0;
let passUntil = 0;

/** Lets the next n keys (key down + up) through to YouTube, for a short while. */
export function passKeysToYouTube(n) {
	passCount += n;
	passUntil = Date.now() + 1500;
}

function passing(ev, up) {
	if (!passCount) return false;
	if (Date.now() > passUntil) {
		passCount = 0;
		return false;
	}
	if (up) passCount--;
	return true;
}
let okDownAt = 0;
let okTimer = null;
let okLong = false;
let lastRepeat = 0;
const LONG_MS = 550;

export function keyOf(ev) {
	return KEYMAP[ev.keyCode] || KEYNAMES[ev.key] || null;
}

/** Opens a scope: { name, onKey(key, ev) → true if handled, onClose() }. Returns a close function. */
export function pushScope(scope) {
	scopes.push(scope);
	return () => popScope(scope);
}

export function popScope(scope) {
	const i = scopes.indexOf(scope);
	if (i >= 0) scopes.splice(i, 1);
}

export function topScope() {
	return scopes.length ? scopes[scopes.length - 1] : null;
}

export function hasScope(name) {
	return scopes.some((s) => s.name === name);
}

/** Sees keys on their way to YouTube; returning true keeps the key from YouTube. */
export function onPassiveKey(fn) {
	passiveListeners.push(fn);
}

function typingInField() {
	const a = document.activeElement;
	return !!(a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') && a.closest && a.closest('#loltube-stage'));
}

function dispatch(key, ev) {
	const scope = topScope();
	if (!scope) return false;
	try {
		scope.onKey(key, ev);
	} catch (e) {
		console.warn('[Loltube] key handler failed', e);
	}
	return true;
}

function swallow(ev) {
	ev.preventDefault();
	ev.stopPropagation();
	if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
}

function onKeyDown(ev) {
	if (ev.__lt || passing(ev, false)) return; // Loltube talking to YouTube
	let key = keyOf(ev);
	if (!topScope()) {
		if (key) {
			for (const fn of passiveListeners) {
				if (fn(key, ev) === true) {
					swallow(ev);
					return;
				}
			}
		}
		return;
	}
	// While typing in a Loltube text field, letters (and Backspace) belong to the field.
	if (typingInField()) {
		if (key === 'back' && ev.keyCode === 8) return;
		if (key === 'ok') return; // Enter / the keyboard's "Done" belongs to the field (search, rename…)
		if (key !== 'back' && key !== 'up' && key !== 'down' && key !== 'ok') return;
	}
	if (!key) {
		// Unknown keys (numbers, letters…) must not reach YouTube while Loltube is open.
		swallow(ev);
		// A screen that takes typing (Search) gets letters, numbers and Space.
		const s = topScope();
		if (s && s.onChar && ev.key && ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey) s.onChar(ev.key);
		return;
	}
	swallow(ev);
	if (key === 'ok') {
		if (ev.repeat || okDownAt) return; // held: the timer decides
		okDownAt = Date.now();
		okLong = false;
		clearTimeout(okTimer);
		okTimer = setTimeout(() => {
			okLong = true;
			dispatch('longok', ev);
		}, LONG_MS);
		return;
	}
	if (ev.repeat) {
		// Holding an arrow: move at a steady pace instead of as fast as the TV repeats.
		const now = Date.now();
		if (now - lastRepeat < 70) return;
		lastRepeat = now;
	}
	dispatch(key, ev);
}

function onKeyUp(ev) {
	if (ev.__lt || passing(ev, true)) return;
	const key = keyOf(ev);
	if (!topScope()) {
		okDownAt = 0;
		return;
	}
	if (typingInField() && key !== 'ok' && key !== 'back') return;
	swallow(ev);
	if (key === 'ok' && okDownAt) {
		clearTimeout(okTimer);
		okDownAt = 0;
		if (!okLong) dispatch('ok', ev);
		okLong = false;
	}
}

export function installInput() {
	// Capture phase on window: Loltube sees keys before YouTube does.
	window.addEventListener('keydown', onKeyDown, true);
	window.addEventListener('keyup', onKeyUp, true);
	window.addEventListener('keypress', (ev) => {
		if (topScope() && !typingInField()) swallow(ev);
	}, true);
}

/**
 * The Android app calls this for the remote's Back button. Returns true when Loltube used it;
 * false means "give it to YouTube".
 */
export function nativeBack() {
	if (!topScope()) {
		for (const fn of passiveListeners) if (fn('back', null) === true) return true;
		return false;
	}
	dispatch('back', null);
	return true;
}

// ── Focus ──────────────────────────────────────────────────────────────────────────

/** Focusable things carry the class lt-f. Only one has lt-focus at a time per scope root. */
export function focusables(root) {
	const list = root.querySelectorAll('.lt-f');
	const out = [];
	for (let i = 0; i < list.length; i++) {
		const el = list[i];
		if (el.classList.contains('lt-disabled')) continue;
		const r = el.getBoundingClientRect();
		if (r.width <= 0 || r.height <= 0) continue;
		if (el.closest('.lt-hidden')) continue;
		out.push(el);
	}
	return out;
}

function center(r) {
	return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/** The best element to move to from `from` in direction dir, among `list`. */
export function nearest(from, list, dir) {
	if (!from) return list[0] || null;
	const a = from.getBoundingClientRect();
	const ac = center(a);
	let best = null;
	let bestScore = Infinity;
	for (const el of list) {
		if (el === from) continue;
		const b = el.getBoundingClientRect();
		const bc = center(b);
		let primary;
		let overlap;
		let orth;
		if (dir === 'left' || dir === 'right') {
			if (dir === 'right' ? bc.x <= ac.x + 1 : bc.x >= ac.x - 1) continue;
			primary = dir === 'right' ? b.left - a.right : a.left - b.right;
			overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
			orth = Math.abs(bc.y - ac.y);
		} else {
			if (dir === 'down' ? bc.y <= ac.y + 1 : bc.y >= ac.y - 1) continue;
			primary = dir === 'down' ? b.top - a.bottom : a.top - b.bottom;
			overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
			orth = Math.abs(bc.x - ac.x);
		}
		const score = Math.max(primary, -20) + (overlap > 0 ? orth * 0.15 : orth * 1.5 + 400);
		if (score < bestScore) {
			bestScore = score;
			best = el;
		}
	}
	return best;
}

/** Makes el the focused element inside root (visually; DOM focus stays with the page). */
export function setFocus(root, el) {
	const old = root.querySelector('.lt-focus');
	if (old === el) return el;
	if (old) old.classList.remove('lt-focus');
	if (el) {
		el.classList.add('lt-focus');
		keepVisible(el);
		const ev = el.__ltOnFocus;
		if (ev) ev(el);
	}
	return el;
}

/** Scrolls the nearest scrolling list (class lt-scrolly / lt-scrollx) so el is in view. */
function keepVisible(el) {
	const row = el.closest && el.closest('.lt-scrollx');
	if (row) {
		const b = row.getBoundingClientRect();
		const r = el.getBoundingClientRect();
		const sc = b.width ? row.clientWidth / b.width : 1;
		if (r.left < b.left + 10) row.scrollLeft -= (b.left + 10 - r.left) * sc;
		else if (r.right > b.right - 10) row.scrollLeft += (r.right - (b.right - 10)) * sc;
	}
	const box = el.closest && el.closest('.lt-scrolly');
	if (!box) return;
	const b = box.getBoundingClientRect();
	const r = el.getBoundingClientRect();
	const scale = b.height ? box.clientHeight / b.height : 1;
	// Keep what comes next in view too (about one more item), so you see what's below
	// (or above) before you get there.
	const margin = Math.max(24, Math.min(b.height * 0.3, r.height * 1.25 + 16));
	if (r.top < b.top + margin) box.scrollTop -= (b.top + margin - r.top) * scale;
	else if (r.bottom > b.bottom - margin) box.scrollTop += (r.bottom - (b.bottom - margin)) * scale;
	updateScrollbar(box);
}

export function currentFocus(root) {
	return root.querySelector('.lt-focus');
}

/** Touch / mouse: tapping a focusable focuses it and presses it. */
export function onActivate(el, fn, longFn) {
	el.__ltActivate = fn;
	if (longFn) el.__ltLong = longFn;
	let pressTimer = null;
	let longFired = false;
	let start = null;
	el.addEventListener('pointerdown', (ev) => {
		start = { x: ev.clientX, y: ev.clientY };
		longFired = false;
		if (longFn) {
			clearTimeout(pressTimer);
			pressTimer = setTimeout(() => {
				longFired = true;
				longFn(el);
			}, 650);
		}
	});
	const cancel = () => clearTimeout(pressTimer);
	el.addEventListener('pointerleave', cancel);
	el.addEventListener('pointercancel', cancel);
	el.addEventListener('pointermove', (ev) => {
		if (start && (Math.abs(ev.clientX - start.x) > 12 || Math.abs(ev.clientY - start.y) > 12)) cancel();
	});
	el.addEventListener('click', (ev) => {
		clearTimeout(pressTimer);
		ev.preventDefault();
		ev.stopPropagation();
		if (longFired) return;
		if (window.__ltDragMoved && Date.now() - window.__ltDragMoved < 250) return; // end of a swipe
		const root = el.closest('[data-scope-root]');
		if (root) setFocus(root, el);
		fn(el);
	});
	return el;
}

/** Presses the focused element (OK on the remote). */
export function activate(el) {
	if (el && el.__ltActivate) el.__ltActivate(el);
}

export function longActivate(el) {
	if (el && el.__ltLong) {
		el.__ltLong(el);
		return true;
	}
	return false;
}
