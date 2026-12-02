// Lolish-style dialogs: a list of choices, a message with buttons, a progress bar, a text field.
import { h, icon, clear, remove } from './dom.js';
import { layer } from './stage.js';
import { onActivate, setFocus } from './input.js';
import { openScope } from './scope.js';

/**
 * openDialog({ title, subtitle, items: [{ label, hint, icon, right, selected, danger, onSelect(close), keep }],
 *              body: Element, buttons: [{ label, icon, primary, onSelect(close) }], onClose, wide, focusIndex })
 */
export function openDialog(opts) {
	const box = h('div', { class: 'lt-dialog' + (opts.wide ? ' lt-dialog-wide' : '') + (opts.cls ? ' ' + opts.cls : '') });
	const backdrop = h('div', { class: 'lt-backdrop' }, box);
	let closed = false;
	let sc = null;

	function close(result) {
		if (closed) return;
		closed = true;
		if (sc) sc.close();
		backdrop.classList.remove('lt-in');
		setTimeout(() => remove(backdrop), 180);
		if (opts.onClose) opts.onClose(result);
	}

	if (opts.title) box.appendChild(h('div', { class: 'lt-dialog-title' }, opts.icon ? icon(opts.icon) : null, h('span', null, opts.title)));
	if (opts.subtitle) box.appendChild(h('div', { class: 'lt-dialog-sub' }, opts.subtitle));
	if (opts.body) box.appendChild(h('div', { class: 'lt-dialog-body' }, opts.body));

	const list = h('div', { class: 'lt-dialog-list lt-scrolly' });
	function renderItems(items) {
		clear(list);
		(items || []).forEach((it, i) => {
			const row = h(
				'div',
				{ class: 'lt-f lt-item' + (it.selected ? ' lt-selected' : '') + (it.danger ? ' lt-danger' : '') + (it.disabled ? ' lt-disabled' : '') },
				it.icon ? icon(it.icon, 'lt-item-icon') : null,
				h('div', { class: 'lt-item-text' }, h('div', { class: 'lt-item-label' }, it.label), it.hint ? h('div', { class: 'lt-item-hint' }, it.hint) : null),
				it.right ? h('div', { class: 'lt-item-right' }, it.right) : null,
				it.selected ? icon('check', 'lt-item-check') : null
			);
			onActivate(row, () => {
				if (it.disabled) return;
				if (it.onSelect) it.onSelect(close, row);
				if (!it.keep) close(it.value !== undefined ? it.value : i);
			});
			list.appendChild(row);
		});
	}
	if (opts.items) {
		renderItems(opts.items);
		box.appendChild(list);
	}

	if (opts.buttons) {
		const bar = h('div', { class: 'lt-dialog-buttons' });
		for (const b of opts.buttons) {
			const btn = h('div', { class: 'lt-f lt-btn' + (b.primary ? ' lt-btn-primary lt-default' : '') }, b.icon ? icon(b.icon) : null, h('span', null, b.label));
			onActivate(btn, () => {
				if (b.onSelect) b.onSelect(close, btn);
				if (!b.keep) close(b.value);
			});
			bar.appendChild(btn);
		}
		box.appendChild(bar);
	}

	layer('dialog').appendChild(backdrop);
	setTimeout(() => backdrop.classList.add('lt-in'), 10);
	sc = openScope(box, {
		name: 'dialog',
		onBack: () => close(null),
		onKey: opts.onKey,
	});
	const items = box.querySelectorAll('.lt-item');
	const start = typeof opts.focusIndex === 'number' ? items[opts.focusIndex] : box.querySelector('.lt-item.lt-selected') || null;
	if (start) sc.focus(start);
	else sc.focusFirst();

	return {
		close,
		el: box,
		setItems(items, focusIndex) {
			renderItems(items);
			const rows = list.querySelectorAll('.lt-item');
			if (typeof focusIndex === 'number' && rows[focusIndex]) sc.focus(rows[Math.min(focusIndex, rows.length - 1)]);
			else sc.focusFirst();
		},
		focus: (el) => setFocus(box, el),
	};
}

export function confirm(title, message, okLabel, onOk, opts) {
	return openDialog({
		title,
		subtitle: message,
		icon: opts && opts.icon,
		buttons: [
			{ label: okLabel || 'OK', primary: true, onSelect: () => onOk && onOk() },
			{ label: (opts && opts.cancelLabel) || 'Cancel' },
		],
	});
}

export function message(title, text, opts) {
	return openDialog({ title, subtitle: text, icon: opts && opts.icon, buttons: [{ label: 'OK', primary: true }] });
}

/** A progress dialog: returns { set(percent, text), close() }. */
export function progress(title, text, onCancel) {
	const bar = h('div', { class: 'lt-progress' }, h('div', { class: 'lt-progress-fill' }));
	const label = h('div', { class: 'lt-progress-label' }, text || '');
	const d = openDialog({
		title,
		body: h('div', null, label, bar),
		buttons: onCancel ? [{ label: 'Cancel', onSelect: () => onCancel() }] : [{ label: 'Hide', primary: true }],
	});
	return {
		set(percent, t) {
			bar.firstChild.style.width = Math.max(0, Math.min(100, percent)) + '%';
			bar.classList.toggle('lt-progress-busy', percent < 0);
			if (t !== undefined) label.textContent = t;
		},
		close: d.close,
	};
}

/** A text field (the TV's on-screen keyboard opens when it gets focus). */
export function prompt(title, value, onDone, opts) {
	const input = h('input', { class: 'lt-input', type: 'text', value: value || '', spellcheck: 'false', autocomplete: 'off' });
	const field = h('div', { class: 'lt-f lt-field' }, input);
	onActivate(field, () => {
		input.focus();
		try {
			input.setSelectionRange(input.value.length, input.value.length);
		} catch (e) {
			/* ignore */
		}
	});
	input.addEventListener('keydown', (ev) => {
		if (ev.keyCode === 13) {
			ev.preventDefault();
			input.blur();
			finish();
		}
	});
	let d = null;
	const finish = () => {
		const v = input.value.trim();
		d.close();
		onDone(v);
	};
	d = openDialog({
		title,
		subtitle: (opts && opts.hint) || 'Press OK to type with the remote or on-screen keyboard.',
		body: field,
		buttons: [
			{ label: 'Save', primary: true, keep: true, onSelect: finish },
			opts && opts.resetLabel ? { label: opts.resetLabel, onSelect: () => onDone('') } : null,
			{ label: 'Cancel', onSelect: () => input.blur() },
		].filter(Boolean),
		onClose: () => input.blur(),
	});
	d.focus(field);
	return d;
}
