import { desc, eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { recordContact } from "../contact";
import { CURRENT_USER_ID } from "../currentUser";
import { db } from "../db";
import { shouldNotify } from "../notify";
import { notifications, presence, presenceEvents, users } from "../schema";
import { sessionAt } from "../session";
import { loadSessionInputs } from "../sessionInputs";
import { badRequest } from "./validation";

const heartbeat = z.strictObject({
  // Null for the ~30s after launch before the app's first verdict.
  presence: z.enum(presence.enumValues).nullable(),
  sentAt: z.iso.datetime({ offset: true }),
});

export const heartbeatRouter = Router();

heartbeatRouter.post("/heartbeat", async (req, res) => {
  const parsed = heartbeat.safeParse(req.body);
  if (!parsed.success) {
    badRequest(res, "Invalid heartbeat", parsed.error);
    return;
  }

  const { presence: current } = parsed.data;
  const sentAt = new Date(parsed.data.sentAt);
  // Rules run on the server's clock; sentAt is only the Mac's account of when it was heard from.
  const now = new Date();
  const notify = await db.transaction(async (tx) => {
    // recordContact's row lock also covers the nudge check: two heartbeats racing can't both nudge.
    const gap = await recordContact(tx, CURRENT_USER_ID, sentAt);
    // The app only sends what changes, and a Mac waking with the phone where it left it changes
    // nothing — without this the timeline would read unknown until the phone next moved.
    if (gap && (current === "present" || current === "away")) {
      await tx
        .insert(presenceEvents)
        .values({ userId: CURRENT_USER_ID, presence: current, cause: "heartbeat_resume", occurredAt: sentAt });
    }

    const inputs = await loadSessionInputs(tx, CURRENT_USER_ID, now);
    const [user] = await tx
      .select({ intervalS: users.notifyIntervalS })
      .from(users)
      .where(eq(users.id, CURRENT_USER_ID));
    const [last] = await tx
      .select({ sentAt: notifications.sentAt })
      .from(notifications)
      .where(eq(notifications.userId, CURRENT_USER_ID))
      .orderBy(desc(notifications.sentAt))
      .limit(1);
    if (user === undefined) throw new Error(`No user with id ${CURRENT_USER_ID}`);

    const decision = shouldNotify({
      sessionOn: sessionAt(now, inputs).on,
      presence: current,
      lastNudgeAt: last?.sentAt ?? null,
      intervalS: user.intervalS,
      now,
    });
    // Recorded before the Mac shows it: a nudge whose response is lost still starts the interval,
    // which errs towards one missed nudge rather than a repeat a minute later.
    if (decision) await tx.insert(notifications).values({ userId: CURRENT_USER_ID, sentAt: now });
    return decision;
  });

  res.json({ notify });
});
