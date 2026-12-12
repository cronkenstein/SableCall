/*
Copyright 2022-2024 New Vector Ltd.

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import {
  type ChangeEvent,
  type FC,
  type ReactNode,
  useEffect,
  useId,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  Button,
  InlineField,
  Label,
  RadioControl,
  Root as Form,
  Separator,
} from "@vector-im/compound-web";
import { type MatrixClient } from "matrix-js-sdk";

import { Modal } from "../Modal";
import styles from "./SettingsModal.module.css";
import { type Tab, TabContainer } from "../tabs/Tabs";
import { ProfileSettingsTab } from "./ProfileSettingsTab";
import { FeedbackSettingsTab } from "./FeedbackSettingsTab";
import { iosDeviceMenu$ } from "../state/MediaDevices";
import { useMediaDevices } from "../MediaDevicesContext";
import { useHostBridge } from "../HostBridge";
import {
  type Setting,
  useSetting,
  soundEffectVolume as soundEffectVolumeSetting,
  backgroundEffect as backgroundEffectSetting,
  developerMode,
  allowPipSetting,
  advancedScreenShare as advancedScreenShareSetting,
  screenShareResolution as screenShareResolutionSetting,
  screenShareFramerate as screenShareFramerateSetting,
  screenShareBitrate as screenShareBitrateSetting,
  screenShareCodec as screenShareCodecSetting,
  advancedCamera as advancedCameraSetting,
  cameraResolution as cameraResolutionSetting,
  cameraFramerate as cameraFramerateSetting,
  cameraBitrate as cameraBitrateSetting,
  cameraCodec as cameraCodecSetting,
  echoCancellationSetting,
  noiseSuppressionSetting,
  autoGainControlSetting,
  type VideoCodec,
  rnnoiseNoiseSuppression as rnnoiseNoiseSuppressionSetting,
  rnnoiseNoiseSuppressionPreset as rnnoiseNoiseSuppressionPresetSetting,
} from "./settings";
import { PreferencesSettingsTab } from "./PreferencesSettingsTab";
import { Slider } from "../Slider";
import { DeviceSelection } from "./DeviceSelection";
import { useBackgroundEffects } from "../tracks/BackgroundEffectsContext";
import {
  parseEffect,
  serializeEffect,
} from "../tracks/backgroundEffectCatalog";
import {
  DeveloperSettingsTab,
  type DeveloperSettingsSnapshot,
  type TransportInfo,
} from "./DeveloperSettingsTab";
import { FieldRow, InputField } from "../input/Input";
import { useSubmitRageshake } from "./submit-rageshake";
import { useUrlParams } from "../UrlParams";
import { useBehavior } from "../useBehavior";
import { supportsRNNoiseProcessor } from "../audio/RNNoiseProcessor";
import { VoiceEffectSettings } from "./VoiceEffectSettings";
import {
  type RNNoiseSuppressionPreset,
  rnnoiseSuppressionPresets,
} from "../audio/rnnoiseTypes";
import { type ViewModel } from "../state/ViewModel.ts";
import { outOfCallDeveloperSettingsTabViewModel } from "./DeveloperSettingsTabViewModel";

type SettingsTab =
  | "audio"
  | "video"
  | "profile"
  | "preferences"
  | "feedback"
  | "more"
  | "developer";

export type SettingsClientParts = Pick<
  MatrixClient,
  // Profile and developer tabs
  | "getUserId"
  // Profile tab
  | "getUser"
  | "setDisplayName"
  | "setAvatarUrl"
  | "uploadContent"
  // Developer tab
  | "doesServerSupportUnstableFeature"
  | "getCrypto"
  | "getDeviceId"
  | "getDomain"
  // Developer tab, to authenticate with a transport
  | "getLivekitToken"
  | "getOpenIdToken"
>;

interface Props {
  open: boolean;
  onDismiss: () => void;
  tab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  client: SettingsClientParts;
  roomId?: string;
  /** The transports the client is connected to, while in a call. */
  transports?: TransportInfo[];
  /** Only available while in a call. Used by the developer tab. */
  developerSettingsVm?: ViewModel<DeveloperSettingsSnapshot>;
  /**
   * While the user's microphone is live in a call, the voice effect preview
   * is left out: a second capture can cut the call's microphone.
   */
  inCall?: boolean;
}

export const defaultSettingsTab: SettingsTab = "audio";

// The section components below are defined at module scope on purpose: they
// used to be declared inside SettingsModal's body, which gives them a new
// component identity on every parent render. React then unmounts and
// remounts the whole section each time the modal re-renders (device
// observables, setting updates...), closing any open native <select>
// dropdown and resetting slider drags and scroll position — most visible as
// the screen share quality dropdowns instantly dismissing on WebView2.

// Generate a `Checkbox` input to turn blur on or off.
const BlurCheckbox: FC = (): ReactNode => {
  const { t } = useTranslation();
  const { supported } = useBackgroundEffects();

  // The camera menu's setting, of which this control sees only blur.
  const [effect, setEffect] = useSetting(backgroundEffectSetting);
  const blurActive = parseEffect(effect).kind === "blur";

  return (
    <>
      <h4>{t("settings.background_blur_header")}</h4>

      <FieldRow>
        <InputField
          id="activateBackgroundBlur"
          label={t("settings.background_blur_label")}
          description={
            supported ? "" : t("settings.blur_not_supported_by_browser")
          }
          type="checkbox"
          checked={blurActive}
          onChange={(b): void =>
            setEffect(
              serializeEffect({ kind: b.target.checked ? "blur" : "none" }),
            )
          }
          disabled={!supported}
        />
      </FieldRow>
    </>
  );
};

/**
 * For settings that are read once, when the call connects and the track is
 * first published, and so do nothing to a call already in progress.
 *
 * Sits with the controls rather than in the section's description. Where the
 * controls are behind an "Advanced" toggle they render below that description,
 * so by the time anyone is changing a value it has scrolled off the top.
 *
 * Deliberately not on every section: background blur goes through
 * `setProcessor` and RNNoise subscribes to its setting's `value$`, so both of
 * those do apply to a live call and must not claim otherwise.
 */
const RejoinNotice: FC = (): ReactNode => {
  const { t } = useTranslation();

  return (
    <Alert
      type="info"
      title={t(
        "settings.rejoin_notice_title",
        "Takes effect on your next call",
      )}
    >
      {t(
        "settings.rejoin_notice_description",
        "These settings are applied when you join a call. Changing them now will not alter a call you are already in — leave and rejoin for them to take effect.",
      )}
    </Alert>
  );
};

const MediaQualitySettings: FC<{
  id: string;
  header: string;
  toggleLabel: string;
  description: string;
  toggleSetting: Setting<boolean>;
  resolutionSetting: Setting<string>;
  framerateSetting: Setting<number>;
  bitrateSetting: Setting<number>;
  codecSetting: Setting<VideoCodec>;
  resolutionOptions: { value: string; label: string }[];
  bitrateRange: { min: number; max: number; step: number };
}> = ({
  id,
  header,
  toggleLabel,
  description,
  toggleSetting,
  resolutionSetting,
  framerateSetting,
  bitrateSetting,
  codecSetting,
  resolutionOptions,
  bitrateRange,
}): ReactNode => {
  const { t } = useTranslation();
  const [advancedEnabled, setAdvancedEnabled] = useSetting(toggleSetting);
  const [resolution, setResolution] = useSetting(resolutionSetting);
  const [framerate, setFramerate] = useSetting(framerateSetting);
  const [framerateRaw, setFramerateRaw] = useState(framerate);
  const [bitrate, setBitrate] = useSetting(bitrateSetting);
  const [bitrateRaw, setBitrateRaw] = useState(bitrate);
  const [codec, setCodec] = useSetting(codecSetting);

  return (
    <>
      <h4>{header}</h4>
      <FieldRow>
        <InputField
          id={`${id}Toggle`}
          label={toggleLabel}
          description={description}
          type="checkbox"
          checked={advancedEnabled}
          onChange={(e): void => setAdvancedEnabled(e.target.checked)}
        />
      </FieldRow>
      {advancedEnabled && (
        <>
          <RejoinNotice />
          <div className={styles.volumeSlider}>
            <label htmlFor={`${id}Resolution`}>
              {t("settings.resolution_label", "Resolution")}
            </label>
            <select
              id={`${id}Resolution`}
              value={resolution}
              onChange={(e): void => setResolution(e.target.value)}
            >
              {resolutionOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.volumeSlider}>
            <label>
              {t("settings.framerate_label", "Framerate")}
              {": "}
              <span className={styles.settingValue}>{framerateRaw} fps</span>
            </label>
            <Slider
              label={t("settings.framerate_label", "Framerate")}
              value={framerateRaw}
              onValueChange={setFramerateRaw}
              onValueCommit={setFramerate}
              min={5}
              max={60}
              step={5}
              tooltipFormatter={(v): string => `${v} fps`}
            />
          </div>
          <div className={styles.volumeSlider}>
            <label>
              {t("settings.bitrate_label", "Bitrate")}
              {": "}
              <span className={styles.settingValue}>
                {(bitrateRaw / 1_000_000).toFixed(1)} Mbps
              </span>
            </label>
            <Slider
              label={t("settings.bitrate_label", "Bitrate")}
              value={bitrateRaw}
              onValueChange={setBitrateRaw}
              onValueCommit={setBitrate}
              min={bitrateRange.min}
              max={bitrateRange.max}
              step={bitrateRange.step}
              tooltipFormatter={(v): string =>
                `${(v / 1_000_000).toFixed(1)} Mbps`
              }
            />
          </div>
          <div className={styles.volumeSlider}>
            <label htmlFor={`${id}Codec`}>
              {t("settings.codec_label", "Codec")}
            </label>
            <select
              id={`${id}Codec`}
              value={codec}
              onChange={(e): void => setCodec(e.target.value as VideoCodec)}
            >
              <option value="vp8">VP8</option>
              <option value="vp9">VP9</option>
              <option value="h264">H.264</option>
              <option value="av1">AV1</option>
            </select>
          </div>
        </>
      )}
    </>
  );
};

const RNNoiseCheckbox: FC = (): ReactNode => {
  const { t } = useTranslation();
  const supported = supportsRNNoiseProcessor();
  const [rnnoiseEnabled, setRnnoiseEnabled] = useSetting(
    rnnoiseNoiseSuppressionSetting,
  );
  const [rnnoisePreset, setRnnoisePreset] = useSetting(
    rnnoiseNoiseSuppressionPresetSetting,
  );
  const rnnoisePresetGroup = useId();

  const onPresetChange = (e: ChangeEvent<HTMLInputElement>): void => {
    setRnnoisePreset(e.target.value as RNNoiseSuppressionPreset);
  };

  const presetLabelByPreset: Record<RNNoiseSuppressionPreset, string> = {
    conservative: t("settings.audio_tab.rnnoise_preset_conservative"),
    balanced: t("settings.audio_tab.rnnoise_preset_balanced"),
    strong: t("settings.audio_tab.rnnoise_preset_strong"),
  };
  const effectiveRnnoiseEnabled = supported && !!rnnoiseEnabled;

  return (
    <>
      <h4>{t("settings.audio_tab.rnnoise_header")}</h4>
      <FieldRow>
        <InputField
          id="activateRNNoiseSuppression"
          label={t("settings.audio_tab.rnnoise_label")}
          description={
            supported ? "" : t("settings.audio_tab.rnnoise_not_supported")
          }
          type="checkbox"
          checked={effectiveRnnoiseEnabled}
          onChange={(e): void => setRnnoiseEnabled(e.target.checked)}
          disabled={!supported}
        />
      </FieldRow>
      {effectiveRnnoiseEnabled && (
        <>
          <p>{t("settings.audio_tab.rnnoise_preset_description")}</p>
          {rnnoiseSuppressionPresets.map((preset) => (
            <InlineField
              key={preset}
              name={rnnoisePresetGroup}
              control={
                <RadioControl
                  checked={rnnoisePreset === preset}
                  value={preset}
                  onChange={onPresetChange}
                  disabled={!supported}
                />
              }
            >
              <Label>{presetLabelByPreset[preset]}</Label>
            </InlineField>
          ))}
        </>
      )}
    </>
  );
};

const AudioProcessingSettings: FC = (): ReactNode => {
  const { t } = useTranslation();
  const [echoCancellation, setEchoCancellation] = useSetting(
    echoCancellationSetting,
  );
  const [noiseSuppression, setNoiseSuppression] = useSetting(
    noiseSuppressionSetting,
  );
  const [autoGainControl, setAutoGainControl] = useSetting(
    autoGainControlSetting,
  );
  const [rnnoiseEnabled] = useSetting(rnnoiseNoiseSuppressionSetting);
  const rnnoiseSupported = supportsRNNoiseProcessor();
  const rnnoiseOverridesNative = rnnoiseEnabled && rnnoiseSupported;

  return (
    <>
      <h4>{t("settings.audio_processing_header", "Audio processing")}</h4>
      <RejoinNotice />
      <FieldRow>
        <InputField
          id="echoCancellation"
          label={t("settings.echo_cancellation_label", "Echo cancellation")}
          type="checkbox"
          checked={echoCancellation}
          onChange={(e): void => setEchoCancellation(e.target.checked)}
        />
      </FieldRow>
      <FieldRow>
        <InputField
          id="noiseSuppression"
          label={t("settings.noise_suppression_label", "Noise suppression")}
          description={
            rnnoiseOverridesNative
              ? t(
                  "settings.noise_suppression_rnnoise_override",
                  "Overridden by RNNoise.",
                )
              : ""
          }
          type="checkbox"
          checked={!rnnoiseOverridesNative && noiseSuppression}
          onChange={(e): void => setNoiseSuppression(e.target.checked)}
          disabled={rnnoiseOverridesNative}
        />
      </FieldRow>
      <FieldRow>
        <InputField
          id="autoGainControl"
          label={t(
            "settings.auto_gain_control_label",
            "Automatic gain control",
          )}
          type="checkbox"
          checked={autoGainControl}
          onChange={(e): void => setAutoGainControl(e.target.checked)}
        />
      </FieldRow>
    </>
  );
};

const PipSetting: FC = (): ReactNode => {
  const { t } = useTranslation();
  const [allowPip, setAllowPip] = useSetting(allowPipSetting);

  return (
    <>
      <FieldRow>
        <InputField
          id="allowPip"
          label={t(
            "settings.allow_pip_label",
            "Allow Browser Picture In Picture",
          )}
          type="checkbox"
          checked={allowPip}
          onChange={(e): void => setAllowPip(e.target.checked)}
        />
      </FieldRow>
    </>
  );
};

export const SettingsModal: FC<Props> = ({
  open,
  onDismiss,
  tab,
  onTabChange,
  client,
  roomId,
  transports,
  developerSettingsVm,
  inCall = false,
}) => {
  const { t } = useTranslation();

  const devices = useMediaDevices();
  useEffect(() => {
    if (open) devices.requestDeviceNames(); // No-op after the first call
  }, [open, devices]);

  const [soundVolume, setSoundVolume] = useSetting(soundEffectVolumeSetting);
  const [soundVolumeRaw, setSoundVolumeRaw] = useState(soundVolume);
  const [showDeveloperSettingsTab] = useSetting(developerMode);

  const { available: isRageshakeAvailable } = useSubmitRageshake();

  // For controlled devices, we will not show the input section:
  // Controlled media devices are used on mobile platforms, where input and output are grouped into
  // a single device. These are called "headset" or "speaker" (or similar) but contain both input and output.
  // On EC, we decided that it is less confusing for the user if they see those options in the output section
  // rather than the input section.
  const { controlledAudioDevices } = useUrlParams();
  const hostBridge = useHostBridge();
  // If we are on iOS we will show a button to open the native audio device picker.
  const iosDeviceMenu = useBehavior(iosDeviceMenu$);

  const audioTab: Tab<SettingsTab> = {
    key: "audio",
    name: t("common.audio"),
    content: (
      <>
        <Form>
          {!controlledAudioDevices && (
            <DeviceSelection
              device={devices.audioInput}
              title={t("settings.devices.microphone")}
              numberedLabel={(n) =>
                t("settings.devices.microphone_numbered", { n })
              }
            />
          )}
          {iosDeviceMenu && controlledAudioDevices && (
            <Button
              onClick={(e): void => {
                e.preventDefault();
                window.controls.showNativeAudioDevicePicker?.();
                // call deprecated method for backwards compatibility.
                window.controls.showNativeOutputDevicePicker?.();
              }}
            >
              {t("settings.devices.change_device_button")}
            </Button>
          )}
          <DeviceSelection
            device={devices.audioOutput}
            title={t("settings.devices.speaker")}
            numberedLabel={(n) => t("settings.devices.speaker_numbered", { n })}
          />

          <div className={styles.volumeSlider}>
            <label>
              {t("settings.audio_tab.effect_volume_label")}
              {": "}
              <span className={styles.settingValue}>
                {Math.round(soundVolumeRaw * 100)}%
              </span>
            </label>
            <p>{t("settings.audio_tab.effect_volume_description")}</p>
            <Slider
              label={t("video_tile.volume")}
              value={soundVolumeRaw}
              onValueChange={setSoundVolumeRaw}
              onValueCommit={setSoundVolume}
              min={0}
              max={1}
              step={0.01}
            />
          </div>
          <Separator />
          <RNNoiseCheckbox />
          <Separator />
          <VoiceEffectSettings inCall={inCall} />
        </Form>
        <Separator />
        <AudioProcessingSettings />
      </>
    ),
  };

  const videoTab: Tab<SettingsTab> = {
    key: "video",
    name: t("common.video"),
    content: (
      <>
        <PipSetting />
        <Form>
          <DeviceSelection
            device={devices.videoInput}
            title={t("settings.devices.camera")}
            numberedLabel={(n) => t("settings.devices.camera_numbered", { n })}
          />
        </Form>
        <Separator />
        <BlurCheckbox />
        <Separator />
        <MediaQualitySettings
          id="camera"
          header={t("settings.camera_header", "Camera quality")}
          toggleLabel={t(
            "settings.advanced_camera_label",
            "Advanced camera settings",
          )}
          description={t(
            "settings.advanced_camera_description",
            "Configure resolution, framerate, bitrate, and codec for camera video.",
          )}
          toggleSetting={advancedCameraSetting}
          resolutionSetting={cameraResolutionSetting}
          framerateSetting={cameraFramerateSetting}
          bitrateSetting={cameraBitrateSetting}
          codecSetting={cameraCodecSetting}
          resolutionOptions={[
            { value: "640x360", label: "360p" },
            { value: "960x540", label: "540p" },
            { value: "1280x720", label: "720p" },
            { value: "1920x1080", label: "1080p" },
            { value: "2560x1440", label: "1440p" },
          ]}
          bitrateRange={{ min: 200_000, max: 8_000_000, step: 100_000 }}
        />
        <Separator />
        <MediaQualitySettings
          id="screenShare"
          header={t("settings.screen_share_header", "Screen sharing")}
          toggleLabel={t(
            "settings.advanced_screen_share_label",
            "Advanced screen share settings",
          )}
          description={t(
            "settings.advanced_screen_share_description",
            "Configure resolution, framerate, bitrate, and codec for screen sharing",
          )}
          toggleSetting={advancedScreenShareSetting}
          resolutionSetting={screenShareResolutionSetting}
          framerateSetting={screenShareFramerateSetting}
          bitrateSetting={screenShareBitrateSetting}
          codecSetting={screenShareCodecSetting}
          resolutionOptions={[
            { value: "1024x576", label: "576p" },
            { value: "1280x720", label: "720p" },
            { value: "1920x1080", label: "1080p" },
            { value: "2560x1440", label: "1440p" },
            { value: "3840x2160", label: "4K" },
          ]}
          bitrateRange={{ min: 500_000, max: 15_000_000, step: 500_000 }}
        />
      </>
    ),
  };

  const preferencesTab: Tab<SettingsTab> = {
    key: "preferences",
    name: t("common.preferences"),
    content: <PreferencesSettingsTab />,
  };

  const profileTab: Tab<SettingsTab> = {
    key: "profile",
    name: t("common.profile"),
    content: <ProfileSettingsTab client={client} />,
  };

  const feedbackTab: Tab<SettingsTab> = {
    key: "feedback",
    name: t("settings.feedback_tab_title"),
    content: <FeedbackSettingsTab roomId={roomId} />,
  };

  const developerTab: Tab<SettingsTab> = {
    key: "developer",
    name: t("settings.developer_tab_title"),
    content: (
      <DeveloperSettingsTab
        env={import.meta.env}
        client={client}
        transports={transports}
        roomId={roomId}
        vm={developerSettingsVm ?? outOfCallDeveloperSettingsTabViewModel}
      />
    ),
  };

  const tabs = [audioTab, videoTab];
  // The profile is only ours to edit when the account is ours
  if (hostBridge.supportsProfileChanges) tabs.push(profileTab);
  tabs.push(preferencesTab);
  if (isRageshakeAvailable || import.meta.env.VITE_PACKAGE === "full") {
    // for full package we want to show the analytics consent checkbox
    // even if rageshake is not available
    tabs.push(feedbackTab);
  }
  if (showDeveloperSettingsTab) tabs.push(developerTab);

  return (
    <Modal
      title={t("common.settings")}
      className={styles.settingsModal}
      open={open}
      onDismiss={onDismiss}
      tabbed
    >
      <TabContainer
        label={t("common.settings")}
        tab={tab}
        onTabChange={onTabChange}
        tabs={tabs}
      />
    </Modal>
  );
};
