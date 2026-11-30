// vector-path-tools: geometry for vector paths made of lines and quadratic and
// cubic Bézier curves. Every function takes path commands in absolute
// coordinates, except `fit`, which makes them from points.
export type { PathCommand, Point, Segment } from './path.js';
export { segments, subpaths } from './path.js';
export { area } from './area.js';
export { arcTo } from './arc.js';
export { curvePoint, curveTangent, splitCurve, type Curve } from './curve.js';
export {
	measure,
	measureCurve,
	pointsAlong,
	splitPath,
	type CurveMeasure,
	type MeasureOptions,
	type PathMeasure,
	type PathPoint,
} from './measure.js';
export { offsetCurve, type OffsetOptions } from './offset.js';
export { bounds, type Bounds } from './bounds.js';
export { booleanOp, type BooleanOperation, type BooleanOpOptions } from './boolean-op.js';
export { BooleanOpError } from './boolean-op-error.js';
export {
	contains,
	type ContainsMethod,
	type ContainsOptions,
	type FillRule,
} from './contains.js';
export { flatten, type FlattenMethod, type FlattenOptions } from './flatten.js';
export { fit, type FitOptions } from './fit.js';
export {
	toQuadratics,
	type ToQuadraticsMethod,
	type ToQuadraticsOptions,
} from './to-quadratics.js';
export { ApproxNotFoundError } from './fonttools/cu2qu.js';
