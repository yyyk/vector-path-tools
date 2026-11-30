// Runs Graphics Gems' FitCurve (gems/FitCurves.c) on deterministic inputs and
// prints them with the cubics it draws, as JSON, for comparing with
// src/graphics-gems/fit-curves.ts. Built by generate-fitcurves.sh, which
// compiles FitCurves.c without its TESTMODE demo, so that DrawBezierCurve is
// this file's.

#include <stdio.h>
#include <stdlib.h>

#include "GraphicsGems.h"

void FitCurve(Point2 *d, int nPts, double error);

// The cubics FitCurve draws for the current case.
static Point2 curves[4096][4];
static int curveCount;

void DrawBezierCurve(int n, Point2 *curve) {
	if (n != 3 || curveCount == 4096) {
		fprintf(stderr, "unexpected curve\n");
		exit(1);
	}
	for (int i = 0; i < 4; i++) curves[curveCount][i] = curve[i];
	curveCount++;
}

// xorshift64, so the cases are the same on every run.
static unsigned long long s = 7;
static double next(void) {
	s ^= s << 13;
	s ^= s >> 7;
	s ^= s << 17;
	return (double)(s >> 11) / 9007199254740992.0;
}
static double r(double a, double b) { return a + (b - a) * next(); }

static Point2 points[1000];

static void bezier(const Point2 c[4], double t, Point2 *out) {
	double u = 1 - t;
	out->x = u * u * u * c[0].x + 3 * u * u * t * c[1].x + 3 * u * t * t * c[2].x + t * t * t * c[3].x;
	out->y = u * u * u * c[0].y + 3 * u * u * t * c[1].y + 3 * u * t * t * c[2].y + t * t * t * c[3].y;
}

static void printCase(int n, double error, int first) {
	curveCount = 0;
	FitCurve(points, n, error);
	printf("%s\n    {\"error\": %.17g, \"points\": [", first ? "" : ",", error);
	for (int i = 0; i < n; i++) printf("%s[%.17g, %.17g]", i ? ", " : "", points[i].x, points[i].y);
	printf("], \"curves\": [");
	for (int i = 0; i < curveCount; i++) {
		printf("%s[", i ? ", " : "");
		for (int j = 0; j < 4; j++)
			printf("%s%.17g, %.17g", j ? ", " : "", curves[i][j].x, curves[i][j].y);
		printf("]");
	}
	printf("]}");
}

int main(void) {
	static const Point2 demo[7] = {
		{0.0, 0.0}, {0.0, 0.5}, {1.1, 1.4}, {2.1, 1.6}, {3.2, 1.1}, {4.0, 0.2}, {4.0, 0.0},
	};
	static const double errors[5] = {0.01, 0.25, 1, 4, 25}; // squared, as FitCurve takes it

	printf("{\n  \"cases\": [");
	// FitCurves.c's own example.
	for (int i = 0; i < 7; i++) points[i] = demo[i];
	printCase(7, 4.0, 1);

	for (int k = 0; k < 200; k++) {
		int n;
		if (k % 3 == 2) {
			// A random walk: jagged, with sharp turns.
			n = 3 + (int)r(0, 40);
			points[0].x = r(-100, 100);
			points[0].y = r(-100, 100);
			for (int i = 1; i < n; i++) {
				points[i].x = points[i - 1].x + r(-20, 20);
				points[i].y = points[i - 1].y + r(-20, 20);
			}
		} else {
			// Points along a random cubic, unevenly spaced, with a little noise.
			Point2 c[4];
			for (int j = 0; j < 4; j++) {
				c[j].x = r(-100, 100);
				c[j].y = r(-100, 100);
			}
			n = 3 + (int)r(0, 120);
			double noise = k % 2 ? r(0, 1) : 0;
			double t = 0;
			for (int i = 0; i < n; i++) {
				bezier(c, t, &points[i]);
				points[i].x += r(-noise, noise);
				points[i].y += r(-noise, noise);
				t += (1 - t) * r(0.5, 1.5) / (n - i);
			}
		}
		printCase(n, errors[k % 5], 0);
	}
	printf("\n  ]\n}\n");
	return 0;
}
