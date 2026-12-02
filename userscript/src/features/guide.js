// YouTube's own side menu ("guide") on its classic TV screens:
//  • adds "Loltube Home" and "Loltube settings" at the top, so you can always get back
//  • hides and reorders entries as set in Settings › Classic YouTube
//  • remembers the entries, so Loltube's own menu can offer the same pages (Music, Gaming, News…)
import * as config from '../config.js';
import { addProcessor, textOf } from '../hooks.js';

let lastGuide = [];
const guideListeners = [];

/** The entries of YouTube's side menu as Loltube sees them: [{ key, title, iconType, endpoint, thumbnail }]. */
export function guideEntries() {
	return lastGuide.slice();
}

export function onGuide(fn) {
	guideListeners.push(fn);
}

export function entryKey(entry) {
	const ep = entry && entry.navigationEndpoint;
	if (!ep) return null;
	if (ep.browseEndpoint && ep.browseEndpoint.browseId) return ep.browseEndpoint.browseId;
	if (ep.searchEndpoint) return 'search';
	if (ep.customAction && ep.customAction.action) return ep.customAction.action;
	if (ep.signalNavigationEndpoint && ep.signalNavigationEndpoint.signal) return 'signal:' + ep.signalNavigationEndpoint.signal;
	if (ep.applicationSettingsEndpoint || ep.settingsEndpoint) return 'settings';
	return null;
}

function loltubeEntry(title, action, icon) {
	return {
		guideEntryRenderer: {
			navigationEndpoint: { customAction: { action } },
			trackingParams: null,
			formattedTitle: { simpleText: title },
			icon: { iconType: icon },
		},
	};
}

function process(r) {
	if (!r.items || !Array.isArray(r.items)) return;
	const first = r.items[0] && r.items[0].guideSectionRenderer;
	if (!first || !Array.isArray(first.items)) return;

	// Remember every entry (before hiding) for Loltube's menu.
	const seen = [];
	for (const section of r.items) {
		const items = section && section.guideSectionRenderer && section.guideSectionRenderer.items;
		if (!Array.isArray(items)) continue;
		for (const item of items) {
			const g = item && item.guideEntryRenderer;
			if (!g) continue;
			const key = entryKey(g);
			if (!key || key.indexOf('LOLTUBE_') === 0) continue;
			seen.push({
				key,
				title: textOf(g.formattedTitle) || textOf(g.title) || key,
				iconType: g.icon && g.icon.iconType,
				endpoint: g.navigationEndpoint,
				thumbnail: g.thumbnail && g.thumbnail.thumbnails && g.thumbnail.thumbnails.length ? g.thumbnail.thumbnails[g.thumbnail.thumbnails.length - 1].url : null,
			});
		}
	}
	if (seen.length) {
		lastGuide = seen;
		for (const fn of guideListeners) {
			try {
				fn(seen);
			} catch (e) {
				/* ignore */
			}
		}
	}

	// Order and hide (first section only: that's the main menu; the rest are channels).
	const order = config.get('classicGuideOrder') || [];
	const hidden = config.get('classicGuideHidden') || [];
	let items = first.items.filter((item) => {
		const g = item && item.guideEntryRenderer;
		const key = g && entryKey(g);
		return !(key && hidden.indexOf(key) >= 0);
	});
	if (order.length) {
		const rank = (item) => {
			const g = item && item.guideEntryRenderer;
			const i = order.indexOf(g && entryKey(g));
			return i < 0 ? 1000 : i;
		};
		// Stable sort: entries not in the saved order keep their place after the ordered ones.
		items = items
			.map((item, i) => ({ item, i }))
			.sort((a, b) => rank(a.item) - rank(b.item) || a.i - b.i)
			.map((x) => x.item);
	}

	// Loltube's own entries go first (once).
	if (!items.some((i) => i && i.guideEntryRenderer && entryKey(i.guideEntryRenderer) === 'LOLTUBE_HOME')) {
		items.unshift(loltubeEntry('Loltube settings', 'LOLTUBE_SETTINGS', 'SETTINGS'));
		items.unshift(loltubeEntry('Loltube Home', 'LOLTUBE_HOME', 'TV'));
	}
	first.items = items;
}

export function initGuide() {
	addProcessor('guide', process);
}

export const _test = { process };
