// Escalation Bridge: one CEO escalation card per thread that is waiting on
// the CEO, on the Omarchy shell plugin `athreesh.escalations`.
//
// A card goes up only when the waiting thread is
//   1. e-staff in ~/.bb/org/roster.json, or
//   2. a top-level thread (no parent: the CEO opened it directly), or
//   3. a thread whose current turn the CEO started by typing in it.
// Manager-delegated employee turns never reach the CEO directly.
//
// bb has no "interaction answered" event, so the card leaves when the thread
// moves again: new thread events after the question (answered, brush sweep),
// its turn ends (sweep), it fails (fade), or it is archived/deleted (fade).
// One source: bb's own push notifications stay off; this is the only alert.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { BbPluginApi } from "@get-bb/plugin-sdk";

const IPC = process.env.BB_ESCALATION_IPC ?? "athreesh.escalations";
// Events that land this soon after the question are part of asking it.
const SETTLE_MS = 2000;

type Waiting = { eid: string; since: number; baseSequence: number };

export default async function plugin(bb: BbPluginApi) {
  const dataDir = process.env.BB_DATA_DIR ?? join(homedir(), ".bb");
  const rosterPath = join(dataDir, "org", "roster.json");
  const waiting = new Map<string, Waiting>();
  const lastInitiator = new Map<string, string>();

  function card(args: string[]): Promise<void> {
    return new Promise((resolve) => {
      execFile("omarchy-shell", ["-q", IPC, ...args], { timeout: 5_000 }, (error) => {
        if (error) bb.log.warn(`card ${args[0]} failed: ${error.message}`);
        resolve();
      });
    });
  }

  async function isEstaff(threadId: string): Promise<boolean> {
    try {
      const roster = JSON.parse(await readFile(rosterPath, "utf8")) as {
        threads?: Record<string, { role?: unknown }>;
      };
      return roster.threads?.[threadId]?.role === "estaff";
    } catch {
      return false;
    }
  }

  async function shouldEscalate(thread: { id: string; parentThreadId: string | null }) {
    if (await isEstaff(thread.id)) return "e-staff";
    if (thread.parentThreadId === null) return "top-level";
    if (lastInitiator.get(thread.id) === "user") return "you started this turn";
    return null;
  }

  // What is being asked, in one line, from whatever shape the payload has.
  function describe(interaction: unknown): string {
    const p = (interaction as { payload?: Record<string, unknown> })?.payload ?? {};
    const pick = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
    const questions = Array.isArray(p.questions) ? (p.questions as Record<string, unknown>[]) : [];
    const text =
      pick(questions[0]?.question) ??
      pick(p.question) ??
      pick(p.title) ??
      pick(p.prompt) ??
      pick(p.message) ??
      (p.kind === "approval" ? "Approval requested" : "Your answer is needed");
    const more = questions.length > 1 ? ` (+${questions.length - 1} more)` : "";
    return (text + more).replace(/\s+/g, " ").slice(0, 190);
  }

  async function resolve(threadId: string, how: "complete" | "cancel", why: string) {
    const w = waiting.get(threadId);
    if (!w) return;
    waiting.delete(threadId);
    bb.log.info(`${threadId}: ${how} (${why})`);
    await card([how, w.eid]);
  }

  // Remember who started each turn; never holds a message.
  bb.experimental_hooks.on("message.dispatch", (ctx) => {
    lastInitiator.set(ctx.thread.id, ctx.initiator);
    return { action: "proceed" };
  });

  bb.events.on("interaction.pending", async ({ thread, interaction }) => {
    const reason = await shouldEscalate(thread);
    if (!reason) {
      bb.log.info(`${thread.id}: question not escalated (delegated employee turn)`);
      return;
    }
    const eid = `bb-${thread.id}`;
    waiting.set(thread.id, { eid, since: Date.now(), baseSequence: -1 });
    const who = thread.title ?? thread.titleFallback ?? thread.id;
    bb.log.info(`${thread.id}: card up (${reason})`);
    await card(["show", eid, "decision", "Decision needed", describe(interaction), who, ""]);
  });

  bb.events.on("experimental_thread.events", ({ thread, sequence }) => {
    const w = waiting.get(thread.id);
    if (!w) return;
    if (Date.now() - w.since < SETTLE_MS || w.baseSequence < 0) {
      w.baseSequence = Math.max(w.baseSequence, sequence);
      return;
    }
    if (sequence > w.baseSequence) void resolve(thread.id, "complete", "thread moved on");
  });
  bb.events.on("thread.idle", ({ thread }) => void resolve(thread.id, "complete", "turn ended"));
  bb.events.on("thread.failed", ({ thread }) => void resolve(thread.id, "cancel", "turn failed"));
  bb.events.on("thread.archived", ({ thread }) => void resolve(thread.id, "cancel", "archived"));
  bb.events.on("thread.deleted", ({ thread }) => void resolve(thread.id, "cancel", "deleted"));

  bb.onDispose(() => {
    for (const id of [...waiting.keys()]) void resolve(id, "cancel", "bridge unloaded");
  });

  bb.log.info("escalation bridge loaded");
}
