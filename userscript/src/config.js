// Loltube settings: stored in the TV's localStorage for youtube.com, so they survive app restarts.
// Every setting has a default here; the settings page (ui/settings.js) edits them.

import { keptGet, keptSet } from './platform.js';

const KEY = 'loltube-config';

export const DEFAULTS = {
	// ── Start ──
	startIn: 'home', // 'home' (Loltube Home) | 'classic' (YouTube's own TV screens, developer option)

	// ── Screen & touch (TVs, car screens, phones) ──
	uiScale: 'auto', // 'auto' or a % (bigger = everything larger; car screens like ~130)
	screenEdges: 0, // space kept free at the screen's edges, in % (0–10), for TVs that cut the edges off
	layoutMode: 'auto', // auto | tv | compact (narrow screens: icon-only menu, smaller banner)
	touchControls: 'auto', // auto | on | off (big on-screen buttons over the video)

	// ── Look ──
	theme: 'amber', // amber | glass | purple | youtube | custom
	customAccent: '#f0a63a',
	customBg: '#131110',
	font: 'lolish', // lolish (DM Sans + Fraunces) | system
	displayFont: true, // Fraunces italic for big titles (Lolish amber look)
	textScale: 100, // %
	corners: 14, // card corner radius in px (1080p)
	animations: true,
	glow: true, // soft artwork glow behind Home
	blur: false, // frosted glass blur (heavy on cheap TVs)
	clock: true,
	clock24h: true,
	clockOverYouTube: false, // also show the clock on YouTube's own screens (never during video)

	// ── Menu & icons ──
	menuPosition: 'top', // top | left
	menuScale: 100, // %
	iconScale: 100, // %
	menuLabels: true,
	menu: [], // [{ id, label?, icon?, hidden? }] in display order; [] = default order

	// ── Home & cards ──
	hero: true,
	heroSeconds: 10,
	heroCount: 8,
	heroScale: 100, // % of the default banner height
	cardScale: 100, // % of the default card size
	focusZoom: 108, // % a focused card grows
	cardTitles: true,
	cardChannel: true,
	cardDuration: true,
	cardProgress: true,
	rowTitleScale: 100,
	hiddenRows: [], // row titles the user hid
	rowChoice: {}, // Home: row title → shown (true) / hidden (false)
	newRows: true, // Home: show rows YouTube adds that aren't in rowChoice yet
	knownHomeRows: [], // row titles seen on Home (for the chooser)
	rowRefresh: true, // a Refresh card at the end of each row
	previews: true, // a card that stays selected plays a preview in a box under its row
	previewDelay: 5, // seconds on a card before its preview starts
	previewOpen: 0, // seconds of preview before it opens in the player (0 = keeps playing while you browse)
	previewSound: true, // previews play with sound (Settings › Home & cards › Sound in previews)
	previewSoundV: 0, // 1 once sound was switched on for everyone who had it off from the old default
	homeV: 0, // 1 once the December changes were made for everyone (see load: Newest uploads, previews)
	rowOrder: [], // row titles moved up/down by the user

	// ── Floating widgets (Layout editor) ──
	// x / y are % of the screen (anchor = the widget's top-left corner), scale is %.
	widgets: {
		clock: { x: null, y: null, scale: 100, hidden: false }, // null x/y = in the menu bar
		logo: { x: null, y: null, scale: 100, hidden: false },
		toast: { x: null, y: null, scale: 100, hidden: false },
		speed: { x: null, y: null, scale: 100, hidden: false },
	},

	// ── Ad blocking ──
	adblock: true,
	hidePaidPromo: true, // "Includes paid promotion" overlay
	hideShopping: true, // shopping buttons in the player
	hideSigninNudges: true, // "Sign in" / feed nudges on Home
	hideShorts: false,
	hideEndCards: false,
	skipStillWatching: true, // removes "Are you still watching?"

	// ── SponsorBlock ──
	sponsorBlock: true,
	sbToast: true,
	sbMarkers: true,
	// skip = jump over it, show = only mark it on the timeline, off = ignore
	sbCategories: {
		sponsor: 'skip',
		selfpromo: 'skip',
		interaction: 'skip',
		intro: 'show',
		outro: 'show',
		preview: 'show',
		music_offtopic: 'skip',
		filler: 'off',
	},

	// ── DeArrow ──
	deArrow: true,
	deArrowThumbs: false,

	// ── Player ──
	defaultSpeed: 1,
	rememberSpeed: false,
	lastSpeed: 1,
	preferredQuality: 'max', // max (highest the TV plays smoothly) | auto | 4320 | 2160 | 1440 | 1080 | 720 | 480 | 360
	forceQuality: false, // keep that resolution (YouTube can't lower it, even when the connection slows down)
	preferredCodec: 'hw', // hw (what the TV's video chip plays) | any | vp9 | av01 | avc1
	playV: 0, // 1 once the old "any format, forced" defaults were switched to smooth playback
	seekStep: 10, // seconds for ◀ ▶ in the player
	autoplayNext: true, // play the next video when one ends
	autoplaySeconds: 8, // countdown before the next video
	controlsSeconds: 5, // the player's controls hide after this long
	playerClock: true, // the clock in the player's top corner
	playerRelated: true, // "Up next" row under the player's buttons
	searchHistory: [], // your last searches (newest first)
	keepSearchHistory: true,

	// ── Developer ──
	// Loltube draws every screen itself; YouTube only plays the video underneath. This shows
	// YouTube's own TV screens instead (for testing only).
	youtubeScreens: false,
	classicColors: true, // paint YouTube's own screens in the Loltube theme
	classicGuideOrder: [], // browseIds in order
	classicGuideHidden: [], // browseIds hidden from YouTube's side menu

	// ── Misc ──
	welcomeShown: false,
	signInOffered: 0,
	playerLayout: null, // { left, center, right }: the player's buttons in order (hold OK on one to move it)
	playerHidden: [], // player buttons you hid
	playerButtonSize: 60, // % of the old size: slim by default
	ccOn: false, // subtitles in every video
	ccLang: '', // their language ('' = the video's own)
	ccTranslate: '', // translate them into this language ('' = no translation)
	ccSize: 100,
	navAvatar: true, // your YouTube picture at the end of the menu (Loltube's sign-in)
	signInWith: 'loltube', // 'loltube': Loltube's own sign-in (a code); 'youtube': YouTube's TV screens
	lastUpdateCheck: 0,
	skippedUpdate: null,
};

const listeners = [];
let data = load();

function clone(v) {
	return v === undefined ? v : JSON.parse(JSON.stringify(v));
}

function merge(defaults, saved) {
	const out = clone(defaults);
	if (!saved || typeof saved !== 'object') return out;
	for (const k of Object.keys(saved)) {
		const d = defaults[k];
		const s = saved[k];
		if (d && typeof d === 'object' && !Array.isArray(d) && s && typeof s === 'object' && !Array.isArray(s)) {
			out[k] = merge(d, s);
		} else {
			out[k] = s;
		}
	}
	return out;
}

function load() {
	try {
		let raw = null;
		try {
			raw = window.localStorage.getItem(KEY);
		} catch (e) {
			/* storage blocked */
		}
		if (!raw) raw = keptGet(KEY); // the page lost its copy: the app's
		else if (!keptGet(KEY)) keptSet(KEY, raw);
		const d = merge(DEFAULTS, raw ? JSON.parse(raw) : null);
		if (d.playV !== 1) {
			// Videos stuttered: "any format" let the WebView take AV1 / 8K it decodes on the processor, and "force" kept
			// YouTube from stepping down. Switched once to "what the TV plays"; choosing something else afterwards is kept.
			if (d.preferredCodec === 'any') d.preferredCodec = 'hw';
			d.forceQuality = false;
			d.playV = 1;
		}
		if (d.previewSoundV !== 1) {
			// The old default was "no sound": switch it on once; turning it off afterwards is kept.
			d.previewSound = true;
			d.previewSoundV = 1;
		}
		if (d.homeV !== 1) {
			// "Recently uploaded" is now "Newest uploads": switched on again and back in first place.
			const old = (t) => t === 'Recently uploaded' || t === 'Newest uploads';
			const choice = Object.assign({}, d.rowChoice || {});
			delete choice['Recently uploaded'];
			delete choice['Newest uploads'];
			d.rowChoice = choice;
			d.rowOrder = (d.rowOrder || []).filter((t) => !old(t));
			d.hiddenRows = (d.hiddenRows || []).filter((t) => !old(t));
			// Previews start after 5 s and keep playing while you browse, unless you chose otherwise.
			if (d.previewDelay === 3) d.previewDelay = 5;
			if (d.previewOpen === 15) d.previewOpen = 0;
			d.homeV = 1;
			setTimeout(save, 0); // kept at once, not only at the next change
		}
		if (d.screenEdges === 'auto') d.screenEdges = 0; // "Automatic" (4% on TVs) is gone: none unless you choose
		if (d.widgets && d.widgets.logo) d.widgets.logo = { x: null, y: null, scale: 100, hidden: false }; // the logo can't be moved any more
		return d;
	} catch (e) {
		return clone(DEFAULTS);
	}
}

function save() {
	const raw = JSON.stringify(data);
	try {
		window.localStorage.setItem(KEY, raw);
	} catch (e) {
		/* storage full or blocked: the app's copy below still keeps it */
	}
	keptSet(KEY, raw);
}

/** Reads a setting (objects are returned as copies, so callers can't change them by accident). */
export function get(key) {
	const v = data[key];
	return v && typeof v === 'object' ? clone(v) : v;
}

export function set(key, value) {
	data[key] = clone(value);
	save();
	for (const fn of listeners.slice()) {
		try {
			fn(key, value);
		} catch (e) {
			console.warn('[Loltube] settings listener failed', e);
		}
	}
}

/** Changes one field of an object setting, e.g. setIn('widgets', 'clock', {...}). */
export function setIn(key, field, value) {
	const obj = get(key) || {};
	obj[field] = value;
	set(key, obj);
}

export function onChange(fn) {
	listeners.push(fn);
	return () => {
		const i = listeners.indexOf(fn);
		if (i >= 0) listeners.splice(i, 1);
	};
}

/**
 * The parts you can put back to default one by one (Settings › Updates & about › Reset to default).
 * Every setting belongs to one part, so resetting the Look never touches your sizes, menu or buttons.
 */
export const RESET_GROUPS = [
	{ id: 'look', label: 'Look', hint: 'Theme, colours, fonts, corners, animations, glow, the clock', icon: 'cat_palette',
		keys: ['theme', 'customAccent', 'customBg', 'font', 'displayFont', 'corners', 'animations', 'glow', 'blur', 'clock', 'clock24h', 'clockOverYouTube'] },
	{ id: 'sizes', label: 'Sizes', hint: 'Screen size and edges, text, menu, icons, banner, cards, row titles, zoom', icon: 'aspect',
		keys: ['uiScale', 'screenEdges', 'layoutMode', 'touchControls', 'textScale', 'menuScale', 'iconScale', 'heroScale', 'cardScale', 'rowTitleScale', 'focusZoom'] },
	{ id: 'menu', label: 'Menu', hint: 'Order, names, icons and hidden items; on top or on the left; labels', icon: 'sort',
		keys: ['menuPosition', 'menuLabels', 'menu'] },
	{ id: 'layout', label: 'Layout editor', hint: 'Where the clock, notifications and badges sit, and their size', icon: 'tune',
		keys: ['widgets'] },
	{ id: 'home', label: 'Home & cards', hint: 'Banner, rows and their order, card details, previews', icon: 'home',
		keys: ['hero', 'heroSeconds', 'heroCount', 'cardTitles', 'cardChannel', 'cardDuration', 'cardProgress', 'hiddenRows', 'rowChoice', 'newRows', 'knownHomeRows', 'rowRefresh', 'previews', 'previewDelay', 'previewOpen', 'previewSound', 'rowOrder'] },
	{ id: 'buttons', label: 'Player buttons', hint: 'Order, size and hidden buttons in the player', icon: 'play',
		keys: ['playerLayout', 'playerHidden', 'playerButtonSize'] },
	{ id: 'player', label: 'Player', hint: 'Speed, quality, jumps, autoplay, subtitles', icon: 'subtitles',
		keys: ['defaultSpeed', 'rememberSpeed', 'lastSpeed', 'preferredQuality', 'forceQuality', 'preferredCodec', 'seekStep', 'autoplayNext', 'autoplaySeconds', 'controlsSeconds', 'playerClock', 'playerRelated', 'ccOn', 'ccLang', 'ccTranslate', 'ccSize'] },
	{ id: 'block', label: 'Ads & sponsors', hint: 'Ad blocking, SponsorBlock, DeArrow, Shorts', icon: 'filter',
		keys: ['adblock', 'hidePaidPromo', 'hideShopping', 'hideSigninNudges', 'hideShorts', 'hideEndCards', 'skipStillWatching', 'sponsorBlock', 'sbToast', 'sbMarkers', 'sbCategories', 'deArrow', 'deArrowThumbs'] },
	{ id: 'account', label: 'Account & search', hint: 'Search history and how you sign in (you stay signed in)', icon: 'person',
		keys: ['searchHistory', 'keepSearchHistory', 'signInWith', 'navAvatar'] },
	{ id: 'dev', label: 'Developer', hint: 'Start screen and YouTube’s own screens', icon: 'settings',
		keys: ['startIn', 'youtubeScreens', 'classicColors', 'classicGuideOrder', 'classicGuideHidden'] },
];

/** Puts the given parts (ids from RESET_GROUPS) back to default. */
export function resetGroups(ids) {
	const keys = [];
	for (const g of RESET_GROUPS) if (ids.indexOf(g.id) >= 0) for (const k of g.keys) if (k in DEFAULTS) keys.push(k);
	if (keys.length) reset(keys);
	return keys;
}

/** Back to factory settings (or only the given keys). */
export function reset(keys) {
	const list = keys || Object.keys(DEFAULTS);
	for (const k of list) data[k] = clone(DEFAULTS[k]);
	save();
	for (const fn of listeners.slice()) {
		try {
			fn('*', null);
		} catch (e) {
			/* ignore */
		}
	}
}

export function all() {
	return clone(data);
}
