// Ported from Graphics Gems (https://github.com/erich666/GraphicsGems), at
// commit bcb67a6c302325500d28a4d162927d62cd04997b: gems/FitCurves.c, Philip J.
// Schneider, "An Algorithm for Automatically Fitting Digitized Curves", in
// Graphics Gems (Academic Press, 1990), with the vector functions it uses from
// GraphicsGems.c. Graphics Gems license: see THIRD_PARTY_NOTICES.
//
// Modified: translated to TypeScript; the cubics are returned instead of drawn
// (DrawBezierCurve); FitCubic's recursion is a stack, so long inputs can't
// overflow the call stack, with the cubics in the same order; and, with
// `modified` on, three changes (each marked below): GenerateBezier checks for
// handles that send the curve far from the points, paper.js's for crossed
// handles (MIT, see THIRD_PARTY_NOTICES) and one for handles longer than the
// points they fit; ComputeMaxError splits ties in the worst point the same way
// wherever the points are; an error right at a limit counts as within it; and
// GenerateBezier treats a system that is singular but for rounding as singular.
// With `modified` off, the output matches
// FitCurves.c bit for bit (test/fixtures/fitcurves.json).
//
// From FitCurves.c:
//
//   Given an array of points and a tolerance (squared error between points
//   and fitted curve), the algorithm will generate a piecewise cubic Bezier
//   representation that approximates the points.

import type { Point } from '../path.js';

type Vector2 = Point;
export type BezierCurve = [Point, Point, Point, Point];

// GraphicsGems.c's vector functions, as values instead of in-place updates.

const v2SquaredLength = (a: Vector2) => a.x * a.x + a.y * a.y;
const v2Length = (a: Vector2) => Math.sqrt(v2SquaredLength(a));
const v2Negate = (v: Vector2): Vector2 => ({ x: -v.x, y: -v.y });

/** Unit vector; a zero vector is returned as it is. */
function v2Normalize(v: Vector2): Vector2 {
	const len = v2Length(v);
	return len !== 0 ? { x: v.x / len, y: v.y / len } : v;
}

/** v scaled to length `newlen` (not multiplied by it); a zero vector is returned as it is. */
function v2Scale(v: Vector2, newlen: number): Vector2 {
	const len = v2Length(v);
	return len !== 0 ? { x: v.x * (newlen / len), y: v.y * (newlen / len) } : v;
}

const v2Add = (a: Vector2, b: Vector2): Vector2 => ({ x: a.x + b.x, y: a.y + b.y });
const v2Dot = (a: Vector2, b: Vector2) => a.x * b.x + a.y * b.y;

function v2DistanceBetween2Points(a: Point, b: Point): number {
	const dx = a.x - b.x;
	const dy = a.y - b.y;
	return Math.sqrt(dx * dx + dy * dy);
}

// FitCurves.c's own vector helpers.
const v2AddII = (a: Vector2, b: Vector2): Vector2 => ({ x: a.x + b.x, y: a.y + b.y });
const v2ScaleIII = (v: Vector2, s: number): Vector2 => ({ x: v.x * s, y: v.y * s });
const v2SubII = (a: Vector2, b: Vector2): Vector2 => ({ x: a.x - b.x, y: a.y - b.y });

/**
 * FitCurve: fit a Bezier curve to a set of digitized points. `error` is the
 * squared distance allowed between a point and the curve. `modified` turns on
 * this port's changes to FitCurves.c (see the top of this file).
 */
export function fitCurve(d: Point[], error: number, modified = true): BezierCurve[] {
	const tHat1 = computeLeftTangent(d, 0);
	const tHat2 = computeRightTangent(d, d.length - 1);
	const out: BezierCurve[] = [];
	fitCubic(d, 0, d.length - 1, tHat1, tHat2, error, modified, out);
	return out;
}

/**
 * FitCubic: fit a Bezier curve to a (sub)set of digitized points, d[first] to
 * d[last], with unit tangents tHat1 at the start and tHat2 at the end (pointing
 * back into the curve). `modified` turns on this port's changes to FitCurves.c.
 * Appends the cubics to `out`.
 */
export function fitCubic(
	d: Point[],
	first: number,
	last: number,
	tHat1: Vector2,
	tHat2: Vector2,
	error: number,
	modified: boolean,
	out: BezierCurve[],
): void {
	const maxIterations = 4; // Max times to try iterating
	const iterationError = error * 4.0; // fixed issue 23: error below which you try iterating

	// Not in FitCurves.c (with `modified`): an error within TIE of the limit
	// counts as within it. Evenly spaced points can be exactly the tolerance
	// from the curve, and then rounding decided which side of it they were on,
	// so moving the points could change the result.
	const within = modified
		? (e: number, limit: number) => e < limit * (1 + TIE)
		: (e: number, limit: number) => e < limit;

	// The recursion of FitCubic, as a stack: the left half is fitted first.
	const stack: [number, number, Vector2, Vector2][] = [[first, last, tHat1, tHat2]];
	while (stack.length > 0) {
		[first, last, tHat1, tHat2] = stack.pop()!;
		const nPts = last - first + 1;

		// Use heuristic if region only has two points in it
		if (nPts === 2) {
			const dist = v2DistanceBetween2Points(d[last], d[first]) / 3.0;
			const p0 = { ...d[first] };
			const p3 = { ...d[last] };
			out.push([
				p0,
				v2Add(p0, v2Scale(tHat1, dist)),
				v2Add(p3, v2Scale(tHat2, dist)),
				p3,
			]);
			continue;
		}

		// Parameterize points, and attempt to fit curve
		let u = chordLengthParameterize(d, first, last);
		let bezCurve = generateBezier(d, first, last, u, tHat1, tHat2, modified);

		// Find max deviation of points to fitted curve
		let { maxError, splitPoint } = computeMaxError(d, first, last, bezCurve, u, modified);
		if (within(maxError, error)) {
			out.push(bezCurve);
			continue;
		}

		// If error not too large, try some reparameterization and iteration
		let fitted = false;
		if (within(maxError, iterationError)) {
			for (let i = 0; i < maxIterations; i++) {
				const uPrime = reparameterize(d, first, last, u, bezCurve);
				bezCurve = generateBezier(d, first, last, uPrime, tHat1, tHat2, modified);
				({ maxError, splitPoint } = computeMaxError(
					d,
					first,
					last,
					bezCurve,
					uPrime,
					modified,
				));
				if (within(maxError, error)) {
					fitted = true;
					break;
				}
				u = uPrime;
			}
		}
		if (fitted) {
			out.push(bezCurve);
			continue;
		}

		// Fitting failed -- split at max error point and fit recursively
		const tHatCenter = computeCenterTangent(d, splitPoint);
		stack.push([splitPoint, last, v2Negate(tHatCenter), tHat2]);
		stack.push([first, splitPoint, tHat1, tHatCenter]);
	}
}

/**
 * GenerateBezier: use least-squares method to find Bezier control points for
 * region.
 */
function generateBezier(
	d: Point[],
	first: number,
	last: number,
	uPrime: number[],
	tHat1: Vector2,
	tHat2: Vector2,
	modified: boolean,
): BezierCurve {
	const nPts = last - first + 1;

	// Compute the A's
	const A: [Vector2, Vector2][] = [];
	for (let i = 0; i < nPts; i++) {
		A.push([v2Scale(tHat1, b1(uPrime[i])), v2Scale(tHat2, b2(uPrime[i]))]);
	}

	// Create the C and X matrices
	const C = [
		[0.0, 0.0],
		[0.0, 0.0],
	];
	const X = [0.0, 0.0];

	for (let i = 0; i < nPts; i++) {
		C[0][0] += v2Dot(A[i][0], A[i][0]);
		C[0][1] += v2Dot(A[i][0], A[i][1]);
		C[1][0] = C[0][1];
		C[1][1] += v2Dot(A[i][1], A[i][1]);

		const tmp = v2SubII(
			d[first + i],
			v2AddII(
				v2ScaleIII(d[first], b0(uPrime[i])),
				v2AddII(
					v2ScaleIII(d[first], b1(uPrime[i])),
					v2AddII(
						v2ScaleIII(d[last], b2(uPrime[i])),
						v2ScaleIII(d[last], b3(uPrime[i])),
					),
				),
			),
		);

		X[0] += v2Dot(A[i][0], tmp);
		X[1] += v2Dot(A[i][1], tmp);
	}

	// Compute the determinants of C and X
	const det_C0_C1 = C[0][0] * C[1][1] - C[1][0] * C[0][1];
	const det_C0_X = C[0][0] * X[1] - C[1][0] * X[0];
	const det_X_C1 = X[0] * C[1][1] - X[1] * C[0][1];

	// Not in FitCurves.c (with `modified`): a determinant within TIE of zero,
	// next to the products it is the difference of, counts as zero. With one
	// point between the ends the system is singular, but rounding leaves a
	// determinant of about 1e-18, and dividing by it gave handles of any length,
	// different wherever the points were.
	const singular = modified
		? Math.abs(det_C0_C1) <=
			TIE * (Math.abs(C[0][0] * C[1][1]) + Math.abs(C[1][0] * C[0][1]))
		: det_C0_C1 === 0;

	// Finally, derive alpha values
	const alpha_l = singular ? 0.0 : det_X_C1 / det_C0_C1;
	const alpha_r = singular ? 0.0 : det_C0_X / det_C0_C1;

	// If alpha negative, use the Wu/Barsky heuristic (see text)
	// (if alpha is 0, you get coincident control points that lead to
	// divide by zero in any subsequent NewtonRaphsonRootFind() call.
	const segLength = v2DistanceBetween2Points(d[last], d[first]);
	const epsilon = 1.0e-6 * segLength;

	const p0 = { ...d[first] };
	const p3 = { ...d[last] };
	if (
		alpha_l < epsilon ||
		alpha_r < epsilon ||
		(modified &&
			(handlesCross(d[first], d[last], tHat1, tHat2, alpha_l, alpha_r, segLength) ||
				handlesTooLong(d, first, last, alpha_l, alpha_r)))
	) {
		// fall back on standard (probably inaccurate) formula, and subdivide further if needed.
		const dist = segLength / 3.0;
		return [p0, v2Add(p0, v2Scale(tHat1, dist)), v2Add(p3, v2Scale(tHat2, dist)), p3];
	}

	// First and last control points of the Bezier curve are
	// positioned exactly at the first and last data points
	// Control points 1 and 2 are positioned an alpha distance out
	// on the tangent vectors, left and right, respectively
	return [p0, v2Add(p0, v2Scale(tHat1, alpha_l)), v2Add(p3, v2Scale(tHat2, alpha_r)), p3];
}

/**
 * Not in FitCurves.c: from paper.js's PathFitter.generateBezier
 * (src/path/PathFitter.js, at commit d02a79544d9d8826f1dfb9507316060968c5fcc1).
 * Whether the two handles, projected onto the line from the first point to the
 * last, overlap by more than that line's length squared. When the tangents are
 * nearly parallel, least squares can give huge alphas whose handles cross:
 * the curve then shoots far out and back between the points' parameters, where
 * ComputeMaxError doesn't look, so it is accepted. paper.js falls back to the
 * Wu/Barsky heuristic then, as here.
 */
function handlesCross(
	p0: Point,
	p3: Point,
	tHat1: Vector2,
	tHat2: Vector2,
	alpha_l: number,
	alpha_r: number,
	segLength: number,
): boolean {
	const line = v2SubII(p3, p0);
	const handle1 = v2Scale(tHat1, alpha_l);
	const handle2 = v2Scale(tHat2, alpha_r);
	return v2Dot(handle1, line) - v2Dot(handle2, line) > segLength * segLength;
}

/**
 * Not in FitCurves.c, nor in paper.js: whether a handle is longer than the
 * points it fits, measured along them. With few points (one between the ends)
 * and end tangents that point away from the line between the ends, which
 * jagged points give, least squares can return handles hundreds of times that
 * long that don't cross: the curve loops far out through empty space and back,
 * passing the points at their parameters, so it is accepted. No cubic through
 * the points needs a handle that long (a half circle's are about 0.4 of its
 * length), so it falls back to the Wu/Barsky heuristic and subdivides, as for
 * crossed handles.
 */
function handlesTooLong(
	d: Point[],
	first: number,
	last: number,
	alpha_l: number,
	alpha_r: number,
): boolean {
	let length = 0;
	for (let i = first + 1; i <= last; i++) length += v2DistanceBetween2Points(d[i], d[i - 1]);
	return alpha_l > length || alpha_r > length;
}

/**
 * Reparameterize: given set of points and their parameterization, try to find
 * a better parameterization.
 */
function reparameterize(
	d: Point[],
	first: number,
	last: number,
	u: number[],
	bezCurve: BezierCurve,
): number[] {
	const uPrime: number[] = [];
	for (let i = first; i <= last; i++) {
		uPrime[i - first] = newtonRaphsonRootFind(bezCurve, d[i], u[i - first]);
	}
	return uPrime;
}

/** NewtonRaphsonRootFind: use Newton-Raphson iteration to find better root. */
function newtonRaphsonRootFind(Q: BezierCurve, P: Point, u: number): number {
	// Compute Q(u)
	const Q_u = bezierII(3, Q, u);

	// Generate control vertices for Q'
	const Q1: Point[] = [];
	for (let i = 0; i <= 2; i++) {
		Q1[i] = { x: (Q[i + 1].x - Q[i].x) * 3.0, y: (Q[i + 1].y - Q[i].y) * 3.0 };
	}

	// Generate control vertices for Q''
	const Q2: Point[] = [];
	for (let i = 0; i <= 1; i++) {
		Q2[i] = { x: (Q1[i + 1].x - Q1[i].x) * 2.0, y: (Q1[i + 1].y - Q1[i].y) * 2.0 };
	}

	// Compute Q'(u) and Q''(u)
	const Q1_u = bezierII(2, Q1, u);
	const Q2_u = bezierII(1, Q2, u);

	// Compute f(u)/f'(u)
	const numerator = (Q_u.x - P.x) * Q1_u.x + (Q_u.y - P.y) * Q1_u.y;
	const denominator =
		Q1_u.x * Q1_u.x + Q1_u.y * Q1_u.y + (Q_u.x - P.x) * Q2_u.x + (Q_u.y - P.y) * Q2_u.y;
	if (denominator === 0.0) return u;

	// u = u - f(u)/f'(u)
	return u - numerator / denominator;
}

/** Bezier: evaluate a Bezier curve at a particular parameter value. */
function bezierII(degree: number, V: Point[], t: number): Point {
	// Copy array
	const Vtemp: Point[] = [];
	for (let i = 0; i <= degree; i++) Vtemp[i] = { ...V[i] };

	// Triangle computation
	for (let i = 1; i <= degree; i++) {
		for (let j = 0; j <= degree - i; j++) {
			Vtemp[j].x = (1.0 - t) * Vtemp[j].x + t * Vtemp[j + 1].x;
			Vtemp[j].y = (1.0 - t) * Vtemp[j].y + t * Vtemp[j + 1].y;
		}
	}
	return Vtemp[0];
}

// B0, B1, B2, B3: Bezier multipliers

function b0(u: number): number {
	const tmp = 1.0 - u;
	return tmp * tmp * tmp;
}

function b1(u: number): number {
	const tmp = 1.0 - u;
	return 3 * u * (tmp * tmp);
}

function b2(u: number): number {
	const tmp = 1.0 - u;
	return 3 * u * u * tmp;
}

function b3(u: number): number {
	return u * u * u;
}

// ComputeLeftTangent, ComputeRightTangent, ComputeCenterTangent: approximate
// unit tangents at endpoints and "center" of digitized curve

function computeLeftTangent(d: Point[], end: number): Vector2 {
	return v2Normalize(v2SubII(d[end + 1], d[end]));
}

function computeRightTangent(d: Point[], end: number): Vector2 {
	return v2Normalize(v2SubII(d[end - 1], d[end]));
}

function computeCenterTangent(d: Point[], center: number): Vector2 {
	const V1 = v2SubII(d[center - 1], d[center]);
	const V2 = v2SubII(d[center], d[center + 1]);
	return v2Normalize({ x: (V1.x + V2.x) / 2.0, y: (V1.y + V2.y) / 2.0 });
}

/**
 * ChordLengthParameterize: assign parameter values to digitized points using
 * relative distances between points.
 */
function chordLengthParameterize(d: Point[], first: number, last: number): number[] {
	const u: number[] = [0.0];
	for (let i = first + 1; i <= last; i++) {
		u[i - first] = u[i - first - 1] + v2DistanceBetween2Points(d[i], d[i - 1]);
	}
	for (let i = first + 1; i <= last; i++) {
		u[i - first] = u[i - first] / u[last - first];
	}
	return u;
}

/**
 * Not in FitCurves.c: distances within this fraction of each other count as
 * equal, for ties in the worst point and for errors at a limit. Far above
 * rounding (about 1e-13 of the distance at a few thousand units from the
 * origin), far below any real difference.
 */
const TIE = 1e-9;

/**
 * ComputeMaxError: find the maximum squared distance of digitized points to
 * fitted curve, and the point where it is (the point to split at).
 */
function computeMaxError(
	d: Point[],
	first: number,
	last: number,
	bezCurve: BezierCurve,
	u: number[],
	stableSplit: boolean,
): { maxError: number; splitPoint: number } {
	if (stableSplit) return stableMaxError(d, first, last, bezCurve, u);
	// As in FitCurves.c, an index into the region rather than into d; the loop
	// below always replaces it, as every distance is >= 0.
	let splitPoint = Math.trunc((last - first + 1) / 2);
	let maxDist = 0.0;
	for (let i = first + 1; i < last; i++) {
		const P = bezierII(3, bezCurve, u[i - first]);
		const dist = v2SquaredLength(v2SubII(P, d[i]));
		if (dist >= maxDist) {
			maxDist = dist;
			splitPoint = i;
		}
	}
	return { maxError: maxDist, splitPoint };
}

/**
 * Not in FitCurves.c: ComputeMaxError with ties split the same way wherever
 * the points are. On a symmetric run of points (a letter's straight stem,
 * sampled evenly) several points are equally far from the curve. FitCurves.c
 * splits at the last of them, but rounding decides which is the last: moving
 * the points by any amount could split elsewhere and give other cubics. Here
 * every point within TIE of the largest distance counts as tied, and the split
 * is at the tied point nearest the middle of the region (the first of two
 * equally near).
 */
function stableMaxError(
	d: Point[],
	first: number,
	last: number,
	bezCurve: BezierCurve,
	u: number[],
): { maxError: number; splitPoint: number } {
	const dist: number[] = [];
	let maxDist = 0.0;
	for (let i = first + 1; i < last; i++) {
		const P = bezierII(3, bezCurve, u[i - first]);
		const di = v2SquaredLength(v2SubII(P, d[i]));
		dist.push(di);
		if (di > maxDist) maxDist = di;
	}
	// fitCubic only asks about regions with points between first and last, so
	// at least one is tied
	const middle = (first + last) / 2;
	let splitPoint = -1;
	for (let i = first + 1; i < last; i++) {
		if (dist[i - first - 1] < maxDist * (1 - TIE)) continue;
		if (splitPoint === -1 || Math.abs(i - middle) < Math.abs(splitPoint - middle))
			splitPoint = i;
	}
	return { maxError: maxDist, splitPoint };
}
