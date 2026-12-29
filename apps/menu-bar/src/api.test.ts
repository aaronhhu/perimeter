import { describe, expect, it, vi } from "vitest";
import { sendHeartbeat, sendPresenceEvent, startHeartbeat } from "./api";
import type { PresenceEvent } from "./monitor";

const API = "http://localhost:3000";
const AT = new Date("2026-10-11T22:15:00.000Z");
const signal: PresenceEvent = { presence: "away", smoothed: -70, cause: "signal" };

describe("sendPresenceEvent", () => {
  it("posts the event with its timestamp to /presence-events", async () => {
    const fetchImpl = vi.fn(async () => Response.json({ id: 7 }, { status: 201 }));

    expect(await sendPresenceEvent(API, signal, AT, fetchImpl)).toEqual({ ok: true, id: 7 });

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.toString()).toBe("http://localhost:3000/presence-events");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({
      presence: "away",
      smoothed: -70,
      cause: "signal",
      occurredAt: "2026-10-11T22:15:00.000Z",
    });
  });

  it("sends a blackout's smoothed as null, which the API accepts", async () => {
    const fetchImpl = vi.fn(async () => Response.json({ id: 8 }, { status: 201 }));
    await sendPresenceEvent(API, { presence: "unknown", smoothed: null, cause: "bluetooth_off" }, AT, fetchImpl);

    const [, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(JSON.parse(init.body as string)).toMatchObject({ smoothed: null, cause: "bluetooth_off" });
  });

  it("reports a rejection with the API's reasons rather than throwing", async () => {
    const fetchImpl = vi.fn(async () => Response.json({ error: "Invalid presence event" }, { status: 400 }));

    const result = await sendPresenceEvent(API, signal, AT, fetchImpl);
    expect(result).toEqual({ ok: false, reason: 'HTTP 400: {"error":"Invalid presence event"}' });
  });

  it("reports an unreachable API rather than throwing", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });

    expect(await sendPresenceEvent(API, signal, AT, fetchImpl)).toEqual({ ok: false, reason: "fetch failed" });
  });
});

describe("sendHeartbeat", () => {
  it("posts the current state and returns the API's notify decision", async () => {
    const fetchImpl = vi.fn(async () => Response.json({ notify: false }));

    expect(await sendHeartbeat(API, "away", AT, fetchImpl)).toEqual({ ok: true, notify: false });

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.toString()).toBe("http://localhost:3000/heartbeat");
    expect(JSON.parse(init.body as string)).toEqual({ presence: "away", sentAt: "2026-10-11T22:15:00.000Z" });
  });

  it("sends null presence before the first verdict", async () => {
    const fetchImpl = vi.fn(async () => Response.json({ notify: false }));
    await sendHeartbeat(API, null, AT, fetchImpl);

    const [, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(JSON.parse(init.body as string)).toMatchObject({ presence: null });
  });
});

describe("startHeartbeat", () => {
  const run = async (body: unknown, status = 200) => {
    const fetchImpl = vi.fn(async () => Response.json(body, { status }));
    const onNotify = vi.fn();
    const onFailure = vi.fn();
    const stop = startHeartbeat(API, () => "present", { onNotify, onFailure }, fetchImpl);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 0));
    stop();
    return { onNotify, onFailure };
  };

  it("nudges when the API says notify", async () => {
    const { onNotify, onFailure } = await run({ notify: true });
    expect(onNotify).toHaveBeenCalledOnce();
    expect(onFailure).not.toHaveBeenCalled();
  });

  it("stays quiet when the API says not to", async () => {
    const { onNotify } = await run({ notify: false });
    expect(onNotify).not.toHaveBeenCalled();
  });

  it("reports a failed beat instead of nudging", async () => {
    const { onNotify, onFailure } = await run({ error: "down" }, 500);
    expect(onNotify).not.toHaveBeenCalled();
    expect(onFailure).toHaveBeenCalledOnce();
  });
});
