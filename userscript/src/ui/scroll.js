// Finger / mouse dragging for Loltube's scrolling lists (Settings, dialogs, the player's rows).
// Some TV and car WebViews don't scroll these natively (or YouTube's page styles stop them),
// so Loltube moves them itself. A drag never counts as a press on what's under the finger.

let drag = null;

function stageEl() {
	return document.getElementById('loltube-stage');
}

function onDown(ev) {
	const stage = stageEl();
	if (!stage || !ev.target || !stage.contains(ev.target) || !ev.target.closest) return;
	const box = ev.target.closest('.lt-scrolly, .lt-scrollx');
	if (!box) return;
	const x = box.classList.contains('lt-scrollx');
	if (x ? box.scrollWidth <= box.clientWidth + 1 : box.scrollHeight <= box.clientHeight + 1) return;
	const r = box.getBoundingClientRect();
	drag = {
		box,
		x,
		start: x ? ev.clientX : ev.clientY,
		other: x ? ev.clientY : ev.clientX,
		pos: x ? box.scrollLeft : box.scrollTop,
		// The stage is scaled to the screen: one screen pixel is not one list pixel.
		scale: x ? (r.width ? box.clientWidth / r.width : 1) : r.height ? box.clientHeight / r.height : 1,
		moved: false,
		id: ev.pointerId,
	};
}

function onMove(ev) {
	if (!drag || ev.pointerId !== drag.id) return;
	const d = (drag.x ? ev.clientX : ev.clientY) - drag.start;
	const o = (drag.x ? ev.clientY : ev.clientX) - drag.other;
	if (!drag.moved) {
		if (Math.abs(d) < 10) return;
		if (Math.abs(o) > Math.abs(d)) {
			drag = null; // the other direction: leave it to whoever handles that
			return;
		}
		drag.moved = true;
	}
	if (drag.x) drag.box.scrollLeft = drag.pos - d * drag.scale;
	else drag.box.scrollTop = drag.pos - d * drag.scale;
	ev.preventDefault();
}

function onEnd() {
	if (drag && drag.moved) window.__ltDragMoved = Date.now();
	drag = null;
}

export function installDragScroll() {
	document.addEventListener('pointerdown', onDown, true);
	document.addEventListener('pointermove', onMove, { capture: true, passive: false });
	document.addEventListener('pointerup', onEnd, true);
	document.addEventListener('pointercancel', onEnd, true);
}

// ── Scroll bars ──────────────────────────────────────────────────────────────────
// A thin bar beside every list that is longer than its box (Settings, dialogs, search),
// so you can see there is more further down and where you are. WebViews hide or fade
// their own bars, so Loltube draws these itself.
const boxes = [];

export function updateScrollbar(box) {
	if (!box) return;
	let bar = box.__ltBar;
	const host = box.isConnected ? box.offsetParent : null;
	const range = box.scrollHeight - box.clientHeight;
	if (!host || range < 4 || box.clientHeight < 120) {
		if (bar) bar.style.display = 'none';
		return;
	}
	if (!bar || bar.parentNode !== host) {
		if (bar && bar.parentNode) bar.parentNode.removeChild(bar);
		bar = document.createElement('div');
		bar.className = 'lt-sbar';
		bar.appendChild(document.createElement('div')).className = 'lt-sbar-thumb';
		host.appendChild(bar);
		box.__ltBar = bar;
		if (boxes.indexOf(box) < 0) boxes.push(box);
	}
	const pad = 16;
	const track = Math.max(40, box.clientHeight - 2 * pad);
	const thumb = Math.max(44, Math.round((track * box.clientHeight) / box.scrollHeight));
	const at = Math.round(((track - thumb) * Math.min(range, Math.max(0, box.scrollTop))) / range);
	bar.style.display = 'block';
	bar.style.left = box.offsetLeft + box.offsetWidth - 14 + 'px';
	bar.style.top = box.offsetTop + pad + 'px';
	bar.style.height = track + 'px';
	const t = bar.firstChild;
	t.style.height = thumb + 'px';
	t.style.transform = 'translateY(' + at + 'px)';
}

function sweep() {
	if (document.hidden) return;
	const stage = stageEl();
	if (stage) {
		const all = stage.querySelectorAll('.lt-scrolly');
		for (let i = 0; i < all.length; i++) updateScrollbar(all[i]);
	}
	for (let i = boxes.length - 1; i >= 0; i--) {
		const b = boxes[i];
		if (b.isConnected) continue;
		if (b.__ltBar && b.__ltBar.parentNode) b.__ltBar.parentNode.removeChild(b.__ltBar);
		b.__ltBar = null;
		boxes.splice(i, 1);
	}
}

export function installScrollbars() {
	document.addEventListener(
		'scroll',
		(ev) => {
			const t = ev.target;
			if (t && t.classList && t.classList.contains('lt-scrolly')) updateScrollbar(t);
		},
		true
	);
	setInterval(sweep, 600);
}
