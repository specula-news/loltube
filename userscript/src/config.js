// Loltube settings: stored in the TV's localStorage for youtube.com, so they survive app restarts.
// Every setting has a default here; the settings page (ui/settings.js) edits them.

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
	previews: true, // a card that stays selected plays a preview behind Home
	previewDelay: 3, // seconds
	previewOpen: 15, // seconds of preview before it opens in the player (0 = stays a preview)
	previewSound: false,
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
	preferredQuality: 'max', // max (highest the video has) | auto | 4320 | 2160 | 1440 | 1080 | 720 | 480 | 360
	forceQuality: true, // keep that resolution (YouTube can't lower it)
	preferredCodec: 'any', // any | vp9 | av01 | avc1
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
		const raw = window.localStorage.getItem(KEY);
		const d = merge(DEFAULTS, raw ? JSON.parse(raw) : null);
		if (d.screenEdges === 'auto') d.screenEdges = 0; // "Automatic" (4% on TVs) is gone: none unless you choose
		if (d.widgets && d.widgets.logo) d.widgets.logo = { x: null, y: null, scale: 100, hidden: false }; // the logo can't be moved any more
		return d;
	} catch (e) {
		return clone(DEFAULTS);
	}
}

function save() {
	try {
		window.localStorage.setItem(KEY, JSON.stringify(data));
	} catch (e) {
		/* storage full or blocked: keep the in-memory copy */
	}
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
