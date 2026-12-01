import { fitCubic, fitCurve, type BezierCurve } from './graphics-gems/fit-curves.js';
import type { PathCommand, Point } from './path.js';
import { length, sub } from './vec.js';

export interface FitOptions {
	/**
	 * The points are a loop: the curve goes on from the last point back to the
	 * first, with no corner where it closes, and the result ends with `close`.
	 * A last point equal to the first is dropped. Default `false`.
	 */
	closed?: boolean;
}

/**
 * Cubic Béziers through `points`, with every point within `tolerance` of the
 * curve (in the points' units): Philip J. Schneider's curve fitting from
 * Graphics Gems, with paper.js's check against curves that shoot out between
 * points.
 *
 * The result starts with a `moveTo` at the first point, followed by `cubicTo`s
 * only; each cubic ends exactly on one of the points, and the last ends on the
 * last point. Repeated points in a row count as one. The curve is smooth at
 * every point between cubics, so corners in the points are rounded off.
 * Moving the points moves the result and changes nothing else.
 */
export function fit(
	points: Iterable<Point>,
	tolerance: number,
	options: FitOptions = {},
): PathCommand[] {
	if (!(tolerance > 0) || !Number.isFinite(tolerance))
		throw new RangeError(`tolerance must be a positive number (got ${tolerance})`);

	const d: Point[] = [];
	let i = 0;
	for (const p of points) {
		for (const key of ['x', 'y'] as const) {
			const v = (p as unknown as Record<string, unknown>)?.[key];
			if (typeof v !== 'number' || !Number.isFinite(v))
				throw new TypeError(`point ${i} has a non-finite ${key} (${String(v)})`);
		}
		const last = d[d.length - 1];
		if (!last || last.x !== p.x || last.y !== p.y) d.push({ x: p.x, y: p.y });
		i++;
	}
	const closed = options.closed ?? false;
	while (
		closed &&
		d.length > 1 &&
		d[d.length - 1].x === d[0].x &&
		d[d.length - 1].y === d[0].y
	)
		d.pop();
	if (d.length === 0) return [];

	const out: PathCommand[] = [{ type: 'moveTo', x: d[0].x, y: d[0].y }];
	let curves: BezierCurve[] = [];
	if (closed && d.length >= 3) {
		// One tangent through the first point, from its neighbours on both sides,
		// so the two cubics that meet there join smoothly.
		const n = d.length;
		let tHat = sub(d[1], d[n - 1]);
		if (length(tHat) === 0) tHat = sub(d[1], d[0]);
		const len = length(tHat);
		tHat = { x: tHat.x / len, y: tHat.y / len };
		fitCubic(
			[...d, d[0]],
			0,
			n,
			tHat,
			{ x: -tHat.x, y: -tHat.y },
			tolerance ** 2,
			true,
			curves,
		);
	} else if (d.length >= 2) {
		curves = fitCurve(d, tolerance ** 2);
	}
	for (const [, c1, c2, p] of curves)
		out.push({
			type: 'cubicTo',
			c1x: c1.x,
			c1y: c1.y,
			c2x: c2.x,
			c2y: c2.y,
			x: p.x,
			y: p.y,
		});
	if (closed) out.push({ type: 'close' });
	return out;
}
