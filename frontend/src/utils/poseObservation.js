// Browser port of monitoring/pose_observer.py (same thresholds -- keep in step),
// because the hosted server is too small to run the pose model itself.
const SHOULDERS = [11, 12];
const HIPS = [23, 24];
const KNEES = [25, 26];

const MIN_VISIBILITY = 0.4;
const LYING_ANGLE = 60;
const BENT_ANGLE = 35;
const FALL_ANGLE_JUMP = 40;
const SUDDEN_DROP = 0.18;
const SHRINK_RATIO = 0.65;
const ACTIVE_MOTION = 0.04;
const SLOW_MOTION = 0.01;

const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;

// One frame's 33 landmarks [{x, y, visibility}] -> metrics, or null if unusable.
function analysePose(lm) {
  if (!lm || lm.length < 33) return null;
  const torso = [...SHOULDERS, ...HIPS].map((i) => lm[i]);
  if (mean(torso.map((p) => p.visibility)) < MIN_VISIBILITY) return null;
  const sx = mean(SHOULDERS.map((i) => lm[i].x));
  const sy = mean(SHOULDERS.map((i) => lm[i].y));
  const hx = mean(HIPS.map((i) => lm[i].x));
  const hy = mean(HIPS.map((i) => lm[i].y));
  const torsoLength = Math.hypot(sx - hx, sy - hy);
  if (torsoLength < 1e-4) return null;
  const angle = (Math.atan2(Math.abs(sx - hx), Math.abs(sy - hy)) * 180) / Math.PI; // 0 upright, 90 horizontal

  const ys = lm.filter((p) => p.visibility >= 0.3).map((p) => p.y);
  const height = ys.length ? Math.max(...ys) - Math.min(...ys) : 0;

  let posture;
  if (angle >= LYING_ANGLE) posture = "lying";
  else if (angle >= BENT_ANGLE) posture = "bent_over";
  else if (KNEES.every((i) => lm[i].visibility >= 0.3)) {
    posture = (mean(KNEES.map((i) => lm[i].y)) - hy) / torsoLength < 0.45 ? "sitting" : "standing";
  } else posture = "upright"; // legs out of frame

  return { posture, angle, hipY: hy, height, points: torso };
}

const displacement = (a, b) => mean(a.points.map((p, i) => Math.hypot(p.x - b.points[i].x, p.y - b.points[i].y)));

// A clip's per-frame landmark lists (null where no person) -> one observation.
export function observationFromPoses(poses) {
  const valid = poses.map(analysePose).filter(Boolean);
  if (!valid.length) {
    return { person_present: false, posture: "unknown", motion: "none", on_floor: false, fall_in_progress: false, sudden_descent: false };
  }
  const last = valid[valid.length - 1];
  const steps = valid.slice(1).map((b, i) => [valid[i], b]);
  const motion = steps.length ? mean(steps.map(([a, b]) => displacement(a, b))) : null;

  let suddenDescent = false;
  if (steps.length) {
    const earlier = valid.slice(0, -1);
    const topHip = Math.min(...earlier.map((m) => m.hipY));
    const tallest = Math.max(...earlier.map((m) => m.height));
    suddenDescent =
      last.hipY - topHip >= SUDDEN_DROP &&
      tallest > 0 &&
      last.height / tallest <= SHRINK_RATIO &&
      (last.posture === "lying" || last.posture === "bent_over");
  }

  return {
    person_present: true,
    posture: last.posture,
    on_floor: last.posture === "lying",
    motion: motion === null ? "unknown" : motion >= ACTIVE_MOTION ? "active" : motion >= SLOW_MOTION ? "slow" : "still",
    fall_in_progress: steps.some(([a, b]) => b.angle - a.angle >= FALL_ANGLE_JUMP && b.angle >= LYING_ANGLE),
    sudden_descent: suddenDescent,
  };
}
