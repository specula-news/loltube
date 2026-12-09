// What Loltube Home shows: its own sections, each under its own heading (Newest uploads,
// Recommended, Shorts…), and if you like YouTube's own rows as well. Every section can be
// switched on or off (Settings › Home & cards › Rows on Home); hold OK on a card to move its row.
import * as config from '../config.js';
import { openDialog } from './dialog.js';

const MAX_KNOWN = 40;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/**
 * Loltube's sections, in their starting order. browseId: the YouTube page they come from
 * (the others come from YouTube's Home); account: needs you to be signed in.
 */
export const SECTIONS = [
	{ id: 'recent', title: 'Newest uploads', hint: 'The newest videos from the channels you subscribe to, newest first', browseId: 'FEsubscriptions', account: true, on: true },
	{ id: 'recommended', title: 'Recommended', hint: 'YouTube’s picks for you', on: true },
	{ id: 'shorts', title: 'Shorts', hint: 'Shorts from your YouTube Home', on: true },
	{ id: 'live', title: 'Live', hint: 'Live streams from your YouTube Home', on: false },
	{ id: 'later', title: 'Watch later', hint: 'Your Watch later list', browseId: 'VLWL', fallback: { browseId: 'FEmy_youtube', match: /later/i }, account: true, on: false },
	{ id: 'history', title: 'Recently watched', hint: 'What you watched last', browseId: 'FEhistory', account: true, on: false },
];

export function sectionOf(title) {
	for (const s of SECTIONS) if (s.title === title) return s;
	return null;
}

/** Is this row shown on Loltube Home? (A section's title, or one of YouTube's own rows.) */
export function homeRowShown(title) {
	const t = title || '';
	const choice = config.get('rowChoice') || {};
	const s = sectionOf(t);
	if (s) return own(choice, t) ? !!choice[t] : s.on;
	if (!config.get('youtubeRows')) return false;
	if (own(choice, t)) return !!choice[t];
	if (t && (config.get('hiddenRows') || []).indexOf(t) >= 0) return false;
	return config.get('newRows') !== false;
}

/** The sections switched on, in their starting order. */
export function wantedSections() {
	return SECTIONS.filter((s) => homeRowShown(s.title));
}

/** Remembers the rows YouTube's Home had, so the chooser can list them even before Home loads. */
export function rememberHomeRows(titles) {
	const known = (config.get('knownHomeRows') || []).slice();
	let changed = false;
	for (const t of titles) {
		if (!t || known.indexOf(t) >= 0 || sectionOf(t)) continue;
		known.push(t);
		changed = true;
	}
	if (changed) config.set('knownHomeRows', known.slice(-MAX_KNOWN));
}

export function setHomeRow(title, shown) {
	const choice = Object.assign({}, config.get('rowChoice') || {});
	choice[title || ''] = !!shown;
	config.set('rowChoice', choice);
	if (shown) config.set('hiddenRows', (config.get('hiddenRows') || []).filter((x) => x !== title));
}

/** The "Rows on Home" chooser. current: the titles Home shows right now (in order). */
export function openRowChooser(current, onClose) {
	const fromYouTube = [];
	for (const t of (current || []).concat(config.get('knownHomeRows') || [])) if (t && !sectionOf(t) && fromYouTube.indexOf(t) < 0) fromYouTube.push(t);
	let d = null;
	const toggle = (t) => ({
		label: t,
		hint: sectionOf(t) ? sectionOf(t).hint : undefined,
		selected: homeRowShown(t),
		keep: true,
		onSelect: () => {
			setHomeRow(t, !homeRowShown(t));
			redraw();
		},
	});
	const items = () => {
		const list = SECTIONS.map((s) => toggle(s.title));
		const yt = !!config.get('youtubeRows');
		list.push({
			label: 'YouTube’s own rows too',
			hint: yt ? 'Shown below Loltube’s sections. Tick the ones you want.' : 'Off: Home keeps only the sections above',
			icon: yt ? 'show' : 'hide',
			keep: true,
			onSelect: () => {
				config.set('youtubeRows', !yt);
				redraw();
			},
		});
		if (yt) {
			for (const t of fromYouTube) list.push(toggle(t));
			list.push({
				label: 'Rows YouTube adds later',
				hint: config.get('newRows') !== false ? 'Shown. Switch off to keep only the rows ticked above.' : 'Hidden: only the rows ticked above',
				icon: config.get('newRows') !== false ? 'show' : 'hide',
				keep: true,
				onSelect: () => {
					config.set('newRows', config.get('newRows') === false);
					redraw();
				},
			});
		}
		list.push({
			label: 'Start over',
			icon: 'reset',
			hint: 'Newest uploads, Recommended and Shorts, in that order',
			keep: true,
			onSelect: () => {
				config.set('rowChoice', {});
				config.set('youtubeRows', false);
				config.set('newRows', true);
				config.set('hiddenRows', []);
				config.set('rowOrder', []);
				redraw();
			},
		});
		return list;
	};
	function redraw() {
		const cur = d.el.querySelector('.lt-item.lt-focus');
		const all = Array.prototype.slice.call(d.el.querySelectorAll('.lt-item'));
		d.setItems(items(), Math.max(0, all.indexOf(cur)));
	}
	d = openDialog({
		title: 'Rows on Home',
		icon: 'home',
		subtitle: 'OK shows or hides a row. Hold OK on a card on Home to move its row up or down.',
		items: items(),
		wide: true,
		onClose,
	});
	return d;
}
