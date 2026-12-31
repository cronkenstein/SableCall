/*
Copyright 2024 New Vector Ltd.

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import { type VideoMediaTrack } from "@element-hq/matrixrtc-sdk";
import { animated } from "@react-spring/web";
import {
  type ComponentProps,
  type FC,
  type ReactNode,
  type SyntheticEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import classNames from "classnames";
import { Text, Tooltip } from "@vector-im/compound-web";
import {
  ErrorSolidIcon,
  PopOutIcon,
} from "@vector-im/compound-design-tokens/assets/web/icons";

import styles from "./MediaView.module.css";
import { Avatar } from "../Avatar";
import { RaisedHandIndicator } from "../reactions/RaisedHandIndicator";
import {
  showConnectionStats as showConnectionStatsSetting,
  showHandRaisedTimer,
  allowPipSetting,
  useSetting,
} from "../settings/settings";
import { type ReactionOption } from "../reactions";
import { ReactionIndicator } from "../reactions/ReactionIndicator";
import { RTCConnectionStats } from "../RTCConnectionStats";
import { getUrlParams } from "../UrlParams";
import { enterPictureInPicture } from "../hostMedia";
import { platform } from "../Platform";
import videoPlaceholder from "../graphics/video-placeholder.gif";
import { autoVideoFit } from "../utils/videoFit";
import { type Transport } from "matrix-js-sdk/lib/matrixrtc";

interface Props extends ComponentProps<typeof animated.div> {
  className?: string;
  style?: ComponentProps<typeof animated.div>["style"];
  targetWidth: number;
  targetHeight: number;
  video: VideoMediaTrack | undefined;
  /**
   * How to fit the video content inside the tile. When undefined, MediaView
   * chooses a smart default based on the aspect ratios of the tile and video.
   */
  videoFit?: "cover" | "contain";
  mirror: boolean;
  soundWaves?: boolean;
  userId: string;
  videoEnabled: boolean;
  unencryptedWarning: boolean;
  status?: ReactNode;
  showNameTags: boolean;
  nameTagLeadingIcon?: ReactNode;
  displayName: string;
  mxcAvatarUrl: string | undefined;
  avatarStyle?: "solid" | "translucent";
  background?: "solid" | "transparent";
  focusable: boolean;
  primaryButton?: ReactNode;
  raisedHandTime?: Date;
  currentReaction?: ReactionOption;
  raisedHandOnClick?: () => void;
  waitingForMedia?: boolean;
  audioStreamStats?: RTCInboundRtpStreamStats | RTCOutboundRtpStreamStats;
  videoStreamStats?: RTCInboundRtpStreamStats | RTCOutboundRtpStreamStats;
  rtcBackendIdentity?: string;
  /** When false, the host (e.g. SpotlightTile) owns the PiP control. */
  showPipButton?: boolean;
  /** Drawn over everything else in the tile, e.g. annotations on a screen share. */
  overlay?: ReactNode;
  /**
   * The member's transport, mainly for debugging purposes.
   */
  transport?: Transport;
  /**
   * Hide the video content behind a blur, keeping the stream mounted so that
   * revealing it is instant. Used for a remote screen share until the viewer
   * activates it.
   */
  blurred?: boolean;
  /**
   * Called whenever the aspect ratio of the video content becomes known or
   * otherwise changes.
   */
  setVideoAspectRatio?: (ratio: number) => void;
}

export const MediaView: FC<Props> = ({
  ref,
  className,
  style,
  targetWidth,
  targetHeight,
  video,
  videoFit,
  mirror,
  soundWaves,
  userId,
  videoEnabled,
  unencryptedWarning,
  showNameTags,
  nameTagLeadingIcon,
  displayName,
  mxcAvatarUrl,
  avatarStyle = "solid",
  background = "solid",
  focusable,
  primaryButton,
  status,
  raisedHandTime,
  currentReaction,
  raisedHandOnClick,
  waitingForMedia,
  audioStreamStats,
  videoStreamStats,
  rtcBackendIdentity,
  showPipButton: showPipButtonProp = true,
  overlay,
  transport,
  blurred = false,
  setVideoAspectRatio: setTheirVideoAspectRatio,
  ...props
}) => {
  const { t } = useTranslation();
  const [handRaiseTimerVisible] = useSetting(showHandRaisedTimer);
  const [showConnectionStats] = useSetting(showConnectionStatsSetting);
  const [allowPip] = useSetting(allowPipSetting);
  const mediaRef = useRef<HTMLDivElement | null>(null);
  const [inPictureInPicture, setInPictureInPicture] = useState(false);

  const avatarSize = Math.round(
    Math.min(targetWidth, targetHeight) *
      (soundWaves === undefined ? 0.5 : 0.38),
  );

  const [videoAspectRatio, setOurVideoAspectRatio] = useState<number>(NaN);
  const tileAspectRatio = targetWidth / targetHeight;

  // Propagate video dimensions
  const setVideoAspectRatio = (ratio: number) => {
    setOurVideoAspectRatio(ratio);
    setTheirVideoAspectRatio?.(ratio);
  };
  const videoElement = useRef<HTMLVideoElement | null>(null);
  const videoRef = (el: HTMLVideoElement | null) => {
    videoElement.current = el;
    if (el !== null) setVideoAspectRatio(el.videoWidth / el.videoHeight);
  };
  const onResize = (ev: SyntheticEvent<HTMLVideoElement>) =>
    setVideoAspectRatio(
      ev.currentTarget.videoWidth / ev.currentTarget.videoHeight,
    );
  // The SDK plays the track on the element and watches its size, so the
  // element has to be handed back before it leaves the DOM
  useEffect(() => {
    const el = videoElement.current;
    if (video === undefined || el === null) return;
    video.attach(el);
    return (): void => video.detach(el);
  }, [video]);

  // Where the host pops windows out instead (Windows), the browser has no picture
  // in picture to offer, and only a screen share pops out.
  const showPipButton =
    showPipButtonProp &&
    platform === "desktop" &&
    !getUrlParams().popoutWindow &&
    allowPip &&
    videoEnabled &&
    video !== undefined &&
    targetWidth >= 120;

  useEffect(() => {
    const onPipChange = (): void => {
      const videoEl = mediaRef.current?.querySelector("video") ?? null;
      setInPictureInPicture(document.pictureInPictureElement === videoEl);
    };
    document.addEventListener("enterpictureinpicture", onPipChange);
    document.addEventListener("leavepictureinpicture", onPipChange);
    return () => {
      document.removeEventListener("enterpictureinpicture", onPipChange);
      document.removeEventListener("leavepictureinpicture", onPipChange);
    };
  }, []);

  const onTogglePictureInPicture = useCallback(() => {
    const videoEl = mediaRef.current?.querySelector("video");
    if (!videoEl) return;
    void enterPictureInPicture(videoEl).catch(() => {
      // WKWebView may reject PiP until the video has rendered frames.
    });
  }, []);

  const warnings = unencryptedWarning && (
    <Tooltip
      label={t("common.unencrypted")}
      placement="bottom"
      isTriggerInteractive={false}
      nonInteractiveTriggerTabIndex={focusable ? undefined : -1}
    >
      <ErrorSolidIcon
        width={20}
        height={20}
        className={styles.errorIcon}
        role="img"
        aria-label={t("common.unencrypted")}
      />
    </Tooltip>
  );

  const setRefs = useCallback(
    (node: HTMLDivElement | null) => {
      mediaRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );

  return (
    <animated.div
      className={classNames(styles.media, className, {
        [styles.mirror]: mirror,
      })}
      style={style}
      ref={setRefs}
      data-testid="videoTile"
      data-video-enabled={video && videoEnabled}
      data-blurred={blurred || undefined}
      data-video-fit={
        videoFit ?? autoVideoFit(videoAspectRatio, tileAspectRatio)
      }
      data-background={background}
      {...props}
    >
      <div className={styles.bg}>
        {soundWaves !== undefined && (
          <div className={styles.waves} data-visible={soundWaves}>
            <div className={styles.wave} />
            <div className={styles.wave} />
            <div className={styles.wave} />
            <div className={styles.speakingBorder} />
          </div>
        )}
        <Avatar
          id={userId}
          name={displayName}
          size={avatarSize}
          src={mxcAvatarUrl}
          data-style={avatarStyle}
          className={styles.avatar}
          style={{ display: video && videoEnabled ? "none" : "initial" }}
        />
        {video !== undefined && (
          // A live camera has no captions to offer
          // eslint-disable-next-line jsx-a11y/media-has-caption
          <video
            // There's no reason for this to be focusable
            tabIndex={-1}
            disablePictureInPicture={!allowPip}
            style={{ display: video && videoEnabled ? "block" : "none" }}
            data-testid="video"
            data-source={video.source}
            // Set the placeholder to a small transparent image. (On Android web
            // views the default poster image is particularly ugly.)
            poster={videoPlaceholder}
            ref={videoRef}
            onResize={onResize}
          />
        )}
      </div>
      <div className={styles.fg}>
        <div className={styles.reactions}>
          {showPipButton && (
            <button
              type="button"
              className={styles.pipButton}
              aria-label={
                inPictureInPicture
                  ? t("video_tile.exit_pip", "Exit picture in picture")
                  : t("video_tile.enter_pip", "Picture in picture")
              }
              aria-pressed={inPictureInPicture}
              data-enabled={inPictureInPicture || undefined}
              onClick={onTogglePictureInPicture}
              tabIndex={focusable ? undefined : -1}
              data-testid="video_pip"
            >
              <PopOutIcon aria-hidden width={18} height={18} />
            </button>
          )}
          <RaisedHandIndicator
            raisedHandTime={raisedHandTime}
            miniature={avatarSize < 96}
            showTimer={handRaiseTimerVisible}
            onClick={raisedHandOnClick}
            tabIndex={focusable ? undefined : -1}
          />
          {currentReaction && (
            <ReactionIndicator
              miniature={avatarSize < 96}
              emoji={currentReaction.emoji}
            />
          )}
        </div>
        {waitingForMedia && (
          <div className={styles.status}>
            {t("video_tile.waiting_for_media")}
            {showConnectionStats ? " " + rtcBackendIdentity : ""}
          </div>
        )}
        {showConnectionStats && (
          <>
            <RTCConnectionStats
              audio={audioStreamStats}
              video={videoStreamStats}
              transport={transport}
              rtcBackendIdentity={rtcBackendIdentity}
            />
          </>
        )}
        {status && <div className={styles.status}>{status}</div>}
        {/* TODO: Bring this back once encryption status is less broken */}
        {/*encryptionStatus !== EncryptionStatus.Okay && (
            <div className={styles.status}>
              <Text as="span" size="sm" weight="medium" className={styles.name}>
                {encryptionStatus === EncryptionStatus.Connecting &&
                  t("e2ee_encryption_status.connecting")}
                {encryptionStatus === EncryptionStatus.KeyMissing &&
                  t("e2ee_encryption_status.key_missing")}
                {encryptionStatus === EncryptionStatus.KeyInvalid &&
                  t("e2ee_encryption_status.key_invalid")}
                {encryptionStatus === EncryptionStatus.PasswordInvalid &&
                  t("e2ee_encryption_status.password_invalid")}
              </Text>
            </div>
          )*/}
        {showNameTags && targetWidth >= 100 ? (
          <div className={styles.nameTag}>
            {nameTagLeadingIcon}
            <Text
              as="span"
              size="sm"
              weight="medium"
              className={styles.name}
              data-testid="name_tag"
            >
              {displayName}
            </Text>
            {warnings}
          </div>
        ) : (
          warnings
        )}
        {primaryButton}
      </div>
      {overlay}
    </animated.div>
  );
};

MediaView.displayName = "MediaView";
