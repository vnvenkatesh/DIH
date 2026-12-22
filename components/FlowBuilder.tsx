// Flow builder — lets a user assemble a custom Flow from the available accelerator steps ("blocks").
// Pure UI + validation: the runnable logic stays in components/Flow.tsx (BLOCKS registry). A custom
// flow is stored as a small spec (ordered block ids + optional flags) by Flow.tsx in localStorage.

import React, { useMemo, useState } from 'react';

export interface BlockMeta {
    id: string;
    title: string;
    description: string;
    group: string;                 // accelerator name shown on the card
    requires: string[];            // data keys: either an uploaded file key or an output of an earlier block
    provides: string[];
    optional?: boolean;            // default optional flag
}
export interface CustomFlowSpec {
    id: string;
    name: string;
    description: string;
    steps: { blockId: string; optional: boolean }[];
}

export interface SpecCheck {
    errors: Record<number, string[]>;       // by step index
    warnings: Record<number, string[]>;
    files: string[];                         // file keys the flow needs the user to upload
    valid: boolean;
}

/** Walks the steps in order: file keys become uploads, every other key must be produced by an earlier step. */
export function checkSpec(blocks: BlockMeta[], fileKeys: Record<string, string>, steps: CustomFlowSpec['steps']): SpecCheck {
    const byId = new Map(blocks.map(b => [b.id, b]));
    const provided = new Set<string>();
    const files: string[] = [];
    const errors: Record<number, string[]> = {};
    const warnings: Record<number, string[]> = {};
    const push = (m: Record<number, string[]>, i: number, msg: string) => { (m[i] ??= []).push(msg); };

    steps.forEach((s, i) => {
        const b = byId.get(s.blockId);
        if (!b) { push(errors, i, 'This step no longer exists.'); return; }
        for (const key of b.requires) {
            if (fileKeys[key]) { if (!files.includes(key)) files.push(key); continue; }
            if (provided.has(key)) continue;
            const maker = blocks.find(x => x.provides.includes(key));
            push(errors, i, maker ? `Needs the output of “${maker.title}” — add it before this step.` : `Needs “${key}”, which no step provides.`);
        }
        // A redaction step only protects later steps, so it should come before any step that reads the document.
        if (b.provides.some(k => k === 'sourceDocText' || k === 'redactedPdfTexts')) {
            const readsDoc = steps.slice(0, i).some(x => byId.get(x.blockId)?.requires.some(r => r === 'sourceDocFile' || r === 'pdfFiles'));
            if (readsDoc) push(warnings, i, 'Place this before the steps that read the document, otherwise they will see the unredacted text.');
        }
        b.provides.forEach(k => provided.add(k));
    });
    const valid = steps.length > 0 && Object.keys(errors).length === 0;
    return { errors, warnings, files, valid };
}

const FlowBuilder: React.FC<{
    blocks: BlockMeta[];
    fileKeys: Record<string, string>;     // key -> label
    initial?: CustomFlowSpec | null;
    onSave: (spec: CustomFlowSpec) => void;
    onCancel: () => void;
}> = ({ blocks, fileKeys, initial, onSave, onCancel }) => {
    const [name, setName] = useState(initial?.name ?? '');
    const [description, setDescription] = useState(initial?.description ?? '');
    const [steps, setSteps] = useState<CustomFlowSpec['steps']>(initial?.steps ?? []);
    const byId = useMemo(() => new Map(blocks.map(b => [b.id, b])), [blocks]);
    const check = useMemo(() => checkSpec(blocks, fileKeys, steps), [blocks, fileKeys, steps]);
    const nameOk = name.trim().length > 0;

    const reasonCannotAdd = (b: BlockMeta): string | null => {
        if (steps.some(s => s.blockId === b.id)) return 'Already in your flow';
        const trial = checkSpec(blocks, fileKeys, [...steps, { blockId: b.id, optional: !!b.optional }]);
        const e = trial.errors[steps.length];
        return e ? e[0] : null;
    };

    const add = (b: BlockMeta) => setSteps(prev => [...prev, { blockId: b.id, optional: !!b.optional }]);
    const move = (i: number, d: number) => setSteps(prev => {
        const j = i + d; if (j < 0 || j >= prev.length) return prev;
        const n = [...prev]; [n[i], n[j]] = [n[j], n[i]]; return n;
    });
    const remove = (i: number) => setSteps(prev => prev.filter((_, k) => k !== i));
    const setOptional = (i: number, v: boolean) => setSteps(prev => prev.map((s, k) => (k === i ? { ...s, optional: v } : s)));

    const groups = Array.from(new Set(blocks.map(b => b.group)));
    const canSave = nameOk && check.valid;

    return (
        <div className="max-w-6xl mx-auto space-y-5">
            <div className="flex items-center justify-between">
                <div>
                    <button onClick={onCancel} className="text-xs text-indigo-500 hover:underline mb-1">← Back to Flows</button>
                    <h2 className="text-2xl font-bold text-slate-900 dark:text-white">{initial ? 'Edit custom flow' : 'Create a custom flow'}</h2>
                    <p className="text-sm text-slate-500 dark:text-slate-400">Pick accelerator steps and put them in order. A step can only be added once the data it needs is available from your uploads or an earlier step.</p>
                </div>
            </div>

            <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5 shadow-sm grid gap-3 md:grid-cols-2">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Flow name
                    <input value={name} onChange={e => setName(e.target.value)} maxLength={60} placeholder="e.g. Redact, then extract rules"
                        className="mt-1 w-full text-sm px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-100 font-normal" />
                </label>
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Description (optional)
                    <input value={description} onChange={e => setDescription(e.target.value)} maxLength={200} placeholder="What this flow is for"
                        className="mt-1 w-full text-sm px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-100 font-normal" />
                </label>
            </div>

            <div className="grid gap-5 lg:grid-cols-2">
                {/* Available steps */}
                <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5 shadow-sm space-y-4">
                    <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300">Available steps</h3>
                    {groups.map(g => (
                        <div key={g} className="space-y-2">
                            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{g}</p>
                            {blocks.filter(b => b.group === g).map(b => {
                                const why = reasonCannotAdd(b);
                                return (
                                    <div key={b.id} className="flex items-start gap-3 rounded-lg border border-slate-200 dark:border-slate-700 p-3">
                                        <div className="flex-1 min-w-0">
                                            <p className="text-sm font-medium text-slate-800 dark:text-slate-100">{b.title}</p>
                                            <p className="text-xs text-slate-500 dark:text-slate-400">{b.description}</p>
                                            {why && !steps.some(s => s.blockId === b.id) && <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">{why}</p>}
                                        </div>
                                        <button onClick={() => add(b)} disabled={!!why}
                                            className="shrink-0 text-xs font-semibold px-3 py-1.5 rounded-md bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed">
                                            {steps.some(s => s.blockId === b.id) ? 'Added' : 'Add'}
                                        </button>
                                    </div>
                                );
                            })}
                        </div>
                    ))}
                </div>

                {/* Your flow */}
                <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5 shadow-sm space-y-3 self-start">
                    <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300">Your flow ({steps.length} step{steps.length !== 1 ? 's' : ''})</h3>
                    {steps.length === 0 && <p className="text-sm text-slate-400">Add steps from the list. They run top to bottom.</p>}
                    <ol className="space-y-2">
                        {steps.map((s, i) => {
                            const b = byId.get(s.blockId);
                            const errs = check.errors[i] ?? [];
                            const warns = check.warnings[i] ?? [];
                            return (
                                <li key={s.blockId + i} className={`rounded-lg border p-3 ${errs.length ? 'border-red-300 dark:border-red-800' : 'border-slate-200 dark:border-slate-700'}`}>
                                    <div className="flex items-center gap-2">
                                        <span className="w-5 h-5 rounded-full bg-indigo-500 text-white text-[10px] font-bold flex items-center justify-center shrink-0">{i + 1}</span>
                                        <span className="flex-1 text-sm font-medium text-slate-800 dark:text-slate-100 truncate">{b?.title ?? s.blockId}</span>
                                        <button onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up" className="px-1.5 text-slate-500 disabled:opacity-30">↑</button>
                                        <button onClick={() => move(i, 1)} disabled={i === steps.length - 1} aria-label="Move down" className="px-1.5 text-slate-500 disabled:opacity-30">↓</button>
                                        <button onClick={() => remove(i)} aria-label="Remove step" className="px-1.5 text-red-500">✕</button>
                                    </div>
                                    <label className="mt-1.5 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 cursor-pointer">
                                        <input type="checkbox" checked={s.optional} onChange={e => setOptional(i, e.target.checked)} />
                                        Optional — ask me whether to run it
                                    </label>
                                    {errs.map((m, k) => <p key={k} className="text-xs text-red-600 dark:text-red-400 mt-1">{m}</p>)}
                                    {warns.map((m, k) => <p key={k} className="text-xs text-amber-600 dark:text-amber-400 mt-1">{m}</p>)}
                                </li>
                            );
                        })}
                    </ol>
                    {check.files.length > 0 && (
                        <p className="text-xs text-slate-500 dark:text-slate-400">You will upload: <span className="font-medium">{check.files.map(k => fileKeys[k]).join(', ')}</span></p>
                    )}
                    <div className="flex gap-2 pt-1">
                        <button
                            onClick={() => onSave({ id: initial?.id ?? `custom-${Date.now().toString(36)}`, name: name.trim(), description: description.trim(), steps })}
                            disabled={!canSave}
                            className="flex-1 py-2 rounded-lg text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed">
                            Save flow
                        </button>
                        <button onClick={onCancel} className="px-4 py-2 rounded-lg text-sm border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300">Cancel</button>
                    </div>
                    {!nameOk && steps.length > 0 && <p className="text-xs text-slate-400">Give the flow a name to save it.</p>}
                </div>
            </div>
        </div>
    );
};

export default FlowBuilder;
