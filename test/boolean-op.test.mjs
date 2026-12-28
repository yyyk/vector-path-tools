import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { booleanOp } from '../dist/boolean-op.js';
import { evaluate, parameterOf } from '../dist/bezier-points.js';
import { intersect } from '../dist/intersect.js';
import { area, BooleanOpError, bounds, segments, subpaths } from '../dist/index.js';
import { fillAt } from './helpers.mjs';

// ---------- helpers ----------

const M = (x, y) => ({ type: 'moveTo', x, y });
const L = (x, y) => ({ type: 'lineTo', x, y });
const Q = (cx, cy, x, y) => ({ type: 'quadTo', cx, cy, x, y });
const C = (c1x, c1y, c2x, c2y, x, y) => ({ type: 'cubicTo', c1x, c1y, c2x, c2y, x, y });
const Z = { type: 'close' };

/** A closed polygon; clockwise on screen when the points go that way. */
const poly = (...ps) => [M(...ps[0]), ...ps.slice(1).map(p => L(...p)), Z];
const rect = (x, y, w, h) => poly([x, y], [x + w, y], [x + w, y + h], [x, y + h]);
const rectBack = (x, y, w, h) => poly([x, y], [x, y + h], [x + w, y + h], [x + w, y]);
/** A circle of four cubics, clockwise on screen. */
const circle = (cx, cy, r) => {
	const k = r * 0.5522847498;
	return [
		M(cx + r, cy),
		C(cx + r, cy + k, cx + k, cy + r, cx, cy + r),
		C(cx - k, cy + r, cx - r, cy + k, cx - r, cy),
		C(cx - r, cy - k, cx - k, cy - r, cx, cy - r),
		C(cx + k, cy - r, cx + r, cy - k, cx + r, cy),
		Z,
	];
};

function seeded(seed) {
	let s = seed >>> 0;
	return () => {
		s = (s + 0x6d2b79f5) >>> 0;
		let t = s;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const bez = s =>
	s.type === 'line'
		? [s.p0, s.p1]
		: s.type === 'quad'
			? [s.p0, s.p1, s.p2]
			: [s.p0, s.p1, s.p2, s.p3];

/**
 * Checks the design doc's properties: the same fill as `expected` (a
 * function of a point), no overlaps left, closed, simple, wound +1, and only
 * pieces of input segments.
 */
function check(input, output, expected, message = '') {
	const inputBox = bounds(input);
	const size = inputBox
		? Math.hypot(inputBox.maxX - inputBox.minX, inputBox.maxY - inputBox.minY)
		: 1;
	const eps = size * 1e-10; // booleanOp's default tolerance

	// Closed: every contour starts with moveTo, ends with close, exactly where it began.
	for (const contour of subpaths(output)) {
		assert.equal(contour[0].type, 'moveTo', message);
		assert.equal(contour[contour.length - 1].type, 'close', message);
		const last = contour[contour.length - 2];
		assert.ok(
			last.x === contour[0].x && last.y === contour[0].y,
			`${message}: not closed exactly`,
		);
	}

	// No contour is a single point: each reaches further from its start, control
	// points included, than booleanOp joins pieces at (4 × its tolerance).
	for (const contour of subpaths(output)) {
		const { x, y } = contour[0];
		const reach = Math.max(
			...contour.flatMap(c =>
				Object.entries(c)
					.filter(([k]) => k !== 'type')
					.map(([k, v]) => Math.abs(v - (k.endsWith('x') ? x : y))),
			),
		);
		assert.ok(
			reach > 4 * eps,
			`${message}: a contour is a single point (reaches ${reach})`,
		);
	}

	// The same fill, and no overlaps left, at random points away from edges.
	if (inputBox) {
		const random = seeded(1);
		const pad = size * 0.05;
		const d = size * 1e-4; // contains (Skia) differs between a curve and its pieces this close
		for (let i = 0; i < 2000; i++) {
			const x =
				inputBox.minX - pad + random() * (inputBox.maxX - inputBox.minX + 2 * pad);
			const y =
				inputBox.minY - pad + random() * (inputBox.maxY - inputBox.minY + 2 * pad);
			const want = expected(x, y);
			// Near an edge, the answer can go either way.
			if (
				want === null ||
				[
					[d, 0],
					[-d, 0],
					[0, d],
					[0, -d],
				].some(([dx, dy]) => expected(x + dx, y + dy) !== want)
			)
				continue;
			const got = fillAt(output, x, y);
			const gotEvenOdd = fillAt(output, x, y, 'evenodd');
			if (got === null || gotEvenOdd === null) continue;
			assert.equal(got, want, `${message}: fill differs at ${x}, ${y}`);
			assert.equal(gotEvenOdd, want, `${message}: overlap left at ${x}, ${y}`);
		}
	}

	// Simple: output pieces only meet at their ends.
	const outSegs = segments(output).map(bez);
	for (let i = 0; i < outSegs.length; i++)
		for (let j = i + 1; j < outSegs.length; j++)
			for (const h of intersect(outSegs[i], outSegs[j], eps)) {
				assert.equal(h.kind, 'point', `${message}: output pieces overlap`);
				const atEnd = t => t === 0 || t === 1;
				assert.ok(
					atEnd(h.t1) && atEnd(h.t2),
					`${message}: output pieces cross at ${h.t1}, ${h.t2}`,
				);
			}

	// Only split, never approximated: each piece lies on an input segment of its kind.
	// Every subpath counts as closed, so an open one's closing line is an input segment too.
	const inSegs = subpaths(input)
		.flatMap(sp => segments(sp[sp.length - 1].type === 'close' ? sp : [...sp, Z]))
		.map(bez);
	for (const s of outSegs) {
		const onInput = inSegs.some(
			e =>
				e.length === s.length &&
				[0, 0.25, 0.5, 0.75, 1].every(
					t => parameterOf(e, evaluate(s, t), eps * 10) !== null,
				),
		);
		assert.ok(onInput, `${message}: piece not on an input segment of its kind`);
	}
}

const union1 = (path, options) => booleanOp(path, [], 'union', options);
const fillOf =
	(path, fillRule = 'nonzero') =>
	(x, y) =>
		fillAt(path, x, y, fillRule);

// ---------- removing a path's own overlaps ----------

test('H: two stems and a crossbar laid over them, its ends flush with the stems', () => {
	const H = [...rect(0, 0, 20, 100), ...rect(80, 0, 20, 100), ...rect(0, 45, 100, 10)];
	const out = union1(H);
	check(H, out, fillOf(H), 'H');
	assert.equal(subpaths(out).length, 1);
	assert.ok(Math.abs(area(out) - (2 * 2000 + 60 * 10)) < 1e-9);
});

test('W: two overlapping Vs', () => {
	const v1 = poly([0, 0], [20, 0], [40, 80], [30, 100], [20, 100]);
	const v2 = poly([30, 0], [50, 0], [70, 80], [60, 100], [50, 100]);
	const W = [...v1, ...v2];
	check(W, union1(W), fillOf(W), 'W');
});

test('two overlapping circles in one path', () => {
	const path = [...circle(0, 0, 50), ...circle(60, 0, 50)];
	const out = union1(path);
	check(path, out, fillOf(path), 'circles');
	assert.equal(subpaths(out).length, 1);
});

test('a contour crossing itself: a bowtie becomes two triangles', () => {
	const bowtie = poly([0, 0], [100, 100], [100, 0], [0, 100]);
	for (const fillRule of ['nonzero', 'evenodd']) {
		const out = union1(bowtie, { fillRuleA: fillRule });
		check(bowtie, out, fillOf(bowtie, fillRule), `bowtie ${fillRule}`);
		assert.equal(subpaths(out).length, 2);
		assert.ok(Math.abs(area(out) - 5000) < 1e-9);
	}
});

test('a figure eight drawn as one contour', () => {
	const eight = poly([0, 0], [100, 100], [200, 0], [200, 100], [100, 0], [0, 100]);
	check(eight, union1(eight), fillOf(eight), 'eight');
});

test('the same contour twice: winding 2 under nonzero, 0 under evenodd', () => {
	const twice = [...rect(0, 0, 50, 50), ...rect(0, 0, 50, 50)];
	const nonzero = union1(twice);
	check(twice, nonzero, fillOf(twice), 'twice nonzero');
	assert.ok(Math.abs(area(nonzero) - 2500) < 1e-9);
	assert.deepEqual(union1(twice, { fillRuleA: 'evenodd' }), []);
});

test('a hole wound against its outer contour, and one wound the same way', () => {
	const against = [...rect(0, 0, 100, 100), ...rectBack(25, 25, 50, 50)];
	const out = union1(against);
	check(against, out, fillOf(against), 'hole against');
	assert.equal(subpaths(out).length, 2);
	assert.ok(Math.abs(area(out) - 7500) < 1e-9);

	const same = [...rect(0, 0, 100, 100), ...rect(25, 25, 50, 50)];
	const filledIn = union1(same);
	check(same, filledIn, fillOf(same), 'hole same way, nonzero');
	assert.equal(subpaths(filledIn).length, 1);
	const hole = union1(same, { fillRuleA: 'evenodd' });
	check(same, hole, fillOf(same, 'evenodd'), 'hole same way, evenodd');
	assert.ok(Math.abs(area(hole) - 7500) < 1e-9);
});

test('outer contours have positive area, holes negative', () => {
	const out = union1([...rectBack(0, 0, 100, 100), ...rect(25, 25, 50, 50)]);
	const areas = subpaths(out)
		.map(area)
		.sort((p, q) => p - q);
	assert.ok(Math.abs(areas[0] + 2500) < 1e-9 && Math.abs(areas[1] - 10000) < 1e-9);
});

test('two squares corner to corner: two contours that touch', () => {
	const path = [...rect(0, 0, 10, 10), ...rect(10, 10, 10, 10)];
	const out = union1(path);
	check(path, out, fillOf(path), 'corner to corner');
	assert.equal(subpaths(out).length, 2);
});

test('a ring touching itself: the outer contour and the hole stay separate', () => {
	// A square with a square hole whose corner touches the outer edge.
	const path = [...rect(0, 0, 100, 100), ...poly([50, 0], [25, 25], [50, 50], [75, 25])];
	const out = union1(path, { fillRuleA: 'evenodd' });
	check(path, out, fillOf(path, 'evenodd'), 'touching hole');
	assert.equal(subpaths(out).length, 2);
});

test('zero-length segments are ignored', () => {
	const path = [M(0, 0), L(0, 0), L(100, 0), L(100, 0), L(100, 100), L(0, 100), Z];
	const out = union1(path);
	check(path, out, fillOf(path), 'zero length');
	assert.ok(Math.abs(area(out) - 10000) < 1e-9);
});

test('a cubic crossing itself', () => {
	const path = [M(0, 0), C(200, 100, -100, 100, 100, 0), Z];
	check(path, union1(path), fillOf(path), 'cubic loop');
});

test('a simple path keeps its fill and area', () => {
	const path = [M(0, 0), Q(50, -40, 100, 0), C(130, 30, 130, 70, 100, 100), L(0, 100), Z];
	const out = union1(path);
	check(path, out, fillOf(path), 'simple');
	assert.ok(Math.abs(area(out) - area(path)) < 1e-9 * Math.abs(area(path)));
});

test('the same at any scale and far from the origin', () => {
	const H = [...rect(0, 0, 20, 100), ...rect(80, 0, 20, 100), ...rect(0, 45, 100, 10)];
	for (const [s, o] of [
		[1e-3, 0],
		[1e4, 0],
		[1, 1e6],
	]) {
		const moved = H.map(c =>
			c.type === 'close' ? c : { ...c, x: c.x * s + o, y: c.y * s + o },
		);
		const out = union1(moved);
		check(moved, out, fillOf(moved), `H at ${s}, ${o}`);
		assert.equal(subpaths(out).length, 1);
	}
});

test('an open subpath counts as closed', () => {
	const path = [M(0, 0), L(100, 0), L(100, 100), L(0, 100)];
	const out = union1(path);
	check(path, out, fillOf(path), 'open');
	assert.ok(Math.abs(area(out) - 10000) < 1e-9);
});

test('nothing to fill gives []', () => {
	assert.deepEqual(union1([]), []);
	assert.deepEqual(union1([M(5, 5)]), []);
	assert.deepEqual(union1([...rect(0, 0, 10, 10), ...rectBack(0, 0, 10, 10)]), []);
});

test('BooleanOpError is exported, as an Error with its own name', () => {
	const e = new BooleanOpError('a contour of the result does not close');
	assert.ok(e instanceof Error);
	assert.equal(e.name, 'BooleanOpError');
});

test('bad input is a TypeError', () => {
	assert.throws(() => booleanOp([], [], 'xor'), TypeError);
	assert.throws(() => booleanOp([], [], 'union', { fillRuleA: 'odd' }), TypeError);
	assert.throws(() => booleanOp([], [], 'union', { tolerance: 0 }), TypeError);
	assert.throws(() => booleanOp([L(1, 1)], [], 'union'), TypeError);
	assert.throws(() => booleanOp([M(0, NaN)], [], 'union'), TypeError);
});

test('the input is not changed', () => {
	const path = [...rect(0, 0, 20, 100), ...rect(0, 45, 100, 10)];
	const copy = structuredClone(path);
	const out = union1(path);
	assert.deepEqual(path, copy);
	for (const c of out) assert.ok(!path.includes(c));
});

test('random paths crossing themselves and each other', () => {
	const random = seeded(7);
	const r = () => Math.round(random() * 1000) / 10;
	for (let n = 0; n < 150; n++) {
		const path = [];
		for (let s = 0; s < 1 + (n % 3); s++) {
			path.push(M(r(), r()));
			for (let k = 0; k < 3 + (n % 4); k++) {
				const kind = Math.floor(random() * 3);
				if (kind === 0) path.push(L(r(), r()));
				else if (kind === 1) path.push(Q(r(), r(), r(), r()));
				else path.push(C(r(), r(), r(), r(), r(), r()));
			}
			path.push(Z);
		}
		const fillRule = n % 2 ? 'evenodd' : 'nonzero';
		check(
			path,
			union1(path, { fillRuleA: fillRule }),
			fillOf(path, fillRule),
			`random ${n}`,
		);
	}
});

test('regression: no contour that is a single point, however the input rounds', () => {
	// Two stroke outlines of the same piece, 5e-9 apart: one where it sat on
	// the page, one stroked at the origin and moved back. Where the outline
	// doubles back at a corner, the union of one also gave a contour 2e-9
	// across, with no area; the other's didn't.
	const { a, b } = JSON.parse(
		readFileSync(new URL('./fixtures/stroke-outline-speck.json', import.meta.url)),
	);
	const ua = union1(a);
	const ub = union1(b);
	check(a, ua, fillOf(a, 'nonzero'), 'outline a');
	check(b, ub, fillOf(b, 'nonzero'), 'outline b');
	assert.equal(subpaths(ua).length, 1);
	assert.equal(subpaths(ub).length, 1);
	assert.equal(ua.length, ub.length);
	assert.ok(near(area(ua), area(ub), 1e-6));
});

test("regression: a corner a hair from the other path's edge", () => {
	// A letter A at 200 px cut down its middle: the apex of its counter lies
	// 3e-8 left of the cut (1.6 times the tolerance). The counter's piece from
	// its apex to the cut and the cut line bound a sliver 3e-8 wide; the
	// piece's probe, 4e-8 out, landed past the cut, so the piece was dropped
	// and the outline didn't close.
	const A = [
		M(3.8000000566244125, 0),
		L(38.20000056922436, -162.0000024139881),
		L(60.00000089406967, -162.0000024139881),
		L(94.60000140964985, 0),
		L(73.200001090765, 0),
		L(65.8000009804964, -40.80000060796738),
		L(32.80000048875809, -40.80000060796738),
		L(25.00000037252903, 0),
		L(3.8000000566244125, 0),
		Z,
		M(35.80000053346157, -57.00000084936619),
		L(62.80000093579292, -57.00000084936619),
		L(49.20000073313713, -130.00000193715096),
		L(35.80000053346157, -57.00000084936619),
		Z,
	];
	const half = [
		M(2.8000000566244125, -163.0000024139881),
		L(49.20000076393945, -163.0000024139881),
		L(49.20000076393945, 1),
		L(2.8000000566244125, 1),
		Z,
	];
	const out = checkOps(A, half, 'A');
	// the left half and the rest make the whole
	const rest = booleanOp(A, half, 'difference');
	assert.ok(near(area(out.intersection) + area(rest), area(booleanOp(A, [], 'union')), 1e-9));
});

test('a corner at any hair from an edge: on it, either side, up to many tolerances', () => {
	// A triangular hole whose apex is `d` from a line cutting down past it, as
	// in the letter A above. Its size is about 200, so the tolerance is about 2e-8.
	const tol = 2e-8;
	for (const k of [0, 0.25, 0.5, 1, 1.5, 2, 3, 4, 6, 8, 12, 16]) {
		for (const side of [-1, 1]) {
			const d = side * k * tol;
			const shape = [
				...poly([0, 0], [100, 0], [100, 160], [0, 160]),
				...poly([30, 120], [50 + d, 30], [70, 120]),
			];
			const half = rect(-1, -1, 51, 162);
			checkOps(shape, half, `apex ${d} from the cut`);
		}
	}
});

test('regression: a piece classified by its exact shape, not its snapped ends', () => {
	// Snapping a long cubic piece's ends to nearby crossings moved its middle
	// further than the probe distance, so both probes fell on the same side.
	const path = [
		{ type: 'moveTo', x: 79.2, y: 64.5 },
		{ type: 'lineTo', x: 21, y: 7.6 },
		{ type: 'quadTo', cx: 86.7, cy: 73, x: 3.4, y: 52.6 },
		{ type: 'cubicTo', c1x: 46, c1y: 37.8, c2x: 75.2, c2y: 39.6, x: 55.6, y: 14.4 },
		{ type: 'quadTo', cx: 49, cy: 60.3, x: 58.5, y: 32.3 },
		{ type: 'close' },
		{ type: 'moveTo', x: 80.5, y: 4.5 },
		{ type: 'cubicTo', c1x: 55.9, c1y: 61, c2x: 27.9, c2y: 86, x: 71.5, y: 30.6 },
		{ type: 'cubicTo', c1x: 34.1, c1y: 79.8, c2x: 30.1, c2y: 75.8, x: 94.3, y: 35.1 },
		{ type: 'quadTo', cx: 0.9, cy: 38.4, x: 15.4, y: 10.1 },
		{ type: 'quadTo', cx: 0.3, cy: 10.7, x: 27.4, y: 68.5 },
		{ type: 'close' },
		{ type: 'moveTo', x: 43.7, y: 84.3 },
		{ type: 'quadTo', cx: 26.3, cy: 80.7, x: 50.7, y: 98.6 },
		{ type: 'quadTo', cx: 58.4, cy: 47, x: 93.6, y: 75.4 },
		{ type: 'lineTo', x: 99.4, y: 91.4 },
		{ type: 'cubicTo', c1x: 31.6, c1y: 42.2, c2x: 77.2, c2y: 20.6, x: 15.2, y: 82 },
		{ type: 'close' },
	];
	check(
		path,
		union1(path, { fillRuleA: 'evenodd' }),
		fillOf(path, 'evenodd'),
		'snapped piece',
	);
});

test('regression: a line and a cubic crossing twice right next to their shared vertex', () => {
	// Three nearly repeated roots; a closed-form solver merged two of them.
	const path = [
		{ type: 'moveTo', x: 73.4, y: 51.9 },
		{ type: 'lineTo', x: 4.4, y: 45.6 },
		{ type: 'quadTo', cx: 94.7, cy: 80.4, x: 44.1, y: 83.1 },
		{ type: 'cubicTo', c1x: 6.6, c1y: 28.1, c2x: 28.3, c2y: 74.3, x: 14.9, y: 60.3 },
		{ type: 'cubicTo', c1x: 15.4, c1y: 96.6, c2x: 4.4, c2y: 43.2, x: 91.2, y: 96.8 },
		{ type: 'lineTo', x: 94.9, y: 3 },
		{ type: 'close' },
	];
	check(path, union1(path), fillOf(path), 'near-tangent vertex');
});

// ---------- two paths ----------

const OPS = ['union', 'intersection', 'difference', 'exclusion'];
const keep = (op, inA, inB) =>
	op === 'union'
		? inA || inB
		: op === 'intersection'
			? inA && inB
			: op === 'difference'
				? inA && !inB
				: inA !== inB;
const opFill =
	(a, b, op, ruleA = 'nonzero', ruleB = 'nonzero') =>
	(x, y) => {
		const inA = fillAt(a, x, y, ruleA);
		const inB = fillAt(b, x, y, ruleB);
		return inA === null || inB === null ? null : keep(op, inA, inB);
	};

/** Runs and checks every operation on a and b; returns the outputs by operation. */
function checkOps(a, b, message, options = {}) {
	const out = {};
	for (const op of OPS) {
		out[op] = booleanOp(a, b, op, options);
		check(
			[...a, ...b],
			out[op],
			opFill(a, b, op, options.fillRuleA, options.fillRuleB),
			`${message} ${op}`,
		);
	}
	return out;
}

const near = (x, y, tol = 1e-9) => Math.abs(x - y) <= tol * Math.max(1, Math.abs(y));

test('two overlapping squares: every operation, with exact areas', () => {
	const out = checkOps(rect(0, 0, 100, 100), rect(50, 50, 100, 100), 'squares');
	assert.ok(near(area(out.union), 17500));
	assert.ok(near(area(out.intersection), 2500));
	assert.ok(near(area(out.difference), 7500));
	assert.ok(near(area(out.exclusion), 15000));
	assert.equal(subpaths(out.exclusion).length, 2);
});

test('a circle and a square', () => {
	checkOps(circle(50, 50, 40), rect(50, 0, 100, 100), 'circle and square');
});

test('B inside A: difference makes a hole, intersection is B', () => {
	const a = rect(0, 0, 100, 100);
	const b = circle(50, 50, 20);
	const out = checkOps(a, b, 'inside');
	assert.equal(subpaths(out.difference).length, 2);
	assert.ok(near(area(out.difference), 10000 - area(b), 1e-12));
	assert.ok(near(area(out.intersection), area(b), 1e-12));
	assert.ok(near(area(out.union), 10000));
});

test('B wound the other way gives the same results', () => {
	const a = rect(0, 0, 100, 100);
	const forward = checkOps(a, rect(50, 50, 100, 100), 'forward');
	const backward = checkOps(a, rectBack(50, 50, 100, 100), 'backward');
	for (const op of OPS) assert.ok(near(area(forward[op]), area(backward[op])), op);
});

test('disjoint paths', () => {
	const a = rect(0, 0, 10, 10);
	const b = rect(20, 0, 10, 10);
	const out = checkOps(a, b, 'disjoint');
	assert.deepEqual(out.intersection, []);
	assert.equal(subpaths(out.union).length, 2);
	assert.ok(near(area(out.difference), 100));
});

test('identical paths', () => {
	const a = circle(0, 0, 50);
	const out = checkOps(a, circle(0, 0, 50), 'identical');
	assert.ok(near(area(out.union), area(a), 1e-12));
	assert.ok(near(area(out.intersection), area(a), 1e-12));
	assert.deepEqual(out.difference, []);
	assert.deepEqual(out.exclusion, []);
});

test('squares sharing an edge: union is one contour, intersection is empty', () => {
	for (const b of [
		rect(100, 0, 100, 100),
		rectBack(100, 0, 100, 100),
		rect(100, 25, 100, 50),
	]) {
		const out = checkOps(rect(0, 0, 100, 100), b, 'shared edge');
		assert.equal(subpaths(out.union).length, 1);
		assert.deepEqual(out.intersection, []);
	}
});

test('squares sharing part of an edge from inside: difference cuts a notch', () => {
	// B overlaps A along A's top edge: the H crossbar case between two paths.
	const out = checkOps(rect(0, 0, 100, 100), rect(25, 0, 50, 30), 'notch');
	assert.equal(subpaths(out.difference).length, 1);
	assert.ok(near(area(out.difference), 10000 - 1500));
	assert.ok(near(area(out.intersection), 1500));
});

test('squares corner to corner', () => {
	const out = checkOps(rect(0, 0, 10, 10), rect(10, 10, 10, 10), 'corner');
	assert.equal(subpaths(out.union).length, 2);
	assert.deepEqual(out.intersection, []);
});

test("each path's own overlaps and fill rule count", () => {
	const a = [...rect(0, 0, 100, 100), ...rect(25, 25, 50, 50)]; // a hole only under evenodd
	const b = circle(50, 50, 30);
	for (const fillRuleA of ['nonzero', 'evenodd'])
		for (const fillRuleB of ['nonzero', 'evenodd'])
			checkOps(a, b, `rules ${fillRuleA} ${fillRuleB}`, { fillRuleA, fillRuleB });
});

test('a path against nothing, and nothing against a path', () => {
	const a = circle(0, 0, 10);
	assert.ok(near(area(booleanOp(a, [], 'difference')), area(a), 1e-12));
	assert.deepEqual(booleanOp(a, [], 'intersection'), []);
	assert.deepEqual(booleanOp([], a, 'difference'), []);
	assert.ok(near(area(booleanOp([], a, 'exclusion')), area(a), 1e-12));
});

test('random pairs of paths, every operation', () => {
	const random = seeded(3);
	const r = () => Math.round(random() * 1000) / 10;
	const randomPath = n => {
		const path = [];
		for (let s = 0; s < 1 + (n % 2); s++) {
			path.push(M(r(), r()));
			for (let k = 0; k < 3 + (n % 3); k++) {
				const kind = Math.floor(random() * 3);
				if (kind === 0) path.push(L(r(), r()));
				else if (kind === 1) path.push(Q(r(), r(), r(), r()));
				else path.push(C(r(), r(), r(), r(), r(), r()));
			}
			path.push(Z);
		}
		return path;
	};
	for (let n = 0; n < 40; n++) {
		const options = {
			fillRuleA: n % 2 ? 'evenodd' : 'nonzero',
			fillRuleB: n % 4 < 2 ? 'nonzero' : 'evenodd',
		};
		checkOps(randomPath(n), randomPath(n + 1), `random pair ${n}`, options);
	}
});

test('straight curves that run past their ends and back: as lines, the same fill', () => {
	// A stroke outline of a tiny segment (0.14 long, 24 wide), drawn twice:
	// its ends are cubics along one line, their control points beyond the
	// ends, so each runs past its end and comes back. Those folds lay along
	// the other copy's edges, and a contour of the result didn't close.
	const x0 = 235.85879495878342;
	const [top, bottom] = [-64.75697737022176, -40.75697737022176];
	const thin = [
		M(236, top),
		C(235.18393900118707, top, 235.49783280644914, top, x0, top),
		L(x0, -52.75697737022176),
		L(x0, bottom),
		C(236.2197571111177, bottom, 236.6277876105242, bottom, 236, bottom),
		L(236, -52.75697737022176),
		L(236, top),
		Z,
		M(236, top),
		C(236.6277876105242, top, 236.2197571111177, top, x0, top),
		L(x0, bottom),
		C(235.49783280644914, bottom, 235.18393900118707, bottom, 236, bottom),
		L(236, top),
		Z,
	];
	const fill = commands => subpaths(commands).reduce((n, s) => n + area(s), 0);
	const width = 236 - x0;
	const union = booleanOp(thin, [], 'union');
	assert.ok(Math.abs(Math.abs(fill(union)) - width * 24) < 1e-9);
	// against a shape round it: what's left is that shape without the strip
	const around = rect(200, -100, 80, 100);
	const left = booleanOp(around, thin, 'difference');
	assert.ok(Math.abs(Math.abs(fill(left)) - (80 * 100 - width * 24)) < 1e-6);
	// a straight cubic that ends where it starts fills nothing: dropped
	const spike = [M(0, 0), L(10, 0), C(14, 0, 16, 0, 10, 0), L(10, 10), L(0, 10), Z];
	assert.ok(Math.abs(Math.abs(fill(booleanOp(spike, [], 'union'))) - 100) < 1e-9);
});

test('paths that touch at a point: the touch found once, the result whole', () => {
	// Regression: where a corner of one path just touches another's edge (a
	// miter's tip on a letter's stem), the edges' meetings there were each
	// found on their own, a hair apart (more than the tolerance: a touch
	// is found far less exactly than a crossing), and split the edges into
	// pieces too small to classify alike: "a contour of the result does not
	// close". From type-mod's grow (fixtures/boolean-touch.json): each a
	// shape and a stroke of it, or a box less a stroke.
	const cases = JSON.parse(
		readFileSync(new URL('./fixtures/boolean-touch.json', import.meta.url), 'utf8'),
	);
	const filled = commands => Math.abs(subpaths(commands).reduce((n, s) => n + area(s), 0));
	for (const { name, a, b, operation } of cases) {
		const result = booleanOp(a, b, operation);
		assert.ok(result.length > 0, name);
		// what's in a and not b, and in both, make a; what's in either, a and b
		// less what's in both: so the result is the right region, not just whole
		const A = filled(booleanOp(a, [], 'union'));
		const B = filled(booleanOp(b, [], 'union'));
		const both = filled(booleanOp(a, b, 'intersection'));
		const expected = operation === 'difference' ? A - both : A + B - both;
		assert.ok(
			Math.abs(filled(result) - expected) <= 1e-6 * A,
			`${name}: ${filled(result)} vs ${expected}`,
		);
	}
});
