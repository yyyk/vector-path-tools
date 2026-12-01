import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fit } from '../dist/index.js';
import { fitCubic, fitCurve } from '../dist/graphics-gems/fit-curves.js';
import { random } from './helpers.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/fitcurves.json', import.meta.url)));
const P = (x, y) => ({ x, y });

/** The cubics of a fit result as [p0, c1, c2, p3] point arrays. */
function cubics(path) {
	const out = [];
	let p = null;
	for (const c of path) {
		if (c.type === 'moveTo') p = P(c.x, c.y);
		else if (c.type === 'cubicTo') {
			out.push([p, P(c.c1x, c.c1y), P(c.c2x, c.c2y), P(c.x, c.y)]);
			p = P(c.x, c.y);
		}
	}
	return out;
}

function bezier([p0, p1, p2, p3], t) {
	const u = 1 - t;
	return {
		x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
		y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
	};
}

/** Distance from p to the nearest point of the cubics: sampled, then refined. */
function distanceToCurves(p, curves) {
	let best = Infinity;
	for (const c of curves) {
		const d = t => Math.hypot(bezier(c, t).x - p.x, bezier(c, t).y - p.y);
		const n = 200;
		let bi = 0;
		for (let i = 1; i <= n; i++) if (d(i / n) < d(bi / n)) bi = i;
		let lo = Math.max(0, (bi - 1) / n);
		let hi = Math.min(1, (bi + 1) / n);
		for (let k = 0; k < 60; k++) {
			const a = lo + (hi - lo) / 3;
			const b = hi - (hi - lo) / 3;
			if (d(a) < d(b)) hi = b;
			else lo = a;
		}
		best = Math.min(best, d(lo), d(bi / n));
	}
	return best;
}

function distanceToPolyline(p, pts) {
	let best = Infinity;
	for (let i = 1; i < pts.length; i++) {
		const a = pts[i - 1];
		const b = pts[i];
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const l2 = dx * dx + dy * dy;
		const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
		best = Math.min(best, Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t));
	}
	return best;
}

/** How far the cubics get from the polyline through the points. */
function stray(pts, curves) {
	let worst = 0;
	for (const c of curves)
		for (let k = 0; k <= 64; k++)
			worst = Math.max(worst, distanceToPolyline(bezier(c, k / 64), pts));
	return worst;
}

/** A smooth, wiggly line of points, like a traced contour (quantized to 1/4). */
function wigglyLine(rnd) {
	const n = 5 + Math.floor(rnd(0, 40));
	const pts = [];
	let x = rnd(-50, 50);
	let y = rnd(-50, 50);
	let a = rnd(0, 2 * Math.PI);
	const da = rnd(-0.6, 0.6);
	for (let i = 0; i < n; i++) {
		pts.push(P(Math.round(x * 4) / 4, Math.round(y * 4) / 4));
		const step = rnd(0.3, 2.5);
		x += Math.cos(a) * step;
		y += Math.sin(a) * step;
		a += da + rnd(-0.5, 0.5);
	}
	return pts;
}

test('the port matches FitCurves.c bit for bit, with the crossed-handles check off', () => {
	for (const c of fixture.cases) {
		const got = fitCurve(
			c.points.map(([x, y]) => P(x, y)),
			c.error,
			false,
		).map(b => b.flatMap(p => [p.x, p.y]));
		assert.deepEqual(got, c.curves);
	}
});

test('a moveTo at the first point, then cubics, each ending exactly on one of the points', () => {
	const rnd = random(1);
	for (let i = 0; i < 300; i++) {
		const pts = wigglyLine(rnd);
		const path = fit(pts, [0.1, 0.5, 2][i % 3]);
		assert.deepEqual(path[0], { type: 'moveTo', ...pts[0] });
		assert.ok(path.slice(1).every(c => c.type === 'cubicTo'));
		const keys = new Set(pts.map(p => `${p.x},${p.y}`));
		for (const c of path.slice(1))
			assert.ok(keys.has(`${c.x},${c.y}`), `${c.x},${c.y} is a point`);
		const end = path[path.length - 1];
		assert.deepEqual(P(end.x, end.y), pts[pts.length - 1]);
	}
});

test('every point is within the tolerance of the curve', () => {
	const rnd = random(2);
	for (let i = 0; i < 300; i++) {
		const pts = wigglyLine(rnd);
		const tolerance = [0.05, 0.25, 1, 4][i % 4];
		const curves = cubics(fit(pts, tolerance));
		for (const p of pts) {
			const d = distanceToCurves(p, curves);
			assert.ok(d <= tolerance * (1 + 1e-6), `point ${p.x},${p.y}: ${d} > ${tolerance}`);
		}
	}
});

test("paper.js's check stops curves from shooting out between points", () => {
	// Found on random contour-like lines: FitCurves.c's curve goes out 126 units
	// from these points (their handles cross), and comes back.
	const pts = [
		[-41.25, -16],
		[-40.25, -15.25],
		[-39.75, -14],
		[-40, -12.75],
		[-39.5, -11.75],
		[-39.75, -9.25],
		[-39, -7],
	].map(([x, y]) => P(x, y));
	assert.ok(stray(pts, fitCurve(pts, 0.25 ** 2, false)) > 100);
	assert.ok(stray(pts, cubics(fit(pts, 0.25))) < 1);

	// On random lines the curve isn't checked between points, but stays close:
	// at most 3.6× the tolerance from the polyline through them (a smooth curve
	// cuts across the polyline's corners); without the check, up to 410×.
	const rnd = random(11);
	let worst = 0;
	for (let i = 0; i < 2000; i++) {
		const line = wigglyLine(rnd);
		const tolerance = [0.25, 0.5, 1, 2][i % 4];
		worst = Math.max(worst, stray(line, cubics(fit(line, tolerance))) / tolerance);
	}
	assert.ok(worst < 4, `strays ${worst}× the tolerance`);
});

test('the handle-length check stops loops through empty space between few points', () => {
	// A letter's contour (Bricolage Grotesque's "R", sampled every 18 px, as
	// type-refit does): around index 17, three points ~28 apart whose end
	// tangents point away from each other. FitCurves.c's least squares then
	// gives handles of ~460 px that don't cross: the curve loops far out.
	const loop = [
		[544.2, 199.47],
		[544.2, 181.65],
		[544.2, 163.83],
		[544.2, 146.02],
		[544.2, 128.2],
		[544.2, 110.38],
		[544.2, 92.57],
		[544.2, 74.75],
		[555.27, 68],
		[573.08, 68],
		[590.9, 68],
		[608.59, 69.83],
		[625.05, 76.39],
		[637.11, 89.23],
		[641.19, 106.41],
		[637.62, 123.69],
		[625.07, 135.91],
		[608.04, 140.81],
		[615.96, 144.8],
		[630.18, 155.03],
		[637.61, 171.14],
		[642.27, 188.33],
		[639.66, 200],
		[624.78, 196.34],
		[620.86, 178.96],
		[614.75, 162.29],
		[600.84, 151.84],
		[583.15, 150.4],
		[565.33, 150.4],
		[562.6, 165.48],
		[562.6, 183.3],
		[561.48, 200],
	].map(([x, y]) => P(x, y));
	const closedLine = [...loop, loop[0]];

	// fit's closed setup, with the checks off: as FitCurves.c fits it
	const n = loop.length;
	const d = P(loop[1].x - loop[n - 1].x, loop[1].y - loop[n - 1].y);
	const len = Math.hypot(d.x, d.y);
	const tHat = P(d.x / len, d.y / len);
	const unchecked = [];
	fitCubic(closedLine, 0, n, tHat, P(-tHat.x, -tHat.y), 4 ** 2, false, unchecked);
	const far = stray(closedLine, unchecked);
	assert.ok(far > 100, `strays ${far}`);

	// with them: no further than the points' own spacing
	const curves = cubics(fit(loop, 4, { closed: true }));
	assert.ok(stray(closedLine, curves) < 18, `strays ${stray(closedLine, curves)}`);
	for (const p of loop) assert.ok(distanceToCurves(p, curves) <= 4 * (1 + 1e-6));
});

test('closed: one smooth loop back to the first point, ending with close', () => {
	const circle = [];
	for (let i = 0; i < 64; i++) {
		const a = (i / 64) * 2 * Math.PI;
		circle.push(P(100 * Math.cos(a), 100 * Math.sin(a)));
	}
	for (const pts of [circle, [...circle, circle[0]]]) {
		const path = fit(pts, 0.1, { closed: true });
		assert.equal(path[path.length - 1].type, 'close');
		const curves = cubics(path);
		// Not the fewest cubics: Schneider's method splits at the worst point
		// rather than searching. 4 would do here; FitCurves.c also gives 14.
		assert.equal(curves.length, 14);
		assert.deepEqual(curves[curves.length - 1][3], circle[0]);
		// The handles on both sides of the first point are on one line.
		const out = curves[0][1];
		const into = curves[curves.length - 1][2];
		const u = P(out.x - circle[0].x, out.y - circle[0].y);
		const v = P(circle[0].x - into.x, circle[0].y - into.y);
		assert.ok(
			Math.abs(u.x * v.y - u.y * v.x) <
				1e-9 * Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y),
		);
		assert.ok(u.x * v.x + u.y * v.y > 0);
		for (const p of circle) assert.ok(distanceToCurves(p, curves) <= 0.1 * (1 + 1e-6));
	}

	// Open, the same points meet at a corner (of 360°/64, the polygon's).
	const open = cubics(fit([...circle, circle[0]], 0.1));
	const u = P(open[0][1].x - circle[0].x, open[0][1].y - circle[0].y);
	const v = P(
		circle[0].x - open[open.length - 1][2].x,
		circle[0].y - open[open.length - 1][2].y,
	);
	const sin = Math.abs(u.x * v.y - u.y * v.x) / (Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y));
	assert.ok(Math.abs(sin - Math.sin((2 * Math.PI) / 64)) < 1e-9, `sin ${sin}`);
});

test('repeated points count once; few points', () => {
	assert.deepEqual(fit([], 1), []);
	assert.deepEqual(fit([P(1, 2)], 1), [{ type: 'moveTo', x: 1, y: 2 }]);
	assert.deepEqual(fit([P(1, 2), P(1, 2), P(1, 2)], 1), [{ type: 'moveTo', x: 1, y: 2 }]);
	assert.deepEqual(fit([P(1, 2)], 1, { closed: true }), [
		{ type: 'moveTo', x: 1, y: 2 },
		{ type: 'close' },
	]);

	// Two points: a straight cubic.
	const [, line] = fit([P(0, 0), P(0, 0), P(9, 0), P(9, 0)], 1);
	assert.deepEqual(line, { type: 'cubicTo', c1x: 3, c1y: 0, c2x: 6, c2y: 0, x: 9, y: 0 });
	const closedLine = fit([P(0, 0), P(9, 0)], 1, { closed: true });
	assert.deepEqual(
		closedLine.map(c => c.type),
		['moveTo', 'cubicTo', 'close'],
	);

	// Going back over the same points (a zero tangent where it turns) still fits.
	const back = [P(0, 0), P(5, 1), P(10, 0), P(5, 1), P(0, 0)];
	const curves = cubics(fit(back, 0.5));
	for (const p of back) assert.ok(distanceToCurves(p, curves) <= 0.5 * (1 + 1e-6));

	// Any iterable of points.
	function* gen() {
		yield P(0, 0);
		yield P(5, 5);
		yield P(10, 0);
	}
	assert.equal(fit(gen(), 1)[0].type, 'moveTo');
});

test('long inputs', () => {
	const rnd = random(4);
	const pts = [P(0, 0)];
	for (let i = 1; i < 50000; i++)
		pts.push(P(pts[i - 1].x + rnd(-1, 1), pts[i - 1].y + rnd(-1, 1)));
	const curves = cubics(fit(pts, 0.01));
	assert.ok(curves.length > 1000);
	assert.deepEqual(curves[curves.length - 1][3], pts[pts.length - 1]);
});

test('invalid input', () => {
	for (const tolerance of [0, -1, NaN, Infinity])
		assert.throws(() => fit([P(0, 0), P(1, 1)], tolerance), RangeError);
	for (const bad of [P(NaN, 0), P(0, Infinity), { x: 0 }, { x: '1', y: 0 }, null])
		assert.throws(() => fit([P(0, 0), bad, P(1, 1)], 1), TypeError);
});

/** Points `step` apart round a w × h rectangle, from its top left corner. */
function rectangleSamples(w, h, step) {
	const corners = [P(0, 0), P(w, 0), P(w, h), P(0, h)];
	const perimeter = 2 * (w + h);
	const n = Math.max(Math.round(perimeter / step), 1);
	const pts = [];
	for (let i = 0; i < n; i++) {
		let s = (i / n) * perimeter;
		for (let k = 0; k < 4; k++) {
			const a = corners[k];
			const b = corners[(k + 1) % 4];
			const side = Math.hypot(b.x - a.x, b.y - a.y);
			if (s <= side) {
				pts.push(P(a.x + ((b.x - a.x) * s) / side, a.y + ((b.y - a.y) * s) / side));
				break;
			}
			s -= side;
		}
	}
	return pts;
}

/** n points round a regular polygon's outline (a circle when n is large). */
function polygonSamples(sides, radius, n) {
	const pts = [];
	for (let i = 0; i < n; i++) {
		const t = (i / n) * sides;
		const k = Math.floor(t);
		const a = (k / sides) * 2 * Math.PI;
		const b = ((k + 1) / sides) * 2 * Math.PI;
		const f = t - k;
		pts.push(
			P(
				radius * ((1 - f) * Math.cos(a) + f * Math.cos(b)),
				radius * ((1 - f) * Math.sin(a) + f * Math.sin(b)),
			),
		);
	}
	return pts;
}

/** The largest gap between two fit results' numbers; Infinity if their shapes differ. */
function fitGap(a, b) {
	if (a.length !== b.length) return Infinity;
	let gap = 0;
	a.forEach((c, i) => {
		if (c.type !== b[i].type) gap = Infinity;
		for (const k of Object.keys(c))
			if (k !== 'type') gap = Math.max(gap, Math.abs(c[k] - b[i][k]));
	});
	return gap;
}

const moved = (pts, dx, dy) => pts.map(p => P(p.x + dx, p.y + dy));
const movedBack = (path, dx, dy) =>
	path.map(c => {
		const out = { ...c };
		for (const k of Object.keys(c)) {
			if (k === 'type') continue;
			out[k] = c[k] - (k.endsWith('x') ? dx : dy);
		}
		return out;
	});

test('where the points sit does not change the fit: ties, errors right at the tolerance, and singular systems go the same way', () => {
	const rnd = random(11);
	const shapes = [
		// a letter's stem, as type-refit samples it: 12 points, 18 apart
		rectangleSamples(18, 90, 18),
		rectangleSamples(30, 30, 10),
		rectangleSamples(12, 140, 18),
		rectangleSamples(80, 20, 6),
		// a point exactly the tolerance (4) from the curve: rounding decided
		// whether it was within it
		rectangleSamples(30, 60, 18),
		// a letter's dot, as type-refit samples it: 4 points. Fitting 3 of them
		// solves a system that is singular but for rounding
		[
			P(18.400000274181366, -116.0000017285347),
			P(6.600027610082384, -125.77215988992099),
			P(18.400076774935094, -135.40000201751286),
			P(30.199212323811146, -125.76140175165165),
		],
		polygonSamples(64, 10, 3),
		polygonSamples(64, 10, 5),
		polygonSamples(4, 20, 6),
		polygonSamples(4, 50, 24),
		polygonSamples(6, 40, 36),
		polygonSamples(64, 100, 48),
	];
	const offsets = [
		[780.2000122070312, 200],
		[1e4 / 3, -2e3 / 7],
		...Array.from({ length: 20 }, () => [rnd(-5000, 5000), rnd(-5000, 5000)]),
	];
	const failures = [];
	shapes.forEach((pts, s) => {
		for (const closed of [true, false]) {
			for (const tolerance of [0.5, 4, 10]) {
				const here = fit(pts, tolerance, { closed });
				for (const [dx, dy] of offsets) {
					const there = movedBack(
						fit(moved(pts, dx, dy), tolerance, { closed }),
						dx,
						dy,
					);
					const gap = fitGap(here, there);
					if (!(gap < 1e-6))
						failures.push(
							`shape ${s} closed ${closed} tolerance ${tolerance} at ${dx},${dy}: ${gap}`,
						);
				}
			}
		}
	});
	assert.deepEqual(failures, []);
});
