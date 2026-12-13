/*
Copyright 2026 Element Creations Ltd.

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/
import {
  ConnectionError,
  type IClientWellKnown,
  type MatrixClient,
  MatrixError,
} from "matrix-js-sdk";
import { type Transport } from "matrix-js-sdk/lib/matrixrtc";
import { AutoDiscovery } from "matrix-js-sdk/lib/autodiscovery";
import { type Logger } from "matrix-js-sdk/lib/logger";

import { doNetworkOperationWithRetry } from "../utils/network";

/**
 * In widget mode the host may refuse an action before any request is made,
 * which surfaces as a plain error. Asking again cannot change its answer, so
 * only responses from the server or the network are worth retrying.
 */
function isRetryableError(e: unknown): boolean {
  return e instanceof MatrixError || e instanceof ConnectionError;
}

type TransportDiscoveryClient = Pick<
  MatrixClient,
  "getDomain" | "getRTCTransports"
>;

type WellKnownFetcher = (domain: string) => Promise<IClientWellKnown>;

export interface TransportAutoDiscoveryProps {
  client: TransportDiscoveryClient;
  /** The transport types we want to discover. Those are the ones, the local media backend supports. most preferred first. */
  transportTypes: readonly string[];
  /** A transport to use when the homeserver advertises none of the types. */
  fallbackTransport?: Transport;
  /**
   * Fetches the .well-known/matrix/client for a domain. Defaults to
   * matrix-js-sdk's AutoDiscovery.getRawClientConfig; injectable for tests.
   */
  wellKnownFetcher?: WellKnownFetcher;
  logger: Logger;
}

export class TransportAutoDiscovery {
  private readonly client: TransportDiscoveryClient;
  private readonly transportTypes: readonly string[];
  private readonly fallbackTransport: Transport | undefined;
  private readonly wellKnownFetcher: WellKnownFetcher;
  private readonly logger: Logger;

  public constructor({
    client,
    transportTypes,
    fallbackTransport,
    wellKnownFetcher = AutoDiscovery.getRawClientConfig.bind(AutoDiscovery),
    logger,
  }: TransportAutoDiscoveryProps) {
    this.client = client;
    this.transportTypes = transportTypes;
    this.fallbackTransport = fallbackTransport;
    this.wellKnownFetcher = wellKnownFetcher;
    this.logger = logger.getChild("[TransportAutoDiscovery]");
  }

  public async discoverPreferredTransport(): Promise<Transport | null> {
    // 1) backend transports
    const backendTransport = await this.tryBackendTransports();
    if (backendTransport) {
      this.logger.info(
        `Found backend transport: ${JSON.stringify(backendTransport)}`,
      );
      return backendTransport;
    }

    // 2) .well-known transports (legacy MSC4143). Served by the homeserver's
    //    .well-known/matrix/client; used by deployments whose server does not
    //    implement the MSC4143 rtc_transports endpoint.
    const wellKnownTransport = await this.tryWellKnownTransports();
    if (wellKnownTransport) {
      this.logger.info(
        `Found .well-known transport: ${JSON.stringify(wellKnownTransport)}`,
      );
      return wellKnownTransport;
    }

    // 3) the host's fallback
    if (this.fallbackTransport) {
      this.logger.info(
        `Found fallback transport: ${JSON.stringify(this.fallbackTransport)}`,
      );
      return this.fallbackTransport;
    }

    return null;
  }

  /**
   * Fetches the first transport of a wanted type from the homeserver's
   * .well-known/matrix/client (org.matrix.msc4143.rtc_foci).
   * This will not throw errors, but instead just log them and return null if the expected config is not found or malformed.
   * @private
   */
  private async tryWellKnownTransports(): Promise<Transport | null> {
    const domain = this.client.getDomain();
    if (!domain) {
      this.logger.warn(`No domain configured for client`);
      return null;
    }
    this.logger.info(`Trying .well-known/matrix/client for ${domain} ...`);
    try {
      // No retries: the next stage (the host's fallback) needs no network,
      // and the fetcher's own 5s timeout bounds a hung request.
      const wellKnown = await this.wellKnownFetcher(domain);
      const fociConfig = wellKnown["org.matrix.msc4143.rtc_foci"];
      if (!Array.isArray(fociConfig)) {
        this.logger.warn(
          `org.matrix.msc4143.rtc_foci is not an array in .well-known`,
        );
        return null;
      }
      for (const type of this.transportTypes) {
        const first = fociConfig.find(
          (transport) => (transport as Transport).type === type,
        );
        if (first) return first as Transport;
      }
      this.logger.info(
        `No ${this.transportTypes.join(" or ")} transport found in .well-known for ${domain}`,
        fociConfig,
      );
    } catch (ex) {
      this.logger.info(
        `Failed to fetch .well-known/matrix/client for ${domain}: ${ex}`,
      );
    }
    return null;
  }

  /**
   * Fetches the first transport of the backend's most preferred type from the homeserver.
   * This will not throw errors, but instead just log them and return null if the expected config is not found or malformed.
   * @private
   */
  private async tryBackendTransports(): Promise<Transport | null> {
    const client = this.client;
    // MSC4143: Attempt to fetch transports from backend.
    this.logger.info("First try to use getRTCTransports end point ...");
    try {
      const transportList = await doNetworkOperationWithRetry(
        async () => client.getRTCTransports(),
        isRetryableError,
      );
      for (const type of this.transportTypes) {
        const first = transportList.find(
          (transport) => transport.type === type,
        );
        if (first) return first;
      }
      this.logger.info(
        `No ${this.transportTypes.join(" or ")} transport found in getRTCTransports end point`,
        transportList,
      );
    } catch (ex) {
      this.logger.info(`Failed to use getRTCTransports end point: ${ex}`);
    }
    return null;
  }
}
