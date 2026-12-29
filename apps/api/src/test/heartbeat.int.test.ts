import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startHarness, type Harness } from "./harness";

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(() => h.stop());
beforeEach(async () => {
  await h.reset();
  await h.request("PUT", "/schedule", { blocks: [{ weekday: 1, startTime: "09:00", endTime: "12:00" }] });
});
afterEach(() => {
  vi.useRealTimers();
});

// Only Date is faked: the server runs in this process, and faking timers would stall the DB socket.
const at = (iso: string) => vi.useFakeTimers({ toFake: ["Date"], now: new Date(iso) });
const beat = async (iso: string, presence: "present" | "away" | "unknown" | null = "present") => {
  at(iso);
  const { status, body } = await h.request("POST", "/heartbeat", { presence, sentAt: new Date(iso).toISOString() });
  expect(status).toBe(200);
  return body.notify as boolean;
};
const nudges = async () => (await h.sql(`SELECT event_id, sent_at FROM notifications ORDER BY sent_at`)).length;

describe("POST /heartbeat { notify }", () => {
  it("nudges a present phone in a session, then waits out the interval", async () => {
    expect(await beat("2026-11-09T10:00:00-08:00")).toBe(true);
    expect(await beat("2026-11-09T10:01:00-08:00")).toBe(false);
    expect(await beat("2026-11-09T10:09:00-08:00")).toBe(false);
    expect(await beat("2026-11-09T10:10:00-08:00")).toBe(true);
    expect(await nudges()).toBe(2);
  });

  it("stays quiet outside a session", async () => {
    expect(await beat("2026-11-09T13:00:00-08:00")).toBe(false);
    expect(await nudges()).toBe(0);
  });

  it.each(["away", "unknown", null] as const)("stays quiet when the phone is %s", async (presence) => {
    expect(await beat("2026-11-09T10:00:00-08:00", presence)).toBe(false);
  });

  it("does not let an away stretch reset the interval", async () => {
    expect(await beat("2026-11-09T10:00:00-08:00")).toBe(true);
    expect(await beat("2026-11-09T10:01:00-08:00", "away")).toBe(false);
    expect(await beat("2026-11-09T10:02:00-08:00")).toBe(false);
  });

  it("stays quiet during a short break and nudges once it's ended", async () => {
    at("2026-11-09T10:00:00-08:00");
    expect((await h.request("POST", "/breaks", { kind: "short" })).status).toBe(201);
    expect(await beat("2026-11-09T10:01:00-08:00")).toBe(false);

    at("2026-11-09T10:02:00-08:00");
    expect((await h.request("POST", "/breaks/current/end")).status).toBe(200);
    expect(await beat("2026-11-09T10:03:00-08:00")).toBe(true);
  });

  it("nudges during a manual session outside the schedule", async () => {
    at("2026-11-09T07:00:00-08:00");
    expect((await h.request("POST", "/sessions", { minutes: 30 })).status).toBe(201);
    expect(await beat("2026-11-09T07:01:00-08:00")).toBe(true);
  });

  it("uses the user's interval", async () => {
    await h.sql(`UPDATE users SET notify_interval_s = 120`);
    expect(await beat("2026-11-09T10:00:00-08:00")).toBe(true);
    expect(await beat("2026-11-09T10:01:00-08:00")).toBe(false);
    expect(await beat("2026-11-09T10:02:00-08:00")).toBe(true);
  });

  it("nudges on the beat that resumes after a gap, with the phone still present", async () => {
    expect(await beat("2026-11-09T09:00:00-08:00", "away")).toBe(false);
    expect(await beat("2026-11-09T10:00:00-08:00")).toBe(true);
    const causes = await h.sql(`SELECT cause FROM presence_events ORDER BY occurred_at`);
    expect(causes.map((r) => r.cause)).toEqual(["heartbeat_gap", "heartbeat_resume"]);
  });
});
