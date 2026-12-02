// Search, in Loltube's own style: a text field (the TV's on-screen keyboard opens on OK) and your
// recent searches. Results open as a Loltube page.
import * as config from '../config.js';
import { h, icon } from './dom.js';
import { onActivate } from './input.js';
import { openDialog } from './dialog.js';

function remember(q) {
	if (!config.get('keepSearchHistory')) return;
	const list = (config.get('searchHistory') || []).filter((x) => x.toLowerCase() !== q.toLowerCase());
	list.unshift(q);
	config.set('searchHistory', list.slice(0, 12));
}

/** onSearch(query) runs the search. */
export function openSearch(onSearch) {
	const input = h('input', { class: 'lt-input', type: 'text', value: '', spellcheck: 'false', autocomplete: 'off', placeholder: 'Search YouTube' });
	const field = h('div', { class: 'lt-f lt-field lt-search-field lt-default' }, icon('search', 'lt-search-icon'), input);
	let d = null;
	const run = (q) => {
		q = (q || '').trim();
		if (!q) {
			input.focus();
			return;
		}
		input.blur();
		remember(q);
		d.close();
		onSearch(q);
	};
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
			run(input.value);
		}
	});
	const history = config.get('keepSearchHistory') ? config.get('searchHistory') || [] : [];
	const items = history.map((q) => ({ label: q, icon: 'history', onSelect: () => run(q), keep: true }));
	if (history.length) {
		items.push({
			label: 'Clear recent searches',
			icon: 'remove',
			onSelect: () => {
				config.set('searchHistory', []);
				d.setItems([]);
			},
			keep: true,
		});
	}
	d = openDialog({
		title: 'Search',
		icon: 'search',
		subtitle: 'Press OK to type with the remote or the on-screen keyboard.',
		body: h('div', null, field, history.length ? h('div', { class: 'lt-search-recent' }, 'Recent searches') : null),
		items,
		buttons: [{ label: 'Search', icon: 'search', primary: true, keep: true, onSelect: () => run(input.value) }],
		onClose: () => input.blur(),
		wide: true,
	});
	d.focus(field);
	return d;
}
