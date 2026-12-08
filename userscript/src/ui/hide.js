// Keeps YouTube's own screens out of sight while its video still shows.
//
// YouTube's elements are made fully transparent (not "hidden"): hidden elements can't hold
// the keyboard focus, and YouTube's TV screens are driven by that focus (the remote, and
// Loltube answering YouTube's questions with the remote's keys). Only the way down to the
// <video> (and the subtitles) stays opaque.
const CAPTIONS = '.ytp-caption-window-container, .caption-window, ytlr-captions-renderer, [class*="caption-window"], [class*="captions-text"]';
const PATH = 'data-lt-vpath';
const SHOW = 'data-lt-show';

let captionEls = [];
let runs = 0;

function mark() {
	const keep = new Set();
	const add = (el) => {
		for (let e = el; e && e !== document.body && e !== document.documentElement; e = e.parentElement) keep.add(e);
	};
	document.querySelectorAll('video').forEach(add);
	// The subtitle containers are looked up less often (a wide search on a big page).
	if (runs++ % 3 === 0) captionEls = Array.prototype.filter.call(document.querySelectorAll(CAPTIONS), (el) => !el.closest('#loltube-stage'));
	captionEls.forEach((el) => {
		if (!el.isConnected) return;
		add(el.parentElement);
		if (!el.hasAttribute(SHOW)) el.setAttribute(SHOW, '');
	});
	document.querySelectorAll('[' + PATH + ']').forEach((e) => {
		if (!keep.has(e)) e.removeAttribute(PATH);
	});
	keep.forEach((e) => {
		if (!e.hasAttribute(PATH)) e.setAttribute(PATH, '');
	});
}

export function installHide(active) {
	mark();
	setInterval(() => {
		if (active()) mark();
	}, 400);
}

/** Runs fn with YouTube's screens as YouTube means them (for reading what they show). */
export function withYouTubeShown(fn) {
	const root = document.documentElement;
	if (!root.classList.contains('lt-own')) return fn();
	root.classList.remove('lt-own');
	try {
		return fn();
	} finally {
		root.classList.add('lt-own');
	}
}
