// Tiny DOM helpers. Everything is built with createElement (no innerHTML), which keeps
// YouTube's Trusted Types / content security policy happy.
import lolishIcons from './lolishIcons.js';
import extraIcons from './extraIcons.js';

const ICONS = Object.assign({}, lolishIcons, extraIcons);
const SVG = 'http://www.w3.org/2000/svg';

export function iconNames() {
	return Object.keys(ICONS);
}

export function hasIcon(name) {
	return !!ICONS[name];
}

/** h('div', { class: 'x', onclick: fn }, child, 'text', [more]) */
export function h(tag, attrs) {
	const el = document.createElement(tag);
	if (attrs) {
		for (const k in attrs) {
			const v = attrs[k];
			if (v === null || v === undefined || v === false) continue;
			if (k === 'class') el.className = v;
			else if (k === 'style' && typeof v === 'object') {
				for (const s in v) {
					if (s.indexOf('--') === 0) el.style.setProperty(s, v[s]);
					else el.style[s] = v[s];
				}
			} else if (k === 'text') el.textContent = v;
			else if (k.indexOf('on') === 0 && typeof v === 'function') el.addEventListener(k.slice(2), v);
			else if (k === 'data' && typeof v === 'object') {
				for (const d in v) el.setAttribute('data-' + d, v[d]);
			} else if (v === true) el.setAttribute(k, '');
			else el.setAttribute(k, v);
		}
	}
	for (let i = 2; i < arguments.length; i++) append(el, arguments[i]);
	return el;
}

function append(el, child) {
	if (child === null || child === undefined || child === false) return;
	if (Array.isArray(child)) {
		for (const c of child) append(el, c);
		return;
	}
	if (typeof child === 'string' || typeof child === 'number') {
		el.appendChild(document.createTextNode(String(child)));
		return;
	}
	el.appendChild(child);
}

/** An SVG icon in currentColor. */
export function icon(name, cls) {
	const def = ICONS[name] || ICONS.play;
	const svg = document.createElementNS(SVG, 'svg');
	svg.setAttribute('viewBox', '0 0 ' + def.v[0] + ' ' + def.v[1]);
	svg.setAttribute('class', 'lt-icon' + (cls ? ' ' + cls : ''));
	svg.setAttribute('aria-hidden', 'true');
	for (const p of def.p) {
		const path = document.createElementNS(SVG, 'path');
		path.setAttribute('d', p.d);
		if (p.s) {
			path.setAttribute('fill', 'none');
			path.setAttribute('stroke', 'currentColor');
			path.setAttribute('stroke-width', String(p.s));
			path.setAttribute('stroke-linecap', 'round');
			path.setAttribute('stroke-linejoin', 'round');
		} else {
			path.setAttribute('fill', 'currentColor');
		}
		if (p.a) path.setAttribute('fill-opacity', String(p.a));
		if (p.eo) path.setAttribute('fill-rule', 'evenodd');
		svg.appendChild(path);
	}
	return svg;
}

export function clear(el) {
	while (el && el.firstChild) el.removeChild(el.firstChild);
	return el;
}

export function remove(el) {
	if (el && el.parentNode) el.parentNode.removeChild(el);
}

/** Adds CSS to the page in a way YouTube's content security policy accepts. Returns { update(css) }. */
export function addStyle(css) {
	try {
		if (typeof CSSStyleSheet === 'function' && 'adoptedStyleSheets' in document && CSSStyleSheet.prototype.replaceSync) {
			const sheet = new CSSStyleSheet();
			sheet.replaceSync(css);
			document.adoptedStyleSheets = document.adoptedStyleSheets.concat([sheet]);
			return { update: (c) => sheet.replaceSync(c) };
		}
	} catch (e) {
		/* fall back to a <style> element */
	}
	const style = document.createElement('style');
	const nonced = document.querySelector('style[nonce], script[nonce]');
	if (nonced) style.setAttribute('nonce', nonced.nonce || nonced.getAttribute('nonce') || '');
	style.textContent = css;
	(document.head || document.documentElement).appendChild(style);
	return {
		update: (c) => {
			style.textContent = c;
		},
	};
}

/** Image that quietly swaps to a fallback (or hides) when the first URL fails. */
export function img(src, fallback, cls) {
	const el = h('img', { class: cls || null, alt: '', decoding: 'async' });
	if (fallback && fallback !== src) {
		el.addEventListener('error', function onErr() {
			el.removeEventListener('error', onErr);
			el.src = fallback;
		});
	}
	// maxresdefault exists for most videos; when it doesn't, YouTube sends a 120×90 grey placeholder.
	el.addEventListener('load', () => {
		if (fallback && el.naturalWidth === 120 && el.naturalHeight === 90 && el.src !== fallback) el.src = fallback;
	});
	if (src) el.src = src;
	return el;
}

export function debounce(fn, ms) {
	let t = null;
	return function () {
		const args = arguments;
		clearTimeout(t);
		t = setTimeout(() => fn.apply(null, args), ms);
	};
}
