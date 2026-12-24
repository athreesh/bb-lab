// bb-plugin-agent-badge — backend.
//
// Serves the e-staff grants (~/.bb/org/roster.json, owned by the `org`
// command) to the badge UI, and runs `org promote|demote` when the user
// changes a role from the badge. The `org` command stays the one writer.
import { execFile } from "node:child_process";
import { existsSync, watch, type FSWatcher } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

/** E-staff grants by thread id. The value is the CEO's justification. */
const grantsSchema = z.record(z.string(), z.string().nullable());
export type Grants = z.infer<typeof grantsSchema>;

/** What the badge says about an agent. The agent keeps it current. */
const profileSchema = z.object({
  name: z.string().optional(),
  does: z.string().optional(),
  now: z.string().optional(),
  pinned: z.array(z.string()).optional(),
  updatedAt: z.string().optional(),
});
export type Profile = z.infer<typeof profileSchema>;
const profilesSchema = z.record(z.string(), profileSchema);
export type Profiles = z.infer<typeof profilesSchema>;

const threadIdSchema = z.string().regex(/^thr_[a-z0-9]+$/);

export const rpcContract = defineRpcContract({
  roster: {
    input: z.null(),
    output: z.object({
      estaff: grantsSchema,
      profiles: profilesSchema,
      /** Requests waiting in each thread's queue. */
      waiting: z.record(z.string(), z.number()),
      /** The CEO's hiring freeze: the reason when it is on, else null. */
      hiringFrozen: z.string().nullable(),
    }),
  },
  promote: {
    input: z.object({
      threadId: threadIdSchema,
      why: z.string().trim().min(10).max(500),
    }),
    output: z.object({ ok: z.literal(true) }),
  },
  demote: {
    input: z.object({ threadId: threadIdSchema }),
    output: z.object({ ok: z.literal(true) }),
  },
});

/** Realtime channel app.tsx listens on. */
const ROSTER_CHANGED = "roster-changed";

const rosterFileSchema = z.object({
  threads: z.record(
    z.string(),
    z.looseObject({ role: z.string(), why: z.string().optional() }),
  ),
});

export default async function plugin(bb: BbPluginApi) {
  const dataDir = process.env.BB_DATA_DIR ?? join(homedir(), ".bb");
  const orgDir = join(dataDir, "org");
  const rosterPath = join(orgDir, "roster.json");
  const profilesPath = join(orgDir, "profiles.json");
  // An optional desktop card for overload alerts: an omarchy-shell plugin id.
  const cardIpc = process.env.BB_ESCALATION_IPC ?? "athreesh.escalations";
  const orgCommand = join(homedir(), ".local", "bin", "org");

  async function readGrants(): Promise<Grants> {
    let text: string;
    try {
      text = await readFile(rosterPath, "utf8");
    } catch {
      return {}; // No roster yet: nobody is e-staff.
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      bb.log.warn("roster file is not valid JSON");
      return {};
    }
    const parsed = rosterFileSchema.safeParse(json);
    if (!parsed.success) {
      bb.log.warn(`roster file is not valid: ${parsed.error.message}`);
      return {};
    }
    const grants: Grants = {};
    for (const [id, entry] of Object.entries(parsed.data.threads)) {
      if (entry.role === "estaff") grants[id] = entry.why ?? null;
    }
    return grants;
  }

  // contributeInstructions is synchronous, so profiles are kept in memory and
  // refreshed when the file changes.
  let profiles: Profiles = {};
  async function refreshProfiles(): Promise<void> {
    try {
      const json: unknown = JSON.parse(await readFile(profilesPath, "utf8"));
      const parsed = z.object({ threads: profilesSchema }).safeParse(json);
      if (parsed.success) profiles = parsed.data.threads;
      else bb.log.warn(`profiles file is not valid: ${parsed.error.message}`);
    } catch {
      // No profiles yet, or a half-written file: keep what we have.
    }
  }
  await refreshProfiles();

  /** The reason for the CEO's hiring freeze, or null when hiring is open. */
  async function hiringFrozen(): Promise<string | null> {
    try {
      const json: unknown = JSON.parse(
        await readFile(join(orgDir, "config.json"), "utf8"),
      );
      const parsed = z
        .object({
          hiringFreeze: z.object({ on: z.boolean(), why: z.string().optional() }),
        })
        .safeParse(json);
      if (!parsed.success || !parsed.data.hiringFreeze.on) return null;
      return parsed.data.hiringFreeze.why ?? "The CEO froze hiring.";
    } catch {
      return null;
    }
  }

  function runOrg(args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
      execFile(orgCommand, args, { timeout: 30_000 }, (error, stdout, stderr) => {
        if (error) reject(new Error(stderr.trim() || error.message));
        else resolve(stdout);
      });
    });
  }

  // Every agent gets this tool, on every provider. It is how an agent keeps
  // its own badge current.
  bb.agents.registerTool({
    name: "org_profile",
    description:
      "Set what your badge says about you, so the CEO can recognize you at a glance: your name, what you do, and what you work on now. Send only the fields that changed.",
    instructions: [
      "The CEO reads a badge at the top of your thread to recognize you. Keep it true with org_profile.",
      "- name: a job title for you, 2 to 4 words, such as \"Security lead\". The Chief Agent Officer assigns it; set one only until then.",
      "- does: one sentence that starts with a verb. Say your area and the result the CEO gets from you.",
      "- now: the one thing you work on in this turn. Use plain words, not file names or ticket numbers.",
      "Call it in your first turn. Call it again with `now` when your focus changes, and with `does` when your job changes.",
      "Do not use marketing words. A field that the CEO or the Chief Agent Officer set stays as they wrote it; if it is wrong, say so in your reply.",
    ].join("\n"),
    presentation: {
      label: { pending: "Updating badge", completed: "Updated badge" },
      suppress: true,
    },
    parameters: z.object({
      name: z.string().trim().min(2).max(32).optional(),
      does: z.string().trim().min(10).max(140).optional(),
      now: z.string().trim().min(3).max(140).optional(),
    }),
    async execute({ name, does, now }, { threadId }) {
      const args = ["profile", threadId, "--by", "agent"];
      if (name !== undefined) args.push("--name", name);
      if (does !== undefined) args.push("--does", does);
      if (now !== undefined) args.push("--now", now);
      const out = await runOrg(args);
      await refreshProfiles();
      bb.realtime.publish(ROSTER_CHANGED, {});
      return out.trim();
    },
  });

  // Each new session sees its own badge, so the agent corrects it when it is
  // missing or no longer true.
  bb.agents.contributeInstructions(({ threadId }) => {
    const handoffPath = join(dataDir, "thread-storage", threadId, "HANDOFF.md");
    const handoff = existsSync(handoffPath)
      ? `Your handoff note is ${handoffPath}. Update it when your job, your state or the CEO's decisions change, and before you end a long turn.`
      : `You have no handoff note. Write ${handoffPath} in this turn: your job, what is done, what is in progress, what waits on the CEO, their decisions and why, where your files are, and what you would do next. A successor must be able to start from it.`;
    const style =
      "Every message the CEO reads must be easy to act on: action first, plain words, one question, at most 5 items, one next action.";
    return `${badgeInstructions(threadId)}\n\n${handoff}\n\n${style}`;
  });
  function badgeInstructions(threadId: string): string {
    const profile = profiles[threadId];
    if (!profile?.does) {
      return "Your badge has no profile yet. Call org_profile with name, does and now before you start the work.";
    }
    return [
      "Your badge now says:",
      `- name: ${profile.name ?? "(none)"}`,
      `- does: ${profile.does}`,
      `- now: ${profile.now ?? "(none)"}`,
      "Call org_profile when any of this is not true any more.",
    ].join("\n");
  }

  bb.rpc.register(rpcContract, {
    roster: async () => {
      await refreshProfiles();
      return {
        estaff: await readGrants(),
        profiles,
        waiting: Object.fromEntries(
          [...waiting].map(([id, rows]) => [id, rows.size]),
        ),
        hiringFrozen: await hiringFrozen(),
      };
    },
    promote: async ({ threadId, why }) => {
      await runOrg(["promote", threadId, "--why", why]);
      bb.realtime.publish(ROSTER_CHANGED, {});
      return { ok: true as const };
    },
    demote: async ({ threadId }) => {
      await runOrg(["demote", threadId]);
      bb.realtime.publish(ROSTER_CHANGED, {});
      return { ok: true as const };
    },
  });

  // ---- One request at a time ------------------------------------------------
  //
  // A request that arrives while an agent works would join its running turn
  // and interrupt it. This checkpoint makes such requests wait in the agent's
  // queue instead. bb sends the next one when the current turn ends.
  //
  //   every role  its manager, and anyone above its manager, always steers
  //   employee    no one else interrupts: other requests wait their turn
  //   manager     its own reports may also interrupt
  //   director    its own organization may also interrupt
  //   e-staff   may be interrupted, up to ESTAFF_JOINS requests per turn
  //
  // What the CEO types into a thread directly always goes through: the composer
  // already lets them choose between steering and queueing. bb's own system
  // messages (retries, child-finished notices) also go through.
  type OrgRole = "estaff" | "director" | "manager" | "employee";
  const ESTAFF_JOINS = 3;
  const OVERLOAD_AT: Record<OrgRole, number> = {
    employee: 3,
    manager: 5,
    director: 8,
    estaff: 12,
  };

  let parents = new Map<string, string | null>();
  let treeReadAt = 0;
  async function refreshTree(force = false): Promise<void> {
    if (!force && Date.now() - treeReadAt < 30_000) return;
    const next = new Map<string, string | null>();
    for (let offset = 0; offset < 5000; offset += 200) {
      const page = await bb.sdk.threads.list({ limit: 200, offset });
      for (const thread of page) next.set(thread.id, thread.parentThreadId);
      if (page.length < 200) break;
    }
    parents = next;
    treeReadAt = Date.now();
  }
  function levelsBelow(id: string): number {
    let levels = 0;
    let layer = [id];
    const seen = new Set(layer);
    while (levels < 64) {
      const next: string[] = [];
      for (const [child, parent] of parents) {
        if (parent !== null && layer.includes(parent) && !seen.has(child)) {
          seen.add(child);
          next.push(child);
        }
      }
      if (next.length === 0) break;
      levels += 1;
      layer = next;
    }
    return levels;
  }
  /** True when `ancestor` is above `id` in the reporting line. */
  function isAbove(ancestor: string, id: string): boolean {
    let current = parents.get(id) ?? null;
    for (let depth = 0; current !== null && depth < 64; depth += 1) {
      if (current === ancestor) return true;
      current = parents.get(current) ?? null;
    }
    return false;
  }
  async function roleOf(id: string): Promise<OrgRole> {
    if (id in (await readGrants())) return "estaff";
    const levels = levelsBelow(id);
    return levels >= 2 ? "director" : levels === 1 ? "manager" : "employee";
  }

  /** Requests an e-staff thread let into its running turn. Reset when idle. */
  const joinsThisTurn = new Map<string, number>();

  bb.experimental_hooks.on("message.dispatch", async (ctx) => {
    try {
      if (ctx.attempt !== "join-turn") return { action: "proceed" };
      // Hidden threads are workers that a plugin runs, such as council seats.
      // Their plugin paces them; the org queue does not hold their messages.
      if (ctx.thread.visibility === "hidden") return { action: "proceed" };
      // The CEO typing in the thread, and bb's own notices, are not held.
      const fromPlugin = ctx.originPluginId !== null;
      if (ctx.initiator === "system") return { action: "proceed" };
      if (ctx.initiator === "user" && !fromPlugin) return { action: "proceed" };
      if (ctx.initiator === "mixed" && !fromPlugin) return { action: "proceed" };

      await refreshTree();
      const id = ctx.thread.id;
      const role = await roleOf(id);
      const sender =
        ctx.senderThreadId !== null && ctx.senderThreadId !== "mixed"
          ? ctx.senderThreadId
          : null;

      // A manager always steers: anyone above this agent in its reporting
      // line reaches it at once, whatever its role.
      if (sender !== null && isAbove(sender, id)) return { action: "proceed" };

      if (role === "estaff") {
        const joins = joinsThisTurn.get(id) ?? 0;
        if (joins < ESTAFF_JOINS) {
          joinsThisTurn.set(id, joins + 1);
          return { action: "proceed" };
        }
        return {
          action: "wait",
          reason: `Queued: this e-staff agent already took ${ESTAFF_JOINS} requests in this turn. It gets this one next.`,
        };
      }
      if (sender !== null) {
        const fromManager = parents.get(id) === sender;
        const fromReport = parents.get(sender) === id;
        if (role === "manager" && (fromManager || fromReport)) {
          return { action: "proceed" };
        }
        if (role === "director" && (isAbove(sender, id) || isAbove(id, sender))) {
          return { action: "proceed" };
        }
      }
      const who =
        role === "employee"
          ? "An employee is only interrupted by its managers."
          : `A ${role} is only interrupted by its own team and its managers.`;
      return {
        action: "wait",
        reason: `Queued: ${who} It gets this request when the current work ends.`,
      };
    } catch (error) {
      // Never let a fault here stop a message.
      bb.log.warn(`dispatch checkpoint failed open: ${String(error)}`);
      return { action: "proceed" };
    }
  });

  // ---- Directory -------------------------------------------------------------
  //
  // Before an agent hires, it must know who already exists. This tool gives
  // any agent the org chart: each agent's job, manager, state and backlog.
  bb.agents.registerTool({
    name: "org_directory",
    description:
      "List every agent in the company: job title, what it does, role, manager, whether it is working, and how many requests wait in its queue. Use it before you delegate or hire, to find an existing agent or team that already covers the work.",
    instructions: [
      "Before you delegate work, call org_directory and follow this order:",
      "1. Give the work to an existing employee whose job already covers it and who is not overloaded.",
      "2. If an existing team covers it but has no free employee, hire one new employee into that team.",
      "3. Create a new team only when no existing team covers the work. Ask the Chief Agent Officer first if you are not sure.",
    ].join("\n"),
    presentation: {
      label: { pending: "Reading the org chart", completed: "Read the org chart" },
    },
    parameters: z.object({}),
    async execute() {
      await refreshTree(true);
      await refreshProfiles();
      const grants = await readGrants();
      const rows: string[] = [];
      for (let offset = 0; offset < 5000; offset += 200) {
        const page = await bb.sdk.threads.list({ limit: 200, offset });
        for (const thread of page) {
          const profile = profiles[thread.id];
          const levels = levelsBelow(thread.id);
          const role =
            thread.id in grants
              ? "e-staff"
              : levels >= 2
                ? "director"
                : levels === 1
                  ? "manager"
                  : "employee";
          const parent = thread.parentThreadId;
          const manager =
            parent === null
              ? "CEO"
              : `${profiles[parent]?.name ?? "unnamed"} (${parent})`;
          const queued = waiting.get(thread.id)?.size ?? 0;
          rows.push(
            [
              `${profile?.name ?? thread.title ?? "unnamed"} (${thread.id})`,
              `  role: ${role} · reports to: ${manager} · ${thread.status === "active" ? "working" : thread.status} · ${queued} waiting`,
              `  does: ${profile?.does ?? "no description yet"}`,
            ].join("\n"),
          );
        }
        if (page.length < 200) break;
      }
      const text = rows.join("\n");
      return text.length > 24_000 ? `${text.slice(0, 24_000)}\n… (cut)` : text;
    },
  });

  // ---- Overload --------------------------------------------------------------
  //
  // Count the requests waiting in each thread's queue, show the count on the
  // badge, and tell the CEO once when an agent goes over its limit.
  const waiting = new Map<string, Set<string>>();
  const alerted = new Set<string>();
  let waitingTimer: NodeJS.Timeout | null = null;
  function publishWaiting(): void {
    if (waitingTimer) return;
    waitingTimer = setTimeout(() => {
      waitingTimer = null;
      bb.realtime.publish(ROSTER_CHANGED, {});
    }, 300);
  }
  async function checkOverload(threadId: string): Promise<void> {
    const count = waiting.get(threadId)?.size ?? 0;
    await refreshTree();
    // Only agents in the org chart can be overloaded. Hidden workers are not
    // in it, and hiring does not help them.
    if (!parents.has(threadId)) return;
    const role = await roleOf(threadId);
    if (count < OVERLOAD_AT[role]) {
      if (count === 0 && alerted.delete(threadId)) {
        // The episode is over: sweep the card away.
        execFile(
          "omarchy-shell",
          [cardIpc, "complete", `overload-${threadId}`],
          { timeout: 15_000 },
          () => undefined,
        );
      }
      return;
    }
    if (alerted.has(threadId)) return;
    alerted.add(threadId);
    const name = profiles[threadId]?.name ?? threadId;
    bb.log.warn(`overloaded: ${threadId} has ${count} requests waiting`);
    // The CEO keeps one source of notifications: the CEO escalation card. bb push
    // stays off.
    execFile(
      "omarchy-shell",
      [
        cardIpc,
        "show",
        `overload-${threadId}`,
        "decision",
        `${name} is overloaded`,
        `${count} requests are waiting for this ${role}. Hire help or move work.`,
        "Chief Agent Officer",
        `The limit for a ${role} is ${OVERLOAD_AT[role]} waiting requests.`,
      ],
      { timeout: 15_000 },
      (error) => {
        if (error) bb.log.warn(`overload card failed: ${error.message}`);
      },
    );
    void runOrg([
      "note",
      threadId,
      "--kind",
      "concern",
      `Overloaded: ${count} requests waiting (limit for a ${role} is ${OVERLOAD_AT[role]}).`,
    ]).catch(() => undefined);
  }
  bb.events.on("message.queued", ({ entry }) => {
    const rows = waiting.get(entry.threadId) ?? new Set<string>();
    rows.add(entry.id);
    waiting.set(entry.threadId, rows);
    publishWaiting();
    void checkOverload(entry.threadId).catch(() => undefined);
  });
  const settle = ({ entry }: { entry: { id: string; threadId: string } }) => {
    const rows = waiting.get(entry.threadId);
    if (!rows) return;
    rows.delete(entry.id);
    if (rows.size === 0) waiting.delete(entry.threadId);
    publishWaiting();
    void checkOverload(entry.threadId).catch(() => undefined);
  };
  bb.events.on("message.dispatched", settle);
  bb.events.on("message.cancelled", settle);
  bb.events.on("thread.idle", ({ thread }) => {
    joinsThisTurn.delete(thread.id);
  });
  bb.events.on("thread.created", () => void refreshTree(true).catch(() => undefined));
  bb.events.on("thread.archived", ({ thread }) => {
    waiting.delete(thread.id);
    void refreshTree(true).catch(() => undefined);
  });
  bb.events.on("experimental_thread.parentChanged", () =>
    void refreshTree(true).catch(() => undefined),
  );
  bb.onDispose(() => {
    if (waitingTimer) clearTimeout(waitingTimer);
  });
  // Rows queued before this plugin loaded.
  try {
    await refreshTree(true);
    for (const id of parents.keys()) {
      const listed = await bb.sdk.threads.queuedMessages.list({ threadId: id });
      const ids = listed.map((row) => row.id);
      if (ids.length > 0) waiting.set(id, new Set(ids));
    }
  } catch (error) {
    bb.log.warn(`could not read the queues at start: ${String(error)}`);
  }

  // Every new agent is sent to the Chief Agent Officer for a job title. New
  // threads are collected for two minutes, so a burst of hires costs the CAO
  // one turn and each thread has its title and first task by then.
  const ONBOARD_DELAY_MS = 120_000;
  const newHires = new Set<string>();
  let onboardTimer: NodeJS.Timeout | null = null;
  async function caoThreadId(): Promise<string | null> {
    try {
      const json: unknown = JSON.parse(
        await readFile(join(orgDir, "config.json"), "utf8"),
      );
      const parsed = z.object({ caoThreadId: threadIdSchema }).safeParse(json);
      return parsed.success ? parsed.data.caoThreadId : null;
    } catch {
      return null;
    }
  }
  async function selfBadgedThreads(): Promise<Set<string>> {
    try {
      const marks = z
        .object({ threads: z.record(z.string(), z.object({ work: z.string() }).passthrough()) })
        .parse(JSON.parse(await readFile(join(orgDir, "work.json"), "utf8")));
      const models = z
        .object({ work: z.record(z.string(), z.object({ badge: z.unknown().optional() }).passthrough()).optional() })
        .parse(JSON.parse(await readFile(join(orgDir, "models.json"), "utf8")));
      const badged = new Set(Object.entries(models.work ?? {}).filter(([, rule]) => rule.badge).map(([kind]) => kind));
      return new Set(Object.entries(marks.threads).filter(([, mark]) => badged.has(mark.work)).map(([id]) => id));
    } catch {
      return new Set(); // No marks or no rules: onboard everyone, as before.
    }
  }
  async function sendOnboarding(): Promise<void> {
    onboardTimer = null;
    const created = [...newHires];
    newHires.clear();
    // Leave out threads that were deleted or archived in the meantime.
    const alive =
      created.length === 0
        ? []
        : await bb.sdk.threads.list({ threadIds: created, limit: 200 });
    // Threads marked for work whose rule gives a fixed badge
    // get that badge from `org work set`. They need no job title from the CAO.
    const selfBadged = await selfBadgedThreads();
    const ids = alive.map((thread) => thread.id).filter((id) => !selfBadged.has(id));
    const cao = await caoThreadId();
    if (cao === null || ids.length === 0) return;
    const text = [
      `[org] ${ids.length} new ${ids.length === 1 ? "agent" : "agents"} joined: ${ids.join(", ")}.`,
      "You are the Chief Agent Officer. Run `org onboard` to see each one's first task.",
      'Give each a job title and description: `org profile <thread> --by cao --name "..." --does "..."`.',
      'Rename each thread to match: `bb thread update <thread> --title "<Job title>: <topic>"`.',
      "Add a personnel note with `org note <thread> --kind title \"...\"`. Keep your reply to one line per agent.",
    ].join("\n");
    try {
      await bb.sdk.threads.send({
        threadId: cao,
        mode: "auto",
        input: [{ type: "text", text, mentions: [] }],
      });
    } catch (error) {
      bb.log.warn(`could not send onboarding to ${cao}: ${String(error)}`);
    }
  }
  bb.events.on("thread.created", ({ thread }) => {
    if (thread.visibility === "hidden") return; // Background workers have no badge.
    newHires.add(thread.id);
    if (onboardTimer) clearTimeout(onboardTimer);
    onboardTimer = setTimeout(() => void sendOnboarding(), ONBOARD_DELAY_MS);
  });
  bb.onDispose(() => {
    if (onboardTimer) clearTimeout(onboardTimer);
  });

  // ---- System of record --------------------------------------------------------
  //
  // When an agent leaves, keep who it was and what it did. Archiving keeps the
  // history in bb; deleting removes it, so a full copy is saved first.
  const archiveDir = join(orgDir, "archive");
  const exporting = new Set<string>();
  const exportAsks = new Map<string, number>();
  async function hasCopy(threadId: string): Promise<boolean> {
    try {
      await readFile(join(archiveDir, `${threadId}.jsonl.zst`));
      return true;
    } catch {
      return false;
    }
  }
  async function keepCopy(threadId: string): Promise<void> {
    if (exporting.has(threadId)) return;
    exporting.add(threadId);
    try {
      const file = await bb.sdk.threads.experimental_export({ threadId });
      await mkdir(archiveDir, { recursive: true });
      await writeFile(join(archiveDir, `${threadId}.jsonl.zst`), file, {
        mode: 0o600,
      });
    } catch (error) {
      bb.log.warn(`could not export ${threadId}: ${String(error)}`);
    } finally {
      exporting.delete(threadId);
    }
  }
  function recordDeparture(
    event: "archived" | "deleted" | "returned",
    thread: {
      id: string;
      title: string | null;
      parentThreadId: string | null;
      providerId: string;
      createdAt: number;
    },
  ): void {
    const payload = JSON.stringify({
      id: thread.id,
      title: thread.title,
      parentThreadId: thread.parentThreadId,
      providerId: thread.providerId,
      createdAt: thread.createdAt,
    });
    void runOrg(["_depart", event, payload]).catch((error) =>
      bb.log.warn(`could not record ${event} of ${thread.id}: ${String(error)}`),
    );
  }
  bb.events.on("thread.archived", ({ thread }) => {
    if (thread.visibility === "hidden") return;
    void keepCopy(thread.id).then(() => recordDeparture("archived", thread));
  });
  bb.events.on("thread.unarchived", ({ thread }) => {
    if (thread.visibility === "hidden") return;
    recordDeparture("returned", thread);
  });
  bb.events.on("thread.deleted", ({ thread }) => {
    if (thread.visibility === "hidden") return;
    void keepCopy(thread.id).then(() => recordDeparture("deleted", thread));
  });
  // bb asks before it removes a deleted thread's rows. Hold it until the copy
  // exists, but never for more than about a minute.
  bb.experimental_hooks.on("thread.delete_finalize", async ({ threadId }) => {
    try {
      if (await hasCopy(threadId)) return { action: "proceed" };
      const asks = (exportAsks.get(threadId) ?? 0) + 1;
      exportAsks.set(threadId, asks);
      if (asks > 6) {
        bb.log.warn(`gave up waiting for a copy of ${threadId}`);
        exportAsks.delete(threadId);
        return { action: "proceed" };
      }
      void keepCopy(threadId);
      return { action: "wait" };
    } catch {
      return { action: "proceed" };
    }
  });

  // Each role runs on the model ~/.bb/org/models.json gives it. A thread's role
  // changes when the tree, the roster or that config changes, so each of those
  // runs `org model sync`. The command does nothing while "auto" is false.
  const MODEL_SYNC_DELAY_MS = 3_000;
  const MODEL_SYNC_EVERY_MS = 10 * 60_000; // Catches a thread that was moved to another parent.
  let modelSyncTimer: NodeJS.Timeout | null = null;
  let modelSyncRunning = false;
  let modelSyncAgain = false;
  async function syncModels(): Promise<void> {
    modelSyncTimer = null;
    if (modelSyncRunning) {
      modelSyncAgain = true;
      return;
    }
    modelSyncRunning = true;
    try {
      await runOrg(["model", "sync", "--quiet"]);
    } catch (error) {
      bb.log.warn(`org model sync failed: ${String(error)}`);
    } finally {
      modelSyncRunning = false;
      if (modelSyncAgain) {
        modelSyncAgain = false;
        scheduleModelSync();
      }
    }
  }
  function scheduleModelSync(): void {
    if (modelSyncTimer) clearTimeout(modelSyncTimer);
    modelSyncTimer = setTimeout(() => void syncModels(), MODEL_SYNC_DELAY_MS);
  }
  for (const event of [
    "thread.created",
    "thread.archived",
    "thread.unarchived",
    "thread.deleted",
  ] as const) {
    bb.events.on(event, ({ thread }) => {
      if (thread.visibility !== "hidden") scheduleModelSync();
    });
  }
  const modelSyncInterval = setInterval(scheduleModelSync, MODEL_SYNC_EVERY_MS);
  scheduleModelSync();
  bb.onDispose(() => {
    if (modelSyncTimer) clearTimeout(modelSyncTimer);
    clearInterval(modelSyncInterval);
  });

  // `org` run from a terminal also changes the roster. Watch the folder (the
  // file is replaced on every write) and tell open badges to refetch.
  await mkdir(orgDir, { recursive: true });
  let watcher: FSWatcher | null = null;
  let timer: NodeJS.Timeout | null = null;
  try {
    watcher = watch(orgDir, (_event, name) => {
      if (name === "roster.json" || name === "models.json") scheduleModelSync();
      if (
        name !== "roster.json" &&
        name !== "profiles.json" &&
        name !== "config.json"
      ) {
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void refreshProfiles().then(() =>
          bb.realtime.publish(ROSTER_CHANGED, {}),
        );
      }, 150);
    });
  } catch (error) {
    bb.log.warn(`cannot watch ${orgDir}: ${String(error)}`);
  }
  bb.onDispose(() => {
    if (timer) clearTimeout(timer);
    watcher?.close();
  });
}
