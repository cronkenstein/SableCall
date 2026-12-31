/*
Copyright 2025 Element Creations Ltd.

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import {
  beforeEach,
  describe,
  expect,
  it,
  type MockedObject,
  vi,
} from "vitest";
import { MatrixError, type IClientWellKnown } from "matrix-js-sdk";
import { logger as rootLogger } from "matrix-js-sdk/lib/logger";
import { type Transport } from "matrix-js-sdk/lib/matrixrtc";

import {
  TransportAutoDiscovery,
  type TransportAutoDiscoveryProps,
} from "./TransportAutoDiscovery.ts";

type DiscoveryClient = TransportAutoDiscoveryProps["client"];

const backendTransport: Transport = {
  type: "livekit",
  livekit_service_url: "https://backend.example.org",
};

const configTransport: Transport = {
  type: "livekit",
  livekit_service_url: "https://config.example.org",
};

const wellKnownTransport: Transport = {
  type: "livekit",
  livekit_service_url: "https://wellknown.example.org",
};

function makeClient(): MockedObject<DiscoveryClient> {
  return {
    getDomain: vi.fn().mockReturnValue("example.org"),
    getRTCTransports: vi.fn().mockResolvedValue([]),
  } as unknown as MockedObject<DiscoveryClient>;
}

function makeWellKnownFetcher(wellKnown: IClientWellKnown = {}) {
  return vi.fn(
    async (_domain: string): Promise<IClientWellKnown> =>
      await Promise.resolve(wellKnown),
  );
}

describe("TransportAutoDiscovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  const VALID_TEST_CASES: Array<{ transports: Transport[] }> = [
    { transports: [backendTransport] },
    // will pick the first livekit transport in the list, even if there are other non-livekit transports
    { transports: [{ type: "not_livekit" }, backendTransport] },
  ];
  it.each(VALID_TEST_CASES)(
    "prefers backend transport other app config $transports",
    async ({ transports }) => {
      const client = makeClient();
      client.getRTCTransports.mockResolvedValue(transports);

      const discovery = new TransportAutoDiscovery({
        client,
        transportTypes: ["m.livekit", "livekit"],
        fallbackTransport: configTransport,
        logger: rootLogger,
      });

      const discoveredTransport = await discovery.discoverPreferredTransport();

      expect(discoveredTransport).toStrictEqual(backendTransport);
      expect(discoveredTransport).not.toStrictEqual(configTransport);

      expect(client.getRTCTransports).toHaveBeenCalledTimes(1);
    },
  );

  it("prefers a transport of an earlier type over one listed before it", async () => {
    const mLivekit: Transport = {
      type: "m.livekit",
      url: "wss://sfu.example.org",
    };
    const client = makeClient();
    client.getRTCTransports.mockResolvedValue([backendTransport, mLivekit]);

    const discovery = new TransportAutoDiscovery({
      client,
      transportTypes: ["m.livekit", "livekit"],
      fallbackTransport: configTransport,
      logger: rootLogger,
    });

    await expect(discovery.discoverPreferredTransport()).resolves.toStrictEqual(
      mLivekit,
    );
  });

  it("Retries limit_exceeded backend transport", async () => {
    const client = makeClient();
    client.getRTCTransports
      .mockRejectedValueOnce(
        new MatrixError(
          {
            errcode: "M_LIMIT_EXCEEDED",
            error: "Too many requests",
            retry_after_ms: 100,
          },
          429,
        ),
      )
      .mockResolvedValue([backendTransport]);

    const discovery = new TransportAutoDiscovery({
      client,
      transportTypes: ["m.livekit", "livekit"],
      fallbackTransport: configTransport,
      logger: rootLogger,
    });

    await expect(discovery.discoverPreferredTransport()).resolves.toStrictEqual(
      backendTransport,
    );

    expect(client.getRTCTransports).toHaveBeenCalledTimes(2);
  });

  const INVALID_TEST_CASES: Array<{ transports: Transport[] }> = [
    { transports: [] },
    { transports: [{ type: "not_livekit" }] },
  ];
  it.each(INVALID_TEST_CASES)(
    "falls back to config when backend and .well-known have no (valid) livekit transports $transports",
    async ({ transports }) => {
      const client = makeClient();
      client.getRTCTransports.mockResolvedValue(transports);
      const wellKnownFetcher = makeWellKnownFetcher();

      const discovery = new TransportAutoDiscovery({
        client,
        transportTypes: ["m.livekit", "livekit"],
        fallbackTransport: configTransport,
        wellKnownFetcher,
        logger: rootLogger,
      });

      const discoveredTransport = await discovery.discoverPreferredTransport();
      expect(discoveredTransport).not.toStrictEqual(backendTransport);
      expect(discoveredTransport).toStrictEqual(configTransport);
    },
  );

  it("returns null when backend, .well-known and config are all unavailable", async () => {
    const client = makeClient();
    client.getRTCTransports.mockResolvedValue([]);
    const wellKnownFetcher = makeWellKnownFetcher();

    const discovery = new TransportAutoDiscovery({
      client,
      transportTypes: ["m.livekit", "livekit"],
      fallbackTransport: undefined,
      wellKnownFetcher,
      logger: rootLogger,
    });

    await expect(discovery.discoverPreferredTransport()).resolves.toBeNull();
  });

  it("prefers .well-known transport over the config fallback when the backend has none", async () => {
    const client = makeClient();
    client.getRTCTransports.mockResolvedValue([]);
    const wellKnownFetcher = makeWellKnownFetcher({
      "org.matrix.msc4143.rtc_foci": [wellKnownTransport],
    });

    const discovery = new TransportAutoDiscovery({
      client,
      transportTypes: ["m.livekit", "livekit"],
      fallbackTransport: configTransport,
      wellKnownFetcher,
      logger: rootLogger,
    });

    const discoveredTransport = await discovery.discoverPreferredTransport();

    expect(discoveredTransport).toStrictEqual(wellKnownTransport);
    expect(wellKnownFetcher).toHaveBeenCalledTimes(1);
    expect(wellKnownFetcher).toHaveBeenCalledWith("example.org");
  });

  it("prefers an earlier transport type over one listed before it in .well-known", async () => {
    const mLivekit: Transport = {
      type: "m.livekit",
      url: "wss://sfu.example.org",
    };
    const client = makeClient();
    client.getRTCTransports.mockResolvedValue([]);
    const wellKnownFetcher = makeWellKnownFetcher({
      "org.matrix.msc4143.rtc_foci": [wellKnownTransport, mLivekit],
    });

    const discovery = new TransportAutoDiscovery({
      client,
      transportTypes: ["m.livekit", "livekit"],
      fallbackTransport: configTransport,
      wellKnownFetcher,
      logger: rootLogger,
    });

    await expect(discovery.discoverPreferredTransport()).resolves.toStrictEqual(
      mLivekit,
    );
  });

  it("falls back to config when .well-known has no livekit transport", async () => {
    const client = makeClient();
    client.getRTCTransports.mockResolvedValue([]);
    const wellKnownFetcher = makeWellKnownFetcher({
      "org.matrix.msc4143.rtc_foci": [{ type: "not_livekit" }],
    });

    const discovery = new TransportAutoDiscovery({
      client,
      transportTypes: ["m.livekit", "livekit"],
      fallbackTransport: configTransport,
      wellKnownFetcher,
      logger: rootLogger,
    });

    await expect(discovery.discoverPreferredTransport()).resolves.toStrictEqual(
      configTransport,
    );
  });

  it("falls back to config when the .well-known fetch fails", async () => {
    const client = makeClient();
    client.getRTCTransports.mockResolvedValue([]);
    const wellKnownFetcher = makeWellKnownFetcher();
    wellKnownFetcher.mockRejectedValue(new Error("network down"));

    const discovery = new TransportAutoDiscovery({
      client,
      transportTypes: ["m.livekit", "livekit"],
      fallbackTransport: configTransport,
      wellKnownFetcher,
      logger: rootLogger,
    });

    await expect(discovery.discoverPreferredTransport()).resolves.toStrictEqual(
      configTransport,
    );
  });

  it("does not retry a client-side backend failure (widget host refusal)", async () => {
    const client = makeClient();
    client.getRTCTransports.mockRejectedValue(
      new Error(
        "The get_rtc_transports action is not supported by the client.",
      ),
    );
    const wellKnownFetcher = makeWellKnownFetcher({
      "org.matrix.msc4143.rtc_foci": [wellKnownTransport],
    });

    const discovery = new TransportAutoDiscovery({
      client,
      transportTypes: ["m.livekit", "livekit"],
      fallbackTransport: configTransport,
      wellKnownFetcher,
      logger: rootLogger,
    });

    await expect(discovery.discoverPreferredTransport()).resolves.toStrictEqual(
      wellKnownTransport,
    );
    expect(client.getRTCTransports).toHaveBeenCalledTimes(1);
  });

  it("skips .well-known when the client has no domain", async () => {
    const client = makeClient();
    client.getDomain.mockReturnValue(null);
    const wellKnownFetcher = makeWellKnownFetcher({
      "org.matrix.msc4143.rtc_foci": [wellKnownTransport],
    });

    const discovery = new TransportAutoDiscovery({
      client,
      transportTypes: ["m.livekit", "livekit"],
      fallbackTransport: configTransport,
      wellKnownFetcher,
      logger: rootLogger,
    });

    await expect(discovery.discoverPreferredTransport()).resolves.toStrictEqual(
      configTransport,
    );
    expect(wellKnownFetcher).not.toHaveBeenCalled();
  });
});
