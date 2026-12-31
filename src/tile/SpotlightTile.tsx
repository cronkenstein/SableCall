/*
Copyright 2024 New Vector Ltd.

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import {
  type ComponentProps,
  createContext,
  type FC,
  type KeyboardEvent as ReactKeyboardEvent,
  type Ref,
  type RefAttributes,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ExpandIcon,
  CollapseIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  VolumeOffIcon,
  VolumeOnIcon,
  VolumeOffSolidIcon,
  VolumeOnSolidIcon,
  EditIcon,
  PopOutIcon,
  VisibilityOffIcon,
} from "@vector-im/compound-design-tokens/assets/web/icons";
import { animated } from "@react-spring/web";
import { BehaviorSubject, type Observable, map } from "rxjs";
import { useTranslation } from "react-i18next";
import classNames from "classnames";
import { type VideoMediaTrack } from "@element-hq/matrixrtc-sdk";
import { Menu, MenuItem, Text } from "@vector-im/compound-web";

import FullScreenMaximiseIcon from "../icons/FullScreenMaximise.svg?react";
import FullScreenMinimiseIcon from "../icons/FullScreenMinimise.svg?react";
import { MediaView } from "./MediaView";
import styles from "./SpotlightTile.module.css";
import { useInitial } from "../useInitial";
import { useMergedRefs } from "../useMergedRefs";
import { useReactiveState } from "../useReactiveState";
import { useLatest } from "../useLatest";
import { type SpotlightTileViewModel } from "../state/TileViewModel";
import { useBehavior } from "../useBehavior";
import { type MemberMediaViewModel } from "../state/media/MemberMediaViewModel";
import { type LocalUserMediaViewModel } from "../state/media/LocalUserMediaViewModel";
import { allowPipSetting, useSetting } from "../settings/settings";
import {
  enterPictureInPicture,
  isDocumentFullscreen,
  subscribeHostFullscreenChanges,
  toggleHostAwareFullscreen,
} from "../hostMedia";
import { type RemoteUserMediaViewModel } from "../state/media/RemoteUserMediaViewModel";
import { type UserMediaViewModel } from "../state/media/UserMediaViewModel";
import { type ScreenShareViewModel } from "../state/media/ScreenShareViewModel";
import { type RemoteScreenShareViewModel } from "../state/media/RemoteScreenShareViewModel";
import { type MediaViewModel } from "../state/media/MediaViewModel";
import { Slider } from "../Slider";
import { platform } from "../Platform";
import { getUrlParams } from "../UrlParams";
import {
  openScreenSharePopout,
  type ScreenSharePopout,
} from "../screenSharePopout";
import {
  AnnotationLayer,
  useAnnotationBus,
} from "../annotations/AnnotationLayer";
import { type RingingMediaViewModel } from "../state/media/RingingMediaViewModel";
import { RingingStatus } from "./RingingStatus";
import { type Transport } from "matrix-js-sdk/lib/matrixrtc";

/**
 * How recently the user must have interacted (wheel, touch, pointer, keys,
 * or the next/back buttons) for a scroll-snap position change to count as
 * user-initiated. WebKit's momentum scrolling keeps emitting wheel events
 * throughout, so real swipes continuously refresh the window. Kept short —
 * and consumed once used — because WebKit's spontaneous re-snap fires
 * immediately after a navigation settles (restoring the snap classes is
 * itself the layout change that triggers it), well inside any window that
 * merely measures time since the initiating click.
 */
const SCROLL_INTENT_MS = 300;

/** Which of the spotlight's media, if any, is being drawn on. */
const DrawingMediaContext = createContext<string | null>(null);

interface SpotlightItemBaseProps {
  ref?: Ref<HTMLDivElement>;
  className?: string;
  "data-id": string;
  targetWidth: number;
  targetHeight: number;
  userId: string;
  displayName: string;
  mxcAvatarUrl: string | undefined;
  showNameTags: boolean;
  background: "solid" | "transparent";
  focusable: boolean;
  "aria-hidden"?: boolean;
  setVideoAspectRatio?: (ratio: number) => void;
}

interface SpotlightMemberMediaItemBaseProps extends SpotlightItemBaseProps {
  video: VideoMediaTrack | undefined;
  unencryptedWarning: boolean;
  transport: Transport | undefined;
}

interface SpotlightUserMediaItemBaseProps extends SpotlightMemberMediaItemBaseProps {
  videoEnabled: boolean;
  soundWaves: boolean | undefined;
}

interface SpotlightLocalUserMediaItemProps extends SpotlightUserMediaItemBaseProps {
  vm: LocalUserMediaViewModel;
}

const SpotlightLocalUserMediaItem: FC<SpotlightLocalUserMediaItemProps> = ({
  vm,
  ...props
}) => {
  const mirror = useBehavior(vm.mirror$);
  return <MediaView mirror={mirror} showPipButton={false} {...props} />;
};

SpotlightLocalUserMediaItem.displayName = "SpotlightLocalUserMediaItem";

interface SpotlightRemoteUserMediaItemProps extends SpotlightUserMediaItemBaseProps {
  vm: RemoteUserMediaViewModel;
}

const SpotlightRemoteUserMediaItem: FC<SpotlightRemoteUserMediaItemProps> = ({
  vm,
  ...props
}) => {
  const waitingForMedia = useBehavior(vm.waitingForMedia$);
  return (
    <MediaView
      waitingForMedia={waitingForMedia}
      mirror={false}
      showPipButton={false}
      {...props}
    />
  );
};

interface SpotlightUserMediaItemProps extends SpotlightMemberMediaItemBaseProps {
  vm: UserMediaViewModel;
}

const SpotlightUserMediaItem: FC<SpotlightUserMediaItemProps> = ({
  vm,
  targetWidth,
  targetHeight,
  ...props
}) => {
  const videoEnabled = useBehavior(vm.videoEnabled$);
  const speaking = useBehavior(vm.speaking$);

  const baseProps: SpotlightUserMediaItemBaseProps &
    RefAttributes<HTMLDivElement> = {
    setVideoAspectRatio: vm.setVideoAspectRatio,
    videoEnabled,
    soundWaves: props.background === "transparent" ? speaking : undefined,
    targetWidth,
    targetHeight,
    ...props,
  };

  return vm.local ? (
    <SpotlightLocalUserMediaItem vm={vm} {...baseProps} />
  ) : (
    <SpotlightRemoteUserMediaItem vm={vm} {...baseProps} />
  );
};

SpotlightUserMediaItem.displayName = "SpotlightUserMediaItem";

interface SpotlightScreenShareItemProps extends SpotlightMemberMediaItemBaseProps {
  vm: ScreenShareViewModel;
  videoEnabled: boolean;
  /**
   * Hide the share's content behind a blur until the viewer activates it
   * (remote shares only).
   */
  blurred?: boolean;
}

const SpotlightScreenShareItem: FC<SpotlightScreenShareItemProps> = ({
  vm,
  ...props
}) => {
  const drawingMediaId = useContext(DrawingMediaContext);
  return (
    <MediaView
      videoFit="contain"
      mirror={false}
      showPipButton={false}
      overlay={
        <AnnotationLayer
          shareKey={vm.id}
          drawing={drawingMediaId === vm.id}
          fit="contain"
        />
      }
      {...props}
    />
  );
};

interface SpotlightRemoteScreenShareItemProps extends SpotlightMemberMediaItemBaseProps {
  vm: RemoteScreenShareViewModel;
}

const SpotlightRemoteScreenShareItem: FC<
  SpotlightRemoteScreenShareItemProps
> = ({ vm, ...props }) => {
  const { t } = useTranslation();
  const videoEnabled = useBehavior(vm.videoEnabled$);
  const activated = useBehavior(vm.activated$);
  const onActivate = useCallback(() => vm.setActivated(true), [vm]);
  const onActivateKeydown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        onActivate();
      }
    },
    [onActivate],
  );
  return (
    <SpotlightScreenShareItem
      vm={vm}
      videoEnabled={videoEnabled}
      blurred={!activated}
      {...(activated
        ? {}
        : {
            role: "button",
            tabIndex: 0,
            onClick: onActivate,
            onKeyDown: onActivateKeydown,
            "aria-label": t(
              "video_tile.screen_share_activate",
              "Activate the screen share",
            ),
            "data-testid": "spotlight_screen_share_blurred",
          })}
      {...props}
    />
  );
};

interface SpotlightMemberMediaItemProps extends SpotlightItemBaseProps {
  vm: MemberMediaViewModel;
}

const SpotlightMemberMediaItem: FC<SpotlightMemberMediaItemProps> = ({
  vm,
  ...props
}) => {
  const video = useBehavior(vm.video$);
  const unencryptedWarning = useBehavior(vm.unencryptedWarning$);
  const transport = useBehavior(vm.transport$);

  const baseProps: SpotlightMemberMediaItemBaseProps &
    RefAttributes<HTMLDivElement> = {
    video: video ?? undefined,
    unencryptedWarning,
    transport,
    ...props,
  };

  if (vm.type === "user")
    return <SpotlightUserMediaItem vm={vm} {...baseProps} />;
  return vm.local ? (
    <SpotlightScreenShareItem vm={vm} videoEnabled {...baseProps} />
  ) : (
    <SpotlightRemoteScreenShareItem vm={vm} {...baseProps} />
  );
};

interface SpotlightRingingMediaItemProps extends SpotlightItemBaseProps {
  vm: RingingMediaViewModel;
  showStatus: boolean;
}

const SpotlightRingingMediaItem: FC<SpotlightRingingMediaItemProps> = ({
  vm,
  showStatus,
  ...props
}) => {
  return (
    <MediaView
      video={undefined}
      unencryptedWarning={false}
      status={
        showStatus && (
          <Text as="span" size="md" weight="medium">
            <RingingStatus vm={vm} />
          </Text>
        )
      }
      avatarStyle="translucent"
      videoEnabled={false}
      mirror={false}
      showPipButton={false}
      {...props}
    />
  );
};

interface SpotlightItemProps {
  ref?: Ref<HTMLDivElement>;
  vm: MediaViewModel;
  /**
   * The width this tile will have once its animations have settled.
   */
  targetWidth: number;
  /**
   * The height this tile will have once its animations have settled.
   */
  targetHeight: number;
  showNameTags: boolean;
  showRingingStatus: boolean;
  background: "solid" | "transparent";
  focusable: boolean;
  intersectionObserver$: Observable<IntersectionObserver>;
  /**
   * Whether this item should act as a scroll snapping point.
   */
  snap: boolean;
  className?: string;
  "aria-hidden"?: boolean;
}

const SpotlightItem: FC<SpotlightItemProps> = ({
  ref: theirRef,
  vm,
  targetWidth,
  targetHeight,
  showNameTags,
  showRingingStatus,
  background,
  focusable,
  intersectionObserver$,
  snap,
  className,
  "aria-hidden": ariaHidden,
}) => {
  const ourRef = useRef<HTMLDivElement | null>(null);

  const ref = useMergedRefs(ourRef, theirRef);
  const displayName = useBehavior(vm.displayName$);
  const mxcAvatarUrl = useBehavior(vm.mxcAvatarUrl$);

  // Hook this item up to the intersection observer
  useEffect(() => {
    const element = ourRef.current!;
    let prevIo: IntersectionObserver | null = null;
    const subscription = intersectionObserver$.subscribe((io) => {
      prevIo?.unobserve(element);
      io.observe(element);
      prevIo = io;
    });
    return (): void => {
      subscription.unsubscribe();
      prevIo?.unobserve(element);
    };
  }, [intersectionObserver$]);

  const baseProps: SpotlightItemBaseProps & RefAttributes<HTMLDivElement> = {
    ref,
    "data-id": vm.id,
    className: classNames(className, styles.item, { [styles.snap]: snap }),
    targetWidth,
    targetHeight,
    userId: vm.userId,
    displayName,
    mxcAvatarUrl,
    showNameTags,
    background,
    focusable,
    "aria-hidden": ariaHidden,
  };

  return vm.type === "ringing" ? (
    <SpotlightRingingMediaItem
      vm={vm}
      showStatus={showRingingStatus}
      {...baseProps}
    />
  ) : (
    <SpotlightMemberMediaItem vm={vm} {...baseProps} />
  );
};

SpotlightItem.displayName = "SpotlightItem";

interface ScreenShareVolumeButtonProps {
  vm: RemoteScreenShareViewModel;
}

const ScreenShareVolumeButton: FC<ScreenShareVolumeButtonProps> = ({ vm }) => {
  const { t } = useTranslation();

  const audioEnabled = useBehavior(vm.audioEnabled$);
  const playbackMuted = useBehavior(vm.playbackMuted$);
  const playbackVolume = useBehavior(vm.playbackVolume$);

  const VolumeIcon = playbackMuted ? VolumeOffIcon : VolumeOnIcon;
  const VolumeSolidIcon = playbackMuted
    ? VolumeOffSolidIcon
    : VolumeOnSolidIcon;

  const [volumeMenuOpen, setVolumeMenuOpen] = useState(false);
  const onMuteButtonClick = useCallback(() => vm.togglePlaybackMuted(), [vm]);
  const onVolumeChange = useCallback(
    (v: number) => vm.adjustPlaybackVolume(v),
    [vm],
  );
  const onVolumeCommit = useCallback(() => vm.commitPlaybackVolume(), [vm]);

  return (
    audioEnabled && (
      <Menu
        open={volumeMenuOpen}
        onOpenChange={setVolumeMenuOpen}
        title={t("video_tile.screen_share_volume")}
        side="top"
        align="end"
        trigger={
          <button
            className={styles.expand}
            aria-label={t("video_tile.screen_share_volume")}
          >
            <VolumeSolidIcon aria-hidden width={20} height={20} />
          </button>
        }
      >
        <MenuItem
          as="div"
          className={styles.volumeMenuItem}
          onSelect={null}
          label={null}
          hideChevron={true}
        >
          <button className={styles.menuMuteButton} onClick={onMuteButtonClick}>
            <VolumeIcon aria-hidden width={24} height={24} />
          </button>
          <Slider
            className={styles.volumeSlider}
            label={t("video_tile.volume")}
            value={playbackVolume}
            min={0}
            max={1}
            step={0.01}
            onValueChange={onVolumeChange}
            onValueCommit={onVolumeCommit}
          />
        </MenuItem>
      </Menu>
    )
  );
};

/**
 * The controls for a remote screen share the viewer has activated: the volume
 * control plus a toggle to hide it again. While the share is hidden these
 * stay out of the way — the blurred box itself is the tap target to activate
 * it.
 */
interface RemoteScreenShareControlsProps {
  vm: RemoteScreenShareViewModel;
  focusable: boolean;
  onHidden: () => void;
}

const RemoteScreenShareControls: FC<RemoteScreenShareControlsProps> = ({
  vm,
  focusable,
  onHidden,
}) => {
  const { t } = useTranslation();
  const activated = useBehavior(vm.activated$);
  if (!activated) return null;
  return (
    <>
      <ScreenShareVolumeButton vm={vm} />
      <button
        type="button"
        className={classNames(styles.expand)}
        aria-label={t("video_tile.screen_share_hide", "Hide the screen share")}
        onClick={() => {
          vm.setActivated(false);
          onHidden();
        }}
        tabIndex={focusable ? undefined : -1}
        data-testid="spotlight_screen_share_hide"
      >
        <VisibilityOffIcon aria-hidden width={20} height={20} />
      </button>
    </>
  );
};

/**
 * The top-right draw and pop-out controls for an activated remote screen
 * share; a hidden share has nothing to draw on or pop out.
 */
interface RemoteScreenShareTopControlsProps {
  vm: RemoteScreenShareViewModel;
  showPopout: boolean;
  showDraw: boolean;
  drawing: boolean;
  poppedOut: boolean;
  onToggleDrawing: () => void;
  onTogglePopout: () => void;
  focusable: boolean;
}

const RemoteScreenShareTopControls: FC<RemoteScreenShareTopControlsProps> = ({
  vm,
  showPopout,
  showDraw,
  drawing,
  poppedOut,
  onToggleDrawing,
  onTogglePopout,
  focusable,
}) => {
  const { t } = useTranslation();
  const activated = useBehavior(vm.activated$);
  if (!activated) return null;
  return (
    <>
      {showDraw && (
        <button
          type="button"
          className={classNames(styles.expand)}
          aria-label={
            drawing
              ? t("video_tile.annotate_stop", "Stop drawing")
              : t("video_tile.annotate", "Draw on the screen")
          }
          aria-pressed={drawing}
          data-enabled={drawing || undefined}
          onClick={onToggleDrawing}
          tabIndex={focusable ? undefined : -1}
          data-testid="spotlight_draw"
        >
          <EditIcon aria-hidden width={20} height={20} />
        </button>
      )}
      {showPopout && (
        <button
          type="button"
          className={classNames(styles.expand)}
          aria-label={
            poppedOut
              ? t("video_tile.screen_share_popin", "Put the screen back")
              : t("video_tile.screen_share_popout", "Pop out the screen")
          }
          aria-pressed={poppedOut}
          onClick={onTogglePopout}
          tabIndex={focusable ? undefined : -1}
          data-testid="spotlight_popout"
        >
          <PopOutIcon aria-hidden width={20} height={20} />
        </button>
      )}
    </>
  );
};

interface Props {
  ref?: Ref<HTMLDivElement>;
  vm: SpotlightTileViewModel;
  expanded: boolean;
  onToggleExpanded: (() => void) | null;
  targetWidth: number;
  targetHeight: number;
  showIndicators: boolean;
  showNameTags: boolean;
  showRingingStatus: boolean;
  focusable: boolean;
  className?: string;
  /**
   * CSS class of the individual spotlight items.
   */
  itemClassName?: string;
  style?: ComponentProps<typeof animated.div>["style"];
}

export const SpotlightTile: FC<Props> = ({
  ref: theirRef,
  vm,
  expanded,
  onToggleExpanded,
  targetWidth,
  targetHeight,
  showIndicators,
  showNameTags,
  showRingingStatus,
  focusable = true,
  className,
  itemClassName,
  style,
}) => {
  const { t } = useTranslation();
  const root$ = useInitial(
    () => new BehaviorSubject<HTMLDivElement | null>(null),
  );
  const domRef = useRef<HTMLDivElement | null>(null);
  const ourRef = useCallback(
    (root: HTMLDivElement | null) => {
      domRef.current = root;
      root$.next(root);
    },
    [root$],
  );
  const ref = useMergedRefs(ourRef, theirRef);
  const maximised = useBehavior(vm.maximised$);
  const background = useBehavior(vm.background$);
  const media = useBehavior(vm.media$);
  const [visibleId, setVisibleId] = useState<string | undefined>(media[0]?.id);
  const latestMedia = useLatest(media);
  const latestVisibleId = useLatest(visibleId);
  const visibleIndex = media.findIndex((vm) => vm.id === visibleId);
  const visibleMedia = media.at(visibleIndex);
  const canGoBack = visibleIndex > 0;
  const canGoToNext = visibleIndex !== -1 && visibleIndex < media.length - 1;

  const [allowPip] = useSetting(allowPipSetting);
  const { popoutWindow } = getUrlParams();
  const [hostFullscreen, setHostFullscreen] = useState(false);
  const [inPictureInPicture, setInPictureInPicture] = useState(false);
  const [popout, setPopout] = useState<{
    mediaId: string;
    handle: ScreenSharePopout;
  } | null>(null);

  const isFullscreen = useCallback((): boolean => {
    return isDocumentFullscreen() || hostFullscreen;
  }, [hostFullscreen]);

  const FullScreenIcon = isFullscreen()
    ? FullScreenMinimiseIcon
    : FullScreenMaximiseIcon;

  const onToggleFullscreen = useCallback(() => {
    void toggleHostAwareFullscreen(hostFullscreen).then(setHostFullscreen);
  }, [hostFullscreen]);

  const onTogglePictureInPicture = useCallback(() => {
    const video = domRef.current?.querySelector("video");
    if (!video) return;
    void enterPictureInPicture(video).catch(() => {
      // WKWebView may reject PiP until the video has rendered frames.
    });
  }, []);

  // A screen share pops out on its own, without the call: into a window of its
  // own where the host makes one (Windows has no picture in picture), otherwise
  // into the browser's picture in picture.
  const visibleIsScreenShare = visibleMedia?.type === "screen share";
  const poppedOut =
    visibleMedia != null &&
    (popout?.mediaId === visibleMedia.id ||
      (!popoutWindow && visibleIsScreenShare && inPictureInPicture));
  const onTogglePopout = useCallback(() => {
    if (visibleMedia?.type !== "screen share") return;
    if (popout?.mediaId === visibleMedia.id) {
      popout.handle.close();
      return;
    }
    const video = domRef.current?.querySelector<HTMLVideoElement>(
      `[data-id="${CSS.escape(visibleMedia.id)}"] video`,
    );
    if (!video) return;
    if (!popoutWindow) {
      void enterPictureInPicture(video).catch(() => {
        // WKWebView may reject PiP until the video has rendered frames.
      });
      return;
    }
    const track = visibleMedia.video$.value;
    if (!track) return;
    const mediaId = visibleMedia.id;
    const handle = openScreenSharePopout(
      track,
      video,
      t("video_tile.screen_share_popout_title", {
        defaultValue: "{{name}}'s screen",
        name: visibleMedia.displayName$.value,
      }),
      t("action.close"),
      () =>
        setPopout((current) => (current?.mediaId === mediaId ? null : current)),
    );
    if (handle) setPopout({ mediaId, handle });
  }, [visibleMedia, popout, popoutWindow, t]);

  // Follow the popped-out share's track if it is restarted under the same
  // media, and close the pop-out when the share is gone.
  const poppedMedia = popout
    ? media.find((vm) => vm.id === popout.mediaId)
    : undefined;
  useEffect(() => {
    if (!popout) return;
    if (poppedMedia?.type !== "screen share") {
      popout.handle.close();
      return;
    }
    const subscription = poppedMedia.video$.subscribe((track) => {
      if (track) popout.handle.setTrack(track);
      else popout.handle.close();
    });
    return (): void => subscription.unsubscribe();
  }, [popout, poppedMedia]);

  const showPopoutButton = platform === "desktop" && visibleIsScreenShare;

  // Drawing on a screen share: everyone in the call can, and everyone sees it.
  const annotationBus = useAnnotationBus();
  const [drawingMediaId, setDrawingMediaId] = useState<string | null>(null);
  const drawing = visibleMedia != null && drawingMediaId === visibleMedia.id;
  const showDrawButton = annotationBus != null && visibleIsScreenShare;
  const onToggleDrawing = useCallback(() => {
    if (!visibleMedia) return;
    const id = visibleMedia.id;
    setDrawingMediaId((current) => (current === id ? null : id));
  }, [visibleMedia]);
  useEffect(() => {
    if (drawingMediaId && !media.some((vm) => vm.id === drawingMediaId)) {
      setDrawingMediaId(null);
    }
  }, [media, drawingMediaId]);
  useEffect(() => {
    if (!drawingMediaId) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === "Escape") setDrawingMediaId(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return (): void => window.removeEventListener("keydown", onKeyDown);
  }, [drawingMediaId]);
  const showPipButton =
    platform === "desktop" &&
    !popoutWindow &&
    allowPip &&
    visibleMedia != null &&
    visibleMedia.type !== "ringing" &&
    !visibleIsScreenShare;

  useEffect(() => {
    const onFullscreenChange = (): void => {
      if (!isDocumentFullscreen()) setHostFullscreen(false);
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("webkitfullscreenchange", onFullscreenChange);
    const unsubscribeHost = subscribeHostFullscreenChanges(setHostFullscreen);
    return (): void => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener(
        "webkitfullscreenchange",
        onFullscreenChange,
      );
      unsubscribeHost();
    };
  }, []);

  useEffect(() => {
    const onPipChange = (): void => {
      const video = domRef.current?.querySelector("video") ?? null;
      setInPictureInPicture(document.pictureInPictureElement === video);
    };
    document.addEventListener("enterpictureinpicture", onPipChange);
    document.addEventListener("leavepictureinpicture", onPipChange);
    return (): void => {
      document.removeEventListener("enterpictureinpicture", onPipChange);
      document.removeEventListener("leavepictureinpicture", onPipChange);
    };
  }, []);

  const [scrollToId, setScrollToId] = useReactiveState<string | null>(
    (prev) =>
      prev == null || prev === visibleId || media.every((vm) => vm.id !== prev)
        ? null
        : prev,
    [visibleId],
  );
  const latestScrollToId = useLatest(scrollToId);

  // WKWebView quirk guard: WebKit re-snaps a `mandatory` scroll-snap
  // container whenever layout inside it changes — which the local screen
  // share tile does repeatedly while native sharing on macOS — and lands on
  // the first item, silently yanking the sharer back to their own share.
  // Track when the user last actually initiated scrolling so those
  // spontaneous jumps can be told apart and undone.
  const lastScrollIntent = useRef(0);
  const markScrollIntent = useCallback((): void => {
    lastScrollIntent.current = Date.now();
  }, []);

  // To keep track of which item is visible, we need an intersection observer
  // hooked up to the root element and the items. Because the items will run
  // their effects before their parent does, we need to do this dance with an
  // Observable to actually give them the intersection observer.
  const intersectionObserver$ = useInitial<Observable<IntersectionObserver>>(
    () =>
      root$.pipe(
        map(
          (r) =>
            new IntersectionObserver(
              (entries) => {
                const visible = entries.find((e) => e.isIntersecting);
                if (visible === undefined) return;
                const id = visible.target.getAttribute("data-id")!;
                const prevId = latestVisibleId.current;
                const userInitiated =
                  latestScrollToId.current !== null ||
                  Date.now() - lastScrollIntent.current < SCROLL_INTENT_MS;
                if (
                  userInitiated ||
                  prevId === undefined ||
                  id === prevId ||
                  latestMedia.current.every((vm) => vm.id !== prevId)
                ) {
                  // Consume the intent: it has justified this one view
                  // change. The re-snap WebKit fires when the snap classes
                  // are restored a frame after a navigation settles must
                  // not inherit it, or it gets accepted and the guard then
                  // defends the wrong item.
                  if (id !== prevId) lastScrollIntent.current = 0;
                  setVisibleId(id);
                } else {
                  // A scroll nobody asked for (WebKit re-snap after a layout
                  // change): put the view back on the item the user chose.
                  domRef.current
                    ?.querySelector(`[data-id="${CSS.escape(prevId)}"]`)
                    ?.scrollIntoView({
                      behavior: "instant",
                      block: "nearest",
                      inline: "start",
                    });
                }
              },
              { root: r, threshold: 0.5 },
            ),
        ),
      ),
  );

  const onBackClick = useCallback(() => {
    markScrollIntent();
    const media = latestMedia.current;
    const visibleIndex = media.findIndex(
      (vm) => vm.id === latestVisibleId.current,
    );
    if (visibleIndex > 0) setScrollToId(media[visibleIndex - 1].id);
  }, [latestVisibleId, latestMedia, setScrollToId, markScrollIntent]);

  const onNextClick = useCallback(() => {
    markScrollIntent();
    const media = latestMedia.current;
    const visibleIndex = media.findIndex(
      (vm) => vm.id === latestVisibleId.current,
    );
    if (visibleIndex !== -1 && visibleIndex !== media.length - 1)
      setScrollToId(media[visibleIndex + 1].id);
  }, [latestVisibleId, latestMedia, setScrollToId, markScrollIntent]);

  const ToggleExpandIcon = expanded ? CollapseIcon : ExpandIcon;

  return (
    <animated.div
      ref={ref}
      className={classNames(className, styles.tile, {
        [styles.maximised]: maximised,
      })}
      data-maximised={maximised}
      style={style}
    >
      {canGoBack && (
        <button
          className={classNames(styles.advance, styles.back)}
          aria-label={t("common.back")}
          onClick={onBackClick}
          tabIndex={focusable ? undefined : -1}
        >
          <ChevronLeftIcon aria-hidden width={24} height={24} />
        </button>
      )}
      <DrawingMediaContext.Provider value={drawingMediaId}>
        <div
          className={styles.contents}
          onWheelCapture={markScrollIntent}
          onPointerDownCapture={markScrollIntent}
          onTouchStartCapture={markScrollIntent}
          onKeyDownCapture={markScrollIntent}
        >
          {media.map((vm) => (
            <SpotlightItem
              key={vm.id}
              vm={vm}
              targetWidth={targetWidth}
              targetHeight={targetHeight}
              showRingingStatus={showRingingStatus}
              showNameTags={showNameTags}
              background={background}
              focusable={focusable}
              intersectionObserver$={intersectionObserver$}
              // This is how we get the container to scroll to the right media
              // when the previous/next buttons are clicked: we temporarily
              // remove all scroll snap points except for just the one media
              // that we want to bring into view
              snap={scrollToId === null || scrollToId === vm.id}
              className={itemClassName}
              aria-hidden={(scrollToId ?? visibleId) !== vm.id}
            />
          ))}
        </div>
      </DrawingMediaContext.Provider>

      {visibleMedia?.type === "screen share" &&
        (showPopoutButton || showDrawButton) && (
          <div className={styles.topRightButtons}>
            {visibleMedia.local ? (
              <>
                {showDrawButton && (
                  <button
                    type="button"
                    className={classNames(styles.expand)}
                    aria-label={
                      drawing
                        ? t("video_tile.annotate_stop", "Stop drawing")
                        : t("video_tile.annotate", "Draw on the screen")
                    }
                    aria-pressed={drawing}
                    data-enabled={drawing || undefined}
                    onClick={onToggleDrawing}
                    tabIndex={focusable ? undefined : -1}
                    data-testid="spotlight_draw"
                  >
                    <EditIcon aria-hidden width={20} height={20} />
                  </button>
                )}
                {showPopoutButton && (
                  <button
                    type="button"
                    className={classNames(styles.expand)}
                    aria-label={
                      poppedOut
                        ? t(
                            "video_tile.screen_share_popin",
                            "Put the screen back",
                          )
                        : t(
                            "video_tile.screen_share_popout",
                            "Pop out the screen",
                          )
                    }
                    aria-pressed={poppedOut}
                    onClick={onTogglePopout}
                    tabIndex={focusable ? undefined : -1}
                    data-testid="spotlight_popout"
                  >
                    <PopOutIcon aria-hidden width={20} height={20} />
                  </button>
                )}
              </>
            ) : (
              <RemoteScreenShareTopControls
                vm={visibleMedia}
                showPopout={showPopoutButton}
                showDraw={showDrawButton}
                drawing={drawing}
                poppedOut={poppedOut}
                onToggleDrawing={onToggleDrawing}
                onTogglePopout={onTogglePopout}
                focusable={focusable}
              />
            )}
          </div>
        )}

      {showPipButton && (
        <div className={styles.topRightButtons}>
          <button
            type="button"
            className={classNames(styles.expand)}
            aria-label={
              inPictureInPicture
                ? t("video_tile.exit_pip", "Exit picture in picture")
                : t("video_tile.enter_pip", "Picture in picture")
            }
            aria-pressed={inPictureInPicture}
            onClick={onTogglePictureInPicture}
            tabIndex={focusable ? undefined : -1}
            data-testid="spotlight_pip"
          >
            <PopOutIcon aria-hidden width={20} height={20} />
          </button>
        </div>
      )}

      <div className={styles.bottomRightButtons}>
        {visibleMedia?.type === "screen share" && !visibleMedia.local && (
          <RemoteScreenShareControls
            vm={visibleMedia}
            focusable={focusable}
            onHidden={() => {
              // Hiding a share that is popped out closes the pop-out too, and
              // drawing on a hidden share makes no sense.
              if (popout?.mediaId === visibleMedia.id) popout.handle.close();
              if (drawingMediaId === visibleMedia.id) setDrawingMediaId(null);
            }}
          />
        )}
        {platform === "desktop" && (
          <button
            className={classNames(styles.expand)}
            aria-label={isFullscreen() ? "minimise" : "maximise"}
            aria-pressed={isFullscreen()}
            onClick={onToggleFullscreen}
            tabIndex={focusable ? undefined : -1}
            data-testid="spotlight_fullscreen"
          >
            <FullScreenIcon aria-hidden width={20} height={20} />
          </button>
        )}
        {onToggleExpanded && (
          <button
            className={classNames(styles.expand)}
            aria-label={
              expanded ? t("video_tile.collapse") : t("video_tile.expand")
            }
            onClick={onToggleExpanded}
            tabIndex={focusable ? undefined : -1}
          >
            <ToggleExpandIcon aria-hidden width={20} height={20} />
          </button>
        )}
      </div>

      {canGoToNext && (
        <button
          className={classNames(styles.advance, styles.next)}
          aria-label={t("common.next")}
          onClick={onNextClick}
          tabIndex={focusable ? undefined : -1}
        >
          <ChevronRightIcon aria-hidden width={24} height={24} />
        </button>
      )}
      {!expanded && (
        <div
          className={classNames(styles.indicators, {
            [styles.show]: showIndicators && media.length > 1,
          })}
        >
          {media.map((vm) => (
            <div
              data-testid="screenshare-indicator"
              key={vm.id}
              className={styles.item}
              data-visible={vm.id === visibleId}
            />
          ))}
        </div>
      )}
    </animated.div>
  );
};

SpotlightTile.displayName = "SpotlightTile";
