import { afterEach, describe, expect, it } from 'vitest';
import { createFakePluginHost, makeThreadResponse } from '@get-bb/plugin-sdk/testing';
import plugin from './server';

const hosts: ReturnType<typeof createFakePluginHost>['harness'][] = [];
const goal = { objective: 'Ship a verified dashboard', status: 'blocked', tokensUsed: 120, tokenBudget: 500, timeUsedSeconds: 60 };
function fixture() {
  const { bb, harness: h } = createFakePluginHost({ pluginId: 'ceo-interaction' }); hosts.push(h); plugin(bb);
  const t = makeThreadResponse({ id: 'agent-1', title: 'Research', projectId: 'personal' });
  const row = { ...t, activity: { activeBackgroundAgentCount: 2 }, runtime: { displayStatus: 'idle' }, hasPendingInteraction: false, queuedWork: 'none' };
  h.sdk.stub('projects.list', () => [{ id: 'personal', name: 'Personal' }]);
  h.sdk.stub('threads.list', () => [row]);
  h.sdk.stub('threads.timeline', () => ({ extensionStates: { goal }, pendingTodos: { items: [{ text: 'Verify', status: 'in_progress' }] } }));
  h.sdk.stub('threads.output', () => ({ output: 'Waiting for review.' }));
  h.sdk.stub('threads.get', () => t);
  return { h, row, t };
}
afterEach(async () => { await Promise.all(hosts.splice(0).map(h => h.lifecycle.dispose())); });
describe('CEO monitoring', () => {
  it('reads current extension-state goals, includes hidden threads, and flags blockers', async () => {
    const { h } = fixture();
    const d = await h.behavior.callRpc('overview', null) as any;
    expect(d.agents[0]).toMatchObject({ project: 'Personal', goal, attention: true, backgroundAgents: 2, activeGoals: 0 });
    expect(h.inspection.sdk.callsTo('threads.list')[0]).toEqual([{ archived: false, includeHidden: true, limit: 200, offset: 0 }]);
    const detail = await h.behavior.callRpc('details', { threadId: 'agent-1' }) as any;
    expect(detail).toMatchObject({ goal, output: 'Waiting for review.', todos: [{ text: 'Verify', status: 'in_progress' }] });
  });
  it('paginates the inventory and reuses goal summaries until an event invalidates them', async () => {
    const { h, row, t } = fixture();
    h.sdk.stub('threads.list', ({ offset }: any) => offset === 0 ? Array.from({ length: 200 }, (_, i) => ({ ...row, id: `agent-${i}` })) : []);
    await h.behavior.callRpc('overview', null);
    expect(h.inspection.sdk.callsTo('threads.list')).toHaveLength(2);
    expect(h.inspection.sdk.callsTo('threads.timeline')).toHaveLength(200);
    await h.behavior.callRpc('overview', null);
    expect(h.inspection.sdk.callsTo('threads.timeline')).toHaveLength(200);
    await h.behavior.emitThreadEvent('thread.idle', { thread: t, lastAssistantText: 'Ready' });
    await h.behavior.callRpc('overview', null);
    expect(h.inspection.sdk.callsTo('threads.timeline')).toHaveLength(201);
  });
  it('persists team records across reload and removes them without altering the agent', async () => {
    const { h, row } = fixture();
    const assignment = { threadId: 'agent-1', name: 'Scout', role: 'Researcher', expectation: 'Summarize evidence', priority: 'high', reviewDate: '2026-11-12', notes: 'Review sources' };
    await h.behavior.callRpc('saveAssignment', assignment);
    const reloaded = await h.lifecycle.reload(plugin);
    hosts.push(reloaded.harness);
    reloaded.harness.sdk.stub('projects.list', () => [{ id: 'personal', name: 'Personal' }]);
    reloaded.harness.sdk.stub('threads.list', () => [row]);
    reloaded.harness.sdk.stub('threads.output', () => ({ output: null }));
    reloaded.harness.sdk.stub('threads.timeline', () => ({ extensionStates: {}, pendingTodos: null }));
    const d = await reloaded.harness.behavior.callRpc('overview', null) as any;
    expect(d.agents[0].assignment).toEqual(assignment);
    await reloaded.harness.behavior.callRpc('removeAssignment', { threadId: 'agent-1' });
    expect((await reloaded.harness.behavior.callRpc('overview', null) as any).agents[0].assignment).toBeNull();
    expect(h.inspection.sdk.callsTo('threads.send')).toHaveLength(0);
  });
  it('distinguishes unavailable goal data from no goal and rejects invalid records', async () => {
    const { h } = fixture(); h.sdk.stub('threads.timeline', () => { throw new Error('offline'); });
    const d = await h.behavior.callRpc('overview', null) as any;
    expect(d.agents[0]).toMatchObject({ goal: null, goalError: true });
    await expect(h.behavior.callRpc('saveAssignment', { threadId: 'agent-1', priority: 'urgent' })).rejects.toThrow();
  });
});
