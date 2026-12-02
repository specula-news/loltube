// A standard Loltube screen: arrows move the focus, OK presses, holding OK opens the item's
// menu, Back closes. Dialogs, Settings and Home all build on this.
import { pushScope, focusables, nearest, setFocus, currentFocus, activate, longActivate } from './input.js';

/**
 * root: element that contains the focusables (gets data-scope-root).
 * opts: { name, onBack(), onKey(key) → true if handled (before the defaults), onMove(dir, from, to) → bool,
 *         onEdge(dir) when nothing is in that direction, filter(list) }
 */
export function openScope(root, opts) {
	root.setAttribute('data-scope-root', '');
	const scope = {
		name: opts.name,
		root,
		onKey(key, ev) {
			if (opts.onKey && opts.onKey(key, ev)) return;
			const cur = currentFocus(root);
			if (key === 'up' || key === 'down' || key === 'left' || key === 'right') {
				let list = focusables(root);
				if (opts.filter) list = opts.filter(list, key, cur);
				if (!cur) {
					focusFirst();
					return;
				}
				const next = opts.pick ? opts.pick(key, cur, list) : nearest(cur, list, key);
				if (next) {
					if (opts.onMove && opts.onMove(key, cur, next) === false) return;
					setFocus(root, next);
				} else if (opts.onEdge) opts.onEdge(key, cur);
				return;
			}
			if (key === 'ok') {
				if (cur) activate(cur);
				return;
			}
			if (key === 'longok') {
				if (cur && !longActivate(cur)) activate(cur);
				return;
			}
			if (key === 'back') {
				if (opts.onBack) opts.onBack();
			}
		},
	};
	function focusFirst() {
		const list = focusables(root);
		const pref = root.querySelector('.lt-f.lt-default');
		setFocus(root, pref && list.indexOf(pref) >= 0 ? pref : list[0] || null);
	}
	const close = pushScope(scope);
	return {
		scope,
		close,
		focus: (el) => setFocus(root, el),
		focusFirst,
		current: () => currentFocus(root),
	};
}
