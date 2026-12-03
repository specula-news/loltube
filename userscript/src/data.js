// Turns YouTube's answers into simple rows and cards for Loltube Home.
// YouTube TV sends two shapes of tiles (tileRenderer and the newer lockupViewModel); both become:
//   { key, id, kind: 'video'|'channel'|'playlist'|'short'|'live', title, line1, line2,
//     thumb, duration, progress, command, channelCommand, raw }
import { textOf } from './hooks.js';

function lastUrl(list) {
	if (!Array.isArray(list) || !list.length) return null;
	// Biggest picture: YouTube lists them small → big.
	let best = list[0];
	for (const t of list) if (t && (t.width || 0) >= (best.width || 0)) best = t;
	let url = best && best.url;
	if (url && url.indexOf('//') === 0) url = 'https:' + url;
	return url || null;
}

function tileFromRenderer(t) {
	const md = t.metadata && t.metadata.tileMetadataRenderer;
	const header = t.header && t.header.tileHeaderRenderer;
	const lines = ((md && md.lines) || []).map((l) =>
		((l.lineRenderer && l.lineRenderer.items) || [])
			.map((x) => textOf(x && x.lineItemRenderer && x.lineItemRenderer.text))
			.filter((s) => s && s.trim() && s.trim() !== '•')
			.join(' • ')
	);
	const overlays = (header && header.thumbnailOverlays) || [];
	let duration = '';
	let progress = 0;
	let live = false;
	for (const o of overlays) {
		if (o.thumbnailOverlayTimeStatusRenderer) {
			const s = o.thumbnailOverlayTimeStatusRenderer;
			duration = textOf(s.text);
			if (s.style === 'LIVE') live = true;
		}
		if (o.thumbnailOverlayResumePlaybackRenderer) progress = o.thumbnailOverlayResumePlaybackRenderer.percentDurationWatched || 0;
	}
	const cmd = t.onSelectCommand || null;
	let kind = 'video';
	if (t.contentType === 'TILE_CONTENT_TYPE_CHANNEL') kind = 'channel';
	else if (t.contentType === 'TILE_CONTENT_TYPE_PLAYLIST') kind = 'playlist';
	if (t.tvhtml5ShelfRendererType === 'TVHTML5_TILE_RENDERER_TYPE_SHORTS' || (cmd && cmd.reelWatchEndpoint)) kind = 'short';
	if (live) kind = 'live';
	const videoId = (cmd && cmd.watchEndpoint && cmd.watchEndpoint.videoId) || (kind === 'video' || kind === 'live' ? t.contentId : null);
	return {
		id: t.contentId || videoId || null,
		videoId,
		kind,
		title: textOf(md && md.title),
		line1: lines[0] || '',
		line2: lines[1] || '',
		thumb: lastUrl(header && header.thumbnail && header.thumbnail.thumbnails),
		duration,
		progress,
		command: cmd,
		longPress: t.onLongPressCommand || null,
	};
}

function tileFromLockup(l) {
	const md = l.metadata && l.metadata.lockupMetadataViewModel;
	const rows =
		(md && md.metadata && md.metadata.contentMetadataViewModel && md.metadata.contentMetadataViewModel.metadataRows) || [];
	const lines = rows.map((row) =>
		((row && row.metadataParts) || [])
			.map((p) => textOf(p && p.text))
			.filter(Boolean)
			.join(' • ')
	);
	const tv = l.contentImage && l.contentImage.thumbnailViewModel;
	let duration = '';
	let progress = 0;
	let live = false;
	for (const o of (tv && tv.overlays) || []) {
		const badges = o.thumbnailOverlayBadgeViewModel && o.thumbnailOverlayBadgeViewModel.thumbnailBadges;
		if (badges) {
			for (const b of badges) {
				const v = b.thumbnailBadgeViewModel;
				if (!v) continue;
				duration = v.text || duration;
				if (v.badgeStyle && v.badgeStyle.indexOf('LIVE') >= 0) live = true;
			}
		}
		const bottom = o.thumbnailBottomOverlayViewModel;
		const bar = bottom && bottom.progressBar && bottom.progressBar.thumbnailOverlayProgressBarViewModel;
		if (bar) progress = bar.startPercent || 0;
		const badgeVm = bottom && bottom.badges;
		if (Array.isArray(badgeVm)) {
			for (const b of badgeVm) {
				const v = b && b.thumbnailBadgeViewModel;
				if (v && v.text) duration = v.text;
			}
		}
	}
	const ctx = l.rendererContext && l.rendererContext.commandContext;
	const cmd = (ctx && ctx.onTap && ctx.onTap.innertubeCommand) || null;
	let kind = 'video';
	if (l.contentType === 'LOCKUP_CONTENT_TYPE_CHANNEL') kind = 'channel';
	else if (l.contentType === 'LOCKUP_CONTENT_TYPE_PLAYLIST' || l.contentType === 'LOCKUP_CONTENT_TYPE_PODCAST') kind = 'playlist';
	else if (l.contentType === 'LOCKUP_CONTENT_TYPE_SHORT') kind = 'short';
	if (live) kind = 'live';
	const videoId = (cmd && cmd.watchEndpoint && cmd.watchEndpoint.videoId) || (kind === 'video' || kind === 'live' ? l.contentId : null);
	return {
		id: l.contentId || videoId || null,
		videoId,
		kind,
		title: textOf(md && md.title),
		line1: lines[0] || '',
		line2: lines[1] || '',
		thumb: lastUrl(tv && tv.image && tv.image.sources),
		duration,
		progress,
		command: cmd,
		longPress: (ctx && ctx.onLongPress && ctx.onLongPress.innertubeCommand) || null,
	};
}

function tileFromVideoRenderer(v) {
	const cmd = v.navigationEndpoint || (v.videoId ? { watchEndpoint: { videoId: v.videoId } } : null);
	return {
		id: v.videoId,
		videoId: v.videoId,
		kind: 'video',
		title: textOf(v.title),
		line1: textOf(v.shortBylineText || v.longBylineText || v.ownerText),
		line2: [textOf(v.shortViewCountText || v.viewCountText), textOf(v.publishedTimeText)].filter(Boolean).join(' • '),
		thumb: lastUrl(v.thumbnail && v.thumbnail.thumbnails),
		duration: textOf(v.lengthText),
		progress: 0,
		command: cmd,
		longPress: null,
	};
}

/** One card from one YouTube item, or null for things Loltube doesn't show (ads, spacers…). */
/** The video id in a Shorts command (reelWatchEndpoint, wherever it sits). */
function reelVideoId(node, depth) {
	if (!node || typeof node !== 'object' || depth > 6) return null;
	if (node.reelWatchEndpoint && node.reelWatchEndpoint.videoId) return node.reelWatchEndpoint.videoId;
	for (const k in node) {
		const v = node[k];
		if (v && typeof v === 'object') {
			const id = reelVideoId(v, depth + 1);
			if (id) return id;
		}
	}
	return null;
}

export function normalizeItem(item) {
	if (!item || typeof item !== 'object') return null;
	let card = null;
	if (item.tileRenderer) card = tileFromRenderer(item.tileRenderer);
	else if (item.lockupViewModel) card = tileFromLockup(item.lockupViewModel);
	else if (item.gridVideoRenderer) card = tileFromVideoRenderer(item.gridVideoRenderer);
	else if (item.videoRenderer) card = tileFromVideoRenderer(item.videoRenderer);
	else if (item.compactVideoRenderer) card = tileFromVideoRenderer(item.compactVideoRenderer);
	if (card && card.kind === 'short') {
		// Shorts play in the normal player, the way TizenTube does it: YouTube's own Shorts
		// screen often doesn't open on TVs (and it isn't Loltube's).
		const id = reelVideoId(card.command, 0) || card.videoId || card.id;
		if (id) {
			card.shortCommand = card.command;
			card.command = { watchEndpoint: { videoId: id } };
			card.videoId = id;
		}
	}
	if (!card || !card.command || !card.title) return null;
	if (!card.thumb && card.videoId) card.thumb = 'https://i.ytimg.com/vi/' + card.videoId + '/hqdefault.jpg';
	card.raw = item;
	card.key = card.kind + ':' + (card.id || card.title);
	return card;
}

function shelfTitle(s) {
	const h = s.headerRenderer || s.header;
	const sh = h && (h.shelfHeaderRenderer || h.sectionHeaderViewModel);
	return (
		textOf(sh && sh.title) ||
		textOf(s.title) ||
		textOf(h && h.title) ||
		textOf(sh && sh.headline) ||
		''
	);
}

function listContinuation(list) {
	const c = list && list.continuations && list.continuations[0];
	return (c && ((c.nextContinuationData && c.nextContinuationData.continuation) || (c.reloadContinuationData && c.reloadContinuationData.continuation))) || null;
}

function rowFrom(title, items, opts) {
	const cards = [];
	const seen = {};
	for (const item of items || []) {
		const c = normalizeItem(item);
		if (!c || seen[c.key]) continue;
		seen[c.key] = 1;
		cards.push(c);
	}
	if (!cards.length) return null;
	return Object.assign({ title: title || '', cards, continuation: null, grid: false }, opts || {});
}

/**
 * Every row in an answer, wherever it sits: home shelves, grids (Subscriptions, Library),
 * search results, channel pages. Returns { rows, tabs, continuation }.
 */
export function extractPage(resp) {
	const rows = [];
	const tabs = [];
	let continuation = null;

	function walk(node, depth) {
		if (!node || typeof node !== 'object' || depth > 14) return;
		if (Array.isArray(node)) {
			for (const n of node) walk(n, depth + 1);
			return;
		}
		if (node.shelfRenderer) {
			const s = node.shelfRenderer;
			const c = s.content || {};
			const list = c.horizontalListRenderer || c.gridRenderer || c.verticalListRenderer || c.expandedShelfContentsRenderer;
			const row = rowFrom(shelfTitle(s), list && list.items, {
				continuation: listContinuation(list),
				shorts: s.tvhtml5ShelfRendererType === 'TVHTML5_SHELF_RENDERER_TYPE_SHORTS',
				grid: !!c.gridRenderer,
			});
			if (row) rows.push(row);
			return;
		}
		if (node.gridRenderer && Array.isArray(node.gridRenderer.items)) {
			const g = node.gridRenderer;
			const head = g.header && (g.header.gridHeaderRenderer || g.header.shelfHeaderRenderer);
			const row = rowFrom(textOf(head && head.title), g.items, { grid: true, continuation: listContinuation(g) });
			if (row) rows.push(row);
			return;
		}
		if (node.horizontalListRenderer && Array.isArray(node.horizontalListRenderer.items)) {
			const row = rowFrom('', node.horizontalListRenderer.items, { continuation: listContinuation(node.horizontalListRenderer) });
			if (row) rows.push(row);
			return;
		}
		if (node.itemSectionRenderer && Array.isArray(node.itemSectionRenderer.contents)) {
			// Search results: a flat list of videos.
			const direct = node.itemSectionRenderer.contents.filter((x) => x && (x.videoRenderer || x.tileRenderer || x.lockupViewModel || x.compactVideoRenderer));
			if (direct.length) {
				const row = rowFrom(textOf(node.itemSectionRenderer.header && node.itemSectionRenderer.header.title), direct, { grid: true });
				if (row) rows.push(row);
			}
		}
		if (node.tvSecondaryNavSectionRenderer && Array.isArray(node.tvSecondaryNavSectionRenderer.tabs)) {
			for (const t of node.tvSecondaryNavSectionRenderer.tabs) {
				const tr = t && t.tabRenderer;
				if (!tr) continue;
				const thumbs = tr.thumbnail && tr.thumbnail.thumbnails;
				tabs.push({ title: textOf(tr.title), thumb: lastUrl(thumbs), endpoint: tr.endpoint || null, selected: !!tr.selected });
			}
		}
		if (node.sectionListRenderer && !continuation) continuation = listContinuation(node.sectionListRenderer);
		if (node.sectionListContinuation && !continuation) continuation = listContinuation(node.sectionListContinuation);
		for (const k in node) {
			if (k === 'frameworkUpdates' || k === 'responseContext' || k === 'trackingParams') continue;
			const v = node[k];
			if (v && typeof v === 'object') walk(v, depth + 1);
		}
	}

	walk(resp, 0);
	return { rows, tabs, continuation };
}

/** Items added to one row by its own "more" page. */
export function extractRowContinuation(resp) {
	const cc = resp && resp.continuationContents;
	const list = cc && (cc.horizontalListContinuation || cc.gridContinuation);
	if (!list) return { cards: [], continuation: null };
	const row = rowFrom('', list.items);
	return { cards: row ? row.cards : [], continuation: listContinuation(list) };
}

/** Best big picture for a video (for the banner). */
export function bigThumb(card) {
	if (card && card.videoId) return 'https://i.ytimg.com/vi/' + card.videoId + '/maxresdefault.jpg';
	return card ? card.thumb : null;
}

export function fallbackThumb(card) {
	if (card && card.videoId) return 'https://i.ytimg.com/vi/' + card.videoId + '/hqdefault.jpg';
	return card ? card.thumb : null;
}
