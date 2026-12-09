// The conductor. Loltube draws every screen itself: Home, search, the player, and YouTube's
// questions (sign in, who's watching, "not a bot") in Loltube's style. YouTube stays hidden
// underneath and only decodes the video. (Settings › Developer can show YouTube's own screens.)
import * as config from '../config.js';
import * as yt from '../yt.js';
import { isAndroid, exitApp } from '../platform.js';
import { guideEntries, onGuide } from '../features/guide.js';
import { applyTheme, loadFonts } from '../theme.js';
import { h, icon } from './dom.js';
import { createStage, layer } from './stage.js';
import { installInput, onPassiveKey, pushScope, setFocus, topScope } from './input.js';
import { createHome } from './home.js';
import { openDialog, prompt } from './dialog.js';
import { menuItems, moveItem, updateItem, resetMenu, ICON_CHOICES } from './menu.js';
import { toast, updateFloating, refreshClocks } from './widgets.js';
import { openSettings } from './settings.js';
import { openJellyfin } from './jellyfin.js';
import { openLayoutEditor } from './layout.js';
import * as auth from '../auth.js';
import { openSignIn, refreshAccount, accountDialog } from './signin.js';
import { initTouch } from './touch.js';
import { checkUpdatesOnStart } from './updates.js';
import { createPlayer } from './player.js';
import { createScreen, findInterrupt, keyToYouTube, answerAsGuest } from './screen.js';
import { openSearch } from './search.js';
import { installDragScroll, installScrollbars } from './scroll.js';
import { installHide } from './hide.js';
import { openRowChooser, setHomeRow } from './rows.js';

let home = null;
let player = null;
let screen = null;
// 'home' = Loltube Home, 'player' = Loltube's player, 'youtube' = YouTube's own screens (developer)
let mode = 'home';
let handoff = null; // { at, sawAway, back: 'home' | null }
const dismissed = new WeakSet(); // YouTube questions you answered with "Not now"
let retried = null; // the video Loltube asked YouTube for a second time
let afterPlayer = null; // shown when you leave the player (e.g. the search page you came from)

/** Loltube draws everything itself (YouTube's own screens stay hidden). */
const own = () => !config.get('youtubeScreens');

function applyOwn() {
	document.documentElement.classList.toggle('lt-own', own());
}


function showHome(opts) {
	if (onYouTube) {
		onYouTube = null;
		applyOwn();
	}
	const fromPlayer = mode === 'player' || (player && player.isOpen());
	mode = 'home';
	handoff = null;
	if (player) player.close();
	if (fromPlayer) detachYouTube();
	if (screen && !(opts && opts.keepScreen)) screen.hide();
	home.show(opts);
	pauseStrayVideo();
	if (fromPlayer && afterPlayer) {
		const after = afterPlayer;
		afterPlayer = null;
		setTimeout(after, 30);
	}
}

/** Stops YouTube's (hidden) player and takes YouTube off the video page. */
function detachYouTube() {
	const v = yt.video();
	try {
		if (v && !v.paused) v.pause();
	} catch (e) {
		/* ignore */
	}
	if (yt.route().kind === 'watch' && !yt.resolve({ browseEndpoint: { browseId: 'default' } })) keyToYouTube('back');
}

/**
 * Plays a video in Loltube's player. info: { title, channel, thumb } for the first moment.
 * opts.after: what to show when you leave the player (the search page, say).
 */
function play(cmd, info, opts) {
	const id = cmd && cmd.watchEndpoint && cmd.watchEndpoint.videoId;
	if (!own() || !id) return handOff(cmd);
	if (opts && opts.after) afterPlayer = opts.after;
	else if (mode !== 'player') afterPlayer = null; // "Up next" keeps where you came from
	// The preview of this video is already playing: carry on from there, with sound.
	const fromPreview = !!(preview && preview.playing && preview.videoId === id && yt.route().videoId === id && cmd.watchEndpoint.startTimeSeconds !== 0);
	stopPreview(true);
	clearTimeout(previewDetach);
	mode = 'player';
	handoff = null;
	home.hide();
	screen.hide();
	player.open(Object.assign({ videoId: id }, info || {}));
	if (fromPreview) {
		const v = yt.video();
		if (v) v.muted = false;
		return;
	}
	if (!yt.resolve(cmd)) yt.go('/watch?v=' + encodeURIComponent(id) + (cmd.watchEndpoint.startTimeSeconds ? '&t=' + cmd.watchEndpoint.startTimeSeconds : ''));
}

// ── Previews: a card that stays selected plays (with sound, unless switched off) in a box under its row.
// It keeps playing while you move along that row; Down selects the box (OK: full screen), Up stops it.
let preview = null; // { videoId, at, playing, lastT, card, playAt, rowKey }
let previewTimer = null;
let previewOff = false; // YouTube asked something during a preview: no more previews this time
let previewDetach = null;

function homeScopeOf() {
	const t = topScope();
	return t && t.name === 'home' ? t : null;
}

/** card: the card now selected (null: none); rowKey: its row, when it is in one of Home's rows. */
function cardFocused(card, rowKey) {
	clearTimeout(previewTimer);
	if (preview) {
		// Back on its card, or along the same row: the preview keeps playing and nothing new starts.
		if (card && card.key === preview.card.key && (rowKey || null) === preview.rowKey) return;
		if (card && rowKey && rowKey === preview.rowKey) return;
		stopPreview(); // up, another row, the menu…
	}
	if (!card || !card.videoId || card.kind === 'channel' || card.kind === 'playlist' || card.kind === 'short') return;
	if (!config.get('previews') || previewOff || !own() || mode !== 'home') return;
	previewTimer = setTimeout(() => startPreview(card, rowKey || null), Math.max(1, Number(config.get('previewDelay')) || 5) * 1000);
}

function startPreview(card, rowKey) {
	if (mode !== 'home' || !home.isVisible() || !homeScopeOf()) return;
	const cmd = card.command && card.command.watchEndpoint ? card.command : { watchEndpoint: { videoId: card.videoId } };
	clearTimeout(previewDetach);
	preview = { videoId: card.videoId, at: Date.now(), playing: false, lastT: null, card, playAt: 0, rowKey: rowKey || null };
	document.documentElement.classList.add('lt-previewing');
	if (!yt.resolve(cmd)) stopPreview();
}

/**
 * The preview box: YouTube's video (with the rest of its page, which is invisible anyway) is
 * scaled into the box on Loltube Home and drawn above it, so it plays right there.
 */
let fitted = null;
function videoRoot() {
	const v = yt.video();
	if (!v || !document.body) return null;
	let e = v;
	while (e.parentElement && e.parentElement !== document.body) e = e.parentElement;
	return e.parentElement === document.body ? e : null;
}
function fitVideo(rect) {
	const r = videoRoot();
	if (!r) return;
	unfitVideo();
	const st = r.style;
	fitted = { el: r, keep: [st.transform, st.transformOrigin, st.zIndex, st.position, st.pointerEvents, st.transition] };
	st.transition = 'none';
	st.transform = 'none';
	const base = r.getBoundingClientRect();
	if (!base.width || !base.height) return;
	const k = Math.min(rect.width / base.width, rect.height / base.height);
	const x = rect.left + (rect.width - base.width * k) / 2 - base.left;
	const y = rect.top + (rect.height - base.height * k) / 2 - base.top;
	if (getComputedStyle(r).position === 'static') st.position = 'relative';
	st.transformOrigin = '0 0';
	st.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + k + ')';
	st.zIndex = '2147483001';
	st.pointerEvents = 'none';
	document.documentElement.classList.add('lt-pv-video');
}
function unfitVideo() {
	document.documentElement.classList.remove('lt-pv-video');
	if (!fitted) return;
	const st = fitted.el.style;
	[st.transform, st.transformOrigin, st.zIndex, st.position, st.pointerEvents, st.transition] = fitted.keep;
	fitted = null;
}

/** Ends the preview; YouTube leaves the video page a moment later unless another preview starts. */
function stopPreview(keepVideo) {
	clearTimeout(previewTimer);
	if (!preview) return;
	preview = null;
	unfitVideo();
	home.previewBox(null);
	document.documentElement.classList.remove('lt-previewing');
	if (keepVideo) return;
	const v = yt.video();
	try {
		if (v && !v.paused) v.pause();
	} catch (e) {
		/* ignore */
	}
	clearTimeout(previewDetach);
	previewDetach = setTimeout(() => {
		if (!preview && mode === 'home' && yt.route().kind === 'watch') detachYouTube();
	}, 1500);
}

function watchPreview() {
	if (!preview) return;
	// Only while Home is what you look at (no menu, dialog or settings over it).
	if (mode !== 'home' || !home.isVisible() || !homeScopeOf()) return stopPreview();
	const v = yt.video();
	const r = yt.route();
	// Sound as set (on by default). A muted earlier preview must not keep the next one silent.
	if (v) {
		const mute = !config.get('previewSound');
		if (v.muted !== mute) v.muted = mute;
		if (!mute && v.volume === 0) v.volume = 1;
	}
	// YouTube asks something (sign in, not a bot…): no previews for now, and no question either.
	if (findInterrupt('player')) {
		previewOff = true;
		stopPreview();
		return;
	}
	if (r.kind === 'watch' && r.videoId && r.videoId !== preview.videoId && Date.now() - preview.at > 2000) return stopPreview();
	if (v && !v.paused && preview.lastT != null && v.currentTime !== preview.lastT && r.videoId === preview.videoId && !preview.playing) {
		preview.playing = true;
		preview.playAt = Date.now();
		const rect = home.previewBox(preview.card, preview.rowKey);
		if (rect) fitVideo(rect);
	}
	if (v) preview.lastT = v.currentTime;
	// After a while (Settings › Home & cards) the preview opens in the player, from the same spot.
	const openAfter = Number(config.get('previewOpen')) || 0;
	if (preview.playing && openAfter > 0) {
		const left = openAfter * 1000 - (Date.now() - preview.playAt);
		home.previewProgress(1 - left / (openAfter * 1000), Math.ceil(left / 1000));
		if (left <= 0) {
			const c = preview.card;
			play(c.command && c.command.watchEndpoint ? c.command : { watchEndpoint: { videoId: c.videoId } }, cardInfo(c));
			return;
		}
	}
	// It plays on (to the end of the video) until you leave its row, press Up or open it.
	if (v && v.ended && preview.playing) stopPreview();
	else if (!preview.playing && Date.now() - preview.at > 15000) stopPreview(); // it never started
}

/** Loltube's search page; after a video picked there, Back returns to it. */
function openSearchPage() {
	openSearch({
		play: (card) => play(card.command, cardInfo(card), { after: () => openSearchPage() }),
		openCard: (card) => {
			if (mode !== 'home') showHome();
			ctl.openCard(card);
		},
	});
}

function cardInfo(card) {
	return card ? { title: card.title || '', channel: card.line1 || '', thumb: card.thumb || null } : {};
}

/** YouTube asks something (sign in, not a bot, who's watching, an error): show it Loltube's way. */
function showQuestion(context, extra) {
	if (!own() || screen.isOpen()) return screen.isOpen();
	const info = player.isOpen() ? player.info() : null;
	const inPlayer = mode === 'player';
	return screen.show(
		Object.assign(
			{
				reason: context,
				context,
				label: 'YouTube',
				icon: 'youtube',
				ignoreTexts: info ? [info.title, info.channel].filter(Boolean) : [],
				onDone: () => {
					if (!player.isOpen()) return home.reload();
					player.retry();
					// Answered, but YouTube went back to its Home instead of the video: ask for it once more.
					const pi = player.info();
					if (pi && pi.videoId && yt.route().kind !== 'watch' && retried !== pi.videoId) {
						retried = pi.videoId;
						yt.resolve({ watchEndpoint: { videoId: pi.videoId } });
					}
				},
				onBack: () => {
					// "Not now": don't ask again while YouTube keeps this same screen up.
					const q = findInterrupt(context);
					if (q) dismissed.add(q);
					if (mode === 'player') showHome();
				},
				backLabel: inPlayer ? 'Back to Home' : 'Not now',
			},
			extra || {}
		)
	);
}

/**
 * One of YouTube's questions on YouTube's own screen, with the remote going to YouTube, for when
 * Loltube's buttons don't get through. Loltube comes back by itself once it's answered.
 */
let onYouTube = null; // { context, video, quiet }
function answerOnYouTube(o) {
	const video = player.isOpen() ? player.info() : null;
	if (player.isOpen()) player.close();
	home.hide();
	mode = 'youtube';
	handoff = null;
	onYouTube = { context: (o && o.context) || 'start', video, at: Date.now(), quiet: 0 };
	document.documentElement.classList.remove('lt-own');
	toast('YouTube’s own screen: use the remote. Loltube comes back when it’s answered (green: back now).', { icon: 'youtube', ms: 7000 });
}

function backFromYouTube() {
	const o = onYouTube;
	onYouTube = null;
	applyOwn();
	if (o && o.video && yt.route().kind === 'watch') {
		mode = 'player';
		player.open(o.video);
	} else showHome();
}

function signIn() {
	// Loltube's own sign-in (a code for youtube.com/activate), unless you chose YouTube's screens.
	if (config.get('signInWith') !== 'youtube') {
		if (mode === 'player') showHome();
		screen.hide();
		openSignIn(() => {
			home.renderNav();
			home.reload();
		});
		return;
	}
	if (!own()) {
		showYouTube(true);
		yt.resolve(yt.SIGN_IN_COMMAND);
		return;
	}
	if (mode === 'player') showHome();
	screen.hide();
	yt.resolve(yt.SIGN_IN_COMMAND);
	screen.show({
		reason: 'signin',
		context: 'signin',
		force: true,
		label: 'Sign in',
		icon: 'account',
		waitTitle: 'Opening sign-in…',
		waitMs: 15000,
		keepMs: 2500,
		backLabel: 'Cancel',
		onDone: () => {
			setTimeout(() => {
				if (yt.signedIn()) toast('Signed in. Welcome!', { icon: 'account' });
				home.reload();
			}, 1500);
		},
		onBack: () => keyToYouTube('back'),
	});
}

function videoFailed(info) {
	openDialog({
		title: "This video didn't start",
		icon: 'info',
		subtitle: 'YouTube did not start playing it. Check the connection, or sign in to YouTube if it keeps happening.',
		buttons: [
			{ label: 'Try again', primary: true, onSelect: () => info && info.videoId && play({ watchEndpoint: { videoId: info.videoId } }, info) },
			yt.signedIn() !== true ? { label: 'Sign in', onSelect: () => signIn() } : null,
			{ label: 'Home', onSelect: () => showHome() },
		].filter(Boolean),
	});
}

function showYouTube(returnToHome) {
	mode = 'youtube';
	home.hide();
	handoff = { at: Date.now(), sawAway: false, back: returnToHome ? 'home' : null };
}

/** YouTube TV may start a preview video behind Loltube Home; keep it quiet. */
function pauseStrayVideo() {
	const v = yt.video();
	if (v && !v.paused && yt.route().kind !== 'watch') {
		try {
			v.pause();
		} catch (e) {
			/* ignore */
		}
	}
}

/** Gives a YouTube command (play this video, open that page) to YouTube's own screens. */
function handOff(cmd) {
	if (own()) {
		if (cmd && cmd.browseEndpoint) {
			if (!home.isVisible()) showHome();
			home.openBrowse('', cmd.browseEndpoint);
			return;
		}
		// Anything else YouTube has to do itself; if it then asks something, Loltube shows it.
		if (!yt.resolve(cmd)) toast("YouTube isn't ready yet. Try again in a moment.", { icon: 'info' });
		setTimeout(() => showQuestion('command'), 1200);
		return;
	}
	showYouTube(true);
	if (yt.resolve(cmd)) return;
	const id = cmd && cmd.watchEndpoint && cmd.watchEndpoint.videoId;
	if (id) yt.go('/watch?v=' + encodeURIComponent(id));
	else {
		showHome();
		toast("YouTube isn't ready yet. Try again in a moment.", { icon: 'info' });
	}
}

function searchEndpoint() {
	const g = guideEntries().find((e) => e.key === 'search');
	return g ? g.endpoint : null;
}

const ctl = {
	menuSelect(m) {
		if (m.page) {
			if (home.currentPage() === m.id && !home.inSubPage()) {
				home.reload();
				return;
			}
			home.openPage(m.id);
			return;
		}
		if (m.action === 'settings') return ctl.openSettings();
		if (m.action === 'search') return ctl.search();
		if (m.action === 'jellyfin') return openJellyfin();
		if (m.action === 'classic') return ctl.openClassic();
		if (m.action === 'handoff' && m.endpoint) return handOff(m.endpoint);
	},

	search() {
		if (!own()) {
			const ep = searchEndpoint();
			showYouTube(true);
			if (!(ep && yt.resolve(ep))) yt.go('/search');
			return;
		}
		openSearchPage();
	},

	greenKey() {
		if (own()) ctl.search();
		else ctl.openClassic();
	},

	signIn: () => signIn(),

	cardFocused: (card, rowKey) => cardFocused(card, rowKey),
	/** OK on the preview box: full screen, carrying on from where the preview is. */
	openPreview() {
		if (!preview) return;
		const c = preview.card;
		play(c.command && c.command.watchEndpoint ? c.command : { watchEndpoint: { videoId: c.videoId } }, cardInfo(c));
	},

	openCard(card, opts) {
		const cmd = card.command || {};
		if (cmd.browseEndpoint && (card.kind === 'channel' || card.kind === 'playlist' || !cmd.watchEndpoint)) {
			home.openBrowse(card.title, cmd.browseEndpoint);
			return;
		}
		if (opts && opts.fromStart && cmd.watchEndpoint) {
			const copy = JSON.parse(JSON.stringify(cmd));
			copy.watchEndpoint.startTimeSeconds = 0;
			play(copy, cardInfo(card));
			return;
		}
		if (cmd.watchEndpoint) play(cmd, cardInfo(card));
		else handOff(cmd);
	},

	cardMenu(card) {
		const row = rowTitleOf(card);
		const items = [
			{ label: card.progress > 0 ? 'Resume' : 'Play', icon: 'play', onSelect: () => ctl.openCard(card) },
		];
		if (card.progress > 0) items.push({ label: 'Play from the start', icon: 'replay', onSelect: () => ctl.openCard(card, { fromStart: true }) });
		if (row) {
			items.push({ label: 'Move this row up', icon: 'up', hint: row, onSelect: () => moveRow(row, -1) });
			items.push({ label: 'Move this row down', icon: 'down', hint: row, onSelect: () => moveRow(row, 1) });
			items.push({
				label: 'Hide this row',
				icon: 'hide',
				hint: row,
				onSelect: () => {
					if (home.currentPage() === 'home') setHomeRow(row, false);
					else {
						const hidden = config.get('hiddenRows') || [];
						if (hidden.indexOf(row) < 0) hidden.push(row);
						config.set('hiddenRows', hidden);
					}
					home.refresh();
					toast('Row hidden. Settings › Home & cards › Rows on Home brings it back.', { icon: 'hide' });
				},
			});
		}
		if (home.currentPage() === 'home') {
			items.push({ label: 'Choose rows on Home…', icon: 'tune', hint: 'Keep only the rows you want', onSelect: () => setTimeout(() => ctl.chooseRows(), 200) });
		}
		openDialog({ title: card.title, subtitle: [card.line1, card.line2].filter(Boolean).join('  •  '), items });
	},

	menuEdit(m, el) {
		openMenuEditor(m, el);
	},

	account() {
		if (auth.signedIn()) accountDialog();
		else signIn();
	},

	chooseRows() {
		openRowChooser(home.rowTitles(), () => {
			if (home.isVisible()) home.refresh({ content: true });
		});
	},

	homeBack() {
		// A preview playing: Back stops it first.
		if (preview) {
			stopPreview();
			return;
		}
		if (home.inSubPage()) {
			home.back();
			return;
		}
		const focused = home.el.querySelector('.lt-focus');
		const inMenu = focused && focused.classList.contains('lt-nav-item');
		if (home.currentPage() !== 'home') {
			home.openPage('home');
			return;
		}
		if (!inMenu) {
			home.focusMenuItem('home');
			return;
		}
		askExit();
	},

	openSettings(section) {
		openSettings({
			section: typeof section === 'string' ? section : null,
			onClose: () => {
				refreshClocks();
				if (home.isVisible()) home.refresh();
			},
			openClassic: () => ctl.openClassic(),
			editMenuItem: (m) => openMenuEditor(m, null),
			signIn: () => signIn(),
		});
	},

	openClassic() {
		if (own()) {
			toast('YouTube’s own screens are switched off. Settings › Developer switches them on.', { icon: 'info', ms: 4500 });
			return;
		}
		showYouTube(false);
		toast('Classic YouTube. Back on its Home brings you to Loltube again.', { icon: 'youtube', ms: 4500 });
	},

	openInClassic(pageId) {
		const m = menuItems().find((x) => x.id === pageId);
		if (m && m.page) handOff({ browseEndpoint: { browseId: m.page.browseId, params: m.page.params || undefined } });
		else ctl.openClassic();
	},
};

function rowTitleOf(card) {
	const el = home.el.querySelector('.lt-card.lt-focus');
	const row = el && el.closest('.lt-row');
	const r = row && row.__row;
	const t = r && (r.source ? r.source.title : r.title);
	return t || null;
}

function moveRow(title, dir) {
	// Order = the titles on screen now, with this one moved.
	const titles = [];
	home.el.querySelectorAll('.lt-row').forEach((row) => {
		const r = row.__row;
		const t = r && (r.source ? r.source.title : r.title);
		if (t && titles.indexOf(t) < 0) titles.push(t);
	});
	const i = titles.indexOf(title);
	const j = i + dir;
	if (i < 0 || j < 0 || j >= titles.length) return;
	titles[i] = titles[j];
	titles[j] = title;
	config.set('rowOrder', titles);
	home.refresh();
}

function askExit() {
	openDialog({
		title: 'Exit Loltube?',
		icon: 'exit',
		buttons: [
			{ label: 'Exit', primary: true, onSelect: () => exitApp() },
			own() ? null : { label: 'Classic YouTube', onSelect: () => ctl.openClassic() },
			{ label: 'Cancel' },
		].filter(Boolean),
	});
}

// ── Menu editor (hold OK on a menu item) ──────────────────────────────────────────
function openMenuEditor(m) {
	const hidden = menuItems().filter((x) => x.hidden);
	const items = [
		{ label: 'Move', icon: 'move', hint: config.get('menuPosition') === 'left' ? 'Then ▲ ▼, OK when done' : 'Then ◀ ▶, OK when done', onSelect: () => startMove(m.id) },
		{
			label: 'Rename',
			icon: 'edit',
			hint: m.label !== m.defaultLabel ? 'Original: ' + m.defaultLabel : null,
			onSelect: () =>
				prompt('Rename "' + m.label + '"', m.label, (v) => {
					updateItem(m.id, { label: v || m.defaultLabel });
					home.renderNav();
					home.focusMenuItem(m.id);
				}, { resetLabel: 'Original name' }),
		},
		{ label: 'Change icon', icon: m.icon, onSelect: () => pickIcon(m) },
		{
			label: m.iconOnly ? 'Show the name' : 'Icon only',
			icon: 'tune',
			onSelect: () => {
				updateItem(m.id, { iconOnly: !m.iconOnly });
				home.renderNav();
				home.focusMenuItem(m.id);
			},
		},
	];
	if (m.id !== 'settings') {
		items.push({
			label: 'Hide',
			icon: 'hide',
			onSelect: () => {
				updateItem(m.id, { hidden: true });
				home.renderNav();
				home.focusMenuItem('home');
				toast('"' + m.label + '" hidden. Hold OK on any menu item › Show hidden items.', { icon: 'hide' });
			},
		});
	}
	if (hidden.length) {
		items.push({ label: 'Show hidden items', icon: 'show', hint: hidden.map((x) => x.label).join(', '), onSelect: () => showHidden() });
	}
	items.push({ label: 'Layout editor', icon: 'layout', hint: 'Sizes of the menu, icons, banner and cards; move the clock', onSelect: () => setTimeout(() => openLayoutEditor(() => home.refresh()), 150) });
	items.push({
		label: 'Reset the menu',
		icon: 'reset',
		danger: true,
		onSelect: () => {
			resetMenu();
			home.renderNav();
			home.focusMenuItem('home');
		},
	});
	openDialog({ title: m.label, icon: m.icon, items });
}

function showHidden() {
	const hidden = menuItems().filter((x) => x.hidden);
	openDialog({
		title: 'Hidden menu items',
		items: hidden.map((x) => ({
			label: x.label,
			icon: x.icon,
			hint: 'Show in the menu again',
			onSelect: () => {
				updateItem(x.id, { hidden: false });
				home.renderNav();
				home.focusMenuItem(x.id);
			},
		})),
	});
}

function pickIcon(m) {
	const grid = h('div', { class: 'lt-icon-grid lt-scrolly' });
	let d = null;
	for (const name of ICON_CHOICES) {
		const cell = h('div', { class: 'lt-f lt-icon-cell' + (name === m.icon ? ' lt-selected lt-default' : '') }, icon(name));
		cell.addEventListener('click', () => choose(name));
		cell.__ltActivate = () => choose(name);
		grid.appendChild(cell);
	}
	function choose(name) {
		updateItem(m.id, { icon: name });
		d.close();
		home.renderNav();
		home.focusMenuItem(m.id);
	}
	d = openDialog({ title: 'Icon for "' + m.label + '"', body: grid, wide: true });
	const sel = grid.querySelector('.lt-selected') || grid.firstChild;
	d.focus(sel);
}

function startMove(id) {
	const left = config.get('menuPosition') === 'left';
	const mark = () => {
		const el = home.el.querySelector('.lt-nav-item[data-id="' + id + '"]');
		if (el) {
			el.classList.add('lt-moving');
			setFocus(home.el, el);
		}
	};
	mark();
	const close = pushScope({
		name: 'menu-move',
		onKey(key) {
			const back = left ? 'up' : 'left';
			const fwd = left ? 'down' : 'right';
			if (key === back || key === fwd) {
				moveItem(id, key === fwd ? 1 : -1);
				home.renderNav();
				mark();
			} else if (key === 'ok' || key === 'back' || key === 'longok') {
				close();
				const el = home.el.querySelector('.lt-moving');
				if (el) el.classList.remove('lt-moving');
				home.focusMenuItem(id);
			}
		},
	});
	toast(left ? 'Move with ▲ ▼, press OK when done' : 'Move with ◀ ▶, press OK when done', { icon: 'move' });
}

// ── Watching YouTube's screens ──────────────────────────────────────────────────
function watchRoutes() {
	let lastKind = null;
	const tick = () => {
		const r = yt.route();
		if (r.kind !== lastKind) {
			lastKind = r.kind;
			updateFloating({ watching: r.kind === 'watch' });
		}
		if (mode !== 'youtube' || !handoff) return;
		if (r.kind !== 'home') {
			if (!handoff.first) handoff.first = r.kind;
			handoff.sawAway = true;
		}
		if (handoff.back !== 'home') return;
		if (handoff.sawAway && r.kind === 'home') showHome();
		// Left the player (Back, or the video ended): Loltube Home again.
		else if (handoff.first === 'watch' && r.kind !== 'watch' && r.kind !== 'search') showHome();
		// YouTube never opened what we asked for.
		else if (!handoff.sawAway && Date.now() - handoff.at > 8000) showHome();
	};
	window.addEventListener('hashchange', tick);
	setInterval(tick, 400);

	setInterval(watchPreview, 300);

	// Answered on YouTube's own screen: back to Loltube once YouTube stops asking.
	setInterval(() => {
		if (!onYouTube || Date.now() - onYouTube.at < 3000) return;
		onYouTube.quiet = findInterrupt(onYouTube.context === 'player' ? 'player' : 'start') ? 0 : onYouTube.quiet + 1;
		if (onYouTube.quiet >= 2) backFromYouTube();
	}, 1000);

	// Loltube-only: whenever YouTube asks something (who's watching, a dialog), show it Loltube's way.
	setInterval(() => {
		if (!own() || mode === 'youtube' || preview) return;
		if (mode === 'home') pauseStrayVideo();
		if (screen.isOpen()) return;
		if (mode === 'player' && !player.started()) return; // the player asks by itself while it waits
		const ctx = mode === 'player' ? 'player' : 'start';
		const q = findInterrupt(ctx);
		if (!q || dismissed.has(q)) return;
		// YouTube's own welcome / who's watching: Loltube signs in by itself, so go on without them.
		if (config.get('signInWith') !== 'youtube' && answerAsGuest()) return;
		showQuestion(ctx);
	}, 1500);

	onPassiveKey((key) => {
		// Colour buttons work on YouTube's screens too: red = Loltube settings, green = Loltube Home.
		if (key === 'red' || key === 'menu') {
			if (mode !== 'home') showHome();
			ctl.openSettings();
			return true;
		}
		if (key === 'green' && mode === 'youtube') {
			if (onYouTube) backFromYouTube();
			else showHome();
			return true;
		}
		if (key !== 'back' || mode !== 'youtube') return false;
		// Back on YouTube's Home goes to Loltube Home (instead of YouTube's "Exit?" question).
		if (yt.route().kind === 'home' && config.get('startIn') === 'home') {
			showHome();
			return true;
		}
		return false;
	});
}

/** Not signed in: Loltube offers it (at most every few days). */
function offerSignIn() {
	if (screen.isOpen() || mode !== 'home' || yt.signedIn() === true) return;
	const top = topScope();
	if (top && top.name !== 'home') return; // something else is open (a dialog, Settings, sign-in)
	const last = config.get('signInOffered') || 0;
	if (Date.now() - last < 3 * 24 * 3600 * 1000) return;
	config.set('signInOffered', Date.now());
	openDialog({
		title: 'Sign in to YouTube?',
		icon: 'account',
		subtitle:
			'Newest uploads from your subscriptions, your recommendations, likes and Watch later. You sign in with a code on your phone; YouTube may also ask less often whether you are a bot.',
		buttons: [
			{ label: 'Sign in', primary: true, onSelect: () => signIn() },
			{ label: 'Not now' },
		],
	});
}

function startupScreen() {
	if (own()) {
		// YouTube's own start screens (welcome, who's watching) appear through the question watcher.
		const started = Date.now();
		const t = setInterval(() => {
			if (Date.now() - started > 25000) return clearInterval(t);
			if (Date.now() - started > 6000 && yt.signedIn() === false) {
				clearInterval(t);
				offerSignIn();
			}
		}, 1000);
		return;
	}
	// While YouTube starts, Loltube Home shows its loading cards. If YouTube needs you to
	// sign in or pick an account first, it gets the screen until it reaches its Home.
	const started = Date.now();
	let askedSignIn = false;
	const t = setInterval(() => {
		if (Date.now() - started > 20000) return clearInterval(t);
		// Nobody signed in: YouTube's own welcome screen comes first (sign in, or go on without an
		// account). Back on YouTube's Home, or the green button, opens Loltube Home.
		if (mode === 'home' && !askedSignIn && yt.signedIn() === false) {
			askedSignIn = true;
			showYouTube(false);
			toast('Sign in to YouTube first. Back on YouTube Home (or the green button) opens Loltube.', { icon: 'star', ms: 8000 });
			return;
		}
		const r = yt.route();
		if (mode === 'home' && /sign|account|identity|onboard|welcome|select|consent/i.test(r.path)) {
			showYouTube(true);
			handoff.sawAway = true;
		}
	}, 500);
}

function customAction(action) {
	if (action === 'LOLTUBE_HOME') showHome({ focusMenu: false });
	else if (action === 'LOLTUBE_SETTINGS') {
		if (mode !== 'home') showHome();
		ctl.openSettings();
	}
}

export function startApp() {
	createStage();
	applyTheme();
	loadFonts();
	installInput();
	installDragScroll();
	installScrollbars();
	home = createHome(ctl);
	player = createPlayer({
		play: (card) => ctl.openCard(card),
		exit: () => showHome(),
		openSettings: (section) => ctl.openSettings(section),
		detach: () => detachYouTube(),
		playing: () => {
			if (screen.isOpen() && screen.reason() === 'player') screen.hide();
		},
		interrupt: () => showQuestion('player'),
		failed: (info) => videoFailed(info),
		signIn: () => signIn(),
		openChannel: (name, id) => {
			showHome();
			home.openBrowse(name, { browseId: id });
		},
	});
	screen = createScreen({ home: () => showHome(), answerOnYouTube: (o) => answerOnYouTube(o) });
	applyOwn();
	installHide(own);
	config.onChange((key) => {
		if (key !== 'youtubeScreens' && key !== '*') return;
		applyOwn();
		if (own() && mode === 'youtube') showHome();
	});
	initTouch({ showHome: () => showHome(), mode: () => mode });

	config.onChange((key) => {
		if (key === '*' || /^(theme|custom|font|displayFont|textScale|corners|animations|glow|blur|menuScale|iconScale|cardScale|heroScale|focusZoom|rowTitleScale|classicColors)/.test(key)) applyTheme();
	});

	window.addEventListener('loltube:refresh-home', () => {
		if (home.isVisible()) home.refresh();
	});
	window.addEventListener('loltube:layout-changed', () => {
		if (home.isVisible()) home.renderNav();
	});
	config.onChange((key) => {
		if (/^(menu|menuPosition|menuLabels|clock|clock24h)$/.test(key) && home.isVisible()) home.renderNav();
	});

	onGuide(() => {
		if (home.isVisible()) home.renderNav();
	});
	yt.whenReady(60000).then((ok) => {
		if (!ok) return;
		yt.patchResolveCommand(customAction);
		// Fetch YouTube's menu once so Loltube's menu knows the extra pages.
		if (!guideEntries().length) yt.guide().catch(() => {});
	});

	// Loltube's own sign-in: the name and picture for the menu, and Home follows sign-in / sign-out.
	if (auth.signedIn() && !auth.account()) auth.ready().then(() => refreshAccount()).then(() => home.renderNav());
	let wasSignedIn = auth.signedIn();
	auth.onChange(() => {
		home.renderNav();
		if (auth.signedIn() !== wasSignedIn) {
			wasSignedIn = auth.signedIn();
			home.reload();
		}
	});

	watchRoutes();
	if (config.get('startIn') === 'classic' && !own()) showYouTube(false);
	// Opened with a YouTube link: the video plays (YouTube is already on its way), Home comes after it.
	else if (yt.route().kind === 'watch') {
		if (own()) {
			mode = 'player';
			player.open({ videoId: yt.route().videoId });
		} else showYouTube(true);
	} else {
		showHome();
		startupScreen();
	}
	if (!config.get('welcomeShown')) {
		setTimeout(() => {
			toast('Welcome to Loltube! Hold OK on a menu item to move, rename or hide it.', { icon: 'star', ms: 6000 });
			config.set('welcomeShown', true);
		}, 4000);
	}
	if (isAndroid) setTimeout(checkUpdatesOnStart, 8000);
	return { home, showHome, ctl, player, screen, play };
}

// For the Back button outside a Loltube screen (used by touch controls).
export function sendBackToYouTube() {
	const opts = { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true };
	document.dispatchEvent(new KeyboardEvent('keydown', opts));
	document.dispatchEvent(new KeyboardEvent('keyup', opts));
}

export { layer, icon };
