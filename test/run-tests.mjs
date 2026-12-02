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
	const page = await context.newPage();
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
		if (cfg.blocked) window.__mockBlocked = true;
		if (cfg.native) window.__LOLTUBE_NATIVE__ = cfg.native;
	}, { config: opts.config || null, boot: opts.boot || null, wrap: !!opts.wrap, loggedOut: !!opts.loggedOut, blocked: !!opts.blocked, native: opts.native || null });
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
		check('rows rendered', info.rows.length >= 5, info.rows.join(', '));
		check('cards rendered', info.cards > 30, String(info.cards));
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
			ytHidden:
				getComputedStyle(document.getElementById('mock-player')).visibility === 'hidden' &&
				getComputedStyle(document.getElementById('container')).visibility === 'hidden',
			videoShown: getComputedStyle(document.querySelector('#mock-player video')).visibility === 'visible',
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
		// Next element down to "Cards" and make them bigger.
		for (let i = 0; i < 7; i++) await key(page, 'ArrowDown');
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
		const { page, context, errors } = await newPage(browser, { loggedOut: true, scale: SHOT_SCALE });
		await wait(page, 3800);
		const s1 = await page.evaluate(() => ({
			home: !!document.querySelector('.lt-app.lt-visible'),
			screen: !!document.querySelector('.lt-screen.lt-visible'),
			buttons: Array.from(document.querySelectorAll('.lt-screen-buttons .lt-btn')).map((b) => b.textContent.trim()),
			ytHidden: getComputedStyle(document.querySelector('ytlr-account-selector')).visibility === 'hidden',
		}));
		check("signed out: Loltube Home stays, YouTube's own screens stay hidden", s1.home && s1.ytHidden, JSON.stringify(s1));
		check('"Who\'s watching?" shown in Loltube\'s style', s1.screen && s1.buttons.indexOf('Watch as guest') >= 0 && s1.buttons.indexOf('Add account') >= 0, JSON.stringify(s1.buttons));
		await shot(page, '17-whos-watching');
		const guest = s1.buttons.indexOf('Watch as guest');
		for (let i = 0; i < guest; i++) {
			await key(page, 'ArrowRight');
			await wait(page, 120);
		}
		await key(page, 'Enter');
		await wait(page, 2800);
		const s2 = await page.evaluate(() => ({ screen: !!document.querySelector('.lt-screen.lt-visible'), pressed: window.__mockLog.filter((l) => l.pressed).map((l) => l.pressed) }));
		check("Loltube's button presses YouTube's (hidden) button", s2.pressed.indexOf('Watch as guest') >= 0, JSON.stringify(s2.pressed));
		check('the question closes when YouTube moves on', !s2.screen, JSON.stringify(s2));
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
			ytHidden: getComputedStyle(document.querySelector('ytlr-overlay-section-renderer')).visibility === 'hidden',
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
		// Search (green button)
		await key(page, 'F2');
		await wait(page, 400);
		const sd = await page.evaluate(() => (document.querySelector('.lt-dialog-title') || {}).textContent);
		check('green opens Loltube search', sd === 'Search', sd);
		await key(page, 'Enter');
		await page.keyboard.type('space');
		await shot(page, '22-search');
		await key(page, 'Enter');
		await wait(page, 1300);
		const res = await page.evaluate(() => ({ head: (document.querySelector('.lt-pagehead') || {}).textContent, rows: document.querySelectorAll('.lt-row').length, dialog: !!document.querySelector('.lt-dialog') }));
		check('search results as a Loltube page', res.head === '“space”' && res.rows >= 1 && !res.dialog, JSON.stringify(res));
		await shot(page, '23-search-results');
		check('no page errors', errors.length === 0, errors.join(' | '));
		await context.close();
	}
} finally {
	await browser.close();
}
console.log(failures ? failures + ' check(s) failed' : 'All checks passed');
process.exit(failures ? 1 : 0);
