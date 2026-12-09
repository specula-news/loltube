// Drives Loltube inside the pretend YouTube TV (test/mock-yt.js) in headless Chromium:
// checks the hooks, the remote control flow, settings, the layout editor, touch and small screens,
// and saves screenshots to test/out/.
//
//   npm run build && npm test          (needs Playwright with Chromium)
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'test/out');
mkdirSync(out, { recursive: true });

const mock = readFileSync(join(root, 'test/mock-yt.js'), 'utf8');
const script = readFileSync(join(root, 'dist/loltube.js'), 'utf8');
const fontDir = process.env.LOLISH_FONTS || join(root, '../ext/Lolishs_Project/app/src/main/res/font');
const SHOT_SCALE = Number(process.env.SHOT_SCALE || 1);

let failures = 0;
function check(name, ok, detail) {
	console.log((ok ? '  ✓ ' : '  ✗ ') + name + (ok || !detail ? '' : '  → ' + detail));
	if (!ok) failures++;
}

// Pretty fake thumbnails: night skies with a moon, like the Lolish screenshots.
function hash(s) {
	let x = 0;
	for (const c of s) x = (x * 31 + c.charCodeAt(0)) >>> 0;
	return x;
}
function scene(seed, w, h, round) {
	const palettes = [
		['#2b1b4a', '#7a3b6e', '#ff7a8a'],
		['#0f2a3f', '#2d5f7a', '#9fe6ff'],
		['#3a1d12', '#a0522d', '#ffd27a'],
		['#13261a', '#2f6b3f', '#e6ffb0'],
		['#1d1636', '#4b3a8f', '#b48cff'],
		['#2a0f1c', '#8a2f4d', '#ffc1d0'],
		['#101828', '#34506e', '#f5edDD'],
	];
	const p = palettes[seed % palettes.length];
	const cx = 20 + (seed % 60);
	const cy = 25 + ((seed >> 3) % 25);
	let stars = '';
	for (let i = 0; i < 26; i++) {
		const sx = (seed * (i + 3) * 7) % 100;
		const sy = (seed * (i + 5) * 13) % 55;
		stars += `<circle cx="${sx}%" cy="${sy}%" r="${(i % 3) + 1}" fill="#fff" opacity=".7"/>`;
	}
	const hill = `<path d="M0 ${h * 0.72} Q ${w * 0.25} ${h * 0.6} ${w * 0.5} ${h * 0.7} T ${w} ${h * 0.66} V ${h} H 0 Z" fill="${p[1]}" opacity=".85"/>`;
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${p[0]}"/><stop offset="1" stop-color="${p[1]}"/></linearGradient></defs>
<rect width="100%" height="100%" fill="url(#g)"/>${stars}
<circle cx="${cx}%" cy="${cy}%" r="${Math.min(w, h) * (round ? 0.3 : 0.12)}" fill="${p[2]}"/>${round ? '' : hill}</svg>`;
}

async function newPage(browser, opts) {
	const context = await browser.newContext({
		viewport: opts.viewport || { width: 1920, height: 1080 },
		deviceScaleFactor: opts.scale || 1,
		hasTouch: !!opts.touch,
	});
	await context.route('https://www.youtube.com/**', (route) =>
		route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><title>YouTube</title></head><body style="margin:0;background:#0f0f0f"><div id="container" style="position:fixed;left:0;top:0;right:0;bottom:0;color:#ccc;font:40px sans-serif;padding:80px">YouTube TV (mock)</div></body></html>' })
	);
	await context.route('https://i.ytimg.com/**', (route) => {
		const u = route.request().url();
		const big = /maxres|sddefault/.test(u);
		route.fulfill({ contentType: 'image/svg+xml', body: scene(hash(u.split('/')[4] || u), big ? 1280 : 480, big ? 720 : 270) });
	});
	await context.route('https://yt3.ggpht.com/**', (route) => route.fulfill({ contentType: 'image/svg+xml', body: scene(hash(route.request().url()), 300, 300, true) }));
	await context.route('https://cdn.jsdelivr.net/**', (route) => {
		const name = route.request().url().split('/').pop();
		const file = join(fontDir, name);
		if (existsSync(file)) route.fulfill({ contentType: 'font/ttf', body: readFileSync(file) });
		else route.fulfill({ status: 404, body: '' });
	});
	await context.route('https://sponsor.ajay.app/**', (route) => route.fulfill({ status: 404, body: 'Not Found' }));
	await context.route('https://suggestqueries.google.com/**', (route) => {
		const q = new URL(route.request().url()).searchParams.get('q') || '';
		route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify([q, [q + ' documentary', q + ' x launch', q + ' sounds']]) });
	});
	const page = await context.newPage();
	if (opts.pre) await page.addInitScript(opts.pre); // before Loltube (e.g. a stand-in for the Android app)
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	page.on('console', (m) => {
		// 404s from the (blocked) SponsorBlock/DeArrow lookups in the test are expected.
		if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text());
	});
	await page.addInitScript((cfg) => {
		if (cfg.config) localStorage.setItem('loltube-config', JSON.stringify(cfg.config));
		if (cfg.boot) window.__mockBoot = cfg.boot;
		if (cfg.wrap) window.__mockWrap = true;
		if (cfg.loggedOut) window.__mockLoggedOut = true;
		if (cfg.welcome) window.__mockWelcome = true;
		if (cfg.blocked) window.__mockBlocked = true;
		if (cfg.native) window.__LOLTUBE_NATIVE__ = cfg.native;
	}, { config: opts.config || null, boot: opts.boot || null, wrap: !!opts.wrap, loggedOut: !!opts.loggedOut, welcome: !!opts.welcome, blocked: !!opts.blocked, native: opts.native || null });
	// Out of sight: transparent or hidden, itself or through a parent.
	await page.addInitScript(() => {
		window.__gone = (el) => {
			for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
				const cs = getComputedStyle(e);
				if (cs.opacity === '0' || cs.visibility === 'hidden' || cs.display === 'none') return true;
			}
			return false;
		};
	});
	await page.addInitScript(mock);
	await page.addInitScript(script);
	await page.goto('https://www.youtube.com/tv');
	return { page, context, errors };
}

const key = (page, k) => page.keyboard.press(k);
const wait = (page, ms) => page.waitForTimeout(ms);
const shot = (page, name) => page.screenshot({ path: join(out, name + '.png') });
const focused = (page) => page.evaluate(() => {
	const f = document.querySelector('#loltube-stage .lt-focus');
	return f ? f.className + ' | ' + (f.textContent || '').trim().slice(0, 60) : null;
});

async function holdOk(page) {
	await page.keyboard.down('Enter');
	await wait(page, 700);
	await page.keyboard.up('Enter');
}

const browser = await chromium.launch();
try {
	// ── 1. Hooks (no UI) ──
	console.log('Hooks');
	{
		const { page, context, errors } = await newPage(browser, {});
		await wait(page, 300);
		const r = await page.evaluate(() => {
			const player = JSON.parse(JSON.stringify({ adPlacements: [{ a: 1 }], playerAds: [{ b: 1 }], adSlots: [{ c: 1 }], paidContentOverlay: { x: 1 }, videoDetails: { videoId: 'abc', title: 'something long enough to be parsed' } }));
			const home = JSON.parse(JSON.stringify(window.__mock.homeResponse()));
			const contents = home.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content.sectionListRenderer.contents;
			const guide = JSON.parse(JSON.stringify(window.__mock.guideResponse()));
			return {
				ads: player.adPlacements.length + player.adSlots.length + (player.playerAds ? 1 : 0),
				paid: player.paidContentOverlay,
				masthead: contents.some((c) => c.tvMastheadRenderer),
				adShelf: contents.some((c) => c.adSlotRenderer),
				adTile: contents[0].shelfRenderer.content.horizontalListRenderer.items.some((i) => i.adSlotRenderer),
				guideFirst: guide.items[0].guideSectionRenderer.items.slice(0, 2).map((i) => i.guideEntryRenderer.formattedTitle.simpleText),
			};
		});
		check('video ads removed', r.ads === 0, JSON.stringify(r));
		check('"paid promotion" overlay removed', r.paid === null);
		check('home masthead ad removed', !r.masthead);
		check('ad shelf removed', !r.adShelf);
		check('ad between tiles removed', !r.adTile);
		check('Loltube entries added to YouTube side menu', r.guideFirst.join() === 'Loltube Home,Loltube settings', r.guideFirst.join());
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}

	// ── 2. Loltube Home with the remote ──
	console.log('Home');
	{
		const { page, context, errors } = await newPage(browser, { scale: SHOT_SCALE });
		await wait(page, 120);
		await shot(page, '00-loading');
		await wait(page, 2200);
		const info = await page.evaluate(() => ({
			visible: !!document.querySelector('.lt-app.lt-visible'),
			hero: !!document.querySelector('.lt-hero .lt-hero-title'),
			rows: Array.from(document.querySelectorAll('.lt-row-title')).map((e) => e.textContent.replace('›', '').trim()),
			cards: document.querySelectorAll('.lt-card.lt-f').length,
			menu: Array.from(document.querySelectorAll('.lt-nav-item')).map((e) => e.getAttribute('data-id')),
		}));
		check('Loltube Home is visible', info.visible);
		check('banner rendered', info.hero);
		check('Home has its own sections: Newest uploads, Recommended, Shorts', info.rows.join('|') === 'Newest uploads|Recommended|Shorts', info.rows.join(', '));
		check('cards rendered', info.cards > 20, String(info.cards));
		check('focus starts on the banner', /lt-hero-play/.test((await focused(page)) || ''), await focused(page));
		await shot(page, '01-home-amber');

		await key(page, 'ArrowDown');
		await wait(page, 350);
		check('down → first card of first row', /lt-card/.test((await focused(page)) || ''), await focused(page));
		for (let i = 0; i < 4; i++) await key(page, 'ArrowRight');
		await wait(page, 400);
		await key(page, 'ArrowDown');
		await wait(page, 400);
		await shot(page, '02-home-rows');
		const f2 = await focused(page);
		check('down again → second row', /lt-card/.test(f2 || ''), f2);

		// Play a video: Loltube's own player (YouTube's player only decodes the video underneath).
		await key(page, 'Enter');
		await wait(page, 1500);
		const play = await page.evaluate(() => ({
			hash: location.hash,
			home: !!document.querySelector('.lt-app.lt-visible'),
			player: !!document.querySelector('.lt-player.lt-visible'),
			started: !!document.querySelector('.lt-player.lt-pl-started'),
			resolved: window.__mockLog.filter((l) => l.resolve).length,
			own: document.documentElement.classList.contains('lt-own'),
			ytHidden: window.__gone(document.querySelector('#mock-player span')) && window.__gone(document.getElementById('container')),
			videoShown: !window.__gone(document.querySelector('#mock-player video')),
			title: (document.querySelector('.lt-pl-title') || {}).textContent,
		}));
		check("OK on a card plays it in Loltube's player", /#\/watch\?v=/.test(play.hash) && !play.home && play.player && play.resolved === 1, JSON.stringify(play));
		check("YouTube's own screens stay hidden, only its video shows", play.own && play.ytHidden && play.videoShown, JSON.stringify(play));
		check('the video plays', play.started, JSON.stringify(play));
		check('the player shows the title', !!play.title, play.title);
		await shot(page, '02b-player');
		await key(page, 'Escape'); // the controls show for a moment when a video starts; Back hides them
		await wait(page, 300);
		await key(page, 'ArrowDown');
		await wait(page, 500);
		const ctrl = await page.evaluate(() => {
			const f = document.querySelector('.lt-player .lt-focus');
			return { on: !!document.querySelector('.lt-player.lt-pl-on'), focus: f && f.getAttribute('data-role'), related: document.querySelectorAll('.lt-pl-related:not(.lt-hidden) .lt-pl-card').length };
		});
		check('▼ shows Loltube’s controls, focus on play', ctrl.on && ctrl.focus === 'play', JSON.stringify(ctrl));
		check('"Up next" row filled', ctrl.related >= 5, String(ctrl.related));
		await shot(page, '02c-player-controls');
		await key(page, 'Enter');
		await wait(page, 300);
		check('OK on play / pause pauses', await page.evaluate(() => document.querySelector('#mock-player video').paused));
		await key(page, 'Enter');
		await wait(page, 200);
		await key(page, 'ArrowUp');
		await wait(page, 200);
		const t0 = await page.evaluate(() => document.querySelector('#mock-player video').currentTime);
		await key(page, 'ArrowRight');
		await key(page, 'ArrowRight');
		await wait(page, 250);
		await shot(page, '02d-player-seek');
		await key(page, 'Enter');
		await wait(page, 300);
		const t1 = await page.evaluate(() => document.querySelector('#mock-player video').currentTime);
		check('▶ ▶ on the timeline jumps forward', t1 - t0 > 15, t0.toFixed(1) + ' → ' + t1.toFixed(1));
		await key(page, 'Escape'); // controls away
		await wait(page, 300);
		await key(page, 'Escape'); // leave the player
		await wait(page, 900);
		const back = await page.evaluate(() => ({ home: !!document.querySelector('.lt-app.lt-visible'), player: !!document.querySelector('.lt-player.lt-visible'), hash: location.hash, paused: document.querySelector('#mock-player video').paused }));
		check('Back from the player returns to Loltube Home', back.home && !back.player && !/watch/.test(back.hash) && back.paused, JSON.stringify(back));
		check('focus is back on the same card', (await focused(page)) === f2, await focused(page));

		// Menu: up to the menu, move right, open Subscriptions.
		await key(page, 'ArrowUp');
		await key(page, 'ArrowUp');
		await key(page, 'ArrowUp');
		await wait(page, 300);
		check('up from the banner → menu', /lt-nav-item/.test((await focused(page)) || ''), await focused(page));
		await key(page, 'ArrowRight');
		await wait(page, 100);
		await key(page, 'Enter');
		await wait(page, 1200);
		await key(page, 'ArrowDown');
		await wait(page, 400);
		await shot(page, '03-subscriptions');
		const subs = await page.evaluate(() => ({ head: (document.querySelector('.lt-pagehead') || {}).textContent, rows: document.querySelectorAll('.lt-row').length }));
		check('Subscriptions page with channels + grid', subs.head === 'Subscriptions' && subs.rows >= 3, JSON.stringify(subs));

		// Channel page from the Channels row and back.
		await key(page, 'Enter');
		await wait(page, 900);
		const ch = await page.evaluate(() => (document.querySelector('.lt-pagehead') || {}).textContent);
		check('channel opens inside Loltube', !!ch && ch !== 'Subscriptions', ch);
		await key(page, 'Escape');
		await wait(page, 500);
		const after = await page.evaluate(() => (document.querySelector('.lt-pagehead') || {}).textContent);
		check('Back returns to Subscriptions', after === 'Subscriptions', after);

		// Hold OK on a menu item → menu editor → Move right.
		await key(page, 'Escape'); // Subscriptions → Home (focus on the menu)
		await wait(page, 600);
		const before = await page.evaluate(() => Array.from(document.querySelectorAll('.lt-nav-item')).map((e) => e.getAttribute('data-id')).join(','));
		await holdOk(page);
		await wait(page, 300);
		await shot(page, '04-menu-editor');
		const dlg = await page.evaluate(() => (document.querySelector('.lt-dialog-title') || {}).textContent);
		check('hold OK on a menu item opens its editor', dlg === 'Home', dlg);
		const hiddenHint = await page.evaluate(() => Array.from(document.querySelectorAll('.lt-item-hint')).map((e) => e.textContent).join(' | '));
		check("YouTube's extra pages (Music, Gaming) offered as hidden items", /Music/.test(hiddenHint) && /Gaming/.test(hiddenHint), hiddenHint);
		await key(page, 'Enter'); // Move
		await wait(page, 200);
		await key(page, 'ArrowRight');
		await wait(page, 200);
		await shot(page, '05-menu-moving');
		await key(page, 'Enter');
		await wait(page, 200);
		const afterMove = await page.evaluate(() => Array.from(document.querySelectorAll('.lt-nav-item')).map((e) => e.getAttribute('data-id')).join(','));
		check('menu item moved', before !== afterMove && afterMove.indexOf('subs,home') >= 0, before + ' → ' + afterMove);
		const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('loltube-config')).menu.slice(0, 4).map((m) => m.id).join(','));
		check('new menu order saved', saved.indexOf('subs,home') >= 0, saved);

		// Back at the root asks before exiting.
		await key(page, 'Escape');
		await wait(page, 300);
		const exit = await page.evaluate(() => (document.querySelector('.lt-dialog-title') || {}).textContent);
		check('Back on Home asks "Exit Loltube?"', exit === 'Exit Loltube?', exit);
		await key(page, 'Escape');
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}

	// ── 3. Settings, themes ──
	console.log('Settings');
	{
		const { page, context, errors } = await newPage(browser, { scale: SHOT_SCALE });
		await wait(page, 2200);
		await key(page, 'F1'); // red / F1 opens settings
		await wait(page, 400);
		const open = await page.evaluate(() => !!document.querySelector('.lt-settings'));
		check('settings open', open);
		await key(page, 'ArrowRight'); // into options (Theme)
		await key(page, 'ArrowRight'); // theme → glass
		await wait(page, 300);
		await shot(page, '06-settings-look');
		const theme = await page.evaluate(() => JSON.parse(localStorage.getItem('loltube-config')).theme);
		check('◀ ▶ changes the theme', theme === 'glass', theme);
		// The options are longer than the screen: they scroll with a finger / mouse and with ▼.
		await page.mouse.move(1100, 900);
		await page.mouse.down();
		await page.mouse.move(1100, 700, { steps: 4 });
		await page.mouse.move(1100, 500, { steps: 4 });
		await page.mouse.up();
		await wait(page, 200);
		const dragged = await page.evaluate(() => document.querySelector('.lt-set-body').scrollTop);
		check('Settings options scroll by dragging', dragged > 60, String(dragged));
		await key(page, 'Escape'); // Back: from the options to the sections
		await page.evaluate(() => (document.querySelector('.lt-set-side').scrollTop = 0));
		const bar = await page.evaluate(() => {
			const b = document.querySelector('.lt-settings .lt-sbar');
			return b ? { shown: getComputedStyle(b).display !== 'none', h: Math.round(b.getBoundingClientRect().height) } : null;
		});
		check('long Settings lists show a scroll bar', !!(bar && bar.shown && bar.h > 200), JSON.stringify(bar));
		// Going down, the next section is already in view before you get there.
		let ahead = [];
		for (let i = 0; i < 12; i++) {
			await key(page, 'ArrowDown');
			ahead.push(
				await page.evaluate(() => {
					const f = document.querySelector('.lt-set-side .lt-focus');
					const n = f.nextElementSibling;
					if (!n) return true;
					const box = document.querySelector('.lt-set-side').getBoundingClientRect();
					return n.getBoundingClientRect().bottom <= box.bottom - 20;
				})
			);
		}
		check('▼ in a list keeps the next item in view', ahead.every(Boolean), JSON.stringify(ahead));
		for (let i = 0; i < 4; i++) await key(page, 'ArrowDown');
		await wait(page, 300);
		const last = await page.evaluate(() => {
			const f = document.querySelector('.lt-settings .lt-focus');
			const r = f.getBoundingClientRect();
			return { text: f.textContent, inView: r.bottom <= innerHeight && r.top >= 0 };
		});
		check('▼ reaches the last section and keeps it on screen', /Updates/.test(last.text) && last.inView, JSON.stringify(last));
		await shot(page, '06b-settings-scrolled');
		// Ads, SponsorBlock and DeArrow in one section; Jellyfin lives in Lolish's Manager.
		const sec = (id) =>
			page.evaluate((x) => {
				const el = document.querySelector('.lt-set-section[data-id="' + x + '"]');
				el.__ltActivate(el);
				return Array.from(document.querySelectorAll('.lt-set-body .lt-set-sub')).map((e) => e.textContent);
			}, id);
		const sections = await page.evaluate(() => Array.from(document.querySelectorAll('.lt-set-section')).map((e) => e.getAttribute('data-id')));
		const blockSubs = await sec('block');
		await wait(page, 200);
		await shot(page, '06c-settings-ads-sponsors');
		const aboutSubs = await sec('about');
		await wait(page, 200);
		await shot(page, '06d-settings-lolish-manager');
		check('Ads & sponsors is one section; Jellyfin moved to Lolish’s Manager', sections.indexOf('ads') < 0 && sections.indexOf('sb') < 0 && sections.indexOf('dearrow') < 0 && sections.indexOf('jellyfin') < 0 && blockSubs.join('|') === 'Ads|SponsorBlock|DeArrow' && aboutSubs.indexOf('Lolish’s Manager') >= 0, JSON.stringify({ sections, blockSubs, aboutSubs }));
		await sec('look');
		await wait(page, 200);
		for (let i = 0; i < 16; i++) await key(page, 'ArrowUp');
		await key(page, 'ArrowRight');
		await key(page, 'Escape');
		await key(page, 'Escape');
		await wait(page, 400);
		await shot(page, '07-home-glass');
		await key(page, 'F1');
		await wait(page, 300);
		await key(page, 'ArrowRight');
		await key(page, 'ArrowRight'); // → purple
		await key(page, 'Escape');
		await key(page, 'ArrowDown'); // Screen & touch
		await key(page, 'ArrowDown'); // Menu & icons
		await key(page, 'ArrowRight'); // menu position
		await key(page, 'ArrowRight'); // → left
		await wait(page, 200);
		await shot(page, '08-settings-menu');
		await key(page, 'Escape');
		await key(page, 'Escape');
		await wait(page, 500);
		await shot(page, '09-home-purple-left');
		const left = await page.evaluate(() => !!document.querySelector('.lt-app.lt-menu-left'));
		check('menu on the left', left);
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}

	// ── 4. Layout editor ──
	console.log('Layout editor');
	{
		const { page, context, errors } = await newPage(browser, { scale: SHOT_SCALE });
		await wait(page, 2200);
		await page.evaluate(() => window.dispatchEvent(new Event('loltube:test-layout')));
		await key(page, 'F1');
		await wait(page, 300);
		for (let i = 0; i < 4; i++) await key(page, 'ArrowDown'); // → Layout editor section
		await key(page, 'ArrowRight');
		await key(page, 'Enter'); // Move & resize on screen
		await wait(page, 400);
		const ed = await page.evaluate(() => !!document.querySelector('.lt-editor'));
		check('layout editor opens', ed);
		// Clock is first: Move, then arrows.
		await key(page, 'Enter'); // Move
		for (let i = 0; i < 10; i++) await key(page, 'ArrowLeft');
		for (let i = 0; i < 8; i++) await key(page, 'ArrowDown');
		await wait(page, 300);
		await shot(page, '10-layout-move-clock');
		await key(page, 'Enter'); // end move
		await key(page, 'ArrowRight'); // → Resize
		await key(page, 'Enter');
		for (let i = 0; i < 6; i++) await key(page, 'ArrowUp');
		await key(page, 'Enter');
		const clock = await page.evaluate(() => JSON.parse(localStorage.getItem('loltube-config')).widgets.clock);
		check('clock moved and resized', clock.x !== null && clock.x < 90 && clock.scale === 160, JSON.stringify(clock));
		// Next element down to "Cards" and make them bigger (the logo isn't in the list).
		for (let i = 0; i < 6; i++) await key(page, 'ArrowDown');
		await wait(page, 200);
		await key(page, 'Enter'); // Resize (default for sized)
		for (let i = 0; i < 4; i++) await key(page, 'ArrowUp');
		await key(page, 'Enter');
		await wait(page, 300);
		await shot(page, '11-layout-cards');
		const cards = await page.evaluate(() => JSON.parse(localStorage.getItem('loltube-config')).cardScale);
		check('cards resized', cards === 120, String(cards));
		await key(page, 'Escape');
		await wait(page, 400);
		await shot(page, '12-home-after-layout');
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}

	// ── 5. Car screen (small, touch) ──
	console.log('Car screen / touch');
	{
		const { page, context, errors } = await newPage(browser, { viewport: { width: 1024, height: 600 }, touch: true, scale: SHOT_SCALE, config: { touchControls: 'on', uiScale: 130 } });
		await wait(page, 2200);
		const m = await page.evaluate(() => ({ compact: !!document.querySelector('.lt-stage.lt-compact'), touch: !!document.querySelector('.lt-stage.lt-touch') }));
		check('compact layout on a 1024×600 screen', m.compact);
		await shot(page, '13-car-home');
		const card = await page.$('.lt-row .lt-card.lt-f');
		await card.tap();
		await wait(page, 600);
		const watching = await page.evaluate(() => ({ hash: location.hash, player: !!document.querySelector('.lt-player.lt-visible') }));
		check("tapping a card plays it in Loltube's player", /watch/.test(watching.hash) && watching.player, JSON.stringify(watching));
		await wait(page, 1200);
		const before = await page.evaluate(() => !!document.querySelector('.lt-player.lt-pl-on'));
		await page.mouse.click(512, 170);
		await wait(page, 600);
		const after = await page.evaluate(() => !!document.querySelector('.lt-player.lt-pl-on'));
		check('a tap shows / hides the player controls', before !== after, before + ' → ' + after);
		if (!after) {
			await page.mouse.click(512, 170);
			await wait(page, 600);
		}
		await shot(page, '14-car-player');
		await page.click('.lt-pl-btn[data-role="home"]');
		await wait(page, 900);
		const home = await page.evaluate(() => !!document.querySelector('.lt-app.lt-visible'));
		check('the Home button returns to Loltube Home', home);
		// Portrait phone
		await page.setViewportSize({ width: 600, height: 1000 });
		await wait(page, 600);
		await shot(page, '15-portrait');
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}

	// ── 6. Errors are handled ──
	console.log('Failure handling');
	{
		const { page, context, errors } = await newPage(browser, {});
		await page.evaluate(() => (window.__mockFail = true));
		await wait(page, 2000);
		await page.evaluate(() => (window.__mockFail = true));
		const hasStatus = await page.evaluate(() => !!document.querySelector('.lt-status'));
		check('error box with Try again when YouTube fails', hasStatus);
		await shot(page, '16-error');
		await page.evaluate(() => (window.__mockFail = false));
		await key(page, 'Enter');
		await wait(page, 900);
		const recovered = await page.evaluate(() => document.querySelectorAll('.lt-card.lt-f').length);
		check('Try again loads the page', recovered > 10, String(recovered));
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}

	// ── 7. Newer YouTube builds, nobody signed in, an Android TV ──
	console.log('YouTube variants');
	{
		// The Android TV app: 4K picture mode, script injected before the page has an <html> element.
		const native = { appVersion: 'test', tv: true, touch: false, car: false, screenInches: 0, viewport: '4k', prefs: { viewport: '4k', ua: 'default' } };
		const { page, context, errors } = await newPage(browser, { native, viewport: { width: 980, height: 551 } });
		await wait(page, 2500);
		const tv = await page.evaluate(() => ({
			started: !!(window.__loltube && window.__loltube.started),
			errors: (window.__loltube && window.__loltube.errors) || [],
			home: !!document.querySelector('.lt-app.lt-visible'),
			viewport: (document.querySelector('meta[name="viewport"]') || { getAttribute: () => null }).getAttribute('content'),
		}));
		check('Android TV (4K picture mode): Loltube starts', tv.started && tv.home && !tv.errors.length, JSON.stringify(tv));
		check('Android TV: YouTube laid out as a 4K screen', tv.viewport === 'width=3840', tv.viewport);
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}
	{
		const { page, context, errors } = await newPage(browser, { wrap: true });
		await wait(page, 2500);
		const cards = await page.evaluate(() => document.querySelectorAll('.lt-card.lt-f').length);
		check('services handed over as { type, value } still load Home', cards > 10, String(cards));
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}
	{
		// YouTube's own sign-in screens (Settings › Account › Sign in with: YouTube's TV screens).
		const { page, context, errors } = await newPage(browser, { loggedOut: true, scale: SHOT_SCALE, config: { signInWith: 'youtube' } });
		await wait(page, 3800);
		const s1 = await page.evaluate(() => ({
			home: !!document.querySelector('.lt-app.lt-visible'),
			screen: !!document.querySelector('.lt-screen.lt-visible'),
			buttons: Array.from(document.querySelectorAll('.lt-screen-buttons .lt-btn')).map((b) => b.textContent.trim()),
			ytHidden: window.__gone(document.querySelector('ytlr-account-selector')),
		}));
		check("signed out: Loltube Home stays, YouTube's own screens stay hidden", s1.home && s1.ytHidden, JSON.stringify(s1));
		check('"Who\'s watching?" shown in Loltube\'s style', s1.screen && s1.buttons[0] === 'CHONK' && s1.buttons.indexOf('Watch as guest') >= 0 && s1.buttons.indexOf('Add account') >= 0, JSON.stringify(s1.buttons));
		await shot(page, '17-whos-watching');
		// Your account: YouTube's account tiles only answer to the remote, so Loltube uses its keys.
		await key(page, 'Enter');
		await wait(page, 2800);
		const s2 = await page.evaluate(() => ({ screen: !!document.querySelector('.lt-screen.lt-visible'), pressed: window.__mockLog.filter((l) => l.pressed), steps: window.__ltPressLog }));
		check('picking your account works (YouTube gets the remote\'s OK)', s2.pressed.some((p) => p.pressed === 'CHONK' && p.via === 'key'), JSON.stringify(s2));
		check('the question closes when YouTube moves on', !s2.screen, JSON.stringify(s2));
		// When Loltube's buttons don't get through: answer on YouTube's own screen, then back.
		await page.evaluate(() => window.__mockShowAccounts());
		await wait(page, 2500);
		const yb = await page.evaluate(() => Array.from(document.querySelectorAll('.lt-screen-buttons .lt-btn')).map((b) => b.textContent.trim()));
		check('"Answer on YouTube’s screen" is offered', yb.indexOf('Answer on YouTube’s screen') >= 0, JSON.stringify(yb));
		await page.evaluate(() => {
			const b = document.querySelector('.lt-screen-yt');
			b.__ltActivate(b);
		});
		await wait(page, 500);
		const shownYt = await page.evaluate(() => ({ own: document.documentElement.classList.contains('lt-own'), visible: !window.__gone(document.querySelector('ytlr-account-selector')) }));
		check('YouTube’s own screen shows for that question', !shownYt.own && shownYt.visible, JSON.stringify(shownYt));
		await key(page, 'ArrowDown'); // the remote now goes to YouTube: down to "Watch as guest"
		await key(page, 'Enter');
		await wait(page, 4500);
		const backYt = await page.evaluate(() => ({ own: document.documentElement.classList.contains('lt-own'), home: !!document.querySelector('.lt-app.lt-visible'), pressed: window.__mockLog.filter((l) => l.pressed).map((l) => l.pressed + '/' + l.via) }));
		check('answered there: back to Loltube by itself', backYt.own && backYt.home && backYt.pressed.indexOf('Watch as guest/key') >= 0, JSON.stringify(backYt));
		// Sign in from Loltube: YouTube's code / QR screen, in Loltube's style.
		await page.evaluate(() => window.__loltube.app.ctl.signIn());
		await wait(page, 1200);
		const s3 = await page.evaluate(() => ({
			screen: !!document.querySelector('.lt-screen.lt-visible'),
			code: (document.querySelector('.lt-screen-code') || {}).textContent,
			qr: !!document.querySelector('.lt-screen-qr img'),
			title: (document.querySelector('.lt-screen-title') || {}).textContent,
		}));
		check('sign-in code and QR shown in Loltube’s style', s3.screen && s3.code === 'ABCD-EFGH' && s3.qr, JSON.stringify(s3));
		await shot(page, '18-sign-in');
		await page.evaluate(() => window.__mockFinishSignIn());
		await wait(page, 3500);
		check('signed in: the sign-in screen closes', await page.evaluate(() => !document.querySelector('.lt-screen.lt-visible')));
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}

	// ── 8. YouTube asks before playing ("not a bot"), the end of a video, search ──
	console.log('Player questions, end screen, search');
	{
		const { page, context, errors } = await newPage(browser, { blocked: true, scale: SHOT_SCALE });
		await wait(page, 2400);
		await key(page, 'ArrowDown');
		await wait(page, 300);
		await key(page, 'Enter');
		await wait(page, 5200);
		const q = await page.evaluate(() => ({
			screen: !!document.querySelector('.lt-screen.lt-visible'),
			title: (document.querySelector('.lt-screen-title') || {}).textContent,
			code: (document.querySelector('.lt-screen-code') || {}).textContent,
			qr: !!document.querySelector('.lt-screen-qr img'),
			buttons: Array.from(document.querySelectorAll('.lt-screen-buttons .lt-btn')).map((b) => b.textContent.trim()),
			ytHidden: window.__gone(document.querySelector('ytlr-overlay-section-renderer')),
		}));
		check('"Confirm you\'re not a bot" shown in Loltube\'s style', q.screen && /not a bot/.test(q.title || '') && q.code === 'KPT-TZL-CRGF' && q.qr && q.ytHidden, JSON.stringify(q));
		await shot(page, '19-not-a-bot');
		await key(page, 'Enter'); // "Sign in with your phone" (the mock lets the video play then)
		await wait(page, 2600);
		const p2 = await page.evaluate(() => ({ screen: !!document.querySelector('.lt-screen.lt-visible'), started: !!document.querySelector('.lt-player.lt-pl-started') }));
		check('answered: the video plays in Loltube’s player', !p2.screen && p2.started, JSON.stringify(p2));
		// Menus
		await key(page, 'ArrowDown');
		await wait(page, 300);
		await page.evaluate(() => document.querySelector('.lt-pl-btn[data-role="quality"]').click());
		await wait(page, 400);
		const qd = await page.evaluate(() => Array.from(document.querySelectorAll('.lt-dialog .lt-item-label')).map((e) => e.textContent));
		check('quality menu lists YouTube’s qualities', qd.indexOf('1080p') >= 0 && qd.indexOf('720p') >= 0, JSON.stringify(qd));
		await shot(page, '20-player-quality');
		await key(page, 'Escape');
		await wait(page, 300);
		// The end: "Up next" with a countdown.
		await page.evaluate(() => (document.querySelector('#mock-player video').currentTime = 298.5));
		await wait(page, 2500);
		const end = await page.evaluate(() => ({ end: !!document.querySelector('.lt-pl-end:not(.lt-hidden)'), head: (document.querySelector('.lt-pl-end-head') || {}).textContent, count: (document.querySelector('.lt-pl-end-count') || {}).textContent }));
		check('end of the video: "Up next" with a countdown', end.end && end.head === 'Up next' && /Starts in/.test(end.count || ''), JSON.stringify(end));
		await shot(page, '21-up-next');
		await key(page, 'Escape');
		await wait(page, 900);
		check('Back on the end screen returns to Home', await page.evaluate(() => !!document.querySelector('.lt-app.lt-visible')));
		// Search (green button): the TV's own keyboard, suggestions while typing, results on the right.
		await page.evaluate(() => (window.__mockBlocked = false)); // videos play straight away from here on
		await key(page, 'F2');
		await wait(page, 500);
		const s0 = await page.evaluate(() => ({ open: !!document.querySelector('.lt-search.lt-in'), typing: document.activeElement === document.querySelector('.lt-sq-input') }));
		check('green opens Loltube search, ready to type', s0.open && s0.typing, JSON.stringify(s0));
		await page.keyboard.type('spa');
		await wait(page, 400);
		const sug = await page.evaluate(() => Array.from(document.querySelectorAll('.lt-ssug-item')).map((e) => e.textContent));
		check('suggestions while typing', sug.indexOf('spa documentary') >= 0, JSON.stringify(sug));
		await page.keyboard.type('ce');
		await wait(page, 1300);
		const res = await page.evaluate(() => ({
			query: document.querySelector('.lt-sq-input').value,
			head: (document.querySelector('.lt-sres-head') || {}).textContent,
			cards: document.querySelectorAll('.lt-scard').length,
		}));
		check('results show up while typing', res.query === 'space' && res.head === 'Results for “space”' && res.cards >= 5, JSON.stringify(res));
		await shot(page, '22-search');
		await key(page, 'Enter'); // the keyboard's "Search": to the results
		await wait(page, 300);
		check('Search on the keyboard goes to the results', await page.evaluate(() => !!document.querySelector('.lt-scard.lt-focus') && document.activeElement !== document.querySelector('.lt-sq-input')));
		await key(page, 'Enter');
		await wait(page, 1500);
		check('a result plays in Loltube’s player', await page.evaluate(() => !!document.querySelector('.lt-player.lt-visible') && !document.querySelector('.lt-search')));
		await key(page, 'Escape'); // controls
		await wait(page, 300);
		await key(page, 'Escape'); // leave the player
		await wait(page, 900);
		const back = await page.evaluate(() => ({ open: !!document.querySelector('.lt-search.lt-in'), query: (document.querySelector('.lt-sq-input') || {}).value, focus: !!document.querySelector('.lt-scard.lt-focus') }));
		check('Back from the video returns to the same search', back.open && back.query === 'space' && back.focus, JSON.stringify(back));
		await key(page, 'Escape');
		await wait(page, 400);
		check('Back closes search', await page.evaluate(() => !document.querySelector('.lt-search') && !!document.querySelector('.lt-app.lt-visible')));
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}

	// ── 9. Rows on Home: keep only the ones you pick, Refresh at the end of a row ──
	console.log('Rows on Home');
	{
		const { page, context, errors } = await newPage(browser, { scale: SHOT_SCALE });
		await wait(page, 2400);
		const rowTitles = () => page.evaluate(() => Array.from(document.querySelectorAll('.lt-row-title span:first-child')).map((e) => e.textContent));
		const titles = await rowTitles();
		await page.evaluate(() => window.__loltube.app.ctl.chooseRows());
		await wait(page, 300);
		await shot(page, '24-rows-on-home');
		const press = (label) =>
			page.evaluate((l) => {
				const it = Array.from(document.querySelectorAll('.lt-dialog .lt-item')).find((e) => e.querySelector('.lt-item-label').textContent === l);
				it.__ltActivate(it);
				return !!it;
			}, label);
		await press('Shorts');
		await key(page, 'Escape');
		await wait(page, 500);
		const kept = await rowTitles();
		check('Home keeps only the sections picked (Newest uploads, Recommended)', kept.join('|') === 'Newest uploads|Recommended' && titles.join('|') === 'Newest uploads|Recommended|Shorts', kept.join(', ') + ' / ' + titles.join(', '));
		const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('loltube-config')).rowChoice);
		check('the choice is saved', saved && saved.Shorts === false, JSON.stringify(saved));
		await shot(page, '25-home-two-rows');
		// To the end of the first row: the Refresh card.
		await key(page, 'ArrowDown');
		for (let i = 0; i < 40; i++) {
			if (await page.evaluate(() => !!document.querySelector('.lt-card-refresh.lt-focus'))) break;
			await key(page, 'ArrowRight');
			await wait(page, 40);
		}
		await wait(page, 300);
		await shot(page, '26-row-refresh');
		check('a Refresh card ends the row', await page.evaluate(() => !!document.querySelector('.lt-card-refresh.lt-focus')));
		const before = await page.evaluate(() => window.__mockLog.filter((l) => l.fetch === '/youtubei/v1/browse' && l.payload && l.payload.browseId === 'default').length);
		await key(page, 'Enter');
		await wait(page, 1200);
		const r = await page.evaluate(() => {
			const f = document.querySelector('.lt-app .lt-focus');
			const row = f && f.closest('.lt-row');
			return {
				fetched: window.__mockLog.filter((l) => l.fetch === '/youtubei/v1/browse' && l.payload && l.payload.browseId === 'default').length,
				index: f && f.getAttribute('data-index'),
				row: row && row.querySelector('.lt-row-title span').textContent,
			};
		});
		check('Refresh gets new videos and starts the row again', r.fetched === before + 1 && r.index === '0' && r.row === titles[0], JSON.stringify(r));
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}

	// ── 10. Resolution chosen in Settings, and forced ──
	console.log('Resolution');
	{
		const { page, context, errors } = await newPage(browser, { config: { preferredQuality: '720', forceQuality: true, playV: 2 } });
		await wait(page, 2400);
		await key(page, 'ArrowDown');
		await wait(page, 300);
		await key(page, 'Enter');
		await wait(page, 2500);
		const q1 = await page.evaluate(() => document.getElementById('mock-player').getPlaybackQuality());
		check('the video plays at the chosen resolution', q1 === 'hd720', q1);
		await page.evaluate(() => document.getElementById('mock-player').setPlaybackQualityRange('large')); // YouTube steps down
		await wait(page, 4500);
		const q2 = await page.evaluate(() => document.getElementById('mock-player').getPlaybackQuality());
		check('forced: Loltube puts it back when YouTube lowers it', q2 === 'hd720', q2);
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}
	{
		// The default: the highest resolution the TV plays, and kept there.
		const { page, context, errors } = await newPage(browser, {});
		await wait(page, 2400);
		await key(page, 'ArrowDown');
		await wait(page, 300);
		await key(page, 'Enter');
		await wait(page, 2500);
		const q = await page.evaluate(() => document.getElementById('mock-player').getPlaybackQuality());
		check('"Highest available" (the default) plays the best the video has', q === 'hd1080', q);
		await page.evaluate(() => document.getElementById('mock-player').setPlaybackQualityRange('hd720')); // YouTube steps down
		await wait(page, 4500);
		const q2 = await page.evaluate(() => document.getElementById('mock-player').getPlaybackQuality());
		check('and keeps it there', q2 === 'hd1080', q2);
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}

	// ── 11. A card that stays selected plays a preview; OK carries on with sound ──
	console.log('Previews');
	{
		const { page, context, errors } = await newPage(browser, { scale: SHOT_SCALE, config: { previewDelay: 2, previewOpen: 5 } });
		await wait(page, 2400);
		await key(page, 'ArrowDown');
		await key(page, 'ArrowRight');
		await wait(page, 3600);
		const p = await page.evaluate(() => {
			const v = document.querySelector('#mock-player video');
			let root = v;
			while (root && root.parentElement && root.parentElement !== document.body) root = root.parentElement;
			const box = document.querySelector('.lt-pvbox-frame');
			const br = box && box.getBoundingClientRect();
			const vr = v && v.getBoundingClientRect();
			const card = document.querySelector('.lt-app .lt-focus').getBoundingClientRect();
			return {
				box: !!box,
				playing: !!(v && !v.paused),
				muted: !!(v && v.muted),
				hash: location.hash,
				inBox: !!(br && vr && vr.left >= br.left - 2 && vr.right <= br.right + 2 && vr.top >= br.top - 2 && vr.bottom <= br.bottom + 2 && vr.width > br.width * 0.9),
				above: root && Number(getComputedStyle(root).zIndex) > 2147483000,
				cardFree: !!(br && (br.top >= card.bottom - 1 || br.bottom <= card.top + 1)),
				homeOpaque: getComputedStyle(document.querySelector('.lt-app')).backgroundColor !== 'rgba(0, 0, 0, 0)',
			};
		});
		check('a card that stays selected plays a preview with sound in a box next to it', p.box && p.playing && !p.muted && p.inBox && p.above && p.cardFree && p.homeOpaque && /watch/.test(p.hash), JSON.stringify(p));
		await shot(page, '27-preview');
		const resolves = await page.evaluate(() => window.__mockLog.filter((l) => l.resolve && l.resolve.watchEndpoint).length);
		const t0 = await page.evaluate(() => document.querySelector('#mock-player video').currentTime);
		await wait(page, 5600);
		const q = await page.evaluate(() => {
			const v = document.querySelector('#mock-player video');
			let root = v;
			while (root && root.parentElement && root.parentElement !== document.body) root = root.parentElement;
			return { player: !!document.querySelector('.lt-player.lt-visible'), box: !!document.querySelector('.lt-pvbox'), muted: v.muted, t: v.currentTime, resolves: window.__mockLog.filter((l) => l.resolve && l.resolve.watchEndpoint).length, scaled: /scale/.test(root.style.transform || '') };
		});
		check('after a while the preview opens in the player, from the same spot, with sound', q.player && !q.box && !q.muted && !q.scaled && q.t >= t0 && q.resolves === resolves, JSON.stringify(q) + ' t0=' + t0);
		await key(page, 'Escape');
		await wait(page, 300);
		await key(page, 'Escape');
		await wait(page, 700);
		await key(page, 'ArrowUp'); // the banner
		await key(page, 'ArrowUp'); // the menu: previews stop
		await wait(page, 2600);
		check('no preview while the menu is selected', await page.evaluate(() => !document.querySelector('.lt-previewing') && !document.querySelector('.lt-pvbox')));
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}

	// ── 11b. A preview keeps playing while you move along its row; Down + OK: full screen; Up stops it ──
	console.log('Previews while browsing');
	{
		const { page, context, errors } = await newPage(browser, { scale: SHOT_SCALE, config: { previewDelay: 2 } });
		await wait(page, 2400);
		await key(page, 'ArrowDown'); // Newest uploads
		await key(page, 'ArrowRight');
		await wait(page, 3600);
		const state = () => page.evaluate(() => {
			const v = document.querySelector('#mock-player video');
			const f = document.querySelector('#loltube-stage .lt-focus');
			return {
				box: !!document.querySelector('.lt-pvbox'),
				previewing: document.documentElement.classList.contains('lt-previewing'),
				playing: !!(v && !v.paused),
				hash: location.hash,
				hint: (document.querySelector('.lt-pvbox-left') || {}).textContent || '',
				onBox: !!(f && f.classList.contains('lt-pvbox')),
				index: f ? Number(f.getAttribute('data-index')) : null,
				player: !!document.querySelector('.lt-player.lt-visible'),
				muted: !!(v && v.muted),
				t: v ? v.currentTime : 0,
				resolves: window.__mockLog.filter((l) => l.resolve && l.resolve.watchEndpoint).length,
			};
		});
		const s0 = await state();
		check('the preview starts in its box after the preview time', s0.box && s0.playing && /watch/.test(s0.hash), JSON.stringify(s0));
		await key(page, 'ArrowRight');
		await wait(page, 150);
		await key(page, 'ArrowRight');
		await wait(page, 2800); // longer than the preview time on another card
		const s1 = await state();
		check('it keeps playing while you move along its row, and nothing new starts', s1.box && s1.playing && s1.hash === s0.hash && s1.index === 3 && s1.resolves === s0.resolves, JSON.stringify({ s0, s1 }));
		check('no countdown: the box says Down, OK opens it and Up stops it', /Down, OK: full screen/.test(s1.hint) && /Up: stop/.test(s1.hint), s1.hint);
		await key(page, 'ArrowDown');
		await wait(page, 300);
		const s2 = await state();
		check('Down from its row selects the preview box (it keeps playing)', s2.onBox && s2.playing && s2.box, JSON.stringify(s2));
		await shot(page, '27b-preview-selected');
		await key(page, 'ArrowUp');
		await wait(page, 200);
		const s3 = await state();
		check('Up from the box goes back to the row, still playing', !s3.onBox && s3.index === 3 && s3.playing && s3.box, JSON.stringify(s3));
		await key(page, 'ArrowDown');
		await wait(page, 200);
		await key(page, 'Enter');
		await wait(page, 900);
		const s4 = await state();
		check('OK on the box: full screen, carrying on from the preview with sound', s4.player && !s4.box && !s4.muted && s4.t >= s1.t && s4.resolves === s0.resolves, JSON.stringify(s4));
		await key(page, 'Escape');
		await wait(page, 300);
		await key(page, 'Escape');
		await wait(page, 1200);
		// Back on Home: a new preview, then Up stops it.
		await wait(page, 3000);
		const s5 = await state();
		await key(page, 'ArrowUp');
		await wait(page, 600);
		const s6 = await state();
		check('Up from its row stops the preview', s5.box && s5.playing && !s6.box && !s6.previewing, JSON.stringify({ s5, s6 }));
		await key(page, 'ArrowDown');
		await wait(page, 3600);
		const s7 = await state();
		await key(page, 'Escape');
		await wait(page, 600);
		const s8 = await state();
		check('Back stops a preview too, and stays on the card', s7.box && !s8.box && !s8.previewing && s8.index !== null, JSON.stringify({ s7, s8 }));
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}

	// ── 11c. Holding Right while a row is still loading more: the focus waits on the last card ──
	console.log('Holding Right at the end of a row');
	{
		const { page, context, errors } = await newPage(browser, { scale: SHOT_SCALE, config: { previews: false } });
		await wait(page, 2400);
		await key(page, 'ArrowDown');
		await key(page, 'ArrowDown'); // Recommended
		await wait(page, 300);
		const where = () => page.evaluate(() => {
			const f = document.querySelector('#loltube-stage .lt-focus');
			const row = f && f.closest('.lt-row');
			const wrap = row && row.querySelector('.lt-track-wrap').getBoundingClientRect();
			const r = f && f.getBoundingClientRect();
			return {
				title: row ? row.querySelector('.lt-row-title span').textContent : null,
				index: f ? Number(f.getAttribute('data-index')) : null,
				refresh: !!(f && f.classList.contains('lt-card-refresh')),
				cards: row ? row.querySelectorAll('.lt-card.lt-f:not(.lt-card-refresh)').length : 0,
				onScreen: !!(r && wrap && r.left >= wrap.left - 2 && r.right <= wrap.right + 2),
			};
		});
		const w0 = await where();
		await page.evaluate(() => {
			window.__mockContDelay = 3000;
		});
		for (let i = 0; i < w0.cards + 6; i++) {
			await key(page, 'ArrowRight');
			await wait(page, 30);
		}
		const w1 = await where();
		check('holding Right past what has loaded: the focus waits on the last card (not Refresh, not elsewhere)', w0.title === 'Recommended' && w1.title === 'Recommended' && w1.index === w0.cards - 1 && !w1.refresh && w1.onScreen, JSON.stringify({ w0, w1 }));
		await wait(page, 3200);
		await key(page, 'ArrowRight');
		await wait(page, 300);
		const w2 = await where();
		check('once the new videos are there, Right goes on to them, on screen', w2.title === 'Recommended' && w2.index === w0.cards && w2.cards > w0.cards && !w2.refresh && w2.onScreen, JSON.stringify(w2));
		await shot(page, '36-hold-right');
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}

	// ── 11d. Newest uploads: first on Home (even if it was switched off before), and a page in the menu ──
	console.log('Newest uploads');
	{
		const { page, context, errors } = await newPage(browser, {
			scale: SHOT_SCALE,
			config: { previews: false, previewDelay: 3, previewOpen: 15, rowChoice: { 'Recently uploaded': false }, rowOrder: ['Recommended', 'Recently uploaded'], menu: [{ id: 'settings' }, { id: 'search' }, { id: 'home' }, { id: 'subs' }, { id: 'library' }] },
		});
		await wait(page, 2400);
		const h0 = await page.evaluate(() => ({
			rows: Array.from(document.querySelectorAll('.lt-app .lt-row-title span:first-child')).map((e) => e.textContent),
			menu: Array.from(document.querySelectorAll('.lt-nav-item')).map((e) => e.getAttribute('data-id')),
		}));
		check('Newest uploads is back on Home, first, for people who had switched “Recently uploaded” off or moved it', h0.rows[0] === 'Newest uploads' && h0.rows[1] === 'Recommended', JSON.stringify(h0.rows));
		check('the menu gets Newest uploads right after Subscriptions (a saved menu too)', h0.menu.join(',').indexOf('home,subs,newest,library') >= 0, h0.menu.join(','));
		await key(page, 'ArrowUp'); // the menu (Home)
		await wait(page, 200);
		await key(page, 'ArrowRight');
		await key(page, 'ArrowRight');
		await key(page, 'Enter');
		await wait(page, 1400);
		const n = await page.evaluate(() => ({
			head: (document.querySelector('.lt-pagehead') || {}).textContent,
			rows: document.querySelectorAll('.lt-app .lt-row').length,
			titled: Array.from(document.querySelectorAll('.lt-app .lt-row-title span:first-child')).map((e) => e.textContent).filter(Boolean),
			cards: document.querySelectorAll('.lt-app .lt-card.lt-f:not(.lt-card-refresh)').length,
			channels: document.querySelectorAll('.lt-app .lt-card-channel').length,
			grid: document.querySelectorAll('.lt-app .lt-row-grid').length,
		}));
		check('Newest uploads page: one grid of the videos from your subscriptions, no channels row', n.head === 'Newest uploads' && n.cards >= 14 && n.channels === 0 && n.grid >= 2 && n.titled.length === 0, JSON.stringify(n));
		await key(page, 'ArrowDown');
		await wait(page, 300);
		await shot(page, '37-newest-uploads');
		const cfg = await page.evaluate(() => {
			const c = JSON.parse(localStorage.getItem('loltube-config') || '{}');
			return { delay: c.previewDelay, open: c.previewOpen, v: c.homeV };
		});
		check('previews now start after 5 s and stay previews (old defaults changed once)', cfg.delay === 5 && cfg.open === 0 && cfg.v === 1, JSON.stringify(cfg));
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}

	// ── 12. TVs cut the edges off: Loltube keeps clear of them ──
	console.log('Screen edges');
	{
		const native = { appVersion: 'test', tv: true, touch: false, car: false, screenInches: 0, viewport: 'device', prefs: {} };
		const plain = await newPage(browser, { native });
		await wait(plain.page, 2000);
		const edge0 = await plain.page.evaluate(() => getComputedStyle(document.getElementById('loltube-stage')).getPropertyValue('--safe-y').trim());
		check('on a TV, Loltube uses the whole screen unless you ask for edges', edge0 === '0px' || edge0 === '0', edge0);
		await plain.context.close();
		const { page, context, errors } = await newPage(browser, { native, scale: SHOT_SCALE, config: { screenEdges: 6 } });
		await wait(page, 2200);
		await key(page, 'F1');
		await wait(page, 400);
		for (let i = 0; i < 16; i++) await key(page, 'ArrowDown');
		await wait(page, 300);
		const e = await page.evaluate(() => {
			const f = document.querySelector('.lt-settings .lt-focus');
			const r = f.getBoundingClientRect();
			const nav = document.querySelector('.lt-set-head').getBoundingClientRect();
			return { text: f.textContent, bottom: Math.round(r.bottom), limit: Math.round(innerHeight * 0.94), head: Math.round(nav.top) };
		});
		check('with Screen edges set, the last Settings section stays clear of the bottom edge', /Updates/.test(e.text) && e.bottom <= e.limit && e.head >= Math.round(1080 * 0.05), JSON.stringify(e));
		await shot(page, '28-settings-tv-edges');
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}

	// ── 13. Loltube's own rows on Home: New uploads (and Watch later, Recently watched) ──
	console.log('Sections on Home');
	{
		const { page, context, errors } = await newPage(browser, { scale: SHOT_SCALE });
		await wait(page, 2400);
		const rowTitles = () => page.evaluate(() => Array.from(document.querySelectorAll('.lt-app .lt-row-title span:first-child')).map((e) => e.textContent));
		const t1 = await rowTitles();
		const firstRow = await page.evaluate(() => Array.from(document.querySelectorAll('.lt-app .lt-row[data-row] .lt-card:not(.lt-card-refresh)')).filter((c) => c.closest('.lt-row') === document.querySelector('.lt-app .lt-row[data-row]')).length);
		check('Home starts with “Newest uploads” from your subscriptions', t1[0] === 'Newest uploads' && firstRow >= 10, JSON.stringify({ t1, firstRow }));
		await page.evaluate(() => window.__loltube.app.ctl.chooseRows());
		await wait(page, 300);
		const labels = await page.evaluate(() => Array.from(document.querySelectorAll('.lt-dialog .lt-item-label')).map((e) => e.textContent));
		check('the row chooser offers Loltube’s sections', ['Newest uploads', 'Recommended', 'Shorts', 'Live', 'Watch later', 'Recently watched', 'YouTube’s own rows too'].every((l) => labels.indexOf(l) >= 0), JSON.stringify(labels));
		const press = (label) =>
			page.evaluate((l) => {
				const it = Array.from(document.querySelectorAll('.lt-dialog .lt-item')).find((e) => e.querySelector('.lt-item-label').textContent === l);
				it.__ltActivate(it);
			}, label);
		await press('Watch later');
		await press('Newest uploads');
		await press('YouTube’s own rows too');
		await key(page, 'Escape');
		await wait(page, 1500);
		const t2 = await rowTitles();
		check('sections switched on and off follow on Home, YouTube’s rows after them', t2.slice(0, 3).join('|') === 'Recommended|Shorts|Watch later' && t2.indexOf('Newest uploads') < 0 && t2.indexOf('Continue watching') > 2, JSON.stringify(t2));
		await shot(page, '29-home-watch-later');
		// Shorts play in Loltube's normal player (like TizenTube), not YouTube's Shorts screen.
		const short = await page.evaluate(() => {
			const row = Array.from(document.querySelectorAll('.lt-app .lt-row')).find((r) => r.__row && r.__row.title === 'Shorts');
			const card = row && row.querySelector('.lt-card:not(.lt-card-refresh)');
			if (!card) return null;
			card.__ltActivate(card);
			return card.__card.videoId;
		});
		await wait(page, 900);
		const sp = await page.evaluate((id) => ({
			player: !!document.querySelector('.lt-player.lt-visible'),
			watch: window.__mockLog.some((l) => l.resolve && l.resolve.watchEndpoint && l.resolve.watchEndpoint.videoId === id),
			reel: window.__mockLog.some((l) => l.resolve && l.resolve.reelWatchEndpoint),
			hash: location.hash,
		}), short);
		check('a Short plays in Loltube’s player', !!short && sp.player && sp.watch && !sp.reel, JSON.stringify(Object.assign({ short }, sp)));
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}

	// ── 14. Loltube's own sign-in: YouTube's start screens go by themselves, a code signs in ──
	console.log('Loltube sign-in');
	{
		const { page, context, errors } = await newPage(browser, { loggedOut: true, scale: SHOT_SCALE });
		let polls = 0;
		let auth = null;
		await context.route('https://www.youtube.com/o/oauth2/**', (route) => {
			const u = route.request().url();
			if (/device\/code/.test(u)) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ device_code: 'dev123', user_code: 'LOL-TUBE-42', expires_in: 1800, interval: 1, verification_url: 'https://www.youtube.com/activate' }) });
			if (/token/.test(u)) {
				polls++;
				return route.fulfill({ contentType: 'application/json', body: JSON.stringify(polls < 2 ? { error: 'authorization_pending' } : { access_token: 'tok-abc', refresh_token: 'ref-xyz', expires_in: 3600 }) });
			}
			return route.fulfill({ status: 200, body: '' });
		});
		await context.route('https://www.youtube.com/youtubei/v1/ping**', (route) => {
			auth = route.request().headers().authorization || null;
			route.fulfill({ contentType: 'application/json', body: '{}' });
		});
		await wait(page, 4200);
		const s1 = await page.evaluate(() => ({
			screen: !!document.querySelector('.lt-screen.lt-visible'),
			selector: !!document.querySelector('ytlr-account-selector'),
			pressed: window.__mockLog.filter((l) => l.pressed).map((l) => l.pressed + '/' + l.via),
			rows: Array.from(document.querySelectorAll('.lt-app .lt-row-title span:first-child')).map((e) => e.textContent),
			signInCard: !!document.querySelector('.lt-card-signin'),
		}));
		check('YouTube’s “Who’s watching” goes by itself (no YouTube login screens)', !s1.screen && !s1.selector && s1.pressed.indexOf('Watch as guest/key') >= 0, JSON.stringify(s1));
		check('signed out: “Newest uploads” offers to sign in', s1.rows[0] === 'Newest uploads' && s1.signInCard, JSON.stringify(s1));
		await page.evaluate(() => window.__loltube.app.ctl.signIn());
		await wait(page, 900);
		const s2 = await page.evaluate(() => ({
			dialog: !!document.querySelector('.lt-si-dialog'),
			code: (document.querySelector('.lt-si-code') || {}).textContent,
			qr: !!document.querySelector('.lt-si-qr svg path'),
		}));
		check('Loltube’s sign-in: a code and a QR code', s2.dialog && s2.code === 'LOL-TUBE-42' && s2.qr, JSON.stringify(s2));
		await shot(page, '30-loltube-sign-in');
		await wait(page, 5200);
		const s3 = await page.evaluate(() => ({
			dialog: !!document.querySelector('.lt-si-dialog'),
			stored: JSON.parse(localStorage.getItem('loltube-auth') || 'null'),
			avatar: !!document.querySelector('.lt-nav-avatar.lt-signed-in img'),
			signInCard: !!document.querySelector('.lt-card-signin'),
			recent: document.querySelectorAll('.lt-app .lt-row[data-row="0"] .lt-card:not(.lt-card-refresh)').length,
		}));
		check('approved on the phone: signed in, with the account picture in the menu', !s3.dialog && s3.stored && s3.stored.access === 'tok-abc' && s3.stored.account && s3.stored.account.name === 'Ermin Test' && s3.avatar, JSON.stringify(s3));
		check('signed in: “Newest uploads” shows the subscriptions', !s3.signInCard && s3.recent >= 10, JSON.stringify(s3));
		await page.evaluate(() => fetch('/youtubei/v1/ping?key=x', { method: 'POST', body: '{}' }).catch(() => null));
		await page.evaluate(() => {
			const x = new XMLHttpRequest();
			x.open('POST', '/youtubei/v1/ping?xhr=1');
			x.send('{}');
		});
		await wait(page, 600);
		check('YouTube’s requests carry Loltube’s sign-in', auth === 'Bearer tok-abc', String(auth));
		await shot(page, '31-signed-in-home');
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}

	// ── 14a. YouTube's welcome screen ("Sign in with Google", only "More options"): Loltube goes past it by itself ──
	console.log('YouTube’s welcome screen');
	{
		const { page, context, errors } = await newPage(browser, { loggedOut: true, welcome: true });
		await wait(page, 9000);
		const w = await page.evaluate(() => ({
			welcome: !!document.querySelector('ytlr-welcome'),
			pressed: window.__mockLog.filter((l) => l.pressed).map((l) => l.pressed + '/' + l.via),
			screen: !!document.querySelector('.lt-screen.lt-visible'),
			rows: Array.from(document.querySelectorAll('.lt-app .lt-row-title span:first-child')).map((e) => e.textContent),
			signInCard: !!document.querySelector('.lt-card-signin'),
		}));
		check('“More options”, then “Watch as guest”, by itself', !w.welcome && w.pressed.indexOf('More options/key') >= 0 && w.pressed.indexOf('Watch as guest/key') >= 0, JSON.stringify(w));
		check('no YouTube sign-in screen left; Loltube’s own sign-in is offered on Home', !w.screen && w.signInCard, JSON.stringify(w));
		await shot(page, '29-welcome-passed');
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}

	// ── 14b. The sign-in and settings stay when the page's storage is lost (TV killed the app, YouTube cleared it) ──
	console.log('Sign-in kept by the app');
	{
		// A stand-in for the Android app's own storage (SharedPreferences): kept across page loads, apart from localStorage.
		const pre = () => {
			const S = JSON.parse(sessionStorage.getItem('__kept') || '{}');
			window.LoltubeAndroid = {
				kept: (k) => (k in S ? S[k] : null),
				keep: (k, v) => {
					if (v == null) delete S[k];
					else S[k] = v;
					sessionStorage.setItem('__kept', JSON.stringify(S));
				},
			};
		};
		const { page, context, errors } = await newPage(browser, { loggedOut: true, pre });
		await context.route('https://www.youtube.com/o/oauth2/**', (route) =>
			route.fulfill({ contentType: 'application/json', body: JSON.stringify(/token/.test(route.request().url()) ? { access_token: 'tok-renewed', expires_in: 3600 } : {}) })
		);
		// Signed in earlier, then the page's storage was wiped: only the app's copy is left.
		await page.evaluate(() => {
			sessionStorage.setItem('__kept', JSON.stringify({
				'loltube-auth': JSON.stringify({ access: 'tok-old', refresh: 'ref-kept', expires: 1, account: { name: 'Ermin Test', handle: '@ermin', photo: null } }),
				'loltube-config': JSON.stringify({ theme: 'purple' }),
			}));
			localStorage.clear();
		});
		await page.reload();
		await wait(page, 4200);
		const k1 = await page.evaluate(() => ({
			page: JSON.parse(localStorage.getItem('loltube-auth') || 'null'),
			theme: (JSON.parse(localStorage.getItem('loltube-config') || '{}') || {}).theme,
			signInCard: !!document.querySelector('.lt-card-signin'),
		}));
		check('signed in again from the app’s copy after the page lost it', k1.page && k1.page.refresh === 'ref-kept' && !k1.signInCard, JSON.stringify(k1));
		check('settings come back from the app’s copy too', k1.theme === 'purple', JSON.stringify(k1));
		const k2 = await page.evaluate(() => {
			const before = window.__loltube.auth.signedIn();
			window.__loltube.auth.signOut();
			return { before, after: window.__loltube.auth.signedIn(), kept: JSON.parse(sessionStorage.getItem('__kept') || '{}')['loltube-auth'] || null };
		});
		check('signing out also removes the app’s copy', k2.before && !k2.after && k2.kept === null, JSON.stringify(k2));
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}

	// ── 14b1. Smooth playback: only the streams the TV's video chip plays (like Tizen) ──
	console.log('Streams the TV plays');
	{
		const { page, context, errors } = await newPage(browser, {});
		await wait(page, 1500);
		const r = await page.evaluate(() => {
			const f = (codecs, w, hgt, fps) => ({ mimeType: `video/${codecs.startsWith('vp') ? 'webm' : 'mp4'}; codecs="${codecs}"`, width: w, height: hgt, fps });
			const all = [
				f('av01.0.16M.08', 7680, 4320, 30), f('av01.0.12M.08', 3840, 2160, 30), f('av01.0.08M.08', 1920, 1080, 30),
				f('vp09.00.51.08', 3840, 2160, 30), f('vp09.00.51.08', 3840, 2160, 60), f('vp09.00.40.08', 1920, 1080, 60),
				f('avc1.640028', 1920, 1080, 30), f('avc1.4d401f', 1280, 720, 30), { mimeType: 'audio/webm; codecs="opus"' },
			];
			const name = (x) => (x.mimeType.startsWith('audio') ? 'audio' : `${/codecs="([a-z0-9]{4})/.exec(x.mimeType)[1]}-${x.height}p${x.fps}`);
			// A typical 4K Android TV: no AV1 chip, VP9 up to 4K at 30 (1080p at 60), H.264 up to 1080p, 4K screen.
			const tv = { hw: { av01: { h30: 0, h60: 0 }, vp09: { h30: 2160, h60: 1080 }, avc1: { h30: 1080, h60: 1080 }, hev1: { h30: 2160, h60: 2160 } }, screen: 2160 };
			const hd = { hw: tv.hw, screen: 1080 };
			const nothing = { hw: { av01: { h30: 0, h60: 0 }, vp09: { h30: 0, h60: 0 }, avc1: { h30: 0, h60: 0 } }, screen: 2160 };
			const pf = window.__loltube.playableFormats;
			return { tv: pf(all, tv).map(name), hd: pf(all, hd).map(name), none: pf(all, nothing).length, tizen: pf(all, undefined).length };
		});
		check('4K TV without an AV1 chip: no AV1, no 8K, no 4K at 60', r.tv.join() === 'vp09-2160p30,vp09-1080p60,avc1-1080p30,avc1-720p30,audio', r.tv.join());
		check('The screen size doesn\u2019t limit it (a 4K TV may draw its menus at 1080p)', r.hd.join() === r.tv.join(), r.hd.join());
		check('A TV that reports no decoders keeps every stream (never left without a picture)', r.none === 9, r.none);
		check('Samsung (Tizen, no app): every stream, as before', r.tizen === 9, r.tizen);
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}

	// ── 14b2. Settings › Update server (Android app): the Li'Server that Lolflix uses, changed only in the app's dialog ──
	console.log('Update server');
	{
		const pre = () => {
			window.__calls = [];
			window.LoltubeAndroid = {
				call: (id, method, args) => {
					window.__calls.push(method);
					if (method === 'sendReport') window.__report = JSON.parse(args).report;
					const answers = { sendReport: { ok: true, saved: 'loltube-test.json' }, updateServer: { own: '', host: 'server.example:5000', fromLolflix: true }, checkUpdate: { current: 'test', newer: false } };
					setTimeout(() => window.__loltubeBridge.resolve(id, true, JSON.stringify(method in answers ? answers[method] : {})), 5);
				},
			};
		};
		const native = { appVersion: 'test', tv: true, touch: false, car: false, screenInches: 0, viewport: 'device', keys: true, prefs: { autoUpdate: false } };
		const { page, context, errors } = await newPage(browser, { pre, native });
		await wait(page, 2200);
		await key(page, 'F1');
		await wait(page, 400);
		for (let i = 0; i < 16; i++) await key(page, 'ArrowDown');
		await wait(page, 400);
		const hintOf = () => page.evaluate(() => {
			const row = Array.from(document.querySelectorAll('.lt-settings .lt-set-row')).find((r) => /Update server/.test(r.textContent));
			return row ? row.querySelector('.lt-set-hint').textContent : null;
		});
		const h1 = await hintOf();
		check('Settings › Updates & about shows the Li\u2019Server that Lolflix shares', /server\.example:5000, from Lolflix/.test(h1 || ''), h1);
		await page.evaluate(() => {
			const row = Array.from(document.querySelectorAll('.lt-settings .lt-set-row')).find((r) => /Update server/.test(r.textContent));
			row.click();
		});
		await wait(page, 200);
		const calls = await page.evaluate(() => window.__calls.slice());
		check('Update server opens the app\u2019s own dialog (the page can\u2019t set it)', calls.includes('editUpdateServer') && !calls.includes('setUpdateServer'), calls.join(','));
		await page.evaluate(() => window.__loltubeBridge.event('updateServer', JSON.stringify({ own: 'mine.example', host: 'mine.example', fromLolflix: false })));
		await wait(page, 200);
		const h2 = await hintOf();
		check('after saving in the dialog, the row shows your own Li\u2019Server', /Li.Server at mine\.example \u00b7 GitHub as backup/.test(h2 || '') && !/Lolflix/.test(h2 || ''), h2);
		await shot(page, '38-settings-update-server');
		// Send a report: what the TV sees, gathered without errors
		await page.evaluate(() => {
			const row = Array.from(document.querySelectorAll('.lt-settings .lt-set-row')).find((r) => /Send a report/.test(r.textContent));
			row.click();
		});
		for (let i = 0; i < 40 && !(await page.evaluate(() => !!window.__report)); i++) await wait(page, 250);
		const rep = await page.evaluate(() => window.__report && { keys: Object.keys(window.__report), subs: Object.keys(window.__report.subscriptions || {}), scrollers: (window.__report.layout || {}).scrollers, inner: (window.__report.layout || {}).inner });
		check('Send a report gathers sizes, scroll areas, subscriptions both ways, formats and settings', !!rep && ['layout', 'player', 'subscriptions', 'settings', 'native'].every((k) => rep.keys.includes(k)) && rep.subs.includes('straight') && rep.subs.includes('throughThePage') && Array.isArray(rep.scrollers), JSON.stringify(rep).slice(0, 300));
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}

	// ── 14c. Signed in, but YouTube's TV page answers Subscriptions as a guest: Loltube asks YouTube straight ──
	console.log('Subscriptions straight from YouTube');
	for (const variant of ['direct works', 'nothing anywhere']) {
		const pre = `localStorage.setItem('loltube-auth', JSON.stringify({ access: 'tok-direct', refresh: 'ref-direct', expires: Date.now() + 3600000, account: { name: 'Ermin Test', handle: '@ermin', photo: null } })); window.__mockSubsEmpty = true;`;
		const { page, context, errors } = await newPage(browser, { pre, config: { previews: false } });
		let asked = null;
		await context.route('https://www.youtube.com/youtubei/v1/browse**', (route) => {
			const req = route.request();
			asked = { auth: req.headers().authorization || null, body: JSON.parse(req.postData() || '{}') };
			const tile = (i) => ({ tileRenderer: { contentId: 'dir' + i + 'xxxxxxx', contentType: 'TILE_CONTENT_TYPE_VIDEO',
				header: { tileHeaderRenderer: { thumbnail: { thumbnails: [{ url: 'https://i.ytimg.com/vi/dir' + i + '/hqdefault.jpg', width: 480, height: 360 }] } } },
				metadata: { tileMetadataRenderer: { title: { simpleText: 'Straight from YouTube ' + i }, lines: [{ lineRenderer: { items: [{ lineItemRenderer: { text: { simpleText: 'Pixel Kitchen' } } }] } }] } },
				onSelectCommand: { watchEndpoint: { videoId: 'dir' + i + 'xxxxxxx' } } } });
			const ok = variant === 'direct works' && asked.auth === 'Bearer tok-direct';
			route.fulfill({ contentType: 'application/json', body: JSON.stringify(ok
				? { responseContext: { serviceTrackingParams: [{ service: 'GFEEDBACK', params: [{ key: 'logged_in', value: '1' }] }] }, contents: { sectionListRenderer: { contents: [{ shelfRenderer: { title: { simpleText: 'Today' }, content: { horizontalListRenderer: { items: Array.from({ length: 12 }, (_, i) => tile(i)) } } } }] } } }
				: { responseContext: { serviceTrackingParams: [{ service: 'GFEEDBACK', params: [{ key: 'logged_in', value: '0' }] }] }, contents: { sectionListRenderer: { contents: [] } } }) });
		});
		await wait(page, 4500);
		const s = await page.evaluate(() => {
			const row = Array.from(document.querySelectorAll('.lt-app .lt-row')).find((r) => /Newest uploads/.test((r.querySelector('.lt-row-title') || {}).textContent || ''));
			return {
				row: !!row,
				cards: row ? row.querySelectorAll('.lt-card:not(.lt-card-refresh)').length : 0,
				first: row ? ((row.querySelector('.lt-card:not(.lt-card-refresh) .lt-card-title, .lt-card:not(.lt-card-refresh)') || {}).textContent || '').slice(0, 40) : '',
				problem: row ? ((row.querySelector('.lt-card-problem') || {}).textContent || '') : '',
			};
		});
		if (variant === 'direct works') {
			check('signed in, the TV page answers as a guest: Newest uploads comes straight from YouTube', s.row && s.cards >= 10 && /Straight from YouTube/.test(s.first), JSON.stringify(s));
			check('that request carries Loltube’s sign-in, without the page’s cookies', asked && asked.auth === 'Bearer tok-direct' && asked.body.browseId === 'FEsubscriptions', JSON.stringify(asked));
		} else {
			check('nothing anywhere: the row stays and says why (no silent empty Home)', s.row && s.cards === 0 && /Couldn.t load/.test(s.problem) && /signed out/.test(s.problem), JSON.stringify(s));
			await shot(page, '32-subscriptions-problem');
		}
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}

	// ── 15. The player: channel, subscribe + bell, likes, Watch later, description, comments, subtitles, buttons ──
	console.log('Player: YouTube things');
	{
		const { page, context, errors } = await newPage(browser, { scale: SHOT_SCALE, config: { previews: false } });
		let tlang = null;
		await context.route('https://www.youtube.com/api/timedtext**', (route) => {
			const u = new URL(route.request().url());
			tlang = u.searchParams.get('tlang');
			const text = tlang === 'sv' ? 'Hej från fjordarna' : 'Hello from the fjords';
			route.fulfill({ contentType: 'application/json', body: JSON.stringify({ events: [{ tStartMs: 0, dDurationMs: 600000, segs: [{ utf8: text }] }] }) });
		});
		await wait(page, 2400);
		await key(page, 'ArrowDown');
		await wait(page, 300);
		const vid = await page.evaluate(() => document.querySelector('.lt-app .lt-focus').__card.videoId);
		// YouTube's own player answer for this video (the JSON hook keeps it), with subtitles.
		await page.evaluate((id) => {
			JSON.parse(JSON.stringify({ playabilityStatus: { status: 'OK' }, videoDetails: { videoId: id, title: 'Mock', author: 'Pixel Kitchen', channelId: 'UCpixelkitchen', shortDescription: 'From the player answer', viewCount: '1234567' }, captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ baseUrl: 'https://www.youtube.com/api/timedtext?v=' + id + '&lang=en', name: { simpleText: 'English' }, languageCode: 'en', isTranslatable: true }], translationLanguages: [{ languageCode: 'sv', languageName: { simpleText: 'Swedish' } }, { languageCode: 'de', languageName: { simpleText: 'German' } }] } } }));
		}, vid);
		await key(page, 'Enter');
		await wait(page, 2200);
		await key(page, 'ArrowDown'); // controls
		await wait(page, 500);
		const b = await page.evaluate(() => ({
			roles: Array.from(document.querySelectorAll('.lt-player .lt-pl-buttons [data-role]')).filter((e) => !e.classList.contains('lt-hidden')).map((e) => e.getAttribute('data-role')),
			channel: (document.querySelector('.lt-pl-chip-name') || {}).textContent,
			sub: (document.querySelector('.lt-pl-subscribe') || {}).textContent,
			likes: (document.querySelector('.lt-pl-count') || {}).textContent,
			size: getComputedStyle(document.querySelector('.lt-player')).getPropertyValue('--pl-s').trim(),
		}));
		check('the player has channel, subscribe, like, dislike, comments, description and Watch later', ['channel', 'subscribe', 'like', 'dislike', 'comments', 'description', 'later'].every((r) => b.roles.indexOf(r) >= 0) && b.channel === 'Pixel Kitchen' && b.sub === 'Subscribe' && /4,?321/.test(b.likes), JSON.stringify(b));
		check('the buttons are slim (60%)', b.size === '0.6', b.size);
		await shot(page, '32-player-youtube-buttons');
		const press = (role) =>
			page.evaluate((r) => {
				const el = document.querySelector('.lt-player [data-role="' + r + '"]');
				el.__ltActivate(el);
			}, role);
		await press('like');
		await press('subscribe');
		await press('later');
		await wait(page, 600);
		const s1 = await page.evaluate(() => ({
			calls: window.__mockLog.filter((l) => l.fetch && /like|subscription|edit_playlist/.test(l.fetch)).map((l) => l.fetch + ' ' + JSON.stringify(l.payload)),
			liked: document.querySelector('[data-role="like"]').classList.contains('lt-on'),
			sub: document.querySelector('.lt-pl-subscribe').textContent,
			bell: !document.querySelector('[data-role="bell"]').classList.contains('lt-hidden'),
		}));
		check('like, subscribe and Watch later go to YouTube', s1.liked && s1.sub === 'Subscribed' && s1.bell && s1.calls.some((c) => /like\/like .*"videoId"/.test(c)) && s1.calls.some((c) => /subscription\/subscribe .*UCpixelkitchen/.test(c)) && s1.calls.some((c) => /edit_playlist .*"WL".*ACTION_ADD_VIDEO/.test(c)), JSON.stringify(s1));
		await press('bell');
		await wait(page, 300);
		const bells = await page.evaluate(() => Array.from(document.querySelectorAll('.lt-dialog .lt-item-label')).map((e) => e.textContent));
		check('the bell offers All / Personalized / None', bells.join('|') === 'All|Personalized|None', JSON.stringify(bells));
		await page.evaluate(() => {
			const it = Array.from(document.querySelectorAll('.lt-dialog .lt-item')).find((e) => e.textContent.indexOf('All') >= 0);
			it.__ltActivate(it);
		});
		await wait(page, 400);
		check('picking one tells YouTube', await page.evaluate(() => window.__mockLog.some((l) => l.fetch === '/youtubei/v1/notification/modify_channel_preference' && l.payload.params === 'bell-all')));
		await press('description');
		await wait(page, 400);
		const desc = await page.evaluate(() => (document.querySelector('.lt-pl-panel') || {}).textContent || '');
		check('Description opens beside the video', /calm trip along the fjords/.test(desc) && /1,234,567 views/.test(desc), desc.slice(0, 160));
		await key(page, 'Escape');
		await wait(page, 300);
		await press('comments');
		await wait(page, 1200);
		const cm = await page.evaluate(() => document.querySelectorAll('.lt-pl-panel .lt-pl-cm').length);
		check('Comments load beside the video', cm >= 6, String(cm));
		for (let i = 0; i < 6; i++) await key(page, 'ArrowDown');
		await wait(page, 1200);
		const cm2 = await page.evaluate(() => document.querySelectorAll('.lt-pl-panel .lt-pl-cm').length);
		check('more comments load further down', cm2 >= 12, String(cm2));
		await shot(page, '33-player-comments');
		await key(page, 'Escape');
		await wait(page, 300);
		// Subtitles, translated live into Swedish.
		await press('subs');
		await wait(page, 300);
		await page.evaluate(() => {
			const it = Array.from(document.querySelectorAll('.lt-dialog .lt-item')).find((e) => /Translate/.test(e.textContent));
			it.__ltActivate(it);
		});
		await wait(page, 400);
		await page.evaluate(() => {
			const it = Array.from(document.querySelectorAll('.lt-dialog .lt-item')).find((e) => e.querySelector('.lt-item-label').textContent === 'Svenska');
			it.__ltActivate(it);
		});
		await wait(page, 900);
		const ccs = await page.evaluate(() => ({ text: (document.querySelector('.lt-pl-cc:not(.lt-hidden)') || {}).textContent, own: document.documentElement.classList.contains('lt-own-cc'), saved: JSON.parse(localStorage.getItem('loltube-config')).ccTranslate }));
		check('subtitles translated live (Swedish)', ccs.text === 'Hej från fjordarna' && tlang === 'sv' && ccs.own && ccs.saved === 'sv', JSON.stringify(ccs) + ' tlang=' + tlang);
		await shot(page, '34-player-subtitles');
		// Hold OK on a button: move it and make the buttons bigger, live.
		await page.evaluate(() => {
			const el = document.querySelector('.lt-player [data-role="like"]');
			el.__ltLong(el);
		});
		await wait(page, 300);
		const editing = await page.evaluate(() => !!document.querySelector('.lt-pl-edit'));
		await key(page, 'ArrowRight'); // Move →
		await key(page, 'ArrowDown'); // Size
		await key(page, 'ArrowRight'); // bigger
		await wait(page, 200);
		await shot(page, '35-player-edit-buttons');
		await key(page, 'Escape');
		await wait(page, 300);
		const lay = await page.evaluate(() => {
			const c = JSON.parse(localStorage.getItem('loltube-config'));
			return { right: c.playerLayout && c.playerLayout.right, size: c.playerButtonSize, open: !!document.querySelector('.lt-pl-edit') };
		});
		check('hold OK on a button: move it and resize the buttons live', editing && !lay.open && lay.right && lay.right.indexOf('like') === 1 && lay.size === 70, JSON.stringify(lay));
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}
} finally {
	await browser.close();
}
console.log(failures ? failures + ' check(s) failed' : 'All checks passed');
process.exit(failures ? 1 : 0);
