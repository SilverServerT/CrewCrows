import {
  useEffect,
  useRef,
  type Dispatch,
  type SetStateAction,
} from "react";
import { createPortal } from "react-dom";
import {
  canRotateCrewCredentials,
  type Crew,
} from "../lib/crews";
import type { ThemeMode } from "../lib/theme";
import type { VideoQualityId } from "../lib/vdo";
import { ConnectionsSettings } from "./ConnectionsSettings";
import { WhisperSettings } from "./WhisperSettings";
import { AgentShareSettings } from "./AgentShareSettings";
import { SkillLibrarySettings } from "./SkillLibrarySettings";
import type { AgentShareSettings as AgentShareSettingsType } from "../lib/agentJobs";
import type {
  AudioFilters,
  VdoDevice,
} from "../lib/vdo";
import type { UiSoundEvent, UiSoundSettings } from "../lib/uiSounds";
import type { MuteHotkeySettings } from "../lib/muteHotkey";
import {
  AppearanceSection,
  AudioSection,
  CrewSection,
  VideoSection,
} from "./SidebarSettingsSections";

type Props = {
  open: boolean;
  onClose: () => void;
  crews: Crew[];
  activeCrewId: string;
  /** Current local display name (used for whisper owner key hints). */
  selfName?: string;
  settingsSection: string;
  onSettingsSectionChange: Dispatch<SetStateAction<string>>;
  confirmingRotate: boolean;
  onConfirmingRotateChange: Dispatch<SetStateAction<boolean>>;
  rotateAck: boolean;
  onRotateAckChange: Dispatch<SetStateAction<boolean>>;
  accent: string;
  onSelectAccent: (id: string) => void;
  themeMode: ThemeMode;
  onSelectThemeMode: (mode: ThemeMode) => void;
  time24h: boolean;
  onToggleTime24h: (enabled: boolean) => void;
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
  agentShare: AgentShareSettingsType;
  onSaveAgentShare: (settings: AgentShareSettingsType) => string | null;
  onRotateCrew: () => void;
  onReplayOnboarding?: () => void;
};

export function SidebarSettings({
  open,
  onClose,
  crews,
  activeCrewId,
  selfName,
  settingsSection,
  onSettingsSectionChange,
  confirmingRotate,
  onConfirmingRotateChange,
  rotateAck,
  onRotateAckChange,
  accent,
  onSelectAccent,
  themeMode,
  onSelectThemeMode,
  time24h,
  onToggleTime24h,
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
  agentShare,
  onSaveAgentShare,
  onRotateCrew,
  onReplayOnboarding,
}: Props) {
  const activeCrew = crews.find((c) => c.id === activeCrewId) ?? null;
  const canRotate = activeCrew !== null && canRotateCrewCredentials(activeCrew);
  const settingsPopupRef = useRef<HTMLDivElement>(null);
  const settingsScrollRef = useRef<HTMLDivElement>(null);

  const settingsSections = [
    { id: "appearance", label: "Appearance" },
    { id: "video", label: "Video" },
    { id: "audio", label: "Audio" },
    { id: "connections", label: "Connections" },
    { id: "skills", label: "Skills" },
    { id: "whisper", label: "Whisper" },
    { id: "agents", label: "Agent share" },
    ...(canRotate && activeCrew
      ? [{ id: "crew", label: "Crew" }]
      : []),
  ];

  function scrollToSettingsSection(id: string) {
    onSettingsSectionChange(id);
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    document
      .getElementById(`settings-section-${id}`)
      ?.scrollIntoView({
        behavior: reduceMotion ? "auto" : "smooth",
        block: "start",
      });
  }

  function onSettingsScroll() {
    const scroller = settingsScrollRef.current;
    if (!scroller) return;
    let current = settingsSections[0]?.id ?? "appearance";
    for (const section of settingsSections) {
      const el = document.getElementById(`settings-section-${section.id}`);
      if (el && el.offsetTop <= scroller.scrollTop + 100) current = section.id;
    }
    onSettingsSectionChange((prev) => (prev === current ? prev : current));
  }

  useEffect(() => {
    if (!open) return;
    settingsPopupRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key !== "Tab") return;
      // Basic modal trap: keep Tab inside the dialog (aria-modal).
      const popup = settingsPopupRef.current;
      if (!popup) return;
      const focusable = Array.from(
        popup.querySelectorAll<HTMLElement>(
          "a[href]:not([tabindex='-1']), button:not(:disabled):not([tabindex='-1']), input:not(:disabled):not([tabindex='-1']), select:not(:disabled):not([tabindex='-1']), textarea:not(:disabled):not([tabindex='-1']), [tabindex]:not([tabindex='-1'])",
        ),
      );
      if (focusable.length === 0) {
        e.preventDefault();
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement;
      if (e.shiftKey) {
        if (active === popup || active === first || !popup.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (
        active === last ||
        !popup.contains(active)
      ) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <>
      <div
        className="settings-backdrop"
        onClick={onClose}
        aria-hidden
      />
      <div
        ref={settingsPopupRef}
        tabIndex={-1}
        className="settings-popup"
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
      >
        <div className="settings-head">
          <h2 className="settings-title">Settings</h2>
          <div className="settings-head-actions">
            {onReplayOnboarding ? (
              <button
                type="button"
                className="btn btn--ghost settings-replay"
                title="Walk through the CrewCrows welcome tour again (uses your current settings and connections)"
                onClick={() => {
                  onClose();
                  onReplayOnboarding();
                }}
              >
                Replay welcome tour
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn--ghost settings-close"
              aria-label="Close settings"
              onClick={onClose}
            >
              ×
            </button>
          </div>
        </div>
        <div className="settings-body">
          <nav className="settings-nav" aria-label="Settings sections">
            {settingsSections.map((section) => (
              <button
                key={section.id}
                type="button"
                className={`settings-nav-btn${
                  settingsSection === section.id
                    ? " settings-nav-btn--active"
                    : ""
                }`}
                aria-current={
                  settingsSection === section.id ? "true" : undefined
                }
                onClick={() => scrollToSettingsSection(section.id)}
              >
                {section.label}
              </button>
            ))}
          </nav>
        <div
          ref={settingsScrollRef}
          className="settings-scroll"
          onScroll={onSettingsScroll}
        >
          <AppearanceSection
            accent={accent}
            onSelectAccent={onSelectAccent}
            themeMode={themeMode}
            onSelectThemeMode={onSelectThemeMode}
            time24h={time24h}
            onToggleTime24h={onToggleTime24h}
          />

          <VideoSection
            videoDevices={videoDevices}
            selectedCamId={selectedCamId}
            onSelectCam={onSelectCam}
            videoAspect={videoAspect}
            onSelectVideoAspect={onSelectVideoAspect}
            videoQuality={videoQuality}
            onSelectVideoQuality={onSelectVideoQuality}
            faceCrop={faceCrop}
            onToggleFaceCrop={onToggleFaceCrop}
            layoutPreset={layoutPreset}
            onSelectLayoutPreset={onSelectLayoutPreset}
          />

          <AudioSection
            micDevices={micDevices}
            selectedMicId={selectedMicId}
            onSelectMic={onSelectMic}
            audioFilters={audioFilters}
            onToggleAudioFilter={onToggleAudioFilter}
            soundSettings={soundSettings}
            onChangeSoundSettings={onChangeSoundSettings}
            onTestSound={onTestSound}
            muteHotkey={muteHotkey}
            onChangeMuteHotkey={onChangeMuteHotkey}
            muteHotkeyError={muteHotkeyError}
          />

          <div className="settings-group" id="settings-section-connections">
            <h2 className="sidebar__label">Connections</h2>
            <ConnectionsSettings crews={crews} />
          </div>

          <div className="settings-group" id="settings-section-skills">
            <h2 className="sidebar__label">Skill library</h2>
            <SkillLibrarySettings />
          </div>

          <div className="settings-group" id="settings-section-whisper">
            <h2 className="sidebar__label">Whisper</h2>
            <WhisperSettings
              crewRoom={activeCrew?.room ?? ""}
              ownerName={selfName}
            />
          </div>

          <div className="settings-group" id="settings-section-agents">
            <h2 className="sidebar__label">Agent share</h2>
            <AgentShareSettings
              settings={agentShare}
              crews={crews}
              onSave={onSaveAgentShare}
            />
          </div>

          {canRotate && activeCrew ? (
            <CrewSection
              activeCrew={activeCrew}
              confirmingRotate={confirmingRotate}
              onConfirmingRotateChange={onConfirmingRotateChange}
              rotateAck={rotateAck}
              onRotateAckChange={onRotateAckChange}
              onRotateCrew={onRotateCrew}
            />
          ) : null}
        </div>
        </div>
      </div>
    </>,
    document.body,
  );
}
