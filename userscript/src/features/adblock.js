// Ad blocking and clean-up of YouTube's answers, before YouTube draws anything.
// Video ads: YouTube TV only plays ads it finds in adPlacements / playerAds / adSlots, so emptying
// those is enough (the uBlock Origin rule TizenTube and youtube-webos use as well).
import * as config from '../config.js';
import { addProcessor } from '../hooks.js';
import { nativeSettings } from '../platform.js';

function isShortItem(item) {
	if (!item) return false;
	const t = item.tileRenderer;
	if (t) {
		if (t.tvhtml5ShelfRendererType === 'TVHTML5_TILE_RENDERER_TYPE_SHORTS') return true;
		if (t.onSelectCommand && t.onSelectCommand.reelWatchEndpoint) return true;
	}
	const l = item.lockupViewModel;
	if (l && l.contentType === 'LOCKUP_CONTENT_TYPE_SHORT') return true;
	return false;
}

/** Cleans a list of shelf items (one row on a page). */
export function cleanItems(items) {
	if (!Array.isArray(items)) return items;
	const adblock = config.get('adblock');
	const hideShorts = config.get('hideShorts');
	return items.filter((item) => {
		if (!item) return false;
		if (adblock && item.adSlotRenderer) return false;
		if (hideShorts && isShortItem(item)) return false;
		return true;
	});
}

/** Cleans a list of shelves (the rows of a page). */
export function cleanShelves(contents) {
	if (!Array.isArray(contents)) return contents;
	const adblock = config.get('adblock');
	const hideNudges = config.get('hideSigninNudges');
	const hideShorts = config.get('hideShorts');
	const out = [];
	for (const shelf of contents) {
		if (!shelf) continue;
		if (adblock && (shelf.adSlotRenderer || shelf.tvMastheadRenderer || shelf.mastheadRenderer)) continue;
		if (hideNudges && (shelf.feedNudgeRenderer || shelf.alertWithActionsRenderer)) continue;
		const s = shelf.shelfRenderer;
		if (s) {
			if (hideShorts && s.tvhtml5ShelfRendererType === 'TVHTML5_SHELF_RENDERER_TYPE_SHORTS') continue;
			const c = s.content;
			if (c && c.horizontalListRenderer && c.horizontalListRenderer.items) {
				c.horizontalListRenderer.items = cleanItems(c.horizontalListRenderer.items);
			}
			if (c && c.gridRenderer && c.gridRenderer.items) {
				c.gridRenderer.items = cleanItems(c.gridRenderer.items);
			}
		}
		out.push(shelf);
	}
	return out;
}

/** The codec of a stream's mimeType, as VideoCaps names it (av01, vp09, avc1, hev1), or ''. */
function codecOf(mime) {
	const m = /codecs="?([a-z0-9]+)/i.exec(mime || '');
	const c = m ? m[1].toLowerCase() : '';
	if (c === 'vp9' || c.indexOf('vp09') === 0) return 'vp09';
	if (c.indexOf('av01') === 0) return 'av01';
	if (c.indexOf('avc1') === 0 || c.indexOf('avc3') === 0) return 'avc1';
	if (c.indexOf('hev1') === 0 || c.indexOf('hvc1') === 0) return 'hev1';
	return '';
}

/**
 * Only the video streams this TV's video chip plays (Android app: nativeSettings.video), up to the screen's height:
 * the WebView would also take AV1 / 8K it can only decode on the processor, which stutters. A Samsung TV (Tizen) only
 * offers what its chip plays; this does the same. Audio stays; a video is never left without any picture stream.
 */
let lastSeen = null;
/** What YouTube offered for the last video and what was kept (Settings › Send a report). */
export function lastFormats() {
	return lastSeen;
}
const shortList = (fs) => (fs || []).filter((f) => f && f.mimeType && f.mimeType.indexOf('video/') === 0).map((f) => `${codecOf(f.mimeType)}-${Math.min(f.width || 0, f.height || 0) || f.height}p${f.fps || ''}`);

export function playableFormats(formats, caps = nativeSettings.video) {
	if (!caps || !caps.hw || !Array.isArray(formats)) return formats;
	const ok = (f) => {
		if (!f || !f.mimeType || f.mimeType.indexOf('video/') !== 0) return true;
		const cap = caps.hw[codecOf(f.mimeType)];
		if (!cap) return true; // a format the app didn't ask about: leave it to YouTube
		const w = f.width || 0, hgt = f.height || 0;
		const size = w && hgt ? Math.min(w, hgt) : hgt; // upright videos (Shorts): their short side
		const limit = (f.fps || 30) > 31 ? cap.h60 : cap.h30;
		if (!limit) return false; // no hardware decoder for it
		return size <= limit;
	};
	const kept = formats.filter(ok);
	const out = kept.some((f) => f && f.mimeType && f.mimeType.indexOf('video/') === 0) ? kept : formats;
	lastSeen = { offered: shortList(formats), kept: shortList(out), caps };
	return out;
}

function cleanPlayerResponse(r) {
	if (!r || typeof r !== 'object') return;
	if (config.get('adblock')) {
		if (r.adPlacements) r.adPlacements = [];
		if (r.playerAds) r.playerAds = false;
		if (r.adSlots) r.adSlots = [];
		if (r.adBreakHeartbeatParams) delete r.adBreakHeartbeatParams;
	}
	if (r.paidContentOverlay && config.get('hidePaidPromo')) r.paidContentOverlay = null;
	if (r.endscreen && config.get('hideEndCards')) r.endscreen = null;
	if (Array.isArray(r.messages) && config.get('skipStillWatching')) {
		r.messages = r.messages.filter((m) => !(m && m.youThereRenderer));
	}
	// Preferred video codec: keep only that codec's video streams when the video has them.
	const codec = config.get('preferredCodec');
	const formats = r.streamingData && r.streamingData.adaptiveFormats;
	if (codec === 'hw' && Array.isArray(formats)) {
		r.streamingData.adaptiveFormats = playableFormats(formats);
	} else if (Array.isArray(formats)) {
		lastSeen = { offered: shortList(formats), kept: null, setting: codec };
	}
	if (codec === 'hw') {
		/* done above */
	} else if (codec && codec !== 'any' && Array.isArray(formats)) {
		const has = formats.some((f) => f && f.mimeType && f.mimeType.indexOf('video/') === 0 && f.mimeType.indexOf(codec) >= 0);
		if (has) {
			r.streamingData.adaptiveFormats = formats.filter(
				(f) => !f || !f.mimeType || f.mimeType.indexOf('audio/') === 0 || f.mimeType.indexOf(codec) >= 0
			);
		}
	}
}

function process(r) {
	// Player answers (the video and its ads), possibly wrapped in another answer.
	cleanPlayerResponse(r);
	if (r.playerResponse) cleanPlayerResponse(r.playerResponse);

	// Shopping and watermark buttons over the video.
	const overlay = r.playerOverlays && r.playerOverlays.playerOverlayRenderer;
	if (overlay && Array.isArray(overlay.timelyActionRenderers) && config.get('hideShopping')) {
		overlay.timelyActionRenderers = overlay.timelyActionRenderers.filter((a) => {
			const type = a && a.timelyActionRenderer && a.timelyActionRenderer.type;
			return type !== 'TIMELY_ACTION_TYPE_SHOPPING' && type !== 'TIMELY_ACTION_TYPE_NFL_WATERMARK';
		});
	}

	// Home and other pages: rows of tiles.
	const surface =
		r.contents &&
		r.contents.tvBrowseRenderer &&
		r.contents.tvBrowseRenderer.content &&
		r.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer &&
		r.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content;
	if (surface) {
		if (surface.sectionListRenderer && surface.sectionListRenderer.contents) {
			surface.sectionListRenderer.contents = cleanShelves(surface.sectionListRenderer.contents);
		}
		if (surface.gridRenderer && surface.gridRenderer.items) {
			surface.gridRenderer.items = cleanItems(surface.gridRenderer.items);
		}
	}
	const nav =
		r.contents &&
		r.contents.tvBrowseRenderer &&
		r.contents.tvBrowseRenderer.content &&
		r.contents.tvBrowseRenderer.content.tvSecondaryNavRenderer;
	if (nav && Array.isArray(nav.sections)) {
		for (const section of nav.sections) {
			const tabs = section && section.tvSecondaryNavSectionRenderer && section.tvSecondaryNavSectionRenderer.tabs;
			if (!Array.isArray(tabs)) continue;
			for (const tab of tabs) {
				const content =
					tab && tab.tabRenderer && tab.tabRenderer.content && tab.tabRenderer.content.tvSurfaceContentRenderer &&
					tab.tabRenderer.content.tvSurfaceContentRenderer.content;
				if (!content) continue;
				if (content.sectionListRenderer && content.sectionListRenderer.contents) {
					content.sectionListRenderer.contents = cleanShelves(content.sectionListRenderer.contents);
				}
				if (content.gridRenderer && content.gridRenderer.items) content.gridRenderer.items = cleanItems(content.gridRenderer.items);
			}
		}
	}
	if (r.contents && r.contents.sectionListRenderer && r.contents.sectionListRenderer.contents) {
		r.contents.sectionListRenderer.contents = cleanShelves(r.contents.sectionListRenderer.contents);
	}

	// "More" pages loaded while scrolling.
	const cc = r.continuationContents;
	if (cc) {
		if (cc.sectionListContinuation && cc.sectionListContinuation.contents) {
			cc.sectionListContinuation.contents = cleanShelves(cc.sectionListContinuation.contents);
		}
		if (cc.horizontalListContinuation && cc.horizontalListContinuation.items) {
			cc.horizontalListContinuation.items = cleanItems(cc.horizontalListContinuation.items);
		}
		if (cc.gridContinuation && cc.gridContinuation.items) {
			cc.gridContinuation.items = cleanItems(cc.gridContinuation.items);
		}
	}

	// The "Up next" list next to the player.
	const pivot =
		r.contents &&
		r.contents.singleColumnWatchNextResults &&
		r.contents.singleColumnWatchNextResults.pivot &&
		r.contents.singleColumnWatchNextResults.pivot.sectionListRenderer;
	if (pivot && pivot.contents) pivot.contents = cleanShelves(pivot.contents);

	// Ads between Shorts.
	if (!Array.isArray(r) && Array.isArray(r.entries) && config.get('adblock')) {
		r.entries = r.entries.filter((e) => {
			const ep = e && e.command && e.command.reelWatchEndpoint;
			return !(ep && ep.adClientParams && ep.adClientParams.isAd);
		});
	}
}

export function initAdblock() {
	addProcessor('adblock', process);
}

// Exposed for the tests.
export const _test = { process, isShortItem };
