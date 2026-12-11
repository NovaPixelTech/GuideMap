import test from "node:test";
import assert from "node:assert/strict";

import {
  angleDiff,
  bearing,
  buildPath,
  compassLabel,
  distance,
  formatDistance,
  formatDuration,
  normalizeBearing,
  pointAt,
  projectOnPath,
  slicePath,
} from "../js/geo.js";

const A = { lat: 51.5007, lng: -0.1246 };
const B = { lat: 51.5055, lng: -0.0754 };

test("haversine distance and bearing are sane", () => {
  const d = distance(A, B);
  assert.ok(d > 3000 && d < 4000, `expected ~3.7 km, got ${d}`);
  const b = bearing(A, B);
  assert.ok(b > 60 && b < 120, `expected an easterly bearing, got ${b}`);
});

test("angles wrap cleanly", () => {
  assert.equal(normalizeBearing(-10), 350);
  assert.equal(angleDiff(350, 10), -20);
  assert.equal(angleDiff(10, 350), 20);
  assert.equal(compassLabel(0), "N");
  assert.equal(compassLabel(89), "E");
  assert.equal(compassLabel(225), "SW");
});

test("path interpolation, projection and slicing", () => {
  const path = buildPath([
    { lat: 0, lng: 0 },
    { lat: 0, lng: 0.001 },
    { lat: 0, lng: 0.002 },
  ]);

  assert.ok(path.total > 200 && path.total < 230);

  const mid = pointAt(path, path.total / 2);
  assert.ok(Math.abs(mid.lng - 0.001) < 0.0001);
  assert.ok(Math.abs(mid.bearing - 90) < 1);

  const projected = projectOnPath(path, { lat: 0.0004, lng: 0.001 });
  assert.ok(projected.distanceToPath > 35 && projected.distanceToPath < 55);
  assert.ok(Math.abs(projected.progress - path.total / 2) < 2);

  const slice = slicePath(path, 0, path.total / 2);
  assert.ok(slice.length >= 2);
  assert.equal(slice[0].lat, 0);
});

test("distance and duration formatting", () => {
  assert.equal(formatDistance(4), "10 m");
  assert.equal(formatDistance(347), "350 m");
  assert.equal(formatDistance(1234), "1.2 km");
  assert.equal(formatDistance(15400), "15 km");
  assert.equal(formatDuration(20), "20 s");
  assert.equal(formatDuration(65), "1 min");
  assert.equal(formatDuration(3720), "1 hr 2 min");
});
