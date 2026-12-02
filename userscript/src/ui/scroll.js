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
