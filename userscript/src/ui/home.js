// Loltube Home: the Lolish-style start screen over YouTube.
// Menu (top or left) · big banner · rows of cards. Picking a video hands it to YouTube's own
// player (ad-free, with SponsorBlock); Back from the player brings you here again.
import * as config from '../config.js';
import * as yt from '../yt.js';
import { extractPage, extractRowContinuation, bigThumb, fallbackThumb } from '../data.js';
import { branding } from '../features/dearrow.js';
import { h, icon, clear, img } from './dom.js';
import { layer, getMetrics, onResize } from './stage.js';
import { onActivate, setFocus, currentFocus } from './input.js';
import { openScope } from './scope.js';
import { visibleItems } from './menu.js';
import { clockEl, logoEl, widgetConf, updateFloating } from './widgets.js';
import { homeRowShown, rememberHomeRows, wantedExtraRows } from './rows.js';

const PAGE_TTL = 5 * 60 * 1000;

export function createHome(ctl) {
	const app = h('div', { class: 'lt-app' });
	const bgArt = h('img', { class: 'lt-bg-art', alt: '' });
	const bg = h('div', { class: 'lt-bg' }, bgArt, h('div', { class: 'lt-bg-shade' }));
	const nav = h('div', { class: 'lt-nav' });
	const scroll = h('div', { class: 'lt-scroll' });
	const main = h('div', { class: 'lt-main' }, scroll);
	const frame = h('div', { class: 'lt-frame' }, nav, main);
	app.appendChild(bg);
	// Over a preview video (a card stayed selected): keeps the menu and the cards readable.
	app.appendChild(h('div', { class: 'lt-preview-shade' }));
	app.appendChild(frame);
	layer('home').appendChild(app);

	const pages = {}; // menu id → { status, rows, tabs, continuation, loadedAt, error, loadingMore }
	let currentId = 'home';
	let visible = false;
	let sc = null;
	let heroIndex = 0;
	let heroTimer = null;
	let heroCards = [];
	let lastContentFocus = null;
	let scrollY = 0;
	const rowFocus = {}; // row index → card index
	const history = []; // pages opened from cards (channels…), for Back
	let pendingContentFocus = false;

	// ── Menu ─────────────────────────────────────────────────────────────────────
	function renderNav() {
		const before = nav.querySelector('.lt-focus');
		const focusedId = before && before.getAttribute('data-id');
		clear(nav);
		const pos = config.get('menuPosition');
		app.classList.toggle('lt-menu-left', pos === 'left');
		app.classList.toggle('lt-menu-top', pos !== 'left');
		app.classList.toggle('lt-no-labels', !config.get('menuLabels'));
		const logoConf = widgetConf('logo');
		if (!logoConf.hidden && (logoConf.x == null || logoConf.y == null)) nav.appendChild(logoEl('lt-nav-logo'));
		const items = h('div', { class: 'lt-nav-items' });
		for (const m of visibleItems()) {
			const el = h(
				'div',
				{ class: 'lt-f lt-nav-item' + (m.iconOnly ? ' lt-icon-only' : '') + (m.id === currentId ? ' lt-current' : ''), data: { id: m.id } },
				icon(m.icon, 'lt-nav-icon'),
				h('span', { class: 'lt-nav-label' }, m.label)
			);
			onActivate(
				el,
				() => ctl.menuSelect(m),
				() => ctl.menuEdit(m, el)
			);
			items.appendChild(el);
		}
		nav.appendChild(items);
		items.classList.add('lt-scrollx');
		if (focusedId) {
			const again = navItemEl(focusedId) || navItemEl(currentId);
			if (again) setFocus(app, again);
		}
		const end = h('div', { class: 'lt-nav-end' });
		const clockConf = widgetConf('clock');
		if (config.get('clock') && !clockConf.hidden && (clockConf.x == null || clockConf.y == null)) end.appendChild(clockEl('lt-nav-clock'));
		nav.appendChild(end);
		// Floating logo (moved in the Layout editor).
		const oldFloat = app.querySelector('.lt-float-logo');
		if (oldFloat) oldFloat.remove();
		if (!logoConf.hidden && logoConf.x != null && logoConf.y != null) {
			const fl = logoEl('lt-float lt-float-logo');
			fl.style.left = logoConf.x + '%';
			fl.style.top = logoConf.y + '%';
			fl.style.transform = 'translate(-50%,-50%) scale(' + logoConf.scale / 100 + ')';
			app.appendChild(fl);
		}
		updateFloating({ homeVisible: visible });
		fitNav();
	}

	/** When the menu doesn't fit on one line, only the current page keeps its name. */
	function fitNav() {
		const items = nav.querySelector('.lt-nav-items');
		if (!items || config.get('menuPosition') === 'left') return;
		items.classList.remove('lt-nav-tight');
		if (items.scrollWidth > items.clientWidth + 2) items.classList.add('lt-nav-tight');
	}

	function navItemEl(id) {
		return nav.querySelector('.lt-nav-item[data-id="' + id + '"]');
	}

	// ── Cards ────────────────────────────────────────────────────────────────────
	function cardEl(card, rowIndex, cardIndex) {
		const isChannel = card.kind === 'channel';
		const thumb = h('div', { class: 'lt-thumb' });
		thumb.appendChild(img(isChannel ? card.thumb : card.thumb || fallbackThumb(card), fallbackThumb(card), 'lt-thumb-img'));
		if (!isChannel) {
			thumb.appendChild(h('div', { class: 'lt-thumb-shade' }));
			if (card.duration && config.get('cardDuration')) thumb.appendChild(h('div', { class: 'lt-dur' + (card.kind === 'live' ? ' lt-live' : '') }, card.kind === 'live' ? 'LIVE' : card.duration));
			if (card.progress > 0 && config.get('cardProgress')) thumb.appendChild(h('div', { class: 'lt-prog' }, h('div', { style: { width: Math.min(100, card.progress) + '%' } })));
		}
		const titleEl = h('div', { class: 'lt-card-title' }, card.title);
		const meta = h(
			'div',
			{ class: 'lt-card-meta' },
			config.get('cardChannel') && card.line1 && !isChannel ? h('div', { class: 'lt-card-label' }, card.line1) : null,
			config.get('cardTitles') ? titleEl : null,
			config.get('cardChannel') && card.line2 ? h('div', { class: 'lt-card-sub' }, card.line2) : null
		);
		const el = h('div', { class: 'lt-f lt-card lt-card-' + card.kind, data: { row: rowIndex, index: cardIndex } }, thumb, meta);
		el.__card = card;
		onActivate(
			el,
			() => ctl.openCard(card),
			() => ctl.cardMenu(card, el)
		);
		if (config.get('deArrow') && card.videoId && (card.kind === 'video' || card.kind === 'live')) {
			branding(card.videoId).then((b) => {
				if (!b) return;
				if (b.title) {
					titleEl.textContent = b.title;
					card.title = b.title;
				}
				if (b.thumb && config.get('deArrowThumbs')) {
					const i = el.querySelector('.lt-thumb-img');
					if (i) i.src = b.thumb;
				}
			});
		}
		return el;
	}

	// ── Banner ───────────────────────────────────────────────────────────────────
	let heroEl = null;
	function renderHero(rows) {
		heroCards = [];
		// YouTube's picks first; Loltube's own rows (New uploads…) sit right below anyway.
		const src = rows.filter((r) => !r.extra).concat(rows.filter((r) => r.extra));
		for (const r of src) {
			for (const c of r.cards) {
				if ((c.kind === 'video' || c.kind === 'live') && c.videoId && heroCards.length < config.get('heroCount')) heroCards.push(c);
			}
			if (heroCards.length >= config.get('heroCount')) break;
		}
		if (!heroCards.length) return null;
		heroIndex = heroIndex % heroCards.length;
		heroEl = h('div', { class: 'lt-hero', data: { row: -1 } });
		fillHero();
		return heroEl;
	}

	function fillHero() {
		if (!heroEl) return;
		const focused = heroEl.querySelector('.lt-focus');
		const focusRole = focused && focused.getAttribute('data-role');
		clear(heroEl);
		const c = heroCards[heroIndex];
		if (!c) return;
		const art = img(bigThumb(c), fallbackThumb(c), 'lt-hero-art');
		const play = h('div', { class: 'lt-f lt-btn lt-btn-primary lt-hero-play', data: { role: 'play' } }, icon('play'), h('span', null, c.progress > 0 ? 'Resume' : 'Play'));
		onActivate(play, () => ctl.openCard(c), () => ctl.cardMenu(c, play));
		const buttons = h('div', { class: 'lt-hero-buttons' }, play);
		if (c.progress > 0) {
			const again = h('div', { class: 'lt-f lt-btn lt-hero-btn', data: { role: 'again' } }, icon('replay'), h('span', null, 'Start over'));
			onActivate(again, () => ctl.openCard(c, { fromStart: true }));
			buttons.appendChild(again);
		}
		const more = h('div', { class: 'lt-f lt-btn lt-hero-btn', data: { role: 'more' } }, icon('info'), h('span', null, 'More'));
		onActivate(more, () => ctl.cardMenu(c, more));
		buttons.appendChild(more);
		const prev = h('div', { class: 'lt-f lt-hero-arrow lt-hero-prev', data: { role: 'prev' } }, icon('chevronLeft'));
		const next = h('div', { class: 'lt-f lt-hero-arrow lt-hero-next', data: { role: 'next' } }, icon('chevronRight'));
		onActivate(prev, () => stepHero(-1));
		onActivate(next, () => stepHero(1));
		const dots = h('div', { class: 'lt-hero-dots' }, heroCards.map((_, i) => h('span', { class: i === heroIndex ? 'lt-on' : '' })));
		const label = c.kind === 'live' ? 'LIVE' : (c.line1 || 'VIDEO').toUpperCase();
		heroEl.appendChild(art);
		heroEl.appendChild(h('div', { class: 'lt-hero-scrim' }));
		heroEl.appendChild(
			h(
				'div',
				{ class: 'lt-hero-text' },
				h('div', { class: 'lt-hero-label' }, label),
				h('div', { class: 'lt-hero-title' }, c.title),
				h('div', { class: 'lt-hero-meta' }, [c.line2, c.duration && c.kind !== 'live' ? c.duration : null].filter(Boolean).join('  •  ')),
				buttons
			)
		);
		if (c.progress > 0) heroEl.appendChild(h('div', { class: 'lt-hero-badge' }, Math.round(c.progress) + '% watched'));
		heroEl.appendChild(prev);
		heroEl.appendChild(next);
		heroEl.appendChild(dots);
		if (focusRole && sc) {
			const again = heroEl.querySelector('[data-role="' + focusRole + '"]') || play;
			setFocus(app, again);
		}
		setBackground(c);
	}

	function stepHero(d) {
		if (!heroCards.length) return;
		heroIndex = (heroIndex + d + heroCards.length) % heroCards.length;
		fillHero();
		restartHeroTimer();
		const f = currentFocus(app);
		if (ctl.cardFocused && f && heroEl && heroEl.contains(f)) ctl.cardFocused(heroCards[heroIndex]);
	}

	function restartHeroTimer() {
		clearInterval(heroTimer);
		const s = Number(config.get('heroSeconds')) || 0;
		if (!s || !visible) return;
		heroTimer = setInterval(() => {
			if (app.classList.contains('lt-previewing')) return; // a preview of this one is playing
			const f = currentFocus(app);
			if (f && heroEl && heroEl.contains(f) && f.getAttribute('data-role') !== 'play') return; // you're using it
			stepHero(1);
		}, s * 1000);
	}

	let bgTimer = null;
	function setBackground(card) {
		if (!config.get('glow')) {
			bgArt.removeAttribute('src');
			return;
		}
		clearTimeout(bgTimer);
		bgTimer = setTimeout(() => {
			const src = card && card.videoId ? 'https://i.ytimg.com/vi/' + card.videoId + '/mqdefault.jpg' : card && card.thumb;
			if (src && bgArt.getAttribute('src') !== src) bgArt.src = src;
		}, 260);
	}

	// ── Page ─────────────────────────────────────────────────────────────────────
	function pageTitle(id) {
		const m = visibleItems().find((x) => x.id === id);
		return (m && m.label) || (pages[id] && pages[id].title) || '';
	}

	function findCard(card) {
		const all = scroll.querySelectorAll('.lt-card.lt-f');
		for (const el of all) if (el.__card && el.__card.key === card.key) return el;
		return null;
	}

	function columns() {
		const m = getMetrics();
		const cardW = 440 * (config.get('cardScale') / 100) * (m.compact ? 0.82 : 1);
		const avail = m.width - (config.get('menuPosition') === 'left' && !m.compact ? 360 : 0) - 120;
		return Math.max(1, Math.floor((avail + 28) / (cardW + 28)));
	}

	function visibleRows(page) {
		const hidden = config.get('hiddenRows') || [];
		const order = config.get('rowOrder') || [];
		let rows = page.rows.filter((r) => !(r.title && hidden.indexOf(r.title) >= 0));
		// Home: only the rows you picked (Settings › Home & cards › Rows on Home).
		if (currentId === 'home') rows = rows.filter((r) => homeRowShown(r.title));
		if (config.get('hideShorts')) rows = rows.filter((r) => !r.shorts);
		if (order.length) {
			const rank = (r) => {
				const i = order.indexOf(r.title);
				return i < 0 ? 1000 : i;
			};
			rows = rows.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i).map((x) => x.r);
		}
		// Grids (Subscriptions, Library…) become several rows that fit the screen.
		const out = [];
		const cols = columns();
		for (const r of rows) {
			if (!r.grid || r.cards.length <= cols) {
				out.push(r);
				continue;
			}
			for (let i = 0; i < r.cards.length; i += cols) {
				out.push({ title: i === 0 ? r.title : '', cards: r.cards.slice(i, i + cols), grid: true, part: i > 0, source: r });
			}
		}
		return out;
	}

	let renderedKey = null;
	function renderPage() {
		const pg = pages[currentId];
		renderedKey = currentId + ':' + (pg ? pg.status + ':' + pg.loadedAt : 'none');
		clear(scroll);
		scrollY = 0;
		scroll.style.transform = 'translateY(0px)';
		heroEl = null;
		const page = pages[currentId];
		app.setAttribute('data-page', currentId);
		if (currentId !== 'home') scroll.appendChild(h('div', { class: 'lt-pagehead' }, pageTitle(currentId)));
		if (!page || page.status === 'loading') {
			scroll.appendChild(skeleton());
			return;
		}
		if (page.status === 'error' || !page.rows.length) {
			scroll.appendChild(statusBox(page));
			return;
		}
		const rows = visibleRows(page);
		if (currentId === 'home' && config.get('hero')) {
			const he = renderHero(rows);
			if (he) scroll.appendChild(he);
		}
		if (page.tabs && page.tabs.length > 1 && currentId !== 'home') scroll.appendChild(tabsRow(page.tabs));
		rows.forEach((r, ri) => scroll.appendChild(rowEl(r, ri)));
		if (page.continuation) scroll.appendChild(h('div', { class: 'lt-more' }, h('div', { class: 'lt-spinner' })));
		restartHeroTimer();
	}

	/** After the last card: get new videos for this row and start again from its first card. */
	function refreshEl(r, ri) {
		const el = h(
			'div',
			{ class: 'lt-f lt-card lt-card-refresh', data: { row: ri, index: r.cards.length } },
			h(
				'div',
				{ class: 'lt-thumb lt-refresh-box' },
				icon('refresh', 'lt-refresh-icon'),
				h('div', { class: 'lt-refresh-label' }, 'Refresh'),
				h('div', { class: 'lt-refresh-sub' }, 'New videos, from the start')
			)
		);
		onActivate(el, () => refreshRow(r, el));
		return el;
	}

	function refreshRow(r, el) {
		if (el.classList.contains('lt-loading')) return;
		el.classList.add('lt-loading');
		pendingRowFocus = { title: (r.source ? r.source.title : r.title) || '' };
		load(currentId, true, true);
	}

	function rowEl(r, ri) {
		const track = h('div', { class: 'lt-track' });
		r.cards.forEach((c, ci) => track.appendChild(cardEl(c, ri, ci)));
		const isLastPart = !r.grid || !r.source || r.source.cards.indexOf(r.cards[r.cards.length - 1]) === r.source.cards.length - 1;
		if (config.get('rowRefresh') && ri !== 'tabs' && isLastPart && r.cards.length && r.cards[0].kind !== 'channel') track.appendChild(refreshEl(r, ri));
		const wrap = h('div', { class: 'lt-track-wrap' }, track);
		dragScroll(wrap, track, 'x');
		const row = h(
			'div',
			{ class: 'lt-row' + (r.grid ? ' lt-row-grid' : '') + (r.part ? ' lt-row-part' : '') + (r.cards[0] && r.cards[0].kind === 'channel' ? ' lt-row-channels' : ''), data: { row: ri } },
			r.title ? h('div', { class: 'lt-row-title' }, h('span', null, r.title), h('span', { class: 'lt-row-chev' }, '›')) : null,
			wrap
		);
		row.__row = r;
		track.__x = 0;
		return row;
	}

	function tabsRow(tabs) {
		const cards = tabs
			.filter((t) => t.endpoint && t.endpoint.browseEndpoint)
			.map((t) => ({ key: 'tab:' + t.title, kind: 'channel', title: t.title, thumb: t.thumb, command: t.endpoint, line1: '', line2: '' }));
		if (!cards.length) return h('div');
		return rowEl({ title: 'Channels', cards }, 'tabs');
	}

	function skeleton() {
		const box = h('div', { class: 'lt-skeleton' });
		if (currentId === 'home' && config.get('hero')) box.appendChild(h('div', { class: 'lt-hero lt-shimmer' }));
		for (let r = 0; r < 2; r++) {
			const track = h('div', { class: 'lt-track' });
			for (let i = 0; i < 5; i++) track.appendChild(h('div', { class: 'lt-card lt-shimmer' }, h('div', { class: 'lt-thumb' })));
			box.appendChild(h('div', { class: 'lt-row' }, h('div', { class: 'lt-row-title lt-shimmer-text' }), h('div', { class: 'lt-track-wrap' }, track)));
		}
		return box;
	}

	function statusBox(page) {
		const retry = h('div', { class: 'lt-f lt-btn lt-btn-primary lt-default' }, icon('refresh'), h('span', null, 'Try again'));
		onActivate(retry, () => load(currentId, true));
		const signedOut = yt.signedIn() === false;
		const extra = [];
		if (signedOut) {
			const signIn = h('div', { class: 'lt-f lt-btn' }, icon('account'), h('span', null, 'Sign in'));
			onActivate(signIn, () => ctl.signIn());
			extra.push(signIn);
		}
		if (config.get('youtubeScreens')) {
			const classic = h('div', { class: 'lt-f lt-btn' }, icon('youtube'), h('span', null, 'Open in YouTube'));
			onActivate(classic, () => ctl.openInClassic(currentId));
			extra.push(classic);
		}
		const text =
			page && page.status === 'error'
				? "Couldn't load this page" + (page.error ? ' (' + page.error + ')' : '') + '.'
				: page && page.def && page.def.search
					? 'No results.'
					: signedOut
						? 'Nothing here yet. Sign in to YouTube to see your videos here.'
						: 'Nothing here yet.';
		return h('div', { class: 'lt-status' }, icon('info', 'lt-status-icon'), h('div', { class: 'lt-status-text' }, text), h('div', { class: 'lt-status-buttons' }, retry, extra));
	}

	// ── Loading ──────────────────────────────────────────────────────────────────
	function menuItem(id) {
		return visibleItems().find((m) => m.id === id) || null;
	}

	let loadSeq = 0;
	let pendingRowFocus = null; // { title } after a row's Refresh

	const extrasKey = () => wantedExtraRows().map((x) => x.id).join(',');
	/** Loltube's own Home rows (New uploads, Watch later…), each from its own YouTube page. */
	async function loadExtraRows() {
		const rowsOf = async (browseId, match) => {
			const rows = extractPage(await yt.browse(browseId)).rows;
			return match ? rows.filter((r) => match.test(r.title || '')) : rows;
		};
		const one = async (x) => {
			let rows = [];
			try {
				rows = await rowsOf(x.browseId);
			} catch (e) {
				rows = [];
			}
			const count = (list) => list.reduce((n, r) => n + (r.shorts ? 0 : r.cards.length), 0);
			if (!count(rows) && x.fallback) {
				try {
					rows = await rowsOf(x.fallback.browseId, x.fallback.match);
				} catch (e) {
					rows = [];
				}
			}
			const cards = [];
			const seen = {};
			for (const r of rows) {
				if (r.shorts) continue;
				for (const c of r.cards) {
					if (seen[c.key] || c.kind === 'channel') continue;
					seen[c.key] = 1;
					cards.push(c);
				}
			}
			return cards.length ? { title: x.title, cards: cards.slice(0, 40), continuation: null, grid: false, extra: x.id } : null;
		};
		const got = await Promise.all(wantedExtraRows().map((x) => one(x).catch(() => null)));
		return got.filter(Boolean);
	}
	/** quiet: keep the page on screen while it reloads (a row's Refresh). */
	async function load(id, force, quiet) {
		const m = menuItem(id) || (id === 'home' ? { id: 'home', page: { browseId: 'default' } } : null);
		const pageDef = (m && m.page) || (pages[id] && pages[id].def);
		if (!pageDef) return;
		const old = pages[id];
		if (!force && old && (old.status === 'loading' || (old.status === 'ready' && Date.now() - old.loadedAt < PAGE_TTL))) return;
		const token = ++loadSeq;
		const title = old && old.title;
		if (quiet && old && old.status === 'ready') old.token = token;
		else {
			pages[id] = { status: 'loading', rows: [], tabs: [], continuation: null, loadedAt: 0, def: pageDef, title, token };
			if (id === currentId) renderPage();
		}
		let next;
		try {
			if (!yt.isReady()) {
				const ok = await yt.whenReady(30000);
				if (!ok) throw new Error('YouTube did not start');
			}
			const home = id === 'home' && !pageDef.search;
			const extras = home ? loadExtraRows() : null;
			const key = home ? extrasKey() : '';
			const resp = pageDef.search ? await yt.search(pageDef.search) : await yt.browse(pageDef.browseId, pageDef.params);
			const data = extractPage(resp);
			const rows = extras ? (await extras).concat(data.rows) : data.rows;
			next = { status: 'ready', rows, tabs: data.tabs, continuation: data.continuation, loadedAt: Date.now(), def: pageDef, title, extras: key };
		} catch (e) {
			next = { status: 'error', rows: [], tabs: [], continuation: null, loadedAt: 0, error: e && e.message, def: pageDef, title };
		}
		if (!pages[id] || pages[id].token !== token) return; // a newer load took over
		pages[id] = next;
		if (id === 'home' && next.status === 'ready') rememberHomeRows(next.rows.map((r) => r.title || ''));
		if (id === currentId && pendingRowFocus) {
			// Back to the first card of the row that was refreshed.
			const want = pendingRowFocus.title;
			pendingRowFocus = null;
			renderPage();
			let target = null;
			scroll.querySelectorAll('.lt-row').forEach((row) => {
				const rr = row.__row;
				if (!target && rr && ((rr.source ? rr.source.title : rr.title) || '') === want) target = row.querySelector('.lt-card.lt-f');
			});
			if (visible && sc) {
				if (target) focusContent(target);
				else focusContentStart();
			}
			return;
		}
		if (id === currentId) {
			const f = sc && currentFocus(app);
			const hadFocusInContent = f && main.contains(f);
			renderPage();
			if (visible && sc && (hadFocusInContent || !currentFocus(app) || (pendingContentFocus && f && nav.contains(f) && f.getAttribute('data-id') === currentId))) {
				focusContentStart();
			}
			pendingContentFocus = false;
		}
	}

	async function loadMore() {
		const page = pages[currentId];
		if (!page || !page.continuation || page.loadingMore) return;
		page.loadingMore = true;
		const id = currentId;
		try {
			const resp = await yt.browseContinuation(page.continuation);
			const data = extractPage(resp);
			page.rows = page.rows.concat(data.rows);
			page.continuation = data.continuation;
		} catch (e) {
			page.continuation = null;
		}
		page.loadingMore = false;
		if (id !== currentId) return;
		// Add the new rows without redrawing what's on screen (the focus stays where it is).
		const more = scroll.querySelector('.lt-more');
		if (more) more.remove();
		const rows = visibleRows(page);
		const have = scroll.querySelectorAll('.lt-row[data-row]').length - (scroll.querySelector('.lt-row[data-row="tabs"]') ? 1 : 0);
		for (let i = have; i < rows.length; i++) scroll.appendChild(rowEl(rows[i], i));
		if (page.continuation) scroll.appendChild(h('div', { class: 'lt-more' }, h('div', { class: 'lt-spinner' })));
	}

	async function loadMoreInRow(rowNode) {
		const r = rowNode.__row;
		if (!r || !r.continuation || r.loadingMore) return;
		r.loadingMore = true;
		try {
			const resp = await yt.browseContinuation(r.continuation);
			const more = extractRowContinuation(resp);
			const track = rowNode.querySelector('.lt-track');
			const ri = rowNode.getAttribute('data-row');
			const refresh = track.querySelector('.lt-card-refresh');
			more.cards.forEach((c) => {
				r.cards.push(c);
				track.insertBefore(cardEl(c, ri, r.cards.length - 1), refresh);
			});
			if (refresh) refresh.setAttribute('data-index', r.cards.length);
			r.continuation = more.continuation;
		} catch (e) {
			r.continuation = null;
		}
		r.loadingMore = false;
	}

	// ── Focus & scrolling ────────────────────────────────────────────────────────
	function rowOf(el) {
		return el && el.closest ? el.closest('.lt-row, .lt-hero') : null;
	}

	function rowsList() {
		return Array.prototype.slice.call(scroll.querySelectorAll('.lt-hero[data-row], .lt-row[data-row]'));
	}

	function focusContentStart() {
		const first = scroll.querySelector('.lt-hero .lt-hero-play') || scroll.querySelector('.lt-card.lt-f') || scroll.querySelector('.lt-status .lt-f');
		if (first) focusContent(first);
	}

	function markHero() {
		if (!heroEl) return;
		const f = currentFocus(app);
		heroEl.classList.toggle('lt-active', !!(f && heroEl.contains(f)));
	}

	function focusContent(el) {
		setFocus(app, el);
		lastContentFocus = el;
		markHero();
		// A card (or the banner) that stays selected plays a preview (Settings › Home & cards).
		if (ctl.cardFocused) ctl.cardFocused(el.__card || (heroEl && heroEl.contains(el) ? heroCards[heroIndex] : null));
		const row = rowOf(el);
		if (row && el.classList.contains('lt-card')) {
			const ri = row.getAttribute('data-row');
			rowFocus[ri] = Number(el.getAttribute('data-index'));
			scrollRowTo(row, el);
			setBackground(el.__card);
		}
		scrollToRow(row || el);
		// Near the end: fetch more.
		const list = rowsList();
		if (row && list.indexOf(row) >= list.length - 3) loadMore();
		if (row && el.classList.contains('lt-card')) {
			const cards = row.querySelectorAll('.lt-card');
			if (Number(el.getAttribute('data-index')) >= cards.length - 4) loadMoreInRow(row);
		}
	}

	function scrollRowTo(row, card) {
		const track = row.querySelector('.lt-track');
		const wrap = row.querySelector('.lt-track-wrap');
		if (!track || !wrap) return;
		const pad = 72;
		const left = card.offsetLeft;
		const right = left + card.offsetWidth;
		const viewW = wrap.offsetWidth;
		let x = track.__x || 0;
		if (left - x < pad) x = Math.max(0, left - pad);
		else if (right - x > viewW - pad) x = right - viewW + pad;
		const max = Math.max(0, track.scrollWidth - viewW + pad);
		x = Math.max(0, Math.min(x, max));
		track.__x = x;
		track.style.transform = 'translateX(' + -x + 'px)';
	}

	function scrollToRow(row) {
		if (!row || !main.contains(row)) return;
		let y;
		if (row.classList.contains('lt-hero') || row === scroll.firstChild || (row.previousSibling && row.previousSibling.classList.contains('lt-pagehead') && !row.previousSibling.previousSibling)) y = 0;
		else y = Math.max(0, row.offsetTop - 28);
		const maxY = Math.max(0, scroll.scrollHeight - main.offsetHeight + 60);
		scrollY = Math.min(y, maxY);
		scroll.style.transform = 'translateY(' + -scrollY + 'px)';
	}

	/** Where the arrows go on Home. */
	function pick(dir, cur, list) {
		const inNav = nav.contains(cur);
		const left = config.get('menuPosition') === 'left';
		if (inNav) {
			const navList = list.filter((el) => nav.contains(el));
			const forward = left ? 'down' : 'right';
			const backward = left ? 'up' : 'left';
			if (dir === forward || dir === backward) {
				const i = navList.indexOf(cur);
				return navList[i + (dir === forward ? 1 : -1)] || null;
			}
			if ((left && dir === 'right') || (!left && dir === 'down')) {
				if (lastContentFocus && lastContentFocus.isConnected && main.contains(lastContentFocus)) return lastContentFocus;
				return scroll.querySelector('.lt-hero .lt-hero-play') || scroll.querySelector('.lt-f') || null;
			}
			return null;
		}
		// In the content.
		const row = rowOf(cur);
		if (cur.classList.contains('lt-card') && (dir === 'left' || dir === 'right')) {
			const sib = dir === 'right' ? cur.nextElementSibling : cur.previousElementSibling;
			if (sib) return sib;
			if (dir === 'left' && left) return navItemEl(currentId) || nav.querySelector('.lt-f');
			return null;
		}
		if (!row && (dir === 'left' || dir === 'right')) {
			const box = cur.closest('.lt-status');
			if (box) return nearestInLine(cur, list.filter((el) => box.contains(el)), dir);
		}
		if (row && row.classList.contains('lt-hero') && (dir === 'left' || dir === 'right')) {
			const inHero = list.filter((el) => row.contains(el) && !el.classList.contains('lt-hero-arrow'));
			const n = nearestInLine(cur, inHero, dir);
			if (n) return n;
			stepHero(dir === 'right' ? 1 : -1);
			return null;
		}
		if (dir === 'up' || dir === 'down') {
			const rows = rowsList();
			const i = rows.indexOf(row);
			if (i < 0) {
				// The error / empty box: its buttons sit side by side.
				if (dir === 'up') return navItemEl(currentId) || nav.querySelector('.lt-f');
				return null;
			}
			const target = rows[i + (dir === 'down' ? 1 : -1)];
			if (!target) {
				if (dir === 'up') return left ? null : navItemEl(currentId) || nav.querySelector('.lt-f');
				return null;
			}
			if (target.classList.contains('lt-hero')) return target.querySelector('.lt-hero-play');
			const cards = target.querySelectorAll('.lt-card.lt-f');
			const ri = target.getAttribute('data-row');
			const remembered = rowFocus[ri];
			if (remembered !== undefined && cards[remembered]) return cards[remembered];
			// Same column for grids, otherwise the first card in view.
			const curIndex = Number(cur.getAttribute('data-index')) || 0;
			if (target.classList.contains('lt-row-grid') && row && row.classList.contains('lt-row-grid')) return cards[Math.min(curIndex, cards.length - 1)];
			const track = target.querySelector('.lt-track');
			const x = (track && track.__x) || 0;
			for (const c of cards) if (c.offsetLeft + c.offsetWidth / 2 >= x) return c;
			return cards[0] || null;
		}
		return null;
	}

	function nearestInLine(cur, list, dir) {
		const a = cur.getBoundingClientRect();
		let best = null;
		let bestD = Infinity;
		for (const el of list) {
			if (el === cur) continue;
			const b = el.getBoundingClientRect();
			const d = dir === 'right' ? b.left - a.left : a.left - b.left;
			if (d > 1 && d < bestD) {
				bestD = d;
				best = el;
			}
		}
		return best;
	}

	// ── Touch: swipe rows sideways, the page up and down ─────────────────────────
	function dragScroll(wrap, track, axis) {
		let start = null;
		wrap.addEventListener('pointerdown', (ev) => {
			start = { x: ev.clientX, y: ev.clientY, base: track.__x || 0, moved: false };
		});
		wrap.addEventListener('pointermove', (ev) => {
			if (!start) return;
			const s = getMetrics().scale || 1;
			const dx = (ev.clientX - start.x) / s;
			const dy = (ev.clientY - start.y) / s;
			if (!start.moved && Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy)) start.moved = true;
			if (!start.moved) return;
			const max = Math.max(0, track.scrollWidth - wrap.offsetWidth + 72);
			const x = Math.max(0, Math.min(max, start.base - dx));
			track.__x = x;
			track.style.transition = 'none';
			track.style.transform = 'translateX(' + -x + 'px)';
		});
		const end = () => {
			if (start && start.moved) {
				window.__ltDragMoved = Date.now();
				track.style.transition = '';
			}
			start = null;
		};
		wrap.addEventListener('pointerup', end);
		wrap.addEventListener('pointercancel', end);
	}

	(function verticalDrag() {
		let start = null;
		main.addEventListener('pointerdown', (ev) => {
			start = { x: ev.clientX, y: ev.clientY, base: scrollY, moved: false };
		});
		main.addEventListener('pointermove', (ev) => {
			if (!start) return;
			const s = getMetrics().scale || 1;
			const dx = (ev.clientX - start.x) / s;
			const dy = (ev.clientY - start.y) / s;
			if (!start.moved && Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) start.moved = true;
			if (!start.moved) return;
			const maxY = Math.max(0, scroll.scrollHeight - main.offsetHeight + 60);
			scrollY = Math.max(0, Math.min(maxY, start.base - dy));
			scroll.style.transition = 'none';
			scroll.style.transform = 'translateY(' + -scrollY + 'px)';
			if (maxY - scrollY < 400) loadMore();
		});
		const end = () => {
			if (start && start.moved) {
				window.__ltDragMoved = Date.now();
				scroll.style.transition = '';
			}
			start = null;
		};
		main.addEventListener('pointerup', end);
		main.addEventListener('pointercancel', end);
	})();

	onResize(() => {
		if (visible) {
			renderNav();
			const f = currentFocus(app);
			renderPage();
			if (f && nav.contains(f)) setFocus(app, f);
			else focusContentStart();
		}
	});

	// ── Public ───────────────────────────────────────────────────────────────────
	const api = {
		el: app,
		isVisible: () => visible,
		currentPage: () => currentId,
		show(opts) {
			if (visible) return;
			visible = true;
			app.classList.add('lt-visible');
			renderNav();
			if (!pages[currentId] || pages[currentId].status !== 'ready') load(currentId);
			else if (Date.now() - pages[currentId].loadedAt > PAGE_TTL) load(currentId, true);
			const pg = pages[currentId];
			if (renderedKey !== currentId + ':' + (pg ? pg.status + ':' + pg.loadedAt : 'none')) renderPage();
			sc = openScope(app, {
				name: 'home',
				pick,
				onMove: (dir, from, to) => {
					if (main.contains(to)) {
						focusContent(to);
						return false;
					}
					setTimeout(markHero, 0);
					if (ctl.cardFocused) ctl.cardFocused(null);
					return true;
				},
				onBack: () => ctl.homeBack(),
				onKey: (key) => {
					if (key === 'red' || key === 'menu') {
						ctl.openSettings();
						return true;
					}
					if (key === 'green') {
						ctl.greenKey();
						return true;
					}
					return false;
				},
			});
			const target = (opts && opts.focusMenu) || !lastContentFocus ? null : lastContentFocus;
			if (target && target.isConnected) focusContent(target);
			else {
				const cur = navItemEl(currentId);
				if (pages[currentId] && pages[currentId].status === 'ready') focusContentStart();
				else {
					if (cur) setFocus(app, cur);
					pendingContentFocus = true;
				}
			}
			restartHeroTimer();
			updateFloating({ homeVisible: true });
		},
		/** A preview video plays behind Home. */
		setPreviewing(on) {
			app.classList.toggle('lt-previewing', !!on);
		},
		hide() {
			if (!visible) return;
			visible = false;
			app.classList.remove('lt-previewing');
			if (ctl.cardFocused) ctl.cardFocused(null);
			app.classList.remove('lt-visible');
			clearInterval(heroTimer);
			if (sc) sc.close();
			sc = null;
			updateFloating({ homeVisible: false });
		},
		openPage(id, focus) {
			history.length = 0;
			pendingRowFocus = null;
			currentId = id;
			lastContentFocus = null;
			for (const k in rowFocus) delete rowFocus[k];
			heroIndex = 0;
			renderNav();
			load(id);
			renderPage();
			if (focus === 'content' && pages[id] && pages[id].status === 'ready') focusContentStart();
			else {
				const el = navItemEl(id);
				if (el) setFocus(app, el);
			}
		},
		/** Opens a YouTube page (a channel, a playlist) inside Loltube. */
		openBrowse(title, browseEndpoint) {
			const id = 'b:' + browseEndpoint.browseId;
			const def = { browseId: browseEndpoint.browseId, params: browseEndpoint.params || null };
			if (currentId !== id) history.push({ id: currentId, focus: lastContentFocus });
			pages[id] = { status: 'loading', rows: [], tabs: [], continuation: null, loadedAt: 0, def, title };
			currentId = id;
			lastContentFocus = null;
			pendingContentFocus = true;
			renderNav();
			renderPage();
			load(id, true);
		},
		/** Search results as a Loltube page. */
		openSearch(query) {
			const id = 's:' + query;
			const def = { search: query };
			if (currentId !== id && currentId.indexOf('s:') !== 0) history.push({ id: currentId, focus: lastContentFocus });
			pages[id] = { status: 'loading', rows: [], tabs: [], continuation: null, loadedAt: 0, def, title: '“' + query + '”' };
			currentId = id;
			lastContentFocus = null;
			pendingContentFocus = true;
			renderNav();
			renderPage();
			load(id, true);
		},
		/** Back from a channel page to where you were. False when there is nothing to go back to. */
		back() {
			const prev = history.pop();
			if (!prev) return false;
			currentId = prev.id;
			renderNav();
			renderPage();
			const again = prev.focus && prev.focus.__card ? findCard(prev.focus.__card) : null;
			if (again) focusContent(again);
			else focusContentStart();
			return true;
		},
		inSubPage: () => history.length > 0,
		/** Row titles on screen now (for the "Rows on Home" chooser). */
		rowTitles() {
			const pg = pages[currentId];
			return pg && pg.rows ? pg.rows.map((r) => r.title || '') : [];
		},
		refresh(opts) {
			renderNav();
			// Loltube's own rows switched on or off: Home needs those pages.
			const hp = pages.home;
			if (currentId === 'home' && hp && hp.status === 'ready' && (hp.extras || '') !== extrasKey()) {
				if (opts && opts.content) pendingContentFocus = true;
				load('home', true, true);
			}
			renderPage();
			if (visible && sc) {
				if (opts && opts.content) return focusContentStart();
				const cur = navItemEl(currentId);
				if (cur) setFocus(app, cur);
			}
		},
		renderNav,
		focusMenuItem(id) {
			const el = navItemEl(id);
			if (el) setFocus(app, el);
		},
		reload() {
			load(currentId, true);
		},
	};
	return api;
}
