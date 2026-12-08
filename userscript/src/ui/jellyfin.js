// Jellyfin: download, update or open Lolish's Project (the Jellyfin app for Android TV)
// straight from Loltube. The newest version comes from its GitHub releases.
import { isAndroid, call, send, onEvent } from '../platform.js';
import { h } from './dom.js';
import { openDialog, progress, message, confirm } from './dialog.js';

const REPO_URL = 'https://github.com/specula-news/Lolishs_Project/releases/latest';
const FLAVORS = {
	jellyfin: { name: 'Jellyfin build', hint: 'Recommended. Also works as the player of the official Jellyfin app.' },
	standalone: { name: 'Standalone build', hint: 'Same app under its own name, can sit next to mpv.' },
};

function mb(bytes) {
	return bytes > 0 ? Math.round(bytes / (1024 * 1024)) + ' MB' : '';
}

export function openJellyfin() {
	if (!isAndroid) {
		message(
			"Lolish's Project",
			"Lolish's Project is the Jellyfin app for Android TV (your Lolish server, ExoPlayer + VLC, Li'Server downloads).\n\n" +
				'Get it on your Android TV from:\n' + REPO_URL
		);
		return;
	}
	const wait = openDialog({ title: "Lolish's Manager", subtitle: 'Looking for the newest Lolish’s Project…', icon: 'movie', buttons: [{ label: 'Cancel' }] });
	call('lolishStatus', {}, 25000).then(
		(st) => {
			wait.close();
			show(st || {});
		},
		(e) => {
			wait.close();
			show({ error: e.message });
		}
	);
}

function show(st) {
	const installed = st.installed || [];
	const latest = st.latest || null;
	const lines = [];
	if (installed.length) lines.push('On this TV: ' + installed.map((i) => i.versionName + ' (' + (FLAVORS[i.flavor] ? FLAVORS[i.flavor].name : i.pkg) + ')').join(', '));
	else lines.push('Not installed on this TV yet.');
	if (latest) lines.push('Newest: ' + latest.version);
	else if (st.error) lines.push("Couldn't reach GitHub (" + st.error + ').');

	const items = [];
	for (const i of installed) {
		items.push({ label: 'Open ' + (FLAVORS[i.flavor] ? FLAVORS[i.flavor].name : "Lolish's Project"), icon: 'play', hint: 'Version ' + i.versionName, onSelect: () => send('lolishOpen', { pkg: i.pkg }) });
	}
	if (latest) {
		for (const a of latest.assets || []) {
			const have = installed.find((i) => i.flavor === a.flavor);
			const newer = !have || have.versionName !== latest.version;
			items.push({
				label: (have ? (newer ? 'Update ' : 'Reinstall ') : 'Install ') + ((FLAVORS[a.flavor] && FLAVORS[a.flavor].name) || a.flavor),
				icon: 'download',
				hint: [(FLAVORS[a.flavor] || {}).hint, mb(a.size)].filter(Boolean).join('  ·  '),
				onSelect: () => install(a, latest.version),
			});
		}
		if (latest.notes) items.push({ label: "What's new in " + latest.version, icon: 'info', onSelect: () => message(latest.version, latest.notes.slice(0, 1200)) });
	}
	openDialog({ title: "Lolish's Project", icon: 'movie', subtitle: 'Lolish’s Manager · Jellyfin for Android TV', body: h('div', { class: 'lt-jf-status' }, lines.join('\n')), items, wide: true });
}

function install(asset, version) {
	const p = progress('Downloading ' + version, (FLAVORS[asset.flavor] || {}).name || asset.name, () => send('cancelDownload', { id: 'lolish' }));
	const off = onEvent('download', (ev) => {
		if (!ev || ev.id !== 'lolish') return;
		if (ev.state === 'downloading') p.set(ev.percent, mb(ev.done) + (ev.total ? ' of ' + mb(ev.total) : ''));
		else if (ev.state === 'installing') p.set(100, 'Opening the installer…');
		else if (ev.state === 'done' || ev.state === 'error' || ev.state === 'cancelled') {
			off();
			p.close();
			if (ev.state === 'error') failed(ev.message, () => install(asset, version));
		}
	});
	call('lolishInstall', { url: asset.url, size: asset.size, flavor: asset.flavor }, 15 * 60 * 1000).catch((e) => {
		off();
		p.close();
		failed(e.message, () => install(asset, version));
	});
}

export function failed(msg, retry) {
	if (msg === 'permission') {
		confirm(
			'Allow installing apps',
			'Android needs your OK before Loltube can install apps.\n\nOn the next screen turn on "Allow from this source" for Loltube, then press Back and try again.',
			'Open settings',
			() => send('openInstallPermission'),
			{ icon: 'shield' }
		);
		return;
	}
	confirm('Download failed', msg || 'Something went wrong.', 'Try again', retry, { icon: 'info' });
}
