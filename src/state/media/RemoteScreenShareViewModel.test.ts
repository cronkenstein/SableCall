/*
Copyright 2026 Element Creations Ltd.

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import { describe, expect, it } from "vitest";

import {
  mockRemoteScreenShare,
  mockRtcMembership,
  mockAudioTrack,
} from "../../utils/test";

describe("createRemoteScreenShare", () => {
  const inputs = () =>
    mockRemoteScreenShare(
      mockRtcMembership("@alice:example.org", "AAAA"),
      {},
      [],
    );

  it("is hidden by default", () => {
    const vm = inputs();
    expect(vm.activated$.value).toBe(false);
  });

  it("can be activated and hidden again", () => {
    const vm = inputs();
    vm.setActivated(true);
    expect(vm.activated$.value).toBe(true);
    vm.setActivated(false);
    expect(vm.activated$.value).toBe(false);
  });

  it("mutes the shared audio while hidden and restores the volume on activation", () => {
    const track = mockAudioTrack({ source: "screenShareAudio" });
    const vm = mockRemoteScreenShare(
      mockRtcMembership("@alice:example.org", "AAAA"),
      {},
      [track],
    );

    // Hidden: silent
    expect(track.setVolume).toHaveBeenLastCalledWith(0);

    // Activated: the default half volume comes back
    vm.setActivated(true);
    expect(track.setVolume).toHaveBeenLastCalledWith(0.5);

    // Hidden again: silent, and the volume the viewer had is kept
    vm.setActivated(false);
    expect(track.setVolume).toHaveBeenLastCalledWith(0);
    vm.setActivated(true);
    expect(track.setVolume).toHaveBeenLastCalledWith(0.5);
  });
});
