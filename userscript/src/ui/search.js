// Search, Netflix-style: a compact on-screen keyboard made for the remote on the left (letters and
// numbers in a 6 × 6 grid, Space, Delete, Clear), suggestions or your recent searches under it,
// and the results on the right, updating while you type. On phones, tapping the search box
// brings up the phone's own keyboard (with voice typing). After a video, Back comes here again.
import * as config from '../config.js';
import * as yt from '../yt.js';
import { httpJson } from '../platform.js';
import { extractPage, fallbackThumb } from '../data.js';
import { branding } from '../features/dearrow.js';
import { h, icon, clear, img } from './dom.js';
import { layer, getMetrics } from './stage.js';
import { onActivate, setFocus, currentFocus } from './input.js';
import { openScope } from './scope.js';

const KEYS = 'abcdefghijklmnopqrstuvwxyz1234567890'.split('');
const SEARCH_DELAY = 650;

// Kept between visits: after a video you come back to the same search.
const state = { query: '', results: [], resultsFor: null, focusKey: null };

function remember(q) {
	if (!config.get('keepSearchHistory') || !q) return;
	const list = (config.get('searchHistory') || []).filter((x) => x.toLowerCase() !== q.toLowerCase());
	list.unshift(q);
	config.set('searchHistory', list.slice(0, 12));
}

/**
 * ctx: { play(card) – a video was picked (the search page closes; ctx.reopen brings it back),
 *        openCard(card) – a channel or playlist, onClose() }
 */
export function openSearch(ctx) {
	const root = h('div', { class: 'lt-search' });
	const left = h('div', { class: 'lt-sk' });
	const right = h('div', { class: 'lt-sres lt-scrolly' });
	root.appendChild(left);
	root.appendChild(right);

	// ── Search box (OK / tap: the phone's own keyboard) ──
	const input = h('input', { class: 'lt-sq-input', type: 'text', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', enterkeyhint: 'search' });
	const qText = h('span', { class: 'lt-sq-text' });
	const box = h('div', { class: 'lt-f lt-sq', data: { key: 'box' } }, icon('search', 'lt-sq-icon'), qText, h('span', { class: 'lt-sq-caret' }), input);
	onActivate(box, () => {
		input.value = state.query;
		input.focus();
		try {
			input.setSelectionRange(input.value.length, input.value.length);
		} catch (e) {
			/* ignore */
		}
	});
	input.addEventListener('input', () => setQuery(input.value));
	input.addEventListener('keydown', (ev) => {
		if (ev.keyCode === 13) {
			ev.preventDefault();
			input.blur();
			runSearch(true);
		}
	});
	input.addEventListener('blur', () => box.classList.remove('lt-typing'));
	input.addEventListener('focus', () => box.classList.add('lt-typing'));
	left.appendChild(box);

	// ── The keyboard ──
	const kb = h('div', { class: 'lt-kb' });
	const key = (k, label, cls, fn) => {
		const el = h('div', { class: 'lt-f lt-key' + (cls ? ' ' + cls : ''), data: { key: k } }, label);
		onActivate(el, () => fn());
		kb.appendChild(el);
		return el;
	};
	key('space', h('span', { class: 'lt-key-wide' }, icon('space', 'lt-key-icon'), 'Space'), 'lt-key-2', () => type(' '));
	key('del', h('span', { class: 'lt-key-wide' }, icon('backspace', 'lt-key-icon'), 'Delete'), 'lt-key-2', () => del());
	key('clear', h('span', { class: 'lt-key-wide' }, 'Clear'), 'lt-key-2', () => setQuery(''));
	for (const c of KEYS) key(c, c, '', () => type(c));
	left.appendChild(kb);

	// ── Suggestions / recent searches ──
	const sugTitle = h('div', { class: 'lt-ssug-title' });
	const sugList = h('div', { class: 'lt-ssug' });
	left.appendChild(sugTitle);
	left.appendChild(sugList);

	layer('panel').appendChild(root);
	setTimeout(() => root.classList.add('lt-in'), 10);

	let closed = false;
	let searchTimer = null;
	let sugTimer = null;
	let seq = 0;
	let sugSeq = 0;

	function type(c) {
		setQuery(state.query + c);
	}
	function del() {
		setQuery(state.query.slice(0, -1));
	}
	function setQuery(q) {
		q = q.replace(/\s+/g, ' ').replace(/^\s+/, '').slice(0, 120);
		if (q === state.query) return;
		state.query = q;
		drawQuery();
		clearTimeout(searchTimer);
		clearTimeout(sugTimer);
		searchTimer = setTimeout(() => runSearch(false), SEARCH_DELAY);
		sugTimer = setTimeout(loadSuggestions, 220);
	}
	function drawQuery() {
		qText.textContent = state.query;
		box.classList.toggle('lt-empty', !state.query);
		if (document.activeElement !== input) input.value = state.query;
	}

	// ── Suggestions ──
	function drawSuggestions(title, list, kind) {
		sugTitle.textContent = list.length ? title : '';
		clear(sugList);
		list.slice(0, getMetrics().compact ? 3 : 5).forEach((s) => {
			const el = h('div', { class: 'lt-f lt-ssug-item', data: { key: 's:' + s } }, icon(kind === 'recent' ? 'history' : 'search', 'lt-ssug-icon'), h('span', null, s));
			onActivate(el, () => {
				state.query = s;
				drawQuery();
				runSearch(true);
			});
			sugList.appendChild(el);
		});
	}
	function loadSuggestions() {
		const q = state.query.trim();
		if (!q) {
			const recent = config.get('keepSearchHistory') ? config.get('searchHistory') || [] : [];
			drawSuggestions('Recent searches', recent, 'recent');
			return;
		}
		const mine = ++sugSeq;
		httpJson('https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&q=' + encodeURIComponent(q))
			.then((r) => {
				if (mine !== sugSeq || closed) return;
				const list = (Array.isArray(r) && Array.isArray(r[1]) ? r[1] : []).filter((s) => typeof s === 'string' && s.toLowerCase() !== q.toLowerCase());
				drawSuggestions('Suggestions', list, 'suggest');
			})
			.catch(() => {
				if (mine === sugSeq && !closed) drawSuggestions('', [], 'suggest');
			});
	}

	// ── Results ──
	function drawMessage(ic, text, spin) {
		clear(right);
		right.appendChild(h('div', { class: 'lt-sres-msg' }, spin ? h('div', { class: 'lt-spinner' }) : icon(ic, 'lt-sres-msg-icon'), h('div', null, text)));
	}
	function resultCard(c, i) {
		const isChannel = c.kind === 'channel';
		const title = h('div', { class: 'lt-scard-title' }, c.title);
		const el = h(
			'div',
			{ class: 'lt-f lt-scard' + (isChannel ? ' lt-scard-channel' : ''), data: { key: 'r:' + c.key, index: i } },
			h('div', { class: 'lt-scard-thumb' }, img(c.thumb || fallbackThumb(c), fallbackThumb(c)), c.duration ? h('div', { class: 'lt-dur' + (c.kind === 'live' ? ' lt-live' : '') }, c.kind === 'live' ? 'LIVE' : c.duration) : null),
			title,
			h('div', { class: 'lt-scard-sub' }, isChannel ? 'Channel' : [c.line1, c.line2].filter(Boolean).join('  •  '))
		);
		onActivate(el, () => pick(c));
		if (config.get('deArrow') && c.videoId && !isChannel) {
			branding(c.videoId).then((b) => {
				if (b && b.title) title.textContent = b.title;
			});
		}
		return el;
	}
	function drawResults() {
		clear(right);
		const q = state.resultsFor || '';
		right.appendChild(h('div', { class: 'lt-sres-head' }, state.results.length ? 'Results for “' + q + '”' : ''));
		if (!state.results.length) {
			drawMessage('info', 'Nothing found for “' + q + '”.');
			return;
		}
		const grid = h('div', { class: 'lt-sres-grid' });
		state.results.forEach((c, i) => grid.appendChild(resultCard(c, i)));
		right.appendChild(grid);
	}
	function runSearch(now) {
		clearTimeout(searchTimer);
		const q = state.query.trim();
		if (!q) {
			state.results = [];
			state.resultsFor = null;
			drawMessage('search', 'Type with the keyboard on the left. Results show up here as you type.');
			return;
		}
		if (q === state.resultsFor && !now) return;
		const mine = ++seq;
		if (!state.results.length || state.resultsFor !== q) drawMessage('', 'Searching…', true);
		yt.search(q)
			.then((resp) => {
				if (mine !== seq || closed) return;
				const seen = {};
				const cards = [];
				for (const r of extractPage(resp).rows) {
					for (const c of r.cards) {
						if (seen[c.key] || c.kind === 'short') continue;
						seen[c.key] = 1;
						cards.push(c);
					}
				}
				state.results = cards.slice(0, 48);
				state.resultsFor = q;
				const hadFocus = right.contains(currentFocus(root));
				drawResults();
				if (hadFocus) setFocus(root, right.querySelector('.lt-scard') || keyEl('a'));
				if (now) remember(q);
			})
			.catch((e) => {
				if (mine !== seq || closed) return;
				drawMessage('info', "Couldn't search right now" + (e && e.message ? ' (' + e.message + ')' : '') + '.');
			});
	}

	function pick(c) {
		remember(state.query.trim());
		const cur = currentFocus(root);
		state.focusKey = cur && cur.getAttribute('data-key');
		const cmd = c.command || {};
		close(true);
		if (cmd.watchEndpoint && c.kind !== 'channel') ctx.play(c);
		else ctx.openCard(c);
	}

	function keyEl(k) {
		const all = root.querySelectorAll('.lt-f');
		for (let i = 0; i < all.length; i++) if (all[i].getAttribute('data-key') === k) return all[i];
		return null;
	}

	// ── Keys ──
	const sc = openScope(root, {
		name: 'search',
		onKey(k, ev) {
			// Leaving the search box: the phone's keyboard goes away.
			if (document.activeElement === input && (k === 'up' || k === 'down')) input.blur();
			if (k === 'back' && ev && ev.keyCode === 8) {
				// The Backspace key of a real keyboard deletes; the remote's Back closes.
				del();
				return true;
			}
			if (k === 'yellow') {
				del();
				return true;
			}
			if (k === 'blue') {
				type(' ');
				return true;
			}
			if (k === 'green') {
				close();
				return true;
			}
			return false;
		},
		onBack: () => close(),
	});
	sc.scope.onChar = (c) => type(c.toLowerCase());

	function close(keep) {
		if (closed) return;
		closed = true;
		clearTimeout(searchTimer);
		clearTimeout(sugTimer);
		input.blur();
		sc.close();
		root.classList.remove('lt-in');
		setTimeout(() => root.remove(), 180);
		if (!keep && ctx.onClose) ctx.onClose();
	}

	// ── Start (or come back) ──
	drawQuery();
	loadSuggestions();
	if (state.resultsFor && state.resultsFor === state.query.trim() && state.results.length) drawResults();
	else runSearch(false);
	const again = state.focusKey && keyEl(state.focusKey);
	sc.focus(again || keyEl('a'));
	state.focusKey = null;
	return { close: () => close() };
}
