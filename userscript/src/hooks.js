// One hook into JSON.parse (and Response.json) so Loltube sees every answer YouTube's servers send
// before YouTube's own code uses it: that is where ads, Shorts and menu items are removed.
// This must run before YouTube's scripts, so Loltube is injected at document start.

const processors = [];

/** fn(obj) may change obj in place. Keep it cheap: JSON.parse runs very often. */
export function addProcessor(name, fn) {
	processors.push({ name, fn });
}

function run(obj) {
	if (!obj || typeof obj !== 'object') return;
	for (let i = 0; i < processors.length; i++) {
		try {
			processors[i].fn(obj);
		} catch (e) {
			// A failing processor must never break YouTube's own JSON.parse.
			console.warn('[Loltube] ' + processors[i].name + ' failed', e);
		}
	}
}

let installed = false;

export function installHooks() {
	if (installed) return;
	installed = true;

	const origParse = JSON.parse;
	JSON.parse = function parse(text, reviver) {
		const result = origParse.call(this, text, reviver);
		// Small strings (settings, numbers) can't be YouTube answers: skip them quickly.
		if (result && typeof result === 'object' && typeof text === 'string' && text.length > 80) run(result);
		return result;
	};

	if (typeof Response !== 'undefined' && Response.prototype && Response.prototype.json) {
		const origJson = Response.prototype.json;
		Response.prototype.json = function json() {
			return origJson.call(this).then((result) => {
				run(result);
				return result;
			});
		};
	}
}

/** Text of a YouTube text object ({simpleText} / {runs} / {content} / string). */
export function textOf(t) {
	if (!t) return '';
	if (typeof t === 'string') return t;
	if (t.simpleText) return t.simpleText;
	if (t.content) return t.content;
	if (Array.isArray(t.runs)) return t.runs.map((r) => r.text || '').join('');
	return '';
}
