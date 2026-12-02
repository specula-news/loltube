// Search: the TV's (or phone's) own keyboard, with suggestions like Netflix while you type, and
// results on the right that update as you go. When the search box is empty you see your recent
// searches. After a video, Back comes here again.
import * as config from '../config.js';
import * as yt from '../yt.js';
import { httpJson } from '../platform.js';
import { extractPage, fallbackThumb } from '../data.js';
import { branding } from '../features/dearrow.js';
import { h, icon, clear, img } from './dom.js';
import { layer, getMetrics } from './stage.js';
import { onActivate, setFocus, currentFocus } from './input.js';
import { openScope } from './scope.js';

const SEARCH_DELAY = 650;
const SUGGEST_DELAY = 140;

// Kept between visits: after a video you come back to the same search.
const state = { query: '', results: [], resultsFor: null, focusKey: null };

function remember(q) {
	if (!config.get('keepSearchHistory') || !q) return;
	const list = (config.get('searchHistory') || []).filter((x) => x.toLowerCase() !== q.toLowerCase());
	list.unshift(q);
	config.set('searchHistory', list.slice(0, 12));
}

/**
 * ctx: { play(card) – a video was picked (the search page closes; ctx brings it back afterwards),
 *        openCard(card) – a channel or playlist, onClose() }
 */
export function openSearch(ctx) {
	const root = h('div', { class: 'lt-search' });
	const left = h('div', { class: 'lt-sk' });
	const right = h('div', { class: 'lt-sres lt-scrolly' });
	root.appendChild(left);
	root.appendChild(right);

	// ── The search box: OK opens the TV's / phone's keyboard ──
	const input = h('input', {
		class: 'lt-sq-input',
		type: 'search',
		spellcheck: 'false',
		autocomplete: 'off',
		autocapitalize: 'off',
		enterkeyhint: 'search',
		placeholder: 'Search YouTube',
	});
	const box = h('div', { class: 'lt-f lt-sq', data: { key: 'box' } }, icon('search', 'lt-sq-icon'), input);
	const typeHint = h('div', { class: 'lt-sq-hint' }, 'OK opens the keyboard');
	onActivate(box, () => startTyping());
	input.addEventListener('input', () => setQuery(input.value));
	input.addEventListener('keydown', (ev) => {
		if (ev.keyCode === 13) {
			// The keyboard's "Search" / "Done": run it now and go to the results.
			ev.preventDefault();
			input.blur();
			runSearch(true, true);
		}
	});
	input.addEventListener('focus', () => box.classList.add('lt-typing'));
	input.addEventListener('blur', () => box.classList.remove('lt-typing'));
	left.appendChild(box);
	left.appendChild(typeHint);

	// ── Suggestions (like Netflix) / recent searches ──
	const sugTitle = h('div', { class: 'lt-ssug-title' });
	const sugList = h('div', { class: 'lt-ssug lt-scrolly' });
	left.appendChild(sugTitle);
	left.appendChild(sugList);

	layer('panel').appendChild(root);
	setTimeout(() => root.classList.add('lt-in'), 10);

	let closed = false;
	let searchTimer = null;
	let sugTimer = null;
	let seq = 0;
	let sugSeq = 0;

	function startTyping() {
		setFocus(root, box);
		input.value = state.query;
		input.focus();
		try {
			input.setSelectionRange(input.value.length, input.value.length);
		} catch (e) {
			/* ignore */
		}
	}

	function setQuery(q) {
		q = q.replace(/\s+/g, ' ').replace(/^\s+/, '').slice(0, 120);
		if (q === state.query) return;
		state.query = q;
		if (input.value !== q && document.activeElement !== input) input.value = q;
		clearTimeout(searchTimer);
		clearTimeout(sugTimer);
		searchTimer = setTimeout(() => runSearch(false), SEARCH_DELAY);
		sugTimer = setTimeout(loadSuggestions, SUGGEST_DELAY);
	}

	// ── Suggestions ──
	function drawSuggestions(title, list, kind) {
		const q = state.query.trim().toLowerCase();
		sugTitle.textContent = list.length ? title : '';
		clear(sugList);
		list.slice(0, getMetrics().compact ? 6 : 9).forEach((s) => {
			// The part you already typed stays plain, the rest stands out (like Netflix).
			const low = s.toLowerCase();
			const label = kind === 'suggest' && q && low.indexOf(q) === 0 ? [h('span', { class: 'lt-ssug-typed' }, s.slice(0, q.length)), s.slice(q.length)] : [s];
			const el = h('div', { class: 'lt-f lt-ssug-item', data: { key: 's:' + s } }, icon(kind === 'recent' ? 'history' : 'search', 'lt-ssug-icon'), h('span', { class: 'lt-ssug-text' }, label));
			onActivate(el, () => {
				state.query = s;
				input.value = s;
				runSearch(true, true);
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
		if (!state.results.length) {
			drawMessage('info', 'Nothing found for “' + q + '”.');
			return;
		}
		right.appendChild(h('div', { class: 'lt-sres-head' }, 'Results for “' + q + '”'));
		const grid = h('div', { class: 'lt-sres-grid' });
		state.results.forEach((c, i) => grid.appendChild(resultCard(c, i)));
		right.appendChild(grid);
	}
	function runSearch(now, focusResults) {
		clearTimeout(searchTimer);
		const q = state.query.trim();
		if (!q) {
			state.results = [];
			state.resultsFor = null;
			drawMessage('search', 'Type what you are looking for. Suggestions show up on the left, results here.');
			return;
		}
		if (q === state.resultsFor && state.results.length) {
			if (now) remember(q);
			if (focusResults) focusFirstResult();
			return;
		}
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
				if (focusResults || hadFocus) focusFirstResult();
				if (now) remember(q);
			})
			.catch((e) => {
				if (mine !== seq || closed) return;
				drawMessage('info', "Couldn't search right now" + (e && e.message ? ' (' + e.message + ')' : '') + '.');
			});
	}
	function focusFirstResult() {
		const first = right.querySelector('.lt-scard');
		if (first) setFocus(root, first);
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
			// Leaving the search box (a keyboard's arrows): its keyboard goes away.
			if (document.activeElement === input && (k === 'up' || k === 'down')) input.blur();
			if (k === 'back' && ev && ev.keyCode === 8 && document.activeElement !== input) {
				// A real keyboard's Backspace deletes; the remote's Back closes.
				setQuery(state.query.slice(0, -1));
				input.value = state.query;
				return true;
			}
			if (k === 'back' && document.activeElement === input) {
				input.blur();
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
	// Letters typed on a real keyboard while the box isn't active: start typing there.
	sc.scope.onChar = (c) => {
		startTyping();
		setQuery(state.query + c);
		input.value = state.query;
	};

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
	input.value = state.query;
	loadSuggestions();
	if (state.resultsFor && state.resultsFor === state.query.trim() && state.results.length) drawResults();
	else runSearch(false);
	const again = state.focusKey && keyEl(state.focusKey);
	state.focusKey = null;
	if (again) sc.focus(again);
	else startTyping(); // a fresh search: the keyboard comes up right away
	return { close: () => close() };
}
