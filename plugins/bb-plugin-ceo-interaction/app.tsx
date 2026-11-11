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
function Status({ agent }: { agent: Agent }) { return <Badge tone={agent.attention ? 'warn' : running(agent) ? 'good' : ''}>{agent.pendingInteraction ? 'Needs your input' : agent.status.replaceAll('-', ' ')}</Badge>; }
const emptyAssignment = (threadId: string): Assignment => ({ threadId, name: '', role: '', expectation: '', priority: 'normal', reviewDate: '', notes: '' });

function TeamEditor({ agent, onSaved }: { agent: Agent; onSaved: () => void }) {
  const rpc = useRpc<Contract>();
  const [form, setForm] = useState<Assignment>(agent.assignment ?? emptyAssignment(agent.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key: keyof Assignment, value: string) => setForm(f => ({ ...f, [key]: value }));
  const save = async (remove = false) => {
    setBusy(true); setError('');
    try { if (remove) { await rpc.call('removeAssignment', { threadId: agent.id }); setForm(emptyAssignment(agent.id)); } else await rpc.call('saveAssignment', form); onSaved(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return <form className="ceo-form" onSubmit={e => { e.preventDefault(); void save(); }}>
    <h3>Team record</h3><p className="ceo-muted">Your expectations and notes. Saving this record does not send instructions to the agent.</p>
    <label>Agent name<input value={form.name} maxLength={120} placeholder={agent.title} onChange={e => set('name', e.target.value)} /></label>
    <label>Role<input value={form.role} maxLength={200} placeholder="e.g. Planner, researcher, implementation lead" onChange={e => set('role', e.target.value)} /></label>
    <label>Expected outcome<textarea value={form.expectation} maxLength={4000} placeholder="What should this agent deliver?" onChange={e => set('expectation', e.target.value)} /></label>
    <div className="ceo-form-row"><label>Priority<select value={form.priority} onChange={e => set('priority', e.target.value)}><option value="high">High</option><option value="normal">Normal</option><option value="low">Low</option></select></label><label>Review on<input type="date" value={form.reviewDate} onChange={e => set('reviewDate', e.target.value)} /></label></div>
    <label>Manager notes<textarea value={form.notes} maxLength={8000} placeholder="Decisions, follow-ups, feedback" onChange={e => set('notes', e.target.value)} /></label>
    {error && <p role="alert" className="ceo-error">{error}</p>}
    <div className="ceo-actions"><button className="ceo-primary" disabled={busy} type="submit">{busy ? 'Saving…' : agent.assignment ? 'Save record' : 'Add to my team'}</button>{agent.assignment && <button disabled={busy} type="button" onClick={() => void save(true)}>Remove from team</button>}</div>
  </form>;
}

function AgentDetail({ agent, onClose, onSaved }: { agent: Agent; onClose: () => void; onSaved: () => void }) {
  const rpc = useRpc<Contract>(); const navigate = useBbNavigate();
  const [detail, setDetail] = useState<Details | null>(null); const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let live = true;
    setError('');
    rpc.call('details', { threadId: agent.id }).then(d => { if (live) setDetail(d); }, e => { if (live) setError(errorText(e)); });
    return () => { live = false; };
  }, [rpc, agent.id, agent.updatedAt, refresh]);
  return <aside className="ceo-detail" aria-label="Agent details">
    <div className="ceo-between"><span className="ceo-eyebrow">AGENT BRIEF</span><button aria-label="Close agent details" onClick={onClose}>✕</button></div>
    <h2>{label(agent)}</h2><p className="ceo-muted">{agent.project} · {agent.provider}</p><Status agent={agent} />
    <div className="ceo-actions"><button className="ceo-primary" onClick={() => navigate.toThread(agent.id)}>Open agent thread ↗</button><button onClick={() => setRefresh(n => n + 1)}>Refresh brief</button></div>
    {agent.pendingInteraction && <p className="ceo-notice">This agent is waiting for your input. Open its thread to respond.</p>}
    {agent.parentId && <button className="ceo-link" onClick={() => navigate.toThread(agent.parentId!)}>Open parent agent ↗</button>}
    {error && <p role="alert" className="ceo-error">Could not load the latest brief: {error}</p>}
    {!detail && !error && <p className="ceo-muted">Loading agent brief…</p>}
    {detail && <><section><h3>Current goal</h3>{detail.goal ? <><Badge tone={detail.goal.status === 'active' ? 'good' : ''}>{detail.goal.status}</Badge><p className="ceo-prose">{detail.goal.objective}</p><p className="ceo-muted">{detail.goal.tokensUsed.toLocaleString()} tokens used{detail.goal.tokenBudget !== null ? ` of ${detail.goal.tokenBudget.toLocaleString()} budget` : ''} · {Math.round(detail.goal.timeUsedSeconds / 60)} min</p></> : <p className="ceo-muted">No durable goal recorded. See the latest update or set an expected outcome below.</p>}</section>
    {detail.todos.length > 0 && <section><h3>Work plan</h3>{detail.todos.map((t, i) => <div key={i} className="ceo-todo"><span>{t.status === 'completed' ? '✓' : t.status === 'in_progress' ? '◉' : '○'}</span><span>{t.text}</span></div>)}</section>}
    <section><h3>Latest agent update</h3><p className="ceo-prose ceo-output">{detail.output || 'No assistant update yet.'}</p></section></>}
    <TeamEditor key={agent.id + (agent.assignment ? ':member' : ':other')} agent={agent} onSaved={onSaved} />
  </aside>;
}

function GoalList({ agents, onSelect }: { agents: Agent[]; onSelect: (id: string) => void }) {
  const items = agents.filter(a => a.goal || a.goalError || a.assignment?.expectation);
  return <div className="ceo-goals">{!items.length && <Empty title="No goals recorded" text="Select an agent to add an expected outcome to its team record. Durable goals appear here when agents create them." />}{items.map(a => {
    return <button key={a.id} className="ceo-goal-card" onClick={() => onSelect(a.id)}><div className="ceo-between"><strong>{label(a)}</strong><Status agent={a} /></div><span className="ceo-muted">{a.project}</span>{(a.goal || a.goalError) && <div><span className="ceo-eyebrow">AGENT GOAL</span><p>{a.goalError ? 'Goal unavailable. Open the brief to retry.' : a.goal?.objective}</p>{a.goal && <Badge tone={['blocked', 'budgetLimited', 'usageLimited'].includes(a.goal.status) ? 'warn' : ''}>{a.goal.status}</Badge>}</div>}{a.assignment?.expectation && <div><span className="ceo-eyebrow">EXPECTED OUTCOME</span><p>{a.assignment.expectation}</p></div>}</button>;
  })}</div>;
}
function Empty({ title, text }: { title: string; text: string }) { return <div className="ceo-empty"><h3>{title}</h3><p>{text}</p></div>; }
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
  const filtered = agents.filter(a => (!project || a.projectId === project) && (!query || [label(a), a.title, a.project, a.provider, a.assignment?.role, a.assignment?.expectation].join(' ').toLowerCase().includes(query.toLowerCase())));
  const items = filtered.filter(a => tab === 'team' ? !!a.assignment : tab === 'attention' ? a.attention : showIdle || a.status !== 'idle').sort((a, b) => Number(b.attention) - Number(a.attention) || Number(running(b)) - Number(running(a)) || Number(b.assignment?.priority === 'high') - Number(a.assignment?.priority === 'high') || b.updatedAt - a.updatedAt);
  const current = agents.find(a => a.id === selected);
  const stats = [ ['Running', agents.filter(running).length, 'overview'], ['Needs attention', agents.filter(a => a.attention).length, 'attention'], ['Active goal threads', agents.filter(a => a.activeGoals > 0).length, 'goals'], ['My team', agents.filter(a => a.assignment).length, 'team'] ] as const;
  return <main className="ceo-root" data-bb-plugin="ceo-interaction" data-bb-plugin-root="ceo-interaction"><div className="ceo-workspace"><header className="ceo-header"><div><span className="ceo-eyebrow">YOUR AGENT ORGANIZATION</span><h1>CEO <span>Command center</span></h1><p className="ceo-muted">See who is working, what they are pursuing, and where you are needed.</p></div><div className="ceo-sync"><span>{fetchedAt ? `Updated ${age(fetchedAt)}` : 'Connecting…'}</span><button onClick={() => void load()}>Refresh</button></div></header>
    {error && <div className="ceo-error" role="alert">Refresh failed. {fetchedAt ? 'Showing the last successful snapshot. ' : ''}{error}</div>}
    {truncated && <p className="ceo-notice">Showing the first 10,000 non-archived threads. Counts reflect this snapshot.</p>}
    <div className="ceo-stats">{stats.map(([title, count, view]) => <button key={title} onClick={() => setTab(view)}><span>{title}</span><strong>{loaded ? count : '—'}</strong><small>{title === 'Running' ? 'Active, starting or provisioning' : title === 'Needs attention' ? 'Input requests, errors and blocked goals' : title === 'Active goal threads' ? 'Threads reporting active goals' : 'Agents you have added'}</small></button>)}</div>
    <nav className="ceo-tabs" aria-label="CEO views">{[['overview', 'All agents'], ['attention', 'Needs attention'], ['goals', 'Goals'], ['team', 'My team']].map(([id, title]) => <button key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>{title}</button>)}</nav>
    <div className="ceo-toolbar"><input aria-label="Search agents" placeholder="Search agents, roles or outcomes…" value={query} onChange={e => setQuery(e.target.value)} /><select aria-label="Filter by project" value={project} onChange={e => setProject(e.target.value)}><option value="">All projects</option>{projects.map(([id, name]) => <option value={id} key={id}>{name}</option>)}</select>{tab === 'overview' && <label className="ceo-check"><input type="checkbox" checked={showIdle} onChange={e => setShowIdle(e.target.checked)} />Show idle</label>}</div>
    <div className="ceo-list-heading"><span>{tab === 'goals' ? 'Objectives & expected outcomes' : `${items.length} ${tab === 'team' ? 'team members' : 'agents'}`}</span><span>Live state · non-archived threads · includes hidden agents</span></div>
    {!loaded && !error ? <Empty title="Loading agents…" text="Reading activity across all projects." /> : tab === 'goals' ? <GoalList agents={filtered} onSelect={setSelected} /> : items.length === 0 ? <Empty title={tab === 'attention' ? 'Nothing needs your attention' : tab === 'team' ? 'Build your agent team' : 'No matching agents'} text={tab === 'team' ? 'Select an agent from All agents, give it a role and expected outcome, then add it to your team.' : 'Try another project or search.'} /> : <div className="ceo-agent-list">{items.map(a => <button key={a.id} className={`ceo-agent ${selected === a.id ? 'selected' : ''}`} onClick={() => setSelected(a.id)}><span className={`ceo-dot ${a.attention ? 'warn' : running(a) ? 'good' : ''}`} /><span className="ceo-agent-name"><strong>{label(a)}</strong><span>{a.assignment?.role || (a.summary ? `Latest update: ${a.summary.replace(/\s+/g, ' ')}` : 'No assistant update yet')}</span><small>{a.project} · {a.provider}{a.backgroundAgents > 0 ? ` · ${a.backgroundAgents} background agents` : ''}{a.parentId ? ' · child agent' : ''}{a.hidden ? ' · hidden' : ''}</small></span><span className="ceo-agent-meta"><Status agent={a} /><span>{a.goalError ? 'Goal unavailable' : a.goal ? `Goal: ${a.goal.status}` : a.activeGoals > 0 ? `${a.activeGoals} active goal${a.activeGoals > 1 ? 's' : ''}` : a.assignment?.expectation ? 'Outcome set' : 'No active goal'}</span></span><span className="ceo-agent-time">{a.assignment?.priority === 'high' && <Badge tone="warn">High priority</Badge>}{a.assignment?.reviewDate && <span>Review {a.assignment.reviewDate}</span>}<small>{age(a.updatedAt)}</small></span><span aria-hidden="true">›</span></button>)}</div>}
    </div>{current && <AgentDetail key={current.id} agent={current} onClose={() => setSelected(null)} onSaved={() => void load()} />}{selected && loaded && !current && <aside className="ceo-detail"><button onClick={() => setSelected(null)}>Close</button><p>This agent is no longer in the active inventory. It may have been archived or deleted.</p></aside>}</main>;
}
export default definePluginApp(app => { app.slots.navPanel({ id: 'ceo', title: 'CEO', icon: 'Crown', path: 'ceo', component: Dashboard }); });
