import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Square } from "lucide-react";
import { submitMonitoringObservation } from "../../services/index.js";
import { observationFromPoses } from "../../utils/poseObservation.js";
import Button from "../common/Button.jsx";
import styles from "./LiveCamera.module.css";

const FRAME_INTERVAL_MS = 500; // 2 frames per second, the timing the fall thresholds assume
const CLIP_FRAMES = 8;
const FRAMES_PER_REPORT = 12; // one reading to the server every 6 s

// Keep the version in step with @mediapipe/tasks-vision in package.json.
const WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm";
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task";

async function loadPoseModel() {
  const { FilesetResolver, PoseLandmarker } = await import("@mediapipe/tasks-vision");
  return PoseLandmarker.createFromOptions(await FilesetResolver.forVisionTasks(WASM_URL), {
    baseOptions: { modelAssetPath: MODEL_URL },
    runningMode: "IMAGE",
    numPoses: 1,
  });
}

function yesNo(value) {
  return value ? "Yes" : "No";
}

// Runs pose detection on this device's webcam. No image ever leaves the browser;
// only the structured reading (posture, flags) goes to the care rules.
export default function LiveCamera({ patientId }) {
  const videoRef = useRef(null);
  const sessionRef = useRef(null); // { stream, model, timer } for the current run
  const patientRef = useRef(patientId);
  const [phase, setPhase] = useState("idle"); // idle | starting | running
  const [error, setError] = useState(null);
  const [observation, setObservation] = useState(null);
  const [reports, setReports] = useState(0);

  useEffect(() => {
    patientRef.current = patientId;
  }, [patientId]);

  const release = useCallback(() => {
    const session = sessionRef.current;
    sessionRef.current = null;
    if (!session) return;
    clearInterval(session.timer);
    session.stream?.getTracks().forEach((t) => t.stop());
    session.model?.close();
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  const stop = useCallback(() => {
    release();
    setPhase("idle");
  }, [release]);

  useEffect(() => release, [release]);

  async function start() {
    setError(null);
    setObservation(null);
    setReports(0);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("This browser can't access a camera here. Use Chrome, Edge or Safari on https or localhost.");
      return;
    }
    setPhase("starting");
    const session = {};
    sessionRef.current = session;
    // Stop or leaving the page while loading must not leave the camera on.
    const abandoned = () => sessionRef.current !== session;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" },
        audio: false,
      });
      if (abandoned()) return stream.getTracks().forEach((t) => t.stop());
      session.stream = stream;
      const video = videoRef.current;
      video.srcObject = stream;
      await video.play();
      const model = await loadPoseModel();
      if (abandoned()) return model.close();
      session.model = model;

      let poses = [];
      let sinceReport = 0;
      session.timer = setInterval(() => {
        if (video.videoWidth === 0) return;
        try {
          poses = [...poses, model.detect(video).landmarks[0] ?? null].slice(-CLIP_FRAMES);
        } catch (err) {
          stop();
          setError(`Pose detection failed: ${err.message}`);
          return;
        }
        const reading = observationFromPoses(poses);
        setObservation(reading);
        sinceReport += 1;
        // A fall is reported at once; everything else on the regular beat.
        const fell = reading.fall_in_progress || reading.sudden_descent;
        if (sinceReport < FRAMES_PER_REPORT && !(fell && sinceReport >= 2)) return;
        sinceReport = 0;
        if (fell) poses = poses.slice(-1); // so one fall isn't reported twice
        submitMonitoringObservation({ ...reading, patient_id: patientRef.current || null })
          .then(() => {
            setReports((n) => n + 1);
            setError(null);
          })
          .catch((err) => setError(err.message ?? "Couldn't send a reading to the server."));
      }, FRAME_INTERVAL_MS);
      setPhase("running");
    } catch (err) {
      if (abandoned()) return;
      stop();
      setError(
        err?.name === "NotAllowedError"
          ? "Camera permission was denied. Allow camera access for this site in the browser, then try again."
          : err?.name === "NotFoundError"
            ? "No camera was found on this device."
            : err?.name === "NotReadableError"
              ? "The camera is being used by another app. Close it (Teams, Zoom, Camera) and try again."
              : `Couldn't start the camera. ${err?.message ?? "Check the internet connection and try again."}`
      );
    }
  }

  const o = observation;
  const running = phase === "running";

  return (
    <div className={styles.wrap}>
      <div className={styles.videoBox}>
        <video ref={videoRef} className={styles.video} muted playsInline aria-label="Camera preview" />
        {running && <span className={styles.live}>LIVE</span>}
        {!running && (
          <div className={styles.placeholder}>
            {phase === "starting" ? "Starting camera and loading pose model…" : "Camera is off. Nothing is being recorded or analysed."}
          </div>
        )}
      </div>

      <div className={styles.side}>
        <div className={styles.controls}>
          {phase === "idle" ? (
            <Button variant="accent" size="sm" onClick={start}>
              <Camera size={15} aria-hidden="true" /> Start camera
            </Button>
          ) : (
            <Button variant="secondary" size="sm" onClick={stop}>
              <Square size={14} aria-hidden="true" /> Stop camera
            </Button>
          )}
        </div>

        {error && <p className={styles.err} role="alert">{error}</p>}

        {running && o && (
          <dl className={styles.readout}>
            <div><dt>Person in view</dt><dd>{yesNo(o.person_present)}</dd></div>
            <div><dt>Posture</dt><dd>{o.posture}</dd></div>
            <div><dt>Motion</dt><dd>{o.motion}</dd></div>
            <div><dt>On the floor</dt><dd className={o.on_floor ? styles.warn : styles.ok}>{yesNo(o.on_floor)}</dd></div>
            <div><dt>Fall in progress</dt><dd className={o.fall_in_progress ? styles.warn : styles.ok}>{yesNo(o.fall_in_progress)}</dd></div>
            <div><dt>Sudden drop</dt><dd className={o.sudden_descent ? styles.warn : styles.ok}>{yesNo(o.sudden_descent)}</dd></div>
          </dl>
        )}
        {running && <p className={styles.note}>{reports} readings sent to the care rules.</p>}

        <p className={styles.note}>
          The video never leaves this device. Pose detection runs in the browser and only the result (posture and
          flags) is sent. It detects falls and presence, not appliances. Alerts appear in the list above.
        </p>
      </div>
    </div>
  );
}
