import {
  BALL_RADIUS,
  DRAG_COEFF,
  HALL_HALF_X,
  HALL_HALF_Z,
  HALL_HEIGHT,
  MAX_FLIGHT_TIME,
  PHYSICS_DT,
  WALL_RESTITUTION,
  WALL_SPIN_DAMP,
} from '../constants.js';
import { launchToState } from './launch.js';
import { rk4Step } from './integrator.js';
import { checkNetCrossing, checkFloor, isInCourt } from './collide.js';

function lerpVec(a, b, f) {
  return {
    x: a.x + (b.x - a.x) * f,
    y: a.y + (b.y - a.y) * f,
    z: a.z + (b.z - a.z) * f,
  };
}

// Final sample at a point inside the step from `state` to `next`, fraction f.
function endSample(state, next, f, point) {
  return {
    t: state.t + PHYSICS_DT * f,
    pos: point,
    vel: lerpVec(state.vel, next.vel, f),
  };
}

export function simulate(launch) {
  const start = launchToState(launch);
  const omega = start.omega;
  const samples = [{ t: 0, pos: start.pos, vel: start.vel }];
  let state = { t: 0, pos: start.pos, vel: start.vel };
  let crossed = false;
  let outside = false;
  let netClearance = null;
  let outcome = 'out';
  let landing = null;

  while (state.t < MAX_FLIGHT_TIME) {
    const next = rk4Step(state, omega, PHYSICS_DT, DRAG_COEFF);
    let done = false;

    if (state.pos.x < 0 && next.pos.x >= 0) {
      const c = checkNetCrossing(state.pos, next.pos, launch.netHeight);
      if (c.type === 'net' || c.type === 'antenna') {
        const f = -state.pos.x / (next.pos.x - state.pos.x);
        samples.push(endSample(state, next, f, c.point));
        outcome = c.type;
        done = true;
      } else if (c.type === 'outside') {
        outside = true;
        crossed = true;
      } else {
        netClearance = c.clearance;
        crossed = true;
      }
    }

    if (!done) {
      const floor = checkFloor(state.pos, next.pos);
      if (floor) {
        const f = (state.pos.y - BALL_RADIUS) / (state.pos.y - next.pos.y);
        samples.push(endSample(state, next, f, floor.point));
        landing = { x: floor.point.x, z: floor.point.z };
        outcome =
          crossed && !outside && landing.x > 0 && isInCourt(floor.point)
            ? 'in'
            : 'out';
        done = true;
      }
    }

    if (done) break;

    state = { t: state.t + PHYSICS_DT, pos: next.pos, vel: next.vel };
    samples.push({ t: state.t, pos: state.pos, vel: state.vel });
  }

  let peakHeight = 0;
  for (const s of samples) peakHeight = Math.max(peakHeight, s.pos.y);

  return {
    samples,
    omega,
    outcome,
    landing,
    flightTime: samples[samples.length - 1].t,
    peakHeight,
    netClearance,
  };
}

function findBoundaryHit(a, b) {
  const maxX = HALL_HALF_X - BALL_RADIUS;
  const maxZ = HALL_HALF_Z - BALL_RADIUS;
  const maxY = HALL_HEIGHT - BALL_RADIUS;
  const planes = [
    { axis: 'x', bound: maxX, crossed: b.x > maxX && b.x > a.x },
    { axis: 'x', bound: -maxX, crossed: b.x < -maxX && b.x < a.x },
    { axis: 'z', bound: maxZ, crossed: b.z > maxZ && b.z > a.z },
    { axis: 'z', bound: -maxZ, crossed: b.z < -maxZ && b.z < a.z },
    { axis: 'y', bound: maxY, crossed: b.y > maxY && b.y > a.y },
  ];

  let earliest = null;
  for (const p of planes) {
    if (!p.crossed) continue;
    const f = Math.min(Math.max((p.bound - a[p.axis]) / (b[p.axis] - a[p.axis]), 0), 1);
    if (!earliest || f < earliest.f) {
      earliest = { f, axis: p.axis, bound: p.bound };
    }
  }
  return earliest;
}

// Re-simulates the animation path from the first wall/ceiling hit so the ball bounces
// inside the gym and drops to the floor, leaving simulate()'s unobstructed metrics intact.
// hitBoundary is true when the ball touched a wall or ceiling (always OUT).
export function applyGymBounce(result) {
  const { samples } = result;
  let hitIdx = -1;
  for (let i = 0; i < samples.length - 1; i++) {
    if (findBoundaryHit(samples[i].pos, samples[i + 1].pos)) {
      hitIdx = i;
      break;
    }
  }
  if (hitIdx === -1) {
    return {
      samples: result.samples,
      landing: result.landing,
      flightTime: result.flightTime,
      hitBoundary: false,
    };
  }

  const displaySamples = samples.slice(0, hitIdx + 1);
  let state = {
    t: samples[hitIdx].t,
    pos: { ...samples[hitIdx].pos },
    vel: { ...samples[hitIdx].vel },
  };
  let omega = { ...result.omega };
  let landing = result.landing;
  let bounces = 0;
  const maxT = state.t + MAX_FLIGHT_TIME;

  while (state.t < maxT) {
    const next = rk4Step(state, omega, PHYSICS_DT, DRAG_COEFF);
    const hit = bounces < 8 ? findBoundaryHit(state.pos, next.pos) : null;
    const floor = checkFloor(state.pos, next.pos);
    const floorF = floor
      ? (state.pos.y - BALL_RADIUS) / (state.pos.y - next.pos.y)
      : Infinity;

    if (floor && (!hit || floorF <= hit.f)) {
      displaySamples.push(endSample(state, next, floorF, floor.point));
      landing = { x: floor.point.x, z: floor.point.z };
      break;
    }

    if (hit) {
      const hitPos = lerpVec(state.pos, next.pos, hit.f);
      hitPos[hit.axis] = hit.bound;
      const hitVel = lerpVec(state.vel, next.vel, hit.f);
      const hitT = state.t + PHYSICS_DT * hit.f;
      if (hitT > state.t + 1e-6) {
        displaySamples.push({ t: hitT, pos: hitPos, vel: hitVel });
      }
      hitVel[hit.axis] = -hitVel[hit.axis] * WALL_RESTITUTION;
      omega = {
        x: omega.x * WALL_SPIN_DAMP,
        y: omega.y * WALL_SPIN_DAMP,
        z: omega.z * WALL_SPIN_DAMP,
      };
      state = { t: hitT, pos: hitPos, vel: hitVel };
      bounces++;
      continue;
    }

    state = { t: state.t + PHYSICS_DT, pos: next.pos, vel: next.vel };
    displaySamples.push(state);
  }

  return {
    samples: displaySamples,
    landing,
    flightTime: displaySamples[displaySamples.length - 1].t,
    hitBoundary: true,
  };
}