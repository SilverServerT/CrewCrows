import { useEffect, useRef, useState } from "react";
import {
  computePeakLevel,
  decayPeak,
  isSpeakingLevel,
} from "../lib/micLevel";

type Props = {
  /** Selected microphone deviceId, or null/"default" for system default. */
  deviceId: string | null;
  /** Display label for the selected device (diagnostics line). */
  deviceLabel?: string | null;
};

type TesterState =
  | { phase: "idle" }
  | { phase: "starting" }
  | { phase: "live"; deviceLabel: string }
  | { phase: "error"; message: string };

const RECORD_MS = 3000;

/**
 * Microphone tester (Settings → Audio): opens the selected mic DIRECTLY
 * via getUserMedia (raw device — no echo cancellation/noise suppression,
 * so it diagnoses the device itself, independent of the VDO loudness
 * path), shows a live level bar, and can record + play back 3 seconds
 * like Discord's mic test. The stream is used only while this is open:
 * Stop, unmount, or closing Settings releases the device entirely.
 */
export function MicTester({ deviceId, deviceLabel }: Props) {
  const [state, setState] = useState<TesterState>({ phase: "idle" });
  const [recording, setRecording] = useState(false);
  const [hasRecording, setHasRecording] = useState(false);
  const [playing, setPlaying] = useState(false);

  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number>(0);
  const barRef = useRef<HTMLDivElement | null>(null);
  const peakRef = useRef<HTMLSpanElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordTimerRef = useRef<number>(0);
  const audioUrlRef = useRef<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const levelRef = useRef(0);
  const mountedRef = useRef(true);

  const stopStream = () => {
    cancelAnimationFrame(rafRef.current);
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
    window.clearTimeout(recordTimerRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    void ctxRef.current?.close().catch(() => undefined);
    ctxRef.current = null;
    levelRef.current = 0;
    if (barRef.current) barRef.current.style.width = "0%";
    if (peakRef.current) peakRef.current.textContent = "0%";
  };

  // Release the device when Settings closes / component unmounts.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopStream();
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const start = async () => {
    setState({ phase: "starting" });
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          ...(deviceId && deviceId !== "default"
            ? { deviceId: { exact: deviceId } }
            : {}),
        },
      });
    } catch (err) {
      // Device IDs are origin-scoped: the selected id comes from VDO's
      // enumeration and may not match this frame's top-level getUserMedia
      // (rig-verified Overconstrained). Next best: re-resolve the same
      // device BY LABEL in this frame's enumeration; finally fall back
      // to the system default. The live line always names the actual
      // track, so the tested device is never mislabeled.
      const name0 = err instanceof DOMException ? err.name : "";
      const deviceGone =
        name0 === "OverconstrainedError" || name0 === "NotFoundError";
      if (!deviceGone) return failStart(err);
      let recovered: MediaStream | null = null;
      if (deviceLabel) {
        try {
          const devices =
            await navigator.mediaDevices.enumerateDevices();
          const match = devices.find(
            (d) => d.kind === "audioinput" && d.label === deviceLabel,
          );
          if (match) {
            recovered = await navigator.mediaDevices.getUserMedia({
              audio: {
                echoCancellation: false,
                noiseSuppression: false,
                autoGainControl: false,
                deviceId: { exact: match.deviceId },
              },
            });
          }
        } catch {
          recovered = null;
        }
      }
      if (!recovered) {
        try {
          recovered = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
            },
          });
        } catch (err2) {
          return failStart(err2);
        }
      }
      stream = recovered;
    }
    return applyStream(stream);

    function failStart(err: unknown): void {
      if (!mountedRef.current) return;
      const name = err instanceof DOMException ? err.name : "";
      setState({
        phase: "error",
        message:
          name === "NotAllowedError"
            ? "Microphone permission was denied."
            : name === "NotFoundError" || name === "OverconstrainedError"
              ? "That microphone isn't available right now — pick another in the list above."
              : "Couldn't open the microphone.",
      });
    }

    async function applyStream(stream: MediaStream) {
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      const trackLabel =
        stream.getAudioTracks()[0]?.label || deviceLabel || "System default";
      try {
        const ctx = new AudioContext();
        ctxRef.current = ctx;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const data = new Uint8Array(analyser.fftSize);
        const tick = () => {
          analyser.getByteTimeDomainData(data);
          const instant = computePeakLevel(data);
          levelRef.current = decayPeak(levelRef.current, instant);
          const pct = Math.min(100, Math.round(levelRef.current * 100));
          if (barRef.current) {
            barRef.current.style.width = `${pct}%`;
            barRef.current.classList.toggle(
              "mictest__bar--speaking",
              isSpeakingLevel(levelRef.current),
            );
          }
          if (peakRef.current) peakRef.current.textContent = `${pct}%`;
          rafRef.current = requestAnimationFrame(tick);
        };
        tick();
      } catch {
        // Analyser setup failed — the stream itself may still be usable
        // for record/playback; the bar simply stays at zero.
      }
      setState({ phase: "live", deviceLabel: trackLabel });
    }
  };

  const stop = () => {
    stopStream();
    setRecording(false);
    setPlaying(false);
    audioRef.current?.pause();
    setState({ phase: "idle" });
  };

  const record = () => {
    const stream = streamRef.current;
    if (!stream || recording) return;
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setHasRecording(false);
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream);
    } catch {
      return;
    }
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    recorder.onstop = () => {
      setRecording(false);
      if (chunks.length === 0) return;
      const blob = new Blob(chunks, { type: chunks[0]?.type || "audio/webm" });
      audioUrlRef.current = URL.createObjectURL(blob);
      if (audioRef.current) audioRef.current.src = audioUrlRef.current;
      setHasRecording(true);
    };
    recorderRef.current = recorder;
    recorder.start();
    setRecording(true);
    recordTimerRef.current = window.setTimeout(() => {
      if (recorder.state !== "inactive") recorder.stop();
    }, RECORD_MS);
  };

  const playRecording = () => {
    const audio = audioRef.current;
    if (!audio || !hasRecording) return;
    audio.currentTime = 0;
    void audio.play().catch(() => undefined);
  };

  return (
    <div className="mictest">
      <div className="mictest__head">
        <h3 className="sidebar__label">Test microphone</h3>
        <span className="mictest__peak" ref={peakRef}>
          0%
        </span>
      </div>
      <div className="mictest__track" aria-hidden>
        <div className="mictest__bar" ref={barRef} />
      </div>
      {state.phase === "live" ? (
        <p className="connections__hint">
          Listening to {state.deviceLabel} — speak and watch the bar.
        </p>
      ) : state.phase === "error" ? (
        <p className="gate__error" role="alert">
          {state.message}
        </p>
      ) : (
        <p className="connections__hint">
          Opens the selected mic directly (bypassing the room) so you can
          verify the device itself before joining.
        </p>
      )}
      <div className="room-create__row">
        {state.phase === "live" ? (
          <>
            <button
              type="button"
              className="btn btn--primary room-create__btn"
              onClick={stop}
            >
              Stop test
            </button>
            <button
              type="button"
              className="btn btn--ghost room-create__btn"
              onClick={record}
              disabled={recording}
            >
              {recording ? "Recording…" : "Record 3s"}
            </button>
            <button
              type="button"
              className="btn btn--ghost room-create__btn"
              onClick={playRecording}
              disabled={!hasRecording || recording}
            >
              Play recording
            </button>
          </>
        ) : (
          <button
            type="button"
            className="btn btn--primary room-create__btn"
            onClick={() => void start()}
            disabled={state.phase === "starting"}
          >
            {state.phase === "starting" ? "Starting…" : "Start mic test"}
          </button>
        )}
      </div>
      <audio
        ref={audioRef}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        hidden
      />
      {playing ? <p className="connections__hint">Playing your recording…</p> : null}
    </div>
  );
}
