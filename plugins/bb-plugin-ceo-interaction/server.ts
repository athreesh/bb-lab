import type { BbPluginApi } from '@get-bb/plugin-sdk';
import { assignmentSchema, goalSchema, rpcContract, type Agent } from './contract';

export default function plugin(bb: BbPluginApi) {
  const goalCache = new Map<string, { updatedAt: number; goal: Agent['goal']; summary: string | null }>();
  const changed = () => bb.realtime.publish('changed', null);
  for (const event of ['thread.created', 'thread.active', 'thread.idle', 'thread.failed', 'thread.archived', 'thread.unarchived', 'thread.deleted', 'interaction.pending', 'experimental_thread.events'] as const) {
    bb.events.on(event, ({ thread }) => { goalCache.delete(thread.id); changed(); });
  }
  bb.rpc.register(rpcContract, {
    async overview() {
      const projects = await bb.sdk.projects.list({ includePersonal: true });
      const names = new Map(projects.map(p => [p.id, p.name]));
      const agents: Agent[] = [];
      const keys = await bb.storage.kv.list('employee:');
      const assignments = new Map((await Promise.all(keys.map(async key => {
        const parsed = assignmentSchema.safeParse(await bb.storage.kv.get(key));
        return parsed.success ? [parsed.data.threadId, parsed.data] as const : null;
      }))).filter(v => v !== null));
      let truncated = false;
      for (let offset = 0; ; offset += 200) {
        const threads = await bb.sdk.threads.list({ archived: false, includeHidden: true, limit: 200, offset });
        for (const t of threads) agents.push({
          id: t.id, title: t.title ?? t.titleFallback ?? 'Untitled agent',
          projectId: t.projectId, project: names.get(t.projectId) ?? t.projectId,
          provider: t.providerId, status: t.runtime.displayStatus,
          attention: t.hasPendingInteraction || t.status === 'error' || t.queuedWork === 'failed',
          pendingInteraction: t.hasPendingInteraction, updatedAt: t.updatedAt,
          parentId: t.parentThreadId, hidden: t.visibility === 'hidden',
          activeGoals: 0, goal: null, goalError: false, summary: null, backgroundAgents: t.activity.activeBackgroundAgentCount,
          assignment: assignments.get(t.id) ?? null,
        });
        if (threads.length < 200) break;
        if (offset >= 9800) { truncated = true; break; }
      }
      const queue = [...agents];
      await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
        while (queue.length) {
          const agent = queue.shift()!;
          try {
            let cached = goalCache.get(agent.id);
            if (!cached || cached.updatedAt !== agent.updatedAt) {
              const [timeline, output] = await Promise.all([
                bb.sdk.threads.timeline({ threadId: agent.id, summaryOnly: 'true', segmentLimit: '1', includeNestedRows: 'false' }),
                bb.sdk.threads.output({ threadId: agent.id }),
              ]);
              const raw = timeline.extensionStates.goal;
              const parsed = goalSchema.safeParse(raw);
              if (raw != null && !parsed.success) throw new Error('Unknown goal format');
              cached = { updatedAt: agent.updatedAt, goal: parsed.success ? parsed.data : null, summary: output.output?.slice(0, 500) ?? null };
              goalCache.set(agent.id, cached);
            }
            agent.goal = cached.goal;
            agent.summary = cached.summary;
            agent.activeGoals = cached.goal?.status === 'active' ? 1 : 0;
            if (cached.goal && ['blocked', 'budgetLimited', 'usageLimited'].includes(cached.goal.status)) agent.attention = true;
          } catch { agent.goalError = true; }
        }
      }));
      const currentIds = new Set(agents.map(a => a.id));
      for (const id of goalCache.keys()) if (!currentIds.has(id)) goalCache.delete(id);
      return { agents, fetchedAt: Date.now(), truncated };
    },
    async details({ threadId }) {
      const [timeline, output] = await Promise.all([
        bb.sdk.threads.timeline({ threadId, summaryOnly: 'true', segmentLimit: '1', includeNestedRows: 'false' }),
        bb.sdk.threads.output({ threadId }),
      ]);
      const raw = timeline.extensionStates.goal;
      const goal = raw == null ? null : goalSchema.parse(raw);
      return { goal, output: output.output?.slice(-16000) ?? null, todos: timeline.pendingTodos?.items ?? [] };
    },
    async saveAssignment(input) {
      await bb.sdk.threads.get({ threadId: input.threadId });
      await bb.storage.kv.set(`employee:${input.threadId}`, input);
      changed();
      return input;
    },
    async removeAssignment({ threadId }) {
      await bb.storage.kv.delete(`employee:${threadId}`);
      changed();
      return null;
    },
  });
}
