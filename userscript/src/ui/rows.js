// Which rows Loltube Home shows. Tick the rows you want (say "Recently uploaded" and
// "Recommended") and switch off "Rows YouTube adds later" to keep only those.
import * as config from '../config.js';
import { openDialog } from './dialog.js';

const MAX_KNOWN = 40;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/**
 * Rows Loltube adds to Home itself, from other YouTube pages (YouTube's own Home has no
 * "new uploads" row). on: shown until you hide it. fallback: where to look when the page
 * itself has nothing (a row of another page whose title matches).
 */
export const EXTRA_ROWS = [
	{ id: 'new', title: 'New uploads', browseId: 'FEsubscriptions', hint: 'The newest videos from the channels you subscribe to', on: true },
	{ id: 'later', title: 'Watch later', browseId: 'VLWL', fallback: { browseId: 'FEmy_youtube', match: /later/i }, hint: 'Your Watch later list', on: false },
	{ id: 'history', title: 'Recently watched', browseId: 'FEhistory', hint: 'What you watched last', on: false },
];

export function extraRow(title) {
	for (const x of EXTRA_ROWS) if (x.title === title) return x;
	return null;
}

/** Is this row shown on Loltube Home? */
export function homeRowShown(title) {
	const t = title || '';
	const choice = config.get('rowChoice') || {};
	if (own(choice, t)) return !!choice[t];
	if (t && (config.get('hiddenRows') || []).indexOf(t) >= 0) return false;
	const x = extraRow(t);
	if (x) return x.on;
	return config.get('newRows') !== false;
}

/** Loltube's own rows that Home should load right now. */
export function wantedExtraRows() {
	return EXTRA_ROWS.filter((x) => homeRowShown(x.title));
}

/** Remembers the rows Home had, so the chooser can list them even before Home loads. */
export function rememberHomeRows(titles) {
	const known = (config.get('knownHomeRows') || []).slice();
	let changed = false;
	for (const t of titles) {
		if (known.indexOf(t) >= 0) continue;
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
	const titles = [];
	const extras = EXTRA_ROWS.map((x) => x.title);
	for (const t of extras.concat(current || [], config.get('knownHomeRows') || [])) if (titles.indexOf(t) < 0) titles.push(t);
	const fromYouTube = titles.filter((t) => extras.indexOf(t) < 0);
	let d = null;
	const items = () => {
		const list = titles.map((t) => ({
			label: t || 'Row without a name',
			hint: extraRow(t) ? extraRow(t).hint : undefined,
			selected: homeRowShown(t),
			keep: true,
			onSelect: () => {
				setHomeRow(t, !homeRowShown(t));
				redraw();
			},
		}));
		const shown = titles.filter((t) => homeRowShown(t)).length;
		list.push({
			label: 'Rows YouTube adds later',
			hint: config.get('newRows') !== false ? 'Shown. Switch off to keep only the rows ticked above.' : 'Hidden: Home keeps only the rows ticked above',
			icon: config.get('newRows') !== false ? 'show' : 'hide',
			keep: true,
			onSelect: () => {
				config.set('newRows', config.get('newRows') === false);
				redraw();
			},
		});
		list.push({
			label: 'Untick every row',
			icon: 'remove',
			hint: 'Then tick only the ones you want',
			keep: true,
			disabled: !shown,
			onSelect: () => {
				const choice = {};
				for (const t of titles) choice[t] = false;
				config.set('rowChoice', choice);
				redraw();
			},
		});
		list.push({
			label: 'Show every row again',
			icon: 'reset',
			keep: true,
			onSelect: () => {
				config.set('rowChoice', {});
				config.set('newRows', true);
				config.set('hiddenRows', []);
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
		subtitle: fromYouTube.length
			? 'OK shows or hides a row.'
			: 'OK shows or hides a row. More rows, like “Recommended” and “Recently uploaded”, come from your YouTube account once you’re signed in (Settings › Account & search).',
		items: items(),
		wide: true,
		onClose,
	});
	return d;
}
