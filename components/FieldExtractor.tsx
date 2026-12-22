import React, { useState, useCallback } from 'react';
import { MockedXmlBundle, SyntheticDataResult } from '../types';
import { generateSyntheticDataFromXsd } from '../services/llmService';
import { generateMockedXmlsFromTestCases } from '../services/mockedXmlsService';
import Loader from './Loader';
import { DocumentTextIcon } from './icons/DocumentTextIcon';
import { XmlFileIcon } from './icons/XmlFileIcon';
import FileUploader from './FileUploader';
import SaveToProjectButton from './SaveToProjectButton';

// ── CSV parser (RFC-4180) ─────────────────────────────────────────────────────

function parseCsvRow(line: string): string[] {
    const cells: string[] = [];
    let i = 0;
    while (i <= line.length) {
        if (line[i] === '"') {
            i++;
            let cell = '';
            while (i < line.length) {
                if (line[i] === '"' && line[i + 1] === '"') { cell += '"'; i += 2; }
                else if (line[i] === '"') { i++; break; }
                else { cell += line[i++]; }
            }
            cells.push(cell);
            if (line[i] === ',') i++;
        } else {
            const end = line.indexOf(',', i);
            if (end === -1) { cells.push(line.slice(i)); break; }
            cells.push(line.slice(i, end));
            i = end + 1;
        }
    }
    return cells;
}

type ParsedRow = Record<string, string>;

function parseCsv(raw: string): ParsedRow[] {
    const text = raw.replace(/^﻿/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const lines = text.split('\n').filter(l => l.trim());
    if (lines.length < 2) return [];
    const headers = parseCsvRow(lines[0]);
    return lines.slice(1).map(line => {
        const cells = parseCsvRow(line);
        return Object.fromEntries(headers.map((h, idx) => [h, cells[idx] ?? '']));
    });
}

const TC_CSV_REQUIRED = ['Test Case ID', 'Field / Section', 'Category', 'Test Description', 'Input Data', 'Expected Result'];

function validateTestCasesCsv(rows: ParsedRow[]): string | null {
    if (rows.length === 0) return 'No data rows found in the CSV.';
    const keys = Object.keys(rows[0]);
    const missing = TC_CSV_REQUIRED.filter(h => !keys.includes(h));
    if (missing.length > 0) return `Missing columns: ${missing.join(', ')}. Upload a CSV exported from the Test Case Generator.`;
    return null;
}

function serializeTestCases(rows: ParsedRow[]): string {
    return rows.map(r => [
        `${r['Test Case ID']} | Field: ${r['Field / Section']} | Category: ${r['Category']}`,
        `  Description: ${r['Test Description']}`,
        `  Input Data: ${r['Input Data']}`,
        `  Expected Result: ${r['Expected Result']}`,
        `  Priority: ${r['Priority'] || 'Medium'}`,
    ].join('\n')).join('\n\n');
}

// ── XML field extractor (fallback) ────────────────────────────────────────────

function parseFieldsFromXml(xmlString: string): { field: string; value: string }[] {
    try {
        const parser = new DOMParser();
        const doc = parser.parseFromString(xmlString, 'application/xml');
        const fields: { field: string; value: string }[] = [];
        const traverse = (node: Element) => {
            if (node.children.length === 0) {
                const value = node.textContent?.trim() || '';
                if (value) fields.push({ field: node.localName, value });
            } else {
                Array.from(node.children).forEach(traverse);
            }
        };
        if (doc.documentElement) traverse(doc.documentElement);
        return fields;
    } catch { return []; }
}

// ── Category badge colours ────────────────────────────────────────────────────

const CATEGORY_COLORS: Record<string, string> = {
    'Happy Path':  'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300',
    'Mandatory':   'bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300',
    'Boundary':    'bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300',
    'Conditional': 'bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300',
    'Format':      'bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300',
    'Calculation': 'bg-orange-100 dark:bg-orange-900/30 text-orange-700 dark:text-orange-300',
};

// ── Bundle XML card ───────────────────────────────────────────────────────────

const BundleCard: React.FC<{
    bundle: MockedXmlBundle;
    index: number;
    total: number;
    testCaseRows: ParsedRow[];
}> = ({ bundle, index, total, testCaseRows }) => {
    const [expanded, setExpanded] = useState(true);

    const categoryOf = (id: string) => testCaseRows.find(r => r['Test Case ID'] === id)?.['Category'] ?? '';

    const handleDownload = () => {
        const blob = new Blob([bundle.xmlContent], { type: 'application/xml' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `xml-bundle-${index + 1}.xml`;
        a.click();
        URL.revokeObjectURL(url);
    };

    return (
        <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden bg-white dark:bg-slate-800 shadow-sm">
            <div className="bg-slate-50 dark:bg-slate-700/50 px-5 py-4 flex items-start justify-between gap-4">
                <div className="flex-1 min-w-0">
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
                        Bundle {index + 1} of {total}
                    </span>
                    <p className="text-sm font-medium text-slate-800 dark:text-slate-200 mt-1 mb-3">{bundle.description}</p>
                    <div className="flex flex-wrap gap-1.5">
                        {bundle.testCaseIds.map(id => {
                            const cat = categoryOf(id);
                            const cls = CATEGORY_COLORS[cat] ?? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300';
                            return (
                                <span key={id} title={cat || id} className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold ${cls}`}>
                                    {id}
                                </span>
                            );
                        })}
                    </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                    <button onClick={handleDownload} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors">
                        Download XML
                    </button>
                    <button
                        onClick={() => setExpanded(v => !v)}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                    >
                        {expanded ? 'Collapse' : 'Expand'}
                    </button>
                </div>
            </div>
            {expanded && (
                <pre className="w-full max-h-72 overflow-auto bg-slate-900 dark:bg-slate-950 p-4 text-xs font-mono text-green-300 leading-relaxed scrollbar-thin">
                    {bundle.xmlContent}
                </pre>
            )}
        </div>
    );
};

// ── Main component ────────────────────────────────────────────────────────────

const SyntheticDataGenerator: React.FC = () => {
    const [xsdFile, setXsdFile] = useState<File | null>(null);
    const [testCasesCsvFile, setTestCasesCsvFile] = useState<File | null>(null);

    const [extractedData, setExtractedData] = useState<{ field: string; value: string }[] | null>(null);
    const [generatedXml, setGeneratedXml] = useState<string | null>(null);
    const [xmlBundles, setXmlBundles] = useState<MockedXmlBundle[] | null>(null);
    const [testCaseRows, setTestCaseRows] = useState<ParsedRow[]>([]);

    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const fileToString = (file: File): Promise<string> =>
        new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.readAsText(file);
            reader.onload = () => resolve(reader.result as string);
            reader.onerror = reject;
        });

    const handleProcess = useCallback(async () => {
        if (!xsdFile) { setError('Please select an XSD file.'); return; }

        setIsLoading(true);
        setError(null);
        setExtractedData(null);
        setGeneratedXml(null);
        setXmlBundles(null);
        setTestCaseRows([]);

        try {
            const xsdContent = await fileToString(xsdFile);

            if (testCasesCsvFile) {
                const csvRaw = await fileToString(testCasesCsvFile);
                const rows = parseCsv(csvRaw);
                const validationError = validateTestCasesCsv(rows);
                if (validationError) { setError(validationError); return; }

                const testCasesText = serializeTestCases(rows);
                const result = await generateMockedXmlsFromTestCases(xsdContent, testCasesText);
                setTestCaseRows(rows);
                setXmlBundles(result.xmlBundles);
            } else {
                const result: SyntheticDataResult = await generateSyntheticDataFromXsd(xsdContent);
                let fields = Array.isArray(result.fields) ? result.fields : [];
                if (fields.length === 0 && result.generatedXml) fields = parseFieldsFromXml(result.generatedXml);
                setExtractedData(fields);
                setGeneratedXml(result.generatedXml || null);
            }
        } catch (err) {
            console.error(err);
            setError(err instanceof Error ? err.message : 'An unexpected error occurred. Please try again.');
        } finally {
            setIsLoading(false);
        }
    }, [xsdFile, testCasesCsvFile]);

    const handleReset = () => {
        setXsdFile(null);
        setTestCasesCsvFile(null);
        setExtractedData(null);
        setGeneratedXml(null);
        setXmlBundles(null);
        setTestCaseRows([]);
        setError(null);
        setIsLoading(false);
    };

    const handleDownloadXml = () => {
        if (!generatedXml) return;
        const blob = new Blob([generatedXml], { type: 'application/xml' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'synthetic_data.xml';
        a.click();
        URL.revokeObjectURL(url);
    };

    const handleDownloadCsv = () => {
        if (!extractedData) return;
        const rows = [
            'Field,Synthetic Value',
            ...extractedData.map(r => `"${r.field.replace(/"/g, '""')}","${r.value.replace(/"/g, '""')}"`)
        ];
        const blob = new Blob([rows.join('\n')], { type: 'text/csv' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'synthetic_data.csv';
        a.click();
        URL.revokeObjectURL(url);
    };

    const hasResults = extractedData !== null || xmlBundles !== null;
    const isBundleMode = !!testCasesCsvFile;
    const coveredCount = xmlBundles ? new Set(xmlBundles.flatMap(b => b.testCaseIds)).size : 0;

    const resultHeaders = [
        { key: 'field', label: 'Field / Element', className: 'w-1/2' },
        { key: 'value', label: 'Generated Synthetic Value' },
    ];

    const DownloadIcon = (
        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M16.5 12 12 16.5m0 0L7.5 12m4.5 4.5V3" /></svg>
    );
    const exportBtnCls = 'flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors';

    const statTiles: { label: string; value: number; color: string }[] = xmlBundles
        ? [
            { label: 'XML Bundles', value: xmlBundles.length, color: 'bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300' },
            { label: 'Test Cases Covered', value: coveredCount, color: 'bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-300' },
        ]
        : [
            { label: 'Fields Generated', value: extractedData?.length ?? 0, color: 'bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300' },
        ];

    return (
        <div className="max-w-6xl mx-auto space-y-4">

            {/* ── Upload ── */}
            {!hasResults && !isLoading && (
                <>
                    <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5 shadow-sm">
                        <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1">
                            Upload XML Schema (XSD) <span className="text-red-500">*</span>
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
                            Upload an XSD schema to generate synthetic XML data.
                        </p>
                        {!xsdFile ? (
                            <FileUploader
                                onFileChange={setXsdFile}
                                acceptedFileType='.xsd'
                                fileTypeName='XSD Schema'
                                icon={<XmlFileIcon className="w-12 h-12 mb-4 text-slate-400" />}
                            />
                        ) : (
                            <div className="flex items-center gap-3">
                                <div className="flex-1 flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 text-sm text-slate-700 dark:text-slate-200 min-w-0">
                                    <svg className="w-4 h-4 text-emerald-500 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
                                    </svg>
                                    <span className="truncate font-medium">{xsdFile.name}</span>
                                </div>
                                <button onClick={() => setXsdFile(null)} className="text-xs text-indigo-500 hover:underline flex-shrink-0">Change</button>
                            </div>
                        )}
                    </div>

                    <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5 shadow-sm">
                        <div className="flex items-start justify-between gap-4 mb-3">
                            <div>
                                <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300">Test Cases CSV</h3>
                                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                                    Optional — export from the Test Case Generator. When provided, generates grouped XML bundles, one per scenario, each tagged with the test case IDs it covers.
                                </p>
                            </div>
                            <span className="flex-shrink-0 text-xs text-slate-400 dark:text-slate-500 mt-0.5">Optional</span>
                        </div>
                        {!testCasesCsvFile ? (
                            <FileUploader
                                onFileChange={setTestCasesCsvFile}
                                acceptedFileType='.csv'
                                fileTypeName='Test Cases CSV'
                                icon={<DocumentTextIcon className="w-12 h-12 mb-4 text-slate-400" />}
                            />
                        ) : (
                            <div className="flex items-center gap-3">
                                <div className="flex-1 flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 text-sm text-slate-700 dark:text-slate-200 min-w-0">
                                    <svg className="w-4 h-4 text-emerald-500 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
                                    </svg>
                                    <span className="truncate font-medium">{testCasesCsvFile.name}</span>
                                </div>
                                <button onClick={() => setTestCasesCsvFile(null)} className="text-xs text-indigo-500 hover:underline flex-shrink-0">Remove</button>
                            </div>
                        )}
                    </div>

                    <button
                        onClick={handleProcess}
                        disabled={!xsdFile || isLoading}
                        className="px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-semibold transition-colors"
                    >
                        {isBundleMode ? 'Generate XML Bundles' : 'Generate Test XML'}
                    </button>
                </>
            )}

            {/* ── Loading ── */}
            {isLoading && (
                <div className="flex flex-col items-center justify-center py-16 gap-4">
                    <Loader />
                    <p className="text-sm text-slate-500 dark:text-slate-400">
                        {isBundleMode ? 'Generating XML bundles from test cases…' : 'Generating synthetic test data…'}
                    </p>
                </div>
            )}

            {/* ── Error ── */}
            {error && (
                <div className="px-4 py-3 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-sm text-red-700 dark:text-red-400 flex items-center justify-between gap-4">
                    <span>{error}</span>
                    <button onClick={handleReset} className="text-xs font-semibold underline flex-shrink-0">Try Again</button>
                </div>
            )}

            {/* ── Results ── */}
            {hasResults && !isLoading && (
                <div className="space-y-5">
                    {/* Summary stats */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        {statTiles.map(({ label, value, color }) => (
                            <div key={label} className={`rounded-xl p-4 text-center ${color}`}>
                                <div className="text-2xl font-bold">{value}</div>
                                <div className="text-xs font-medium mt-0.5 opacity-80">{label}</div>
                            </div>
                        ))}
                    </div>

                    {/* Legend + Export bar */}
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex gap-1.5 flex-wrap items-center">
                            {xmlBundles && (
                                <>
                                    <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">Category colours:</span>
                                    {Object.entries(CATEGORY_COLORS).map(([cat, cls]) => (
                                        <span key={cat} className={`inline-flex px-2 py-0.5 rounded-full text-xs font-semibold ${cls}`}>{cat}</span>
                                    ))}
                                </>
                            )}
                        </div>
                        <div className="flex gap-2">
                            {extractedData && (
                                <button onClick={handleDownloadCsv} className={exportBtnCls}>{DownloadIcon}CSV</button>
                            )}
                            {extractedData && generatedXml && (
                                <button onClick={handleDownloadXml} className={exportBtnCls}>{DownloadIcon}XML</button>
                            )}
                            {xmlBundles ? (
                                <SaveToProjectButton
                                    accelerator="Test Data"
                                    title={`Test Data - ${xsdFile?.name ?? 'XSD'} (${xmlBundles.length} bundles)`}
                                    summary={`${xmlBundles.length} XML bundles covering ${coveredCount} test cases`}
                                    getPayload={() => ({
                                        mode: 'bundle',
                                        xsdFile: xsdFile?.name ?? null,
                                        bundles: xmlBundles.slice(0, 500).map(b => ({ description: b.description, testCaseIds: b.testCaseIds, xmlContent: b.xmlContent })),
                                    })}
                                />
                            ) : extractedData && (
                                <SaveToProjectButton
                                    accelerator="Test Data"
                                    title={`Test Data - ${xsdFile?.name ?? 'XSD'} (${extractedData.length} fields)`}
                                    summary={`${extractedData.length} synthetic fields generated`}
                                    getPayload={() => ({
                                        mode: 'basic',
                                        xsdFile: xsdFile?.name ?? null,
                                        extractedData: extractedData.slice(0, 500),
                                        generatedXml,
                                    })}
                                />
                            )}
                            <button onClick={handleReset} className={exportBtnCls}>Reset</button>
                        </div>
                    </div>

                    {/* Bundle mode */}
                    {xmlBundles && xmlBundles.length > 0 && (
                        <div className="space-y-4">
                            {xmlBundles.map((bundle, idx) => (
                                <BundleCard key={idx} bundle={bundle} index={idx} total={xmlBundles.length} testCaseRows={testCaseRows} />
                            ))}
                        </div>
                    )}

                    {/* Single XML mode */}
                    {extractedData && (
                        extractedData.length === 0 ? (
                            <div className="py-12 text-center text-sm text-slate-400 dark:text-slate-500">No fields were generated.</div>
                        ) : (
                            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
                                <table className="w-full text-sm">
                                    <thead className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">
                                        <tr>
                                            {resultHeaders.map(h => (
                                                <th key={h.key} className={`text-left px-4 py-3 text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap ${h.className ?? ''}`}>
                                                    {h.label}
                                                </th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                                        {extractedData.map((row, i) => (
                                            <tr key={i} className="bg-white dark:bg-slate-800/50 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors align-top">
                                                <td className="px-4 py-3 font-medium text-slate-800 dark:text-slate-200">{row.field}</td>
                                                <td className="px-4 py-3 font-mono text-xs text-slate-600 dark:text-slate-400 break-all">{row.value}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )
                    )}

                    {extractedData && generatedXml && (
                        <div>
                            <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300 mb-2">Generated XML Preview</h3>
                            <pre className="w-full h-64 overflow-auto bg-slate-50 dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-700 dark:text-slate-300 scrollbar-thin">
                                {generatedXml}
                            </pre>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

export default SyntheticDataGenerator;
