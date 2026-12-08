// Layout editor: move and resize things on the screen with the remote (or a finger).
//  • Free widgets (clock, logo, notifications, speed badge): move anywhere, resize, hide.
//  • The menu, its icons, the banner, the cards and row titles: make them bigger or smaller.
// Pick what to change in the bar at the bottom, then press Move or Resize and use the arrows.
import * as config from '../config.js';
import { h, icon, clear } from './dom.js';
import { layer, stage, getMetrics } from './stage.js';
import { pushScope, onActivate, setFocus, currentFocus } from './input.js';
import { WIDGETS, widgetConf, placeStyle, updateFloating, toast } from './widgets.js';

const SIZED = {
	menu: { name: 'Menu', key: 'menuScale', min: 60, max: 180, sel: '.lt-app.lt-visible .lt-nav' },
	icons: { name: 'Menu icons', key: 'iconScale', min: 50, max: 220, sel: '.lt-app.lt-visible .lt-nav-items' },
	banner: { name: 'Banner', key: 'heroScale', min: 40, max: 160, sel: '.lt-app.lt-visible .lt-hero' },
	cards: { name: 'Cards', key: 'cardScale', min: 50, max: 200, sel: '.lt-app.lt-visible .lt-row .lt-track-wrap' },
	titles: { name: 'Row titles', key: 'rowTitleScale', min: 60, max: 180, sel: '.lt-app.lt-visible .lt-row-title' },
	text: { name: 'Text', key: 'textScale', min: 70, max: 160, sel: '.lt-app.lt-visible .lt-card-meta' },
};

const DOCKABLE = { clock: true, logo: true };
const DEFAULT_POS = { clock: { x: 94, y: 6 }, logo: { x: 5, y: 6 }, toast: { x: 96, y: 90 }, speed: { x: 4, y: 8 } };

let open = false;

export function openLayoutEditor(onDone) {
	if (open) return;
	open = true;
	// The logo stays where it is (in the menu): everything else can be moved or resized.
	const ids = Object.keys(WIDGETS)
		.filter((id) => id !== 'logo')
		.concat(Object.keys(SIZED));
	let index = 0;
	let modeName = null; // 'move' | 'resize' | null (= using the bar)

	const editorLayer = layer('editor');
	const frame = h('div', { class: 'lt-edit-frame' }, h('div', { class: 'lt-edit-tag' }));
	const previews = {
		toast: h('div', { class: 'lt-toasts lt-edit-preview' }, h('div', { class: 'lt-toast lt-toast-in' }, icon('skip'), h('span', null, 'Skipped: Sponsor'))),
		speed: h('div', { class: 'lt-float lt-speed lt-edit-preview' }, icon('speed'), h('span', null, '1.5×')),
	};
	const name = h('div', { class: 'lt-edit-name' });
	const help = h('div', { class: 'lt-edit-help' });
	const bar = h('div', { class: 'lt-edit-bar' });
	const root = h('div', { class: 'lt-editor' }, previews.toast, previews.speed, frame, h('div', { class: 'lt-edit-dock' }, h('div', { class: 'lt-edit-title' }, icon('layout'), h('span', null, 'Layout editor')), name, bar, help));
	editorLayer.appendChild(root);
	root.setAttribute('data-scope-root', '');

	function cur() {
		return ids[index];
	}

	function isWidget(id) {
		return !!WIDGETS[id];
	}

	function targetEl(id) {
		const st = stage();
		if (id === 'toast' || id === 'speed') return previews[id];
		if (id === 'clock') return st.querySelector('.lt-float-clock:not(.lt-hidden)') || st.querySelector('.lt-app.lt-visible .lt-nav-clock');
		if (id === 'logo') return st.querySelector('.lt-app.lt-visible .lt-float-logo') || st.querySelector('.lt-app.lt-visible .lt-nav-logo');
		const s = SIZED[id];
		return s ? st.querySelector(s.sel) : null;
	}

	function placePreviews() {
		placeStyle(previews.toast, 'toast', DEFAULT_POS.toast, true);
		placeStyle(previews.speed, 'speed', DEFAULT_POS.speed, true);
		previews.toast.classList.toggle('lt-dim', widgetConf('toast').hidden);
		previews.speed.classList.toggle('lt-dim', widgetConf('speed').hidden);
	}

	function drawFrame() {
		const el = targetEl(cur());
		const m = getMetrics();
		if (!el) {
			frame.style.display = 'none';
			return;
		}
		const st = stage().getBoundingClientRect();
		const r = el.getBoundingClientRect();
		frame.style.display = '';
		frame.style.left = (r.left - st.left) / m.scale - 10 + 'px';
		frame.style.top = (r.top - st.top) / m.scale - 10 + 'px';
		frame.style.width = r.width / m.scale + 20 + 'px';
		frame.style.height = r.height / m.scale + 20 + 'px';
		const top = (r.top - st.top) / m.scale;
		frame.classList.toggle('lt-tag-below', top < 70);
		root.classList.toggle('lt-dock-top', (r.top + r.height / 2 - st.top) / st.height > 0.55);
		frame.classList.toggle('lt-moving', modeName === 'move');
		frame.classList.toggle('lt-resizing', modeName === 'resize');
		frame.firstChild.textContent = label(cur());
	}

	function label(id) {
		if (isWidget(id)) {
			const c = widgetConf(id);
			return WIDGETS[id].name + ' · ' + c.scale + '%' + (c.hidden ? ' · hidden' : '');
		}
		const s = SIZED[id];
		return s.name + ' · ' + config.get(s.key) + '%';
	}

	function renderBar() {
		clear(bar);
		const id = cur();
		const btn = (ic, text, fn, cls) => {
			const b = h('div', { class: 'lt-f lt-btn lt-edit-btn' + (cls ? ' ' + cls : '') }, icon(ic), h('span', null, text));
			onActivate(b, fn);
			bar.appendChild(b);
			return b;
		};
		btn('chevronLeft', '', () => select(-1), 'lt-edit-prev');
		if (isWidget(id)) btn('move', 'Move', () => setMode('move'), 'lt-default');
		btn('resize', 'Resize', () => setMode('resize'), isWidget(id) ? null : 'lt-default');
		if (isWidget(id)) {
			const c = widgetConf(id);
			btn(c.hidden ? 'show' : 'hide', c.hidden ? 'Show' : 'Hide', () => {
				saveWidget(id, { hidden: !widgetConf(id).hidden });
				renderBar();
			});
			if (DOCKABLE[id] && c.x != null) btn('home', 'Back in the menu', () => {
				saveWidget(id, { x: null, y: null });
				renderBar();
			});
		}
		btn('reset', 'Reset', () => {
			if (isWidget(id)) saveWidget(id, { x: null, y: null, scale: 100, hidden: false });
			else config.set(SIZED[id].key, 100);
			if (!DOCKABLE[id] && isWidget(id)) saveWidget(id, DEFAULT_POS[id]);
			renderBar();
		});
		btn('check', 'Done', () => close(), 'lt-btn-primary');
		btn('chevronRight', '', () => select(1), 'lt-edit-next');
		name.textContent = (isWidget(id) ? WIDGETS[id].name : SIZED[id].name) + '  (' + (index + 1) + ' / ' + ids.length + ')';
		help.textContent =
			modeName === 'move'
				? '◀ ▲ ▼ ▶ move  ·  OK or Back when done'
				: modeName === 'resize'
					? '▲ ▶ bigger  ·  ▼ ◀ smaller  ·  OK or Back when done'
					: '‹ › pick what to change  ·  ' + (isWidget(id) ? 'Move / Resize / Hide' : 'Resize') + '  ·  Back when done';
		const def = bar.querySelector('.lt-default') || bar.querySelector('.lt-f');
		setFocus(root, def);
		setTimeout(drawFrame, 30);
	}

	function select(d) {
		index = (index + d + ids.length) % ids.length;
		modeName = null;
		renderBar();
	}

	function saveWidget(id, change) {
		const c = Object.assign(widgetConf(id), change);
		config.setIn('widgets', id, c);
		afterChange();
	}

	function afterChange() {
		placePreviews();
		updateFloating();
		window.dispatchEvent(new Event('loltube:layout-changed'));
		setTimeout(drawFrame, 30);
	}

	function setMode(m) {
		const id = cur();
		if (m === 'move' && isWidget(id)) {
			const c = widgetConf(id);
			if (c.x == null || c.y == null) {
				// Undock: start from where it is on screen now.
				const el = targetEl(id);
				const st = stage().getBoundingClientRect();
				let pos = DEFAULT_POS[id];
				if (el) {
					const r = el.getBoundingClientRect();
					pos = { x: ((r.left + r.width / 2 - st.left) / st.width) * 100, y: ((r.top + r.height / 2 - st.top) / st.height) * 100 };
				}
				saveWidget(id, { x: Math.round(pos.x * 2) / 2, y: Math.round(pos.y * 2) / 2 });
			}
		}
		modeName = m;
		bar.classList.add('lt-dim');
		renderBar();
	}

	function endMode() {
		modeName = null;
		bar.classList.remove('lt-dim');
		renderBar();
	}

	function nudge(key) {
		const id = cur();
		if (modeName === 'move') {
			const c = widgetConf(id);
			const stepX = 1;
			const stepY = 1.5;
			let x = c.x == null ? DEFAULT_POS[id].x : c.x;
			let y = c.y == null ? DEFAULT_POS[id].y : c.y;
			if (key === 'left') x -= stepX;
			if (key === 'right') x += stepX;
			if (key === 'up') y -= stepY;
			if (key === 'down') y += stepY;
			saveWidget(id, { x: Math.max(1, Math.min(99, x)), y: Math.max(1, Math.min(99, y)) });
		} else if (modeName === 'resize') {
			const bigger = key === 'up' || key === 'right';
			if (isWidget(id)) {
				const c = widgetConf(id);
				saveWidget(id, { scale: Math.max(40, Math.min(300, c.scale + (bigger ? 10 : -10))) });
			} else {
				const s = SIZED[id];
				const v = Math.max(s.min, Math.min(s.max, config.get(s.key) + (bigger ? 5 : -5)));
				config.set(s.key, v);
				afterChange();
			}
		}
	}

	// Touch: drag the frame to move a widget.
	let drag = null;
	frame.addEventListener('pointerdown', (ev) => {
		if (!isWidget(cur())) return;
		const st = stage().getBoundingClientRect();
		drag = { st };
		ev.preventDefault();
	});
	window.addEventListener('pointermove', (ev) => {
		if (!drag || !open) return;
		const x = ((ev.clientX - drag.st.left) / drag.st.width) * 100;
		const y = ((ev.clientY - drag.st.top) / drag.st.height) * 100;
		saveWidget(cur(), { x: Math.max(1, Math.min(99, Math.round(x * 2) / 2)), y: Math.max(1, Math.min(99, Math.round(y * 2) / 2)) });
	});
	window.addEventListener('pointerup', () => (drag = null));

	const closeScope = pushScope({
		name: 'layout',
		onKey(key) {
			if (modeName) {
				if (key === 'ok' || key === 'back' || key === 'longok') endMode();
				else nudge(key);
				return;
			}
			const f = currentFocus(root);
			const list = Array.prototype.slice.call(bar.querySelectorAll('.lt-f'));
			const i = list.indexOf(f);
			if (key === 'left' || key === 'right') {
				const next = list[i + (key === 'right' ? 1 : -1)];
				if (next) setFocus(root, next);
			} else if (key === 'up' || key === 'down') {
				select(key === 'down' ? 1 : -1);
			} else if (key === 'ok' || key === 'longok') {
				if (f && f.__ltActivate) f.__ltActivate(f);
			} else if (key === 'back') close();
		},
	});

	function close() {
		if (!open) return;
		open = false;
		closeScope();
		root.remove();
		toast('Layout saved', { icon: 'check' });
		window.dispatchEvent(new Event('loltube:refresh-home'));
		if (onDone && onDone.closed) onDone.closed();
	}

	placePreviews();
	renderBar();
	window.addEventListener('resize', drawFrame);
	return { close };
}
