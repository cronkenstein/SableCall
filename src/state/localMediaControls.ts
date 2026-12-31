/*
Copyright 2026 Element Creations Ltd.

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import {
  type Behavior,
  type LocalAudioMediaTrack,
  type LocalMediaTrack,
  type LocalVideoMediaTrack,
  type ObservableScope,
  type VideoProcessor,
} from "@element-hq/matrixrtc-sdk";
import { type Logger } from "matrix-js-sdk/lib/logger";
import { combineLatest } from "rxjs";

import {
  MicrophoneProcessor,
  microphoneProcessorWanted,
  type MicrophoneProcessorConfig,
} from "../audio/MicrophoneProcessor";
import { type MediaDevice } from "./MediaDevices";
import { type Handler } from "./MuteStates";

/** How a mute switch gets a track where there is none. */
export interface TrackSupply {
  publish: () => Promise<unknown>;
  /** Awaited before a switch turned on acts: a camera waits for its processor to be known. */
  ready?: () => Promise<unknown>;
}

/**
 * The mute switch drives the track, which reports back what the device
 * allowed, so a denied permission flips the switch back. A source is muted
 * and unmuted while its track exists and published when it does not.
 */
export function followMuteState(
  scope: ObservableScope,
  muteState: {
    setHandler: (handler: Handler) => void;
    unsetHandler: () => void;
    enabled$: Behavior<boolean>;
  },
  track$: Behavior<LocalMediaTrack | undefined>,
  supply: TrackSupply,
  source: "microphone" | "camera",
  logger: Logger,
): void {
  // What the switch asks for, ahead of what it shows: the switch follows
  // only once the handler has resolved
  let desired = muteState.enabled$.value;
  muteState.setHandler(async (enabled) => {
    desired = enabled;
    if (enabled) await supply.ready?.();
    const track = track$.value;
    if (track !== undefined) {
      desired = await track.setEnabled(enabled);
      return desired;
    }
    if (!enabled) return false;
    try {
      await supply.publish();
      return true;
    } catch (e) {
      logger.error(`Failed to publish the ${source}`, e);
      desired = false;
      return false;
    }
  });
  scope.onEnd(() => muteState.unsetHandler());
  // A track that arrives after its switch was flipped off catches up with it
  track$.pipe(scope.bind()).subscribe((track) => {
    if (track !== undefined && !desired)
      track.setEnabled(false).catch((e) => {
        logger.error(`Failed to mute the ${source}`, e);
      });
  });
}

/**
 * The device the user picked follows onto the track as it is made and as the
 * choice changes; the SDK does not watch the settings itself.
 */
export function followDevice(
  scope: ObservableScope,
  track$: Behavior<LocalMediaTrack | undefined>,
  device: MediaDevice<unknown, { id: string }>,
  source: "microphone" | "camera",
  logger: Logger,
): void {
  combineLatest([track$, device.selected$])
    .pipe(scope.bind())
    .subscribe(([track, selected]) => {
      if (track === undefined || selected === undefined) return;
      track.setDevice(selected.id).catch((e) => {
        logger.error(`Failed to switch the ${source} device`, e);
      });
    });
}

/**
 * Attached once the camera track exists rather than carried in the publish
 * request, so that a new track and a change of processor take the same path.
 * Answers with a wait for the latest attachment to have gone through: a
 * camera turned on before then would restart without its processor.
 */
export function followProcessor(
  scope: ObservableScope,
  camera$: Behavior<LocalVideoMediaTrack | undefined>,
  videoProcessor$: Behavior<VideoProcessor | undefined>,
  logger: Logger,
): () => Promise<void> {
  let attached = Promise.resolve();
  combineLatest([camera$, videoProcessor$])
    .pipe(scope.bind())
    .subscribe(([camera, processor]) => {
      attached =
        camera?.setProcessor(processor).catch((e) => {
          logger.error("Failed to set the video processor", e);
        }) ?? Promise.resolve();
    });
  return async () => attached;
}

/**
 * Keeps the microphone's processor in step with its settings: a track that
 * appears takes whatever the settings want, a change of setting reconfigures
 * the running processor in place, and a track that goes takes its processor
 * with it (LiveKit destroys it with the stopped track). Attaching is queued,
 * so a setting changed while the build is running is not lost.
 *
 * @param onAttachFailure - Rolled back where the processor could not be set
 *   on: the settings that asked for it are turned off, as the user sees them.
 */
export function followMicrophoneProcessor(
  scope: ObservableScope,
  microphone$: Behavior<LocalAudioMediaTrack | undefined>,
  config$: Behavior<MicrophoneProcessorConfig>,
  onAttachFailure: (config: MicrophoneProcessorConfig) => void,
  logger: Logger,
): void {
  let active: MicrophoneProcessor | undefined;
  let activeOn: LocalAudioMediaTrack | undefined;
  let operation = Promise.resolve();
  combineLatest([microphone$, config$])
    .pipe(scope.bind())
    .subscribe(([track, config]) => {
      // A new track (or none) means the last processor is gone: LiveKit
      // destroys it with the stopped track, so it is not reconfigured
      if (track !== activeOn) {
        active = undefined;
        activeOn = track;
      }
      if (track === undefined) return;
      operation = operation.then(async () => {
        if (track !== activeOn) return;
        if (!microphoneProcessorWanted(config)) {
          if (active) {
            active = undefined;
            await track.setProcessor(undefined);
          }
          return;
        }
        if (active) {
          const current = active.getConfig();
          if (
            current.denoise === config.denoise &&
            current.voice === config.voice
          )
            return;
          await active.configure(config);
          return;
        }
        const processor = new MicrophoneProcessor(config);
        try {
          await track.setProcessor(processor);
          active = processor;
        } catch (e) {
          logger.error("Failed to set the microphone processor", e);
          onAttachFailure(config);
        }
      });
    });
}
