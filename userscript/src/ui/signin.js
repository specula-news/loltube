// Loltube's sign-in screen: a code for youtube.com/activate (and a QR code for the phone).
// See auth.js for how the sign-in itself works.
import * as auth from '../auth.js';
import * as yt from '../yt.js';
import { h, icon, clear } from './dom.js';
import { openDialog, confirm } from './dialog.js';
import { qrSvg } from './qr.js';
import { toast } from './widgets.js';

/** Fetches the account's name and picture (after signing in, or when they're missing). */
export function refreshAccount() {
	if (!auth.signedIn()) return Promise.resolve(null);
	return auth
		.ready()
		.then(() => yt.innertube('/youtubei/v1/account/accounts_list', {}, 15000))
		.then((resp) => {
			const a = auth.accountFrom(resp);
			if (a) auth.setAccount(a);
			return a;
		})
		.catch(() => null);
}

/** onDone(account) once signed in. */
export function openSignIn(onDone) {
	let session = null;
	let closed = false;
	let clock = null;
	const codeEl = h('div', { class: 'lt-si-code' }, '…');
	const status = h('div', { class: 'lt-si-status' }, 'Getting a code from YouTube…');
	const qrBox = h('div', { class: 'lt-si-qr' });
	const body = h(
		'div',
		{ class: 'lt-si' },
		h(
			'div',
			{ class: 'lt-si-steps' },
			h('div', { class: 'lt-si-step' }, h('span', { class: 'lt-si-n' }, '1'), h('span', null, 'On your phone or computer, go to'), h('b', { class: 'lt-si-url' }, 'youtube.com/activate')),
			h('div', { class: 'lt-si-step' }, h('span', { class: 'lt-si-n' }, '2'), h('span', null, 'Enter this code and pick your account:')),
			codeEl,
			status
		),
		h('div', { class: 'lt-si-side' }, qrBox, h('div', { class: 'lt-si-qrhint' }, 'Or scan with your phone'))
	);

	function finish(close) {
		if (session) session.cancel();
		clearInterval(clock);
		closed = true;
		if (close) d.close();
	}

	async function start() {
		if (session) session.cancel();
		clearInterval(clock);
		codeEl.textContent = '…';
		status.textContent = 'Getting a code from YouTube…';
		clear(qrBox);
		try {
			session = await auth.startSignIn({
				done: () => {
					if (closed) return;
					status.textContent = 'Signed in. One moment…';
					refreshAccount().then((a) => {
						finish(true);
						toast(a && a.name ? 'Signed in as ' + a.name : 'Signed in to YouTube', { icon: 'account' });
						if (onDone) onDone(a);
					});
				},
				fail: (msg) => {
					if (!closed) status.textContent = msg;
				},
				expired: () => {
					if (!closed) start();
				},
			});
		} catch (e) {
			if (closed) return;
			codeEl.textContent = '—';
			status.textContent = 'Couldn’t get a code (' + ((e && e.message) || 'no connection') + '). Try “New code”.';
			return;
		}
		if (closed) return session.cancel();
		codeEl.textContent = session.code;
		const link = (session.url || 'https://www.youtube.com/activate').replace(/^http:/, 'https:');
		const svg = qrSvg(link + (link.indexOf('?') < 0 ? '?' : '&') + 'user_code=' + encodeURIComponent(session.code));
		if (svg) qrBox.appendChild(svg);
		const tick = () => {
			const left = Math.max(0, Math.round((session.expiresAt - Date.now()) / 60000));
			status.textContent = 'Waiting for you to say yes on your phone… (the code works for ' + left + ' more minute' + (left === 1 ? '' : 's') + ')';
		};
		tick();
		clock = setInterval(tick, 20000);
	}

	const d = openDialog({
		title: 'Sign in to YouTube',
		icon: 'account',
		cls: 'lt-si-dialog',
		wide: true,
		body,
		buttons: [
			{ label: 'New code', icon: 'refresh', keep: true, onSelect: () => start() },
			{ label: 'Cancel', primary: true },
		],
		onClose: () => finish(false),
	});
	start();
	return d;
}

/** Settings › Account: who is signed in, with Sign out. */
export function accountDialog(onChange) {
	const a = auth.account();
	if (!auth.signedIn()) return openSignIn(onChange);
	const pic = a && a.photo ? h('img', { class: 'lt-si-avatar', src: a.photo, alt: '' }) : h('div', { class: 'lt-si-avatar lt-si-avatar-empty' }, icon('account'));
	return openDialog({
		title: 'YouTube account',
		icon: 'account',
		body: h('div', { class: 'lt-si-who' }, pic, h('div', null, h('div', { class: 'lt-si-name' }, (a && a.name) || 'Signed in'), a && a.handle ? h('div', { class: 'lt-si-handle' }, a.handle) : null)),
		buttons: [
			{ label: 'OK', primary: true },
			{
				label: 'Sign out',
				icon: 'logout',
				onSelect: () =>
					setTimeout(
						() =>
							confirm('Sign out?', 'Loltube forgets your YouTube account on this TV. You can sign in again with a code.', 'Sign out', () => {
								auth.signOut();
								toast('Signed out of YouTube', { icon: 'account' });
								if (onChange) onChange(null);
							}),
						150
					),
			},
		],
	});
}
