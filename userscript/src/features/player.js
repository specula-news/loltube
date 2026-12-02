// Video player settings: default / remembered speed, preferred quality, keeping the TV awake.
import * as config from '../config.js';
import { keepScreenOn } from '../platform.js';
import * as yt from '../yt.js';
import { showSpeed } from '../ui/widgets.js';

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

function applyQuality(videoId) {
	const pref = config.get('preferredQuality');
	if (!pref || pref === 'auto' || qualityApplied === videoId) return;
	const p = yt.player();
	if (!p || typeof p.getAvailableQualityData !== 'function' || typeof p.setPlaybackQualityRange !== 'function') return;
	try {
		const list = p.getAvailableQualityData() || [];
		if (!list.length) return;
		const target = parseInt(pref, 10);
		// The exact one, or the best one below it.
		const sorted = list
			.map((q) => ({ q, v: parseInt(q.qualityLabel, 10) || 0 }))
			.filter((x) => x.v > 0)
			.sort((a, b) => b.v - a.v);
		const pick = sorted.find((x) => x.v <= target) || sorted[sorted.length - 1];
		if (pick) {
			p.setPlaybackQualityRange(pick.q.quality, pick.q.quality);
			qualityApplied = videoId;
		}
	} catch (e) {
		/* ignore: the player API changed */
	}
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
	}
	attachedVideo = v;
	v.addEventListener('ratechange', onRateChange);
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
				showSpeed(rate);
			}
		}
		if (!v.paused) applyQuality(r.videoId);
	}, 600);
}
