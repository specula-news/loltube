// Loltube's menu: built-in pages plus the extra pages YouTube offers in its own side menu
// (Music, Gaming, News…). Like Lolish's Project, you can hold OK on an item to move it,
// rename it, hide it or give it another icon.
import * as config from '../config.js';
import { guideEntries } from '../features/guide.js';

export const BUILTIN = [
	{ id: 'settings', label: 'Settings', icon: 'settings', iconOnly: true, action: 'settings' },
	{ id: 'search', label: 'Search', icon: 'search', iconOnly: true, action: 'search' },
	{ id: 'home', label: 'Home', icon: 'home', page: { browseId: 'default' } },
	{ id: 'subs', label: 'Subscriptions', icon: 'subscriptions', page: { browseId: 'FEsubscriptions' } },
	// Every new video from your subscriptions in one grid, newest first (see home.js newestRow).
	{ id: 'newest', label: 'Newest uploads', icon: 'cat_sparkle', page: { browseId: 'FEsubscriptions', newest: true }, after: 'subs' },
	{ id: 'library', label: 'Library', icon: 'library', page: { browseId: 'FEmy_youtube' } },
	{ id: 'history', label: 'History', icon: 'history', page: { browseId: 'FEhistory' }, hiddenByDefault: true },
	{ id: 'classic', label: 'Classic YouTube', icon: 'youtube', action: 'classic', iconOnly: true },
];

const BUILTIN_BROWSE = { default: 1, FEsubscriptions: 1, FEmy_youtube: 1, FEhistory: 1, FEwhat_to_watch: 1 };

const ICON_FROM_YT = {
	TAB_HOME: 'home',
	WHAT_TO_WATCH: 'home',
	SUBSCRIPTIONS: 'subscriptions',
	TAB_SUBSCRIPTIONS: 'subscriptions',
	TAB_LIBRARY: 'library',
	LIBRARY: 'library',
	YOUTUBE_MUSIC: 'cat_music',
	MUSIC: 'cat_music',
	GAMING: 'cat_ball',
	NEWS: 'cat_globe',
	TROPHY: 'cat_crown',
	SPORTS: 'cat_crown',
	TAB_SHORTS: 'cat_reel',
	SHORTS: 'cat_reel',
	LIVE: 'cat_tv_retro',
	FIRE: 'trending',
	TRENDING: 'trending',
	LEARNING: 'cat_book',
	FASHION: 'cat_sparkle',
	PODCAST: 'cat_mic',
	MOVIES: 'movie',
};

/** Icons you can pick for a menu item. */
export const ICON_CHOICES = [
	'home', 'subscriptions', 'library', 'history', 'movie', 'tv', 'favorite', 'star', 'event', 'trending', 'playlist',
	'youtube', 'download', 'account', 'search', 'settings', 'cat_music', 'cat_ball', 'cat_globe', 'cat_crown', 'cat_reel',
	'cat_tv_retro', 'cat_book', 'cat_sparkle', 'cat_mic', 'cat_popcorn', 'cat_rocket', 'cat_heart', 'cat_ghost', 'cat_smile',
	'cat_ticket', 'cat_camera', 'cat_photo', 'cat_palette', 'cat_leaf', 'cat_tree', 'cat_flag', 'cat_bolt', 'cat_balloon',
	'cat_stack', 'cat_uhd', 'cat_play_box',
];

/** Every item the menu can have (before your order / names / hiding). */
export function allItems() {
	// "Classic YouTube" only exists while YouTube's own screens are switched on (Settings › Developer).
	const items = BUILTIN.filter((b) => b.action !== 'classic' || config.get('youtubeScreens')).map((b) => Object.assign({}, b));
	const seen = {};
	for (const g of guideEntries()) {
		const ep = g.endpoint || {};
		if (ep.browseEndpoint) {
			const id = ep.browseEndpoint.browseId;
			if (!id || BUILTIN_BROWSE[id] || seen[id]) continue;
			// Channels you subscribe to are listed in the guide too; Subscriptions covers them.
			if (/^UC/.test(id) || g.thumbnail) continue;
			seen[id] = 1;
			items.push({
				id: 'g:' + id,
				label: g.title,
				icon: ICON_FROM_YT[g.iconType] || 'cat_play_box',
				page: { browseId: id, params: ep.browseEndpoint.params || null },
				guide: true,
				// YouTube's extra pages start hidden; "Show hidden items" brings them in.
				hiddenByDefault: true,
			});
		} else if (g.key === 'settings' || /SETTINGS/.test(g.key)) {
			if (seen.ytsettings) continue;
			seen.ytsettings = 1;
			items.push({ id: 'ytsettings', label: 'YouTube settings', icon: 'tune', action: 'handoff', endpoint: ep, iconOnly: false, hiddenByDefault: true, guide: true });
		}
	}
	return items;
}

/** The menu as you arranged it: [{ …item, label, icon, hidden }] in order. */
export function menuItems() {
	const saved = config.get('menu') || [];
	const items = allItems();
	const byId = {};
	for (const it of items) byId[it.id] = it;
	const out = [];
	const used = {};
	for (const s of saved) {
		const it = byId[s.id];
		if (!it || used[s.id]) continue;
		used[s.id] = 1;
		out.push(Object.assign({}, it, {
			label: s.label || it.label,
			defaultLabel: it.label,
			defaultIcon: it.icon,
			defaultIconOnly: !!it.iconOnly,
			icon: s.icon || it.icon,
			hidden: s.hidden !== undefined ? s.hidden : !!it.hiddenByDefault,
			iconOnly: s.iconOnly !== undefined ? s.iconOnly : !!it.iconOnly,
		}));
	}
	// New items (or a fresh start) go after the saved ones, in their default order; a new built-in
	// page with a place of its own (Newest uploads after Subscriptions) goes there instead.
	for (const it of items) {
		if (used[it.id]) continue;
		const item = Object.assign({}, it, { defaultLabel: it.label, defaultIcon: it.icon, defaultIconOnly: !!it.iconOnly, hidden: !!it.hiddenByDefault, iconOnly: !!it.iconOnly });
		const at = saved.length && it.after ? out.findIndex((m) => m.id === it.after) : -1;
		if (at >= 0) out.splice(at + 1, 0, item);
		else out.push(item);
	}
	return out;
}

export function visibleItems() {
	return menuItems().filter((m) => !m.hidden);
}

function saveItems(items) {
	// Keep entries for pages YouTube hasn't listed yet this session (their guide loads later).
	const known = {};
	for (const m of items) known[m.id] = 1;
	const keep = (config.get('menu') || []).filter((s) => !known[s.id]);
	config.set(
		'menu',
		items.map((m) => {
			const s = { id: m.id, hidden: !!m.hidden };
			if (m.label && m.label !== m.defaultLabel) s.label = m.label;
			if (m.icon && m.icon !== m.defaultIcon) s.icon = m.icon;
			if (!!m.iconOnly !== !!m.defaultIconOnly) s.iconOnly = !!m.iconOnly;
			return s;
		}).concat(keep)
	);
}

export function updateItem(id, change) {
	const items = menuItems();
	const it = items.find((m) => m.id === id);
	if (!it) return;
	Object.assign(it, change);
	saveItems(items);
}

/** Moves an item one step among the visible ones (dir -1 = left/up, +1 = right/down). */
export function moveItem(id, dir) {
	const items = menuItems();
	const visible = items.filter((m) => !m.hidden);
	const vi = visible.findIndex((m) => m.id === id);
	const target = visible[vi + dir];
	if (vi < 0 || !target) return false;
	const a = items.findIndex((m) => m.id === id);
	const b = items.findIndex((m) => m.id === target.id);
	const tmp = items[a];
	items[a] = items[b];
	items[b] = tmp;
	saveItems(items);
	return true;
}

export function resetMenu() {
	config.set('menu', []);
}
