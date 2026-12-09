// Loltube Home: the Lolish-style start screen over YouTube.
// Menu (top or left) · big banner · rows of cards. Picking a video hands it to YouTube's own
// player (ad-free, with SponsorBlock); Back from the player brings you here again.
import * as config from '../config.js';
import * as yt from '../yt.js';
import { extractPage, extractRowContinuation, bigThumb, fallbackThumb } from '../data.js';
import { branding } from '../features/dearrow.js';
import { h, icon, clear, img } from './dom.js';
import { layer, getMetrics, onResize, stage } from './stage.js';
import { onActivate, setFocus, currentFocus } from './input.js';
import { openScope } from './scope.js';
import { visibleItems } from './menu.js';
import { clockEl, logoEl, widgetConf, updateFloating } from './widgets.js';
import { homeRowShown, rememberHomeRows, wantedSections, sectionOf } from './rows.js';
import * as auth from '../auth.js';
import { openDialog } from './dialog.js';

const PAGE_TTL = 5 * 60 * 1000;

export function createHome(ctl) {
	const app = h('div', { class: 'lt-app' });
	// The artwork glow: the picture shrunk to a few pixels on a canvas and stretched back up,
	// which looks like a big blur but costs a slow TV nothing (a CSS blur of the whole screen did).
	const bgArt = h('canvas', { class: 'lt-bg-art', width: 32, height: 18 });
	const bgCtx = bgArt.getContext ? bgArt.getContext('2d') : null;
	let bgSrc = null;
	const bg = h('div', { class: 'lt-bg' }, bgArt, h('div', { class: 'lt-bg-shade' }));
	const nav = h('div', { class: 'lt-nav' });
	const scroll = h('div', { class: 'lt-scroll' });
	const main = h('div', { class: 'lt-main' }, scroll);
	const frame = h('div', { class: 'lt-frame' }, nav, main);
	app.appendChild(bg);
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
	let pvBox = null; // the preview box (see previewBox)
	let pvRowKey = null; // the row the preview plays under: Down from it selects the box
	let pvBar = null;
	let pvLeft = null;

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
		// Who is signed in (Loltube's own sign-in), like the profile picture in Lolish's Project.
		if (config.get('navAvatar')) {
			const a = auth.account();
			const pic = a && a.photo ? h('img', { class: 'lt-nav-avatar-img', src: a.photo, alt: '' }) : a && a.name ? h('span', { class: 'lt-nav-avatar-letter' }, a.name.trim().charAt(0).toUpperCase()) : icon('account');
			const av = h('div', { class: 'lt-f lt-nav-avatar' + (auth.signedIn() ? ' lt-signed-in' : ''), data: { id: 'account' } }, pic);
			onActivate(av, () => ctl.account());
			end.appendChild(av);
		}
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
		const src = rows.filter((r) => r.section === 'recommended').concat(rows.filter((r) => r.section !== 'recommended'));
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
			if (app.classList.contains('lt-pv-on')) return; // a preview of this one is playing
			const f = currentFocus(app);
			if (f && heroEl && heroEl.contains(f) && f.getAttribute('data-role') !== 'play') return; // you're using it
			stepHero(1);
		}, s * 1000);
	}

	let bgTimer = null;
	function setBackground(card) {
		if (!config.get('glow')) {
			bgSrc = null;
			bgArt.classList.remove('lt-on');
			return;
		}
		clearTimeout(bgTimer);
		bgTimer = setTimeout(() => {
			const src = card && card.videoId ? 'https://i.ytimg.com/vi/' + card.videoId + '/mqdefault.jpg' : card && card.thumb;
			if (!src || src === bgSrc || !bgCtx) return;
			bgSrc = src;
			const im = new Image();
			im.onload = () => {
				if (bgSrc !== src) return;
				try {
					bgCtx.clearRect(0, 0, 32, 18);
					bgCtx.drawImage(im, 0, 0, 32, 18);
					bgArt.classList.add('lt-on');
				} catch (e) {
					bgArt.classList.remove('lt-on');
				}
			};
			im.src = src;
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
		// Home: Loltube's sections (already only the ones you picked) and YouTube's rows you ticked.
		if (currentId === 'home') rows = rows.filter((r) => r.section || homeRowShown(r.title));
		if (config.get('hideShorts')) rows = rows.filter((r) => !r.shorts);
		if (order.length) {
			const rank = (r) => {
				const i = order.indexOf(r.title);
				// Newest uploads stays first unless you moved it yourself.
				return i < 0 ? (r.section === 'recent' ? -1 : 1000) : i;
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

	/** Why Newest uploads is empty although you are signed in, in plain words (and the details for a photo). */
	function whyText(why) {
		why = why || {};
		const d = why.direct || {};
		let reason;
		if (d.error === 'signin-expired') reason = 'Your sign-in ran out and could not be renewed. Sign in again.';
		else if (why.signedIn === 'no' && d.signedIn === 'no') reason = 'YouTube answered as if you were signed out. Sign in again.';
		else if (why.error && d.error) reason = 'YouTube did not answer (' + why.error + ').';
		else reason = 'YouTube sent no videos from your subscriptions.';
		const details = ['page: ' + (why.signedIn || '?') + (why.shapes ? ' · ' + why.shapes : '') + (why.error ? ' · ' + why.error : ''),
			'direct: ' + (d.signedIn || '?') + (d.shapes ? ' · ' + d.shapes : '') + (d.error ? ' · ' + d.error : '')].join('\n');
		return { reason, details };
	}

	/** Newest uploads, signed in, but empty: why, with Try again / Sign in again. */
	function problemCardEl(r, ri) {
		const p = r.problem;
		const el = h(
			'div',
			{ class: 'lt-f lt-card lt-card-refresh lt-card-signin lt-card-problem', data: { row: ri, index: 0 } },
			h('div', { class: 'lt-thumb lt-refresh-box' }, icon('info', 'lt-refresh-icon'), h('div', { class: 'lt-refresh-label' }, 'Couldn\u2019t load'), h('div', { class: 'lt-refresh-sub' }, p.reason))
		);
		onActivate(el, () =>
			openDialog({
				title: 'Newest uploads',
				subtitle: p.reason,
				icon: 'info',
				body: h('div', { class: 'lt-jf-status' }, p.details),
				items: [
					{ label: 'Try again', icon: 'refresh', onSelect: () => refreshRow(r, el) },
					{ label: 'Sign in again', icon: 'account', hint: 'With a new code on your phone', onSelect: () => ctl.signIn() },
				],
				wide: true,
			})
		);
		return el;
	}

	/** Newest uploads without an account: a card that signs you in. */
	function signInCardEl(ri) {
		const el = h(
			'div',
			{ class: 'lt-f lt-card lt-card-refresh lt-card-signin', data: { row: ri, index: 0 } },
			h('div', { class: 'lt-thumb lt-refresh-box' }, icon('account', 'lt-refresh-icon'), h('div', { class: 'lt-refresh-label' }, 'Sign in'), h('div', { class: 'lt-refresh-sub' }, 'New videos from your subscriptions'))
		);
		onActivate(el, () => ctl.signIn());
		return el;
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
		if (r.signIn) track.appendChild(signInCardEl(ri));
		if (r.problem) track.appendChild(problemCardEl(r, ri));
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
		const signedOut = yt.signedIn() !== true;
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

	const signedInNow = () => auth.signedIn() || yt.signedIn() === true;
	const sectionsKey = () => wantedSections().map((x) => x.id).join(',') + (config.get('youtubeRows') ? '+yt' : '') + (signedInNow() ? '+me' : '');

	/** Every card of these rows, once, that passes keep(card). */
	function cardsOf(rows, keep, seen) {
		const out = [];
		for (const r of rows) {
			for (const c of r.cards) {
				if (seen[c.key] || !keep(c, r)) continue;
				seen[c.key] = 1;
				out.push(c);
			}
		}
		return out;
	}

	/** The sections that come from YouTube pages of their own (Newest uploads, Watch later…). */
	async function loadSectionPages() {
		const out = { __why: {} };
		if (!signedInNow()) return out;
		const rowsOf = async (browseId, match) => {
			const rows = extractPage(await yt.browse(browseId)).rows;
			return match ? rows.filter((r) => match.test(r.title || '')) : rows;
		};
		const videos = (rows) => cardsOf(rows, (c, r) => !r.shorts, {}).length;
		await Promise.all(
			wantedSections()
				.filter((x) => x.browseId)
				.map(async (x) => {
					let rows = [];
					const why = { signedIn: null, shapes: '', error: '' };
					try {
						const resp = await yt.browse(x.browseId);
						rows = extractPage(resp).rows;
						why.signedIn = yt.answeredSignedIn(resp);
						why.shapes = yt.shapesOf(resp);
					} catch (e) {
						rows = [];
						why.error = (e && e.message) || String(e);
					}
					// Empty through YouTube's TV page (it runs as a guest): ask YouTube straight, with Loltube's sign-in.
					if (!videos(rows)) {
						try {
							const resp = await yt.browseSignedIn(x.browseId);
							const direct = extractPage(resp).rows;
							why.direct = { signedIn: yt.answeredSignedIn(resp), shapes: yt.shapesOf(resp) };
							if (videos(direct)) rows = direct;
						} catch (e) {
							why.direct = { error: (e && e.message) || String(e) };
						}
					}
					if (!videos(rows)) out.__why[x.id] = why;
					if (!cardsOf(rows, (c, r) => !r.shorts, {}).length && x.fallback) {
						try {
							rows = await rowsOf(x.fallback.browseId, x.fallback.match);
						} catch (e) {
							rows = [];
						}
					}
					out[x.id] = cardsOf(rows, (c, r) => !r.shorts && c.kind !== 'channel', {}).slice(0, 40);
				})
		);
		return out;
	}

	const isVideo = (c) => c.kind === 'video' || c.kind === 'live';

	/** Loltube Home: its sections under their own headings, then YouTube's rows if you want them. */
	function buildHome(feedRows, pagesBySection, feedMore) {
		const out = [];
		const seen = {};
		for (const s of wantedSections()) {
			let cards = [];
			const row = { title: s.title, cards, continuation: null, grid: false, section: s.id };
			if (s.browseId) {
				if (s.id === 'recent' && !signedInNow()) {
					row.signIn = true;
					out.push(row);
					continue;
				}
				cards = cardsOf([{ cards: pagesBySection[s.id] || [] }], () => true, seen);
				// Signed in but nothing came: keep the row and say why, instead of hiding it.
				if (!cards.length && s.id === 'recent') {
					row.problem = whyText(pagesBySection.__why && pagesBySection.__why[s.id]);
					out.push(row);
					continue;
				}
			} else if (s.id === 'recommended') {
				cards = cardsOf(feedRows, (c, r) => !r.shorts && c.kind === 'video', seen).slice(0, 40);
				row.feedMore = feedMore;
			} else if (s.id === 'shorts') {
				cards = cardsOf(feedRows, (c, r) => r.shorts || c.kind === 'short', seen).slice(0, 40);
				row.shorts = true;
			} else if (s.id === 'live') {
				cards = cardsOf(feedRows, (c) => c.kind === 'live', seen).slice(0, 40);
			}
			if (!cards.length) continue;
			row.cards = cards;
			out.push(row);
		}
		if (config.get('youtubeRows')) for (const r of feedRows) if (r.title && !sectionOf(r.title)) out.push(r);
		return out;
	}

	/** More videos for Recommended: the next page of YouTube's Home. */
	async function moreFeed(r) {
		const data = extractPage(await yt.browseContinuation(r.feedMore));
		r.feedMore = data.continuation;
		const have = {};
		for (const c of r.cards) have[c.key] = 1;
		return cardsOf(data.rows, (c, row) => !row.shorts && c.kind === 'video', have);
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
			if (home) await auth.ready();
			const sectionPages = home ? loadSectionPages() : null;
			const key = home ? sectionsKey() : '';
			const resp = pageDef.search ? await yt.search(pageDef.search) : await yt.browse(pageDef.browseId, pageDef.params);
			let data = extractPage(resp);
			let direct = false;
			// Nothing (or for Newest uploads: no videos) through YouTube's TV page: ask YouTube straight, signed in.
			const empty = (d) => (pageDef.newest ? !newestRow(d.rows).cards.length : !d.rows.some((r) => r.cards.length));
			if (!home && !pageDef.search && signedInNow() && empty(data)) {
				try {
					const again = extractPage(await yt.browseSignedIn(pageDef.browseId, pageDef.params));
					if (!empty(again)) {
						data = again;
						direct = true;
					}
				} catch (e) {
					/* keep what the TV page gave */
				}
			}
			let rows = data.rows;
			let continuation = data.continuation;
			if (pageDef.newest) {
				const grid = newestRow(rows);
				rows = grid.cards.length ? [grid] : [];
			}
			if (home) {
				// One more page of YouTube's Home, so Recommended and Shorts have enough to show.
				let feedRows = data.rows;
				if (continuation && feedRows.reduce((n, r) => n + r.cards.length, 0) < 40) {
					try {
						const more = extractPage(await yt.browseContinuation(continuation));
						feedRows = feedRows.concat(more.rows);
						continuation = more.continuation;
					} catch (e) {
						/* the first page is enough */
					}
				}
				rememberHomeRows(feedRows.map((r) => r.title || ''));
				rows = buildHome(feedRows, await sectionPages, continuation);
				if (!config.get('youtubeRows')) continuation = null;
			}
			next = { status: 'ready', rows, tabs: pageDef.newest ? [] : data.tabs, continuation, loadedAt: Date.now(), def: pageDef, title, sections: key, direct };
		} catch (e) {
			next = { status: 'error', rows: [], tabs: [], continuation: null, loadedAt: 0, error: e && e.message, def: pageDef, title };
		}
		if (!pages[id] || pages[id].token !== token) return; // a newer load took over
		pages[id] = next;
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
		if (page && page.def && page.def.newest) return loadMoreNewest(page);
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

	/** Newest uploads (menu page): every video from your subscriptions in one grid, newest first. */
	function newestRow(rows) {
		const cards = cardsOf(rows, (c, r) => !r.shorts && isVideo(c), {});
		const more = rows.find((r) => r.grid && r.continuation) || rows.find((r) => r.continuation && !r.shorts);
		return { title: '', cards, grid: true, continuation: more ? more.continuation : null, newest: true };
	}

	/** More of Newest uploads: added to the same grid; its last, unfinished line is drawn again. */
	async function loadMoreNewest(page) {
		const grid = page.rows[0];
		if (!grid || page.loadingMore || !(grid.continuation || page.continuation)) return;
		page.loadingMore = true;
		const id = currentId;
		const next = page.direct ? yt.browseContinuationSignedIn : yt.browseContinuation;
		let cards = [];
		try {
			if (grid.continuation) {
				const more = extractRowContinuation(await next(grid.continuation));
				grid.continuation = more.continuation;
				cards = more.cards;
			} else {
				const data = extractPage(await next(page.continuation));
				page.continuation = data.continuation;
				const r = newestRow(data.rows);
				cards = r.cards;
				if (r.continuation) grid.continuation = r.continuation;
			}
		} catch (e) {
			grid.continuation = null;
			page.continuation = null;
		}
		const have = {};
		for (const c of grid.cards) have[c.key] = 1;
		const add = cards.filter((c) => isVideo(c) && !have[c.key] && (have[c.key] = 1));
		for (const c of add) grid.cards.push(c);
		page.loadingMore = false;
		const spinner = scroll.querySelector('.lt-more');
		if (id !== currentId || pages[id] !== page) return;
		if (!(grid.continuation || page.continuation) && spinner) spinner.remove();
		if (!add.length) return;
		const drawn = Array.prototype.slice.call(scroll.querySelectorAll('.lt-row[data-row]'));
		const last = drawn[drawn.length - 1];
		const rows = visibleRows(page);
		let from = drawn.length;
		if (last && last.__row && last.__row.cards.length < columns()) from = drawn.length - 1;
		const f = currentFocus(app);
		const refocus = f && last && last.contains(f) && f.__card ? f.__card.key : null;
		for (let i = from; i < drawn.length; i++) drawn[i].remove();
		for (let i = from; i < rows.length; i++) {
			const el = rowEl(rows[i], i);
			if (spinner && spinner.isConnected) scroll.insertBefore(el, spinner);
			else scroll.appendChild(el);
		}
		if (refocus) {
			const again = findCard({ key: refocus });
			if (again) focusContent(again);
		}
	}

	async function loadMoreInRow(rowNode) {
		const r = rowNode.__row;
		if (!r || r.newest || !(r.continuation || r.feedMore) || r.loadingMore) return;
		r.loadingMore = true;
		const endCard = rowNode.querySelector('.lt-track > .lt-card-refresh');
		if (endCard) endCard.classList.add('lt-loading');
		try {
			let cards;
			if (r.feedMore) cards = await moreFeed(r);
			else {
				const more = extractRowContinuation(await yt.browseContinuation(r.continuation));
				cards = more.cards;
				r.continuation = more.continuation;
			}
			const track = rowNode.querySelector('.lt-track');
			const ri = rowNode.getAttribute('data-row');
			const refresh = track.querySelector('.lt-card-refresh');
			cards.forEach((c) => {
				r.cards.push(c);
				track.insertBefore(cardEl(c, ri, r.cards.length - 1), refresh);
			});
			if (refresh) refresh.setAttribute('data-index', r.cards.length);
		} catch (e) {
			r.continuation = null;
			r.feedMore = null;
		}
		r.loadingMore = false;
		if (endCard && endCard.isConnected) endCard.classList.remove('lt-loading');
	}

	/** Takes the preview box away; if it was selected, back to the card it was opened from. */
	function dropPreviewBox() {
		app.classList.remove('lt-pv-on');
		pvRowKey = null;
		if (!pvBox) return;
		const had = pvBox.classList.contains('lt-focus');
		pvBox.remove();
		pvBox = null;
		if (had && visible && lastContentFocus && lastContentFocus.isConnected) {
			setFocus(app, lastContentFocus);
			markHero();
		}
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

	/** Which row this is, on which page (a playing preview keeps going while you stay in its row). */
	function rowKeyOf(row) {
		return row && row.classList.contains('lt-row') && row.hasAttribute('data-row') ? currentId + ':' + row.getAttribute('data-row') : null;
	}

	function focusContent(el) {
		setFocus(app, el);
		lastContentFocus = el;
		markHero();
		const row = rowOf(el);
		// A card (or the banner) that stays selected plays a preview (Settings › Home & cards).
		if (ctl.cardFocused) ctl.cardFocused(el.__card || (heroEl && heroEl.contains(el) ? heroCards[heroIndex] : null), rowKeyOf(row));
		if (row && el.classList.contains('lt-card')) {
			const ri = row.getAttribute('data-row');
			rowFocus[ri] = Number(el.getAttribute('data-index'));
			scrollRowTo(row, el);
			setBackground(el.__card);
		}
		scrollToRow(row || el, el);
		// Near the end: fetch more.
		const list = rowsList();
		if (row && list.indexOf(row) >= list.length - 3) loadMore();
		if (row && el.classList.contains('lt-card')) {
			const cards = row.querySelectorAll('.lt-card');
			if (Number(el.getAttribute('data-index')) >= cards.length - 8) loadMoreInRow(row);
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

	/** Top of el inside the scrolling page (offsets added up, so it works whatever sits in between). */
	function topInScroll(el) {
		let y = 0;
		for (let n = el; n && n !== scroll; n = n.offsetParent) {
			if (!scroll.contains(n)) return null;
			y += n.offsetTop;
		}
		return y;
	}

	/** The row's title at the top; and whatever happens, the selected card itself fully on screen. */
	function scrollToRow(row, el) {
		if (!row || !main.contains(row)) return;
		let y;
		if (row.classList.contains('lt-hero') || row === scroll.firstChild || (row.previousSibling && row.previousSibling.classList.contains('lt-pagehead') && !row.previousSibling.previousSibling)) y = 0;
		else y = Math.max(0, (topInScroll(row) ?? row.offsetTop) - 28);
		const viewH = main.offsetHeight;
		let maxY = Math.max(0, scroll.scrollHeight - viewH + 60);
		const top = el && el !== row ? topInScroll(el) : null;
		if (top != null && viewH > 0) {
			const margin = 48; // room for the selected card's zoom and its glow
			const bottom = top + el.offsetHeight;
			if (bottom + margin > y + viewH) y = bottom + margin - viewH;
			if (top - margin < y) y = Math.max(0, top - margin);
			maxY = Math.max(maxY, bottom + margin - viewH); // never stop short of the selected card
		}
		scrollY = Math.max(0, Math.min(y, maxY));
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
		// The preview box (Down from its row): Up goes back to the row, Down on to the next row.
		if (pvBox && cur === pvBox) {
			const back = lastContentFocus && lastContentFocus.isConnected && main.contains(lastContentFocus) ? lastContentFocus : null;
			if (!back) return null;
			if (dir === 'up') return back;
			if (dir === 'down') return rowStep('down', back, rowOf(back));
			return null;
		}
		// In the content.
		const row = rowOf(cur);
		if (dir === 'down' && pvBox && pvBox.isConnected && pvRowKey && rowKeyOf(row) === pvRowKey) return pvBox;
		if (cur.classList.contains('lt-card') && (dir === 'left' || dir === 'right')) {
			const sib = dir === 'right' ? cur.nextElementSibling : cur.previousElementSibling;
			// The end of what has loaded while more is on its way (holding Right): stay on this card
			// instead of landing on Refresh; the next Right goes on once the new videos are there.
			const r = row && row.__row;
			if (dir === 'right' && r && !r.grid && !r.newest && (r.loadingMore || r.continuation || r.feedMore) && (!sib || sib.classList.contains('lt-card-refresh'))) {
				loadMoreInRow(row);
				return null;
			}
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
		if (dir === 'up' || dir === 'down') return rowStep(dir, cur, row);
		return null;
	}

	/** Up or down from cur (in row) to the row above or below. */
	function rowStep(dir, cur, row) {
		const left = config.get('menuPosition') === 'left';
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
					if (pvBox && to === pvBox) {
						// Down to the preview box: it keeps playing; OK opens it full screen.
						setTimeout(markHero, 0);
						return true;
					}
					setTimeout(markHero, 0);
					if (ctl.cardFocused) ctl.cardFocused(null);
					return true;
				},
				onBack: () => {
					// On the preview box: back to its row (the preview keeps playing).
					if (pvBox && currentFocus(app) === pvBox && lastContentFocus && lastContentFocus.isConnected) return focusContent(lastContentFocus);
					ctl.homeBack();
				},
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
		/**
		 * The preview box next to the card you're on (or in the banner). Returns where the video
		 * goes, in screen pixels; null takes the box away.
		 */
		previewBox(card, rowKey) {
			dropPreviewBox();
			const f = card && currentFocus(app);
			if (!f) return null;
			const m = getMetrics();
			const sr = stage().getBoundingClientRect();
			const toD = (r) => ({ left: (r.left - sr.left) / m.scale, top: (r.top - sr.top) / m.scale, right: (r.right - sr.left) / m.scale, bottom: (r.bottom - sr.top) / m.scale });
			const W = m.width;
			const H = m.height;
			const INFO = 116;
			let x;
			let y;
			let bw;
			let bh;
			const inHero = heroEl && heroEl.contains(f);
			if (inHero) {
				// In the banner: the right side of it, next to the title.
				const hr = toD(heroEl.getBoundingClientRect());
				bh = Math.min(hr.bottom - hr.top - 80, ((hr.right - hr.left) * 0.5 * 9) / 16);
				bw = (bh * 16) / 9;
				x = hr.right - bw - 50;
				y = hr.top + 30;
			} else {
				const fr = toD(f.getBoundingClientRect());
				const navR = toD(nav.getBoundingClientRect());
				const topLimit = config.get('menuPosition') === 'left' ? 30 : navR.bottom + 16;
				const below = H - fr.bottom - 24;
				const above = fr.top - topLimit - 24;
				const room = Math.max(below, above) - INFO - 10;
				bh = Math.max(260, Math.min(600, room));
				bw = (bh * 16) / 9;
				if (bw > W - 120) {
					bw = W - 120;
					bh = (bw * 9) / 16;
				}
				x = Math.max(60, Math.min(W - 60 - bw, (fr.left + fr.right) / 2 - bw / 2));
				y = below >= above ? fr.bottom + 20 : fr.top - 20 - INFO - bh;
				y = Math.max(topLimit, Math.min(H - bh - INFO - 10, y));
			}
			const frame = h('div', { class: 'lt-pvbox-frame', style: { width: bw + 'px', height: bh + 'px' } }, h('div', { class: 'lt-spinner' }));
			pvBar = h('div', { class: 'lt-pvbox-bar' }, h('div'));
			pvLeft = h('span', { class: 'lt-pvbox-left' });
			pvBox = h(
				'div',
				{ class: 'lt-f lt-pvbox', style: { left: x + 'px', top: y + 'px', width: bw + 'px' } },
				frame,
				h(
					'div',
					{ class: 'lt-pvbox-info' + (inHero ? ' lt-pvbox-info-hero' : '') },
					h('div', { class: 'lt-pvbox-title' }, card.title || ''),
					h('div', { class: 'lt-pvbox-meta' }, h('span', null, [card.line1, card.line2].filter(Boolean).join('  •  ')), pvLeft),
					pvBar
				)
			);
			// Plays on while you browse its row (unless it opens by itself, Settings › Home & cards):
			// Down selects the box, OK opens it full screen; Up stops it.
			if (!(Number(config.get('previewOpen')) > 0)) {
				pvBar.style.display = 'none';
				pvLeft.textContent = inHero ? 'OK: watch' : 'Down, OK: full screen  ·  Up: stop';
			}
			onActivate(pvBox, () => ctl.openPreview && ctl.openPreview());
			pvRowKey = inHero ? null : rowKey || null;
			app.appendChild(pvBox);
			app.classList.add('lt-pv-on');
			const fr2 = frame.getBoundingClientRect();
			return { left: fr2.left, top: fr2.top, width: fr2.width, height: fr2.height };
		},
		/** How far the preview is before it opens in the player. */
		previewProgress(frac, secondsLeft) {
			if (!pvBox) return;
			pvBar.firstChild.style.width = Math.max(0, Math.min(100, frac * 100)) + '%';
			pvLeft.textContent = secondsLeft > 0 ? 'Opens in ' + secondsLeft + ' s  ·  OK: watch now' : '';
		},
		hide() {
			if (!visible) return;
			visible = false;
			dropPreviewBox();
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
			if (currentId === 'home' && hp && hp.status === 'ready' && (hp.sections || '') !== sectionsKey()) {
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
