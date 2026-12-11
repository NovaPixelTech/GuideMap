import test from "node:test";
import assert from "node:assert/strict";

import {
  buildRouteModel,
  instructionFor,
  lookAheadBearing,
  nextManeuver,
  stepAt,
} from "../js/api.js";

const routeJson = {
  distance: 222.4,
  duration: 40,
  geometry: {
    coordinates: [
      [0, 0],
      [0.001, 0],
      [0.001, 0.001],
    ],
  },
  legs: [
    {
      steps: [
        {
          distance: 111.2,
          duration: 20,
          name: "First Street",
          ref: "",
          maneuver: {
            type: "depart",
            bearing_before: 0,
            bearing_after: 90,
            location: [0, 0],
          },
        },
        {
          distance: 111.2,
          duration: 20,
          name: "Second Street",
          ref: "",
          maneuver: {
            type: "turn",
            modifier: "left",
            bearing_before: 90,
            bearing_after: 0,
            location: [0.001, 0],
          },
        },
        {
          distance: 0,
          duration: 0,
          name: "",
          ref: "",
          maneuver: {
            type: "arrive",
            bearing_before: 0,
            bearing_after: 0,
            location: [0.001, 0.001],
          },
        },
      ],
    },
  ],
};

test("builds a route model with a left turn and an arrival", () => {
  const route = buildRouteModel(routeJson, "car", "The Museum");
  assert.equal(route.profile, "car");
  assert.ok(route.distance > 200 && route.distance < 240);
  assert.equal(route.destination, "The Museum");
  assert.equal(route.maneuvers.length, 2);
  assert.equal(route.maneuvers[0].type, "turn");
  assert.ok(route.maneuvers[0].angle < -80 && route.maneuvers[0].angle > -100);
  assert.equal(route.maneuvers[1].type, "arrive");
  assert.ok(Math.abs(route.maneuvers[1].along - route.distance) < 0.01);
});

test("finds the next maneuver and its countdown", () => {
  const route = buildRouteModel(routeJson, "car", "The Museum");
  const next = nextManeuver(route, 0);
  assert.equal(next.type, "turn");
  assert.ok(Math.abs(next.remaining - 111.2) < 2);
  assert.ok(next.timeRemaining > 15 && next.timeRemaining < 25);

  const afterTurn = nextManeuver(route, 120);
  assert.equal(afterTurn.type, "arrive");
  assert.ok(afterTurn.remaining > 90 && afterTurn.remaining < 115);
});

test("look-ahead bearing follows the road", () => {
  const route = buildRouteModel(routeJson, "car", "The Museum");
  const b = lookAheadBearing(route, 0, 40);
  assert.ok(Math.abs(b - 90) < 2, `expected east, got ${b}`);
});

test("stepAt reports the current road", () => {
  const route = buildRouteModel(routeJson, "car", "The Museum");
  assert.equal(stepAt(route, 10).road, "First Street");
  assert.equal(stepAt(route, 150).road, "Second Street");
});

test("instruction copy covers common maneuvers", () => {
  const make = (type, modifier = "", name = "High Street", exit) => ({
    name,
    maneuver: { type, modifier, exit, bearing_after: 0, bearing_before: 0 },
  });
  assert.equal(instructionFor(make("turn", "right"), "Zoo"), "Turn right onto High Street");
  assert.equal(instructionFor(make("fork", "slight left"), "Zoo"), "Keep left toward High Street");
  assert.equal(instructionFor(make("roundabout", "", "Ring Road", 2), "Zoo"), "Take exit 2 at the roundabout onto Ring Road");
  assert.equal(instructionFor(make("arrive", "", ""), "Zoo"), "Arrive at Zoo");
  assert.equal(instructionFor(make("uturn", "uturn"), "Zoo"), "Make a U-turn onto High Street");
});
