// Loltube's looks: the three Lolish's Project themes plus a YouTube look and your own colors.
// The colors are the exact ones from Lolish's Project (res/values/colors.xml).
import * as config from './config.js';
import { call, isAndroid } from './platform.js';
import { addStyle } from './ui/dom.js';
import { stage, setThemeClass } from './ui/stage.js';

export const THEMES = {
	amber: {
		name: 'Lolish amber',
		bg: '#131110',
		sidebar: '#171412',
		surface: '#1D1A16',
		surface2: '#27221C',
		border: '#3B342A',
		panel: 'rgba(29,26,22,0.97)',
		accent: '#F0A63A',
		accent2: '#D9822B',
		accentDim: '#382A18',
		text: '#F5EDDD',
		text2: '#B3A895',
		text3: '#7A7166',
		onFocus: '#131110',
		hairline: 'rgba(245,237,221,0.12)',
		green: '#8ED3A2',
		red: '#E5675A',
		pill: 'rgba(29,26,22,0.9)',
		glow: 'rgba(240,166,58,0.30)',
		display: true,
		label: '#F0A63A',
	},
	glass: {
		name: 'Glass',
		bg: '#0C0E0D',
		sidebar: 'transparent',
		surface: 'rgba(255,255,255,0.14)',
		surface2: 'rgba(255,255,255,0.20)',
		border: 'rgba(255,255,255,0.20)',
		panel: 'rgba(22,24,23,0.91)',
		accent: '#FFFFFF',
		accent2: '#DADADA',
		accentDim: 'rgba(255,255,255,0.16)',
		text: '#F7F7F7',
		text2: '#BDC2BF',
		text3: '#8B918E',
		onFocus: '#101211',
		hairline: 'rgba(255,255,255,0.12)',
		green: '#46D369',
		red: '#FF6B6B',
		pill: 'rgba(255,255,255,0.18)',
		glow: 'rgba(255,255,255,0.18)',
		display: false,
		label: '#FFFFFF',
		frame: true,
	},
	purple: {
		name: "Li'Server purple",
		bg: '#120F1A',
		sidebar: '#15111E',
		surface: '#1A1625',
		surface2: '#221D2F',
		border: '#322B44',
		panel: 'rgba(26,22,37,0.97)',
		accent: '#B48CFF',
		accent2: '#9D6BFF',
		accentDim: 'rgba(180,140,255,0.14)',
		text: '#ECE8F6',
		text2: '#A39CB8',
		text3: '#7D7592',
		onFocus: '#1A0F33',
		hairline: 'rgba(236,232,246,0.12)',
		green: '#3FD6C0',
		red: '#FF6B84',
		pill: 'rgba(26,22,37,0.9)',
		glow: 'rgba(180,140,255,0.30)',
		display: false,
		label: '#B48CFF',
	},
	youtube: {
		name: 'YouTube night',
		bg: '#0F0F0F',
		sidebar: '#121212',
		surface: '#1C1C1C',
		surface2: '#272727',
		border: '#333333',
		panel: 'rgba(28,28,28,0.97)',
		accent: '#FF0033',
		accent2: '#CC0029',
		accentDim: 'rgba(255,0,51,0.16)',
		text: '#F1F1F1',
		text2: '#AAAAAA',
		text3: '#717171',
		onFocus: '#FFFFFF',
		hairline: 'rgba(255,255,255,0.10)',
		green: '#2BA640',
		red: '#FF4E45',
		pill: 'rgba(28,28,28,0.9)',
		glow: 'rgba(255,0,51,0.22)',
		display: false,
		label: '#FF4E45',
	},
};

function hexToRgb(hex) {
	const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
	if (!m) return null;
	const n = parseInt(m[1], 16);
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mix(hex, other, t) {
	const a = hexToRgb(hex);
	const b = hexToRgb(other);
	if (!a || !b) return hex;
	const c = a.map((v, i) => Math.round(v + (b[i] - v) * t));
	return '#' + c.map((v) => ('0' + v.toString(16)).slice(-2)).join('');
}

function rgba(hex, alpha) {
	const c = hexToRgb(hex);
	return c ? 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + alpha + ')' : hex;
}

function luminance(hex) {
	const c = hexToRgb(hex);
	if (!c) return 0;
	return (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
}

/** The colors in use right now. */
export function currentTheme() {
	const id = config.get('theme');
	if (id !== 'custom') return Object.assign({ id }, THEMES[id] || THEMES.amber);
	const accent = config.get('customAccent') || '#F0A63A';
	const bg = config.get('customBg') || '#131110';
	const light = luminance(bg) > 0.55;
	const text = light ? '#161616' : '#F4F1EA';
	return {
		id: 'custom',
		name: 'Custom',
		bg,
		sidebar: mix(bg, text, 0.03),
		surface: mix(bg, text, 0.07),
		surface2: mix(bg, text, 0.12),
		border: mix(bg, text, 0.2),
		panel: rgba(mix(bg, text, 0.07), 0.97),
		accent,
		accent2: mix(accent, '#000000', 0.15),
		accentDim: rgba(accent, 0.16),
		text,
		text2: mix(text, bg, 0.3),
		text3: mix(text, bg, 0.5),
		onFocus: luminance(accent) > 0.6 ? '#141414' : '#FFFFFF',
		hairline: rgba(text, 0.12),
		green: '#46D369',
		red: '#FF6B6B',
		pill: rgba(mix(bg, text, 0.07), 0.9),
		glow: rgba(accent, 0.25),
		display: false,
		label: accent,
	};
}

let classicStyle = null;

/** YouTube's own screens in Loltube colors (the selectors TizenTube's theme uses, plus a few). */
function classicCss(t) {
	if (!config.get('classicColors')) return '';
	return [
		'ytlr-guide-response yt-focus-container { background-color: ' + t.sidebar.replace('transparent', t.bg) + ' !important; }',
		'#container { background-color: ' + t.bg + ' !important; }',
		'.ytLrProgressBarPlayed { background-color: ' + t.accent + ' !important; }',
		'.ytLrProgressBarPlayhead { background-color: ' + t.accent + ' !important; }',
	].join('\n');
}

/** Puts the theme on Loltube's screens (CSS variables on the stage) and on YouTube's screens. */
export function applyTheme() {
	const t = currentTheme();
	const el = stage();
	if (el) {
		const vars = {
			'--bg': t.bg,
			'--sidebar': t.sidebar,
			'--surface': t.surface,
			'--surface2': t.surface2,
			'--border': t.border,
			'--panel': t.panel,
			'--accent': t.accent,
			'--accent2': t.accent2,
			'--accent-dim': t.accentDim,
			'--text': t.text,
			'--text2': t.text2,
			'--text3': t.text3,
			'--on-focus': t.onFocus,
			'--hairline': t.hairline,
			'--green': t.green,
			'--red': t.red,
			'--pill': t.pill,
			'--glow': t.glow,
			'--label': t.label,
			'--radius': config.get('corners') + 'px',
			'--text-scale': String(config.get('textScale') / 100),
			'--menu-scale': String(config.get('menuScale') / 100),
			'--icon-scale': String(config.get('iconScale') / 100),
			'--card-scale': String(config.get('cardScale') / 100),
			'--hero-scale': String(config.get('heroScale') / 100),
			'--focus-zoom': String(config.get('focusZoom') / 100),
			'--row-title-scale': String(config.get('rowTitleScale') / 100),
			'--font': config.get('font') === 'system' ? 'system-ui, Roboto, "Segoe UI", sans-serif' : '"DM Sans", system-ui, Roboto, sans-serif',
			'--font-display':
				config.get('font') !== 'system' && config.get('displayFont') && t.display
					? '"Fraunces", Georgia, serif'
					: config.get('font') === 'system'
						? 'system-ui, Roboto, sans-serif'
						: '"DM Sans", system-ui, Roboto, sans-serif',
		};
		for (const k in vars) el.style.setProperty(k, vars[k]);
		setThemeClass(
			'lt-theme-' + t.id +
				(t.display && config.get('displayFont') && config.get('font') !== 'system' ? ' lt-theme-display' : '') +
				(t.frame ? ' lt-theme-frame' : '') +
				(config.get('animations') ? '' : ' lt-theme-noanim') +
				(config.get('blur') ? ' lt-theme-blur' : '')
		);
	}
	const css = classicCss(t);
	if (!classicStyle) classicStyle = addStyle(css);
	else classicStyle.update(css);
}

// ── Fonts ──────────────────────────────────────────────────────────────────────────
// DM Sans and Fraunces (SIL Open Font License), the fonts of Lolish's Project.
// On Android the app hands the font files over (YouTube's security policy blocks font downloads);
// elsewhere they come from the Lolish's Project repository on GitHub.
const FONT_FILES = [
	{ file: 'dmsans_regular', family: 'DM Sans', weight: '400', style: 'normal' },
	{ file: 'dmsans_medium', family: 'DM Sans', weight: '500', style: 'normal' },
	{ file: 'dmsans_bold', family: 'DM Sans', weight: '700', style: 'normal' },
	{ file: 'fraunces_black_italic', family: 'Fraunces', weight: '900', style: 'italic' },
];
const FONT_CDN = 'https://cdn.jsdelivr.net/gh/specula-news/Lolishs_Project@main/app/src/main/res/font/';

function base64ToBuffer(b64) {
	const bin = atob(b64);
	const bytes = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
	return bytes.buffer;
}

let fontsLoaded = false;
export function loadFonts() {
	if (fontsLoaded || typeof FontFace === 'undefined' || !document.fonts) return;
	fontsLoaded = true;
	for (const f of FONT_FILES) {
		const source = isAndroid
			? call('font', { name: f.file }).then((r) => base64ToBuffer(r.base64))
			: Promise.resolve('url(' + (window.__LOLTUBE_FONT_BASE__ || FONT_CDN) + f.file + '.ttf)');
		source
			.then((src) => new FontFace(f.family, src, { weight: f.weight, style: f.style }).load())
			.then((face) => document.fonts.add(face))
			.catch(() => {
				/* the system font stands in */
			});
	}
}
