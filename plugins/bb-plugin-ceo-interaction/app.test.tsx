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
  fireEvent.click(s.getByText('Add to my team', { selector: 'summary' }));
  fireEvent.change(s.getByLabelText('Role'), { target: { value: 'Evidence reviewer' } });
  fireEvent.change(s.getByLabelText('Expected outcome'), { target: { value: 'Source-backed report' } });
  fireEvent.click(s.getByRole('button', { name: 'Add to my team' }));
  await waitFor(() => expect(s.inspection.rpcCalls).toContainEqual(expect.objectContaining({ method: 'saveAssignment', input: expect.objectContaining({ role: 'Evidence reviewer', expectation: 'Source-backed report' }) })));
});

it('puts decisions first and keeps hidden idle agents out of the overview', async () => {
  const needsInput = { ...agent, id: 'blocked', title: 'Decision needed', attention: true, pendingInteraction: true };
  const hidden = { ...agent, id: 'hidden', title: 'Old background worker', hidden: true, status: 'idle', activeGoals: 0, goal: null };
  const s = await mount({ overview: () => ({ agents: [hidden, agent, needsInput], fetchedAt: Date.now(), truncated: false }) });
  await s.findByText('Decision needed', { selector: 'strong' });
  expect(s.getByRole('region', { name: 'Needs you' })).toBeTruthy();
  expect(s.getByText('Needs your input')).toBeTruthy();
  expect(s.queryByText('Old background worker', { selector: 'strong' })).toBeNull();
  fireEvent.click(s.getByRole('button', { name: 'All agents' }));
  await s.findByText('Old background worker', { selector: 'strong' });
});
it('surfaces due reviews separately from agent failure', async () => {
  const due = { ...agent, status: 'idle', assignment: { threadId: agent.id, name: '', role: 'Reviewer', expectation: 'Evidence report', priority: 'normal', reviewDate: '2020-01-01', notes: '' } };
  const s = await mount({ overview: () => ({ agents: [due], fetchedAt: Date.now(), truncated: false }) });
  await s.findByText('Review due');
  expect(s.getByText('Idle')).toBeTruthy();
  expect(s.getByText('Evidence report')).toBeTruthy();
});
it('scopes summary counts to the project filter', async () => {
  const second = { ...agent, id: 'other', projectId: 'q', project: 'Other' };
  const s = await mount({ overview: () => ({ agents: [agent, second], fetchedAt: Date.now(), truncated: false }) });
  await s.findByRole('button', { name: '2 working' });
  fireEvent.change(s.getByLabelText('Filter by project'), { target: { value: 'p' } });
  await s.findByRole('button', { name: '1 working' });
  expect(s.getByText('1 agents · Dynamo')).toBeTruthy();
});

it('closes the brief with Escape and keeps the overview available', async () => {
  const s = await mount(); fireEvent.click(await s.findByText('Research agent', { selector: 'strong' }));
  const brief = await s.findByRole('complementary', { name: 'Agent details' });
  fireEvent.keyDown(brief, { key: 'Escape' });
  await waitFor(() => expect(s.queryByRole('complementary', { name: 'Agent details' })).toBeNull());
  expect(s.getByRole('region', { name: 'Working now' })).toBeTruthy();
});
