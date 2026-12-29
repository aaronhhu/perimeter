import { describe, expect, it } from "vitest";
import { shouldNotify, type NotifyInputs } from "./notify";

const NOW = new Date("2026-11-09T18:00:00.000Z");
const base: NotifyInputs = { sessionOn: true, presence: "present", lastNudgeAt: null, intervalS: 600, now: NOW };
const ago = (s: number) => new Date(NOW.getTime() - s * 1000);

describe("shouldNotify", () => {
  it("nudges a present phone during a session that has never been nudged", () => {
    expect(shouldNotify(base)).toBe(true);
  });

  it("stays quiet outside a session", () => {
    expect(shouldNotify({ ...base, sessionOn: false })).toBe(false);
  });

  it.each(["away", "unknown", null] as const)("stays quiet when the phone is %s", (presence) => {
    expect(shouldNotify({ ...base, presence })).toBe(false);
  });

  it("waits out the interval since the last nudge", () => {
    expect(shouldNotify({ ...base, lastNudgeAt: ago(60) })).toBe(false);
    expect(shouldNotify({ ...base, lastNudgeAt: ago(599) })).toBe(false);
  });

  it("nudges again once exactly the interval has passed", () => {
    expect(shouldNotify({ ...base, lastNudgeAt: ago(600) })).toBe(true);
  });

  it("uses the user's interval", () => {
    expect(shouldNotify({ ...base, intervalS: 120, lastNudgeAt: ago(120) })).toBe(true);
    expect(shouldNotify({ ...base, intervalS: 3600, lastNudgeAt: ago(600) })).toBe(false);
  });
});
