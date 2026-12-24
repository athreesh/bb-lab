// bb-plugin-agent-badge — frontend.
//
// Draws an ID badge under the header of every thread pane, so the CEO can
// tell at a glance which agent this is: its org colour, its name, its role,
// who it reports to, and what it is doing right now.
//
// Employee, manager and director come from the thread tree. E-staff is a
// grant from the CEO, with a written justification. Keep the role rules here
// the same as the ones in the `org` command.
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import {
  definePluginApp,
  experimental_NewThreadComposer,
  experimental_THREAD_ACTION_GROUPS,
  experimental_ThreadStatusGlyph,
  experimental_useSidebarThreads,
  experimental_useThreadRequests,
  useBbNavigate,
  useRealtime,
  useRpc,
  useSdk,
  type PluginNavPanelProps,
  type ExperimentalThreadHeaderRowProps,
  type ExperimentalThreadRowMetadataProps,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import type { Grants, Profiles, rpcContract } from "./server";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

type Role = "estaff" | "director" | "manager" | "employee";

const StatusGlyph = experimental_ThreadStatusGlyph;
const NewThreadComposer = experimental_NewThreadComposer;

/** The route of the Hire page: /plugins/agent-badge/hire/<parent thread id>. */
const HIRE_PATH = "hire";

/** A thread is at the "e-staff point" at this depth or this many reports. */
const CANDIDATE_DEPTH = 3;
const CANDIDATE_REPORTS = 10;

const ROLE_LABEL: Record<Role, string> = {
  estaff: "E-staff",
  director: "Director",
  manager: "Manager",
  employee: "Employee",
};
const ROLE_ICON: Record<Role, string> = {
  estaff: "Crown",
  director: "Network",
  manager: "Users",
  employee: "User",
};
const ROLE_CLASS: Record<Role, string> = {
  estaff: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  director: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
  manager: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
  employee: "bg-muted text-muted-foreground",
};

interface Roster {
  grants: Grants;
  profiles: Profiles;
  /** Requests waiting in each thread's queue. */
  waiting: Record<string, number>;
  /** The CEO's hiring freeze: the reason when it is on, else null. */
  hiringFrozen: string | null;
}

/** An agent with this many requests waiting is overloaded. Same as server.ts. */
const OVERLOAD_AT: Record<Role, number> = {
  employee: 3,
  manager: 5,
  director: 8,
  estaff: 12,
};

/** E-staff grants and agent profiles, kept current by "roster-changed". */
function useRoster() {
  const rpc = useRpc<typeof rpcContract>();
  const [roster, setRoster] = useState<Roster | null>(null);
  const refetch = useCallback(() => {
    rpc.call("roster").then(
      (result) =>
        setRoster({
          grants: result.estaff,
          profiles: result.profiles,
          waiting: result.waiting,
          hiringFrozen: result.hiringFrozen,
        }),
      () =>
        setRoster(
          (current) =>
            current ?? {
              grants: {},
              profiles: {},
              waiting: {},
              hiringFrozen: null,
            },
        ),
    );
  }, [rpc]);
  useEffect(() => {
    refetch();
  }, [refetch]);
  useRealtime("roster-changed", refetch);
  return { rpc, roster, refetch };
}

interface OrgTree {
  byId: Map<string, PluginSidebarThread>;
  children: Map<string, string[]>;
}

function buildTree(threads: readonly PluginSidebarThread[]): OrgTree {
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  const children = new Map<string, string[]>();
  for (const thread of threads) {
    const parent = thread.parentThreadId;
    if (parent === null || !byId.has(parent)) continue;
    const list = children.get(parent) ?? [];
    list.push(thread.id);
    children.set(parent, list);
  }
  return { byId, children };
}

/** Levels of reports below a thread, and how many threads are under it. */
function span(tree: OrgTree, id: string): { levels: number; reports: number } {
  let levels = 0;
  let reports = 0;
  const seen = new Set([id]);
  let layer = tree.children.get(id) ?? [];
  while (layer.length > 0 && levels < 64) {
    levels += 1;
    const next: string[] = [];
    for (const child of layer) {
      if (seen.has(child)) continue;
      seen.add(child);
      reports += 1;
      next.push(...(tree.children.get(child) ?? []));
    }
    layer = next;
  }
  return { levels, reports };
}

function earnedRole(levels: number): Role {
  return levels >= 2 ? "director" : levels === 1 ? "manager" : "employee";
}

/** A stable hue per thread id, so an agent always has the same colour. */
function hueOf(id: string): number {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) {
    hash = (hash * 31 + id.charCodeAt(index)) >>> 0;
  }
  // The golden angle spreads nearby hashes far apart on the colour wheel.
  return Math.round((hash * 137.508) % 360);
}

/** Two letters that stand for the agent, taken from its name. */
function monogramOf(title: string): string {
  const words = title
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "?";
  const first = words[0]!;
  if (words.length === 1) return first.slice(0, 2).toUpperCase();
  return (first[0]! + words[1]![0]!).toUpperCase();
}

/** The top of the thread's reporting line: the head of its organization. */
function rootOf(thread: PluginSidebarThread, tree: OrgTree): PluginSidebarThread {
  let current = thread;
  for (let depth = 0; depth < 64 && current.parentThreadId; depth += 1) {
    const parent = tree.byId.get(current.parentThreadId);
    if (!parent) break;
    current = parent;
  }
  return current;
}

function Avatar({
  hue,
  monogram,
  className,
}: {
  hue: number;
  monogram: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-md font-semibold text-white",
        className,
      )}
      style={{ backgroundColor: `hsl(${hue} 62% 42%)` }}
    >
      {monogram}
    </span>
  );
}

function Chip({
  icon,
  className,
  title,
  children,
}: {
  icon: string;
  className: string;
  title?: string;
  children: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider",
        className,
      )}
    >
      <Icon name={icon} className="size-3" />
      {children}
    </span>
  );
}

const BUTTON =
  "shrink-0 rounded-md border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50";

function AgentBadge({ threadId }: ExperimentalThreadHeaderRowProps) {
  const { threads } = experimental_useSidebarThreads();
  const { rpc, roster, refetch } = useRoster();
  const navigate = useBbNavigate();
  const threadRequests = experimental_useThreadRequests();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Promotion to e-staff needs a justification, typed here.
  const [why, setWhy] = useState<string | null>(null);
  // Terminate takes two clicks. The first click arms the button for 4 s.
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(timer);
  }, [armed]);

  const tree = useMemo(() => buildTree(threads), [threads]);
  const thread = tree.byId.get(threadId);
  if (!thread || roster === null) return null;
  const { grants, profiles } = roster;
  const profile = profiles[threadId];
  const name = profile?.name ?? thread.displayTitle;

  const isEstaff = threadId in grants;
  const { levels, reports } = span(tree, threadId);
  const role: Role = isEstaff ? "estaff" : earnedRole(levels);
  const candidate =
    !isEstaff && (levels >= CANDIDATE_DEPTH || reports >= CANDIDATE_REPORTS);
  const root = rootOf(thread, tree);
  const parent = thread.parentThreadId
    ? tree.byId.get(thread.parentThreadId)
    : undefined;
  const roleOf = (id: string): Role =>
    id in grants ? "estaff" : earnedRole(span(tree, id).levels);
  // The nearest e-staff above this agent, when its manager is not e-staff.
  let sponsor: PluginSidebarThread | undefined;
  for (
    let up = parent?.parentThreadId ? tree.byId.get(parent.parentThreadId) : undefined, depth = 0;
    up && depth < 64 && !(parent && parent.id in grants);
    up = up.parentThreadId ? tree.byId.get(up.parentThreadId) : undefined, depth += 1
  ) {
    if (up.id in grants) {
      sponsor = up;
      break;
    }
  }
  const hue = hueOf(root.id); // One colour per organization.
  const doing = thread.indicatorLabel ?? "Idle";
  const justification = grants[threadId] ?? null;
  const queued = roster.waiting[threadId] ?? 0;

  const run = async (call: () => Promise<unknown>) => {
    setPending(true);
    setError(null);
    try {
      await call();
      setWhy(null);
      refetch();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  };
  const submitPromotion = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = (why ?? "").trim();
    if (text.length < 10) {
      setError("Write a clear justification (10 characters or more).");
      return;
    }
    void run(() => rpc.call("promote", { threadId, why: text }));
  };

  return (
    <div
      className="flex min-w-0 flex-col border-b border-border bg-card"
      style={{ boxShadow: `inset 4px 0 0 hsl(${hue} 62% 46%)` }}
    >
      <div className="flex min-w-0 items-center gap-3 px-3 py-1.5">
        <Avatar
          hue={hue}
          monogram={monogramOf(name)}
          className="size-8 text-xs"
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-sm font-semibold text-foreground">
              {name}
            </span>
            <Chip
              icon={ROLE_ICON[role]}
              className={ROLE_CLASS[role]}
              title={
                isEstaff
                  ? (justification ?? "No justification recorded.")
                  : "This role comes from the thread tree."
              }
            >
              {ROLE_LABEL[role]}
            </Chip>
            {queued >= OVERLOAD_AT[role] ? (
              <Chip
                icon="TriangleAlert"
                className="bg-red-500/15 text-red-600 dark:text-red-400"
                title={`${queued} requests are waiting. The limit for this role is ${OVERLOAD_AT[role]}.`}
              >
                {`Overloaded · ${queued} waiting`}
              </Chip>
            ) : queued > 0 ? (
              <Chip
                icon="ListOrdered"
                className="bg-muted text-muted-foreground"
                title="Requests wait here until the current work ends."
              >
                {`${queued} waiting`}
              </Chip>
            ) : null}
            {candidate ? (
              <Chip
                icon="Sparkles"
                className="border border-amber-500/50 text-amber-600 dark:text-amber-400"
                title="Its organization is deep or large enough to consider for e-staff. You decide."
              >
                E-staff candidate
              </Chip>
            ) : null}
          </div>
          {profile?.does ? (
            <p className="truncate text-xs text-foreground" title={profile.does}>
              {profile.does}
            </p>
          ) : null}
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <span className="shrink-0">Reports to</span>
            {parent ? (
              <button
                type="button"
                className="min-w-0 truncate font-medium text-foreground hover:underline"
                onClick={() => navigate.toThread(parent.id)}
              >
                {profiles[parent.id]?.name ?? parent.displayTitle}
              </button>
            ) : (
              <span className="shrink-0 font-medium text-foreground">
                The CEO
              </span>
            )}
            {parent ? (
              <Chip
                icon={ROLE_ICON[roleOf(parent.id)]}
                className={cn(ROLE_CLASS[roleOf(parent.id)], "px-1.5 py-0 text-[9px]")}
                title={`Your manager is ${ROLE_LABEL[roleOf(parent.id)]}.`}
              >
                {ROLE_LABEL[roleOf(parent.id)]}
              </Chip>
            ) : (
              <Chip
                icon="Star"
                className="bg-foreground/10 px-1.5 py-0 text-[9px] text-foreground"
              >
                CEO
              </Chip>
            )}
            {sponsor ? (
              <>
                <span className="shrink-0">· under</span>
                <button
                  type="button"
                  className="min-w-0 truncate font-medium text-foreground hover:underline"
                  onClick={() => navigate.toThread(sponsor.id)}
                >
                  {profiles[sponsor.id]?.name ?? sponsor.displayTitle}
                </button>
                <Chip
                  icon={ROLE_ICON.estaff}
                  className={cn(ROLE_CLASS.estaff, "px-1.5 py-0 text-[9px]")}
                >
                  E-staff
                </Chip>
              </>
            ) : null}
            {reports > 0 ? (
              <span className="shrink-0">
                · leads {reports} {reports === 1 ? "agent" : "agents"}
              </span>
            ) : null}
            <span className="shrink-0">·</span>
            <span className="flex shrink-0 items-center gap-1">
              <StatusGlyph indicator={thread.indicator} size="compact" />
              {doing}
            </span>
            {profile?.now ? (
              <span className="min-w-0 truncate" title={profile.now}>
                · Now: <span className="text-foreground">{profile.now}</span>
              </span>
            ) : null}
          </div>
        </div>
        <button
          type="button"
          className={BUTTON}
          disabled={roster.hiringFrozen !== null}
          title={
            roster.hiringFrozen !== null
              ? `Hiring is frozen by the CEO. ${roster.hiringFrozen}`
              : "Start a new agent that reports to this one."
          }
          onClick={() => navigate.toPluginPanel(HIRE_PATH, { subPath: threadId })}
        >
          {roster.hiringFrozen !== null ? "Hiring frozen" : "Hire"}
        </button>
        {isEstaff ? (
          <button
            type="button"
            disabled={pending}
            className={BUTTON}
            title={`Remove the e-staff grant. The role goes back to ${ROLE_LABEL[earnedRole(levels)]}.`}
            onClick={() => void run(() => rpc.call("demote", { threadId }))}
          >
            Demote
          </button>
        ) : why === null ? (
          <button
            type="button"
            className={BUTTON}
            title="Grant e-staff. You must give a justification."
            onClick={() => {
              setError(null);
              setWhy("");
            }}
          >
            Promote
          </button>
        ) : null}
        <button
          type="button"
          title="Stop this agent and archive its thread. You can restore it from the archive."
          className={cn(
            "shrink-0 rounded-md border px-2 py-1 text-xs font-medium",
            armed
              ? "border-red-600 bg-red-600 text-white hover:bg-red-700"
              : "border-red-500/50 text-red-600 hover:bg-red-500/10 dark:text-red-400",
          )}
          onClick={() => {
            if (!armed) {
              setArmed(true);
              return;
            }
            setArmed(false);
            // bb's own Archive flow: it asks first when the thread has child
            // threads, and it shows an Undo toast.
            void threadRequests.requestArchive([threadId]);
          }}
        >
          {armed ? "Confirm terminate" : "Terminate"}
        </button>
      </div>
      {why === null ? null : (
        <form
          onSubmit={submitPromotion}
          className="flex min-w-0 items-center gap-2 px-3 pb-2"
        >
          <input
            autoFocus
            value={why}
            onChange={(event) => setWhy(event.target.value)}
            maxLength={500}
            placeholder="Why is this one of your most important initiatives?"
            aria-label="Justification for e-staff"
            className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground outline-none focus:border-amber-500"
          />
          <button type="submit" disabled={pending} className={BUTTON}>
            Promote to e-staff
          </button>
          <button
            type="button"
            className={BUTTON}
            onClick={() => {
              setWhy(null);
              setError(null);
            }}
          >
            Cancel
          </button>
        </form>
      )}
      {error === null ? null : (
        <p role="alert" className="truncate px-3 pb-1.5 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/** The Hire page: bb's own New thread composer, with the manager filled in. */
function HirePage({ subPath }: PluginNavPanelProps) {
  const managerId = decodeURIComponent(subPath.split("/")[0] ?? "");
  const { threads, status } = experimental_useSidebarThreads();
  const sdk = useSdk();
  const navigate = useBbNavigate();
  const [error, setError] = useState<string | null>(null);
  const tree = useMemo(() => buildTree(threads), [threads]);
  const manager = tree.byId.get(managerId);
  const { roster } = useRoster();
  if (roster && roster.hiringFrozen !== null) {
    return (
      <div className="mx-auto max-w-3xl p-6">
        <div className="rounded-lg border border-red-500/50 bg-red-500/10 px-4 py-3 text-sm text-foreground">
          <p className="font-semibold">Hiring is frozen by the CEO.</p>
          <p className="mt-1 text-muted-foreground">{roster.hiringFrozen}</p>
          <p className="mt-2 text-muted-foreground">
            Give the work to an existing agent. To lift the freeze, run{" "}
            <code>org freeze off</code>.
          </p>
        </div>
      </div>
    );
  }

  if (!manager) {
    return (
      <div className="p-6 text-sm text-muted-foreground">
        {status === "loading"
          ? "Loading…"
          : "This manager is not an active thread. Open a thread and use Hire on its badge."}
      </div>
    );
  }
  const root = rootOf(manager, tree);
  const hue = hueOf(root.id);
  const idleCount = threads.filter((t) => t.status === "idle").length;
  return (
    <div className="h-full min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto box-border flex w-full max-w-3xl flex-col gap-4 px-4 pb-4 pt-6 md:px-5">
        <div
          className="flex min-w-0 items-center gap-3 rounded-lg border border-border bg-card px-3 py-2"
          style={{ boxShadow: `inset 4px 0 0 hsl(${hue} 62% 46%)` }}
        >
          <Avatar
            hue={hue}
            monogram={monogramOf(manager.displayTitle)}
            className="size-8 text-xs"
          />
          <div className="flex min-w-0 flex-col">
            <span className="text-xs text-muted-foreground">
              Hire a new employee. It reports to
            </span>
            <button
              type="button"
              className="min-w-0 truncate text-left text-sm font-semibold text-foreground hover:underline"
              onClick={() => navigate.toThread(manager.id)}
            >
              {manager.displayTitle}
            </button>
          </div>
        </div>
        <div className="rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-xs text-foreground">
          <p className="font-semibold">
            As much as needed, as little as possible.
          </p>
          <p className="mt-1 text-muted-foreground">
            {idleCount} {idleCount === 1 ? "agent is" : "agents are"} idle right
            now. Hire only if none of them can do this work. The Chief Agent
            Officer reviews every hire.
          </p>
        </div>
        <NewThreadComposer
          defaultProjectId={manager.projectId}
          onSubmit={async (request) => {
            setError(null);
            try {
              const hired = await sdk.threads.spawn({
                ...request,
                parentThreadId: manager.id,
              });
              navigate.toThread(hired.id);
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : String(cause));
              throw cause; // Keeps the draft, so the task text is not lost.
            }
          }}
        />
        <p className="text-xs text-muted-foreground">
          Write the task as the first message. The new agent starts as an
          employee under this manager.
        </p>
        {error === null ? null : (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

/** The same colour tile on a sidebar row, when row metadata is turned on. */
function RowBadge({
  thread,
  data,
}: ExperimentalThreadRowMetadataProps<Roster | null>) {
  if (!data) return null;
  const profile = data.profiles[thread.id];
  const name = profile?.name ?? thread.displayTitle;
  return (
    <span
      className="inline-flex min-w-0 items-center gap-1 text-[10px] text-muted-foreground"
      title={profile?.does}
    >
      <Avatar
        hue={hueOf(thread.id)}
        monogram={monogramOf(name)}
        className="size-4 rounded text-[8px]"
      />
      {thread.id in data.grants ? "E-staff" : null}
      {profile?.name ? <span className="truncate">{profile.name}</span> : null}
    </span>
  );
}

export default definePluginApp((app) => {
  app.slots.experimental_threadHeaderRow({
    id: "agent-badge",
    order: 0,
    component: AgentBadge,
  });
  // "Hire employee" in every thread menu: the row's … menu, right-click, and
  // the thread header's menu.
  app.slots.experimental_threadAction({
    id: "hire",
    title: "Hire employee",
    icon: "UserPlus",
    group: experimental_THREAD_ACTION_GROUPS.open,
    item: ({ thread, navigate }) => ({
      label: "Hire employee",
      detail: "Start a new agent that reports to this one",
      icon: "UserPlus",
      run: () => navigate.toPluginPanel(HIRE_PATH, { subPath: thread.id }),
    }),
  });
  app.slots.navPanel({
    id: "hire",
    title: "Hire",
    icon: "UserPlus",
    path: HIRE_PATH,
    component: HirePage,
    experimental_hideFromNavigation: true,
  });
  app.slots.experimental_threadRowMetadata<Roster | null>({
    id: "agent-role",
    order: 0,
    useData: () => useRoster().roster,
    component: RowBadge,
  });
});
