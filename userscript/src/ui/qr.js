// A small QR code maker (byte mode, error correction M, versions 1–10: up to ~210 characters),
// enough for the sign-in link. Follows the QR standard (ISO/IEC 18004); the steps mirror
// Project Nayuki's reference generator (MIT).

const ECC_PER_BLOCK = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const BLOCKS = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const FORMAT_M = 0;

function rawModules(ver) {
	let r = (16 * ver + 128) * ver + 64;
	if (ver >= 2) {
		const n = Math.floor(ver / 7) + 2;
		r -= (25 * n - 10) * n - 55;
		if (ver >= 7) r -= 36;
	}
	return r;
}

function dataCodewords(ver) {
	return Math.floor(rawModules(ver) / 8) - ECC_PER_BLOCK[ver] * BLOCKS[ver];
}

function gfMul(x, y) {
	let z = 0;
	for (let i = 7; i >= 0; i--) {
		z = (z << 1) ^ ((z >>> 7) * 0x11d);
		z ^= ((y >>> i) & 1) * x;
	}
	return z & 0xff;
}

function rsDivisor(degree) {
	const result = [];
	for (let i = 0; i < degree - 1; i++) result.push(0);
	result.push(1);
	let root = 1;
	for (let i = 0; i < degree; i++) {
		for (let j = 0; j < result.length; j++) {
			result[j] = gfMul(result[j], root);
			if (j + 1 < result.length) result[j] ^= result[j + 1];
		}
		root = gfMul(root, 0x02);
	}
	return result;
}

function rsRemainder(data, divisor) {
	const result = divisor.map(() => 0);
	for (const b of data) {
		const factor = b ^ result.shift();
		result.push(0);
		divisor.forEach((coef, i) => {
			result[i] ^= gfMul(coef, factor);
		});
	}
	return result;
}

function utf8(text) {
	const out = [];
	const s = unescape(encodeURIComponent(text));
	for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
	return out;
}

/** The modules (true = dark) of a QR code for text, or null when it is too long. */
export function qrMatrix(text) {
	const bytes = utf8(text);
	let ver = 1;
	for (; ver <= 10; ver++) {
		const countBits = ver < 10 ? 8 : 16;
		if (4 + countBits + bytes.length * 8 <= dataCodewords(ver) * 8) break;
	}
	if (ver > 10) return null;
	const size = ver * 4 + 17;

	// Data bits, padded.
	const bits = [];
	const put = (val, len) => {
		for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
	};
	put(4, 4);
	put(bytes.length, ver < 10 ? 8 : 16);
	for (const b of bytes) put(b, 8);
	const capacity = dataCodewords(ver) * 8;
	put(0, Math.min(4, capacity - bits.length));
	put(0, (8 - (bits.length % 8)) % 8);
	for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) put(pad, 8);
	const data = [];
	for (let i = 0; i < bits.length; i += 8) {
		let b = 0;
		for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
		data.push(b);
	}

	// Error correction, split into blocks and interleaved.
	const numBlocks = BLOCKS[ver];
	const eccLen = ECC_PER_BLOCK[ver];
	const raw = Math.floor(rawModules(ver) / 8);
	const numShort = numBlocks - (raw % numBlocks);
	const shortLen = Math.floor(raw / numBlocks);
	const div = rsDivisor(eccLen);
	const blocks = [];
	for (let i = 0, k = 0; i < numBlocks; i++) {
		const dat = data.slice(k, k + shortLen - eccLen + (i < numShort ? 0 : 1));
		k += dat.length;
		const ecc = rsRemainder(dat, div);
		if (i < numShort) dat.push(0);
		blocks.push(dat.concat(ecc));
	}
	const codewords = [];
	for (let i = 0; i < blocks[0].length; i++) {
		for (let j = 0; j < blocks.length; j++) {
			if (i !== shortLen - eccLen || j >= numShort) codewords.push(blocks[j][i]);
		}
	}

	// Function patterns.
	const mods = [];
	const fn = [];
	for (let y = 0; y < size; y++) {
		mods.push(new Array(size).fill(false));
		fn.push(new Array(size).fill(false));
	}
	const set = (x, y, dark) => {
		mods[y][x] = dark;
		fn[y][x] = true;
	};
	for (let i = 0; i < size; i++) {
		set(6, i, i % 2 === 0);
		set(i, 6, i % 2 === 0);
	}
	const finder = (x, y) => {
		for (let dy = -4; dy <= 4; dy++) {
			for (let dx = -4; dx <= 4; dx++) {
				const d = Math.max(Math.abs(dx), Math.abs(dy));
				const xx = x + dx;
				const yy = y + dy;
				if (xx >= 0 && xx < size && yy >= 0 && yy < size) set(xx, yy, d !== 2 && d !== 4);
			}
		}
	};
	finder(3, 3);
	finder(size - 4, 3);
	finder(3, size - 4);
	if (ver > 1) {
		const n = Math.floor(ver / 7) + 2;
		const step = Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2;
		const pos = [6];
		for (let p = size - 7; pos.length < n; p -= step) pos.splice(1, 0, p);
		for (let i = 0; i < n; i++) {
			for (let j = 0; j < n; j++) {
				if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) continue;
				for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(pos[i] + dx, pos[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
			}
		}
	}
	const formatBits = (mask) => {
		const d = (FORMAT_M << 3) | mask;
		let rem = d;
		for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
		const b = ((d << 10) | rem) ^ 0x5412;
		const bit = (i) => ((b >>> i) & 1) !== 0;
		for (let i = 0; i <= 5; i++) set(8, i, bit(i));
		set(8, 7, bit(6));
		set(8, 8, bit(7));
		set(7, 8, bit(8));
		for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
		for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
		for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
		set(8, size - 8, true);
	};
	formatBits(0);
	if (ver >= 7) {
		let rem = ver;
		for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
		const b = (ver << 12) | rem;
		for (let i = 0; i < 18; i++) {
			const dark = ((b >>> i) & 1) !== 0;
			const a = size - 11 + (i % 3);
			const c = Math.floor(i / 3);
			set(a, c, dark);
			set(c, a, dark);
		}
	}

	// Data in the zig-zag.
	let i = 0;
	for (let right = size - 1; right >= 1; right -= 2) {
		if (right === 6) right = 5;
		for (let v = 0; v < size; v++) {
			for (let j = 0; j < 2; j++) {
				const x = right - j;
				const up = ((right + 1) & 2) === 0;
				const y = up ? size - 1 - v : v;
				if (!fn[y][x] && i < codewords.length * 8) {
					mods[y][x] = ((codewords[i >>> 3] >>> (7 - (i & 7))) & 1) !== 0;
					i++;
				}
			}
		}
	}

	// The mask that reads best.
	const MASKS = [
		(x, y) => (x + y) % 2 === 0,
		(x, y) => y % 2 === 0,
		(x) => x % 3 === 0,
		(x, y) => (x + y) % 3 === 0,
		(x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
		(x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
		(x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
		(x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
	];
	const applyMask = (m) => {
		for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && MASKS[m](x, y)) mods[y][x] = !mods[y][x];
	};
	const penalty = () => {
		let p = 0;
		let dark = 0;
		for (let y = 0; y < size; y++) {
			let runX = 1;
			let runY = 1;
			for (let x = 0; x < size; x++) {
				if (mods[y][x]) dark++;
				if (x > 0) {
					if (mods[y][x] === mods[y][x - 1]) runX++;
					else runX = 1;
					if (runX === 5) p += 3;
					else if (runX > 5) p++;
					if (mods[x][y] === mods[x - 1][y]) runY++;
					else runY = 1;
					if (runY === 5) p += 3;
					else if (runY > 5) p++;
				}
				if (x > 0 && y > 0) {
					const c = mods[y][x];
					if (c === mods[y][x - 1] && c === mods[y - 1][x] && c === mods[y - 1][x - 1]) p += 3;
				}
			}
		}
		const total = size * size;
		p += Math.floor(Math.abs(dark * 20 - total * 10) / total) * 10;
		return p;
	};
	let best = 0;
	let bestScore = Infinity;
	for (let m = 0; m < 8; m++) {
		applyMask(m);
		formatBits(m);
		const s = penalty();
		if (s < bestScore) {
			bestScore = s;
			best = m;
		}
		applyMask(m); // undo (XOR)
	}
	applyMask(best);
	formatBits(best);
	return mods;
}

/** An <svg> element with the QR code (dark on light, with the quiet zone around it). */
export function qrSvg(text) {
	const m = qrMatrix(text);
	if (!m) return null;
	const n = m.length;
	const q = 4;
	let d = '';
	for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (m[y][x]) d += 'M' + (x + q) + ' ' + (y + q) + 'h1v1h-1z';
	const ns = 'http://www.w3.org/2000/svg';
	const svg = document.createElementNS(ns, 'svg');
	svg.setAttribute('viewBox', '0 0 ' + (n + 2 * q) + ' ' + (n + 2 * q));
	svg.setAttribute('shape-rendering', 'crispEdges');
	svg.setAttribute('class', 'lt-qr');
	const bg = document.createElementNS(ns, 'rect');
	bg.setAttribute('width', '100%');
	bg.setAttribute('height', '100%');
	bg.setAttribute('fill', '#fff');
	const path = document.createElementNS(ns, 'path');
	path.setAttribute('d', d);
	path.setAttribute('fill', '#000');
	svg.appendChild(bg);
	svg.appendChild(path);
	return svg;
}
