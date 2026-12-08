// Lolish's Manager: install, update or open the other Lolish apps on this TV, straight from their
// GitHub releases. Lolish's Project (Jellyfin) has its own dialog (jellyfin.js, two builds); every
// other app is listed here. A new app = one line in APPS.
import { isAndroid, call, send, onEvent } from '../platform.js';
import { h } from './dom.js';
import { openDialog, progress, message } from './dialog.js';
import { openJellyfin, failed } from './jellyfin.js';

export const APPS = [
	{ id: 'lolish', name: "Lolish's Project", hint: 'Jellyfin for Android TV: your Lolish server, Live TV, Li’Server downloads', icon: 'movie', open: () => openJellyfin() },
	{ id: 'loltab', name: 'Loltab', hint: 'Web browser for Android TV, in the Lolish look', icon: 'link', repo: 'specula-news/loltab', packages: ['app.loltab.browser'], apk: '^loltab.*\\.apk$' },
];

function mb(bytes) {
	return bytes > 0 ? Math.round(bytes / (1024 * 1024)) + ' MB' : '';
}

export function openManagerApp(app) {
	if (app.open) return app.open();
	const page = 'https://github.com/' + app.repo + '/releases/latest';
	if (!isAndroid) {
		message(app.name, app.hint + '.\n\nGet it on your Android TV from:\n' + page);
		return;
	}
	const wait = openDialog({ title: "Lolish's Manager", subtitle: 'Looking for the newest ' + app.name + '…', icon: app.icon, buttons: [{ label: 'Cancel' }] });
	call('appStatus', { repo: app.repo, packages: app.packages, apk: app.apk }, 25000).then(
		(st) => {
			wait.close();
			show(app, st || {});
		},
		(e) => {
			wait.close();
			show(app, { error: e.message });
		}
	);
}

function show(app, st) {
	const installed = st.installed || [];
	const latest = st.latest || null;
	const lines = [];
	lines.push(installed.length ? 'On this TV: ' + installed.map((i) => i.versionName).join(', ') : 'Not installed on this TV yet.');
	if (latest && latest.assets && latest.assets.length) lines.push('Newest: ' + latest.version);
	else if (st.error) lines.push("Couldn't reach GitHub (" + st.error + ').');
	else lines.push(app.name + ' has no release yet. It shows up here as soon as its first version is on GitHub.');
	const items = [];
	for (const i of installed) items.push({ label: 'Open ' + app.name, icon: 'play', hint: 'Version ' + i.versionName, onSelect: () => send('appOpen', { pkg: i.pkg }) });
	if (latest) {
		const a = (latest.assets || [])[0];
		if (a) {
			const have = installed[0];
			const newer = !have || have.versionName !== latest.version;
			items.push({ label: (have ? (newer ? 'Update to ' : 'Reinstall ') : 'Install ') + latest.version, icon: 'download', hint: mb(a.size), onSelect: () => install(app, a, latest.version) });
		}
		if (latest.notes) items.push({ label: "What's new in " + latest.version, icon: 'info', onSelect: () => message(latest.version, latest.notes.slice(0, 1200)) });
	}
	openDialog({ title: app.name, icon: app.icon, subtitle: 'Lolish’s Manager · ' + app.hint, body: h('div', { class: 'lt-jf-status' }, lines.join('\n')), items, wide: true });
}

function install(app, asset, version) {
	const p = progress('Downloading ' + app.name + ' ' + version, asset.name, () => send('cancelDownload', { id: app.id }));
	const off = onEvent('download', (ev) => {
		if (!ev || ev.id !== app.id) return;
		if (ev.state === 'downloading') p.set(ev.percent, mb(ev.done) + (ev.total ? ' of ' + mb(ev.total) : ''));
		else if (ev.state === 'installing') p.set(100, 'Opening the installer…');
		else if (ev.state === 'done' || ev.state === 'error' || ev.state === 'cancelled') {
			off();
			p.close();
			if (ev.state === 'error') failed(ev.message, () => install(app, asset, version));
		}
	});
	call('appInstall', { id: app.id, url: asset.url, size: asset.size }, 15 * 60 * 1000).catch((e) => {
		off();
		p.close();
		failed(e.message, () => install(app, asset, version));
	});
}
