/*
Copyright 2026 Element Creations Ltd.

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Subject } from "rxjs";
import {
  type DataMessage,
  type RemoteRTCMember,
} from "@element-hq/matrixrtc-sdk";

import { AnnotationBus, type AnnotationTransport } from "./AnnotationBus";
import { pictureRect, toPicturePoint } from "./drawStrokes";
import { ANNOTATION_TOPIC, encodeSegment } from "./strokes";

function fakeTransport(
  localIdentity: string | undefined,
): AnnotationTransport & {
  data: Subject<DataMessage>;
  send: ReturnType<typeof vi.fn>;
} {
  const data = new Subject<DataMessage>();
  const send = vi.fn().mockResolvedValue(undefined);
  return {
    localIdentity: (): string | undefined => localIdentity,
    send,
    data$: data.asObservable(),
    data,
  };
}

function message(
  senderIdentity: string,
  text: string,
  topic = ANNOTATION_TOPIC,
): DataMessage {
  return {
    member: { rtcBackendIdentity: senderIdentity } as RemoteRTCMember,
    topic,
    text,
  };
}

describe("AnnotationBus", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("draws the local stroke at once and sends it as it grows", () => {
    const bus = new AnnotationBus();
    const transport = fakeTransport("me");
    bus.setTransport(transport);

    const stroke = bus.beginStroke("sharer")!;
    stroke.addPoint({ x: 0.1, y: 0.1 });
    expect(bus.store.visible("sharer", performance.now())).toHaveLength(1);
    expect(transport.send).toHaveBeenCalledTimes(1);

    stroke.addPoint({ x: 0.2, y: 0.2 });
    stroke.addPoint({ x: 0.3, y: 0.3 });
    vi.advanceTimersByTime(50);
    expect(transport.send).toHaveBeenCalledTimes(2);

    stroke.finish();
    expect(transport.send).toHaveBeenCalledTimes(3);
    const [drawn] = bus.store.visible("sharer", performance.now());
    expect(drawn.points).toHaveLength(3);
    expect(drawn.finished).toBe(true);
    bus.dispose();
  });

  it("sends encoded segments on the annotation topic", () => {
    const bus = new AnnotationBus();
    const transport = fakeTransport("me");
    bus.setTransport(transport);

    const stroke = bus.beginStroke("sharer")!;
    stroke.addPoint({ x: 0.1, y: 0.1 });
    stroke.finish();
    // The first send carries the drawn point; the last one closes the stroke
    const first = JSON.parse(transport.send.mock.calls[0][0] as string);
    expect(first).toMatchObject({ v: 1, s: "sharer", n: 0, p: [1000, 1000] });
    expect(first.e).toBeUndefined();
    const last = JSON.parse(transport.send.mock.calls[1][0] as string);
    expect(last).toMatchObject({ v: 1, s: "sharer", n: 1, e: 1 });
    bus.dispose();
  });

  it("shows other people's strokes, once, however many times they arrive", () => {
    const bus = new AnnotationBus();
    const transport = fakeTransport("me");
    bus.setTransport(transport);
    const text = new TextDecoder().decode(
      encodeSegment("sharer", "s1", 0, [{ x: 0.5, y: 0.5 }], true),
    );
    const arrived = message("them", text);

    transport.data.next(arrived);
    transport.data.next(arrived);

    const strokes = bus.store.visible("sharer", performance.now());
    expect(strokes).toHaveLength(1);
    expect(strokes[0].points).toHaveLength(1);
    bus.dispose();
  });

  it("ignores other topics and anything it cannot read", () => {
    const bus = new AnnotationBus();
    const transport = fakeTransport("me");
    bus.setTransport(transport);
    const text = new TextDecoder().decode(
      encodeSegment("sharer", "s1", 0, [{ x: 0.5, y: 0.5 }], true),
    );

    transport.data.next(message("them", text, "something.else"));
    transport.data.next(message("them", "\x01\x02\x03"));

    expect(bus.store.visible("sharer", performance.now())).toHaveLength(0);
    bus.dispose();
  });

  it("stops listening when the transport goes away", () => {
    const bus = new AnnotationBus();
    const transport = fakeTransport("me");
    bus.setTransport(transport);
    bus.setTransport(undefined);
    const text = new TextDecoder().decode(
      encodeSegment("sharer", "s1", 0, [{ x: 0.5, y: 0.5 }], true),
    );
    transport.data.next(message("them", text));
    expect(bus.store.visible("sharer", performance.now())).toHaveLength(0);
  });

  it("does not start a stroke before the call is connected", () => {
    expect(new AnnotationBus().beginStroke("sharer")).toBeNull();
  });
});

describe("pictureRect", () => {
  it("letterboxes a wide picture in a tall element", () => {
    expect(pictureRect(400, 400, 1600, 900, "contain")).toEqual({
      x: 0,
      y: 87.5,
      width: 400,
      height: 225,
    });
  });

  it("crops it when covering", () => {
    const rect = pictureRect(400, 400, 1600, 900, "cover");
    expect(rect.height).toBe(400);
    expect(rect.x).toBeLessThan(0);
  });

  it("uses the whole element before the video has a size", () => {
    expect(pictureRect(300, 200, 0, 0, "contain")).toEqual({
      x: 0,
      y: 0,
      width: 300,
      height: 200,
    });
  });
});

describe("toPicturePoint", () => {
  it("measures from the picture, not the element", () => {
    const rect = pictureRect(400, 400, 1600, 900, "contain");
    expect(toPicturePoint(rect, 200, 200)).toEqual({ x: 0.5, y: 0.5 });
    expect(toPicturePoint(rect, 0, 87.5)).toEqual({ x: 0, y: 0 });
  });
});
