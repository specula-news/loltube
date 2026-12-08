// When YouTube needs you (sign in with a code / QR, "confirm you're not a bot", who's watching,
// an error, a question), Loltube reads what YouTube put on its hidden screen and shows it in
// Loltube's own style. Loltube's buttons press YouTube's buttons underneath.
import * as yt from '../yt.js';
import { nativeKey } from '../platform.js';
import { h, icon, clear } from './dom.js';
import { layer } from './stage.js';
import { onActivate, setFocus, passKeysToYouTube } from './input.js';
import { withYouTubeShown } from './hide.js';
import { toast } from './widgets.js';
import { openScope } from './scope.js';

const ACTION_ROLES = /^(button|link|option|menuitem|tab|checkbox|radio|switch)$/;
// YouTube TV pages that ask you something before it goes on (seen on real devices):
// ytlr-welcome ("Get started"), ytlr-account-selector ("Add account / Watch as guest"), sign-in pages.
const INTERRUPT_PAGE = /(welcome|account|sign-?in|identity|consent|onboard|age-?gate|kids|profile|setup|survey|upsell|privacy|terms)/i;
const CODE_RE = /^[A-Z0-9]{3,5}([- ][A-Z0-9]{3,5}){1,3}$/;
const MAX_NODES = 4000;

function stageEl() {
	return document.getElementById('loltube-stage');
}

function shown(el) {
	if (!el || !el.isConnected) return false;
	const r = el.getBoundingClientRect();
	if (r.width < 4 || r.height < 4) return false;
	for (let e = el; e && e !== document.body; e = e.parentElement) {
		const cs = getComputedStyle(e);
		if (cs.display === 'none' || parseFloat(cs.opacity) < 0.08) return false;
	}
	return true;
}

/**
 * The part of YouTube's (hidden) screen that asks you something, or null when YouTube shows one
 * of its normal pages. context 'player' also counts the player's error message.
 *  1. YouTube's dialogs (bot check, "still watching", errors) live in yt-unified-overlay-stage.
 *  2. Pages before YouTube starts: welcome, who's watching, sign in.
 */
export function findInterrupt(context) {
	// Cheap first look (no styles): showing YouTube's screens for a moment restyles its whole
	// page, which slow TVs feel, so only when something there could be asking.
	if (!maybeInterrupt(context)) return null;
	return withYouTubeShown(() => findInterruptNow(context));
}

const DIALOGS = 'yt-unified-overlay-stage [role="dialog"], ytlr-overlay-section-renderer, [role="alertdialog"]';
function maybeInterrupt(context) {
	if (!document.body) return false;
	const stage = stageEl();
	const dialogs = document.querySelectorAll(DIALOGS);
	for (let i = 0; i < dialogs.length; i++) if (!(stage && stage.contains(dialogs[i])) && hasContent(dialogs[i])) return true;
	const pages = document.querySelectorAll('yt-route > *');
	for (let i = 0; i < pages.length; i++) if (INTERRUPT_PAGE.test(pages[i].tagName) && hasContent(pages[i])) return true;
	return context === 'player' && !!document.querySelector('ytlr-watch-page-error');
}

function findInterruptNow(context) {
	if (!document.body) return null;
	const dialogs = document.querySelectorAll(DIALOGS);
	for (let i = dialogs.length - 1; i >= 0; i--) {
		const d = dialogs[i];
		if (stageEl() && stageEl().contains(d)) continue;
		if (shown(d) && hasContent(d)) return d;
	}
	const pages = document.querySelectorAll('yt-route > *');
	for (const pg of pages) {
		if (INTERRUPT_PAGE.test(pg.tagName) && shown(pg) && hasContent(pg)) return pg;
	}
	if (context === 'player') {
		const err = document.querySelector('ytlr-watch-page-error');
		if (err && shown(err) && hasContent(err)) return err;
	}
	return null;
}

function hasContent(el) {
	const t = (el.textContent || '').replace(/\s+/g, '');
	return t.length > 1;
}

function directText(el) {
	let t = '';
	for (const n of el.childNodes) if (n.nodeType === 3) t += n.textContent;
	return t.replace(/\s+/g, ' ').trim();
}

function isAction(el) {
	const role = el.getAttribute('role');
	if (role && ACTION_ROLES.test(role)) return true;
	const tag = el.tagName;
	if (tag === 'BUTTON' || tag === 'A') return true;
	const ti = el.getAttribute('tabindex');
	if (ti !== null && ti !== '-1' && tag.indexOf('-') > 0) return true;
	return /-(button|tile|item|option|chip)$/i.test(tag) && !/-(text|title|label|icon|image)$/i.test(tag);
}

function bgImage(cs) {
	const b = cs.backgroundImage;
	if (!b || b === 'none') return null;
	const m = b.match(/url\(["']?([^"')]+)["']?\)/);
	return m ? m[1] : null;
}

/**
 * Reads YouTube's (hidden) screen: texts, a sign-in code, pictures (QR codes, account photos) and
 * buttons. Our own CSS hides YouTube with visibility, so only display / opacity / size count here.
 */
export function readYouTubeScreen(context) {
	return withYouTubeShown(() => readNow(context));
}

function readNow(context) {
	const target = findInterruptNow(context);
	if (!target) return null;
	const vw = window.innerWidth || 1920;
	const vh = window.innerHeight || 1080;
	const texts = [];
	const images = [];
	const actions = [];
	let count = 0;
	let focused = null;

	function inView(r) {
		return r.width >= 2 && r.height >= 2 && r.right > 0 && r.bottom > 0 && r.left < vw && r.top < vh;
	}

	function walk(el, opacity, action, qr) {
		if (count++ > MAX_NODES) return;
		let cs;
		try {
			cs = getComputedStyle(el);
		} catch (e) {
			return;
		}
		if (cs.display === 'none') return;
		const op = opacity * (parseFloat(cs.opacity) || 0);
		if (op < 0.08) return;
		const tag = el.tagName;
		if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'VIDEO' || tag === 'TEMPLATE') return;
		const r = el.getBoundingClientRect();
		let act = action;
		// A container that counts as a button (ytlr-menu-item) with the real button inside it
		// (ytlr-button role="menuitem"): press the real one.
		if (act && !act.el.getAttribute('role') && ACTION_ROLES.test(el.getAttribute('role') || '') && act.el.contains(el)) act.el = el;
		if (!act && isAction(el) && inView(r)) {
			act = { el, texts: [], images: [], rect: r, label: (el.getAttribute('aria-label') || '').trim(), selected: el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-checked') === 'true' };
			actions.push(act);
		}
		if (document.activeElement === el || el.classList.contains('zylon-focus') || el.hasAttribute('focused')) focused = act || focused;
		const t = directText(el);
		if (t && inView(r)) {
			const item = { text: t, size: parseFloat(cs.fontSize) || 16, weight: parseInt(cs.fontWeight, 10) || 400, top: r.top, left: r.left, el };
			if (act) act.texts.push(item);
			else texts.push(item);
		}
		if (inView(r) && r.width >= 40 && r.height >= 40) {
			let src = null;
			if (tag === 'IMG') src = el.currentSrc || el.src;
			else if (tag === 'CANVAS' && r.width >= 100) {
				try {
					src = el.toDataURL();
				} catch (e) {}
			} else if (tag === 'svg' || tag === 'SVG') {
				if (r.width >= 120 && Math.abs(r.width - r.height) < r.width * 0.15) {
					try {
						src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(el));
					} catch (e) {}
				}
			} else src = bgImage(cs);
			if (src && !/^data:image\/gif/.test(src)) {
				const square = Math.abs(r.width - r.height) < r.width * 0.12;
				const im = { src, w: r.width, h: r.height, square, qr: qr || /qr/i.test(tag), top: r.top, left: r.left };
				if (act) act.images.push(im);
				else images.push(im);
			}
		}
		if (tag === 'svg' || tag === 'SVG') return;
		const inQr = qr || /qr/i.test(tag);
		for (const c of el.children) walk(c, op, act, inQr);
	}

	walk(target, 1, null, false);
	const order = (a, b) => a.top - b.top || a.left - b.left;
	texts.sort(order);
	images.sort(order);
	actions.sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
	for (const a of actions) {
		a.texts.sort(order);
		a.text = a.texts.map((x) => x.text).join(' · ') || a.label;
	}
	return { root: target, texts, images, actions: actions.filter((a) => a.text || a.images.length), focused, nodes: count };
}

/** YouTube's "who's watching" page has pictures and buttons but no heading: Loltube adds one. */
function fallbackTitle(root) {
	const tag = (root && root.tagName) || '';
	if (/account/i.test(tag)) return 'Who’s watching?';
	if (/welcome/i.test(tag)) return 'Welcome to YouTube';
	if (/sign-?in/i.test(tag)) return 'Sign in to YouTube';
	if (/error/i.test(tag)) return 'Something went wrong';
	return '';
}

/** Turns what YouTube shows into a Loltube screen description, or null when nothing needs you. */
export function describe(snap, opts) {
	if (!snap) return null;
	const ignore = (opts && opts.ignoreTexts) || [];
	const texts = snap.texts.filter((t) => t.text.length > 1 && !/^\d{1,2}:\d{2}(:\d{2})?$/.test(t.text) && ignore.indexOf(t.text) < 0);
	const actions = snap.actions.filter((a) => a.text && a.text.length < 80);
	if (!texts.length && !actions.length) return null;
	let title = null;
	let biggest = 0;
	for (const t of texts) {
		if (CODE_RE.test(t.text)) continue;
		if (t.size > biggest + 0.5) {
			biggest = t.size;
			title = t;
		}
	}
	const code = texts.find((t) => CODE_RE.test(t.text)) || null;
	const lines = texts.filter((t) => t !== title && t !== code).map((t) => t.text);
	const qr = snap.images.find((i) => i.qr) || snap.images.find((i) => i.square && i.w >= 120) || null;
	return {
		title: title ? title.text : fallbackTitle(snap.root),
		lines,
		code: code ? code.text : null,
		qr: qr ? qr.src : null,
		root: snap.root,
		buttons: actions.slice(0, 12).map((a) => ({ text: a.text, el: a.el, pic: (a.images.find((i) => i.square) || {}).src || null, focused: snap.focused === a, selected: a.selected })),
		key: [title && title.text, code && code.text, lines.join('|'), actions.map((a) => a.text).join('|')].join('#'),
	};
}

/** The innermost element under the middle of el: where a real pointer would land. */
function pointTarget(el) {
	const r = el.getBoundingClientRect();
	const x = r.left + r.width / 2;
	const y = r.top + r.height / 2;
	let target = el;
	for (;;) {
		let next = null;
		for (const c of target.children) {
			const cr = c.getBoundingClientRect();
			if (cr.width > 0 && cr.height > 0 && x >= cr.left && x <= cr.right && y >= cr.top && y <= cr.bottom) next = c;
		}
		if (!next) return target;
		target = next;
	}
}

/** Presses one of YouTube's (hidden) buttons the way a mouse or a magic remote would. */
export function pressYouTube(button) {
	if (!button || !button.isConnected) return false;
	const el = pointTarget(button);
	const r = button.getBoundingClientRect();
	const base = { bubbles: true, cancelable: true, composed: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
	const P = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
	const pt = { pointerId: 1, pointerType: 'mouse', isPrimary: true };
	try {
		el.dispatchEvent(new P('pointerover', Object.assign({}, pt, base)));
		el.dispatchEvent(new MouseEvent('mouseover', base));
		el.dispatchEvent(new MouseEvent('mousemove', base));
		el.dispatchEvent(new P('pointerdown', Object.assign({ buttons: 1 }, pt, base)));
		el.dispatchEvent(new MouseEvent('mousedown', Object.assign({ buttons: 1 }, base)));
		el.dispatchEvent(new P('pointerup', Object.assign({}, pt, base)));
		el.dispatchEvent(new MouseEvent('mouseup', base));
		el.dispatchEvent(new MouseEvent('click', base));
	} catch (e) {
		try {
			el.click();
		} catch (e2) {
			return false;
		}
	}
	return true;
}

// What Loltube did to answer YouTube (the device test reads this; also handy from the console).
const pressLog = (window.__ltPressLog = window.__ltPressLog || []);
function log(msg) {
	pressLog.push(Math.round(performance.now()) + ' ' + msg);
	if (pressLog.length > 80) pressLog.shift();
}

/**
 * Sends a remote key to YouTube. On Android the app types a real key into the page (YouTube
 * treats it exactly like the remote); elsewhere Loltube makes a key event in the page.
 */
export function keyToYouTube(name) {
	passKeysToYouTube(1);
	if (nativeKey(name)) return 'native';
	const codes = { ok: [13, 'Enter'], back: [27, 'Escape'], up: [38, 'ArrowUp'], down: [40, 'ArrowDown'], left: [37, 'ArrowLeft'], right: [39, 'ArrowRight'] };
	const c = codes[name];
	if (!c) return null;
	const a = document.activeElement;
	const target = a && a !== document.body && !(stageEl() && stageEl().contains(a)) ? a : document;
	for (const type of ['keydown', 'keyup']) {
		const ev = new KeyboardEvent(type, { key: c[1], code: c[1], keyCode: c[0], which: c[0], bubbles: true, cancelable: true });
		ev.__lt = true;
		target.dispatchEvent(ev);
	}
	return 'event';
}

/** The element YouTube's own focus is on (the deepest one: its containers carry the mark too). */
function youTubeFocus() {
	const a = document.activeElement;
	if (a && a !== document.body && a !== document.documentElement && !(stageEl() && stageEl().contains(a))) {
		const inner = a.querySelectorAll ? a.querySelectorAll('.zylon-focus') : [];
		return inner.length ? inner[inner.length - 1] : a;
	}
	const z = document.querySelectorAll('.zylon-focus');
	for (let i = z.length - 1; i >= 0; i--) if (!z[i].querySelector('.zylon-focus')) return z[i];
	return null;
}

const CMD_KEY = /^(onSelectCommand|command|navigationEndpoint|serviceEndpoint|onTap|onClickCommand|onSelect|endpoint)$/;
const looksLikeCommand = (v) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).some((k) => /(Endpoint|Command)$/.test(k));

/** The YouTube command behind a button, when YouTube keeps it on the element (best effort). */
export function commandOf(el) {
	let budget = 4000;
	const seen = new Set();
	function look(obj, depth) {
		if (!obj || typeof obj !== 'object' || depth > 5 || budget-- <= 0 || seen.has(obj)) return null;
		if ((typeof Node === 'function' && obj instanceof Node) || obj === window) return null;
		seen.add(obj);
		let keys;
		try {
			keys = Object.keys(obj);
		} catch (e) {
			return null;
		}
		for (const k of keys) {
			let v;
			try {
				v = obj[k];
			} catch (e) {
				continue;
			}
			if (CMD_KEY.test(k) && looksLikeCommand(v)) return v;
		}
		for (const k of keys.slice(0, 60)) {
			let v;
			try {
				v = obj[k];
			} catch (e) {
				continue;
			}
			if (v && typeof v === 'object') {
				const r = look(v, depth + 1);
				if (r) return r;
			}
		}
		return null;
	}
	for (let e = el, i = 0; e && i < 3; e = e.parentElement, i++) {
		for (const k of Object.keys(e)) {
			const r = look(e[k], 0);
			if (r) return r;
		}
	}
	return null;
}

/**
 * Presses a YouTube button the way the remote does: arrows until YouTube's own focus is on it,
 * then OK. If that doesn't work: YouTube's command behind the button, then a pointer press.
 * changed() tells when YouTube moved on.
 */
export function activateYouTube(el, changed, label, onFail) {
	log('press "' + (label || el.tagName) + '"');
	let steps = 0;
	let lastFocus = null;
	let stuck = 0;
	const done = (how) => {
		if (changed() || !el.isConnected) {
			log('answered (' + how + ')');
			return true;
		}
		return false;
	};
	const viaKeys = () => {
		if (done('keys')) return;
		const f = youTubeFocus();
		// On the button itself (or inside it): not just a box around it and its neighbours.
		if (f && (f === el || el.contains(f))) {
			log('OK on it (' + keyToYouTube('ok') + ')');
			setTimeout(() => done('ok') || viaCommand(), 1300);
			return;
		}
		if (!f || steps++ > 12 || stuck > 2) {
			log(f ? 'the arrows don’t reach it' : 'no YouTube focus');
			viaCommand();
			return;
		}
		stuck = f === lastFocus ? stuck + 1 : 0;
		lastFocus = f;
		const a = f.getBoundingClientRect();
		const b = el.getBoundingClientRect();
		const dx = b.left + b.width / 2 - (a.left + a.width / 2);
		const dy = b.top + b.height / 2 - (a.top + a.height / 2);
		const dir = Math.abs(dy) > Math.abs(dx) * 0.6 && Math.abs(dy) > 4 ? (dy > 0 ? 'down' : 'up') : dx > 0 ? 'right' : 'left';
		log(dir + ' (' + keyToYouTube(dir) + ')');
		setTimeout(viaKeys, 280);
	};
	const viaCommand = () => {
		if (done('keys')) return;
		const cmd = commandOf(el);
		if (cmd && yt.resolve(cmd)) {
			log('command ' + Object.keys(cmd).join(','));
			setTimeout(() => done('command') || viaPointer(), 1500);
			return;
		}
		viaPointer();
	};
	const viaPointer = () => {
		if (done('command')) return;
		log('pointer');
		pressYouTube(el);
		setTimeout(() => {
			if (done('pointer')) return;
			log('nothing worked');
			if (onFail) onFail();
		}, 1500);
	};
	viaKeys();
}

// For the device test and the console: what each of YouTube's buttons would do.
window.__ltCommands = (context) => {
	const snap = readYouTubeScreen(context);
	if (!snap) return null;
	return snap.actions.map((a) => {
		const c = commandOf(a.el);
		return { text: a.text, tag: a.el.tagName.toLowerCase(), command: c ? JSON.stringify(c).slice(0, 160) : null, props: Object.keys(a.el).slice(0, 12) };
	});
};

/**
 * The screen itself. ctl: { home() – back to Loltube Home, answerOnYouTube(opts) – show YouTube's own
 * screen for this one question }.
 * show({ reason, title, onDone, onBack, ignoreTexts }) keeps itself up to date while YouTube changes.
 */
export function createScreen(ctl) {
	const root = h('div', { class: 'lt-screen' });
	const box = h('div', { class: 'lt-screen-box' });
	root.appendChild(h('div', { class: 'lt-screen-glow' }));
	root.appendChild(box);
	layer('screen').appendChild(root);
	let open = false;
	let sc = null;
	let opts = null;
	let lastKey = null;
	let timer = null;
	let emptySince = 0;
	let pressedAt = 0;
	let seen = false;
	let shownAt = 0;
	let shownRoot = null;
	let shownTitle = null;

	function render(d) {
		shownRoot = d.root || null;
		shownTitle = d.title || '';
		const focusedText = (() => {
			const f = box.querySelector('.lt-focus');
			return f ? f.getAttribute('data-text') : null;
		})();
		clear(box);
		const head = h('div', { class: 'lt-screen-head' }, icon(opts.icon || 'youtube', 'lt-screen-icon'), h('span', null, opts.label || 'YouTube'));
		box.appendChild(head);
		if (d.title) box.appendChild(h('div', { class: 'lt-screen-title' }, d.title));
		const body = h('div', { class: 'lt-screen-body' });
		const textCol = h('div', { class: 'lt-screen-text' });
		for (const l of d.lines) textCol.appendChild(h('div', { class: 'lt-screen-line' + (/^(yt\.be|youtube\.com|www\.)/i.test(l) ? ' lt-screen-url' : '') }, l));
		if (d.code) textCol.appendChild(h('div', { class: 'lt-screen-code' }, d.code));
		body.appendChild(textCol);
		if (d.qr) body.appendChild(h('div', { class: 'lt-screen-qr' }, h('img', { src: d.qr, alt: '' })));
		box.appendChild(body);
		const btns = h('div', { class: 'lt-screen-buttons' });
		let first = null;
		let again = null;
		d.buttons.forEach((b, i) => {
			const el = h(
				'div',
				{ class: 'lt-f lt-btn' + (i === 0 ? ' lt-btn-primary' : '') + (b.pic ? ' lt-screen-account' : ''), data: { text: b.text } },
				b.pic ? h('img', { class: 'lt-screen-avatar', src: b.pic, alt: '' }) : null,
				h('span', null, b.text)
			);
			onActivate(el, () => {
				pressedAt = Date.now();
				// YouTube moved on: another screen, another question, or that button is gone. (Not just
				// its focus moving: a focused account tile shows the e-mail too.)
				const root = shownRoot;
				const title = shownTitle;
				activateYouTube(b.el, () => !open || shownRoot !== root || shownTitle !== title || !b.el.isConnected, b.text, () => {
					if (open) toast('YouTube didn’t react. “Answer on YouTube’s screen” lets you use the remote there.', { icon: 'info', ms: 6000 });
				});
			});
			btns.appendChild(el);
			if (!first) first = el;
			if (focusedText && focusedText === b.text) again = el;
		});
		if (ctl.answerOnYouTube) {
			// When a button here doesn't get through: answer this one question on YouTube's own screen.
			const yt = h('div', { class: 'lt-f lt-btn lt-screen-yt', data: { text: '__yt' } }, icon('youtube'), h('span', null, 'Answer on YouTube’s screen'));
			onActivate(yt, () => {
				const o = opts;
				hide();
				ctl.answerOnYouTube(o);
			});
			btns.appendChild(yt);
			if (focusedText === '__yt') again = yt;
		}
		const back = h('div', { class: 'lt-f lt-btn lt-screen-back', data: { text: '__back' } }, icon('home'), h('span', null, opts.backLabel || 'Loltube Home'));
		onActivate(back, () => goBack());
		btns.appendChild(back);
		if (focusedText === '__back') again = back;
		box.appendChild(btns);
		if (sc) setFocus(box, again || first || back);
	}

	function goBack() {
		const o = opts;
		hide();
		if (o && o.onBack) o.onBack();
		else ctl.home();
	}

	function poll() {
		if (!open) return;
		const d = describe(readYouTubeScreen(opts.context), opts);
		if (!d) {
			if (!emptySince) emptySince = Date.now();
			// Waiting for YouTube to show its screen (after "Sign in" was picked in Loltube).
			if (!seen && Date.now() - shownAt < (opts.waitMs || 0)) return;
			// YouTube moved on (signed in, picked an account, the video plays): done.
			if (Date.now() - emptySince > (opts.keepMs || 1600)) {
				const o = opts;
				hide();
				if (o.onDone) o.onDone();
			}
			return;
		}
		emptySince = 0;
		seen = true;
		if (d.key !== lastKey) {
			lastKey = d.key;
			render(d);
		}
	}

	function show(o) {
		const d = describe(readYouTubeScreen(o.context), o);
		if (!d && !o.force) return false;
		opts = o;
		lastKey = null;
		emptySince = 0;
		seen = !!d;
		shownAt = Date.now();
		if (!open) {
			open = true;
			root.classList.add('lt-visible');
			sc = openScope(box, {
				name: 'screen',
				onBack: () => goBack(),
				onKey: (key) => {
					if (key === 'red' || key === 'menu') return false;
					return false;
				},
			});
		}
		if (d) {
			lastKey = d.key;
			render(d);
		} else render({ title: o.waitTitle || 'One moment…', lines: o.waitLines || [], code: null, qr: null, buttons: [], key: '' });
		clearInterval(timer);
		timer = setInterval(poll, 700);
		return true;
	}

	function hide() {
		if (!open) return;
		open = false;
		clearInterval(timer);
		if (sc) sc.close();
		sc = null;
		root.classList.remove('lt-visible');
		opts = null;
	}

	return {
		show,
		hide,
		isOpen: () => open,
		reason: () => (opts ? opts.reason : null),
		lastPress: () => pressedAt,
	};
}

export const _test = { describe, CODE_RE, isAction };
// For quick checks from the console.
window.__ltReadYouTube = (context) => {
	const snap = readYouTubeScreen(context);
	const d = describe(snap);
	return d ? Object.assign({}, d, { buttons: d.buttons.map((b) => b.text), root: snap.root.tagName }) : null;
};

// YouTube's own pre-start screens (welcome, who's watching, sign-in offers): with Loltube's own
// sign-in they are answered "go on without an account" by themselves, so you never see them.
const PRESTART_TAG = /(welcome|account|sign-?in|identity|onboard|profile|setup|upsell)/i;
const PRESTART_TITLE = /(who.?s watching|welcome|sign in|signed in|guest|choose an account|account)/i;
const GUEST_BUTTON = /(guest|signed out|not now|skip|no thanks|maybe later|later|without|continue|get started|dismiss|close|cancel)/i;
const NOT_GUEST = /(add account|add a kid|sign in|use another|kid)/i;
// YouTube's newer welcome screen ("Sign in with Google" and a code) has no guest button: only
// "More options", and "Watch as guest" is in the list behind it.
const MORE_BUTTON = /^\s*(more options|more ways to watch|other options|more|options)\s*$/i;
let quietTry = 0;
let moreTries = [];

/** true when it found one of YouTube's start screens and pressed its "without an account" button. */
export function answerAsGuest() {
	const snap = readYouTubeScreen('start');
	const d = describe(snap);
	if (!d || !d.root) return false;
	// Only YouTube's own start pages (not its questions while a video plays, like the bot check).
	const page = d.root.parentElement && d.root.parentElement.tagName === 'YT-ROUTE';
	if (!page || !(PRESTART_TAG.test(d.root.tagName) || PRESTART_TITLE.test(d.title || ''))) return false;
	const b = d.buttons.find((x) => GUEST_BUTTON.test(x.text) && !NOT_GUEST.test(x.text));
	const root = d.root;
	if (!b) {
		const more = d.buttons.find((x) => MORE_BUTTON.test(x.text));
		const now = Date.now();
		moreTries = moreTries.filter((t) => now - t < 60000);
		if (!more || (moreTries.length >= 3 && now - quietTry >= 4000)) return false; // tried: show it after all
		if (now - quietTry < 4000) return true; // already on it
		quietTry = now;
		moreTries.push(now);
		log('start screen: "' + more.text + '" by itself, for "Watch as guest"');
		// Done once the list behind it is there (a guest button) or the screen is gone.
		const opened = () => {
			if (!root.isConnected || !findInterrupt('start')) return true;
			const now2 = describe(readYouTubeScreen('start'));
			return !!(now2 && now2.buttons.some((x) => GUEST_BUTTON.test(x.text) && !NOT_GUEST.test(x.text)));
		};
		activateYouTube(more.el, opened, more.text, null);
		return true;
	}
	if (Date.now() - quietTry < 4000) return true; // already on it
	quietTry = Date.now();
	log('start screen: "' + b.text + '" by itself');
	activateYouTube(b.el, () => !root.isConnected || !findInterrupt('start'), b.text, null);
	return true;
}
