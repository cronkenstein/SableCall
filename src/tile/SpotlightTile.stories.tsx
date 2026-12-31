/*
Copyright 2026 Element Creations Ltd.

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import { expect, fn, userEvent, within } from "storybook/test";
import { useEffect, useMemo, type ReactNode } from "react";
import { TooltipProvider } from "@vector-im/compound-web";
import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  E2eeType,
  ObservableScope,
  constant,
  type AudioMediaTrack,
  type VideoMediaTrack,
} from "@element-hq/matrixrtc-sdk";
import { type Transport } from "matrix-js-sdk/lib/matrixrtc";
import { EMPTY } from "rxjs";

import { type MediaMember } from "../state/media/MemberMediaViewModel";
import {
  createRemoteScreenShare,
  type RemoteScreenShareViewModel,
} from "../state/media/RemoteScreenShareViewModel";
import { SpotlightTileViewModel } from "../state/TileViewModel";
import { SpotlightTile } from "./SpotlightTile";

const exampleTransport: Transport = {
  type: "livekit",
  destination: "wss://example.org/rtc",
};

const scope = new ObservableScope();

/**
 * A moving canvas stream, so the tile shows real content. A screen share is
 * what we blur, and a black frame would not show the blur.
 */
function screenStream(): MediaStream {
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext("2d")!;
  let frame = 0;
  const draw = (): void => {
    frame += 1;
    const offset = (frame % 128) / 128;
    const gradient = ctx.createLinearGradient(0, 0, 1280, 0);
    gradient.addColorStop(Math.max(0, offset - 0.25), "#1d3c5a");
    gradient.addColorStop(offset, "#3e8ed0");
    gradient.addColorStop(Math.min(1, offset + 0.25), "#1d3c5a");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 1280, 720);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(240 + offset * 400, 260, 320, 200);
    ctx.font = "48px sans-serif";
    ctx.fillText("Alice's screen", 480, 120);
  };
  let raf = 0;
  const loop = (): void => {
    draw();
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
  const stream = canvas.captureStream(30);
  stream.addEventListener("removetrack", (): void => cancelAnimationFrame(raf));
  return stream;
}

function mockVideoTrack(): VideoMediaTrack {
  return {
    source: "screenShare",
    kind: "video",
    id: "screenshareVideo",
    muted$: constant(false),
    encrypted: true,
    stats$: () => constant(undefined),
    attach: (el): void => {
      el.srcObject = screenStream();
      void el.play().catch(() => undefined);
    },
    detach: (el): void => {
      el.srcObject = null;
    },
  };
}

function mockAudioTrack(): AudioMediaTrack {
  return {
    source: "screenShareAudio",
    kind: "audio",
    id: "screenshareAudio",
    muted$: constant(false),
    encrypted: true,
    stats$: () => constant(undefined),
    isActive$: constant(false),
    audioLevel$: constant(0),
    playbackMuted$: constant(false),
    attach: (): void => undefined,
    detach: (): void => undefined,
    setAudioContext: (): void => undefined,
    setVolume: (): void => undefined,
  };
}

function createShareVm(withAudio: boolean): RemoteScreenShareViewModel {
  const tracks: (AudioMediaTrack | VideoMediaTrack)[] = [
    mockVideoTrack(),
    ...(withAudio ? [mockAudioTrack()] : []),
  ];
  const member: MediaMember = {
    local: false,
    tracks$: constant(tracks),
    encryptionError$: EMPTY,
  };
  return createRemoteScreenShare(scope, {
    id: "screenshare",
    userId: "@alice:example.org",
    member,
    encryptionSystem: { kind: E2eeType.PER_PARTICIPANT },
    transport$: constant(exampleTransport),
    pretendToBeDisconnected$: constant(false),
    displayName$: constant("Alice"),
    mxcAvatarUrl$: constant(undefined),
  });
}

/**
 * A remote screen share in a spotlight tile, driven from snapshot params so
 * the hidden/activated behaviour can be explored in the controls.
 */
function SpotlightTileStoryWrapper({
  activated,
  withAudio,
}: {
  /** Whether the viewer has already activated the share. */
  activated: boolean;
  /** Whether the share publishes an audio track. */
  withAudio: boolean;
}): ReactNode {
  const vm = useMemo(() => createShareVm(withAudio), [withAudio]);
  useEffect(() => {
    vm.setActivated(activated);
  }, [vm, activated]);
  return (
    <TooltipProvider>
      <div style={{ width: 640, height: 360, margin: "0 auto" }}>
        <SpotlightTile
          vm={
            new SpotlightTileViewModel(
              constant([vm]),
              constant(false),
              constant("solid"),
            )
          }
          targetWidth={640}
          targetHeight={360}
          expanded={false}
          onToggleExpanded={fn()}
          showIndicators
          showNameTags
          showRingingStatus
          focusable
        />
      </div>
    </TooltipProvider>
  );
}

const meta = {
  component: SpotlightTileStoryWrapper,
  argTypes: {
    activated: { control: "boolean" },
    withAudio: { control: "boolean" },
  },
} satisfies Meta<typeof SpotlightTileStoryWrapper>;

export default meta;
type Story = StoryObj<typeof meta>;

export const HiddenByDefault: Story = {
  args: {
    activated: false,
    withAudio: true,
  },
  parameters: {
    layout: "fullscreen",
  },
  play: async ({ canvasElement }): Promise<void> => {
    const canvas = within(canvasElement);
    // The share arrives hidden: a blurred, tappable box and nothing else.
    const hidden = canvas.getByTestId("spotlight_screen_share_blurred");
    await expect(hidden).toBeVisible();
    await expect(canvas.queryByRole("button", { name: /volume/i })).toBeNull();
    await expect(
      canvas.queryByTestId("spotlight_screen_share_hide"),
    ).toBeNull();

    // Tapping it activates the share: the blur goes away with the video,
    // and the volume and hide controls appear. The tile's controls stay
    // hidden until hover, so assert on their presence, not visibility.
    await userEvent.click(hidden);
    await expect(
      canvas.queryByTestId("spotlight_screen_share_blurred"),
    ).toBeNull();
    await expect(
      canvas.getByRole("button", { name: /volume/i }),
    ).toBeInTheDocument();
    await expect(
      canvas.getByTestId("spotlight_screen_share_hide"),
    ).toBeInTheDocument();

    // And hiding it again takes it back to the blurred box.
    await userEvent.click(canvas.getByTestId("spotlight_screen_share_hide"));
    await expect(
      canvas.getByTestId("spotlight_screen_share_blurred"),
    ).toBeVisible();
    await expect(canvas.queryByRole("button", { name: /volume/i })).toBeNull();
  },
};

export const Activated: Story = {
  args: {
    activated: true,
    withAudio: true,
  },
  parameters: {
    layout: "fullscreen",
  },
  play: async ({ canvasElement }): Promise<void> => {
    const canvas = within(canvasElement);
    await expect(
      canvas.queryByTestId("spotlight_screen_share_blurred"),
    ).toBeNull();
    await expect(
      canvas.getByRole("button", { name: /volume/i }),
    ).toBeInTheDocument();
    await expect(
      canvas.getByTestId("spotlight_screen_share_hide"),
    ).toBeInTheDocument();
  },
};

export const ActivatedWithoutAudio: Story = {
  args: {
    activated: true,
    withAudio: false,
  },
  parameters: {
    layout: "fullscreen",
  },
  play: async ({ canvasElement }): Promise<void> => {
    const canvas = within(canvasElement);
    // Without an audio track there is no volume control, but the share can
    // still be hidden again.
    await expect(canvas.queryByRole("button", { name: /volume/i })).toBeNull();
    await expect(
      canvas.getByTestId("spotlight_screen_share_hide"),
    ).toBeInTheDocument();
  },
};
