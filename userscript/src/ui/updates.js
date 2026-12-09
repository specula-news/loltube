// Loltube updates itself from its GitHub releases (Android app). TizenBrew updates the
// Samsung version on its own.
import * as config from '../config.js';
import { isAndroid, call, onEvent, nativeSettings } from '../platform.js';
import { openDialog, progress, message } from './dialog.js';
import { failed } from './jellyfin.js';

const AUTO_INTERVAL = 12 * 60 * 60 * 1000;

export function checkUpdatesOnStart() {
	const prefs = nativeSettings.prefs || {};
	if (prefs.autoUpdate === false) return;
	const last = config.get('lastUpdateCheck') || 0;
	if (Date.now() - last < AUTO_INTERVAL) return;
	checkForUpdates(false);
}

export function checkForUpdates(manual) {
	if (!isAndroid) return;
	let wait = null;
	if (manual) wait = openDialog({ title: 'Updates', subtitle: 'Checking GitHub…', icon: 'sync', buttons: [{ label: 'Cancel' }] });
	call('checkUpdate', {}, 25000).then(
		(u) => {
			if (wait) wait.close();
			config.set('lastUpdateCheck', Date.now());
			if (!u || !u.newer) {
				if (manual) message('Up to date', 'You have the newest Loltube (' + ((u && u.current) || '?') + ').');
				return;
			}
			if (!manual && config.get('skippedUpdate') === u.latest) return;
			offer(u);
		},
		(e) => {
			if (wait) wait.close();
			if (manual) message("Couldn't check for updates", e.message);
		}
	);
}

function offer(u) {
	const notes = (u.notes || '')
		.split('\n')
		.filter((l) => l.trim())
		.slice(0, 8)
		.join('\n');
	openDialog({
		title: 'Update available',
		icon: 'sync',
		subtitle: 'Loltube ' + u.latest + ' is ready (you have ' + u.current + ').' + (u.size ? '  ' + Math.round(u.size / 1048576) + ' MB' : '') + (u.from ? ', from ' + u.from : '') + (notes ? '\n\n' + notes : ''),
		buttons: [
			{ label: 'Update now', primary: true, onSelect: () => install(u) },
			{ label: 'Later' },
			{ label: 'Skip this version', onSelect: () => config.set('skippedUpdate', u.latest) },
		],
	});
}

function install(u) {
	const p = progress('Updating Loltube', 'Downloading ' + u.latest + '…', () => call('cancelDownload', { id: 'loltube' }).catch(() => {}));
	const off = onEvent('download', (ev) => {
		if (!ev || ev.id !== 'loltube') return;
		if (ev.state === 'downloading') p.set(ev.percent);
		else if (ev.state === 'installing') p.set(100, 'Opening the installer…');
		else if (ev.state === 'done' || ev.state === 'error' || ev.state === 'cancelled') {
			off();
			p.close();
			if (ev.state === 'error') failed(ev.message, () => install(u));
		}
	});
	call('installUpdate', {}, 15 * 60 * 1000).catch((e) => {
		off();
		p.close();
		failed(e.message, () => install(u));
	});
}
