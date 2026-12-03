import { describe, it, expect } from "vitest";
import { observationFromPoses } from "./poseObservation.js";

// 33 landmarks; only torso and knees matter for classification.
function pose({ shoulders, hips, knees }) {
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0 }));
  const put = (i, [x, y]) => (lm[i] = { x, y, visibility: 0.9 });
  [11, 12].forEach((i) => put(i, shoulders));
  [23, 24].forEach((i) => put(i, hips));
  if (knees) [25, 26].forEach((i) => put(i, knees));
  return lm;
}

const standing = pose({ shoulders: [0.5, 0.2], hips: [0.5, 0.45], knees: [0.5, 0.7] });
const sitting = pose({ shoulders: [0.5, 0.35], hips: [0.5, 0.6], knees: [0.62, 0.64] });
const lying = pose({ shoulders: [0.25, 0.85], hips: [0.5, 0.86], knees: [0.7, 0.87] });
const bent = pose({ shoulders: [0.68, 0.32], hips: [0.5, 0.48], knees: [0.5, 0.7] });

describe("observationFromPoses (mirrors monitoring/pose_observer.py)", () => {
  it("reports an empty room", () => {
    expect(observationFromPoses([null, null])).toMatchObject({ person_present: false, motion: "none" });
  });

  it("classifies standing and sitting without raising a fall", () => {
    expect(observationFromPoses([standing, standing])).toMatchObject({ posture: "standing", motion: "still", on_floor: false });
    expect(observationFromPoses([standing, sitting])).toMatchObject({ posture: "sitting", fall_in_progress: false, sudden_descent: false });
  });

  it("detects a fall: torso tips to horizontal and hips drop", () => {
    expect(observationFromPoses([standing, lying])).toMatchObject({
      posture: "lying", on_floor: true, fall_in_progress: true, sudden_descent: true,
    });
  });

  it("does not call bending over a fall", () => {
    expect(observationFromPoses([standing, bent])).toMatchObject({ posture: "bent_over", fall_in_progress: false, on_floor: false });
  });

  it("says only 'upright' when the legs are out of frame", () => {
    const upper = pose({ shoulders: [0.5, 0.4], hips: [0.5, 0.8] });
    expect(observationFromPoses([upper]).posture).toBe("upright");
  });
});
