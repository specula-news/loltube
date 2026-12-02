// Builds the Loltube userscript: userscript/src/main.js → dist/loltube.js (one self-contained file).
// The same file runs inside the Android TV app and as a TizenBrew module on Samsung TVs.
//
//   node userscript/build.mjs            build once
//   node userscript/build.mjs --watch    rebuild on every change
import * as esbuild from 'esbuild';
import { readFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
// GitHub Actions numbers every build; that number is the patch version (1.0.<build>), like the APK.
const build = process.env.GITHUB_RUN_NUMBER || '0';
const version = pkg.version.replace(/\.\d+$/, '.' + build);

const options = {
	entryPoints: [join(root, 'userscript/src/main.js')],
	outfile: join(root, 'dist/loltube.js'),
	bundle: true,
	format: 'iife',
	// Old Samsung TVs (Tizen 4, 2018) run Chromium 56; Android TV WebViews are newer.
	target: ['chrome56'],
	minify: process.argv.includes('--minify'),
	legalComments: 'inline',
	charset: 'utf8',
	loader: { '.css': 'text' },
	define: {
		__LOLTUBE_VERSION__: JSON.stringify(version),
	},
	banner: {
		js: `/*! Loltube ${version} | GPL-3.0-only | https://github.com/specula-news/loltube\n * Ad blocking, SponsorBlock and the YouTube TV hooks build on ideas from TizenTube (GPL-3.0, reisxd) and youtube-webos (MIT). */`,
	},
	logLevel: 'info',
};

mkdirSync(join(root, 'dist'), { recursive: true });

function copyToAndroid() {
	// The Android app bundles the same script as an asset.
	const assets = join(root, 'android/app/src/main/assets');
	mkdirSync(assets, { recursive: true });
	copyFileSync(options.outfile, join(assets, 'loltube.js'));
}

if (process.argv.includes('--watch')) {
	const ctx = await esbuild.context({
		...options,
		plugins: [{ name: 'copy', setup(b) { b.onEnd(() => copyToAndroid()); } }],
	});
	await ctx.watch();
} else {
	await esbuild.build(options);
	copyToAndroid();
	console.log(`Loltube ${version} built`);
}
