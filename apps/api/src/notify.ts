import type { presence } from "./schema";

export interface NotifyInputs {
  /** `sessionAt(now).on`. */
  readonly sessionOn: boolean;
  /** What the Mac reports; null before its first verdict. */
  readonly presence: (typeof presence.enumValues)[number] | null;
  /** The user's last nudge, of any episode. */
  readonly lastNudgeAt: Date | null;
  readonly intervalS: number;
  readonly now: Date;
}

/**
 * Nudge when the phone is present during a session, at most once per interval. The interval runs
 * from the last nudge, not from the arrival: a phone hovering at the threshold re-arrives every
 * debounce, and resetting on arrival would turn that into a nudge every ~20s.
 */
export function shouldNotify(inputs: NotifyInputs): boolean {
  if (!inputs.sessionOn || inputs.presence !== "present") return false;
  if (inputs.lastNudgeAt === null) return true;
  return inputs.now.getTime() - inputs.lastNudgeAt.getTime() >= inputs.intervalS * 1000;
}
