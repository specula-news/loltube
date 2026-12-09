// Settings: sections on the left, options on the right (like Lolish's Project).
// ◀ ▶ change a value, OK toggles or opens, Back returns to the sections / closes.
import * as config from '../config.js';
import { isAndroid, platformName, nativeSettings, send, call, onEvent } from '../platform.js';
import { THEMES } from '../theme.js';
import { CATEGORIES } from '../features/sponsorblock.js';
import { guideEntries } from '../features/guide.js';
import { h, icon, clear } from './dom.js';
import { layer } from './stage.js';
import { onActivate, setFocus, currentFocus, focusables } from './input.js';
import { openScope } from './scope.js';
import { openDialog, confirm, message } from './dialog.js';
import { menuItems, resetMenu } from './menu.js';
import { WIDGETS, widgetConf } from './widgets.js';
import { openLayoutEditor } from './layout.js';
import { APPS as MANAGER_APPS, openManagerApp } from './manager.js';
import * as auth from '../auth.js';
import { CC_LANGS } from './player.js';
import { accountDialog } from './signin.js';
import { checkForUpdates } from './updates.js';
import { openRowChooser, homeRowShown } from './rows.js';
import { sendReport } from './report.js';

/* global __LOLTUBE_VERSION__ */
const VERSION = typeof __LOLTUBE_VERSION__ !== 'undefined' ? __LOLTUBE_VERSION__ : 'dev';

const pct = (v) => v + '%';
const range = (a, b, step) => {
	const out = [];
	for (let v = a; v <= b + 1e-9; v += step) out.push(Math.round(v * 100) / 100);
	return out;
};

// Where updates come from (the app looks it up: your Li'Server, the one Lolflix uses, or GitHub only).
let updateServer = null;
function updateServerHint() {
	const s = updateServer;
	if (!s) return 'Your Li\u2019Server first, GitHub when it can\u2019t be reached';
	if (!s.host) return 'GitHub \u00b7 Lolflix shares your Li\u2019Server here once it has one, or type its address';
	return 'Li\u2019Server at ' + s.host + (s.fromLolflix ? ', from Lolflix' : '') + ' \u00b7 GitHub as backup';
}

// Native (Android app) settings: kept by the app, applied after a restart.
const nativeLocal = Object.assign({}, nativeSettings.prefs || {});
function nget(key, def) {
	return nativeLocal[key] !== undefined ? nativeLocal[key] : def;
}
function nset(key, value, restart) {
	nativeLocal[key] = value;
	send('setPref', { key, value });
	if (restart) {
		confirm('Restart Loltube?', 'This change takes effect after Loltube restarts.', 'Restart now', () => send('restart'), { icon: 'refresh', cancelLabel: 'Later' });
	}
}

const ACCENTS = [
	['#F0A63A', 'Amber'], ['#FF0033', 'YouTube red'], ['#B48CFF', 'Purple'], ['#3FD6C0', 'Teal'], ['#46D369', 'Green'],
	['#4DA3FF', 'Blue'], ['#FF6FAE', 'Pink'], ['#FFD84D', 'Yellow'], ['#FFFFFF', 'White'],
];
const BACKGROUNDS = [
	['#131110', 'Lolish brown'], ['#0C0E0D', 'Black'], ['#0F0F0F', 'YouTube dark'], ['#120F1A', 'Night purple'],
	['#0B1320', 'Deep blue'], ['#10170F', 'Forest'], ['#1B1B1F', 'Graphite'], ['#F3F0EA', 'Light'],
];

function sections() {
	const list = [
		{
			id: 'look',
			title: 'Look',
			icon: 'cat_palette',
			options: [
				{ key: 'theme', label: 'Theme', type: 'choice', choices: Object.keys(THEMES).map((k) => [k, THEMES[k].name]).concat([['custom', 'My own colors']]) },
				{ key: 'customAccent', label: 'Accent color', type: 'choice', choices: ACCENTS, swatch: true, show: () => config.get('theme') === 'custom' },
				{ key: 'customBg', label: 'Background', type: 'choice', choices: BACKGROUNDS, swatch: true, show: () => config.get('theme') === 'custom' },
				{ key: 'font', label: 'Font', type: 'choice', choices: [['lolish', 'Lolish (DM Sans)'], ['system', 'The TV’s own']] },
				{ key: 'displayFont', label: 'Italic display titles', hint: 'Fraunces for big titles, in the Lolish amber theme', type: 'toggle' },
				{ key: 'textScale', label: 'Text size', type: 'slider', values: range(80, 150, 5), format: pct },
				{ key: 'corners', label: 'Rounded corners', type: 'slider', values: range(0, 32, 2), format: (v) => v + ' px' },
				{ key: 'glow', label: 'Artwork glow behind Home', type: 'toggle' },
				{ key: 'blur', label: 'Frosted glass blur', hint: 'Looks great, but slow on cheap TV sticks', type: 'toggle' },
				{ key: 'animations', label: 'Animations', type: 'toggle' },
				{ key: 'clock', label: 'Clock', type: 'toggle' },
				{ key: 'clock24h', label: '24-hour clock', type: 'toggle' },
				{ key: 'clockOverYouTube', label: 'Clock on YouTube’s screens', hint: 'Never while a video plays', type: 'toggle' },
			],
		},
		{
			id: 'screen',
			title: 'Screen & touch',
			icon: 'tv',
			options: [
				{ key: 'uiScale', label: 'Interface size', hint: 'Bigger for car screens and phones', type: 'slider', values: ['auto'].concat(range(60, 220, 10)), format: (v) => (v === 'auto' ? 'Automatic' : v + '%') },
				{
					key: 'screenEdges',
					label: 'Screen edges',
					hint: 'If your TV cuts off the edges of the picture, more space keeps menus and buttons on the screen.',
					type: 'choice',
					choices: [[0, 'None'], [2, 'Small (2%)'], [4, 'Medium (4%)'], [6, 'Large (6%)'], [8, 'Larger (8%)'], [10, 'Largest (10%)']],
				},
				{ key: 'layoutMode', label: 'Layout', type: 'choice', choices: [['auto', 'Automatic'], ['tv', 'TV (wide)'], ['compact', 'Compact (small screens)']] },
				{ key: 'touchControls', label: 'Touch buttons over videos', type: 'choice', choices: [['auto', 'When the screen is touch'], ['on', 'Always'], ['off', 'Never']] },
				isAndroid && {
					native: 'viewport', def: nativeSettings.tv ? '4k' : 'device', label: 'Picture mode', hint: '4K lets YouTube offer 4K videos. Pick "This screen" if the layout looks wrong.', type: 'choice', restart: true,
					choices: [['4k', '4K'], ['hd', 'Full HD'], ['device', 'This screen']],
				},
				isAndroid && {
					native: 'orientation', def: 'auto', label: 'Screen orientation', type: 'choice', restart: true,
					choices: [['auto', 'Automatic'], ['landscape', 'Landscape'], ['portrait', 'Portrait']],
				},
				isAndroid && {
					native: 'userAgent', def: 'default', label: 'Identify as', hint: 'Which TV YouTube thinks it talks to', type: 'choice', restart: true,
					choices: [['default', 'Living-room TV (recommended)'], ['tizen', 'Samsung TV'], ['webos', 'LG TV']],
				},
			],
		},
		{
			id: 'menu',
			title: 'Menu & icons',
			icon: 'tune',
			options: [
				{ key: 'menuPosition', label: 'Menu', type: 'choice', choices: [['top', 'On top'], ['left', 'On the left']] },
				{ key: 'menuScale', label: 'Menu size', type: 'slider', values: range(70, 160, 5), format: pct },
				{ key: 'iconScale', label: 'Icon size', type: 'slider', values: range(60, 200, 10), format: pct },
				{ key: 'menuLabels', label: 'Names next to icons', type: 'toggle' },
				{ label: 'Menu items', hint: 'Move, rename, hide or change icons (or hold OK on an item in the menu)', type: 'action', icon: 'edit', run: (ctx) => menuItemsDialog(ctx) },
				{ label: 'Reset the menu', type: 'action', icon: 'reset', run: () => confirm('Reset the menu?', 'Order, names, icons and hidden items go back to the start.', 'Reset', () => resetMenu()) },
			],
		},
		{
			id: 'home',
			title: 'Home & cards',
			icon: 'home',
			options: [
				{ key: 'hero', label: 'Big banner', type: 'toggle' },
				{ key: 'heroScale', label: 'Banner height', type: 'slider', values: range(50, 140, 5), format: pct },
				{ key: 'heroSeconds', label: 'Banner turns every', type: 'choice', choices: [[0, 'Never'], [5, '5 seconds'], [10, '10 seconds'], [15, '15 seconds'], [20, '20 seconds'], [30, '30 seconds']] },
				{ key: 'heroCount', label: 'Videos in the banner', type: 'slider', values: range(3, 12, 1), format: (v) => String(v) },
				{ key: 'cardScale', label: 'Card size', type: 'slider', values: range(60, 170, 5), format: pct },
				{ key: 'focusZoom', label: 'Selected card grows', type: 'slider', values: range(100, 125, 1), format: (v) => (v === 100 ? 'Off' : '+' + (v - 100) + '%') },
				{ key: 'rowTitleScale', label: 'Row title size', type: 'slider', values: range(70, 160, 5), format: pct },
				{ key: 'cardTitles', label: 'Titles on cards', type: 'toggle' },
				{ key: 'cardChannel', label: 'Channel and views on cards', type: 'toggle' },
				{ key: 'cardDuration', label: 'Length on cards', type: 'toggle' },
				{ key: 'cardProgress', label: 'Watched bar on cards', type: 'toggle' },
				{
					label: 'Rows on Home',
					hint: () => {
						const known = config.get('knownHomeRows') || [];
						const shown = known.filter((t) => homeRowShown(t));
						return known.length ? shown.length + ' of ' + known.length + ' rows shown' + (config.get('newRows') === false ? ', new rows hidden' : '') : 'Choose which rows Home shows';
					},
					type: 'action',
					icon: 'tune',
					run: () => openRowChooser([]),
				},
				{ key: 'previews', label: 'Preview a video when its card stays selected', hint: 'Plays in a box under the row and keeps playing while you move along it. Down, then OK: full screen. Up or Back: stop. Previews count in your YouTube watch history.', type: 'toggle' },
				{ key: 'previewDelay', label: 'Preview starts after', type: 'choice', choices: [1, 2, 3, 4, 5, 6, 8, 10, 15].map((v) => [v, v + (v === 1 ? ' second' : ' seconds')]) },
				{ key: 'previewOpen', label: 'Open in the player by itself', hint: 'Never: it keeps playing while you browse, until you open it or stop it', type: 'choice', choices: [[0, 'Never'], [8, 'After 8 seconds'], [10, 'After 10 seconds'], [15, 'After 15 seconds'], [20, 'After 20 seconds'], [30, 'After 30 seconds']] },
				{ key: 'previewSound', label: 'Sound in previews', type: 'toggle' },
				{ key: 'rowRefresh', label: 'Refresh card at the end of rows', hint: 'Get new videos and start the row again', type: 'toggle' },
				{ label: 'Rows hidden on other pages', hint: () => ((config.get('hiddenRows') || []).length ? (config.get('hiddenRows') || []).join(', ') : 'None'), type: 'action', icon: 'show', run: () => hiddenRowsDialog() },
				{ label: 'Reset row order', type: 'action', icon: 'reset', run: () => { config.set('rowOrder', []); message('Row order reset', 'Rows are back in YouTube’s order.'); } },
			],
		},
		{
			id: 'layout',
			title: 'Layout editor',
			icon: 'layout',
			options: [
				{ label: 'Move & resize on screen', hint: 'Clock, notifications and the speed badge, plus the size of the menu, banner and cards', type: 'action', icon: 'move', run: (ctx) => { ctx.close(); openLayoutEditor(); } },
			].concat(
				Object.keys(WIDGETS).map((id) => ({
					label: 'Show ' + WIDGETS[id].name.toLowerCase(),
					type: 'toggle',
					get: () => !widgetConf(id).hidden,
					set: (v) => config.setIn('widgets', id, Object.assign(widgetConf(id), { hidden: !v })),
				})),
				[{ label: 'Reset positions and sizes', type: 'action', icon: 'reset', run: () => confirm('Reset the layout?', 'Widgets go back to their places and every size to 100%.', 'Reset', () => config.reset(['widgets', 'menuScale', 'iconScale', 'cardScale', 'heroScale', 'rowTitleScale', 'focusZoom'])) }]
			),
		},
		{
			id: 'block',
			title: 'Ads & sponsors',
			icon: 'shield',
			options: [
				{ label: 'Ads', type: 'heading' },
				{ key: 'adblock', label: 'Block ads', hint: 'Video ads, home page ads and ads between Shorts', type: 'toggle' },
				{ key: 'hidePaidPromo', label: 'Hide "Includes paid promotion"', type: 'toggle' },
				{ key: 'hideShopping', label: 'Hide shopping buttons', type: 'toggle' },
				{ key: 'hideSigninNudges', label: 'Hide sign-in reminders', type: 'toggle' },
				{ key: 'hideEndCards', label: 'Hide end-screen cards', type: 'toggle' },
				{ key: 'skipStillWatching', label: 'Never ask "Are you still watching?"', type: 'toggle' },
				{ key: 'hideShorts', label: 'Hide Shorts', type: 'toggle' },
				{ label: 'SponsorBlock', type: 'heading' },
				{ key: 'sponsorBlock', label: 'Skip sponsors', hint: 'Skips parts other viewers marked', type: 'toggle' },
				{ key: 'sbToast', label: 'Tell me when it skips', type: 'toggle', show: () => config.get('sponsorBlock') },
				{ key: 'sbMarkers', label: 'Show segments on the timeline', type: 'toggle', show: () => config.get('sponsorBlock') },
			]
				.concat(
					Object.keys(CATEGORIES).map((c) => ({
						label: CATEGORIES[c].name,
						type: 'choice',
						dot: CATEGORIES[c].color,
						choices: [['skip', 'Skip'], ['show', 'Only show'], ['off', 'Off']],
						show: () => config.get('sponsorBlock'),
						get: () => (config.get('sbCategories') || {})[c] || 'off',
						set: (v) => config.setIn('sbCategories', c, v),
					}))
				)
				.concat([
					{ label: 'DeArrow', type: 'heading' },
					{ key: 'deArrow', label: 'Better titles', hint: 'Titles written by viewers instead of clickbait', type: 'toggle' },
					{ key: 'deArrowThumbs', label: 'Better thumbnails', hint: 'A real frame from the video', type: 'toggle' },
				]),
		},
		{
			id: 'player',
			title: 'Player',
			icon: 'play',
			options: [
				{ label: 'Playback', type: 'heading' },
				{ key: 'defaultSpeed', label: 'Speed', type: 'choice', choices: [0.5, 0.75, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3].map((v) => [v, v + '×']) },
				{ key: 'rememberSpeed', label: 'Remember the last speed', type: 'toggle' },
				{
					key: 'preferredQuality',
					label: 'Resolution',
					hint: 'Or the best one below it, when a video doesn’t have it. 4K also needs Screen & touch › Picture mode: 4K.',
					type: 'choice',
					choices: [['max', 'Highest the TV plays smoothly'], ['auto', 'Automatic (YouTube picks)'], ['4320', '8K (4320p)'], ['2160', '4K (2160p)'], ['1440', '1440p'], ['1080', '1080p'], ['720', '720p'], ['480', '480p'], ['360', '360p']],
				},
				{ key: 'forceQuality', label: 'Keep this resolution', hint: 'YouTube may not lower it (only lowered when the video keeps stopping to load)', type: 'toggle' },
				{
					key: 'preferredCodec',
					label: 'Video format',
					hint: 'What the TV plays: only formats its video chip decodes, so videos don’t stutter',
					type: 'choice',
					choices: [['hw', 'What the TV plays (recommended)'], ['any', 'Any (YouTube picks)'], ['vp9', 'VP9'], ['av01', 'AV1'], ['avc1', 'H.264']],
				},
				{ key: 'seekStep', label: '◀ ▶ jump', hint: 'How far the arrows and the jump buttons go', type: 'choice', choices: [5, 10, 15, 30, 60].map((v) => [v, v + ' seconds']) },
				{ key: 'autoplayNext', label: 'Play the next video by itself', type: 'toggle' },
				{ key: 'autoplaySeconds', label: 'Countdown before the next video', type: 'choice', choices: [3, 5, 8, 10, 15, 20].map((v) => [v, v + ' seconds']) },
				{ key: 'controlsSeconds', label: 'Hide the controls after', type: 'choice', choices: [3, 5, 8, 12].map((v) => [v, v + ' seconds']) },
				{ label: 'Buttons', type: 'heading' },
				{ key: 'playerButtonSize', label: 'Size of the buttons', hint: 'Hold OK on a button in the player to move, resize or hide it', type: 'slider', values: range(30, 150, 10), format: (v) => v + '%' },
				{ label: 'Show every button again', hint: () => ((config.get('playerHidden') || []).length ? (config.get('playerHidden') || []).length + ' hidden' : 'All shown'), type: 'action', icon: 'show', run: () => { config.set('playerHidden', []); config.set('playerLayout', null); message('Player buttons', 'Every button is back, in its first place.'); } },
				{ label: 'Subtitles', type: 'heading' },
				{ key: 'ccOn', label: 'Subtitles in every video', hint: 'When the video has them. Yellow button: choose in the player.', type: 'toggle' },
				{ key: 'ccTranslate', label: 'Translate subtitles to', hint: 'YouTube’s live translation, for videos in other languages', type: 'choice', choices: [['', 'No translation']].concat(CC_LANGS) },
				{ key: 'ccSize', label: 'Subtitle size', type: 'slider', values: range(60, 200, 10), format: (v) => v + '%' },
				{ label: 'More', type: 'heading' },
				{ key: 'playerRelated', label: '"Up next" row in the player', type: 'toggle' },
				{ key: 'playerClock', label: 'Clock in the player', type: 'toggle' },
			],
		},
		{
			id: 'account',
			title: 'Account & search',
			icon: 'account',
			options: [
				{
					label: () => (auth.signedIn() ? (auth.account() && auth.account().name) || 'Signed in to YouTube' : 'Sign in to YouTube'),
					hint: () => (auth.signedIn() ? ((auth.account() && auth.account().handle) || 'Signed in') + ' · OK to sign out' : 'With your phone: a code or a QR code'),
					type: 'action',
					icon: 'account',
					run: (ctx) => {
						if (auth.signedIn() || config.get('signInWith') !== 'youtube') accountDialog();
						else {
							ctx.close();
							ctx.signIn();
						}
					},
				},
				{ key: 'signInWith', label: 'Sign in with', hint: 'YouTube’s own TV screens often stay in guest mode', type: 'choice', choices: [['loltube', 'Loltube (a code on your phone)'], ['youtube', 'YouTube’s TV screens']] },
				{ key: 'keepSearchHistory', label: 'Remember my searches', type: 'toggle' },
				{ label: 'Clear recent searches', type: 'action', icon: 'remove', run: () => { config.set('searchHistory', []); message('Search', 'Recent searches cleared.'); } },
			],
		},
		{
			id: 'dev',
			title: 'Developer',
			icon: 'tune',
			options: [
				{ key: 'youtubeScreens', label: 'Show YouTube’s own screens', hint: 'Off: Loltube draws every screen itself (recommended)', type: 'toggle' },
				config.get('youtubeScreens') && { key: 'startIn', label: 'Start in', type: 'choice', choices: [['home', 'Loltube Home'], ['classic', 'YouTube’s own screens']] },
				config.get('youtubeScreens') && { label: 'Open YouTube’s own screens', type: 'action', icon: 'youtube', run: (ctx) => { ctx.close(); ctx.openClassic(); } },
				config.get('youtubeScreens') && { key: 'classicColors', label: 'Loltube colors on YouTube’s screens', type: 'toggle' },
				config.get('youtubeScreens') && { label: 'YouTube’s side menu', hint: 'Hide entries in YouTube’s own menu', type: 'action', icon: 'tune', run: () => guideDialog() },
			],
		},
		{
			id: 'about',
			title: 'Updates & about',
			icon: 'sync',
			options: [
				{ label: 'Version', hint: () => 'Loltube ' + VERSION + (nativeSettings.appVersion ? ' · app ' + nativeSettings.appVersion : '') + ' · ' + platformName, type: 'info' },
				isAndroid && { label: 'Check for updates', type: 'action', icon: 'sync', run: () => checkForUpdates(true) },
				isAndroid && { native: 'autoUpdate', def: true, label: 'Check for updates automatically', type: 'toggle' },
				// Typed in the app's own dialog (not in this page); empty = the Li'Server that Lolflix uses.
				isAndroid && { label: 'Update server', hint: () => updateServerHint(), type: 'action', icon: 'link', run: () => send('editUpdateServer') },
				!isAndroid && { label: 'Updates', hint: 'TizenBrew updates Loltube by itself from GitHub', type: 'info' },
				isAndroid && { label: 'Send a report to Li’Server', hint: 'What this TV sees (screen sizes, YouTube’s answers, video formats), so problems can be fixed. No passwords.', type: 'action', icon: 'description', run: () => sendReport() },
				{ label: 'Lolish’s Manager', type: 'heading' },
				...MANAGER_APPS.map((app) => ({ label: app.name, hint: isAndroid ? 'Install, update or open \u00b7 ' + app.hint : app.hint, type: 'action', icon: app.icon, run: () => openManagerApp(app) })),
				{ label: 'More', type: 'heading' },
				{ label: 'Credits', type: 'action', icon: 'star', run: () => credits() },
				{ label: 'Reset to default…', hint: 'Pick what goes back to default: only the look, only the sizes, the menu… or everything', type: 'action', icon: 'reset', danger: true, run: () => resetDialog() },
			],
		},
	];
	for (const s of list) {
		s.options = s.options.filter(Boolean);
		// Every section ends with its own reset: only what you see in it (and what it edits elsewhere).
		const keys = s.options.map((o) => o.key).filter((k) => k && k in config.DEFAULTS).concat(SECTION_EXTRA[s.id] || []);
		if (s.id !== 'about' && keys.length) {
			s.options.push({ label: 'Reset “' + s.title + '” to default', hint: 'Only this section; everything else stays as it is', type: 'action', icon: 'reset',
				run: () => confirm('Reset “' + s.title + '”?', 'Only the settings in “' + s.title + '” go back to default. Your other settings, and your sign-in, stay.', 'Reset', () => config.reset(keys), { icon: 'reset' }) });
		}
	}
	return list;
}

// What a section edits besides its own options (the menu editor, the layout editor, the row order).
const SECTION_EXTRA = { menu: ['menu'], layout: ['widgets'], home: ['rowOrder', 'hiddenRows', 'newRows', 'knownHomeRows'], player: ['playerLayout', 'playerHidden', 'playerButtonSize'] };

/** Settings › Updates & about › Reset to default…: one part, or everything. */
function resetDialog() {
	const items = config.RESET_GROUPS.map((g) => ({
		label: g.label,
		hint: g.hint,
		icon: g.icon,
		onSelect: () => confirm('Reset “' + g.label + '”?', g.hint + '\n\nOnly this goes back to default; everything else stays.', 'Reset', () => config.resetGroups([g.id]), { icon: 'reset' }),
	}));
	items.push({ label: 'Everything', hint: 'All Loltube settings go back to how they were at the start (you stay signed in)', icon: 'reset',
		onSelect: () => confirm('Reset everything?', 'All Loltube settings go back to how they were at the start. You stay signed in.', 'Reset everything', () => config.reset(), { icon: 'reset' }) });
	openDialog({ title: 'Reset to default', subtitle: 'Pick what goes back to default', icon: 'reset', items, wide: true });
}

function credits() {
	message(
		'Credits',
		'Loltube is free software (GPL-3.0).\n\n' +
			'• Look and fonts from Lolish\'s Project (DM Sans and Fraunces, SIL Open Font License).\n' +
			'• Ad blocking and YouTube TV hooks build on TizenTube by reisxd and youtube-webos.\n' +
			'• SponsorBlock and DeArrow by Ajay Ramachandran and their communities.\n' +
			'• Icons: Material Icons (Apache-2.0).'
	);
}

function hiddenRowsDialog() {
	const hidden = config.get('hiddenRows') || [];
	if (!hidden.length) return message('Hidden rows', 'No hidden rows. Hold OK on a card to hide its row.');
	openDialog({
		title: 'Hidden rows',
		subtitle: 'Pick a row to show it again.',
		items: hidden.map((t) => ({
			label: t,
			icon: 'show',
			onSelect: () => config.set('hiddenRows', (config.get('hiddenRows') || []).filter((x) => x !== t)),
		})),
	});
}

function menuItemsDialog(ctx) {
	openDialog({
		title: 'Menu items',
		subtitle: 'Pick an item to change it.',
		items: menuItems().map((m) => ({
			label: m.label,
			icon: m.icon,
			hint: m.hidden ? 'Hidden' : null,
			onSelect: () => ctx.editMenuItem(m),
		})),
	});
}

function guideDialog() {
	const entries = guideEntries().filter((e) => !/^UC/.test(e.key));
	if (!entries.length) return message('YouTube’s side menu', 'Open YouTube’s own screens once so Loltube can see its menu, then try again.');
	const render = () =>
		entries.map((e) => {
			const hidden = (config.get('classicGuideHidden') || []).indexOf(e.key) >= 0;
			return {
				label: e.title,
				hint: hidden ? 'Hidden' : 'Shown',
				icon: hidden ? 'hide' : 'show',
				keep: true,
				onSelect: () => {
					const list = config.get('classicGuideHidden') || [];
					const i = list.indexOf(e.key);
					if (i >= 0) list.splice(i, 1);
					else list.push(e.key);
					config.set('classicGuideHidden', list);
					d.setItems(render());
				},
			};
		});
	const d = openDialog({ title: 'YouTube’s side menu', subtitle: 'Takes effect the next time YouTube loads its menu.', items: render() });
}

// ── The page ─────────────────────────────────────────────────────────────────────
function valueOf(o) {
	if (o.get) return o.get();
	if (o.native) return nget(o.native, o.def);
	return config.get(o.key);
}

function setValue(o, v) {
	if (o.set) o.set(v);
	else if (o.native) nset(o.native, v, o.restart);
	else config.set(o.key, v);
}

function choiceLabel(o, v) {
	const c = (o.choices || []).find((x) => String(x[0]) === String(v));
	return c ? c[1] : String(v);
}

function step(o, dir) {
	const v = valueOf(o);
	if (o.type === 'toggle') {
		setValue(o, !v);
		return;
	}
	const values = o.type === 'slider' ? o.values : o.choices.map((c) => c[0]);
	let i = values.findIndex((x) => String(x) === String(v));
	if (i < 0) i = 0;
	const j = o.type === 'slider' ? Math.max(0, Math.min(values.length - 1, i + dir)) : (i + dir + values.length) % values.length;
	setValue(o, values[j]);
}

export function openSettings(ctx) {
	const panel = h('div', { class: 'lt-settings' });
	const side = h('div', { class: 'lt-set-side lt-scrolly' });
	const body = h('div', { class: 'lt-set-body lt-scrolly' });
	panel.appendChild(h('div', { class: 'lt-set-head' }, icon('settings'), h('span', null, 'Settings')));
	panel.appendChild(h('div', { class: 'lt-set-cols' }, side, body));
	layer('panel').appendChild(panel);
	setTimeout(() => panel.classList.add('lt-in'), 10);

	const ALIAS = { ads: 'block', sb: 'block', dearrow: 'block', jellyfin: 'about' };
	const wanted = ctx.section && (ALIAS[ctx.section] || ctx.section);
	let sectionId = wanted && sections().some((x) => x.id === wanted) ? wanted : 'look';
	let sc = null;
	const api = {
		close() {
			sc.close();
			unsub();
			panel.classList.remove('lt-in');
			setTimeout(() => panel.remove(), 200);
			if (ctx.onClose) ctx.onClose();
		},
		openClassic: ctx.openClassic,
		editMenuItem: ctx.editMenuItem,
		signIn: ctx.signIn,
	};

	function renderSide() {
		clear(side);
		for (const s of sections()) {
			const el = h('div', { class: 'lt-f lt-set-section' + (s.id === sectionId ? ' lt-current' : ''), data: { id: s.id } }, icon(s.icon), h('span', null, s.title));
			onActivate(el, () => {
				sectionId = s.id;
				renderSide();
				renderBody();
				const first = body.querySelector('.lt-f');
				if (first) setFocus(panel, first);
			});
			el.__ltOnFocus = () => {
				if (sectionId !== s.id) {
					sectionId = s.id;
					side.querySelectorAll('.lt-set-section').forEach((x) => x.classList.toggle('lt-current', x.getAttribute('data-id') === s.id));
					renderBody();
				}
			};
			side.appendChild(el);
		}
	}

	function renderValue(o) {
		const v = valueOf(o);
		if (o.type === 'toggle') return h('div', { class: 'lt-switch' + (v ? ' lt-on' : '') }, h('div', { class: 'lt-switch-knob' }));
		if (o.type === 'slider') {
			const values = o.values;
			const i = Math.max(0, values.findIndex((x) => String(x) === String(v)));
			const frac = values.length > 1 ? i / (values.length - 1) : 0;
			return h(
				'div',
				{ class: 'lt-slider' },
				h('span', { class: 'lt-arrow' }, '‹'),
				h('span', { class: 'lt-slider-value' }, o.format ? o.format(v) : String(v)),
				h('span', { class: 'lt-arrow' }, '›'),
				h('div', { class: 'lt-slider-bar' }, h('div', { style: { width: frac * 100 + '%' } }))
			);
		}
		if (o.type === 'choice') {
			return h(
				'div',
				{ class: 'lt-choice' },
				h('span', { class: 'lt-arrow' }, '‹'),
				o.swatch ? h('span', { class: 'lt-swatch', style: { background: v } }) : null,
				h('span', null, choiceLabel(o, v)),
				h('span', { class: 'lt-arrow' }, '›')
			);
		}
		if (o.type === 'action') return icon('chevronRight', 'lt-set-go');
		return null;
	}

	function renderBody() {
		const focused = currentFocus(panel);
		const focusedIndex = focused && body.contains(focused) ? Number(focused.getAttribute('data-i')) : -1;
		clear(body);
		const s = sections().find((x) => x.id === sectionId) || sections()[0];
		body.appendChild(h('div', { class: 'lt-set-title' }, s.title));
		s.options.forEach((o, i) => {
			if (o.show && !o.show()) return;
			if (o.type === 'heading') {
				body.appendChild(h('div', { class: 'lt-set-sub' }, o.label));
				return;
			}
			const hint = typeof o.hint === 'function' ? o.hint() : o.hint;
			const row = h(
				'div',
				{ class: (o.type === 'info' ? '' : 'lt-f ') + 'lt-set-row lt-set-' + o.type + (o.danger ? ' lt-danger' : ''), data: { i } },
				o.dot ? h('span', { class: 'lt-dot', style: { background: o.dot } }) : o.icon ? icon(o.icon, 'lt-set-icon') : null,
				h('div', { class: 'lt-set-text' }, h('div', { class: 'lt-set-label' }, typeof o.label === 'function' ? o.label() : o.label), hint ? h('div', { class: 'lt-set-hint' }, hint) : null),
				h('div', { class: 'lt-set-value' }, renderValue(o))
			);
			row.__opt = o;
			onActivate(row, () => press(o, row));
			body.appendChild(row);
		});
		if (focusedIndex >= 0) {
			const again = body.querySelector('[data-i="' + focusedIndex + '"]');
			if (again) setFocus(panel, again);
		}
	}

	function press(o) {
		if (o.type === 'toggle') step(o, 1);
		else if (o.type === 'choice') openChoice(o);
		else if (o.type === 'slider') step(o, 1);
		else if (o.type === 'action') o.run(api);
	}

	function openChoice(o) {
		const v = valueOf(o);
		openDialog({
			title: o.label,
			items: o.choices.map((c) => ({
				label: c[1],
				selected: String(c[0]) === String(v),
				right: o.swatch ? h('span', { class: 'lt-swatch', style: { background: c[0] } }) : null,
				onSelect: () => setValue(o, c[0]),
			})),
		});
	}

	const unsubConfig = config.onChange(() => renderBody());
	const unsubAuth = auth.onChange(() => renderBody());
	const serverShown = (s) => {
		updateServer = s;
		if (sectionId === 'about') renderBody();
	};
	const unsubServer = isAndroid ? onEvent('updateServer', serverShown) : () => {};
	if (isAndroid) call('updateServer', {}, 10000).then(serverShown, () => {});
	const unsub = () => {
		unsubConfig();
		unsubAuth();
		unsubServer();
	};

	renderSide();
	renderBody();
	sc = openScope(panel, {
		name: 'settings',
		onBack: () => {
			const f = currentFocus(panel);
			if (f && body.contains(f)) {
				const sec = side.querySelector('.lt-set-section.lt-current');
				if (sec) setFocus(panel, sec);
			} else api.close();
		},
		onKey: (key) => {
			const f = currentFocus(panel);
			if (!f) return false;
			if (body.contains(f) && (key === 'left' || key === 'right')) {
				const o = f.__opt;
				if (o && (o.type === 'slider' || o.type === 'choice')) {
					step(o, key === 'right' ? 1 : -1);
					return true;
				}
				if (key === 'left') {
					const sec = side.querySelector('.lt-set-section.lt-current');
					if (sec) setFocus(panel, sec);
					return true;
				}
				return true;
			}
			if (side.contains(f) && key === 'right') {
				const first = body.querySelector('.lt-f');
				if (first) setFocus(panel, first);
				return true;
			}
			if ((key === 'up' || key === 'down') && (side.contains(f) || body.contains(f))) {
				const col = side.contains(f) ? side : body;
				const list = focusables(panel).filter((el) => col.contains(el));
				const i = list.indexOf(f);
				const next = list[i + (key === 'down' ? 1 : -1)];
				if (next) setFocus(panel, next);
				return true;
			}
			return false;
		},
	});
	const first = side.querySelector('.lt-set-section.lt-current');
	if (first) setFocus(panel, first);
	return api;
}
