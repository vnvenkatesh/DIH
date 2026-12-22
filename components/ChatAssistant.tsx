// Floating assistant — explains accelerators, recommends the best one for a requirement, loads attached
// documents into an accelerator, opens flows, changes theme/provider, and routes bug reports to the
// Contact page. The model only PROPOSES actions; each one runs when the user clicks it.
//
// Privacy: attached files are never sent to the AI. They are scanned locally for PII (rule-based) and only
// the file names, types and PII counts are given to the model.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ACCELERATORS, FLOW_IDS, buildSystemPrompt } from '../services/assistantKnowledge';
import { AssistantAction, ChatTurn, askAssistant } from '../services/assistantLlmService';
import { FileScan, loadFilesIntoTool, scanFile } from '../services/assistantFileTools';

interface Props {
    activeTool: string;
    onNavigate: (tool: string) => void;
    onSetting: (partial: { theme?: 'light' | 'dark'; llmProvider?: 'gemini' | 'claude' | 'openai' | 'grok' }) => void;
}

interface Msg { id: number; role: 'user' | 'assistant' | 'note'; text: string; actions?: AssistantAction[]; done?: Set<number> }

const SUGGESTIONS = [
    'Which accelerator should I use to compare two PDF versions?',
    'What does Cluster do?',
    'I have a form spec — what can I do with it?',
    'I found a bug',
];

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
function customFlowList(): { id: string; name: string }[] {
    try { const v = JSON.parse(localStorage.getItem('dih_custom_flows') || '[]'); return Array.isArray(v) ? v.map((f: any) => ({ id: String(f.id), name: String(f.name) })) : []; } catch { return []; }
}

const ChatAssistant: React.FC<Props> = ({ activeTool, onNavigate, onSetting }) => {
    const [open, setOpen] = useState(false);
    const [msgs, setMsgs] = useState<Msg[]>([]);
    const [input, setInput] = useState('');
    const [busy, setBusy] = useState(false);
    const [files, setFiles] = useState<File[]>([]);
    const [scans, setScans] = useState<Record<string, FileScan>>({});
    const idRef = useRef(1);
    const endRef = useRef<HTMLDivElement>(null);
    const fileInput = useRef<HTMLInputElement>(null);

    useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs, open, busy]);

    const accelName = (tool: string) => ACCELERATORS.find(a => a.tool === tool)?.name ?? tool;
    const piiFiles = useMemo(() => Object.values(scans).filter(s => s.pii && Object.keys(s.pii).length > 0), [scans]);

    const addNote = (text: string) => setMsgs(m => [...m, { id: idRef.current++, role: 'note', text }]);

    const attach = async (list: FileList | null) => {
        if (!list || !list.length) return;
        const incoming = Array.from(list).filter(f => !files.some(x => x.name === f.name && x.size === f.size));
        setFiles(prev => [...prev, ...incoming]);
        for (const f of incoming) {
            const s = await scanFile(f);
            setScans(prev => ({ ...prev, [f.name]: s }));
        }
    };
    const removeFile = (name: string) => {
        setFiles(prev => prev.filter(f => f.name !== name));
        setScans(prev => { const n = { ...prev }; delete n[name]; return n; });
    };

    const send = async (text: string) => {
        const t = text.trim();
        if (!t || busy) return;
        setInput('');
        const userMsg: Msg = { id: idRef.current++, role: 'user', text: t };
        const history = [...msgs, userMsg];
        setMsgs(history);
        setBusy(true);
        try {
            const system = buildSystemPrompt({
                activeTool,
                customFlows: customFlowList(),
                files: files.map(f => ({ name: f.name, kind: scans[f.name]?.kind ?? 'unknown', pii: scans[f.name]?.note ?? 'scan pending' })),
            });
            const turns: ChatTurn[] = history.filter(m => m.role !== 'note').map(m => ({ role: m.role as 'user' | 'assistant', content: m.text }));
            const r = await askAssistant(system, turns);
            const actions = (r.actions ?? []).filter(a => validAction(a)).slice(0, 3);
            setMsgs(m => [...m, { id: idRef.current++, role: 'assistant', text: r.reply, actions, done: new Set() }]);
        } catch (e: any) {
            addNote(`Could not reach the AI: ${e?.message ?? 'unknown error'}. Check your provider and API key in Settings.`);
        } finally {
            setBusy(false);
        }
    };

    const validAction = (a: any): a is AssistantAction => {
        if (!a || typeof a !== 'object') return false;
        switch (a.type) {
            case 'navigate': case 'load_files': return ACCELERATORS.some(x => x.tool === a.tool);
            case 'open_flow': return FLOW_IDS.some(f => f.id === a.flowId) || customFlowList().some(f => f.id === a.flowId);
            case 'set_setting': return (a.setting === 'theme' && ['light', 'dark'].includes(a.value)) || (a.setting === 'llmProvider' && ['gemini', 'claude', 'openai', 'grok'].includes(a.value));
            case 'report_bug': return typeof a.summary === 'string' && a.summary.trim().length > 0;
            default: return false;
        }
    };

    const label = (a: AssistantAction): string => {
        switch (a.type) {
            case 'navigate': return `Open ${accelName(a.tool)}`;
            case 'load_files': return files.length ? `Open ${accelName(a.tool)} and load ${files.length} file${files.length !== 1 ? 's' : ''}` : `Open ${accelName(a.tool)}`;
            case 'open_flow': return `Open flow: ${FLOW_IDS.find(f => f.id === a.flowId)?.name ?? customFlowList().find(f => f.id === a.flowId)?.name ?? a.flowId}`;
            case 'set_setting': return a.setting === 'theme' ? `Switch to ${a.value} theme` : `Use ${a.value} as AI provider`;
            case 'report_bug': return 'Report to the founder (opens Contact)';
        }
    };

    const loadInto = async (tool: string) => {
        if (!files.length) return;
        await wait(350);   // let the accelerator's screen mount
        const { placed, total } = await loadFilesIntoTool(tool, files);
        addNote(placed === total
            ? `Loaded ${placed} file${placed !== 1 ? 's' : ''} into ${accelName(tool)}. Review the options, then press its own Run/Generate button.`
            : `Loaded ${placed} of ${total} files into ${accelName(tool)}; the rest don't match its upload boxes — add them manually.`);
    };

    const run = async (msg: Msg, idx: number) => {
        const a = msg.actions![idx];
        if (a.type === 'load_files' || a.type === 'open_flow' && a.loadFiles) {
            const tool = a.type === 'load_files' ? a.tool : 'flow';
            const info = ACCELERATORS.find(x => x.tool === tool);
            if (piiFiles.length && info?.ai && !window.confirm(`${piiFiles.map(f => f.name).join(', ')} appear to contain personal data, and ${info.name} sends document content to your AI provider when you run it.\n\nLoad the files anyway? (You can redact them first in the PII Detector & Redactor.)`)) return;
        }
        setMsgs(m => m.map(x => x.id === msg.id ? { ...x, done: new Set([...(x.done ?? []), idx]) } : x));
        switch (a.type) {
            case 'navigate': onNavigate(a.tool); break;
            case 'load_files': onNavigate(a.tool); await loadInto(a.tool); break;
            case 'open_flow':
                onNavigate('flow');
                await wait(150);
                window.dispatchEvent(new CustomEvent('dih:open-flow', { detail: { flowId: a.flowId } }));
                if (a.loadFiles) await loadInto('flow');
                break;
            case 'set_setting': onSetting(a.setting === 'theme' ? { theme: a.value as any } : { llmProvider: a.value as any }); addNote(`Done: ${label(a).toLowerCase()}.`); break;
            case 'report_bug': {
                const excerpt = msgs.filter(m => m.role !== 'note').slice(-6).map(m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.text}`).join('\n');
                const note = `Bug report (from the in-app assistant)\nTime: ${new Date().toISOString()}\nScreen: ${accelName(activeTool)}\nSummary: ${a.summary}\n\nRecent chat:\n${excerpt}`;
                try { await navigator.clipboard.writeText(note); } catch { /* clipboard blocked */ }
                onNavigate('help');
                setTimeout(() => {
                    Array.from(document.querySelectorAll('h3')).find(h => h.textContent?.trim() === 'Contact')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }, 400);
                addNote('Opened the Contact page. A note with the summary and recent chat was copied to your clipboard — paste it into an email to the founder.');
                break;
            }
        }
    };

    if (!open) {
        return (
            <button onClick={() => setOpen(true)} aria-label="Open assistant"
                className="fixed bottom-6 right-6 z-50 w-14 h-14 rounded-full bg-indigo-600 hover:bg-indigo-700 text-white shadow-xl shadow-indigo-900/30 flex items-center justify-center transition-transform hover:scale-105">
                <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.7}><path strokeLinecap="round" strokeLinejoin="round" d="M8.625 12a.375.375 0 11-.75 0 .375.375 0 01.75 0zm4.125 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm4.125 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zM21 12c0 4.556-4.03 8.25-9 8.25a9.764 9.764 0 01-2.555-.337A5.972 5.972 0 015.41 20.97a5.969 5.969 0 01-.474-.065 4.48 4.48 0 00.978-2.025c.09-.457-.133-.901-.467-1.226C3.93 16.178 3 14.189 3 12c0-4.556 4.03-8.25 9-8.25s9 3.694 9 8.25z" /></svg>
            </button>
        );
    }

    return (
        <div className="fixed bottom-6 right-6 z-50 w-[390px] max-w-[calc(100vw-2rem)] h-[600px] max-h-[calc(100vh-3rem)] flex flex-col rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-2xl">
            <div className="flex items-center justify-between px-4 py-3 rounded-t-2xl bg-indigo-600 text-white">
                <div>
                    <p className="text-sm font-semibold">Hub Assistant</p>
                    <p className="text-[11px] text-indigo-200">Explains accelerators, finds the right one, loads your documents</p>
                </div>
                <div className="flex items-center gap-1">
                    <button onClick={() => { setMsgs([]); setFiles([]); setScans({}); }} className="text-xs px-2 py-1 rounded hover:bg-indigo-500" title="Clear chat and files">Clear</button>
                    <button onClick={() => setOpen(false)} aria-label="Close assistant" className="px-2 py-1 rounded hover:bg-indigo-500">✕</button>
                </div>
            </div>

            <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 text-sm">
                {msgs.length === 0 && (
                    <div className="space-y-3">
                        <p className="text-slate-600 dark:text-slate-300">Hi! Ask me about any accelerator, describe what you need and I'll pick the best one, or attach documents and I'll load them into the right accelerator for you.</p>
                        <div className="flex flex-wrap gap-2">
                            {SUGGESTIONS.map(s => <button key={s} onClick={() => send(s)} className="text-xs px-2.5 py-1.5 rounded-full border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 text-left">{s}</button>)}
                        </div>
                        <p className="text-[11px] text-slate-400">Attached files stay in your browser: they're checked locally for personal data and only their names and the check result are shared with the AI.</p>
                    </div>
                )}
                {msgs.map(m => m.role === 'note' ? (
                    <p key={m.id} className="text-xs text-center text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-700/50 rounded-lg px-3 py-2">{m.text}</p>
                ) : (
                    <div key={m.id} className={m.role === 'user' ? 'flex justify-end' : ''}>
                        <div className={`max-w-[92%] rounded-2xl px-3 py-2 whitespace-pre-wrap ${m.role === 'user' ? 'bg-indigo-600 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-800 dark:text-slate-100'}`}>
                            {m.text}
                            {m.actions && m.actions.length > 0 && (
                                <div className="mt-2 flex flex-col gap-1.5">
                                    {m.actions.map((a, i) => (
                                        <button key={i} onClick={() => run(m, i)} disabled={m.done?.has(i)}
                                            className="text-xs font-semibold text-left px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-50 dark:hover:bg-slate-900 disabled:opacity-50">
                                            {m.done?.has(i) ? '✓ ' : ''}{label(a)}
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>
                ))}
                {busy && <p className="text-xs text-slate-400">Thinking…</p>}
                <div ref={endRef} />
            </div>

            {files.length > 0 && (
                <div className="px-3 pt-2 space-y-1 border-t border-slate-200 dark:border-slate-700 max-h-28 overflow-y-auto">
                    {files.map(f => {
                        const s = scans[f.name];
                        const hasPii = !!s?.pii && Object.keys(s.pii).length > 0;
                        return (
                            <div key={f.name + f.size} className="flex items-center gap-2 text-xs">
                                <span className="truncate flex-1 text-slate-700 dark:text-slate-200" title={f.name}>{f.name}</span>
                                <span className={hasPii ? 'text-amber-600 dark:text-amber-400 font-semibold' : 'text-slate-400'} title={s?.note}>
                                    {!s ? 'scanning…' : hasPii ? `PII: ${Object.entries(s.pii!).map(([k, v]) => `${k}×${v}`).join(' ')}` : s.pii === null ? 'not scanned' : 'no PII found'}
                                </span>
                                <button onClick={() => removeFile(f.name)} aria-label={`Remove ${f.name}`} className="text-slate-400 hover:text-red-500">✕</button>
                            </div>
                        );
                    })}
                    {piiFiles.length > 0 && (
                        <button onClick={() => { onNavigate('piiRedactor'); loadInto('piiRedactor'); }} className="text-xs text-amber-700 dark:text-amber-300 underline pb-1">
                            Personal data detected — open the PII Detector &amp; Redactor with these files
                        </button>
                    )}
                </div>
            )}

            <form onSubmit={e => { e.preventDefault(); send(input); }} className="flex items-end gap-2 p-3 border-t border-slate-200 dark:border-slate-700">
                <input ref={fileInput} type="file" multiple className="hidden" onChange={e => { attach(e.target.files); e.target.value = ''; }} />
                <button type="button" onClick={() => fileInput.current?.click()} title="Attach documents" aria-label="Attach documents"
                    className="shrink-0 w-9 h-9 rounded-lg border border-slate-300 dark:border-slate-600 text-slate-500 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700">📎</button>
                <textarea value={input} onChange={e => setInput(e.target.value)} rows={1}
                    onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(input); } }}
                    placeholder="Ask anything…"
                    className="flex-1 resize-none max-h-24 text-sm px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-100" />
                <button type="submit" disabled={busy || !input.trim()} className="shrink-0 h-9 px-3 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-40">Send</button>
            </form>
        </div>
    );
};

export default ChatAssistant;
