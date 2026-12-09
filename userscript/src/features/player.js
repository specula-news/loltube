// Video player settings: default / remembered speed, preferred quality, keeping the TV awake.
import * as config from '../config.js';
import { keepScreenOn } from '../platform.js';
import * as yt from '../yt.js';
import { showSpeed, toast } from '../ui/widgets.js';

let lastVideoId = null;
let ourRateChange = false;
let attachedVideo = null;
let qualityApplied = null;

function setRate(rate) {
	const p = yt.player();
	const v = yt.video();
	ourRateChange = true;
	try {
		if (p && typeof p.setPlaybackRate === 'function') p.setPlaybackRate(rate);
		if (v && Math.abs(v.playbackRate - rate) > 0.01) v.playbackRate = rate;
	} catch (e) {
		/* ignore */
	}
	setTimeout(() => (ourRateChange = false), 300);
}

/** Sets the speed (from Loltube's player) and remembers it when that is switched on. */
export function setSpeed(rate) {
	setRate(rate);
	config.set('lastSpeed', rate);
	showSpeed(rate);
}

export function changeSpeed(delta) {
	const v = yt.video();
	if (!v) return;
	const rate = Math.max(0.25, Math.min(4, Math.round((v.playbackRate + delta) * 100) / 100));
	setRate(rate);
	config.set('lastSpeed', rate);
	showSpeed(rate);
}

function wantedRate() {
	return config.get('rememberSpeed') ? config.get('lastSpeed') || 1 : config.get('defaultSpeed') || 1;
}

// YouTube's names for the resolutions.
export const QUALITY_IDS = { 4320: 'highres', 2160: 'hd2160', 1440: 'hd1440', 1080: 'hd1080', 720: 'hd720', 480: 'large', 360: 'medium', 240: 'small', 144: 'tiny' };
const HEIGHT_OF = {};
for (const h in QUALITY_IDS) HEIGHT_OF[QUALITY_IDS[h]] = Number(h);

let qualityTarget = null; // the YouTube quality id Loltube keeps for this video
let qualityChecked = 0;

/** The resolution to use: the exact one, or the best one below it that the video has. */
function pickQuality(p, pref) {
	let levels = [];
	try {
		levels = (p.getAvailableQualityLevels && p.getAvailableQualityLevels()) || [];
	} catch (e) {
		return null;
	}
	const avail = levels.filter((q) => HEIGHT_OF[q]).sort((a, b) => HEIGHT_OF[b] - HEIGHT_OF[a]);
	if (!avail.length) return null;
	if (pref === 'max') return avail[0];
	const target = parseInt(pref, 10);
	return avail.find((q) => HEIGHT_OF[q] <= target) || avail[avail.length - 1];
}

/** Sets a resolution now (the player's Quality menu and the setting both use this). */
export function setQuality(q) {
	const p = yt.player();
	if (!p || !q) return false;
	try {
		if (q === 'auto') {
			if (p.setPlaybackQualityRange) p.setPlaybackQualityRange('auto', 'auto');
			if (p.setPlaybackQuality) p.setPlaybackQuality('auto');
			qualityTarget = null;
			return true;
		}
		// Same lowest and highest: YouTube can't step down when the connection gets slower.
		if (p.setPlaybackQualityRange) p.setPlaybackQualityRange(q, q);
		if (p.setPlaybackQuality) p.setPlaybackQuality(q);
		return true;
	} catch (e) {
		return false;
	}
}

/** Settings › Player › Resolution: chosen once per video, and kept there when "Force" is on. */
function applyQuality(videoId) {
	const pref = config.get('preferredQuality');
	if (!pref || pref === 'auto') return;
	const p = yt.player();
	if (!p) return;
	if (qualityApplied !== videoId) {
		const q = pickQuality(p, pref);
		if (!q) return;
		if (setQuality(q)) {
			qualityApplied = videoId;
			qualityTarget = q;
			qualityChecked = Date.now();
		}
		return;
	}
	// "Highest available": YouTube may offer higher ones a moment after the video starts (not after a step down).
	if (pref === 'max' && loweredFor !== videoId && Date.now() - qualityChecked >= 3000) {
		const best = pickQuality(p, 'max');
		if (best && best !== qualityTarget && HEIGHT_OF[best] > (HEIGHT_OF[qualityTarget] || 0) && setQuality(best)) {
			qualityTarget = best;
			qualityChecked = Date.now();
			return;
		}
	}
	// Forced: YouTube lowered it anyway (slow connection, a new section of the video)? Back up.
	if (!config.get('forceQuality') || !qualityTarget || Date.now() - qualityChecked < 3000) return;
	qualityChecked = Date.now();
	try {
		const now = p.getPlaybackQuality && p.getPlaybackQuality();
		if (now && now !== qualityTarget && now !== 'unknown') setQuality(qualityTarget);
	} catch (e) {
		/* the player API changed */
	}
}

/** The player's Quality menu picked one for this video: keep that one (until the next video). */
export function holdQuality(q) {
	const r = yt.route();
	qualityApplied = r.videoId || qualityApplied;
	qualityTarget = q === 'auto' ? null : q;
	qualityChecked = Date.now();
}

function onRateChange() {
	if (ourRateChange || !attachedVideo) return;
	const rate = attachedVideo.playbackRate;
	if (config.get('rememberSpeed')) config.set('lastSpeed', rate);
	if (Math.abs(rate - 1) > 0.01) showSpeed(rate);
}

function onPlayState() {
	if (!attachedVideo) return;
	keepScreenOn(!attachedVideo.paused && !attachedVideo.ended);
}

function attach(v) {
	if (attachedVideo === v) return;
	if (attachedVideo) {
		attachedVideo.removeEventListener('ratechange', onRateChange);
		attachedVideo.removeEventListener('play', onPlayState);
		attachedVideo.removeEventListener('pause', onPlayState);
		attachedVideo.removeEventListener('ended', onPlayState);
		attachedVideo.removeEventListener('waiting', onWaiting);
		attachedVideo.removeEventListener('seeking', onSeeking);
	}
	attachedVideo = v;
	v.addEventListener('ratechange', onRateChange);
	v.addEventListener('waiting', onWaiting);
	v.addEventListener('seeking', onSeeking);
	v.addEventListener('play', onPlayState);
	v.addEventListener('pause', onPlayState);
	v.addEventListener('ended', onPlayState);
}

export function initPlayer() {
	setInterval(() => {
		const r = yt.route();
		const v = yt.video();
		if (v) attach(v);
		if (r.kind !== 'watch' || !r.videoId) {
			if (attachedVideo && attachedVideo.paused) keepScreenOn(false);
			return;
		}
		if (!v || v.readyState < 1) return;
		if (r.videoId !== lastVideoId) {
			lastVideoId = r.videoId;
			const rate = wantedRate();
			if (Math.abs(rate - 1) > 0.01) {
				setRate(rate);
				if (!document.documentElement.classList.contains('lt-previewing')) showSpeed(rate);
			}
		}
		if (!v.paused) {
			applyQuality(r.videoId);
			watchDrops(v, r.videoId);
		}
	}, 600);
}

// ---- The TV can't keep up (it drops many frames): one step lower, and say so ----
let dropBase = null;
let loweredFor = null; // this video was stepped down: "Highest" must not raise it again
let stalls = []; // when the video stopped to load (not right after a jump)
let lastSeek = 0;

function onSeeking() {
	lastSeek = Date.now();
}

function onWaiting() {
	const v = attachedVideo;
	if (!v || v.paused || v.currentTime < 3 || Date.now() - lastSeek < 4000) return;
	stalls.push(Date.now());
}

function watchDrops(v, videoId) {
	// Stopped to load three times within a minute: the connection can't keep up with this resolution.
	stalls = stalls.filter((t) => Date.now() - t < 60000);
	if (stalls.length >= 3) {
		stalls = [];
		stepDown(videoId, 'connection');
		return;
	}
	if (typeof v.getVideoPlaybackQuality !== 'function' || v.seeking || v.readyState < 3) {
		dropBase = null;
		return;
	}
	const q = v.getVideoPlaybackQuality();
	const now = Date.now();
	if (!dropBase || dropBase.id !== videoId || q.totalVideoFrames < dropBase.total) {
		dropBase = { id: videoId, at: now, total: q.totalVideoFrames, dropped: q.droppedVideoFrames };
		return;
	}
	if (now - dropBase.at < 8000) return;
	const frames = q.totalVideoFrames - dropBase.total;
	const dropped = q.droppedVideoFrames - dropBase.dropped;
	dropBase = { id: videoId, at: now, total: q.totalVideoFrames, dropped: q.droppedVideoFrames };
	// Dropped frames are not acted on: the WebView counts some on TVs even when the picture is smooth (see the report).
	void frames;
	void dropped;
}

function stepDown(videoId, why) {
	const p = yt.player();
	if (!p) return;
	try {
		const now = p.getPlaybackQuality && p.getPlaybackQuality();
		const levels = ((p.getAvailableQualityLevels && p.getAvailableQualityLevels()) || [])
			.filter((q) => HEIGHT_OF[q])
			.sort((a, b) => HEIGHT_OF[b] - HEIGHT_OF[a]);
		const lower = levels.find((q) => HEIGHT_OF[q] < (HEIGHT_OF[now] || 0));
		if (!lower || HEIGHT_OF[lower] < 480) return;
		if (setQuality(lower)) {
			qualityApplied = videoId;
			qualityTarget = lower;
			qualityChecked = Date.now();
			loweredFor = videoId;
			toast(why === 'connection' ? `The connection couldn’t keep up with ${HEIGHT_OF[now]}p: playing ${HEIGHT_OF[lower]}p` : `The TV couldn’t keep up with ${HEIGHT_OF[now]}p: playing ${HEIGHT_OF[lower]}p`);
		}
	} catch (e) {
		/* the player API changed */
	}
}
