/*
Copyright 2026 Element Creations Ltd.

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import { type Observable, type Subscription } from "rxjs";
import { logger } from "matrix-js-sdk/lib/logger";
import { type DataMessage } from "@element-hq/matrixrtc-sdk";

import {
  ANNOTATION_TOPIC,
  StrokeStore,
  decodeSegment,
  encodeSegment,
  strokeColour,
  type Point,
} from "./strokes";

/** How often the points of a stroke being drawn are sent. */
const SEND_INTERVAL_MS = 40;
/** How often faded strokes are cleared away while any are left. */
const SWEEP_INTERVAL_MS = 250;

/** A stroke the local user is drawing. */
export interface LocalStroke {
  addPoint(point: Point): void;
  finish(): void;
}

/**
 * The text channel the strokes ride on: the call's data channel, beside the
 * media. The SDK resolves senders to attested members and drops anything
 * else.
 */
export interface AnnotationTransport {
  /** Who the local user is to everyone else; undefined before it is known. */
  localIdentity(): string | undefined;
  /** Sends one encoded segment to every member on the local transport. */
  send(text: string): Promise<void>;
  /** What members have sent, on every transport the call is connected to. */
  data$: Observable<DataMessage>;
}

/**
 * Carries strokes between everyone in the call, over the call's data channel
 * — encrypted along with the media in an encrypted call.
 *
 * A stroke goes out on the local transport and is received on every one, so
 * it reaches everyone however the call is spread across SFUs; anyone
 * connected to more than one gets it more than once, and the store drops the
 * repeats.
 */
/** A drawing segment as the host overlay expects it. */
export interface DrawingSegmentForHost {
  sender: string;
  colour: string;
  stroke: string;
  segment: number;
  /** Flat x, y pairs, each 0..10000 across the shared picture. */
  points: number[];
  last: boolean;
}

export class AnnotationBus {
  public readonly store = new StrokeStore();
  /** Called for every segment applied to the store (local or remote), so the
   *  host can forward it to the drawing overlay on the sharer's screen. */
  public onSegment: ((segment: DrawingSegmentForHost) => void) | undefined;
  private transport: AnnotationTransport | undefined;
  private subscription: Subscription | undefined;
  private nextStroke = 0;
  private sweepTimer: ReturnType<typeof setInterval> | undefined;
  private warnedSendFailure = false;

  /**
   * Follows the call's data channel. The channel is stable for the life of
   * the call; connection state is the channel's own business — `send`
   * rejects while the local transport is not connected, and `data$` is quiet
   * on transports the call is not on. Pass `undefined` to stop listening.
   */
  public setTransport(transport: AnnotationTransport | undefined): void {
    this.subscription?.unsubscribe();
    this.subscription = undefined;
    this.transport = transport;
    if (transport === undefined) return;
    const encoder = new TextEncoder();
    this.subscription = transport.data$.subscribe((message) => {
      if (message.topic !== ANNOTATION_TOPIC) return;
      const segment = decodeSegment(encoder.encode(message.text));
      if (!segment) return;
      const sender = message.member.rtcBackendIdentity;
      if (this.store.apply(sender, segment, performance.now())) {
        this.startSweeping();
        this.onSegment?.({
          sender,
          colour: strokeColour(sender),
          stroke: segment.k,
          segment: segment.n,
          points: segment.p,
          last: segment.e === 1,
        });
      }
    });
  }

  /** Who the local user is to everyone else, if the call is connected. */
  public localIdentity(): string | undefined {
    return this.transport?.localIdentity();
  }

  /**
   * Starts a stroke on `shareKey`'s screen share. It is drawn locally at once
   * and sent in short runs while it is being drawn.
   */
  public beginStroke(shareKey: string): LocalStroke | null {
    const sender = this.localIdentity();
    if (!sender) return null;
    const strokeId = `${Date.now().toString(36)}-${(this.nextStroke++).toString(36)}`;
    let segment = 0;
    let pending: Point[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    let finished = false;

    const flush = (last: boolean): void => {
      timer = undefined;
      if (pending.length === 0 && !last) return;
      const payload = encodeSegment(shareKey, strokeId, segment, pending, last);
      segment += 1;
      pending = [];
      const decoded = decodeSegment(payload);
      if (decoded) {
        this.store.apply(sender, decoded, performance.now());
        this.onSegment?.({
          sender,
          colour: strokeColour(sender),
          stroke: decoded.k,
          segment: decoded.n,
          points: decoded.p,
          last: decoded.e === 1,
        });
      }
      this.startSweeping();
      this.publish(payload);
    };

    return {
      addPoint: (point: Point): void => {
        if (finished) return;
        pending.push(point);
        // The first point goes straight away, so the stroke shows the moment it starts.
        if (segment === 0 && pending.length === 1) flush(false);
        else timer ??= setTimeout(() => flush(false), SEND_INTERVAL_MS);
      },
      finish: (): void => {
        if (finished) return;
        finished = true;
        if (timer !== undefined) clearTimeout(timer);
        flush(true);
      },
    };
  }

  public dispose(): void {
    this.setTransport(undefined);
    if (this.sweepTimer !== undefined) clearInterval(this.sweepTimer);
    this.sweepTimer = undefined;
    this.store.clear();
  }

  private publish(payload: Uint8Array<ArrayBuffer>): void {
    const send = this.transport?.send;
    if (send === undefined) return;
    const text = new TextDecoder().decode(payload);
    void send(text).catch((e: unknown) => {
      if (this.warnedSendFailure) return;
      this.warnedSendFailure = true;
      logger.warn("Could not send a screen share annotation", e);
    });
  }

  private startSweeping(): void {
    if (this.sweepTimer !== undefined) return;
    this.sweepTimer = setInterval(() => {
      if (!this.store.sweep(performance.now())) {
        clearInterval(this.sweepTimer);
        this.sweepTimer = undefined;
      }
    }, SWEEP_INTERVAL_MS);
  }
}
