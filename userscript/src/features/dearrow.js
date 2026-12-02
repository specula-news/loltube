// DeArrow (https://dearrow.ajay.app): honest titles (and optionally thumbnails) chosen by viewers
// instead of clickbait. Works on Loltube Home and on YouTube's own screens.
import * as config from '../config.js';
import { httpJson } from '../platform.js';
import { addProcessor } from '../hooks.js';

const cache = {}; // videoId → { title, thumb } | null
const waiting = {};
let active = 0;
const queue = [];

function pump() {
	while (active < 4 && queue.length) {
		const job = queue.shift();
		active++;
		job().then(
			() => {
				active--;
				pump();
			},
			() => {
				active--;
				pump();
			}
		);
	}
}

function cleanTitle(t) {
	return String(t || '')
		.replace(/^>\s*/, '')
		.trim();
}

/** Resolves to { title, thumb } or null. */
export function branding(videoId) {
	if (!videoId) return Promise.resolve(null);
	if (videoId in cache) return Promise.resolve(cache[videoId]);
	if (waiting[videoId]) return waiting[videoId];
	waiting[videoId] = new Promise((resolve) => {
		queue.push(() =>
			httpJson('https://sponsor.ajay.app/api/branding?videoID=' + encodeURIComponent(videoId))
				.then((data) => {
					let out = null;
					const title = data && data.titles && data.titles.find((t) => t && !t.original && (t.votes >= 0 || t.locked));
					const thumb = data && data.thumbnails && data.thumbnails.find((t) => t && !t.original && typeof t.timestamp === 'number');
					if (title || thumb) {
						out = {
							title: title ? cleanTitle(title.title) : null,
							thumb: thumb
								? 'https://dearrow-thumb.ajay.app/api/v1/getThumbnail?videoID=' + encodeURIComponent(videoId) + '&time=' + thumb.timestamp
								: null,
						};
					}
					cache[videoId] = out;
					resolve(out);
				})
				.catch(() => {
					cache[videoId] = null;
					resolve(null);
				})
		);
		pump();
	});
	return waiting[videoId];
}

// YouTube's own screens: change the tiles' titles in the answer (YouTube draws them a moment later).
function processItems(items) {
	if (!Array.isArray(items) || !config.get('deArrow')) return;
	for (const item of items) {
		const t = item && item.tileRenderer;
		const l = item && item.lockupViewModel;
		const id = (t && t.contentType === 'TILE_CONTENT_TYPE_VIDEO' && t.contentId) || (l && l.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO' && l.contentId);
		if (!id) continue;
		branding(id).then((b) => {
			if (!b) return;
			if (b.title) {
				if (t && t.metadata && t.metadata.tileMetadataRenderer) t.metadata.tileMetadataRenderer.title = { simpleText: b.title };
				if (l && l.metadata && l.metadata.lockupMetadataViewModel && l.metadata.lockupMetadataViewModel.title) l.metadata.lockupMetadataViewModel.title.content = b.title;
			}
			if (b.thumb && config.get('deArrowThumbs')) {
				const pic = [{ url: b.thumb, width: 1280, height: 720 }];
				if (t && t.header && t.header.tileHeaderRenderer && t.header.tileHeaderRenderer.thumbnail) t.header.tileHeaderRenderer.thumbnail.thumbnails = pic;
				if (l && l.contentImage && l.contentImage.thumbnailViewModel && l.contentImage.thumbnailViewModel.image) l.contentImage.thumbnailViewModel.image.sources = pic;
			}
		});
	}
}

function process(r) {
	if (!config.get('deArrow')) return;
	const surface =
		r.contents && r.contents.tvBrowseRenderer && r.contents.tvBrowseRenderer.content && r.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer &&
		r.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content;
	const shelves =
		(surface && surface.sectionListRenderer && surface.sectionListRenderer.contents) ||
		(r.continuationContents && r.continuationContents.sectionListContinuation && r.continuationContents.sectionListContinuation.contents);
	if (Array.isArray(shelves)) {
		for (const s of shelves) {
			const list = s && s.shelfRenderer && s.shelfRenderer.content && s.shelfRenderer.content.horizontalListRenderer;
			if (list) processItems(list.items);
		}
	}
	const cont = r.continuationContents && r.continuationContents.horizontalListContinuation;
	if (cont) processItems(cont.items);
}

export function initDeArrow() {
	addProcessor('dearrow', process);
}
