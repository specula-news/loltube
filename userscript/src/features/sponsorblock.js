// SponsorBlock (https://sponsor.ajay.app): skips sponsors, self-promotion, "like and subscribe"
// reminders and more, using segments other viewers marked. Uses the privacy-friendly lookup
// (only the first 4 characters of a hash of the video id are sent).
import * as config from '../config.js';
import { httpJson } from '../platform.js';
import * as yt from '../yt.js';
import { toast } from '../ui/widgets.js';

export const CATEGORIES = {
	sponsor: { name: 'Sponsor', color: '#00d400' },
	selfpromo: { name: 'Self-promotion', color: '#ffff00' },
	interaction: { name: 'Interaction reminder', color: '#cc00ff' },
	intro: { name: 'Intro', color: '#00ffff' },
	outro: { name: 'Endcards / credits', color: '#0202ed' },
	preview: { name: 'Preview / recap', color: '#008fd6' },
	music_offtopic: { name: 'Non-music part', color: '#ff9900' },
	filler: { name: 'Filler tangent', color: '#7300ff' },
};

let current = null; // { videoId, segments, video, skipped }

async function sha256Prefix(text) {
	try {
		if (window.crypto && crypto.subtle && window.TextEncoder) {
			const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
			const bytes = new Uint8Array(buf);
			let hex = '';
			for (let i = 0; i < 2; i++) hex += ('0' + bytes[i].toString(16)).slice(-2);
			return hex;
		}
	} catch (e) {
		/* fall through */
	}
	return null;
}

async function fetchSegments(videoId) {
	const cats = Object.keys(CATEGORIES).filter((c) => (config.get('sbCategories') || {})[c] !== 'off');
	if (!cats.length) return [];
	const q = '?categories=' + encodeURIComponent(JSON.stringify(cats)) + '&actionTypes=' + encodeURIComponent('["skip","mute"]');
	const prefix = await sha256Prefix(videoId);
	try {
		if (prefix) {
			const list = await httpJson('https://sponsor.ajay.app/api/skipSegments/' + prefix + q);
			const mine = (list || []).find((v) => v.videoID === videoId);
			return (mine && mine.segments) || [];
		}
		return (await httpJson('https://sponsor.ajay.app/api/skipSegments?videoID=' + encodeURIComponent(videoId) + '&' + q.slice(1))) || [];
	} catch (e) {
		return []; // 404 = no segments for this video
	}
}

function onTime() {
	const c = current;
	if (!c || !c.video) return;
	const v = c.video;
	const t = v.currentTime;
	const modes = config.get('sbCategories') || {};
	for (const s of c.segments) {
		const [start, end] = s.segment;
		if (modes[s.category] !== 'skip') continue;
		if (t >= start && t < end - 0.35) {
			// Skip once per entry into the segment, so seeking back into it on purpose works.
			if (c.inside === s.UUID) continue;
			c.inside = s.UUID;
			v.currentTime = Math.min(end, v.duration || end);
			if (config.get('sbToast') && !document.documentElement.classList.contains('lt-previewing')) toast('Skipped: ' + ((CATEGORIES[s.category] || {}).name || s.category), { icon: 'skip', kind: 'sb' });
			return;
		}
	}
	if (c.inside && !c.segments.some((s) => s.UUID === c.inside && t >= s.segment[0] && t < s.segment[1])) c.inside = null;
}

function drawMarkers() {
	const c = current;
	if (!c || !config.get('sbMarkers') || !c.video || !c.video.duration) return;
	const bar = document.querySelector('ytlr-progress-bar, .ytLrProgressBarSlider, [idomkey="slider"]');
	if (!bar) return;
	let box = bar.querySelector('.lt-sb-markers');
	if (box && box.getAttribute('data-video') === c.videoId) return;
	if (box) box.remove();
	box = document.createElement('div');
	box.className = 'lt-sb-markers';
	box.setAttribute('data-video', c.videoId);
	box.style.cssText = 'position:absolute;left:0;right:0;top:0;bottom:0;pointer-events:none;z-index:2;';
	const d = c.video.duration;
	const modes = config.get('sbCategories') || {};
	for (const s of c.segments) {
		if (modes[s.category] === 'off') continue;
		const m = document.createElement('div');
		const left = (s.segment[0] / d) * 100;
		const width = Math.max(0.3, ((s.segment[1] - s.segment[0]) / d) * 100);
		m.style.cssText =
			'position:absolute;top:0;bottom:0;left:' + left + '%;width:' + width + '%;opacity:.85;background:' + ((CATEGORIES[s.category] || {}).color || '#fff');
		box.appendChild(m);
	}
	if (getComputedStyle(bar).position === 'static') bar.style.position = 'relative';
	bar.appendChild(box);
}

function attach() {
	const c = current;
	if (!c) return;
	const v = yt.video();
	if (v && v !== c.video) {
		if (c.video) c.video.removeEventListener('timeupdate', onTime);
		c.video = v;
		v.addEventListener('timeupdate', onTime);
	}
	drawMarkers();
}

async function load(videoId) {
	if (current && current.videoId === videoId) return;
	if (current && current.video) current.video.removeEventListener('timeupdate', onTime);
	current = { videoId, segments: [], video: null, inside: null };
	const segments = await fetchSegments(videoId);
	if (!current || current.videoId !== videoId) return;
	current.segments = segments.filter((s) => s && Array.isArray(s.segment));
	attach();
}

/** Segments known for this video (for Loltube's own timeline). */
export function currentSegments(videoId) {
	return current && current.videoId === videoId ? current.segments : [];
}

/** Jumps over a segment (the player's "Skip" button for segments that are only marked). */
export function skipSegment(seg) {
	const v = current && current.video;
	if (!v || !seg) return;
	current.inside = seg.UUID;
	v.currentTime = Math.min(seg.segment[1], v.duration || seg.segment[1]);
}

export function initSponsorBlock() {
	setInterval(() => {
		if (!config.get('sponsorBlock')) {
			if (current && current.video) current.video.removeEventListener('timeupdate', onTime);
			current = null;
			return;
		}
		const r = yt.route();
		if (r.kind === 'watch' && r.videoId) {
			if (!current || current.videoId !== r.videoId) load(r.videoId);
			else attach();
		}
	}, 700);
}
