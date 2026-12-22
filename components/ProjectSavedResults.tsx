// "Saved Results" tab for a project: lists results saved from accelerators via
// the Save to Project button (project_results), with view / download / delete.

import React, { useCallback, useEffect, useState } from 'react';

interface SavedResult {
  id: number;
  accelerator: string;
  resultData: { title?: string; summary?: string; note?: string; savedAt?: string; payload?: unknown } | null;
  provider: string | null;
  model: string | null;
  createdAt: string;
}

const ProjectSavedResults: React.FC<{ projectId: number; token: string | null; onCount?: (n: number) => void }> = ({ projectId, token, onCount }) => {
  const [results, setResults] = useState<SavedResult[] | null>(null);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);
  const [filter, setFilter] = useState('All');

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetch(`/v1/projects/${projectId}/results`, { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error ?? res.statusText);
      setResults(data.results ?? []);
      onCount?.((data.results ?? []).length);
      setError('');
    } catch (e: any) {
      setError(e?.message ?? 'Could not load results');
    }
  }, [token, projectId, onCount]);

  useEffect(() => { load(); }, [load]);

  const remove = async (id: number) => {
    if (!token || !window.confirm('Delete this saved result?')) return;
    const res = await fetch(`/v1/projects/${projectId}/results/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
    if (res.ok) load(); else setError('Delete failed');
  };

  const download = (r: SavedResult) => {
    const blob = new Blob([JSON.stringify(r.resultData?.payload ?? r.resultData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${r.accelerator.replace(/\W+/g, '-').toLowerCase()}-${r.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const accelerators = ['All', ...Array.from(new Set((results ?? []).map(r => r.accelerator))).sort()];
  const visible = (results ?? []).filter(r => filter === 'All' || r.accelerator === filter);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300">Saved Results</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">Results saved from accelerators with “Save to Project”. The project chat uses the five most recent.</p>
        </div>
        {accelerators.length > 2 && (
          <select value={filter} onChange={e => setFilter(e.target.value)}
            className="text-xs px-2 py-1.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700">
            {accelerators.map(a => <option key={a}>{a}</option>)}
          </select>
        )}
      </div>
      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      {results === null && !error && <p className="text-xs text-slate-500">Loading…</p>}
      {results && visible.length === 0 && (
        <p className="text-sm text-slate-500 dark:text-slate-400 p-4 rounded-lg border border-dashed border-slate-300 dark:border-slate-600">
          Nothing saved yet. Run an accelerator and use <strong>Save to Project</strong> on its results.
        </p>
      )}
      {visible.map(r => {
        const d = r.resultData ?? {};
        const open = openId === r.id;
        return (
          <div key={r.id} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300">{r.accelerator}</span>
                  <span className="text-sm font-medium text-slate-800 dark:text-slate-100 truncate">{d.title ?? 'Saved result'}</span>
                </div>
                {d.summary && <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{d.summary}</p>}
                {d.note && <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 italic">“{d.note}”</p>}
                <p className="text-xs text-slate-400 mt-1">{new Date(r.createdAt).toLocaleString()}{r.provider ? ` · ${r.provider}` : ''}</p>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <button onClick={() => setOpenId(open ? null : r.id)} className="px-2 py-1 rounded border border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-700">{open ? 'Hide' : 'View'}</button>
                <button onClick={() => download(r)} className="px-2 py-1 rounded border border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-700">Download JSON</button>
                <button onClick={() => remove(r.id)} className="px-2 py-1 rounded border border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20">Delete</button>
              </div>
            </div>
            {open && (
              <pre className="mt-3 max-h-80 overflow-auto text-xs bg-slate-50 dark:bg-slate-900 rounded p-3 text-slate-700 dark:text-slate-300">
                {JSON.stringify(d.payload ?? d, null, 2).slice(0, 50000)}
              </pre>
            )}
          </div>
        );
      })}
    </div>
  );
};

export default ProjectSavedResults;
