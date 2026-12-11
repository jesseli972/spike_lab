import { test, expect } from 'vitest';
import { simulate, applyGymBounce } from '../src/physics/simulate.js';
import {
  BALL_RADIUS, NET_HEIGHT_MEN, HALL_HALF_X, HALL_HALF_Z, HALL_HEIGHT,
} from '../src/constants.js';

function launch(pos, speed, azimuthDeg, elevationDeg) {
  return {
    pos,
    speed,
    azimuthDeg,
    elevationDeg,
    spinType: 'none',
    spinRpm: 0,
    netHeight: NET_HEIGHT_MEN,
  };
}

test.each([
  ['in', launch({ x: -1.5, y: 3.2, z: 0 }, 22, 0, -17)],
  ['net', launch({ x: -2, y: 2.0, z: 0 }, 20, 0, 0)],
  ['out', launch({ x: -9.5, y: 2.6, z: 0 }, 30, 0, 10)],
  ['out', launch({ x: -1.5, y: 3.2, z: 2.0 }, 22, 30, -17)],
  ['out', launch({ x: -1.5, y: 3.2, z: 4.0 }, 22, 45, -17)],
])('launch gives outcome %s', (expected, l) => {
  expect(simulate(l).outcome).toBe(expected);
});

test('same launch twice gives deeply equal results', () => {
  const l = launch({ x: -1.5, y: 3.2, z: 0 }, 22, 0, -17);
  expect(simulate(l)).toEqual(simulate(l));
});

test('flight ending on the floor finishes at ball radius height', () => {
  const r = simulate(launch({ x: -1.5, y: 3.2, z: 0 }, 22, 0, -17));
  const last = r.samples[r.samples.length - 1];
  expect(last.pos.y).toBeCloseTo(BALL_RADIUS);
});

test('netClearance is a number for a clear pass and null for a net hit', () => {
  const clear = simulate(launch({ x: -1.5, y: 3.2, z: 0 }, 22, 0, -17));
  const hit = simulate(launch({ x: -2, y: 2.0, z: 0 }, 20, 0, 0));
  expect(typeof clear.netClearance).toBe('number');
  expect(hit.netClearance).toBeNull();
});

const MAX_X = HALL_HALF_X - BALL_RADIUS;
const MAX_Z = HALL_HALF_Z - BALL_RADIUS;
const MAX_Y = HALL_HEIGHT - BALL_RADIUS;

const KMH = 1 / 3.6;

test('a backspin lob that touches the ceiling reports hitBoundary true', () => {
  const lob = {
    ...launch({ x: -12, y: 3.8, z: 0 }, 48 * KMH, 0, 45),
    spinType: 'back',
    spinRpm: 600,
  };
  expect(applyGymBounce(simulate(lob)).hitBoundary).toBe(true);
});

test('a float serve stays inside the hall and reports hitBoundary false', () => {
  const float = launch({ x: -9.5, y: 2.6, z: 0 }, 65 * KMH, 0, 12);
  expect(applyGymBounce(simulate(float)).hitBoundary).toBe(false);
});

test('applyGymBounce returns the original path unchanged when inside the hall', () => {
  const result = {
    samples: [
      { t: 0, pos: { x: -9, y: 2.5, z: 0 }, vel: { x: 15, y: 2, z: 0 } },
      { t: 0.5, pos: { x: 0, y: 3.0, z: 0 }, vel: { x: 15, y: 0, z: 0 } },
      { t: 1.0, pos: { x: 7, y: BALL_RADIUS, z: 0 }, vel: { x: 14, y: -5, z: 0 } },
    ],
    omega: { x: 0, y: 0, z: 0 },
    landing: { x: 7, z: 0 },
    flightTime: 1.0,
  };

  const bounced = applyGymBounce(result);
  expect(bounced.samples).toBe(result.samples);
  expect(bounced.landing).toBe(result.landing);
  expect(bounced.flightTime).toBe(1.0);
});

test('applyGymBounce bounces a back-wall shot inside the hall and leaves the original result intact', () => {
  const result = {
    samples: [
      { t: 0, pos: { x: 14.0, y: 3.0, z: 0 }, vel: { x: 25, y: 0, z: 0 } },
      { t: 0.1, pos: { x: 16.5, y: 2.95, z: 0 }, vel: { x: 25, y: -1, z: 0 } },
    ],
    omega: { x: 0, y: 0, z: 10 },
    landing: { x: 22, z: 0 },
    flightTime: 0.1,
  };

  const bounced = applyGymBounce(result);
  const last = bounced.samples[bounced.samples.length - 1];

  for (let i = 0; i < bounced.samples.length; i++) {
    const s = bounced.samples[i];
    expect(Math.abs(s.pos.x)).toBeLessThanOrEqual(MAX_X + 1e-6);
    expect(Math.abs(s.pos.z)).toBeLessThanOrEqual(MAX_Z + 1e-6);
    expect(s.pos.y).toBeLessThanOrEqual(MAX_Y + 1e-6);
    if (i > 0) expect(s.t).toBeGreaterThan(bounced.samples[i - 1].t);
  }

  expect(last.pos.y).toBeCloseTo(BALL_RADIUS, 3);
  expect(bounced.landing.x).toBeLessThan(MAX_X);
  expect(result.landing).toEqual({ x: 22, z: 0 });
});

test('applyGymBounce bounces a high shot off the ceiling and drops it to the floor', () => {
  const result = {
    samples: [
      { t: 0, pos: { x: 0, y: 8.2, z: 0 }, vel: { x: 5, y: 12, z: 0 } },
      { t: 0.1, pos: { x: 0.5, y: 9.35, z: 0 }, vel: { x: 5, y: 11, z: 0 } },
    ],
    omega: { x: 0, y: 0, z: 0 },
    landing: { x: 12, z: 0 },
    flightTime: 0.1,
  };

  const bounced = applyGymBounce(result);
  const last = bounced.samples[bounced.samples.length - 1];

  for (const s of bounced.samples) {
    expect(s.pos.y).toBeLessThanOrEqual(MAX_Y + 1e-6);
  }
  expect(last.pos.y).toBeCloseTo(BALL_RADIUS, 3);
  expect(bounced.flightTime).toBeGreaterThan(0.5);
});

test('applyGymBounce bounces a wide shot off the side wall', () => {
  const result = {
    samples: [
      { t: 0, pos: { x: 0, y: 3.0, z: 9.2 }, vel: { x: 4, y: 0, z: 18 } },
      { t: 0.1, pos: { x: 0.4, y: 2.95, z: 11.0 }, vel: { x: 4, y: -1, z: 18 } },
    ],
    omega: { x: 0, y: 0, z: 0 },
    landing: { x: 4, z: 14 },
    flightTime: 0.1,
  };

  const bounced = applyGymBounce(result);
  const last = bounced.samples[bounced.samples.length - 1];

  for (const s of bounced.samples) {
    expect(Math.abs(s.pos.z)).toBeLessThanOrEqual(MAX_Z + 1e-6);
  }
  expect(last.pos.y).toBeCloseTo(BALL_RADIUS, 3);
  expect(bounced.landing.z).toBeLessThan(MAX_Z);
});