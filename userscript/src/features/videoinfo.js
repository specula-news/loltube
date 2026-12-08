// What Loltube's player knows about a video beyond the picture: the description, the channel,
// likes, the subscription and its bell, comments, and the subtitle tracks (with YouTube's
// automatic translation). It comes from YouTube's own answers (the player answer through the
// JSON hook, the "next" answer Loltube asks for) and the actions go through InnerTube, signed in
// with Loltube's own sign-in.
import { addProcessor, textOf } from '../hooks.js';
import * as yt from '../yt.js';

const byId = new Map();
const MAX = 12;

/** Keeps the player answers YouTube parses (videoDetails + captions) for Loltube's player. */
export function initVideoInfo() {
	addProcessor('videoinfo', (o) => {
		const d = o.videoDetails;
		if (!d || !d.videoId || !(o.playabilityStatus || o.streamingData || o.captions)) return;
		byId.set(d.videoId, { details: d, captions: (o.captions && o.captions.playerCaptionsTracklistRenderer) || null, micro: (o.microformat && o.microformat.playerMicroformatRenderer) || null });
		while (byId.size > MAX) byId.delete(byId.keys().next().value);
	});
}

/** { details, captions, micro } for a video YouTube has loaded, or null. */
export function videoInfo(id) {
	const hit = byId.get(id);
	if (hit) return hit;
	try {
		const p = yt.player();
		const r = p && p.getPlayerResponse && p.getPlayerResponse();
		if (r && r.videoDetails && r.videoDetails.videoId === id) return { details: r.videoDetails, captions: (r.captions && r.captions.playerCaptionsTracklistRenderer) || null, micro: null };
	} catch (e) {
		/* not available on this player */
	}
	return null;
}

function walk(node, fn, depth, path) {
	if (!node || typeof node !== 'object' || depth > 40) return;
	if (fn(node, path) === false) return;
	if (Array.isArray(node)) {
		for (const n of node) walk(n, fn, depth + 1, path);
		return;
	}
	for (const k in node) {
		if (k === 'trackingParams' || k === 'responseContext') continue;
		const v = node[k];
		if (v && typeof v === 'object') walk(v, fn, depth + 1, path);
	}
}

const lastThumb = (t) => {
	const list = (t && t.thumbnails) || [];
	const u = list.length ? list[list.length - 1].url : null;
	return u && u.indexOf('//') === 0 ? 'https:' + u : u;
};

const COMMENT_MARK = /comment/i;

function tokenOf(n) {
	const c = n.continuationEndpoint || n.continuationCommand ? n : null;
	if (c && c.continuationEndpoint && c.continuationEndpoint.continuationCommand) return c.continuationEndpoint.continuationCommand.token;
	if (n.continuationCommand && n.continuationCommand.token) return n.continuationCommand.token;
	if (n.nextContinuationData && n.nextContinuationData.continuation) return n.nextContinuationData.continuation;
	if (n.reloadContinuationData && n.reloadContinuationData.continuation) return n.reloadContinuationData.continuation;
	return null;
}

/** Everything the player shows about a video, from YouTube's "next" answer. */
export function parseNext(resp) {
	const out = { like: null, likeCount: '', subscribed: null, channelId: null, channel: '', avatar: null, subscribers: '', bell: [], commentsToken: null, commentsCount: '', views: '', date: '', description: '' };
	walk(resp, (n) => {
		if (typeof n.likeStatus === 'string' && out.like == null) out.like = n.likeStatus;
		if (n.likeButtonRenderer && !out.likeCount) {
			const l = n.likeButtonRenderer;
			if (typeof l.likeCount === 'number') out.likeCount = l.likeCount.toLocaleString();
			else out.likeCount = textOf(l.likeCountWithLikeText || l.likeCountText) || '';
		}
		if (n.subscribeButtonRenderer) {
			const s = n.subscribeButtonRenderer;
			if (out.subscribed == null && typeof s.subscribed === 'boolean') out.subscribed = s.subscribed;
			if (!out.channelId && s.channelId) out.channelId = s.channelId;
			if (!out.subscribers) out.subscribers = textOf(s.subscriberCountText) || '';
		}
		if (n.videoOwnerRenderer) {
			const o = n.videoOwnerRenderer;
			const ep = o.navigationEndpoint && o.navigationEndpoint.browseEndpoint;
			if (ep && ep.browseId && !out.channelId) out.channelId = ep.browseId;
			if (!out.channel) out.channel = textOf(o.title);
			if (!out.avatar) out.avatar = lastThumb(o.thumbnail);
			if (!out.subscribers) out.subscribers = textOf(o.subscriberCountText) || '';
		}
		// The bell: YouTube's menu of notification choices for this channel.
		const ep = (n.serviceEndpoint && n.serviceEndpoint.modifyChannelNotificationPreferenceEndpoint) || (n.command && n.command.modifyChannelNotificationPreferenceEndpoint);
		if (ep && ep.params) {
			const label = textOf(n.text) || textOf(n.title) || textOf(n.label) || '';
			if (label && !out.bell.some((b) => b.params === ep.params)) out.bell.push({ label, params: ep.params, icon: (n.icon && n.icon.iconType) || '', selected: !!n.isSelected });
		}
		if (n.videoPrimaryInfoRenderer) {
			const p = n.videoPrimaryInfoRenderer;
			const vc = p.viewCount && p.viewCount.videoViewCountRenderer;
			if (vc && !out.views) out.views = textOf(vc.viewCount) || textOf(vc.shortViewCount) || '';
			if (!out.date) out.date = textOf(p.dateText) || textOf(p.relativeDateText) || '';
		}
		if (n.videoSecondaryInfoRenderer && !out.description) {
			const s = n.videoSecondaryInfoRenderer;
			out.description = (s.attributedDescription && s.attributedDescription.content) || textOf(s.description) || '';
		}
		// Comments: the first continuation inside anything YouTube marks as comments.
		if (!out.commentsToken) {
			const mark = n.panelIdentifier || n.sectionIdentifier || n.targetId || n.identifier || '';
			if (typeof mark === 'string' && COMMENT_MARK.test(mark)) {
				walk(
					n,
					(m) => {
						const t = !out.commentsToken && tokenOf(m);
						if (t) out.commentsToken = t;
						return !out.commentsToken;
					},
					0
				);
			}
			if (n.commentsEntryPointHeaderRenderer && !out.commentsCount) out.commentsCount = textOf(n.commentsEntryPointHeaderRenderer.commentCount) || '';
		}
	}, 0);
	return out;
}

// ── Actions (they need you signed in) ────────────────────────────────────────────
export function rate(videoId, how) {
	const path = how === 'like' ? '/youtubei/v1/like/like' : how === 'dislike' ? '/youtubei/v1/like/dislike' : '/youtubei/v1/like/removelike';
	return yt.innertube(path, { target: { videoId } });
}

export function subscribe(channelId, on) {
	return yt.innertube(on ? '/youtubei/v1/subscription/subscribe' : '/youtubei/v1/subscription/unsubscribe', { channelIds: [channelId] });
}

export function setBell(params) {
	return yt.innertube('/youtubei/v1/notification/modify_channel_preference', { params });
}

export function watchLater(videoId, add) {
	return yt.innertube('/youtubei/v1/browse/edit_playlist', {
		playlistId: 'WL',
		actions: [add ? { addedVideoId: videoId, action: 'ACTION_ADD_VIDEO' } : { removedVideoId: videoId, action: 'ACTION_REMOVE_VIDEO_BY_VIDEO_ID' }],
	});
}

// ── Comments ──────────────────────────────────────────────────────────────────────
function cfgValue(name) {
	try {
		if (window.ytcfg && window.ytcfg.get) return window.ytcfg.get(name);
	} catch (e) {}
	return undefined;
}

/** The web client's "next" (YouTube's TV answer doesn't always carry the comments). */
async function webNext(payload) {
	const tv = (cfgValue('INNERTUBE_CONTEXT') || {}).client || {};
	const client = { clientName: 'WEB', clientVersion: '2.20251201.01.00', hl: tv.hl || 'en', gl: tv.gl || 'US' };
	const r = await fetch('/youtubei/v1/next?prettyPrint=false', {
		method: 'POST',
		credentials: 'omit',
		headers: { 'Content-Type': 'application/json', 'X-Youtube-Client-Name': '1', 'X-Youtube-Client-Version': client.clientVersion },
		body: JSON.stringify(Object.assign({ context: { client } }, payload)),
		ltNoAuth: true,
	});
	if (!r.ok) throw new Error('YouTube answered ' + r.status);
	return r.json();
}

function parseComments(resp) {
	const list = [];
	let next = null;
	walk(resp, (n) => {
		if (n.commentRenderer) {
			const c = n.commentRenderer;
			list.push({ author: textOf(c.authorText), text: textOf(c.contentText), time: textOf(c.publishedTimeText), likes: textOf(c.voteCount), avatar: lastThumb(c.authorThumbnail), replies: c.replyCount || 0 });
			return false;
		}
		if (n.commentEntityPayload) {
			const c = n.commentEntityPayload;
			const p = c.properties || {};
			const a = c.author || {};
			const t = c.toolbar || {};
			list.push({ author: a.displayName || '', text: (p.content && p.content.content) || '', time: p.publishedTime || '', likes: t.likeCountNotliked || '', avatar: a.avatarThumbnailUrl || null, replies: Number(t.replyCount) || 0 });
			return false;
		}
		if (n.continuationItemRenderer) {
			const t = tokenOf(n.continuationItemRenderer);
			if (t) next = t;
			return false;
		}
	}, 0);
	return { comments: list.filter((c) => c.text), next };
}

/** First page of comments: { comments, next, viaWeb }. */
export async function firstComments(videoId, tvToken) {
	if (tvToken) {
		try {
			const r = parseComments(await yt.innertube('/youtubei/v1/next', { continuation: tvToken }));
			if (r.comments.length) return Object.assign(r, { viaWeb: false });
		} catch (e) {
			/* try the web answer */
		}
	}
	const page = await webNext({ videoId });
	const token = parseNext(page).commentsToken;
	if (!token) return { comments: [], next: null, viaWeb: true };
	return Object.assign(parseComments(await webNext({ continuation: token })), { viaWeb: true });
}

export async function moreComments(token, viaWeb) {
	return parseComments(viaWeb ? await webNext({ continuation: token }) : await yt.innertube('/youtubei/v1/next', { continuation: token }));
}

// ── Subtitles ─────────────────────────────────────────────────────────────────────
export function captionTracks(id) {
	const v = videoInfo(id);
	const c = v && v.captions;
	if (!c || !Array.isArray(c.captionTracks)) return { tracks: [], languages: [] };
	return {
		tracks: c.captionTracks.map((t) => ({ url: t.baseUrl, lang: t.languageCode, name: textOf(t.name) || t.languageCode, auto: t.kind === 'asr', translatable: t.isTranslatable !== false })),
		languages: (c.translationLanguages || []).map((l) => ({ lang: l.languageCode, name: textOf(l.languageName) || l.languageCode })),
	};
}

/** The cues of a track ({ start, end, text } in seconds), translated when tlang is given. */
export async function loadCues(track, tlang) {
	let url = track.url;
	if (!url) throw new Error('no track');
	url = url.replace(/([?&])fmt=[^&]*/, '$1').replace(/[?&]$/, '');
	url += (url.indexOf('?') < 0 ? '?' : '&') + 'fmt=json3' + (tlang && tlang !== track.lang ? '&tlang=' + encodeURIComponent(tlang) : '');
	const r = await fetch(url, { credentials: 'include' });
	if (!r.ok) throw new Error('subtitles: ' + r.status);
	const text = await r.text();
	if (!text) throw new Error('subtitles: empty');
	const data = JSON.parse(text);
	const cues = [];
	for (const e of data.events || []) {
		if (!e.segs) continue;
		const t = e.segs
			.map((s) => s.utf8 || '')
			.join('')
			.replace(/\s+\n/g, '\n')
			.trim();
		if (!t) continue;
		const start = (e.tStartMs || 0) / 1000;
		const end = start + (e.dDurationMs || 2000) / 1000;
		cues.push({ start, end, text: t });
	}
	if (!cues.length) throw new Error('subtitles: no lines');
	return cues;
}
