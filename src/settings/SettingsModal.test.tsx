/*
Copyright 2026 Element Creations Ltd.

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import { afterEach, describe, beforeEach, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TooltipProvider } from "@vector-im/compound-web";

import type { MatrixClient } from "matrix-js-sdk";
import type { ReactNode } from "react";
import { SettingsModal } from "./SettingsModal";
import {
  advancedCamera,
  backgroundEffect,
  rnnoiseNoiseSuppression,
  rnnoiseNoiseSuppressionPreset,
} from "./settings";
import { supportsRNNoiseProcessor } from "../audio/RNNoiseProcessor";
import { type BackgroundEffectsState } from "../state/BackgroundEffects";

const { mockRequestDeviceNames } = vi.hoisted(() => ({
  mockRequestDeviceNames: vi.fn(),
}));

vi.mock("../audio/RNNoiseProcessor", async () => {
  const actual = await vi.importActual("../audio/RNNoiseProcessor");

  return {
    ...actual,
    supportsRNNoiseProcessor: vi.fn(() => true),
  };
});

vi.mock("../Modal", () => ({
  Modal: ({
    open,
    children,
  }: {
    open: boolean;
    children: ReactNode;
  }): ReactNode => (open ? <div>{children}</div> : null),
}));

vi.mock("../tabs/Tabs", () => ({
  TabContainer: ({
    tab,
    tabs,
  }: {
    tab: string;
    tabs: { key: string; content: ReactNode }[];
  }): ReactNode => (
    <div>{tabs.find((candidate) => candidate.key === tab)?.content}</div>
  ),
}));

vi.mock("../MediaDevicesContext", () => ({
  useMediaDevices: (): {
    requestDeviceNames: typeof mockRequestDeviceNames;
    audioInput: object;
    audioOutput: object;
    videoInput: object;
  } => ({
    requestDeviceNames: mockRequestDeviceNames,
    audioInput: {},
    audioOutput: {},
    videoInput: {},
  }),
}));

vi.mock("./DeviceSelection", () => ({
  DeviceSelection: (): ReactNode => <div data-testid="device-selection" />,
}));

vi.mock("../tracks/BackgroundEffectsContext", () => ({
  useBackgroundEffects: (): BackgroundEffectsState => ({
    supported: true,
    processor: undefined,
  }),
}));

vi.mock("./submit-rageshake", () => ({
  useSubmitRageshake: (): {
    submitRageshake: ReturnType<typeof vi.fn>;
    sending: boolean;
    sent: boolean;
    error: undefined;
    available: boolean;
  } => ({
    submitRageshake: vi.fn(),
    sending: false,
    sent: false,
    error: undefined,
    available: false,
  }),
}));

vi.mock("../UrlParams", async () => {
  const actual = await vi.importActual("../UrlParams");
  return {
    ...actual,
    useUrlParams: (): { controlledAudioDevices: boolean } => ({
      controlledAudioDevices: false,
    }),
  };
});

function renderSettingsModal(tab: "audio" | "video" = "audio"): void {
  render(
    <TooltipProvider>
      <SettingsModal
        open
        onDismiss={vi.fn()}
        tab={tab}
        onTabChange={vi.fn()}
        client={{} as MatrixClient}
      />
    </TooltipProvider>,
  );
}

function stubResizeObserver(): void {
  vi.stubGlobal(
    "ResizeObserver",
    class ResizeObserver {
      public observe(): void {}
      public unobserve(): void {}
      public disconnect(): void {}
    },
  );
}

describe("SettingsModal RNNoise controls", () => {
  beforeEach(() => {
    stubResizeObserver();
    localStorage.clear();
    mockRequestDeviceNames.mockClear();
    rnnoiseNoiseSuppressionPreset.setValue("conservative");
    rnnoiseNoiseSuppression.setValue(false);
    vi.mocked(supportsRNNoiseProcessor).mockReturnValue(true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders the RNNoise checkbox in the audio tab", () => {
    renderSettingsModal();

    expect(
      screen.getByLabelText("Enable enhanced noise suppression (RNNoise)"),
    ).toBeInTheDocument();
    expect(mockRequestDeviceNames).toHaveBeenCalledOnce();
  });

  it("disables RNNoise when AudioWorklet support is unavailable", () => {
    vi.mocked(supportsRNNoiseProcessor).mockReturnValue(false);
    rnnoiseNoiseSuppression.setValue(true);

    renderSettingsModal();

    const checkbox = screen.getByLabelText(
      "Enable enhanced noise suppression (RNNoise)",
    );
    expect(checkbox).toBeDisabled();
    expect(checkbox).not.toBeChecked();
    expect(
      screen.getByText(
        "(Enhanced noise suppression is not supported by this browser.)",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        "Pick a suppression profile. Stronger modes remove more keyboard noise but can sound more processed.",
      ),
    ).not.toBeInTheDocument();
  });

  it("persists RNNoise setting when toggled", async () => {
    const user = userEvent.setup();
    renderSettingsModal();

    const checkbox = screen.getByLabelText(
      "Enable enhanced noise suppression (RNNoise)",
    );
    await user.click(checkbox);

    expect(rnnoiseNoiseSuppression.getValue()).toBe(true);
    expect(
      localStorage.getItem("matrix-setting-rnnoise-noise-suppression"),
    ).toBe("true");
  });
});

describe("SettingsModal media quality notice", () => {
  beforeEach(() => {
    stubResizeObserver();
    localStorage.clear();
    advancedCamera.setValue(false);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("only warns about rejoining once the quality controls are on screen", async () => {
    // Every one of these is read when the call connects and the track is first
    // published, so none of them touch a call in progress. The warning belongs
    // with the controls, not with the toggle that reveals them — by the time
    // someone is changing a value, anything above it has scrolled away.
    renderSettingsModal("video");

    expect(screen.queryByText("Takes effect on your next call")).toBeNull();

    await userEvent.click(screen.getByLabelText("Advanced camera settings"));

    expect(
      screen.getByText("Takes effect on your next call"),
    ).toBeInTheDocument();
  });

  it("warns on audio processing but not on the settings that apply live", () => {
    // Audio processing lands in audioCaptureDefaults when the room connects, so
    // it needs the warning. RNNoise shares the tab with it and does not:
    // Publisher subscribes to that setting's value$ and swaps the processor on
    // a live track. Exactly one notice on this tab is the whole assertion.
    renderSettingsModal("audio");

    expect(screen.getByText("Audio processing")).toBeInTheDocument();
    expect(screen.getAllByText("Takes effect on your next call")).toHaveLength(
      1,
    );
  });
});

describe("SettingsModal background blur", () => {
  beforeEach(() => {
    stubResizeObserver();
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    backgroundEffect.setValue("none");
  });

  const blurControl = (): HTMLElement =>
    screen.getByRole("checkbox", { name: "Blur the background of the video" });

  it("blur control turns blur on and off", async () => {
    const user = userEvent.setup();
    renderSettingsModal("video");
    expect(blurControl()).not.toBeChecked();

    await user.click(blurControl());
    expect(backgroundEffect.getValue()).toBe("blur");
    expect(blurControl()).toBeChecked();

    await user.click(blurControl());
    expect(backgroundEffect.getValue()).toBe("none");
    expect(blurControl()).not.toBeChecked();
  });

  it("blur control reflects and replaces an image background", async () => {
    const user = userEvent.setup();
    backgroundEffect.setValue("image:arc");
    renderSettingsModal("video");
    expect(blurControl()).not.toBeChecked();

    await user.click(blurControl());
    expect(backgroundEffect.getValue()).toBe("blur");
  });
});
