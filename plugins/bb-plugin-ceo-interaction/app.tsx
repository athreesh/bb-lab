import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { definePluginApp, useBbNavigate, useRealtime, useRpc } from '@get-bb/plugin-sdk/app';
import type { Agent, Assignment, Contract } from './contract';
import './style.css';

type Details = { goal: { objective: string; status: string; tokensUsed: number; tokenBudget: number | null; timeUsedSeconds: number } | null; output: string | null; todos: { text: string; status: string }[] };
const running = (a: Agent) => ['active', 'starting', 'provisioning'].includes(a.status);
const label = (a: Agent) => a.assignment?.name || a.title;
const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);
function age(time: number) { const n = Math.max(0, Math.floor((Date.now() - time) / 60000)); return n < 1 ? 'just now' : n < 60 ? `${n}m ago` : n < 1440 ? `${Math.floor(n / 60)}h ago` : `${Math.floor(n / 1440)}d ago`; }
function Badge({ children, tone = '' }: { children: React.ReactNode; tone?: string }) { return <span className={`ceo-badge ${tone}`}>{children}</span>; }
function attentionReason(agent: Agent) {
  if (agent.pendingInteraction) return 'Needs your input';
  if (agent.status === 'error') return 'Agent failed';
  if (agent.goal?.status === 'blocked') return 'Goal blocked';
  if (agent.goal?.status === 'budgetLimited') return 'Token budget reached';
  if (agent.goal?.status === 'usageLimited') return 'Usage limit reached';
  return agent.attention ? 'Queued work failed' : '';
}
function reviewDue(agent: Agent) {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return !!agent.assignment?.reviewDate && agent.assignment.reviewDate <= today;
}
function Status({ agent }: { agent: Agent }) {
  const states: Record<string, string> = { active: 'Working', idle: 'Idle', starting: 'Starting', provisioning: 'Setting up', pending: 'Queued', error: 'Failed', stopping: 'Stopping', 'waiting-for-host': 'Waiting for host' };
  return <Badge tone={agent.attention ? 'warn' : running(agent) ? 'good' : ''}>{attentionReason(agent) || states[agent.status] || agent.status.replaceAll('-', ' ')}</Badge>;
}
function preview(text: string) {
  return text.replace(/::[a-z-]+\{[^}]*\}/g, '').replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*#`]/g, '').replace(/\s+/g, ' ').trim();
}
const emptyAssignment = (threadId: string): Assignment => ({ threadId, name: '', role: '', expectation: '', priority: 'normal', reviewDate: '', notes: '' });

function TeamEditor({ agent, onSaved }: { agent: Agent; onSaved: () => void }) {
  const rpc = useRpc<Contract>();
  const [form, setForm] = useState<Assignment>(agent.assignment ?? emptyAssignment(agent.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const set = (key: keyof Assignment, value: string) => { setSaved(''); setForm(f => ({ ...f, [key]: value })); };
  const save = async (remove = false) => {
    setBusy(true); setError('');
    try { if (remove) { await rpc.call('removeAssignment', { threadId: agent.id }); setForm(emptyAssignment(agent.id)); } else await rpc.call('saveAssignment', form); setSaved(remove ? 'Removed from my team.' : 'Team record saved.'); onSaved(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return <form className="ceo-form" onSubmit={e => { e.preventDefault(); void save(); }}>
    <p className="ceo-muted">Record your expectations here. Give instructions in the agent thread.</p>
    <label>Agent name<input value={form.name} maxLength={120} placeholder={agent.title} onChange={e => set('name', e.target.value)} /></label>
    <label>Role<input value={form.role} maxLength={200} placeholder="e.g. Planner, researcher, implementation lead" onChange={e => set('role', e.target.value)} /></label>
    <label>Expected outcome<textarea value={form.expectation} maxLength={4000} placeholder="What should this agent deliver?" onChange={e => set('expectation', e.target.value)} /></label>
    <div className="ceo-form-row"><label>Priority<select value={form.priority} onChange={e => set('priority', e.target.value)}><option value="high">High</option><option value="normal">Normal</option><option value="low">Low</option></select></label><label>Review on<input type="date" value={form.reviewDate} onChange={e => set('reviewDate', e.target.value)} /></label></div>
    <label>Manager notes<textarea value={form.notes} maxLength={8000} placeholder="Decisions, follow-ups, feedback" onChange={e => set('notes', e.target.value)} /></label>
    {saved && <p role="status" className="ceo-muted">{saved}</p>}
    {error && <p role="alert" className="ceo-error">{error}</p>}
    <div className="ceo-actions"><button className="ceo-primary" disabled={busy} type="submit">{busy ? 'Saving…' : agent.assignment ? 'Save record' : 'Add to my team'}</button>{agent.assignment && <button disabled={busy} type="button" onClick={() => void save(true)}>Remove from team</button>}</div>
  </form>;
}

function AgentDetail({ agent, onClose, onSaved }: { agent: Agent; onClose: () => void; onSaved: () => void }) {
  const rpc = useRpc<Contract>(); const navigate = useBbNavigate();
  const [detail, setDetail] = useState<Details | null>(null); const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const briefRef = useRef<HTMLElement>(null);
  useEffect(() => { briefRef.current?.focus(); }, []);
  useEffect(() => {
    let live = true;
    setError('');
    rpc.call('details', { threadId: agent.id }).then(d => { if (live) setDetail(d); }, e => { if (live) setError(errorText(e)); });
    return () => { live = false; };
  }, [rpc, agent.id, agent.updatedAt, refresh]);
  return <aside ref={briefRef} tabIndex={-1} className="ceo-detail" aria-label="Agent details" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
    <div className="ceo-between"><span className="ceo-eyebrow">AGENT BRIEF</span><button aria-label="Close agent details" onClick={onClose}>✕</button></div>
    <h2>{label(agent)}</h2><p className="ceo-muted">{agent.assignment?.role ? `${agent.assignment.role} · ` : ''}{agent.project} · {agent.provider}</p><Status agent={agent} />
    <div className="ceo-actions"><button className="ceo-primary" onClick={() => navigate.toThread(agent.id)}>Open agent thread ↗</button><button onClick={() => setRefresh(n => n + 1)}>Refresh brief</button></div>
    {agent.pendingInteraction && <p className="ceo-notice">This agent is waiting for your input. Open its thread to respond.</p>}
    {agent.parentId && <button className="ceo-link" onClick={() => navigate.toThread(agent.parentId!)}>Open parent agent ↗</button>}
    {error && <p role="alert" className="ceo-error">Could not load the latest brief: {error}</p>}
    {!detail && !error && <p className="ceo-muted">Loading agent brief…</p>}
    {agent.assignment?.expectation && <section><h3>Expected outcome</h3><p className="ceo-prose">{agent.assignment.expectation}</p>{agent.assignment.reviewDate && <p className="ceo-muted">Review {agent.assignment.reviewDate}{reviewDue(agent) ? ' · due for review' : ''}</p>}</section>}
    {detail && <><section><h3>Current goal</h3>{detail.goal ? <><Badge tone={detail.goal.status === 'active' ? 'good' : ''}>{detail.goal.status}</Badge><p className="ceo-prose">{detail.goal.objective}</p><details className="ceo-disclosure"><summary>Usage & budget</summary><p className="ceo-muted">{detail.goal.tokensUsed.toLocaleString()} tokens used{detail.goal.tokenBudget !== null ? ` of ${detail.goal.tokenBudget.toLocaleString()} budget` : ''} · {Math.round(detail.goal.timeUsedSeconds / 60)} min</p></details></> : <p className="ceo-muted">No goal recorded by this agent. You can set an expected outcome in its team record.</p>}</section>
    {detail.todos.length > 0 && <details className="ceo-disclosure"><summary>Work plan ({detail.todos.filter(t => t.status === 'completed').length}/{detail.todos.length})</summary>{detail.todos.map((t, i) => <div key={i} className="ceo-todo"><span>{t.status === 'completed' ? '✓' : t.status === 'in_progress' ? '◉' : '○'}</span><span>{t.text}</span></div>)}</details>}
    <section><h3>Latest agent update</h3><p className="ceo-prose ceo-output">{detail.output?.replace(/::[a-z-]+\{[^}]*\}/g, '').trim() || 'No assistant update yet.'}</p></section></>}
    <details className="ceo-disclosure ceo-team-edit"><summary>{agent.assignment ? 'Edit team record' : 'Add to my team'}</summary><TeamEditor key={agent.id} agent={agent} onSaved={onSaved} /></details>
  </aside>;
}

function GoalList({ agents, onSelect }: { agents: Agent[]; onSelect: (id: string) => void }) {
  const items = agents.filter(a => a.goal || a.goalError || a.assignment?.expectation);
  return <div className="ceo-goals">{!items.length && <Empty title="No goals recorded" text="Select an agent to add an expected outcome to its team record. Durable goals appear here when agents create them." />}{items.map(a => {
    return <button key={a.id} className="ceo-goal-card" onClick={() => onSelect(a.id)}><div className="ceo-between"><strong>{label(a)}</strong><Status agent={a} /></div><span className="ceo-muted">{a.project}</span>{(a.goal || a.goalError) && <div><span className="ceo-eyebrow">AGENT GOAL</span><p>{a.goalError ? 'Goal unavailable. Open the brief to retry.' : a.goal?.objective}</p>{a.goal && <Badge tone={['blocked', 'budgetLimited', 'usageLimited'].includes(a.goal.status) ? 'warn' : ''}>{a.goal.status}</Badge>}</div>}{a.assignment?.expectation && <div><span className="ceo-eyebrow">EXPECTED OUTCOME</span><p>{a.assignment.expectation}</p></div>}</button>;
  })}</div>;
}
function Empty({ title, text }: { title: string; text: string }) { return <div className="ceo-empty"><h3>{title}</h3><p>{text}</p></div>; }
function AgentRows({ agents, selected, onSelect }: { agents: Agent[]; selected: string | null; onSelect: (id: string) => void }) {
  return <div className="ceo-agent-list">{agents.map(a => {
    const outcome = a.assignment?.expectation || a.goal?.objective;
    const update = a.summary ? preview(a.summary) : '';
    return <button key={a.id} className={`ceo-agent ${selected === a.id ? 'selected' : ''}`} aria-pressed={selected === a.id} onClick={() => onSelect(a.id)}>
      <span className={`ceo-dot ${a.attention ? 'warn' : running(a) ? 'good' : ''}`} />
      <span className="ceo-agent-name"><strong>{label(a)}</strong>
        <small>{a.assignment?.role ? `${a.assignment.role} · ` : ''}{a.project}{a.parentId ? ' · supporting agent' : ''}</small>
        {outcome && <span className="ceo-row-outcome"><span>Outcome</span> {outcome}</span>}
        {update && <span className="ceo-row-update">{update}</span>}
        {!outcome && !update && <span className="ceo-row-update">No update yet. Open the brief for details.</span>}
      </span>
      <span className="ceo-agent-meta"><Status agent={a} />{reviewDue(a) && <Badge tone="warn">Review due</Badge>}{a.goalError && <span>Goal unavailable</span>}{a.assignment?.priority === 'high' && <span>High priority</span>}</span>
      <span className="ceo-row-action">{a.attention || reviewDue(a) ? 'Review' : 'View brief'} <span aria-hidden="true">↗</span></span>
    </button>;
  })}</div>;
}
function WorkSection({ title, description, agents, empty, selected, onSelect, action }: { title: string; description: string; agents: Agent[]; empty: string; selected: string | null; onSelect: (id: string) => void; action?: React.ReactNode }) {
  return <section className="ceo-work-section" aria-label={title}><div className="ceo-section-heading"><div><h2>{title} <span>{agents.length}</span></h2><p>{description}</p></div>{action}</div>{agents.length ? <AgentRows agents={agents} selected={selected} onSelect={onSelect} /> : <p className="ceo-section-empty">{empty}</p>}</section>;
}
function Dashboard() {
  const rpc = useRpc<Contract>();
  const [agents, setAgents] = useState<Agent[]>([]); const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(''); const [fetchedAt, setFetchedAt] = useState(0); const [truncated, setTruncated] = useState(false);
  const [tab, setTab] = useState('overview'); const [query, setQuery] = useState(''); const [project, setProject] = useState('');
  const [selected, setSelected] = useState<string | null>(null); const [showIdle, setShowIdle] = useState(true);
  const inFlight = useRef(false); const mounted = useRef(true);
  const load = useCallback(async () => {
    if (inFlight.current) return; inFlight.current = true;
    try { const d = await rpc.call('overview'); if (mounted.current) { setAgents(d.agents); setFetchedAt(d.fetchedAt); setTruncated(d.truncated); setError(''); setLoaded(true); } }
    catch (e) { if (mounted.current) setError(errorText(e)); } finally { inFlight.current = false; }
  }, [rpc]);
  useEffect(() => { mounted.current = true; void load(); const timer = setInterval(() => { if (!document.hidden) void load(); }, 15000); const onFocus = () => void load(); window.addEventListener('focus', onFocus); return () => { mounted.current = false; clearInterval(timer); window.removeEventListener('focus', onFocus); }; }, [load]);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useRealtime('changed', () => { if (refreshTimer.current === null) refreshTimer.current = setTimeout(() => { refreshTimer.current = null; void load(); }, 1500); });
  useEffect(() => () => { if (refreshTimer.current) clearTimeout(refreshTimer.current); }, []);
  const projects = useMemo(() => [...new Map(agents.map(a => [a.projectId, a.project])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [agents]);
  const filtered = agents.filter(a => (!project || a.projectId === project) && (!query || [label(a), a.title, a.project, a.assignment?.role, a.assignment?.expectation].join(' ').toLowerCase().includes(query.toLowerCase())));
  const ordered = [...filtered].sort((a, b) => Number(b.attention) - Number(a.attention) || Number(reviewDue(b)) - Number(reviewDue(a)) || Number(running(b)) - Number(running(a)) || Number(b.assignment?.priority === 'high') - Number(a.assignment?.priority === 'high') || b.updatedAt - a.updatedAt);
  const needsYou = ordered.filter(a => a.attention || reviewDue(a));
  const working = ordered.filter(running);
  const recent = ordered.filter(a => !running(a) && !a.attention && !reviewDue(a) && !a.hidden).slice(0, 5);
  const items = ordered.filter(a => tab === 'team' ? !!a.assignment : tab === 'attention' ? a.attention || reviewDue(a) : tab === 'working' ? running(a) : showIdle || a.status !== 'idle');
  const current = agents.find(a => a.id === selected);
  const previousFocus = useRef<HTMLElement | null>(null);
  const select = (id: string) => { previousFocus.current = document.activeElement as HTMLElement; setSelected(id); };
  const close = () => { setSelected(null); queueMicrotask(() => previousFocus.current?.isConnected && previousFocus.current.focus()); };
  const activeTab = ['attention', 'working'].includes(tab) ? 'overview' : tab;
  const scope = project ? projects.find(([id]) => id === project)?.[1] : 'All projects';
  return <main className="ceo-root" data-bb-plugin="ceo-interaction" data-bb-plugin-root="ceo-interaction">
    <div className="ceo-workspace">
      <header className="ceo-header"><div><h1>CEO <span>Agent overview</span></h1><p className="ceo-muted">{loaded ? `${filtered.length} agents · ${scope}` : 'Connecting to your agents…'}</p></div><div className="ceo-sync"><span role="status">{error ? 'Updates interrupted' : fetchedAt ? `Synced ${age(fetchedAt)}` : 'Connecting…'}</span><button onClick={() => void load()}>Refresh</button></div></header>
      {error && <div className="ceo-error" role="alert">Could not refresh. {fetchedAt ? 'Showing the previous snapshot. ' : ''}{error} <button onClick={() => void load()}>Try again</button></div>}
      {truncated && <p className="ceo-notice">Showing the first 10,000 non-archived threads. Counts reflect this snapshot.</p>}
      <nav className="ceo-tabs" aria-label="CEO views">{[['overview', 'Overview'], ['goals', 'Goals'], ['team', 'My team'], ['all', 'All agents']].map(([id, title]) => <button key={id} aria-current={activeTab === id ? 'page' : undefined} onClick={() => setTab(id)}>{title}</button>)}</nav>
      <div className="ceo-toolbar"><input aria-label="Search agents" placeholder="Find an agent or outcome…" value={query} onChange={e => setQuery(e.target.value)} /><select aria-label="Filter by project" value={project} onChange={e => setProject(e.target.value)}><option value="">All projects</option>{projects.map(([id, name]) => <option value={id} key={id}>{name}</option>)}</select>{tab === 'all' && <label className="ceo-check"><input type="checkbox" checked={showIdle} onChange={e => setShowIdle(e.target.checked)} />Show idle</label>}</div>
      <div className="ceo-pulse" aria-label="Activity summary"><button className={needsYou.length ? 'ceo-pulse-attention' : ''} onClick={() => setTab('attention')}><strong>{loaded ? needsYou.length : '—'}</strong> need you</button><button onClick={() => setTab('working')}><span className="ceo-dot good" /><strong>{loaded ? working.length : '—'}</strong> working</button><button onClick={() => setTab('goals')}><strong>{loaded ? filtered.filter(a => a.activeGoals > 0).length : '—'}</strong> active goals</button><span>Counts follow your filters</span></div>
      {!loaded ? <Empty title={error ? 'Agent inventory unavailable' : 'Loading agents…'} text={error ? 'Try refreshing to reconnect.' : 'Reading activity across your projects.'} /> : filtered.length === 0 ? <Empty title="No matching agents" text="Try another search or project." /> : tab === 'overview' ? <>
        <WorkSection title="Needs you" description="Input requests, failures, blocked goals and reviews due." agents={needsYou} empty="No requests or reviews due. Agents can continue without your input." selected={selected} onSelect={select} />
        <WorkSection title="Working now" description="Agents actively running or getting ready to work." agents={working.filter(a => !needsYou.includes(a))} empty={working.length ? 'Working agents that need you are listed above.' : 'No agents are running right now.'} selected={selected} onSelect={select} />
        <WorkSection title="Recent updates" description="Latest updates from visible, inactive agents. Idle does not imply completion." agents={recent} empty="No recent updates to show." selected={selected} onSelect={select} action={<button className="ceo-link" onClick={() => setTab('all')}>Browse all {filtered.length} agents →</button>} />
      </> : tab === 'goals' ? <><div className="ceo-section-heading"><div><h2>Goals & outcomes</h2><p>Compare what agents are pursuing with what you expect them to deliver.</p></div></div><GoalList agents={ordered} onSelect={select} /></> : <>
        <div className="ceo-section-heading"><div><h2>{tab === 'team' ? 'My team' : tab === 'attention' ? 'Needs you' : tab === 'working' ? 'Working now' : 'All agents'} <span>{items.length}</span></h2><p>{tab === 'team' ? 'Roles, expectations and follow-ups for agents you manage.' : tab === 'all' ? 'Includes idle, hidden and supporting agents. Select one to see its full brief.' : tab === 'attention' ? 'Select an agent to review its situation and open the thread.' : 'Agents actively running or preparing to work.'}</p></div>{tab !== 'all' && <button className="ceo-link" onClick={() => setTab('all')}>All agents →</button>}</div>
        {items.length ? <AgentRows agents={items} selected={selected} onSelect={select} /> : <Empty title={tab === 'team' ? 'Choose your first team member' : tab === 'attention' ? 'Nothing needs you right now' : 'No working agents'} text={tab === 'team' ? 'Browse All agents, open a brief, and expand Add to my team to set a role and expected outcome.' : 'You can browse other agents or return to Overview.'} />}
      </>}
    </div>
    {current && <AgentDetail key={current.id} agent={current} onClose={close} onSaved={() => void load()} />}
    {selected && loaded && !current && <aside className="ceo-detail"><button onClick={close}>Close</button><p>This agent is no longer in the active inventory. It may have been archived or deleted.</p></aside>}
  </main>;
}
export default definePluginApp(app => { app.slots.navPanel({ id: 'ceo', title: 'CEO', icon: 'Crown', path: 'ceo', component: Dashboard }); });
