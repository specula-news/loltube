// Loltube's own player screen. YouTube's player still decodes the video underneath (ad-free, with
// SponsorBlock), but everything you see and press is Loltube's: title, timeline, buttons, menus,
// "Up next" and the end screen. YouTube's own player controls stay hidden.
import * as config from '../config.js';
import * as yt from '../yt.js';
import { extractPage, bigThumb, fallbackThumb } from '../data.js';
import { CATEGORIES, currentSegments, skipSegment } from '../features/sponsorblock.js';
import { setSpeed, setQuality, holdQuality, QUALITY_IDS } from '../features/player.js';
import { branding } from '../features/dearrow.js';
import { h, icon, clear, img } from './dom.js';
import { layer } from './stage.js';
import { onActivate, setFocus } from './input.js';
import { openScope } from './scope.js';
import { openDialog } from './dialog.js';
import { clockEl, toast } from './widgets.js';

const QUALITY_NAMES = {
	highres: '4320p 8K',
	hd2160: '2160p 4K',
	hd1440: '1440p',
	hd1080: '1080p',
	hd720: '720p',
	large: '480p',
	medium: '360p',
	small: '240p',
	tiny: '144p',
	auto: 'Automatic',
};
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

export function fmtTime(t) {
	if (!isFinite(t) || t < 0) t = 0;
	t = Math.floor(t);
	const s = t % 60;
	const m = Math.floor(t / 60) % 60;
	const hr = Math.floor(t / 3600);
	const ss = (s < 10 ? '0' : '') + s;
	return hr ? hr + ':' + (m < 10 ? '0' : '') + m + ':' + ss : m + ':' + ss;
}

/**
 * ctl: { play(card) – plays another video, exit() – leave the player for Loltube Home,
 *        openSettings(section), detach() – stop YouTube's player, interrupt() → true when
 *        YouTube is asking for something (Loltube then shows it in its own style) }
 */
export function createPlayer(ctl) {
	let info = null; // { videoId, title, channel, thumb }
	let open = false;
	let sc = null;
	let openedAt = 0;
	let started = false;
	let lastT = null;
	let lastAdvance = 0;
	let controlsOn = false;
	let hideTimer = null;
	let tickTimer = null;
	let endState = null; // null | { countdown, timer }
	let upNext = null;
	let related = [];
	let markersKey = '';
	let errorShown = false;
	let interruptAt = 0;
	const scrub = { target: null, last: 0, count: 0, timer: null };

	// ── Building blocks ─────────────────────────────────────────────────────────
	const poster = img(null, null, 'lt-pl-poster');
	const posterShade = h('div', { class: 'lt-pl-poster-shade' });
	const spinner = h('div', { class: 'lt-pl-spin' }, h('div', { class: 'lt-spinner' }));
	const flash = h('div', { class: 'lt-pl-flash' });
	const tap = h('div', { class: 'lt-pl-tap' });
	const titleEl = h('div', { class: 'lt-pl-title' });
	const subEl = h('div', { class: 'lt-pl-sub' });
	const clock = clockEl('lt-pl-clock');
	const top = h('div', { class: 'lt-pl-top' }, h('div', { class: 'lt-pl-heading' }, titleEl, subEl), clock);

	const buf = h('div', { class: 'lt-pl-buf' });
	const played = h('div', { class: 'lt-pl-played' });
	const marks = h('div', { class: 'lt-pl-marks' });
	const knob = h('div', { class: 'lt-pl-knob' });
	const scrubLabel = h('div', { class: 'lt-pl-scrub' });
	const track = h('div', { class: 'lt-pl-track' }, buf, marks, played, knob, scrubLabel);
	const bar = h('div', { class: 'lt-f lt-pl-bar', data: { role: 'bar' } }, track);
	const curEl = h('span', { class: 'lt-pl-cur' }, '0:00');
	const durEl = h('span', { class: 'lt-pl-dur' }, '');
	const times = h('div', { class: 'lt-pl-times' }, curEl, durEl);

	const btn = (role, ic, label, fn, cls) => {
		const b = h('div', { class: 'lt-f lt-pl-btn' + (cls ? ' ' + cls : ''), data: { role }, title: label }, icon(ic));
		onActivate(b, () => {
			poke();
			fn(b);
		});
		return b;
	};
	const back10 = btn('back10', 'replay', 'Back', () => seekBy(-step()), 'lt-pl-seekbtn');
	back10.appendChild(h('span', { class: 'lt-pl-num' }, ''));
	const playBtn = btn('play', 'pause', 'Play / pause', () => togglePlay(), 'lt-pl-main');
	const fwd10 = btn('fwd10', 'replay', 'Forward', () => seekBy(step()), 'lt-pl-seekbtn lt-pl-fwd');
	fwd10.appendChild(h('span', { class: 'lt-pl-num' }, ''));
	const nextBtn = btn('next', 'skip', 'Next video', () => upNext && ctl.play(upNext));
	const subsBtn = btn('subs', 'subtitles', 'Subtitles', () => subtitlesMenu());
	const speedBtn = btn('speed', 'speed', 'Speed', () => speedMenu());
	const qualityBtn = btn('quality', 'hd', 'Quality', () => qualityMenu());
	const moreBtn = btn('more', 'tune', 'More', () => moreMenu());
	const homeBtn = btn('home', 'home', 'Loltube Home', () => exit());
	const buttons = h(
		'div',
		{ class: 'lt-pl-buttons' },
		h('div', { class: 'lt-pl-group' }, homeBtn),
		h('div', { class: 'lt-pl-group lt-pl-center' }, back10, playBtn, fwd10, nextBtn),
		h('div', { class: 'lt-pl-group' }, subsBtn, speedBtn, qualityBtn, moreBtn)
	);
	const relTrack = h('div', { class: 'lt-pl-rel-track lt-scrollx' });
	const relRow = h('div', { class: 'lt-pl-related lt-hidden' }, h('div', { class: 'lt-pl-rel-title' }, 'Up next'), relTrack);
	const bottom = h('div', { class: 'lt-pl-bottom' }, bar, times, buttons, relRow);
	const sbPill = h('div', { class: 'lt-pl-sbpill lt-hidden' });
	const endBox = h('div', { class: 'lt-pl-end lt-hidden' });

	const root = h('div', { class: 'lt-player' }, poster, posterShade, tap, spinner, flash, top, bottom, sbPill, endBox);
	layer('player').appendChild(root);

	// ── Video helpers ───────────────────────────────────────────────────────────
	const step = () => Number(config.get('seekStep')) || 10;
	const vid = () => yt.video();
	const ytp = () => yt.player();
	function duration() {
		const v = vid();
		if (v && isFinite(v.duration) && v.duration > 0) return v.duration;
		const p = ytp();
		try {
			if (p && p.getDuration) return p.getDuration() || 0;
		} catch (e) {}
		return 0;
	}
	function now() {
		const v = vid();
		return v ? v.currentTime : 0;
	}
	function isPaused() {
		const v = vid();
		return !v || v.paused;
	}
	function togglePlay() {
		const v = vid();
		const p = ytp();
		if (!v) return;
		try {
			if (v.paused) {
				if (p && p.playVideo) p.playVideo();
				else v.play();
				showFlash('play');
			} else {
				if (p && p.pauseVideo) p.pauseVideo();
				else v.pause();
				showFlash('pause');
			}
		} catch (e) {
			if (v.paused) v.play();
			else v.pause();
		}
		setTimeout(updatePlayIcon, 60);
	}
	function seekTo(t) {
		const d = duration();
		t = Math.max(0, d ? Math.min(d - 0.5, t) : t);
		const p = ytp();
		try {
			if (p && p.seekTo) p.seekTo(t, true);
			else vid().currentTime = t;
		} catch (e) {
			const v = vid();
			if (v) v.currentTime = t;
		}
	}
	function seekBy(d) {
		seekTo(now() + d);
		showFlash(d < 0 ? 'back' : 'fwd', (d > 0 ? '+' : '−') + Math.abs(d) + ' s');
	}

	let flashTimer = null;
	function showFlash(kind, text) {
		clear(flash);
		const ic = kind === 'back' ? 'replay' : kind === 'fwd' ? 'replay' : kind;
		flash.appendChild(icon(ic, kind === 'fwd' ? 'lt-flip' : ''));
		if (text) flash.appendChild(h('span', null, text));
		flash.className = 'lt-pl-flash lt-on lt-pl-flash-' + kind;
		clearTimeout(flashTimer);
		flashTimer = setTimeout(() => (flash.className = 'lt-pl-flash'), 650);
	}

	// ── Controls ────────────────────────────────────────────────────────────────
	function showControls(focusRole) {
		if (!controlsOn) {
			controlsOn = true;
			root.classList.add('lt-pl-on');
		}
		if (focusRole && sc) {
			const el = root.querySelector('.lt-f[data-role="' + focusRole + '"]');
			if (el) setFocus(root, el);
		}
		poke();
	}
	function hideControls() {
		controlsOn = false;
		root.classList.remove('lt-pl-on');
		clearTimeout(hideTimer);
	}
	function poke() {
		clearTimeout(hideTimer);
		const s = Number(config.get('controlsSeconds')) || 5;
		hideTimer = setTimeout(() => {
			if (open && !isPaused() && scrub.target == null && !endState) hideControls();
			else if (open) poke();
		}, s * 1000);
	}

	function scrubBy(dir) {
		const d = duration();
		if (!d) return;
		const t = Date.now();
		scrub.count = t - scrub.last < 600 ? scrub.count + 1 : 0;
		scrub.last = t;
		const mult = scrub.count > 24 ? 6 : scrub.count > 10 ? 3 : 1;
		const base = scrub.target == null ? now() : scrub.target;
		scrub.target = Math.max(0, Math.min(d - 1, base + dir * step() * mult));
		root.classList.add('lt-pl-scrubbing');
		drawBar();
		clearTimeout(scrub.timer);
		scrub.timer = setTimeout(commitScrub, 700);
	}
	function commitScrub() {
		clearTimeout(scrub.timer);
		if (scrub.target == null) return;
		seekTo(scrub.target);
		scrub.target = null;
		root.classList.remove('lt-pl-scrubbing');
		drawBar();
	}

	function onKey(key) {
		if (key === 'red' || key === 'menu') {
			ctl.openSettings('player');
			return true;
		}
		if (key === 'ff' || key === 'rew') {
			if (!endState) seekBy(key === 'rew' ? -step() : step());
			return true;
		}
		if (key === 'nexttrack') {
			if (upNext) ctl.play(upNext);
			return true;
		}
		if (key === 'prevtrack') {
			seekTo(0);
			return true;
		}
		if (endState) {
			if (key === 'back') {
				exit();
				return true;
			}
			stopCountdown(true);
			return false;
		}
		const pill = sbPill.__seg && !sbPill.classList.contains('lt-hidden');
		if (!controlsOn) {
			if (key === 'ok' && pill) {
				skipSegment(sbPill.__seg);
				sbPill.classList.add('lt-hidden');
				return true;
			}
			if (key === 'ok' || key === 'playpause' || key === 'play' || key === 'pause') {
				togglePlay();
				if (isPaused() || key === 'ok') showControls('play');
				return true;
			}
			if (key === 'left' || key === 'right') {
				showControls('bar');
				scrubBy(key === 'left' ? -1 : 1);
				return true;
			}
			if (key === 'up' || key === 'down' || key === 'longok') {
				showControls('play');
				return true;
			}
			if (key === 'back' || key === 'green') {
				exit();
				return true;
			}
			if (key === 'yellow') {
				subtitlesMenu();
				return true;
			}
			if (key === 'blue') {
				qualityMenu();
				return true;
			}
			return true;
		}
		poke();
		if (key === 'back') {
			if (scrub.target != null) {
				scrub.target = null;
				root.classList.remove('lt-pl-scrubbing');
				drawBar();
				return true;
			}
			hideControls();
			return true;
		}
		if (key === 'green') {
			exit();
			return true;
		}
		if (key === 'playpause' || key === 'play' || key === 'pause') {
			togglePlay();
			return true;
		}
		const cur = sc && sc.current();
		if (cur === bar) {
			if (key === 'left' || key === 'right') {
				scrubBy(key === 'left' ? -1 : 1);
				return true;
			}
			if (key === 'ok') {
				if (scrub.target != null) commitScrub();
				else togglePlay();
				return true;
			}
			if (key === 'up') {
				hideControls();
				return true;
			}
		}
		return false;
	}

	// ── Timeline ────────────────────────────────────────────────────────────────
	function drawBar() {
		const d = duration();
		const t = scrub.target != null ? scrub.target : now();
		const pct = d ? Math.max(0, Math.min(100, (t / d) * 100)) : 0;
		played.style.width = pct + '%';
		knob.style.left = pct + '%';
		scrubLabel.style.left = pct + '%';
		scrubLabel.textContent = scrub.target != null ? fmtTime(scrub.target) : '';
		const v = vid();
		let b = 0;
		if (v && d) {
			try {
				for (let i = 0; i < v.buffered.length; i++) {
					if (v.buffered.start(i) <= v.currentTime + 1 && v.buffered.end(i) >= v.currentTime) b = v.buffered.end(i);
				}
			} catch (e) {}
		}
		buf.style.width = (d ? Math.min(100, (b / d) * 100) : 0) + '%';
		curEl.textContent = fmtTime(t);
		durEl.textContent = d ? fmtTime(d) : '';
	}

	function drawMarkers() {
		const d = duration();
		const segs = info && config.get('sponsorBlock') && config.get('sbMarkers') ? currentSegments(info.videoId) : [];
		const key = (info && info.videoId) + ':' + segs.length + ':' + Math.round(d);
		if (key === markersKey) return;
		markersKey = key;
		clear(marks);
		if (!d) return;
		const modes = config.get('sbCategories') || {};
		for (const s of segs) {
			if (modes[s.category] === 'off') continue;
			const left = (s.segment[0] / d) * 100;
			const width = Math.max(0.4, ((s.segment[1] - s.segment[0]) / d) * 100);
			marks.appendChild(h('div', { class: 'lt-pl-mark', style: { left: left + '%', width: width + '%', background: (CATEGORIES[s.category] || {}).color || '#fff' } }));
		}
	}

	function drawSbPill() {
		const segs = info && config.get('sponsorBlock') ? currentSegments(info.videoId) : [];
		const t = now();
		const modes = config.get('sbCategories') || {};
		const seg = segs.find((s) => modes[s.category] === 'show' && t >= s.segment[0] && t < s.segment[1] - 1);
		if (!seg) {
			sbPill.classList.add('lt-hidden');
			sbPill.__seg = null;
			return;
		}
		if (sbPill.__seg !== seg) {
			sbPill.__seg = seg;
			clear(sbPill);
			sbPill.appendChild(icon('skip'));
			sbPill.appendChild(h('span', null, 'OK: Skip ' + ((CATEGORIES[seg.category] || {}).name || 'segment').toLowerCase()));
			sbPill.classList.remove('lt-hidden');
		}
	}
	sbPill.addEventListener('click', () => {
		if (sbPill.__seg) skipSegment(sbPill.__seg);
		sbPill.classList.add('lt-hidden');
	});

	function updatePlayIcon() {
		const paused = isPaused();
		if (playBtn.__paused === paused) return;
		playBtn.__paused = paused;
		playBtn.replaceChild(icon(paused ? 'play' : 'pause'), playBtn.firstChild);
		root.classList.toggle('lt-pl-paused', paused);
	}

	// ── Title, "Up next" ────────────────────────────────────────────────────────
	function setInfo(next) {
		info = Object.assign({ videoId: null, title: '', channel: '', thumb: null }, next || {});
		titleEl.textContent = info.title || '';
		subEl.textContent = info.channel || '';
		poster.src = info.videoId ? bigThumb({ videoId: info.videoId }) : info.thumb || '';
		poster.onerror = () => {
			if (info.videoId) poster.src = fallbackThumb({ videoId: info.videoId });
		};
		markersKey = '';
		related = [];
		upNext = null;
		clear(relTrack);
		relRow.classList.add('lt-hidden');
		nextBtn.classList.add('lt-hidden');
		if (info.videoId) {
			loadRelated(info.videoId);
			if (config.get('deArrow')) {
				const id = info.videoId;
				branding(id).then((b) => {
					if (b && b.title && info && info.videoId === id) {
						info.title = b.title;
						titleEl.textContent = b.title;
					}
				});
			}
		}
	}

	function fillFromPlayer() {
		const p = ytp();
		if (!p || !p.getVideoData || !info) return;
		try {
			const d = p.getVideoData() || {};
			if (!info.title && d.title) {
				info.title = d.title;
				titleEl.textContent = d.title;
			}
			if (!info.channel && d.author) {
				info.channel = d.author;
				subEl.textContent = d.author;
			}
		} catch (e) {}
	}

	function findAutoplay(node, depth) {
		if (!node || typeof node !== 'object' || depth > 12) return null;
		if (node.autoplayVideo && node.autoplayVideo.watchEndpoint) return node.autoplayVideo;
		for (const k in node) {
			const v = node[k];
			if (v && typeof v === 'object') {
				const r = findAutoplay(v, depth + 1);
				if (r) return r;
			}
		}
		return null;
	}

	function loadRelated(id) {
		yt.next(id)
			.then((resp) => {
				if (!info || info.videoId !== id) return;
				const rows = extractPage(resp).rows;
				const cards = [];
				const seen = {};
				for (const r of rows) {
					for (const c of r.cards) {
						if (!c.videoId || c.videoId === id || seen[c.videoId] || c.kind === 'channel') continue;
						seen[c.videoId] = 1;
						cards.push(c);
					}
				}
				related = cards.slice(0, 16);
				const auto = findAutoplay(resp, 0);
				const autoId = auto && auto.watchEndpoint.videoId;
				upNext = (autoId && related.find((c) => c.videoId === autoId)) || (autoId ? { videoId: autoId, title: '', command: auto, kind: 'video' } : related[0] || null);
				if (!info.title || !info.channel) {
					try {
						const ctx = JSON.stringify(resp);
						const m = ctx.match(/"videoPrimaryInfoRenderer"[\s\S]{0,400}?"text":"([^"]+)"/);
						if (m && !info.title) {
							info.title = JSON.parse('"' + m[1] + '"');
							titleEl.textContent = info.title;
						}
					} catch (e) {}
				}
				renderRelated();
			})
			.catch(() => {});
	}

	function relCard(c) {
		const el = h(
			'div',
			{ class: 'lt-f lt-pl-card' },
			h('div', { class: 'lt-pl-card-thumb' }, img(c.thumb || fallbackThumb(c), fallbackThumb(c)), c.duration ? h('div', { class: 'lt-dur' }, c.duration) : null),
			h('div', { class: 'lt-pl-card-title' }, c.title)
		);
		onActivate(el, () => ctl.play(c));
		return el;
	}

	function renderRelated() {
		clear(relTrack);
		nextBtn.classList.toggle('lt-hidden', !upNext);
		if (!config.get('playerRelated') || !related.length) {
			relRow.classList.add('lt-hidden');
			return;
		}
		related.forEach((c) => relTrack.appendChild(relCard(c)));
		relRow.classList.remove('lt-hidden');
	}

	// ── End of the video ────────────────────────────────────────────────────────
	function onEnded() {
		if (endState) return;
		ctl.detach();
		hideControls();
		const auto = config.get('autoplayNext') && upNext;
		endState = { countdown: auto ? Math.max(1, Number(config.get('autoplaySeconds')) || 8) : 0, timer: null };
		clear(endBox);
		const nx = upNext;
		const head = h('div', { class: 'lt-pl-end-head' }, auto ? 'Up next' : 'Finished');
		const cardBox = h('div', { class: 'lt-pl-end-card' });
		if (nx) {
			cardBox.appendChild(img(bigThumb(nx), fallbackThumb(nx), 'lt-pl-end-art'));
			cardBox.appendChild(h('div', { class: 'lt-pl-end-title' }, nx.title || ''));
		}
		const count = h('div', { class: 'lt-pl-end-count' });
		const playNext = nx && h('div', { class: 'lt-f lt-btn lt-btn-primary lt-default', data: { role: 'endplay' } }, icon('play'), h('span', null, 'Play next'));
		if (playNext) onActivate(playNext, () => ctl.play(nx));
		const again = h('div', { class: 'lt-f lt-btn', data: { role: 'again' } }, icon('replay'), h('span', null, 'Watch again'));
		onActivate(again, () => ctl.play({ videoId: info.videoId, title: info.title, line2: info.channel, kind: 'video', command: { watchEndpoint: { videoId: info.videoId, startTimeSeconds: 0 } } }));
		const home = h('div', { class: 'lt-f lt-btn' + (playNext ? '' : ' lt-default'), data: { role: 'endhome' } }, icon('home'), h('span', null, 'Home'));
		onActivate(home, () => exit());
		endBox.appendChild(head);
		if (nx) endBox.appendChild(cardBox);
		endBox.appendChild(count);
		endBox.appendChild(h('div', { class: 'lt-pl-end-buttons' }, playNext, again, home));
		if (related.length > 1 && config.get('playerRelated')) {
			const t = h('div', { class: 'lt-pl-rel-track lt-scrollx' });
			related.slice(0, 12).forEach((c) => t.appendChild(relCard(c)));
			endBox.appendChild(h('div', { class: 'lt-pl-related' }, h('div', { class: 'lt-pl-rel-title' }, 'More videos'), t));
		}
		endBox.classList.remove('lt-hidden');
		root.classList.add('lt-pl-ended');
		if (sc) sc.focusFirst();
		if (auto) {
			const tickDown = () => {
				if (!endState) return;
				if (endState.countdown <= 0) {
					endState = null;
					ctl.play(nx);
					return;
				}
				count.textContent = 'Starts in ' + endState.countdown + ' s';
				endState.countdown--;
				endState.timer = setTimeout(tickDown, 1000);
			};
			tickDown();
		}
	}

	function stopCountdown(keepScreen) {
		if (!endState) return;
		clearTimeout(endState.timer);
		const c = endBox.querySelector('.lt-pl-end-count');
		if (c) c.textContent = '';
		if (!keepScreen) {
			endState = null;
			endBox.classList.add('lt-hidden');
			root.classList.remove('lt-pl-ended');
		}
	}

	// ── Menus ───────────────────────────────────────────────────────────────────
	function qualityMenu() {
		const p = ytp();
		let levels = [];
		let cur = 'auto';
		try {
			levels = (p && p.getAvailableQualityLevels && p.getAvailableQualityLevels()) || [];
			cur = (p && p.getPlaybackQuality && p.getPlaybackQuality()) || 'auto';
		} catch (e) {}
		const v = vid();
		if (!levels.length) {
			toast('Resolution: ' + (v && v.videoHeight ? v.videoHeight + 'p' : 'automatic') + '. YouTube offers no other choice right now.', { icon: 'hd' });
			return;
		}
		if (levels.indexOf('auto') < 0) levels = levels.concat(['auto']);
		const pref = config.get('preferredQuality');
		const heightOf = (q) => {
			for (const hgt in QUALITY_IDS) if (QUALITY_IDS[hgt] === q) return hgt;
			return null;
		};
		const items = levels.map((q) => ({
			label: QUALITY_NAMES[q] || q,
			selected: q === cur,
			onSelect: () => {
				if (setQuality(q)) {
					holdQuality(q);
					toast('Resolution: ' + (QUALITY_NAMES[q] || q), { icon: 'hd' });
				} else toast("YouTube didn't accept that resolution.", { icon: 'info' });
			},
		}));
		const h = heightOf(cur);
		if (h || cur === 'auto') {
			const always = cur === 'auto' ? pref === 'auto' : (String(pref) === h || (pref === 'max' && cur === levels.find((x) => heightOf(x)))) && config.get('forceQuality');
			items.push({
				label: always ? 'Used for every video' : 'Use ' + (QUALITY_NAMES[cur] || cur) + ' for every video',
				icon: 'check',
				hint: 'Settings › Player › Resolution',
				disabled: always,
				onSelect: () => {
					config.set('preferredQuality', cur === 'auto' ? 'auto' : h);
					if (cur !== 'auto') config.set('forceQuality', true);
					toast(cur === 'auto' ? 'Resolution: automatic for every video' : 'Every video in ' + (QUALITY_NAMES[cur] || cur), { icon: 'hd' });
				},
			});
		}
		openDialog({
			title: 'Resolution',
			icon: 'hd',
			subtitle: v && v.videoHeight ? 'Now playing at ' + v.videoHeight + 'p' : null,
			items,
		});
	}

	function speedMenu() {
		const v = vid();
		const cur = v ? v.playbackRate : 1;
		openDialog({
			title: 'Speed',
			icon: 'speed',
			items: SPEEDS.map((s) => ({ label: s === 1 ? 'Normal' : s + '×', selected: Math.abs(cur - s) < 0.01, onSelect: () => setSpeed(s) })),
		});
	}

	function captionTracks() {
		const p = ytp();
		if (!p || !p.getOption) return null;
		try {
			if (p.loadModule) p.loadModule('captions');
		} catch (e) {}
		try {
			return p.getOption('captions', 'tracklist') || [];
		} catch (e) {
			return null;
		}
	}

	function subtitlesMenu() {
		const p = ytp();
		const tracks = captionTracks();
		if (!tracks || !tracks.length) {
			toast('No subtitles for this video.', { icon: 'subtitles' });
			return;
		}
		let cur = null;
		try {
			cur = p.getOption('captions', 'track');
		} catch (e) {}
		const curCode = cur && cur.languageCode;
		const items = [
			{
				label: 'Off',
				selected: !curCode,
				onSelect: () => {
					try {
						p.setOption('captions', 'track', {});
						if (p.unloadModule) p.unloadModule('captions');
					} catch (e) {}
				},
			},
		].concat(
			tracks.map((t) => ({
				label: t.displayName || t.languageName || t.languageCode,
				hint: t.kind === 'asr' ? 'Automatic' : null,
				selected: !!curCode && curCode === t.languageCode && (cur.kind || '') === (t.kind || ''),
				onSelect: () => {
					try {
						p.setOption('captions', 'track', t);
					} catch (e) {
						toast("YouTube didn't accept that subtitle track.", { icon: 'info' });
					}
				},
			}))
		);
		openDialog({ title: 'Subtitles', icon: 'subtitles', items });
	}

	function moreMenu() {
		const v = vid();
		const items = [
			{
				label: v && v.loop ? 'Stop repeating this video' : 'Repeat this video',
				icon: 'repeat',
				onSelect: () => {
					if (v) v.loop = !v.loop;
					toast(v && v.loop ? 'Repeating this video' : 'Not repeating', { icon: 'repeat' });
				},
			},
			upNext && { label: 'Play next video', icon: 'skip', hint: upNext.title || null, onSelect: () => ctl.play(upNext) },
			{
				label: 'Autoplay',
				icon: 'playlist',
				hint: config.get('autoplayNext') ? 'On: the next video starts by itself' : 'Off',
				onSelect: () => config.set('autoplayNext', !config.get('autoplayNext')),
			},
			{ label: 'Video details', icon: 'info', onSelect: () => detailsDialog() },
			{ label: 'Player settings', icon: 'settings', onSelect: () => ctl.openSettings('player') },
			{ label: 'Back to Home', icon: 'home', onSelect: () => exit() },
		].filter(Boolean);
		openDialog({ title: info && info.title ? info.title : 'Video', icon: 'tune', items });
	}

	function detailsDialog() {
		const v = vid();
		const p = ytp();
		const lines = [];
		if (info && info.channel) lines.push('Channel: ' + info.channel);
		if (v) lines.push('Picture: ' + v.videoWidth + '×' + v.videoHeight + (v.playbackRate !== 1 ? '  ·  ' + v.playbackRate + '×' : ''));
		try {
			const q = v && v.getVideoPlaybackQuality && v.getVideoPlaybackQuality();
			if (q) lines.push('Dropped frames: ' + q.droppedVideoFrames + ' of ' + q.totalVideoFrames);
		} catch (e) {}
		try {
			if (p && p.getPlaybackQuality) lines.push('YouTube quality: ' + (QUALITY_NAMES[p.getPlaybackQuality()] || p.getPlaybackQuality()));
		} catch (e) {}
		const segs = info ? currentSegments(info.videoId) : [];
		lines.push('SponsorBlock: ' + (segs.length ? segs.length + ' segment' + (segs.length > 1 ? 's' : '') : 'nothing marked'));
		if (info && info.videoId) lines.push('Video id: ' + info.videoId);
		openDialog({ title: (info && info.title) || 'Video details', icon: 'info', subtitle: lines.join('\n'), buttons: [{ label: 'OK', primary: true }] });
	}

	// ── Touch ───────────────────────────────────────────────────────────────────
	let lastTap = 0;
	let tapTimer = null;
	tap.addEventListener('click', (ev) => {
		const t = Date.now();
		const r = tap.getBoundingClientRect();
		const x = (ev.clientX - r.left) / (r.width || 1);
		if (t - lastTap < 320 && (x < 0.35 || x > 0.65)) {
			clearTimeout(tapTimer);
			lastTap = 0;
			seekBy(x < 0.35 ? -step() : step());
			return;
		}
		lastTap = t;
		clearTimeout(tapTimer);
		tapTimer = setTimeout(() => {
			if (endState) return;
			if (controlsOn) hideControls();
			else showControls('play');
		}, 260);
	});
	bar.addEventListener('pointerdown', (ev) => {
		const r = track.getBoundingClientRect();
		const d = duration();
		if (!d || !r.width) return;
		const f = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
		seekTo(f * d);
		poke();
		ev.stopPropagation();
	});

	// ── The loop ────────────────────────────────────────────────────────────────
	function tick() {
		if (!open) return;
		const v = vid();
		const t = v ? v.currentTime : 0;
		if (endState) return;
		// A different video (YouTube moved on by itself): follow it.
		const r = yt.route();
		if (r.kind === 'watch' && r.videoId && info && r.videoId !== info.videoId && Date.now() - openedAt > 1500) {
			setInfo({ videoId: r.videoId });
			started = false;
			lastT = null;
			openedAt = Date.now();
			root.classList.remove('lt-pl-started');
		}
		if (v && lastT != null && t !== lastT && !v.paused) lastAdvance = Date.now();
		if (v && !v.paused && t > 0.1 && lastT != null && t !== lastT) {
			if (!started) {
				started = true;
				root.classList.add('lt-pl-started');
				ctl.playing();
				if (!controlsOn) {
					showControls(null);
					poke();
				}
			}
		}
		lastT = t;
		const buffering = !started || (v && !v.paused && (v.readyState < 3 || Date.now() - lastAdvance > 1500));
		spinner.classList.toggle('lt-on', !!buffering && !errorShown);
		updatePlayIcon();
		fillFromPlayer();
		drawBar();
		drawMarkers();
		drawSbPill();
		if (v && v.ended && !v.loop && started) {
			onEnded();
			return;
		}
		// Nothing plays: YouTube may be asking something (sign in, "not a bot", account picker,
		// an error). Loltube shows that in its own style.
		if (!started && Date.now() - openedAt > 3500 && Date.now() - interruptAt > 1500) {
			interruptAt = Date.now();
			if (ctl.interrupt()) return;
		}
		if (!started && !errorShown && Date.now() - openedAt > 30000) {
			errorShown = true;
			spinner.classList.remove('lt-on');
			ctl.failed(info);
		}
	}

	function exit() {
		ctl.exit();
	}

	// ── Public ──────────────────────────────────────────────────────────────────
	return {
		el: root,
		isOpen: () => open,
		info: () => info,
		started: () => started,
		/** Shows the player for a video that YouTube is about to play. */
		open(next) {
			stopCountdown(false);
			setInfo(next);
			started = false;
			errorShown = false;
			lastT = null;
			lastAdvance = Date.now();
			openedAt = Date.now();
			interruptAt = 0;
			scrub.target = null;
			root.classList.remove('lt-pl-started', 'lt-pl-scrubbing', 'lt-pl-ended');
			root.classList.toggle('lt-pl-noclock', !config.get('playerClock'));
			back10.querySelector('.lt-pl-num').textContent = step();
			fwd10.querySelector('.lt-pl-num').textContent = step();
			hideControls();
			root.classList.add('lt-visible');
			if (!open) {
				open = true;
				sc = openScope(root, { name: 'player', onKey });
				clearInterval(tickTimer);
				tickTimer = setInterval(tick, 250);
			}
			setFocus(root, playBtn);
		},
		close() {
			if (!open) return;
			open = false;
			stopCountdown(false);
			clearInterval(tickTimer);
			clearTimeout(hideTimer);
			if (sc) sc.close();
			sc = null;
			hideControls();
			root.classList.remove('lt-visible');
		},
		/** Restarts the "is it playing yet?" clock (after YouTube's question was answered). */
		retry() {
			openedAt = Date.now();
			errorShown = false;
		},
		showControls,
	};
}
