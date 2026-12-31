/*
Copyright 2026 Element Creations Ltd.

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import { describe, expect, it } from "vitest";
import { BehaviorSubject } from "rxjs";

import { createVolumeControls } from "./VolumeControls";
import { constant } from "./Behavior";
import { testScope } from "../utils/test";

describe("createVolumeControls", () => {
  it("sends the initial volume to the sink", () => {
    const scope = testScope();
    const sink = new BehaviorSubject<(volume: number) => void>(() => {});
    const volumes: number[] = [];
    sink.next((volume) => volumes.push(volume));

    createVolumeControls(scope, {
      pretendToBeDisconnected$: constant(false),
      sink$: sink,
      initialVolume: 0.5,
    });

    expect(volumes).toEqual([0.5]);
  });

  it("forces the audio silent while disabled, restoring the volume after", () => {
    const scope = testScope();
    const sink = new BehaviorSubject<(volume: number) => void>(() => {});
    const volumes: number[] = [];
    sink.next((volume) => volumes.push(volume));
    const disabled$ = new BehaviorSubject(false);

    const controls = createVolumeControls(scope, {
      pretendToBeDisconnected$: constant(false),
      sink$: sink,
      disabled$,
      initialVolume: 0.5,
    });

    controls.adjustPlaybackVolume(0.8);
    disabled$.next(true);
    disabled$.next(false);

    // The user's volume is kept while disabled and restored afterwards
    expect(volumes).toEqual([0.5, 0.8, 0, 0.8]);
  });
});
