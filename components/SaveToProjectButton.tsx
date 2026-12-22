// Shared "Save to Project" button for accelerators.
//
// Saves a compact, JSON-serialisable snapshot of an accelerator's result into a
// project (POST /v1/projects/:id/results → project_results). Saved results show
// up in the project's "Saved Results" tab and feed the project chat context.
//
// Usage:
//   <SaveToProjectButton accelerator="Cluster" title="Cluster — 12 files" summary="3 groups, 9 repeated clauses"
//                        getPayload={() => ({ groups, repeatedClauses })} disabled={!results} />
//
// `getPayload` is called at click time so callers can build the payload lazily.
// Keep payloads compact (text/numbers only, no File objects or React nodes).

import React, { useEffect, useRef, useState } from 'react';

interface ProjectOption { id: number; name: string }

interface Props {
  accelerator: string;
  title: string;
  summary?: string;
  getPayload: () => unknown;
  disabled?: boolean;
  className?: string;
}

const MAX_PAYLOAD_BYTES = 8 * 1024 * 1024;

function authToken(): string | null {
  try { return JSON.parse(localStorage.getItem('dih_auth') ?? 'null')?.token ?? null; } catch { return null; }
}

function currentProvider(): { provider: string | null; model: string | null } {
  try {
    const s = JSON.parse(localStorage.getItem('dih_settings') ?? '{}');
    const provider = s.llmProvider ?? null;
    const model = provider ? s[`${provider}Model`] ?? null : null;
    return { provider, model };
  } catch { return { provider: null, model: null }; }
}

const SaveToProjectButton: React.FC<Props> = ({ accelerator, title, summary, getPayload, disabled, className }) => {
  const [open, setOpen] = useState(false);
  const [projects, setProjects] = useState<ProjectOption[] | null>(null);
  const [projectId, setProjectId] = useState<number | ''>('');
  const [note, setNote] = useState('');
  const [status, setStatus] = useState<{ kind: 'idle' | 'loading' | 'saving' | 'saved' | 'error'; msg?: string }>({ kind: 'idle' });
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const openPanel = async () => {
    setOpen(o => !o);
    setStatus({ kind: 'idle' });
    if (projects) return;
    const token = authToken();
    if (!token) { setStatus({ kind: 'error', msg: 'Please sign in again.' }); return; }
    setStatus({ kind: 'loading' });
    try {
      const res = await fetch('/v1/projects', { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error ?? res.statusText);
      const list: ProjectOption[] = (data.projects ?? []).filter((p: any) => p.status !== 'archived').map((p: any) => ({ id: p.id, name: p.name }));
      setProjects(list);
      if (list.length === 1) setProjectId(list[0].id);
      setStatus({ kind: 'idle' });
    } catch (e: any) {
      setStatus({ kind: 'error', msg: e?.message ?? 'Could not load projects' });
    }
  };

  const save = async () => {
    const token = authToken();
    if (!token || projectId === '') return;
    setStatus({ kind: 'saving' });
    try {
      const result_data = { title, summary: summary ?? '', note: note.trim(), savedAt: new Date().toISOString(), payload: getPayload() };
      const body = JSON.stringify({ accelerator, result_data, ...currentProvider() });
      if (body.length > MAX_PAYLOAD_BYTES) throw new Error('Result is too large to save (over 8 MB). Export it instead.');
      const res = await fetch(`/v1/projects/${projectId}/results`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error ?? res.statusText);
      const name = projects?.find(p => p.id === projectId)?.name ?? 'project';
      setStatus({ kind: 'saved', msg: `Saved to “${name}”.` });
      setNote('');
    } catch (e: any) {
      setStatus({ kind: 'error', msg: e?.message ?? 'Save failed' });
    }
  };

  return (
    <div ref={rootRef} className={`relative inline-block ${className ?? ''}`}>
      <button
        type="button"
        onClick={openPanel}
        disabled={disabled}
        title="Save this result to a project"
        className="text-xs font-semibold bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600 px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
      >
        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12.75V12A2.25 2.25 0 014.5 9.75h15A2.25 2.25 0 0121.75 12v.75m-8.69-6.44-2.12-2.12a1.5 1.5 0 00-1.061-.44H4.5A2.25 2.25 0 002.25 6v12a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9a2.25 2.25 0 00-2.25-2.25h-5.379a1.5 1.5 0 01-1.06-.44z" />
        </svg>
        Save to Project
      </button>

      {open && (
        <div className="absolute right-0 z-30 mt-2 w-72 rounded-lg border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-800 shadow-xl p-3 space-y-2 text-left">
          {status.kind === 'loading' && <p className="text-xs text-slate-500">Loading projects…</p>}
          {projects && projects.length === 0 && status.kind !== 'loading' && (
            <p className="text-xs text-slate-500 dark:text-slate-400">No projects yet. Create one in the Projects section first.</p>
          )}
          {projects && projects.length > 0 && (
            <>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                Project
                <select
                  value={projectId}
                  onChange={e => { setProjectId(e.target.value ? Number(e.target.value) : ''); setStatus({ kind: 'idle' }); }}
                  className="mt-1 w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-100"
                >
                  <option value="">Select a project…</option>
                  {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                Note (optional)
                <input
                  type="text" value={note} maxLength={200} onChange={e => setNote(e.target.value)}
                  className="mt-1 w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-100"
                />
              </label>
              <button
                type="button" onClick={save} disabled={projectId === '' || status.kind === 'saving'}
                className="w-full text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-700 px-3 py-1.5 rounded-md disabled:opacity-50"
              >
                {status.kind === 'saving' ? 'Saving…' : 'Save'}
              </button>
            </>
          )}
          {status.kind === 'saved' && <p className="text-xs text-emerald-600 dark:text-emerald-400">{status.msg}</p>}
          {status.kind === 'error' && <p className="text-xs text-red-600 dark:text-red-400">{status.msg}</p>}
        </div>
      )}
    </div>
  );
};

export default SaveToProjectButton;
