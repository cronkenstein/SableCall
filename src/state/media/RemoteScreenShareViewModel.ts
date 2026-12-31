/*
Copyright 2023, 2024 New Vector Ltd.
Copyright 2026 Element Creations Ltd.

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import {
  type Behavior,
  type ObservableScope,
  trackBySource$,
} from "@element-hq/matrixrtc-sdk";
import { BehaviorSubject, map } from "rxjs";

import {
  type BaseScreenShareInputs,
  type BaseScreenShareViewModel,
  createBaseScreenShare,
} from "./ScreenShareViewModel";
import { createVolumeControls, type VolumeControls } from "../VolumeControls";

export interface RemoteScreenShareViewModel
  extends BaseScreenShareViewModel, VolumeControls {
  local: false;
  /**
   * Whether this screen share's video should be displayed.
   */
  videoEnabled$: Behavior<boolean>;
  /**
   * Whether this screen share should be considered to have an audio track.
   */
  audioEnabled$: Behavior<boolean>;
  /**
   * Whether the viewer has activated this share. A remote share is hidden by
   * default: shown as a blurred, muted box until the viewer taps it.
   */
  activated$: Behavior<boolean>;
  setActivated: (enabled: boolean) => void;
}

export interface RemoteScreenShareInputs extends BaseScreenShareInputs {
  pretendToBeDisconnected$: Behavior<boolean>;
}

export function createRemoteScreenShare(
  scope: ObservableScope,
  { pretendToBeDisconnected$, ...inputs }: RemoteScreenShareInputs,
): RemoteScreenShareViewModel {
  const audio$ = trackBySource$(
    scope,
    inputs.member.tracks$,
    "screenShareAudio",
  );
  // A remote share is hidden until the viewer activates it: a blurred box
  // with no sound. The viewer's chosen volume is kept while hidden so that
  // activating it restores exactly what they had set.
  const activated$ = new BehaviorSubject<boolean>(false);
  return {
    ...createBaseScreenShare(scope, inputs),
    ...createVolumeControls(scope, {
      pretendToBeDisconnected$,
      disabled$: activated$.pipe(map((enabled) => !enabled)),
      // Half volume to begin with. Whoever is sharing cannot hear what their
      // share sounds like to everyone else, so at full volume the listener
      // finds out the hard way; turning it up is a choice, being deafened is
      // not.
      initialVolume: 0.5,
      sink$: scope.behavior(
        audio$.pipe(
          map((track) => (volume: number) => track?.setVolume(volume)),
        ),
      ),
    }),
    local: false,
    videoEnabled$: scope.behavior(
      pretendToBeDisconnected$.pipe(map((disconnected) => !disconnected)),
    ),
    audioEnabled$: scope.behavior(
      audio$.pipe(map((track) => track !== undefined)),
    ),
    activated$,
    setActivated: (enabled: boolean): void => {
      activated$.next(enabled);
    },
  };
}
