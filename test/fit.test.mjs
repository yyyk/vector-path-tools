import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fit } from '../dist/index.js';
import { fitCurve } from '../dist/graphics-gems/fit-curves.js';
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
