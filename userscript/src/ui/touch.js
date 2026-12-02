// Touch screens (car units, phones, tablets): YouTube's TV screens are made for a remote, so
// Loltube adds big buttons over the video and a way back to Loltube Home.
import * as yt from '../yt.js';
import { h, icon } from './dom.js';
import { layer, getMetrics } from './stage.js';
import { changeSpeed } from '../features/player.js';

function sendKey(key, code) {
	const opts = { key, code: key, keyCode: code, which: code, bubbles: true, cancelable: true };
	document.dispatchEvent(new KeyboardEvent('keydown', opts));
	document.dispatchEvent(new KeyboardEvent('keyup', opts));
}

export function initTouch(app) {
	const root = layer('touch');
	let hideTimer = null;

	const btn = (ic, title, fn, cls) => {
		const b = h('div', { class: 'lt-touch-btn' + (cls ? ' ' + cls : ''), title }, icon(ic));
		b.addEventListener('click', (ev) => {
			ev.stopPropagation();
			fn();
			showBar();
		});
		return b;
	};

	const playBtn = btn('pause', 'Play / pause', () => {
		const v = yt.video();
		if (!v) return;
		if (v.paused) v.play();
		else v.pause();
	}, 'lt-touch-main');

	const bar = h(
		'div',
		{ class: 'lt-touch-bar lt-hidden' },
		btn('back', 'Back', () => sendKey('Escape', 27)),
		btn('replay', 'Back 10 seconds', () => {
			const v = yt.video();
			if (v) v.currentTime = Math.max(0, v.currentTime - 10);
		}),
		playBtn,
		btn('next', 'Forward 10 seconds', () => {
			const v = yt.video();
			if (v) v.currentTime = Math.min(v.duration || 1e9, v.currentTime + 10);
		}),
		btn('remove', 'Slower', () => changeSpeed(-0.25)),
		btn('add', 'Faster', () => changeSpeed(0.25)),
		btn('home', 'Loltube Home', () => {
			sendKey('Escape', 27);
			setTimeout(() => app.showHome(), 400);
		})
	);
	const catcher = h('div', { class: 'lt-touch-catcher lt-hidden' });
	catcher.addEventListener('click', () => {
		if (bar.classList.contains('lt-hidden')) showBar();
		else hideBar();
	});
	const corner = h(
		'div',
		{ class: 'lt-touch-corner lt-hidden' },
		btn('back', 'Back', () => sendKey('Escape', 27)),
		btn('home', 'Loltube Home', () => app.showHome())
	);
	root.appendChild(catcher);
	root.appendChild(bar);
	root.appendChild(corner);

	function showBar() {
		const v = yt.video();
		playBtn.replaceChild(icon(v && v.paused ? 'play' : 'pause'), playBtn.firstChild);
		bar.classList.remove('lt-hidden');
		clearTimeout(hideTimer);
		hideTimer = setTimeout(hideBar, 4000);
	}
	function hideBar() {
		bar.classList.add('lt-hidden');
	}

	setInterval(() => {
		const touch = getMetrics().touch;
		const onYouTube = app.mode() === 'youtube';
		const watching = yt.route().kind === 'watch';
		catcher.classList.toggle('lt-hidden', !(touch && onYouTube && watching));
		corner.classList.toggle('lt-hidden', !(touch && onYouTube && !watching));
		if (!(touch && onYouTube && watching)) hideBar();
	}, 500);
}
