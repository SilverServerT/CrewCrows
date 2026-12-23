import {
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import type { Crew } from "../lib/crews";
import { ACCENTS } from "../lib/accent";
import { THEME_MODES, type ThemeMode } from "../lib/theme";
import { LAYOUT_PRESETS, VIDEO_QUALITIES } from "../lib/vdo";
import type { VideoQualityId } from "../lib/vdo";
import { MicTester } from "./MicTester";
import type { AudioFilters, VdoDevice } from "../lib/vdo";
import { isVirtualCamera } from "../lib/obsCamera";
import {
  UI_SOUND_EVENT_META,
  type UiSoundEvent,
  type UiSoundSettings,
} from "../lib/uiSounds";
import {
  formatAccelerator,
  keyEventToAccelerator,
  type MuteHotkeySettings,
} from "../lib/muteHotkey";

// Radiogroup keyboard pattern: only the checked option is a tab stop;
// arrow/Home/End keys move focus and selection together (wraps).
function onRadioGroupKeyDown(
  e: ReactKeyboardEvent<HTMLDivElement>,
  ids: readonly string[],
  select: (id: string) => void,
) {
  const keys = [
    "ArrowRight",
    "ArrowDown",
    "ArrowLeft",
    "ArrowUp",
    "Home",
    "End",
  ];
  if (!keys.includes(e.key)) return;
  const radios = Array.from(
    e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]'),
  );
  const current = radios.indexOf(e.target as HTMLButtonElement);
  if (current < 0) return;
  e.preventDefault();
  let next: number;
  if (e.key === "Home") next = 0;
  else if (e.key === "End") next = radios.length - 1;
  else if (e.key === "ArrowRight" || e.key === "ArrowDown")
    next = (current + 1) % radios.length;
  else next = (current - 1 + radios.length) % radios.length;
  const id = ids[next];
  if (id === undefined) return;
  select(id);
  radios[next]?.focus();
}

type AppearanceProps = {
  accent: string;
  onSelectAccent: (id: string) => void;
  themeMode: ThemeMode;
  onSelectThemeMode: (mode: ThemeMode) => void;
  time24h: boolean;
  onToggleTime24h: (enabled: boolean) => void;
};

export function AppearanceSection({
  accent,
  onSelectAccent,
  themeMode,
  onSelectThemeMode,
  time24h,
  onToggleTime24h,
}: AppearanceProps) {
  return (
    <div className="settings-group" id="settings-section-appearance">
      <h2 className="sidebar__label">Appearance</h2>
      <h3 className="sidebar__label">Theme</h3>
      <div
        className="theme-mode-row"
        role="radiogroup"
        aria-label="Theme mode"
        onKeyDown={(e) =>
          onRadioGroupKeyDown(e, THEME_MODES, (id) =>
            onSelectThemeMode(id as ThemeMode),
          )
        }
      >
        {THEME_MODES.map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={themeMode === m}
            tabIndex={themeMode === m ? 0 : -1}
            className={`theme-mode-btn${themeMode === m ? " theme-mode-btn--active" : ""}`}
            onClick={() => onSelectThemeMode(m)}
          >
            {m === "auto" ? "Auto" : m === "dark" ? "Dark" : "Light"}
          </button>
        ))}
      </div>
      <h3 className="sidebar__label">Accent color</h3>
      <div
        className="accent-row"
        role="radiogroup"
        aria-label="Accent color"
        onKeyDown={(e) =>
          onRadioGroupKeyDown(
            e,
            ACCENTS.map((a) => a.id),
            onSelectAccent,
          )
        }
      >
        {ACCENTS.map((a) => (
          <button
            key={a.id}
            type="button"
            role="radio"
            aria-checked={a.id === accent}
            tabIndex={a.id === accent ? 0 : -1}
            aria-label={a.label}
            title={a.label}
            className={`accent-swatch${a.id === accent ? " accent-swatch--active" : ""}`}
            style={{ "--sw": a.accent } as CSSProperties}
            onClick={() => onSelectAccent(a.id)}
          />
        ))}
      </div>
      <h3 className="sidebar__label">Time format</h3>
      <div className="audio-filters">
        <label className="audio-filter">
          <input
            type="checkbox"
            checked={time24h}
            onChange={(e) => onToggleTime24h(e.target.checked)}
          />
          <span>24-hour time</span>
        </label>
      </div>
    </div>
  );
}

type VideoProps = {
  videoDevices: VdoDevice[];
  selectedCamId: string | null;
  onSelectCam: (deviceId: string | null, label: string | null) => void;
  videoAspect: string | null;
  onSelectVideoAspect: (value: string | null) => void;
  videoQuality: VideoQualityId;
  onSelectVideoQuality: (id: VideoQualityId) => void;
  faceCrop: boolean;
  onToggleFaceCrop: (enabled: boolean) => void;
  layoutPreset: string;
  onSelectLayoutPreset: (id: string) => void;
};

export function VideoSection({
  videoDevices,
  selectedCamId,
  onSelectCam,
  videoAspect,
  onSelectVideoAspect,
  videoQuality,
  onSelectVideoQuality,
  faceCrop,
  onToggleFaceCrop,
  layoutPreset,
  onSelectLayoutPreset,
}: VideoProps) {
  const physicalCameras = videoDevices.filter(
    (d) => d.deviceId !== "default" && !isVirtualCamera(d.label),
  );
  return (
    <div className="settings-group" id="settings-section-video">
      <h2 className="sidebar__label">Video &amp; camera</h2>
      <div className="settings-fields">
        <label className="field settings-field">
          <span>Camera</span>
          <select
            className="mic-select"
            aria-label="Camera"
            value={selectedCamId ?? "default"}
            onChange={(e) => {
              const opt = e.target.options[e.target.selectedIndex];
              onSelectCam(
                e.target.value === "default" ? null : e.target.value,
                e.target.value === "default" ? null : (opt?.text ?? null),
              );
            }}
            disabled={physicalCameras.length === 0}
          >
            <option value="default">
              {physicalCameras.length === 0
                ? "No physical camera (OBS is screen-share only)"
                : "System default"}
            </option>
            {physicalCameras.map((device, index) => (
              <option key={`${device.deviceId}-${index}`} value={device.deviceId}>
                {device.label || `Camera ${index + 1}`}
              </option>
            ))}
          </select>
        </label>
        <label className="field settings-field">
          <span>Quality</span>
          <select
            className="mic-select"
            aria-label="Camera quality"
            value={videoQuality}
            onChange={(e) =>
              onSelectVideoQuality(e.target.value as VideoQualityId)
            }
          >
            {VIDEO_QUALITIES.map((q) => (
              <option key={q.id} value={q.id}>
                {q.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field settings-field">
          <span>Aspect ratio</span>
          <select
            className="mic-select"
            aria-label="Video aspect ratio"
            value={videoAspect ?? "auto"}
            onChange={(e) =>
              onSelectVideoAspect(e.target.value === "auto" ? null : e.target.value)
            }
          >
            <option value="auto">Auto aspect</option>
            <option value="landscape">16:9 Landscape</option>
            <option value="1.33333">4:3</option>
            <option value="square">Square 1:1</option>
            <option value="portrait">Portrait 9:16</option>
          </select>
        </label>
      </div>
      <h3 className="sidebar__label">Mixer layout</h3>
      <div
        className="theme-mode-row"
        role="radiogroup"
        aria-label="Mixer layout"
        onKeyDown={(e) =>
          onRadioGroupKeyDown(
            e,
            LAYOUT_PRESETS.map((p) => p.id),
            onSelectLayoutPreset,
          )
        }
      >
        {LAYOUT_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            role="radio"
            aria-checked={layoutPreset === p.id}
            tabIndex={layoutPreset === p.id ? 0 : -1}
            className={`theme-mode-btn${layoutPreset === p.id ? " theme-mode-btn--active" : ""}`}
            onClick={() => onSelectLayoutPreset(p.id)}
          >
            {p.label}
          </button>
        ))}
      </div>
      <h3 className="sidebar__label">Video crop</h3>
      <div className="audio-filters">
        <label className="audio-filter">
          <input
            type="checkbox"
            checked={faceCrop}
            onChange={(e) => onToggleFaceCrop(e.target.checked)}
          />
          <span>Auto face crop</span>
        </label>
      </div>
    </div>
  );
}

type AudioProps = {
  micDevices: VdoDevice[];
  selectedMicId: string | null;
  onSelectMic: (deviceId: string | null, label: string | null) => void;
  audioFilters: AudioFilters;
  onToggleAudioFilter: (key: keyof AudioFilters, enabled: boolean) => void;
  soundSettings: UiSoundSettings;
  onChangeSoundSettings: (settings: UiSoundSettings) => void;
  onTestSound: (event: UiSoundEvent) => void;
  muteHotkey: MuteHotkeySettings;
  onChangeMuteHotkey: (settings: MuteHotkeySettings) => void;
  muteHotkeyError?: string | null;
};

export function AudioSection({
  micDevices,
  selectedMicId,
  onSelectMic,
  audioFilters,
  onToggleAudioFilter,
  soundSettings,
  onChangeSoundSettings,
  onTestSound,
  muteHotkey,
  onChangeMuteHotkey,
  muteHotkeyError,
}: AudioProps) {
  const [recordingHotkey, setRecordingHotkey] = useState(false);
  return (
    <div className="settings-group" id="settings-section-audio">
      <h2 className="sidebar__label">Audio</h2>
      <h3 className="sidebar__label">Microphone</h3>
      <select
        className="mic-select"
        aria-label="Microphone"
        value={selectedMicId ?? "default"}
        onChange={(e) => {
          const opt = e.target.options[e.target.selectedIndex];
          onSelectMic(
            e.target.value === "default" ? null : e.target.value,
            e.target.value === "default" ? null : (opt?.text ?? null),
          );
        }}
        disabled={micDevices.length === 0}
      >
        <option value="default">System default</option>
        {micDevices
          .filter((d) => d.deviceId !== "default")
          .map((device, index) => (
            <option key={`${device.deviceId}-${index}`} value={device.deviceId}>
              {device.label || `Microphone ${index + 1}`}
            </option>
          ))}
      </select>
      <MicTester
        deviceId={selectedMicId}
        deviceLabel={
          micDevices.find((d) => d.deviceId === selectedMicId)?.label ??
          null
        }
      />
      <h3 className="sidebar__label">Audio filters</h3>
      <div className="audio-filters">
          {(
            [
              ["echoCancellation", "Echo cancellation"],
              ["noiseSuppression", "Noise suppression"],
              ["autoGain", "Auto gain"],
              ["noiseGate", "Noise gate"],
              ["compressor", "Compressor"],
              ["limiter", "Limiter"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="audio-filter">
              <input
                type="checkbox"
                checked={audioFilters[key]}
                disabled={audioFilters.proAudio}
                onChange={(e) => onToggleAudioFilter(key, e.target.checked)}
              />
              <span>{label}</span>
            </label>
          ))}
          <label className="audio-filter">
            <input
              type="checkbox"
              checked={audioFilters.proAudio}
              onChange={(e) => onToggleAudioFilter("proAudio", e.target.checked)}
            />
            <span>Pro audio</span>
          </label>
        </div>
      <h3 className="sidebar__label">Mute hotkey</h3>
      <div className="audio-filters">
        <label className="audio-filter">
          <input
            type="checkbox"
            checked={muteHotkey.enabled}
            onChange={(e) =>
              onChangeMuteHotkey({
                ...muteHotkey,
                enabled: e.target.checked,
              })
            }
          />
          <span>Enable mute hotkey</span>
        </label>
        <div className="sound-volume">
          <span>Shortcut</span>
          <button
            type="button"
            className="btn btn--ghost sound-event-test"
            data-shortcut-recorder={recordingHotkey ? "true" : undefined}
            aria-label="Change mute hotkey"
            onClick={() => setRecordingHotkey(true)}
            onBlur={() => setRecordingHotkey(false)}
            onKeyDown={(e) => {
              if (!recordingHotkey) return;
              e.preventDefault();
              e.stopPropagation();
              if (e.key === "Escape") {
                setRecordingHotkey(false);
                return;
              }
              const accelerator = keyEventToAccelerator(e);
              if (accelerator) {
                onChangeMuteHotkey({ ...muteHotkey, accelerator });
                setRecordingHotkey(false);
              }
            }}
          >
            {recordingHotkey
              ? "Press shortcut…"
              : formatAccelerator(muteHotkey.accelerator)}
          </button>
        </div>
        <p className="sound-hint">
          Hold while Crew is focused to talk; tap toggles mute when another
          app (like a game) has focus. Releasing focus also releases the mic.
        </p>
        {muteHotkeyError ? (
          <p className="gate__error" role="alert">
            {muteHotkeyError}
          </p>
        ) : null}
      </div>
      <h3 className="sidebar__label">Crew sounds</h3>
      <p className="sound-hint">
        Soft notification sounds generated with ElevenLabs.
      </p>
      <div className="audio-filters">
        <label className="audio-filter">
          <input
            type="checkbox"
            checked={soundSettings.enabled}
            onChange={(e) =>
              onChangeSoundSettings({
                ...soundSettings,
                enabled: e.target.checked,
              })
            }
          />
          <span>Notification sounds</span>
        </label>
      </div>
      <div className="sound-volume">
        <label htmlFor="crew-sound-volume">Volume</label>
        <input
          id="crew-sound-volume"
          type="range"
          min={0}
          max={100}
          step={1}
          value={Math.round(soundSettings.volume * 100)}
          disabled={!soundSettings.enabled}
          aria-label="Notification sound volume"
          onChange={(e) =>
            onChangeSoundSettings({
              ...soundSettings,
              volume: Number(e.target.value) / 100,
            })
          }
        />
        <span className="sound-volume__value">
          {Math.round(soundSettings.volume * 100)}%
        </span>
      </div>
      <div className="sound-events">
        {UI_SOUND_EVENT_META.map((meta) => (
          <div className="sound-event-row" key={meta.id}>
            <label className="audio-filter" title={meta.description}>
              <input
                type="checkbox"
                checked={soundSettings.events[meta.id]}
                disabled={!soundSettings.enabled}
                onChange={(e) =>
                  onChangeSoundSettings({
                    ...soundSettings,
                    events: {
                      ...soundSettings.events,
                      [meta.id]: e.target.checked,
                    },
                  })
                }
              />
              <span>{meta.label}</span>
            </label>
            <button
              type="button"
              className="btn btn--ghost sound-event-test"
              onClick={() => onTestSound(meta.id)}
              disabled={!soundSettings.enabled}
              aria-label={`Test ${meta.label} sound`}
            >
              Test
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

type CrewSectionProps = {
  activeCrew: Crew;
  confirmingRotate: boolean;
  onConfirmingRotateChange: (confirming: boolean) => void;
  rotateAck: boolean;
  onRotateAckChange: (ack: boolean) => void;
  onRotateCrew: () => void;
};

export function CrewSection({
  activeCrew,
  confirmingRotate,
  onConfirmingRotateChange,
  rotateAck,
  onRotateAckChange,
  onRotateCrew,
}: CrewSectionProps) {
  return (
    <div className="settings-group" id="settings-section-crew">
      <h2 className="sidebar__label">Crew settings</h2>
      {confirmingRotate ? (
        <div
          className="rotate-confirm"
          role="alertdialog"
          aria-labelledby="rotate-confirm-title"
          aria-describedby="rotate-confirm-body"
        >
          <p className="rotate-confirm__title" id="rotate-confirm-title">
            Rotate room key &amp; password?
          </p>
          <p className="rotate-confirm__body" id="rotate-confirm-body">
            This gives <strong>{activeCrew.name}</strong> a brand-new
            room and password. Old invite codes and links stop
            working immediately —{" "}
            <strong>everyone in the crew will need a new invite</strong>{" "}
            from you. You&apos;ll be disconnected from any channel.
          </p>
          <label className="rotate-confirm__ack">
            <input
              type="checkbox"
              checked={rotateAck}
              autoFocus
              onChange={(e) => onRotateAckChange(e.target.checked)}
            />
            <span>Yes — my crew will need new invites</span>
          </label>
          <div className="room-create__row">
            <button
              type="button"
              className="btn btn--danger room-create__btn"
              disabled={!rotateAck}
              onClick={() => {
                onConfirmingRotateChange(false);
                onRotateAckChange(false);
                onRotateCrew();
              }}
            >
              Rotate now
            </button>
            <button
              type="button"
              className="btn btn--ghost room-create__btn"
              onClick={() => {
                onConfirmingRotateChange(false);
                onRotateAckChange(false);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="btn btn--ghost crew-rotate-btn"
          title="Generate a new room id and password for this crew (use if the old ones may be compromised)"
          onClick={() => {
            onConfirmingRotateChange(true);
            onRotateAckChange(false);
          }}
        >
          Rotate room key &amp; pass
        </button>
      )}
    </div>
  );
}
