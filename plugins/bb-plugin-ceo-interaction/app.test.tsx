// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { fireEvent, waitFor } from '@testing-library/react';
import { loadPluginApp, renderSlot } from '@get-bb/plugin-sdk/testing/app';
const slots: ReturnType<typeof renderSlot>[] = [];
afterEach(() => { slots.splice(0).forEach(s => s.lifecycle.unmount()); });
const agent = { id: 'agent-1', title: 'Research agent', projectId: 'p', project: 'Dynamo', provider: 'provider-codex', status: 'active', attention: false, pendingInteraction: false, updatedAt: Date.now(), parentId: null, hidden: false, activeGoals: 1, backgroundAgents: 0, assignment: null, goalError: false, summary: null, goal: { objective: 'Verify the evidence', status: 'active', tokensUsed: 10, tokenBudget: 100, timeUsedSeconds: 20 } };
async function mount(overrides = {}) {
  const app = await loadPluginApp(() => import('./app'));
  const slot = renderSlot(app.navPanels[0]!, { subPath: '' }, { rpc: {
    overview: () => ({ agents: [agent], fetchedAt: Date.now(), truncated: false }),
    details: () => ({ goal: agent.goal, output: 'Reading source documents', todos: [] }),
    saveAssignment: (input: unknown) => input,
    ...overrides,
  } });
  slots.push(slot); return slot;
}
it('opens a live brief and navigates to the agent thread', async () => {
  const s = await mount(); fireEvent.click(await s.findByText('Research agent', { selector: 'strong' }));
  await s.findByText('Reading source documents');
  fireEvent.click(s.getByText('Open agent thread ↗'));
  expect(s.inspection.navigateCalls).toContainEqual(expect.objectContaining({ threadId: 'agent-1' }));
});
it('shows actual goal objectives and filters the inventory', async () => {
  const s = await mount(); await s.findByText('Research agent', { selector: 'strong' });
  fireEvent.click(s.getByRole('button', { name: 'Goals' }));
  await s.findByText('Verify the evidence');
  fireEvent.click(s.getByRole('button', { name: 'All agents' }));
  fireEvent.change(s.getByLabelText('Search agents'), { target: { value: 'missing' } });
  await s.findByText('No matching agents');
});
it('saves a team role without dispatching agent work', async () => {
  const s = await mount(); fireEvent.click(await s.findByText('Research agent', { selector: 'strong' }));
  fireEvent.change(s.getByLabelText('Role'), { target: { value: 'Evidence reviewer' } });
  fireEvent.change(s.getByLabelText('Expected outcome'), { target: { value: 'Source-backed report' } });
  fireEvent.click(s.getByRole('button', { name: 'Add to my team' }));
  await waitFor(() => expect(s.inspection.rpcCalls).toContainEqual(expect.objectContaining({ method: 'saveAssignment', input: expect.objectContaining({ role: 'Evidence reviewer', expectation: 'Source-backed report' }) })));
});
