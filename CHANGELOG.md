# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/) (while the version is 0.x, minor
versions may change the API).

## [0.1.10] - 2026-12-28

### Fixed

- `booleanOp` no longer throws "a contour of the result does not close"
  where an edge of one path only grazes another's: a corner's tip touching
  an edge, or two curves running along each other for a stretch (as a stroke
  of a heavy letter, shrunk or grown, can give). Each edge's meeting there was
  found on its own, far less exactly than a crossing, a hair apart, and the
  pieces between were too small to classify alike. Meetings are now merged
  with the edge ends and meetings near them, within how inexactly each was
  found: by how sharply its edges cross, or how far they run together (up to
  1000 tolerances); and two pieces that run along each other that closely
  are one, as their ends are. Snapping a piece's ends no longer moves the
  edge it was cut from, which the winding counts still use: an edge left
  whole had its start moved, and was then counted in the wrong place.
- `booleanOp` no longer throws "two curves stay within the tolerance of
  each other without being the same curve" for curves that run alongside
  each other at a slant a hair apart, but well beyond the tolerance (the
  two sides of a stroke a thousandth of a pixel wide). Their pieces' boxes
  kept touching until split far finer than the gap, and the pairs ran out;
  pieces whose control points lie more than the tolerance apart across
  either one's chord are now set aside.
- `booleanOp` no longer overflows the call stack ("Maximum call stack size
  exceeded") on curves that run close for a stretch: grouping their many
  contact points went through a recursive lookup as deep as the points were
  many. It's iterative now, so such curves end in the usual error (or
  result) instead.

## [0.1.9] - 2026-12-03

### Fixed

- `booleanOp` no longer throws "a contour of the result does not close" on
  curves that lie along a straight line but run past their ends and back
  (control points beyond the ends, as a stroke outline of a very short
  segment can give). Their folds lay along other edges on the same line, so
  the pieces between couldn't be told apart. A curve whose control points all
  lie on one line is now taken as the line from its start to its end, which
  fills the same; one that ends where it starts fills nothing and is left
  out.

## [0.1.8] - 2026-12-02

### Fixed

- `booleanOp` no longer throws "a contour of the result does not close" when a
  corner of one path lies within a few tolerances of the other path's edge.
  The thin sliver between them could make a piece look like it was on the
  wrong side, so it was dropped and its contour didn't close.
- `intersect` uses the given tolerance for lines at any size. Very short lines
  were checked against fixed sizes instead, so they could be reported touching
  a line they missed. This also affected curves, which are compared as short
  lines at the end.

## [0.1.7] - 2026-12-01

### Fixed

- `booleanOp` no longer returns contours that are a single point. Where pieces
  split at almost-meeting edges closed into a speck (a stroke outline doubling
  back at a corner gave one 2e-9 across), rounding in the input decided whether
  it appeared. A contour whose points, control points included, all lie within
  the distance pieces are joined at is left out: it fills nothing.

## [0.1.6] - 2026-12-01

### Fixed

- `fit` gives the same cubics wherever the points are: moving them moves the
  result and nothing else. Where several points were equally far from a cubic
  (evenly sampled straight sides, such as a letter's stem), or a point was
  exactly `tolerance` from it, rounding decided where to split, so the same
  points fitted at another position could give other cubics. Ties now split at
  the point nearest the middle, and an error within a billionth of the
  tolerance counts as within it. Some fits of such points change.

## [0.1.5] - 2026-11-30

### Fixed

- `fit` no longer loops far out through empty space where only a few jagged
  points are fitted (between sampled points of a letter's corner, for
  example): a cubic with a handle longer than the points it fits, measured
  along them, is rejected and the points are split, as one with crossed
  handles already was.

## [0.1.4] - 2026-11-30

### Added

- `fit(points, tolerance, options?)`: cubic Béziers through points, every point
  within `tolerance` of the curve, from Philip J. Schneider's curve fitting
  (Graphics Gems), with paper.js's check against cubics whose handles cross.
  `options.closed` fits the points as a smooth loop.

## [0.1.3] - 2026-11-23

### Added

- `booleanOp(a, b, operation, options?)`: union, intersection, difference or
  exclusion of two paths' fills, as simple, closed contours, outer ones
  clockwise on screen and holes the other way. Curves are only split, never
  approximated. Each path has its own fill rule. `booleanOp(path, [], 'union')`
  removes a path's own overlaps.
- `BooleanOpError`, thrown by `booleanOp` when it can't give a trustworthy
  result.

## [0.1.2] - 2026-11-18

### Added

- `subpaths(path)`: the path split into its subpaths that draw something, each
  as its own path, keeping its `close`. The same subpaths `measure` counts.
- `splitPath(path, distances, options?)`: the path cut at distances along it,
  as pieces. A closed subpath's last piece runs across its start to the first
  cut; cuts at an open subpath's ends, cuts within the measuring tolerance of
  each other, and cuts on subpaths of length 0 are dropped.
- `area(path)`: the exact signed area, every subpath counting as closed;
  positive clockwise on screen (y down).

## [0.1.1] - 2026-11-16

### Changed

- The package now includes declaration maps and the TypeScript source, so "go
  to definition" in an editor opens the source instead of the `.d.ts` files.
- `vector-path-tools/package.json` is exported, for tools that read it.

## [0.1.0] - 2026-11-16

First release.

### Added

- `bounds(path)`: the exact bounding box of what a path draws. Curves count by
  their extremes, not their control points.
- `contains(path, x, y, options?)`: whether a point is inside the path's fill,
  under the nonzero or even-odd rule, by Skia's `SkPath::contains` (default) or
  fontTools' `PointInsidePen`.
- `flatten(path, tolerance?, options?)`: curves replaced by lines within
  `tolerance` (default 0.25), with two methods:
  - `'uniform'` (default): equal steps per curve, as many as Wang's formula
    needs, with points evaluated as in Skia's tessellation shader. A proven
    bound; the fastest.
  - `'adaptive'`: kurbo's `flatten` (Raph Levien's method), lines spaced by how
    much the curve bends. About half the lines on cubics; not guaranteed to
    stay within the tolerance on cubics.
- `toQuadratics(path, tolerance?, options?)`: cubics replaced by quadratics within
  `tolerance` (default 1 for fontTools, 0.5 for Colomitchi's methods, required
  for kurbo), by kurbo's `to_quads` (default), fontTools' cu2qu, or one of
  Adrian Colomitchi's three methods (with optional inflection detection),
  ported from his bezier-utils with three bugs fixed. `ApproxNotFoundError` when
  fontTools' method needs more than 100 quadratics.
- `arcTo(x0, y0, rx, ry, xAxisRotation, largeArc, sweep, x, y)`: an SVG arc as
  cubic commands, ported from svg-arc-to-cubic-bezier.
- `measure(path, options?)`: a path's length (and each subpath's), and points
  with directions at a distance or a fraction of it, accurate to 1e-10 of each
  curve's length at any scale.
- `pointsAlong(path, spacing, options?)`: evenly spaced points with directions
  along each subpath, as for p5's `textToPoints`.
- `curvePoint(curve, t)` and `curveTangent(curve, t)`: a curve's point and
  derivative at its parameter `t`, for lines, quadratics and cubics.
- `splitCurve(curve, t)`: a curve split in two at its parameter `t`, or with
  an array of parameters, at each of them, as segments of the same kind (de
  Casteljau's construction).
- `measureCurve(curve, options?)`: one curve's length, and its parameter at a
  distance along it, to split it or find its points at distances.
- `offsetCurve(curve, distance, options?)`: a curve's offset (parallel) curve,
  as segments of the same kind within `options.tolerance` (default 0.25) of the
  exact offset, split where the offset folds into a cusp. stroke-outline's curve
  offsetting, based on bezierjs.
- `segments(path)`: the drawn pieces of a path, each with its start point, and
  `close` as its closing line.
- Path commands in the same format as stroke-outline's, so its outlines can be
  passed in directly. Invalid input (no leading `moveTo`, unknown commands, NaN or
  infinite coordinates) is a `TypeError`.

[0.1.10]: https://github.com/yyyk/vector-path-tools/releases/tag/v0.1.10
[0.1.9]: https://github.com/yyyk/vector-path-tools/releases/tag/v0.1.9
[0.1.8]: https://github.com/yyyk/vector-path-tools/releases/tag/v0.1.8
[0.1.7]: https://github.com/yyyk/vector-path-tools/releases/tag/v0.1.7
[0.1.6]: https://github.com/yyyk/vector-path-tools/releases/tag/v0.1.6
[0.1.5]: https://github.com/yyyk/vector-path-tools/releases/tag/v0.1.5
[0.1.4]: https://github.com/yyyk/vector-path-tools/releases/tag/v0.1.4
[0.1.3]: https://github.com/yyyk/vector-path-tools/releases/tag/v0.1.3
[0.1.2]: https://github.com/yyyk/vector-path-tools/releases/tag/v0.1.2
[0.1.1]: https://github.com/yyyk/vector-path-tools/releases/tag/v0.1.1
[0.1.0]: https://github.com/yyyk/vector-path-tools/releases/tag/v0.1.0
