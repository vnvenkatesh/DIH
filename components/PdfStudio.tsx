import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useAuth } from '../contexts/AuthContext';
import * as pdfjsLib from 'pdfjs-dist';

// ── Types ─────────────────────────────────────────────────────────────────────

interface Template {
  id: number;
  name: string;
  description: string;
  html_content: string;
  original_format: string;
  page_size: 'A4' | 'Letter' | 'Legal';
  margin_mm: number;
  created_at: string;
  updated_at: string;
  projects?: { id: number; name: string }[];
}

interface TemplateField {
  _key?: string;
  field_name: string;
  field_type: 'string' | 'number' | 'date' | 'boolean' | 'array' | 'object';
  is_required: boolean;
  default_value: string;
  description: string;
  parent_field: string;
  is_array?: boolean;
  custom_xpath?: string;
}

type ProjectFieldType = 'string' | 'number' | 'date' | 'boolean';
const PROJECT_FIELD_TYPES: ProjectFieldType[] = ['string', 'number', 'date', 'boolean'];

interface TemplateRule {
  _key?: string;
  block_id: string;
  rule_name?: string;
  rule_type: 'condition' | 'loop';
  rule_config: {
    field?: string;
    operator?: string;
    value?: string;
    arrayField?: string;
  };
}

interface RuleDialogState {
  mode: 'add' | 'edit';
  blockId: string;
  rule: TemplateRule;
}

interface BadgePopupPos {
  x: number;
  y: number;
  key: string;
}

interface ImageSelectState {
  el: HTMLImageElement;
  width: number;
  height: number;
  x: number;
  y: number;
}

interface ApiKey {
  id: number;
  name: string;
  key_prefix: string;
  last_used_at: string | null;
  created_at: string;
}

interface Project {
  id: number;
  name: string;
  description: string;
  template_count: number;
  created_at: string;
  updated_at: string;
}

interface ProjectDetail {
  id: number;
  name: string;
  description: string;
  templates: Template[];
  schema: TemplateField[];
}

type ActiveTab = 'projects' | 'templates' | 'apikeys' | 'samplePayload';
type EditorStep = 1 | 2 | 3 | 4 | 5;

interface Props {
  onBack: () => void;
  onOpenFetchDoc: (init: { url: string; bearerToken: string; jsonBody: string }) => void;
}

const FIELD_TYPES = ['string', 'number', 'date', 'boolean', 'array', 'object'] as const;
const OPERATORS = ['equals', 'not_equals', 'contains', 'not_empty', 'is_empty', 'gt', 'lt'] as const;

function uid() {
  return Math.random().toString(36).slice(2);
}

function ruleLabel(rule: TemplateRule): string {
  if (rule.rule_type === 'condition') {
    const { field, operator, value } = rule.rule_config;
    if (!field) return 'Condition (unconfigured)';
    return `Show if {{${field}}} ${operator ?? 'equals'} "${value ?? ''}"`;
  }
  const { arrayField } = rule.rule_config;
  if (!arrayField) return 'Loop (unconfigured)';
  return `Loop over {{${arrayField}}}`;
}

function computeFieldXPath(field: TemplateField, allFields: TemplateField[]): string {
  const path: string[] = [];
  let current: TemplateField | undefined = field;
  const visited = new Set<string>();
  while (current) {
    if (visited.has(current.field_name)) break;
    visited.add(current.field_name);
    path.unshift(current.is_array ? `${current.field_name}[]` : current.field_name);
    if (!current.parent_field) break;
    current = allFields.find(f => f.field_name === current!.parent_field);
  }
  return '/' + path.join('/');
}

function htmlWithoutBadges(el: HTMLElement): string {
  const clone = el.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('[data-rule-badge]').forEach(b => b.remove());
  clone.querySelectorAll('[data-has-rule]').forEach(e => e.removeAttribute('data-has-rule'));
  return clone.innerHTML;
}

// ── XSD parser ────────────────────────────────────────────────────────────────

function xsdTypeToFieldType(raw: string): ProjectFieldType {
  const t = (raw ?? '').replace(/^xs:|^xsd:/i, '').toLowerCase();
  if (['int','integer','long','short','decimal','float','double','byte',
       'nonnegativeinteger','positiveinteger','unsignedint','unsignedlong',
       'unsignedshort','unsignedbyte'].includes(t)) return 'number';
  if (['date','datetime','time','gyear','gyearmonth','gmonthday'].includes(t)) return 'date';
  if (t === 'boolean') return 'boolean';
  return 'string';
}

function parseXsd(xsdText: string): Array<Omit<TemplateField, 'parent_field'> & { is_array: boolean; field_type: ProjectFieldType }> {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xsdText, 'application/xml');
  if (doc.querySelector('parsererror')) return [];

  const XSD_NS = 'http://www.w3.org/2001/XMLSchema';
  const els = Array.from(doc.getElementsByTagNameNS(XSD_NS, 'element') as HTMLCollectionOf<Element>);

  const seen = new Set<string>();
  const fields: ReturnType<typeof parseXsd> = [];

  for (const el of els) {
    const name = el.getAttribute('name');
    if (!name || seen.has(name)) continue;
    seen.add(name);

    const typeAttr = el.getAttribute('type') ?? '';
    const maxOccurs = el.getAttribute('maxOccurs') ?? '1';
    const minOccurs = el.getAttribute('minOccurs') ?? '1';
    const isArray = maxOccurs === 'unbounded' || parseInt(maxOccurs, 10) > 1;
    const isRequired = minOccurs !== '0';

    const docEls = el.getElementsByTagNameNS(XSD_NS, 'documentation');
    const description = docEls[0]?.textContent?.trim() ?? '';

    fields.push({
      _key: uid(),
      field_name: name,
      field_type: xsdTypeToFieldType(typeAttr),
      is_array: isArray,
      is_required: isRequired,
      default_value: '',
      description,
    });
  }

  return fields;
}

// ── API helpers ───────────────────────────────────────────────────────────────

function apiFetch(path: string, token: string, opts: RequestInit = {}) {
  return fetch(path, {
    ...opts,
    headers: {
      ...(opts.headers as Record<string, string> ?? {}),
      Authorization: `Bearer ${token}`,
    },
  });
}

function buildSampleJson(fields: TemplateField[]): Record<string, unknown> {
  const obj: Record<string, unknown> = {};
  for (const f of fields) {
    if (f.default_value) { obj[f.field_name] = f.default_value; continue; }
    // is_array flag takes precedence: always generate an array regardless of field_type
    if (f.is_array || f.field_type === 'array') {
      const childFields = fields.filter(c => c.parent_field === f.field_name);
      const childSample = childFields.length
        ? Object.fromEntries(childFields.map(c => [c.field_name, `Sample ${c.field_name}`]))
        : { [f.field_name]: `Sample ${f.field_name}` };
      obj[f.field_name] = [childSample, { ...childSample }];
      continue;
    }
    switch (f.field_type) {
      case 'number':  obj[f.field_name] = 1; break;
      case 'boolean': obj[f.field_name] = true; break;
      case 'date':    obj[f.field_name] = '2025-01-31'; break;
      case 'object':  obj[f.field_name] = {}; break;
      default:        obj[f.field_name] = `Sample ${f.field_name}`; break;
    }
  }
  return obj;
}

// ── PdfStudio component ────────────────────────────────────────────────────────

const PdfStudio: React.FC<Props> = ({ onBack, onOpenFetchDoc }) => {
  const { token } = useAuth();

  // ── List view state ────────────────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState<ActiveTab>('projects');
  const [templates, setTemplates] = useState<Template[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKey[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState('');

  // ── Sample Payload tab state ───────────────────────────────────────────────
  const [spProjectId, setSpProjectId] = useState<number | ''>('');
  const [spDetail, setSpDetail] = useState<ProjectDetail | null>(null);
  const [spFieldMap, setSpFieldMap] = useState<Record<number, TemplateField[]>>({});
  const [spSelectedIds, setSpSelectedIds] = useState<Set<number>>(new Set());
  const [spLoading, setSpLoading] = useState(false);
  const [spError, setSpError] = useState('');
  const [spPayload, setSpPayload] = useState('');
  const [spCopied, setSpCopied] = useState(false);
  const [spCurlCopied, setSpCurlCopied] = useState(false);
  const [spApiKeyId, setSpApiKeyId] = useState<number | ''>('');
  const [spOpeningFetchDoc, setSpOpeningFetchDoc] = useState(false);
  const [spDebugResult, setSpDebugResult] = useState<{ status: number; body: any } | null>(null);
  const [spDebugLoading, setSpDebugLoading] = useState(false);
  const [spDebugError, setSpDebugError] = useState('');

  // ── Projects state ────────────────────────────────────────────────────────
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [projectsError, setProjectsError] = useState('');
  const [openProject, setOpenProject] = useState<ProjectDetail | null>(null);
  const [confirmDeleteProjectId, setConfirmDeleteProjectId] = useState<number | null>(null);
  const [showNewProjectForm, setShowNewProjectForm] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectDesc, setNewProjectDesc] = useState('');
  const [creatingProject, setCreatingProject] = useState(false);
  const [showAddExistingModal, setShowAddExistingModal] = useState(false);
  const [projectSchema, setProjectSchema] = useState<TemplateField[]>([]);
  const [savingProjectSchema, setSavingProjectSchema] = useState(false);
  const [creatingInProjectId, setCreatingInProjectId] = useState<number | null>(null);
  const [showNewTemplateModal, setShowNewTemplateModal] = useState(false);
  const [newTplModalName, setNewTplModalName] = useState('');
  const [newTplModalProjectId, setNewTplModalProjectId] = useState<number | ''>('');
  const [projectDetailTab, setProjectDetailTab] = useState<'templates' | 'schema'>('templates');
  const [xsdUploading, setXsdUploading] = useState(false);

  // ── API key creation ──────────────────────────────────────────────────────
  const [newKeyName, setNewKeyName] = useState('');
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const [keyCreating, setKeyCreating] = useState(false);
  const [revealedKeys, setRevealedKeys] = useState<Record<number, string>>({});
  const [revealingId, setRevealingId] = useState<number | null>(null);

  // ── Editor state ──────────────────────────────────────────────────────────
  const [editing, setEditing] = useState(false);
  const [editorStep, setEditorStep] = useState<EditorStep>(1);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [tplName, setTplName] = useState('');
  const [tplDescription, setTplDescription] = useState('');
  const [tplPageSize, setTplPageSize] = useState<'A4' | 'Letter' | 'Legal'>('A4');
  const [tplMarginMm, setTplMarginMm] = useState(20);
  const [htmlContent, setHtmlContent] = useState('');
  const [originalFormat, setOriginalFormat] = useState('docx');
  const [fields, setFields] = useState<TemplateField[]>([]);
  const [rules, setRules] = useState<TemplateRule[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [uploading, setUploading] = useState(false);

  // ── Inline confirmation state ─────────────────────────────────────────────
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<number | null>(null);

  // ── PDF background preview (Layout tab) ─────────────────────────────────
  const [pdfPreviewUrls, setPdfPreviewUrls] = useState<string[]>([]);

  // ── Preview ───────────────────────────────────────────────────────────────
  const [previewHtml, setPreviewHtml] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState('');

  // ── Editor project schema (inherited from the project this template belongs to) ──
  const [editorProjectId, setEditorProjectId] = useState<number | null>(null);
  const [editorProjectName, setEditorProjectName] = useState('');
  const [editorProjectSchema, setEditorProjectSchema] = useState<TemplateField[]>([]);
  const [editorXsdUploading, setEditorXsdUploading] = useState(false);

  // ── Header / Footer state ─────────────────────────────────────────────────
  interface HFConfig { enabled: boolean; heightMm: number; repeatOnEachPage: boolean; htmlContent: string; }
  const DEFAULT_HEADER: HFConfig = { enabled: false, heightMm: 20, repeatOnEachPage: true, htmlContent: '' };
  const DEFAULT_FOOTER: HFConfig = { enabled: false, heightMm: 15, repeatOnEachPage: true, htmlContent: '' };
  const [projectHeader, setProjectHeader] = useState<HFConfig>(DEFAULT_HEADER);
  const [projectFooter, setProjectFooter] = useState<HFConfig>(DEFAULT_FOOTER);
  const [tplHeaderOverride, setTplHeaderOverride] = useState<HFConfig | null>(null);
  const [tplFooterOverride, setTplFooterOverride] = useState<HFConfig | null>(null);
  const [activeEditorZone, setActiveEditorZone] = useState<'content' | 'header' | 'footer'>('content');
  const [hfScope, setHfScope] = useState<'project' | 'template'>('project');
  const [showHorizontalRuler, setShowHorizontalRuler] = useState(false);
  const [showVerticalRuler, setShowVerticalRuler] = useState(true);

  const effectiveHeader: HFConfig = tplHeaderOverride ?? projectHeader;
  const effectiveFooter: HFConfig = tplFooterOverride ?? projectFooter;
  const activeHeader = hfScope === 'template' ? (tplHeaderOverride ?? projectHeader) : projectHeader;
  const activeFooter = hfScope === 'template' ? (tplFooterOverride ?? projectFooter) : projectFooter;
  const updateHeader = (patch: Partial<HFConfig>) => {
    if (hfScope === 'template') setTplHeaderOverride(h => ({ ...(h ?? projectHeader), ...patch }));
    else setProjectHeader(h => ({ ...h, ...patch }));
  };
  const updateFooter = (patch: Partial<HFConfig>) => {
    if (hfScope === 'template') setTplFooterOverride(f => ({ ...(f ?? projectFooter), ...patch }));
    else setProjectFooter(f => ({ ...f, ...patch }));
  };

  // ── Editor refs ───────────────────────────────────────────────────────────
  const editorRef = useRef<HTMLDivElement>(null);
  const editorScrollRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const headerEditorRef = useRef<HTMLDivElement>(null);
  const footerEditorRef = useRef<HTMLDivElement>(null);

  // ── Layout ribbon & inline rule badges ───────────────────────────────────
  const [ribbonTab, setRibbonTab] = useState<'formatting' | 'insert' | 'review' | 'table'>('formatting');
  const [badgePopup, setBadgePopup] = useState<BadgePopupPos | null>(null);
  const [fontColor, setFontColor] = useState('#000000');
  const [ruleDialog, setRuleDialog] = useState<RuleDialogState | null>(null);
  const [reviewResult, setReviewResult] = useState<string | null>(null);
  const [selectionInEditor, setSelectionInEditor] = useState(false);
  const [cursorRule, setCursorRule] = useState<TemplateRule | null>(null);
  const rulesRef = useRef<TemplateRule[]>(rules);
  // Tracks the last block-level element the cursor was in — survives button clicks that steal focus
  const cursorElementRef = useRef<HTMLElement | null>(null);
  const [tableRowHeight, setTableRowHeight] = useState<number | ''>(30);
  const [tableColWidth, setTableColWidth] = useState<number | ''>(100);
  const [tableWidthPct, setTableWidthPct] = useState<number | ''>(100);
  const [barcodeDialog, setBarcodeDialog] = useState<{ content: string; width: number; height: number } | null>(null);
  const [selectedImage, setSelectedImage] = useState<ImageSelectState | null>(null);
  const [rulesTab, setRulesTab] = useState<'conditions' | 'loops'>('conditions');
  const ribbonTabRef = useRef(ribbonTab);
  useEffect(() => { ribbonTabRef.current = ribbonTab; }, [ribbonTab]);
  useEffect(() => { rulesRef.current = rules; }, [rules]);

  // ── Row-repeat hover handle ───────────────────────────────────────────────
  const [rowHover, setRowHover] = useState<{ el: HTMLTableRowElement } | null>(null);
  const [rowRepeatDialog, setRowRepeatDialog] = useState<{
    el: HTMLTableRowElement;
    existingRule: TemplateRule | null;
    ruleName: string;
    arrayField: string;
    blockId: string;
  } | null>(null);
  const rowHoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (editorStep !== 3) { setRowHover(null); return; }
    const editor = editorRef.current;
    if (!editor) return;
    const over = (e: MouseEvent) => {
      if (rowHoverTimerRef.current) { clearTimeout(rowHoverTimerRef.current); rowHoverTimerRef.current = null; }
      const tr = (e.target as HTMLElement).closest('tr') as HTMLTableRowElement | null;
      if (tr && editor.contains(tr)) setRowHover({ el: tr });
    };
    const leave = () => { rowHoverTimerRef.current = setTimeout(() => setRowHover(null), 150); };
    editor.addEventListener('mouseover', over);
    editor.addEventListener('mouseleave', leave);
    return () => {
      editor.removeEventListener('mouseover', over);
      editor.removeEventListener('mouseleave', leave);
      if (rowHoverTimerRef.current) clearTimeout(rowHoverTimerRef.current);
    };
  }, [editorStep]);

  // Inject global CSS for rule-annotated elements once on mount
  useEffect(() => {
    const styleId = 'dih-rule-styles';
    if (!document.getElementById(styleId)) {
      const s = document.createElement('style');
      s.id = styleId;
      s.textContent = '[data-has-rule]{border-left:3px solid rgba(99,102,241,0.4)!important;padding-left:6px!important;}';
      document.head.appendChild(s);
    }
  }, []);

  // Persist the last-known table elements so Table-tab inputs can find them
  // even after focus moves away from the editor into the property inputs.
  const lastTableRef = useRef<HTMLTableElement | null>(null);
  const lastRowRef   = useRef<HTMLTableRowElement | null>(null);
  const lastCellRef  = useRef<HTMLTableCellElement | null>(null);

  // ── Load list data ────────────────────────────────────────────────────────
  const loadTemplates = useCallback(async () => {
    if (!token) return;
    setListLoading(true); setListError('');
    try {
      const r = await apiFetch('/v1/pdf-studio/templates', token);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? 'Failed to load templates');
      setTemplates(j.templates ?? []);
    } catch (e: any) {
      setListError(e.message);
    } finally {
      setListLoading(false);
    }
  }, [token]);

  const loadApiKeys = useCallback(async () => {
    if (!token) return;
    try {
      const r = await apiFetch('/v1/pdf-studio/templates/api-keys', token);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? 'Failed to load keys');
      setApiKeys(j.keys ?? []);
    } catch {}
  }, [token]);

  const loadProjects = useCallback(async () => {
    if (!token) return;
    setProjectsLoading(true); setProjectsError('');
    try {
      const r = await apiFetch('/v1/pdf-studio/templates/projects', token);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? 'Failed to load projects');
      setProjects(j.projects ?? []);
    } catch (e: any) { setProjectsError(e.message); }
    finally { setProjectsLoading(false); }
  }, [token]);

  const loadProjectDetail = useCallback(async (id: number) => {
    if (!token) return;
    const r = await apiFetch(`/v1/pdf-studio/templates/projects/${id}`, token);
    const j = await r.json();
    if (!r.ok) return;
    setOpenProject({ id: j.project.id, name: j.project.name, description: j.project.description, templates: j.templates ?? [], schema: j.schema ?? [] });
    setProjectSchema((j.schema ?? []).map((f: any) => ({ ...f, _key: uid() })));
    setProjectDetailTab('templates');
    if (j.project?.header_config) setProjectHeader(j.project.header_config);
    if (j.project?.footer_config) setProjectFooter(j.project.footer_config);
  }, [token]);

  useEffect(() => { loadTemplates(); }, [loadTemplates]);
  useEffect(() => { if (activeTab === 'apikeys' || activeTab === 'samplePayload') loadApiKeys(); }, [activeTab, loadApiKeys]);
  useEffect(() => { if (activeTab === 'projects' || activeTab === 'samplePayload') loadProjects(); }, [activeTab, loadProjects]);

  // ── Sample Payload: load project detail + template fields ─────────────────
  useEffect(() => {
    if (!spProjectId) { setSpDetail(null); setSpFieldMap({}); setSpSelectedIds(new Set()); setSpPayload(''); return; }
    setSpLoading(true); setSpError(''); setSpDetail(null); setSpFieldMap({}); setSpSelectedIds(new Set()); setSpPayload('');
    (async () => {
      try {
        const r = await apiFetch(`/v1/pdf-studio/templates/projects/${spProjectId}`, token!);
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ?? 'Failed to load project');
        const detail: ProjectDetail = j;
        setSpDetail(detail);
        setSpSelectedIds(new Set(detail.templates.map(t => t.id)));
        // Load fields for each template
        const fieldMap: Record<number, TemplateField[]> = {};
        await Promise.all(detail.templates.map(async t => {
          const tr = await apiFetch(`/v1/pdf-studio/templates/${t.id}`, token!);
          const tj = await tr.json();
          fieldMap[t.id] = tj.fields ?? [];
        }));
        setSpFieldMap(fieldMap);
      } catch (e: any) {
        setSpError(e.message);
      } finally {
        setSpLoading(false);
      }
    })();
  }, [spProjectId, token]);

  // ── PDF background preview: render pages to data-URLs for the Layout tab ──
  useEffect(() => {
    if (originalFormat !== 'pdf' || editorStep !== 3) { setPdfPreviewUrls([]); return; }
    const m = htmlContent.match(/<!--PDF_DATA:([A-Za-z0-9+/=\r\n]+)-->/);
    if (!m) { setPdfPreviewUrls([]); return; }
    const base64 = m[1].replace(/[\r\n]/g, '');
    let cancelled = false;
    (async () => {
      try {
        pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@5.4.624/build/pdf.worker.min.mjs';
        const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
        const doc = await (pdfjsLib as any).getDocument({ data: bytes }).promise;
        const urls: string[] = [];
        for (let i = 1; i <= doc.numPages; i++) {
          if (cancelled) break;
          const page = await doc.getPage(i);
          const viewport = page.getViewport({ scale: 1.5 });
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          const ctx = canvas.getContext('2d')!;
          await page.render({ canvasContext: ctx, viewport }).promise;
          urls.push(canvas.toDataURL('image/png'));
        }
        if (!cancelled) setPdfPreviewUrls(urls);
      } catch (e) {
        console.error('[PdfStudio] PDF preview render failed', e);
      }
    })();
    return () => { cancelled = true; };
  }, [originalFormat, htmlContent, editorStep]);

  // ── Sample Payload: generate JSON ─────────────────────────────────────────
  const spFieldDefault = (f: TemplateField): any => {
    if (f.default_value) return f.default_value;
    switch (f.field_type) {
      case 'number':  return 0;
      case 'date':    return '2025-01-01';
      case 'boolean': return true;
      case 'array':   return [];
      case 'object':  return {};
      default:        return `sample_${f.field_name}`;
    }
  };

  const generateSamplePayload = () => {
    if (!spDetail) return;
    const sharedFields = spDetail.schema ?? [];
    const sharedData: Record<string, any> = {};
    sharedFields.forEach(f => { sharedData[f.field_name] = spFieldDefault(f); });

    const sharedKeys = new Set(sharedFields.map(f => f.field_name));
    const templateEntries = spDetail.templates
      .filter(t => spSelectedIds.has(t.id))
      .map(t => {
        const fields = (spFieldMap[t.id] ?? []).filter(f => !sharedKeys.has(f.field_name));
        const data: Record<string, any> = {};
        fields.forEach(f => { data[f.field_name] = spFieldDefault(f); });
        return { id: t.id, data };
      });

    const payload: any = { templates: templateEntries };
    if (Object.keys(sharedData).length > 0) payload.shared_data = sharedData;
    // Include project-level header/footer config if enabled
    const spHdr = spDetail.project?.header_config as HFConfig | null | undefined;
    const spFtr = spDetail.project?.footer_config as HFConfig | null | undefined;
    if (spHdr?.enabled) payload.header_config = spHdr;
    if (spFtr?.enabled) payload.footer_config = spFtr;
    setSpPayload(JSON.stringify(payload, null, 2));
    setSpDebugResult(null);
    setSpDebugError('');
  };

  const buildSpCurl = () => {
    const keyVal = spApiKeyId
      ? (apiKeys.find(k => k.id === spApiKeyId)?.key_prefix ?? 'YOUR_API_KEY') + '...'
      : 'YOUR_API_KEY';
    return `curl -X POST '${window.location.origin}/v1/pdf-render' \\
  -H 'Authorization: Bearer ${keyVal}' \\
  -H 'Content-Type: application/json' \\
  -d '${spPayload.replace(/'/g, "\\'")}' \\
  --output composed.pdf`;
  };

  const openInFetchDoc = async () => {
    if (!spPayload) return;
    setSpOpeningFetchDoc(true);
    try {
      let bearerToken = 'YOUR_API_KEY';
      if (spApiKeyId) {
        try {
          const r = await apiFetch(`/v1/pdf-studio/templates/api-keys/${spApiKeyId}/reveal`, token!);
          const j = await r.json();
          if (r.ok && j.raw_key) bearerToken = j.raw_key;
          else bearerToken = (apiKeys.find(k => k.id === spApiKeyId)?.key_prefix ?? 'YOUR_API_KEY') + '...';
        } catch { /* keep placeholder */ }
      }
      onOpenFetchDoc({
        url: `${window.location.origin}/v1/pdf-render`,
        bearerToken,
        jsonBody: spPayload,
      });
    } finally {
      setSpOpeningFetchDoc(false);
    }
  };

  const testPayloadDebug = async () => {
    if (!spPayload) return;
    setSpDebugLoading(true);
    setSpDebugResult(null);
    setSpDebugError('');
    try {
      if (!spApiKeyId) { setSpDebugError('Select an API key to validate the payload.'); return; }
      const revealR = await apiFetch(`/v1/pdf-studio/templates/api-keys/${spApiKeyId}/reveal`, token!);
      const revealJ = await revealR.json();
      if (!revealR.ok || !revealJ.raw_key) {
        setSpDebugError(revealJ.error ?? 'Could not reveal API key. If it was created before encrypted storage was added, delete it and create a new one.');
        return;
      }
      const r = await fetch(`/v1/pdf-render?debug=1`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${revealJ.raw_key}` },
        body: spPayload,
      });
      const j = await r.json();
      setSpDebugResult({ status: r.status, body: j });
    } catch (e: any) {
      setSpDebugError(e.message ?? 'Request failed');
    } finally {
      setSpDebugLoading(false);
    }
  };

  // ── Open template for editing ─────────────────────────────────────────────
  const openEditor = async (tpl?: Template) => {
    setSaveError(''); setUploadError(''); setPreviewHtml(''); setPreviewError('');
    // Reset project schema and H/F state
    setEditorProjectId(null); setEditorProjectName(''); setEditorProjectSchema([]);
    setProjectHeader(DEFAULT_HEADER); setProjectFooter(DEFAULT_FOOTER);
    setTplHeaderOverride(null); setTplFooterOverride(null);
    setHfScope('project'); setActiveEditorZone('content');
    if (tpl) {
      setEditingId(tpl.id);
      setTplName(tpl.name);
      setTplDescription(tpl.description ?? '');
      setTplPageSize((tpl.page_size as any) ?? 'A4');
      setTplMarginMm(tpl.margin_mm ?? 20);
      setOriginalFormat(tpl.original_format ?? 'docx');
      // Load full template with fields + rules
      const r = await apiFetch(`/v1/pdf-studio/templates/${tpl.id}`, token!);
      const j = await r.json();
      setHtmlContent(j.template?.html_content ?? tpl.html_content ?? '');
      setFields((j.fields ?? []).map((f: any) => ({ ...f, _key: uid() })));
      setRules((j.rules ?? []).map((r: any) => ({
        _key: uid(),
        block_id: r.block_id,
        rule_name: r.rule_name ?? '',
        rule_type: r.rule_type,
        rule_config: typeof r.rule_config === 'string' ? JSON.parse(r.rule_config) : (r.rule_config ?? {}),
      })));
      // If template belongs to a project, load that project's schema + H/F
      const firstProject = tpl.projects?.[0];
      if (firstProject) {
        try {
          const pr = await apiFetch(`/v1/pdf-studio/templates/projects/${firstProject.id}`, token!);
          const pj = await pr.json();
          if (pr.ok) {
            if (pj.schema?.length) {
              setEditorProjectId(firstProject.id);
              setEditorProjectName(firstProject.name);
              setEditorProjectSchema((pj.schema ?? []).map((f: any) => ({ ...f, _key: uid() })));
            }
            if (pj.project?.header_config) setProjectHeader(pj.project.header_config);
            if (pj.project?.footer_config) setProjectFooter(pj.project.footer_config);
          }
        } catch {}
      }
      // Load template-level H/F overrides (from the fetch already done above)
      if (j.template?.header_override) setTplHeaderOverride(j.template.header_override);
      if (j.template?.footer_override) setTplFooterOverride(j.template.footer_override);
      setEditorStep(3);
    } else {
      setEditingId(null);
      setTplName('');
      setTplDescription('');
      setTplPageSize('A4');
      setTplMarginMm(20);
      setHtmlContent('');
      setOriginalFormat('docx');
      setFields([]);
      setRules([]);
      setEditorStep(1);
    }
    setEditing(true);
  };

  // Keep editor div in sync when htmlContent changes programmatically.
  // Compare badge-free versions so normal typing (which preserves badges in the DOM
  // but stores badge-free HTML in state) never triggers a spurious overwrite.
  useEffect(() => {
    if (editorRef.current && editorStep === 3) {
      const domBadgeFree = htmlWithoutBadges(editorRef.current);
      if (domBadgeFree !== htmlContent) {
        editorRef.current.innerHTML = htmlContent;
        // badges are re-injected by the [rules, editorStep, htmlContent] effect below
      }
    }
  }, [htmlContent, editorStep]);

  const captureEditorHtml = () => {
    if (editorRef.current) setHtmlContent(htmlWithoutBadges(editorRef.current));
  };

  // ── Upload DOCX/HTML/PDF ──────────────────────────────────────────────────
  const handleUpload = async (file: File) => {
    setUploading(true); setUploadError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const r = await apiFetch('/v1/pdf-studio/templates/upload', token!, { method: 'POST', body: fd });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? 'Upload failed');
      if (j.originalFormat === 'pdf' && j.pdf) {
        // Embed PDF base64 in html_content using comment markers (same format as PdfOverlayEditor)
        setHtmlContent(`<!--PDF_DATA:${j.pdf}-->\n<!--PDF_PAGES:${j.pageCount ?? 1}-->\n`);
        setOriginalFormat('pdf');
      } else {
        setHtmlContent(j.html ?? '');
        setOriginalFormat(j.originalFormat ?? 'docx');
        // Auto-populate fields from detected placeholders
        const detected: string[] = j.placeholders ?? [];
        if (detected.length && fields.length === 0) {
          setFields(detected.map(p => ({
            _key: uid(), field_name: p, field_type: 'string',
            is_required: false, default_value: '', description: '', parent_field: '',
          })));
        }
      }
      setEditorStep(2);
    } catch (e: any) {
      setUploadError(e.message);
    } finally {
      setUploading(false);
    }
  };

  // ── Save template ─────────────────────────────────────────────────────────
  const handleSave = async () => {
    captureEditorHtml();
    if (!tplName.trim()) { setSaveError('Template name is required'); return; }
    setSaving(true); setSaveError('');
    try {
      const body = {
        name: tplName.trim(),
        description: tplDescription,
        html_content: editorRef.current ? htmlWithoutBadges(editorRef.current) : htmlContent,
        original_format: originalFormat,
        page_size: tplPageSize,
        margin_mm: tplMarginMm,
        fields: fields.map(({ _key, ...f }) => f),
        rules: rules.map(({ _key, ...r }) => r),
        header_override: hfScope === 'template' ? (tplHeaderOverride ?? null) : undefined,
        footer_override: hfScope === 'template' ? (tplFooterOverride ?? null) : undefined,
      };
      const path = editingId
        ? `/v1/pdf-studio/templates/${editingId}`
        : '/v1/pdf-studio/templates';
      const r = await apiFetch(path, token!, {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? 'Save failed');
      const newId = j.template?.id ?? null;
      if (!editingId) {
        setEditingId(newId);
        // If created from within a project, link it
        if (newId && creatingInProjectId) {
          await apiFetch(`/v1/pdf-studio/templates/projects/${creatingInProjectId}/templates`, token!, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ template_id: newId }),
          });
          setCreatingInProjectId(null);
          await loadProjects();
        }
      }
      await loadTemplates();
      // Persist project-level H/F when scope is 'project' and we know the project
      if (hfScope === 'project' && editorProjectId) {
        await apiFetch(`/v1/pdf-studio/templates/projects/${editorProjectId}`, token!, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ header_config: projectHeader, footer_config: projectFooter }),
        });
      }
    } catch (e: any) {
      setSaveError(e.message);
    } finally {
      setSaving(false);
    }
  };

  // ── Preview ───────────────────────────────────────────────────────────────
  const handlePreview = async () => {
    captureEditorHtml();
    setPreviewing(true); setPreviewError(''); setPreviewHtml('');
    try {
      const sample = buildSampleJson(fields);
      const r = await apiFetch('/v1/pdf-studio/templates/preview', token!, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          html_content: editorRef.current ? htmlWithoutBadges(editorRef.current) : htmlContent,
          rules: rules.map(({ _key, ...r }) => r),
          sample_data: sample,
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? 'Preview failed');
      setPreviewHtml(j.html ?? '');
      setEditorStep(5);
    } catch (e: any) {
      setPreviewError(e.message);
    } finally {
      setPreviewing(false);
    }
  };

  // ── Duplicate template ────────────────────────────────────────────────────
  const handleDuplicate = async (tpl: Template) => {
    const r = await apiFetch(`/v1/pdf-studio/templates/${tpl.id}/duplicate`, token!, { method: 'POST' });
    if (!r.ok) return;
    await loadTemplates();
  };

  // ── Delete template ───────────────────────────────────────────────────────
  const handleDelete = async (id: number) => {
    await apiFetch(`/v1/pdf-studio/templates/${id}`, token!, { method: 'DELETE' });
    setConfirmDeleteId(null);
    await loadTemplates();
  };

  // ── FetchDoc shortcut ─────────────────────────────────────────────────────
  const handleFetchDoc = async (tpl: Template) => {
    // Get the full template to build sample JSON
    const r = await apiFetch(`/v1/pdf-studio/templates/${tpl.id}`, token!);
    const j = await r.json();
    const tplFields: TemplateField[] = (j.fields ?? []).map((f: any) => ({ ...f, _key: uid() }));
    const sample = buildSampleJson(tplFields);
    const renderUrl = `${window.location.origin}/v1/pdf-render/${tpl.id}`;
    onOpenFetchDoc({
      url: renderUrl,
      bearerToken: '',
      jsonBody: JSON.stringify({ data: sample }, null, 2),
    });
  };

  // ── API key creation ──────────────────────────────────────────────────────
  const handleCreateKey = async () => {
    if (!newKeyName.trim()) return;
    setKeyCreating(true);
    try {
      const r = await apiFetch('/v1/pdf-studio/templates/api-keys', token!, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newKeyName.trim() }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? 'Failed to create key');
      setCreatedKey(j.key?.raw_key ?? null);
      setNewKeyName('');
      await loadApiKeys();
    } catch {}
    finally { setKeyCreating(false); }
  };

  const handleRevokeKey = async (id: number) => {
    await apiFetch(`/v1/pdf-studio/templates/api-keys/${id}`, token!, { method: 'DELETE' });
    setConfirmRevokeId(null);
    setRevealedKeys(prev => { const n = { ...prev }; delete n[id]; return n; });
    await loadApiKeys();
  };

  const handleRevealKey = async (id: number) => {
    if (revealedKeys[id]) { setRevealedKeys(prev => { const n = { ...prev }; delete n[id]; return n; }); return; }
    setRevealingId(id);
    try {
      const r = await apiFetch(`/v1/pdf-studio/templates/api-keys/${id}/reveal`, token!);
      const j = await r.json();
      if (r.ok && j.raw_key) setRevealedKeys(prev => ({ ...prev, [id]: j.raw_key }));
    } finally { setRevealingId(null); }
  };

  // ── Project handlers ──────────────────────────────────────────────────────
  const handleCreateProject = async () => {
    if (!newProjectName.trim()) return;
    setCreatingProject(true);
    try {
      const r = await apiFetch('/v1/pdf-studio/templates/projects', token!, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newProjectName.trim(), description: newProjectDesc }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? 'Failed to create project');
      setNewProjectName(''); setNewProjectDesc(''); setShowNewProjectForm(false);
      await loadProjects();
    } catch {}
    finally { setCreatingProject(false); }
  };

  const handleDeleteProject = async (id: number) => {
    await apiFetch(`/v1/pdf-studio/templates/projects/${id}`, token!, { method: 'DELETE' });
    setConfirmDeleteProjectId(null);
    if (openProject?.id === id) setOpenProject(null);
    await loadProjects();
  };

  const handleAddTemplateToProject = async (templateId: number) => {
    if (!openProject) return;
    await apiFetch(`/v1/pdf-studio/templates/projects/${openProject.id}/templates`, token!, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ template_id: templateId }),
    });
    setShowAddExistingModal(false);
    await Promise.all([loadTemplates(), loadProjectDetail(openProject.id)]);
  };

  const handleRemoveTemplateFromProject = async (templateId: number) => {
    if (!openProject) return;
    await apiFetch(`/v1/pdf-studio/templates/projects/${openProject.id}/templates/${templateId}`, token!, { method: 'DELETE' });
    await loadProjectDetail(openProject.id);
  };

  const handleSaveProjectSchema = async () => {
    if (!openProject) return;
    setSavingProjectSchema(true);
    try {
      const r = await apiFetch(`/v1/pdf-studio/templates/projects/${openProject.id}`, token!, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: openProject.name, description: openProject.description, schema: projectSchema.map(({ _key, ...f }) => f) }),
      });
      if (r.ok) await loadProjectDetail(openProject.id);
    } catch {}
    finally { setSavingProjectSchema(false); }
  };

  // ── Cursor-in-table detection ─────────────────────────────────────────────
  const [cursorInTable, setCursorInTable] = useState(false);

  useEffect(() => {
    const checkCursor = () => {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || !editorRef.current) { setCursorInTable(false); return; }
      let node: Node | null = sel.getRangeAt(0).startContainer;
      let foundTable: HTMLTableElement | null = null;
      let foundRow: HTMLTableRowElement | null = null;
      let foundCell: HTMLTableCellElement | null = null;
      let n = node;
      while (n && n !== editorRef.current) {
        const tag = (n as Element).tagName;
        if ((tag === 'TD' || tag === 'TH') && !foundCell) foundCell = n as HTMLTableCellElement;
        if (tag === 'TR' && !foundRow) foundRow = n as HTMLTableRowElement;
        if (tag === 'TABLE') { foundTable = n as HTMLTableElement; break; }
        n = n.parentNode;
      }
      if (foundTable) {
        lastTableRef.current = foundTable;
        lastRowRef.current   = foundRow;
        lastCellRef.current  = foundCell;
        setCursorInTable(true);
      } else {
        setCursorInTable(false);
      }
    };
    document.addEventListener('selectionchange', checkCursor);
    return () => document.removeEventListener('selectionchange', checkCursor);
  }, []);

  // Auto-switch ribbon to Table tab when cursor enters a table, back when it leaves
  // Keep tab sticky while user interacts with Table tab inputs (ribbonTabRef stays 'table')
  useEffect(() => {
    if (cursorInTable) {
      setRibbonTab('table');
    } else if (ribbonTabRef.current !== 'table') {
      setRibbonTab(prev => prev === 'table' ? 'formatting' : prev);
    }
    // Don't switch away when ribbonTab is already 'table' — user may be typing in a prop input
  }, [cursorInTable]);

  const getActiveTable = (): HTMLTableElement | null => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && editorRef.current) {
      let node: Node | null = sel.getRangeAt(0).startContainer;
      while (node && node !== editorRef.current) {
        if ((node as Element).tagName === 'TABLE') return node as HTMLTableElement;
        node = node.parentNode;
      }
    }
    return lastTableRef.current;
  };

  const getActiveCell = (): HTMLTableCellElement | null => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && editorRef.current) {
      let node: Node | null = sel.getRangeAt(0).startContainer;
      while (node && node !== editorRef.current) {
        const tag = (node as Element).tagName;
        if (tag === 'TD' || tag === 'TH') return node as HTMLTableCellElement;
        node = node.parentNode;
      }
    }
    return lastCellRef.current;
  };

  const getActiveRow = (): HTMLTableRowElement | null => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && editorRef.current) {
      let node: Node | null = sel.getRangeAt(0).startContainer;
      while (node && node !== editorRef.current) {
        if ((node as Element).tagName === 'TR') return node as HTMLTableRowElement;
        node = node.parentNode;
      }
    }
    return lastRowRef.current;
  };

  // ── Table commands ────────────────────────────────────────────────────────
  const insertTable = () => {
    const cell = 'style="border:1px solid #000000;padding:4px 8px;min-width:60px"';
    const row = `<tr><td ${cell}>&nbsp;</td><td ${cell}>&nbsp;</td><td ${cell}>&nbsp;</td></tr>`;
    const tableHtml = `<table style="border-collapse:collapse;width:100%"><tbody>${row}${row}${row}</tbody></table><p><br></p>`;
    editorRef.current?.focus();
    document.execCommand('insertHTML', false, tableHtml);
    if (editorRef.current) setHtmlContent(editorRef.current.innerHTML);
  };

  const addTableRow = () => {
    const tr = getActiveRow();
    if (!tr) return;
    const newRow = tr.cloneNode(true) as HTMLTableRowElement;
    newRow.querySelectorAll('td,th').forEach(c => { c.innerHTML = '&nbsp;'; });
    tr.parentNode?.insertBefore(newRow, tr.nextSibling);
    if (editorRef.current) setHtmlContent(htmlWithoutBadges(editorRef.current));
  };

  const addTableRowAbove = () => {
    const tr = getActiveRow();
    if (!tr) return;
    const newRow = tr.cloneNode(true) as HTMLTableRowElement;
    newRow.querySelectorAll('td,th').forEach(c => { c.innerHTML = '&nbsp;'; });
    tr.parentNode?.insertBefore(newRow, tr);
    if (editorRef.current) setHtmlContent(htmlWithoutBadges(editorRef.current));
  };

  const removeTableRow = () => {
    const tr = getActiveRow();
    if (!tr) return;
    const table = getActiveTable();
    if (table && table.rows.length <= 1) return;
    tr.remove();
    if (editorRef.current) setHtmlContent(htmlWithoutBadges(editorRef.current));
  };

  const addTableColumn = () => {
    const table = getActiveTable();
    const td = getActiveCell();
    if (!table || !td) return;
    const colIdx = td.cellIndex;
    Array.from(table.rows).forEach(row => {
      const newCell = row.cells[0]?.cloneNode(false) as HTMLTableCellElement ?? document.createElement('td');
      newCell.innerHTML = '&nbsp;';
      if (row.cells[colIdx + 1]) row.insertBefore(newCell, row.cells[colIdx + 1]);
      else row.appendChild(newCell);
    });
    if (editorRef.current) setHtmlContent(htmlWithoutBadges(editorRef.current));
  };

  const addTableColumnLeft = () => {
    const table = getActiveTable();
    const td = getActiveCell();
    if (!table || !td) return;
    const colIdx = td.cellIndex;
    Array.from(table.rows).forEach(row => {
      const newCell = row.cells[0]?.cloneNode(false) as HTMLTableCellElement ?? document.createElement('td');
      newCell.innerHTML = '&nbsp;';
      if (row.cells[colIdx]) row.insertBefore(newCell, row.cells[colIdx]);
      else row.appendChild(newCell);
    });
    if (editorRef.current) setHtmlContent(htmlWithoutBadges(editorRef.current));
  };

  const removeTableColumn = () => {
    const table = getActiveTable();
    const td = getActiveCell();
    if (!table || !td) return;
    if (table.rows[0] && table.rows[0].cells.length <= 1) return;
    const colIdx = td.cellIndex;
    Array.from(table.rows).forEach(row => { if (row.cells[colIdx]) row.deleteCell(colIdx); });
    if (editorRef.current) setHtmlContent(htmlWithoutBadges(editorRef.current));
  };

  const deleteTable = () => {
    const table = getActiveTable();
    if (!table) return;
    table.remove();
    if (editorRef.current) setHtmlContent(htmlWithoutBadges(editorRef.current));
  };

  const applyRowHeight = (px: number) => {
    const tr = getActiveRow();
    if (!tr || !editorRef.current) return;
    tr.style.height = `${px}px`;
    setHtmlContent(htmlWithoutBadges(editorRef.current));
  };

  const applyColWidth = (px: number) => {
    const table = getActiveTable();
    const td = getActiveCell();
    if (!table || !td || !editorRef.current) return;
    const colIdx = td.cellIndex;
    Array.from(table.rows).forEach(row => {
      const cell = row.cells[colIdx] as HTMLTableCellElement | undefined;
      if (cell) cell.style.width = `${px}px`;
    });
    setHtmlContent(htmlWithoutBadges(editorRef.current));
  };

  const applyTableWidth = (pct: number) => {
    const table = getActiveTable();
    if (!table || !editorRef.current) return;
    table.style.width = `${pct}%`;
    setHtmlContent(htmlWithoutBadges(editorRef.current));
  };

  // ── Insert placeholder into the active editor zone ────────────────────────
  const insertPlaceholder = (fieldName: string, displayLabel?: string) => {
    const targetRef = activeEditorZone === 'header' ? headerEditorRef
      : activeEditorZone === 'footer' ? footerEditorRef
      : editorRef;
    if (!targetRef.current) return;
    targetRef.current.focus();
    const isSys = fieldName.startsWith('__sys_');
    const label = displayLabel ?? `{{${fieldName}}}`;
    const style = isSys
      ? 'background:#fef3c7;color:#92400e;border:1px solid #f59e0b;border-radius:3px;padding:0 4px;font-size:.85em;user-select:none'
      : 'background:#dbeafe;color:#1e40af;border-radius:3px;padding:0 4px;font-size:.85em;user-select:none';
    const chip = `<span data-placeholder="${fieldName}" class="pdf-placeholder" contenteditable="false" style="${style}">${label}</span>&nbsp;`;
    document.execCommand('insertHTML', false, chip);
    if (activeEditorZone === 'header') {
      updateHeader({ htmlContent: headerEditorRef.current!.innerHTML });
    } else if (activeEditorZone === 'footer') {
      updateFooter({ htmlContent: footerEditorRef.current!.innerHTML });
    } else if (editorRef.current) {
      setHtmlContent(htmlWithoutBadges(editorRef.current));
    }
  };

  // ── Toolbar command ───────────────────────────────────────────────────────
  const execCmd = (cmd: string, value?: string) => {
    editorRef.current?.focus();
    document.execCommand(cmd, false, value);
    if (editorRef.current) setHtmlContent(htmlWithoutBadges(editorRef.current));
  };

  // ── Inject inline rule icons into editor DOM ─────────────────────────────
  const injectBadgesIntoEditor = useCallback((currentRules: TemplateRule[]) => {
    if (!editorRef.current) return;
    // Clear stale badges and left-border accents
    editorRef.current.querySelectorAll('[data-rule-badge]').forEach(el => el.remove());
    editorRef.current.querySelectorAll('[data-has-rule]').forEach(el => el.removeAttribute('data-has-rule'));

    currentRules.forEach((rule, idx) => {
      if (!rule.block_id) return;
      const target = editorRef.current!.querySelector(`[data-block-id="${rule.block_id}"]`) as HTMLElement | null;
      if (!target) return;

      // Right-edge icon: ⚡ for condition, ↺ for loop
      const badge = document.createElement('span');
      badge.setAttribute('data-rule-badge', rule._key ?? String(idx));
      badge.setAttribute('contenteditable', 'false');
      badge.textContent = rule.rule_type === 'condition' ? '⚡' : '↺';
      badge.title = rule.rule_name ? `${rule.rule_name}: ${ruleLabel(rule)}` : ruleLabel(rule);
      badge.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;background:rgba(99,102,241,0.15);color:#4f46e5;border-radius:3px;font-size:10px;cursor:pointer;user-select:none;margin-left:4px;vertical-align:middle;line-height:1;flex-shrink:0;';

      const tag = target.tagName.toLowerCase();
      if (['td', 'th'].includes(tag)) {
        target.appendChild(badge);
      } else if (tag === 'tr') {
        const cells = target.querySelectorAll('td, th');
        const lastCell = cells.length ? cells[cells.length - 1] as HTMLElement : null;
        if (lastCell) lastCell.appendChild(badge);
        else target.insertAdjacentElement('afterend', badge);
      } else if (['p','h1','h2','h3','h4','h5','h6','li','div','blockquote'].includes(tag)) {
        target.appendChild(badge);
      } else {
        target.insertAdjacentElement('afterend', badge);
      }

      // Left border accent to signal the element has a rule
      target.setAttribute('data-has-rule', 'true');
    });
  }, []);

  // Re-inject badges whenever rules change OR when the Layout step becomes active
  useEffect(() => {
    if (editorStep !== 3) return;
    const raf = requestAnimationFrame(() => injectBadgesIntoEditor(rules));
    return () => cancelAnimationFrame(raf);
  }, [rules, editorStep, htmlContent, injectBadgesIntoEditor]);

  // Track whether cursor/selection is inside the editor and detect any rule on the focused element
  useEffect(() => {
    const checkSel = () => {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || !editorRef.current) {
        setSelectionInEditor(false);
        setCursorRule(null);
        return;
      }
      const range = sel.getRangeAt(0);
      const inEditor = editorRef.current.contains(range.commonAncestorContainer);
      setSelectionInEditor(inEditor);
      if (!inEditor) { setCursorRule(null); return; }
      // Walk up from cursor: track the innermost block element, and check for a rule
      let node: Node | null = range.startContainer;
      let found: TemplateRule | null = null;
      let trackedEl: HTMLElement | null = null;
      while (node && node !== editorRef.current) {
        if (node.nodeType === 1) {
          const el = node as HTMLElement;
          const tag = el.tagName.toLowerCase();
          // Track the innermost block-level element (for addRuleToSelected to use after focus moves)
          if (!trackedEl && ['p','h1','h2','h3','h4','h5','h6','li','td','th','tr','div','blockquote','table'].includes(tag)) {
            trackedEl = el;
          }
          const blockId = el.getAttribute('data-block-id');
          if (blockId) {
            found = rulesRef.current.find(r => r.block_id === blockId) ?? null;
            break;
          }
        }
        node = node.parentNode;
      }
      if (trackedEl) cursorElementRef.current = trackedEl;
      setCursorRule(found);
    };
    document.addEventListener('selectionchange', checkSel);
    return () => document.removeEventListener('selectionchange', checkSel);
  }, []);

  // ── Rule handlers (shared by Layout ribbon tab and Step 4 screen) ─────────
  const addRuleToSelected = () => {
    if (!editorRef.current) return;
    // Try live selection first (works when editor still has focus)
    const sel = window.getSelection();
    let targetEl: HTMLElement | null = null;
    if (sel && sel.rangeCount > 0) {
      let node: Node | null = sel.getRangeAt(0).startContainer;
      while (node && node !== editorRef.current) {
        const el = node as HTMLElement;
        if (el.nodeType === 1) {
          const tag = (el.tagName ?? '').toLowerCase();
          if (['p','h1','h2','h3','h4','h5','h6','li','td','th','tr','div','blockquote','table'].includes(tag)) {
            targetEl = el; break;
          }
        }
        node = node.parentNode;
      }
    }
    // Fall back to last tracked cursor element (survives button-click focus stealing)
    if (!targetEl && cursorElementRef.current && editorRef.current.contains(cursorElementRef.current)) {
      targetEl = cursorElementRef.current;
    }
    if (!targetEl) targetEl = editorRef.current.firstElementChild as HTMLElement | null;
    if (!targetEl) return;
    let blockId = targetEl.getAttribute('data-block-id');
    if (!blockId) {
      blockId = uid();
      targetEl.setAttribute('data-block-id', blockId);
      setHtmlContent(htmlWithoutBadges(editorRef.current));
    }
    setRuleDialog({
      mode: 'add',
      blockId,
      rule: { _key: uid(), block_id: blockId, rule_type: 'condition', rule_config: { field: '', operator: 'equals', value: '' } },
    });
  };

  const handleRuleDialogConfirm = () => {
    if (!ruleDialog) return;
    const updatedRule = ruleDialog.rule;
    if (ruleDialog.mode === 'add') {
      const next = [...rulesRef.current, updatedRule];
      rulesRef.current = next;      // sync ref immediately so selectionchange sees new rule
      setRules(next);
    } else {
      const next = rulesRef.current.map(r => r._key === updatedRule._key ? updatedRule : r);
      rulesRef.current = next;
      setRules(next);
    }
    setCursorRule(updatedRule);       // show rule in Active Rule panel right away
    setRuleDialog(null);
    // badges re-inject via the [rules] useEffect
  };

  const handleDeleteRule = (key: string) => {
    const rule = rules.find(r => r._key === key);
    if (rule?.block_id && editorRef.current) {
      const others = rules.filter(r => r._key !== key && r.block_id === rule.block_id);
      if (others.length === 0) {
        const el = editorRef.current.querySelector(`[data-block-id="${rule.block_id}"]`) as HTMLElement | null;
        if (el) { el.removeAttribute('data-block-id'); setHtmlContent(htmlWithoutBadges(editorRef.current)); }
      }
    }
    setRules(prev => prev.filter(r => r._key !== key));
    if (badgePopup?.key === key) setBadgePopup(null);
  };

  // ── Review helpers ────────────────────────────────────────────────────────
  const handleSpellCheck = () => {
    const text = editorRef.current?.innerText?.trim() ?? '';
    if (!text) { setReviewResult('No text to check.'); return; }
    setReviewResult('Spell check coming soon.');
  };

  const handleSentiment = () => {
    const text = editorRef.current?.innerText?.trim() ?? '';
    if (!text) { setReviewResult('No text to analyze.'); return; }
    setReviewResult('Sentiment analysis coming soon.');
  };

  // ── Insert helpers ────────────────────────────────────────────────────────
  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !editorRef.current) return;
    const reader = new FileReader();
    reader.onload = ev => {
      const src = ev.target?.result as string;
      editorRef.current!.focus();
      document.execCommand('insertHTML', false,
        `<div style="text-align:center;margin:8px 0"><img src="${src}" alt="${file.name}" style="max-width:100%;height:auto;border-radius:4px" /></div><p><br></p>`);
      setHtmlContent(htmlWithoutBadges(editorRef.current!));
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleInsertBarcode = async () => {
    if (!barcodeDialog || !barcodeDialog.content.trim() || !editorRef.current) return;
    const { width, height, content } = barcodeDialog;
    setBarcodeDialog(null);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    try {
      // @ts-ignore — dynamic CDN import
      const QRCode = (await import('https://esm.sh/qrcode@1.5.4')).default;
      await QRCode.toCanvas(canvas, content, { width, margin: 2, color: { dark: '#000000', light: '#ffffff' } });
      const src = canvas.toDataURL('image/png');
      editorRef.current.focus();
      document.execCommand('insertHTML', false,
        `<div style="text-align:center;margin:8px 0"><img src="${src}" alt="QR: ${content}" width="${width}" height="${height}" style="display:inline-block" /></div><p><br></p>`);
      setHtmlContent(htmlWithoutBadges(editorRef.current));
    } catch {
      editorRef.current.focus();
      document.execCommand('insertHTML', false,
        `<div style="display:inline-flex;align-items:center;justify-content:center;width:${width}px;height:${height}px;border:2px dashed #94a3b8;background:#f8fafc;font-family:monospace;font-size:12px;color:#64748b;text-align:center;margin:8px auto;">QR: ${content}</div><p><br></p>`);
      setHtmlContent(htmlWithoutBadges(editorRef.current));
    }
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // RENDER — Editor view
  // ═══════════════════════════════════════════════════════════════════════════
  if (editing) {
    return (
      <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-900">

        {/* Header */}
        <div className="flex-shrink-0 border-b border-slate-200 dark:border-slate-700 px-6 py-3 flex items-center gap-4 shadow-sm" style={{ background: '#F2F2F2' }}>
          <button onClick={() => { setEditing(false); loadTemplates(); }}
            className="flex items-center gap-2 text-slate-500 hover:text-slate-800 dark:hover:text-white text-sm font-medium transition-colors">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
            Templates
          </button>
          <div className="h-5 w-px bg-slate-200 dark:bg-slate-600" />
          <input
            value={tplName}
            onChange={e => setTplName(e.target.value)}
            placeholder="Template name…"
            className="flex-1 text-lg font-semibold bg-transparent border-none outline-none text-slate-900 dark:text-white placeholder-slate-400"
          />
          <div className="flex items-center gap-2">
            <select value={tplPageSize} onChange={e => setTplPageSize(e.target.value as any)}
              className="px-2 py-1.5 text-xs border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-300 focus:outline-none focus:ring-1 focus:ring-indigo-500">
              <option value="A4">A4</option>
              <option value="Letter">Letter</option>
              <option value="Legal">Legal</option>
            </select>
            <div className="flex items-center gap-1">
              <input type="number" min={0} max={50} value={tplMarginMm} onChange={e => setTplMarginMm(Number(e.target.value))}
                className="w-14 px-2 py-1.5 text-xs border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-300 focus:outline-none focus:ring-1 focus:ring-indigo-500" />
              <span className="text-xs text-slate-400">mm</span>
            </div>
            <button onClick={handlePreview} disabled={previewing || !htmlContent}
              className="px-3 py-1.5 text-sm border border-slate-300 dark:border-slate-600 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors">
              {previewing ? 'Rendering…' : 'Preview'}
            </button>
            {editingId && (
              <button onClick={() => { const tpl = templates.find(t => t.id === editingId); if (tpl) handleFetchDoc(tpl); }}
                className="px-3 py-1.5 text-sm bg-green-600 hover:bg-green-700 text-white rounded-lg transition-colors font-medium">
                Fetch Doc
              </button>
            )}
            <button onClick={handleSave} disabled={saving}
              className="px-4 py-1.5 text-sm bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-50 transition-colors font-medium">
              {saving ? 'Saving…' : 'Save Template'}
            </button>
          </div>
        </div>

        {/* Step indicator + nav */}
        <div className="flex-shrink-0 bg-white dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 px-6 py-2 flex items-center justify-between">
          {/* Step pills */}
          <div className="flex items-center gap-0">
            {(['Upload', 'Schema', 'Layout', 'Rules', 'Preview'] as const).map((label, idx) => {
              const step = (idx + 1) as EditorStep;
              const isActive = editorStep === step;
              const isDone = editorStep > step;
              return (
                <React.Fragment key={step}>
                  {idx > 0 && <div className={`h-px w-8 ${isDone ? 'bg-indigo-500' : 'bg-slate-200 dark:bg-slate-600'}`} />}
                  <button
                    onClick={() => { if (step < 5 || previewHtml) { captureEditorHtml(); setEditorStep(step); } }}
                    className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                      isActive ? 'bg-indigo-600 text-white' :
                      isDone ? 'text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-900/20' :
                      'text-slate-400 hover:text-slate-600 dark:hover:text-slate-300'
                    }`}>
                    <span className={`w-4 h-4 rounded-full text-[10px] flex items-center justify-center ${
                      isActive ? 'bg-white text-indigo-600' :
                      isDone ? 'bg-indigo-100 dark:bg-indigo-900 text-indigo-600' :
                      'bg-slate-200 dark:bg-slate-600 text-slate-500'
                    }`}>{isDone ? '✓' : step}</span>
                    {label}
                  </button>
                </React.Fragment>
              );
            })}
          </div>

          {/* Nav buttons — right-aligned */}
          <div className="flex items-center gap-2 pl-4">
            {editorStep >= 2 && (
              <button
                onClick={() => {
                  if (editorStep === 3) captureEditorHtml();
                  setEditorStep((editorStep - 1) as EditorStep);
                }}
                className="px-3 py-1 text-xs border border-slate-300 dark:border-slate-600 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors">
                ← Back
              </button>
            )}
            {editorStep === 2 && (
              <button onClick={() => setEditorStep(3)}
                className="px-3 py-1 text-xs bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg transition-colors">
                Layout →
              </button>
            )}
            {editorStep === 3 && (
              <button onClick={() => { captureEditorHtml(); setEditorStep(4); }}
                className="px-3 py-1 text-xs bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg transition-colors">
                Rules →
              </button>
            )}
            {editorStep === 4 && (
              <>
                <button onClick={handleSave} disabled={saving}
                  className="px-3 py-1 text-xs bg-green-600 hover:bg-green-700 text-white rounded-lg disabled:opacity-50 transition-colors">
                  {saving ? 'Saving…' : 'Save'}
                </button>
                <button onClick={handlePreview} disabled={previewing}
                  className="px-3 py-1 text-xs bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-50 transition-colors">
                  {previewing ? 'Rendering…' : 'Preview →'}
                </button>
              </>
            )}
            {editorStep === 5 && (
              <button onClick={handlePreview} disabled={previewing}
                className="px-3 py-1 text-xs bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-50 transition-colors">
                {previewing ? '…' : 'Refresh'}
              </button>
            )}
          </div>
        </div>

        {saveError && (
          <div className="bg-red-50 dark:bg-red-900/20 border-b border-red-200 dark:border-red-700 px-6 py-2 text-sm text-red-700 dark:text-red-400">
            {saveError}
          </div>
        )}

        {/* Step content */}
        <div className="flex-1 flex overflow-hidden">

          {/* ── Step 1: Upload ── */}
          {editorStep === 1 && (
            <div className="flex-1 flex items-center justify-center p-10">
              <div className="max-w-lg w-full">
                <h2 className="text-xl font-semibold text-slate-900 dark:text-white mb-2">Upload template document</h2>
                <p className="text-sm text-slate-500 dark:text-slate-400 mb-6">Upload a Word (.docx), HTML (.html), or PDF (.pdf) file. Use <code>{'{{fieldName}}'}</code>, <code>{'[fieldName]'}</code> or <code>{'<fieldName>'}</code> as placeholders in DOCX/HTML. PDF becomes a locked background for field overlays.</p>
                <DropZone onFile={handleUpload} uploading={uploading} />
                {uploadError && <p className="mt-3 text-sm text-red-600 dark:text-red-400">{uploadError}</p>}
                <div className="mt-6 text-center">
                  <button onClick={() => { setHtmlContent('<p>Start typing your template here…</p>'); setEditorStep(2); }}
                    className="text-sm text-indigo-600 dark:text-indigo-400 hover:underline">
                    Or start with a blank template →
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ── Step 2: Schema ── */}
          {editorStep === 2 && (
            <div className="flex-1 overflow-y-auto p-6">
              <div className="max-w-[60%] mx-auto overflow-x-auto">

                {/* ── Project schema (read-only inherited fields) ── */}
                {editorProjectSchema.length > 0 ? (
                  <>
                    {/* Template-specific fields — TOP */}
                    <div className="flex items-center justify-between mb-3">
                      <p className="text-sm font-medium text-slate-700 dark:text-slate-300">Template-specific fields</p>
                      <div className="flex gap-2">
                        <button onClick={async () => {
                          if (!editingId) return;
                          const r = await apiFetch(`/v1/pdf-studio/templates/${editingId}/extract-schema`, token!, { method: 'POST' });
                          const j = await r.json();
                          const existing = new Set([...fields.map(f => f.field_name), ...editorProjectSchema.map(f => f.field_name)]);
                          const newFields = (j.placeholders ?? []).filter((p: string) => !existing.has(p)).map((p: string) => ({ _key: uid(), field_name: p, field_type: 'string' as const, is_required: false, default_value: '', description: '', parent_field: '' }));
                          if (newFields.length) setFields(f => [...f, ...newFields]);
                        }} disabled={!editingId}
                          className="flex items-center gap-1.5 px-3 py-1.5 text-sm border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors disabled:opacity-40">
                          ↻ Re-scan
                        </button>
                        <button onClick={() => setFields(f => [...f, { _key: uid(), field_name: '', field_type: 'string', is_required: false, default_value: '', description: '', parent_field: '' }])}
                          className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg transition-colors">
                          + Add field
                        </button>
                      </div>
                    </div>

                    {fields.length === 0 ? (
                      <div className="text-center py-10 text-slate-400 text-sm border border-dashed border-slate-200 dark:border-slate-700 rounded-xl mb-8">
                        No template-specific fields. Add one or click Re-scan to detect placeholders.
                      </div>
                    ) : (
                      <>
                        <div className="flex gap-2 px-2 pb-1 text-xs font-medium text-slate-400 uppercase tracking-wide">
                          <span className="w-36 flex-shrink-0">Name</span>
                          <span className="w-24 flex-shrink-0">Type</span>
                          <span className="w-28 flex-shrink-0">Default</span>
                          <span className="flex-1 min-w-[120px]">XPath</span>
                          <span className="whitespace-nowrap">Req</span>
                          <span className="whitespace-nowrap">Array?</span>
                          <span className="w-4" />
                        </div>
                        <div className="space-y-1 mb-8">
                          {fields.map((f, idx) => (
                            <FieldRow key={f._key} field={f} allFields={fields}
                              onChange={updated => setFields(prev => prev.map((x, i) => i === idx ? updated : x))}
                              onRemove={() => setFields(prev => prev.filter((_, i) => i !== idx))}
                            />
                          ))}
                        </div>
                      </>
                    )}

                    {/* Project schema banner */}
                    <div className="flex items-center gap-3 mb-4 bg-purple-50 dark:bg-purple-900/20 border border-purple-200 dark:border-purple-700 rounded-xl px-4 py-3">
                      <svg className="w-5 h-5 text-purple-500 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
                      </svg>
                      <div>
                        <p className="text-sm font-medium text-purple-800 dark:text-purple-200">Schema inherited from project <strong>{editorProjectName}</strong></p>
                        <p className="text-xs text-purple-600 dark:text-purple-400 mt-0.5">{editorProjectSchema.length} shared field{editorProjectSchema.length !== 1 ? 's' : ''} — read-only.</p>
                      </div>
                    </div>

                    {/* Read-only project fields */}
                    <div className="mb-8">
                      <div className="hidden md:flex gap-2 px-3 pb-1 text-xs font-medium text-slate-400 uppercase tracking-wide">
                        <span className="flex-1 min-w-[120px]">Name</span>
                        <span className="w-28">Type</span>
                        <span className="w-16 text-center">Array?</span>
                        <span className="w-20 text-center">Required</span>
                        <span className="flex-1">XPath</span>
                      </div>
                      <div className="space-y-1">
                        {editorProjectSchema.map(f => (
                          <div key={f._key} className="flex items-center gap-2 px-3 py-2 rounded-lg bg-purple-50/60 dark:bg-purple-900/10 border border-purple-100 dark:border-purple-800/40 text-sm">
                            <span className="flex-1 min-w-[120px] font-mono text-slate-700 dark:text-slate-300">{f.field_name}</span>
                            <span className="w-28 text-xs text-slate-500 dark:text-slate-400">{f.field_type}{f.is_array ? '[]' : ''}</span>
                            <span className="w-16 text-center text-xs text-slate-400">{f.is_array ? '✓' : '—'}</span>
                            <span className="w-20 text-center text-xs text-slate-400">{f.is_required ? '✓' : '—'}</span>
                            <span className="flex-1 text-xs font-mono text-indigo-500 dark:text-indigo-400 truncate">{`/${f.field_name}${f.is_array ? '[]' : ''}`}</span>
                            <span className="text-xs text-purple-500 italic flex-none">project</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    {/* No project — full schema editor with XSD import */}
                    <div className="flex items-center justify-between mb-6">
                      <div>
                        <h2 className="text-xl font-semibold text-slate-900 dark:text-white">Field schema</h2>
                        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Define the data fields this template accepts. Import from XSD or add manually.</p>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap">
                        {/* XSD upload */}
                        <label className={`flex items-center gap-1.5 px-3 py-1.5 text-sm border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 rounded-lg cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors ${editorXsdUploading ? 'opacity-50 pointer-events-none' : ''}`}>
                          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                          </svg>
                          {editorXsdUploading ? 'Parsing…' : 'Import XSD'}
                          <input type="file" accept=".xsd,.xml" className="hidden" disabled={editorXsdUploading} onChange={async e => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            setEditorXsdUploading(true);
                            try {
                              const text = await file.text();
                              const parsed = parseXsd(text);
                              if (parsed.length === 0) return;
                              const existing = new Set(fields.map(f => f.field_name));
                              const toAdd = parsed.filter(f => !existing.has(f.field_name)).map(f => ({
                                ...f, parent_field: '',
                              }));
                              setFields(s => [...s, ...toAdd]);
                            } finally {
                              setEditorXsdUploading(false);
                              e.target.value = '';
                            }
                          }} />
                        </label>
                        <button onClick={async () => {
                          if (!editingId) return;
                          const r = await apiFetch(`/v1/pdf-studio/templates/${editingId}/extract-schema`, token!, { method: 'POST' });
                          const j = await r.json();
                          const existing = new Set(fields.map(f => f.field_name));
                          const newFields = (j.placeholders ?? []).filter((p: string) => !existing.has(p)).map((p: string) => ({ _key: uid(), field_name: p, field_type: 'string' as const, is_required: false, default_value: '', description: '', parent_field: '' }));
                          if (newFields.length) setFields(f => [...f, ...newFields]);
                        }} disabled={!editingId} title={editingId ? undefined : 'Save template first to re-scan'}
                          className="flex items-center gap-1.5 px-3 py-1.5 text-sm border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors disabled:opacity-40">
                          ↻ Re-scan
                        </button>
                        <button onClick={() => setFields(f => [...f, { _key: uid(), field_name: '', field_type: 'string', is_required: false, default_value: '', description: '', parent_field: '' }])}
                          className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg transition-colors">
                          + Add field
                        </button>
                      </div>
                    </div>

                    {fields.length === 0 && (
                      <div className="text-center py-16 text-slate-400">No fields yet. Import an XSD, add a field, or click Re-scan after saving the template.</div>
                    )}

                    {/* Column header */}
                    <div className="flex gap-2 px-2 pb-1 text-xs font-medium text-slate-400 uppercase tracking-wide">
                      <span className="w-36 flex-shrink-0">Name</span>
                      <span className="w-24 flex-shrink-0">Type</span>
                      <span className="w-28 flex-shrink-0">Default</span>
                      <span className="flex-1 min-w-[120px]">XPath</span>
                      <span className="whitespace-nowrap">Req</span>
                      <span className="whitespace-nowrap">Array?</span>
                      <span className="w-4" />
                    </div>

                    <div className="space-y-1">
                      {fields.map((f, idx) => (
                        <FieldRow key={f._key} field={f} allFields={fields}
                          onChange={updated => setFields(prev => prev.map((x, i) => i === idx ? updated : x))}
                          onRemove={() => setFields(prev => prev.filter((_, i) => i !== idx))}
                        />
                      ))}
                    </div>
                  </>
                )}

              </div>
            </div>
          )}

          {/* ── Step 3: Layout ── */}
          {editorStep === 3 && (
            <div className="flex-1 flex overflow-hidden">
              {/* Editor area */}
              <div className="flex-1 flex flex-col overflow-hidden">
                {originalFormat === 'pdf' && (
                  <div className="flex-shrink-0 flex items-center gap-2 px-4 py-2 bg-blue-50 dark:bg-blue-900/20 border-b border-blue-200 dark:border-blue-800 text-xs text-blue-700 dark:text-blue-300">
                    <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                    PDF background loaded — the original PDF will be used as the background when generating documents. Use field chips to add dynamic content overlaid on the PDF.
                  </div>
                )}
                {/* Tabbed Ribbon */}
                <div className="flex-shrink-0 bg-white dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">
                  {/* Tab labels */}
                  <div className="flex items-center border-b border-slate-100 dark:border-slate-700 px-3">
                    {(['formatting', 'insert', 'review'] as const).map(tab => (
                      <button key={tab} onClick={() => setRibbonTab(tab)}
                        className={`px-4 py-2 text-xs font-medium border-b-2 transition-colors -mb-px ${
                          ribbonTab === tab
                            ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                            : 'border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
                        }`}>
                        {tab === 'formatting' ? 'Formatting' : tab === 'insert' ? 'Insert' : 'Review'}
                      </button>
                    ))}
                    {cursorInTable && (
                      <button onClick={() => setRibbonTab('table')}
                        className={`px-4 py-2 text-xs font-medium border-b-2 transition-colors -mb-px ${
                          ribbonTab === 'table'
                            ? 'border-teal-600 text-teal-600 dark:text-teal-400'
                            : 'border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
                        }`}>
                        ⊞ Table
                      </button>
                    )}
                  </div>

                  {/* Formatting tab */}
                  {ribbonTab === 'formatting' && (
                    <div className="px-3 py-1.5 flex flex-wrap items-center gap-1">
                      <ToolbarBtn onClick={() => execCmd('bold')} title="Bold"><strong>B</strong></ToolbarBtn>
                      <ToolbarBtn onClick={() => execCmd('italic')} title="Italic"><em>I</em></ToolbarBtn>
                      <ToolbarBtn onClick={() => execCmd('underline')} title="Underline"><u>U</u></ToolbarBtn>
                      <div className="w-px h-5 bg-slate-200 dark:bg-slate-600 mx-1" />
                      <label className="flex items-center gap-1 cursor-pointer px-1.5 py-1 rounded hover:bg-slate-100 dark:hover:bg-slate-700" title="Font Color">
                        <svg className="w-4 h-4 text-slate-600" viewBox="0 0 16 16" fill="currentColor">
                          <text x="1" y="12" fontFamily="serif" fontSize="12" fontWeight="bold">A</text>
                          <rect x="1" y="13" width="10" height="2" fill={fontColor} rx="1"/>
                        </svg>
                        <input type="color" value={fontColor}
                          onChange={e => { setFontColor(e.target.value); editorRef.current?.focus(); document.execCommand('foreColor', false, e.target.value); if (editorRef.current) setHtmlContent(editorRef.current.innerHTML); }}
                          className="w-4 h-4 cursor-pointer border-0 p-0 opacity-0 absolute" />
                      </label>
                      <div className="w-px h-5 bg-slate-200 dark:bg-slate-600 mx-1" />
                      <ToolbarBtn onClick={() => execCmd('formatBlock', 'h1')} title="Heading 1">H1</ToolbarBtn>
                      <ToolbarBtn onClick={() => execCmd('formatBlock', 'h2')} title="Heading 2">H2</ToolbarBtn>
                      <ToolbarBtn onClick={() => execCmd('formatBlock', 'p')} title="Paragraph">¶</ToolbarBtn>
                      <div className="w-px h-5 bg-slate-200 dark:bg-slate-600 mx-1" />
                      <ToolbarBtn onClick={() => execCmd('insertUnorderedList')} title="Bullet list">• List</ToolbarBtn>
                      <ToolbarBtn onClick={() => execCmd('insertOrderedList')} title="Numbered list">1. List</ToolbarBtn>
                      <div className="w-px h-5 bg-slate-200 dark:bg-slate-600 mx-1" />
                      {/* SVG alignment icons */}
                      <ToolbarBtn onClick={() => execCmd('justifyLeft')} title="Align Left">
                        <svg className="w-4 h-4" viewBox="0 0 16 16" fill="currentColor">
                          <rect x="1" y="2" width="14" height="2" rx="1"/><rect x="1" y="6" width="10" height="2" rx="1"/>
                          <rect x="1" y="10" width="14" height="2" rx="1"/><rect x="1" y="14" width="8" height="2" rx="1"/>
                        </svg>
                      </ToolbarBtn>
                      <ToolbarBtn onClick={() => execCmd('justifyCenter')} title="Align Center">
                        <svg className="w-4 h-4" viewBox="0 0 16 16" fill="currentColor">
                          <rect x="1" y="2" width="14" height="2" rx="1"/><rect x="3" y="6" width="10" height="2" rx="1"/>
                          <rect x="1" y="10" width="14" height="2" rx="1"/><rect x="4" y="14" width="8" height="2" rx="1"/>
                        </svg>
                      </ToolbarBtn>
                      <ToolbarBtn onClick={() => execCmd('justifyRight')} title="Align Right">
                        <svg className="w-4 h-4" viewBox="0 0 16 16" fill="currentColor">
                          <rect x="1" y="2" width="14" height="2" rx="1"/><rect x="5" y="6" width="10" height="2" rx="1"/>
                          <rect x="1" y="10" width="14" height="2" rx="1"/><rect x="7" y="14" width="8" height="2" rx="1"/>
                        </svg>
                      </ToolbarBtn>
                      <ToolbarBtn onClick={() => execCmd('justifyFull')} title="Justify">
                        <svg className="w-4 h-4" viewBox="0 0 16 16" fill="currentColor">
                          <rect x="1" y="2" width="14" height="2" rx="1"/><rect x="1" y="6" width="14" height="2" rx="1"/>
                          <rect x="1" y="10" width="14" height="2" rx="1"/><rect x="1" y="14" width="10" height="2" rx="1"/>
                        </svg>
                      </ToolbarBtn>
                      <div className="w-px h-5 bg-slate-200 dark:bg-slate-600 mx-1" />
                      <ToolbarBtn onClick={() => execCmd('undo')} title="Undo">↩</ToolbarBtn>
                      <ToolbarBtn onClick={() => execCmd('redo')} title="Redo">↪</ToolbarBtn>
                      <div className="w-px h-5 bg-slate-200 dark:bg-slate-600 mx-1" />
                      <span className="text-[10px] text-slate-400 font-semibold uppercase tracking-wide px-1">Rulers</span>
                      <label className="flex items-center gap-1 px-1.5 py-1 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none hover:bg-slate-100 dark:hover:bg-slate-700 rounded" title="Toggle horizontal ruler">
                        <input type="checkbox" checked={showHorizontalRuler} onChange={e => setShowHorizontalRuler(e.target.checked)} className="accent-indigo-600 cursor-pointer" />
                        H
                      </label>
                      <label className="flex items-center gap-1 px-1.5 py-1 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none hover:bg-slate-100 dark:hover:bg-slate-700 rounded" title="Toggle vertical ruler">
                        <input type="checkbox" checked={showVerticalRuler} onChange={e => setShowVerticalRuler(e.target.checked)} className="accent-indigo-600 cursor-pointer" />
                        V
                      </label>
                      {cursorInTable && (
                        <>
                          <div className="w-px h-5 bg-slate-300 dark:bg-slate-500 mx-1" />
                          <span className="text-[10px] text-slate-400 font-medium px-1">Row:</span>
                          <ToolbarBtn onClick={addTableRow} title="Add row below">+Row</ToolbarBtn>
                          <ToolbarBtn onClick={removeTableRow} title="Remove current row">−Row</ToolbarBtn>
                          <span className="text-[10px] text-slate-400 font-medium px-1">Col:</span>
                          <ToolbarBtn onClick={addTableColumn} title="Add column after">+Col</ToolbarBtn>
                          <ToolbarBtn onClick={removeTableColumn} title="Remove current column">−Col</ToolbarBtn>
                          <ToolbarBtn onClick={deleteTable} title="Delete entire table" className="text-red-500 hover:text-red-700">✕ Table</ToolbarBtn>
                        </>
                      )}
                    </div>
                  )}

                  {/* Insert tab */}
                  {ribbonTab === 'insert' && (
                    <div className="px-3 py-1.5 flex flex-wrap items-center gap-1">
                      <ToolbarBtn onClick={insertTable} title="Insert 3×3 table">
                        <span className="flex items-center gap-1">
                          <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                            <rect x="1" y="1" width="14" height="14" rx="1"/><line x1="1" y1="5" x2="15" y2="5"/><line x1="1" y1="10" x2="15" y2="10"/><line x1="6" y1="1" x2="6" y2="15"/><line x1="11" y1="1" x2="11" y2="15"/>
                          </svg>
                          Table
                        </span>
                      </ToolbarBtn>
                      <ToolbarBtn onClick={() => imageInputRef.current?.click()} title="Upload image from file">
                        <span className="flex items-center gap-1">
                          <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                            <rect x="1" y="2" width="14" height="12" rx="1"/><circle cx="5.5" cy="6" r="1.5"/><path d="M1 12l4-4 3 3 2-2 5 5"/>
                          </svg>
                          Image
                        </span>
                      </ToolbarBtn>
                      <ToolbarBtn onClick={() => setBarcodeDialog({ content: '', width: 200, height: 200 })} title="Insert QR barcode">
                        <span className="flex items-center gap-1">
                          <svg className="w-4 h-4" viewBox="0 0 16 16" fill="currentColor">
                            <rect x="1" y="2" width="1.5" height="12"/><rect x="4" y="2" width="1" height="12"/><rect x="6.5" y="2" width="2" height="12"/><rect x="10" y="2" width="1" height="12"/><rect x="12.5" y="2" width="1.5" height="12"/>
                          </svg>
                          Barcode
                        </span>
                      </ToolbarBtn>
                      <div className="w-px h-5 bg-slate-200 dark:bg-slate-600 mx-1" />
                      {/* Scope toggle */}
                      <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-700 rounded-lg p-0.5">
                        <button onClick={() => setHfScope('project')}
                          className={`px-2 py-0.5 text-[10px] rounded font-medium transition-colors ${hfScope === 'project' ? 'bg-white dark:bg-slate-600 text-slate-800 dark:text-white shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
                          Project
                        </button>
                        <button onClick={() => setHfScope('template')}
                          className={`px-2 py-0.5 text-[10px] rounded font-medium transition-colors ${hfScope === 'template' ? 'bg-white dark:bg-slate-600 text-slate-800 dark:text-white shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
                          Template
                        </button>
                      </div>
                      <div className="w-px h-5 bg-slate-200 dark:bg-slate-600 mx-1" />
                      {/* Header section */}
                      <div className="flex items-center gap-1.5 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 rounded-lg px-2 py-1">
                        <label className="flex items-center gap-1 text-xs text-amber-800 dark:text-amber-300 cursor-pointer font-medium">
                          <input type="checkbox" checked={activeHeader.enabled} onChange={e => updateHeader({ enabled: e.target.checked })} className="accent-amber-600 cursor-pointer" />
                          Header
                        </label>
                        {activeHeader.enabled && (
                          <>
                            <input type="number" min={5} max={80} value={activeHeader.heightMm}
                              onChange={e => updateHeader({ heightMm: Number(e.target.value) })}
                              className="w-10 px-1 py-0.5 text-xs border border-amber-300 dark:border-amber-600 rounded bg-white dark:bg-slate-700 text-slate-700 dark:text-white focus:outline-none focus:ring-1 focus:ring-amber-500" />
                            <span className="text-[10px] text-amber-600 dark:text-amber-400">mm</span>
                            <label className="flex items-center gap-1 text-[10px] text-amber-700 dark:text-amber-300 cursor-pointer whitespace-nowrap">
                              <input type="checkbox" checked={activeHeader.repeatOnEachPage} onChange={e => updateHeader({ repeatOnEachPage: e.target.checked })} className="accent-amber-600 cursor-pointer" />
                              Repeat
                            </label>
                          </>
                        )}
                      </div>
                      {/* Footer section */}
                      <div className="flex items-center gap-1.5 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 rounded-lg px-2 py-1">
                        <label className="flex items-center gap-1 text-xs text-amber-800 dark:text-amber-300 cursor-pointer font-medium">
                          <input type="checkbox" checked={activeFooter.enabled} onChange={e => updateFooter({ enabled: e.target.checked })} className="accent-amber-600 cursor-pointer" />
                          Footer
                        </label>
                        {activeFooter.enabled && (
                          <>
                            <input type="number" min={5} max={80} value={activeFooter.heightMm}
                              onChange={e => updateFooter({ heightMm: Number(e.target.value) })}
                              className="w-10 px-1 py-0.5 text-xs border border-amber-300 dark:border-amber-600 rounded bg-white dark:bg-slate-700 text-slate-700 dark:text-white focus:outline-none focus:ring-1 focus:ring-amber-500" />
                            <span className="text-[10px] text-amber-600 dark:text-amber-400">mm</span>
                            <label className="flex items-center gap-1 text-[10px] text-amber-700 dark:text-amber-300 cursor-pointer whitespace-nowrap">
                              <input type="checkbox" checked={activeFooter.repeatOnEachPage} onChange={e => updateFooter({ repeatOnEachPage: e.target.checked })} className="accent-amber-600 cursor-pointer" />
                              Repeat
                            </label>
                          </>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Review tab */}
                  {ribbonTab === 'review' && (
                    <div className="px-3 py-1.5 flex flex-wrap items-center gap-2">
                      <ToolbarBtn onClick={handleSpellCheck} title="Check Spelling">
                        <span className="flex items-center gap-1">
                          <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                            <path d="M2 12l4-8 4 8"/><path d="M4 8h4"/><path d="M11 10a2 2 0 100 4 2 2 0 000-4z"/><path d="M13 9V6"/>
                          </svg>
                          Spell Check
                        </span>
                      </ToolbarBtn>
                      <ToolbarBtn onClick={handleSentiment} title="Analyze Sentiment">
                        <span className="flex items-center gap-1">
                          <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                            <circle cx="8" cy="8" r="6"/><path d="M5.5 9.5s.5 2 2.5 2 2.5-2 2.5-2"/><circle cx="6" cy="7" r=".5" fill="currentColor"/><circle cx="10" cy="7" r=".5" fill="currentColor"/>
                          </svg>
                          Sentiment
                        </span>
                      </ToolbarBtn>
                      {reviewResult && (
                        <span className="text-xs text-slate-600 dark:text-slate-400 ml-2 italic">{reviewResult}</span>
                      )}
                    </div>
                  )}

                  {/* Table tab — shown only when cursor is inside a table */}
                  {ribbonTab === 'table' && (
                    <div className="px-3 py-1.5 flex flex-wrap items-center gap-3 min-h-[36px]">
                      {/* Rows */}
                      <div className="flex items-center gap-1">
                        <span className="text-[10px] text-slate-400 font-semibold uppercase tracking-wide mr-0.5">Rows</span>
                        <ToolbarBtn onClick={addTableRowAbove} title="Add row above">↑ Row</ToolbarBtn>
                        <ToolbarBtn onClick={addTableRow} title="Add row below">↓ Row</ToolbarBtn>
                        <ToolbarBtn onClick={removeTableRow} title="Delete current row">
                          <span className="text-red-500">✕ Row</span>
                        </ToolbarBtn>
                      </div>
                      <div className="w-px h-5 bg-slate-200 dark:bg-slate-600" />
                      {/* Columns */}
                      <div className="flex items-center gap-1">
                        <span className="text-[10px] text-slate-400 font-semibold uppercase tracking-wide mr-0.5">Cols</span>
                        <ToolbarBtn onClick={addTableColumnLeft} title="Add column to the left">← Col</ToolbarBtn>
                        <ToolbarBtn onClick={addTableColumn} title="Add column to the right">→ Col</ToolbarBtn>
                        <ToolbarBtn onClick={removeTableColumn} title="Delete current column">
                          <span className="text-red-500">✕ Col</span>
                        </ToolbarBtn>
                      </div>
                      <div className="w-px h-5 bg-slate-200 dark:bg-slate-600" />
                      {/* Properties */}
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[10px] text-slate-400 font-semibold uppercase tracking-wide">Props</span>
                        <label className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300">
                          Row H:
                          <input type="number" min={10} max={500} value={tableRowHeight}
                            onChange={e => { const v = e.target.value === '' ? '' : Number(e.target.value); setTableRowHeight(v); if (typeof v === 'number' && v > 0) applyRowHeight(v); }}
                            className="w-14 px-1.5 py-0.5 text-xs border border-slate-300 dark:border-slate-600 rounded bg-white dark:bg-slate-700 focus:outline-none focus:ring-1 focus:ring-teal-500"
                          />
                          <span className="text-[10px] text-slate-400">px</span>
                        </label>
                        <label className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300">
                          Col W:
                          <input type="number" min={20} max={1000} value={tableColWidth}
                            onChange={e => { const v = e.target.value === '' ? '' : Number(e.target.value); setTableColWidth(v); if (typeof v === 'number' && v > 0) applyColWidth(v); }}
                            className="w-16 px-1.5 py-0.5 text-xs border border-slate-300 dark:border-slate-600 rounded bg-white dark:bg-slate-700 focus:outline-none focus:ring-1 focus:ring-teal-500"
                          />
                          <span className="text-[10px] text-slate-400">px</span>
                        </label>
                        <label className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300">
                          Table W:
                          <input type="number" min={10} max={100} value={tableWidthPct}
                            onChange={e => { const v = e.target.value === '' ? '' : Number(e.target.value); setTableWidthPct(v); if (typeof v === 'number' && v > 0) applyTableWidth(v); }}
                            className="w-14 px-1.5 py-0.5 text-xs border border-slate-300 dark:border-slate-600 rounded bg-white dark:bg-slate-700 focus:outline-none focus:ring-1 focus:ring-teal-500"
                          />
                          <span className="text-[10px] text-slate-400">%</span>
                        </label>
                      </div>
                      <div className="w-px h-5 bg-slate-200 dark:bg-slate-600" />
                      <ToolbarBtn onClick={deleteTable} title="Delete entire table">
                        <span className="text-red-500 font-medium">✕ Table</span>
                      </ToolbarBtn>
                      <div className="w-px h-5 bg-slate-200 dark:bg-slate-600" />
                      <button onClick={() => { setRibbonTab('formatting'); setCursorInTable(false); }}
                        className="px-2 py-0.5 text-[11px] text-teal-700 dark:text-teal-400 border border-teal-300 dark:border-teal-600 rounded hover:bg-teal-50 dark:hover:bg-teal-900/20 transition-colors font-medium"
                        title="Exit Table mode">
                        ✕ Done
                      </button>
                    </div>
                  )}
                </div>
                {/* Hidden file input for image upload */}
                <input type="file" accept="image/*" ref={imageInputRef} className="hidden" onChange={handleImageUpload} />
                {/* Page */}
                <div ref={editorScrollRef} className="flex-1 overflow-y-auto bg-slate-200 dark:bg-slate-700 relative">
                  {/* Horizontal ruler */}
                  {showHorizontalRuler && (
                    <div className="sticky top-0 z-10 ml-6 mr-6" style={{ marginLeft: showVerticalRuler ? 30 : 0 }}>
                      <svg width="800" height="20" className="max-w-full" style={{ display: 'block', margin: '0 auto', background: '#f1f5f9' }}>
                        {Array.from({ length: 211 }, (_, i) => i).map(mm => {
                          const x = (mm / 210) * 800;
                          const isMajor = mm % 10 === 0;
                          const isMid = mm % 5 === 0;
                          return (
                            <g key={mm}>
                              <line x1={x} y1={isMajor ? 0 : isMid ? 6 : 10} x2={x} y2={20} stroke="#94a3b8" strokeWidth={isMajor ? 1.5 : 0.75} />
                              {isMajor && mm > 0 && <text x={x + 2} y={13} fontSize={8} fill="#64748b">{mm}</text>}
                            </g>
                          );
                        })}
                      </svg>
                    </div>
                  )}
                  <div className="flex p-6 pt-2">
                  {/* Vertical ruler */}
                  {showVerticalRuler && (
                    <div className="flex-shrink-0 w-7 mt-0 self-stretch relative">
                      <svg width="28" height="100%" className="absolute inset-0" style={{ background: '#f1f5f9' }}>
                        {/* Zone bands */}
                        {effectiveHeader.enabled && (
                          <rect x={0} y={0} width={28} height={`${(effectiveHeader.heightMm / 297) * 100}%`} fill="rgba(251,191,36,0.15)" />
                        )}
                        {effectiveFooter.enabled && (
                          <rect x={0} y={`${((297 - effectiveFooter.heightMm) / 297) * 100}%`} width={28} height={`${(effectiveFooter.heightMm / 297) * 100}%`} fill="rgba(251,191,36,0.15)" />
                        )}
                        {Array.from({ length: 298 }, (_, i) => i).map(mm => {
                          const yPct = (mm / 297) * 100;
                          const isMajor = mm % 10 === 0;
                          const isMid = mm % 5 === 0;
                          return (
                            <g key={mm}>
                              <line x1={isMajor ? 0 : isMid ? 10 : 16} y1={`${yPct}%`} x2={28} y2={`${yPct}%`} stroke="#94a3b8" strokeWidth={isMajor ? 1.5 : 0.75} />
                              {isMajor && mm > 0 && <text x={1} y={`${yPct}%`} dy={3} fontSize={7} fill="#64748b">{mm}</text>}
                            </g>
                          );
                        })}
                      </svg>
                    </div>
                  )}
                  <div className="flex-1">
                  {/* Badge popup — shown when a rule badge is clicked */}
                  {badgePopup && (() => {
                    const ruleIdx = rules.findIndex(x => x._key === badgePopup.key);
                    const r = rules[ruleIdx];
                    if (!r) return null;
                    return (
                      <div
                        style={{ position: 'fixed', left: badgePopup.x, top: badgePopup.y, zIndex: 50 }}
                        className="bg-white dark:bg-slate-800 border border-indigo-200 dark:border-indigo-700 rounded-xl shadow-2xl p-3 w-64 text-left"
                      >
                        <div className="flex items-center justify-between mb-1.5">
                          <div className="flex items-center gap-1.5">
                            <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${r.rule_type === 'condition' ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300' : 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300'}`}>
                              {r.rule_type === 'condition' ? 'IF' : 'LOOP'}
                            </span>
                            <span className="text-xs font-semibold text-indigo-700 dark:text-indigo-300">{r.rule_name || `Rule ${ruleIdx + 1}`}</span>
                          </div>
                          <button onClick={() => setBadgePopup(null)} className="text-slate-400 hover:text-slate-600 text-xs leading-none">✕</button>
                        </div>
                        <p className="text-xs text-slate-700 dark:text-slate-300 leading-snug">{ruleLabel(r)}</p>
                        <div className="flex gap-3 mt-2 pt-2 border-t border-slate-100 dark:border-slate-700">
                          <button onClick={() => { setRuleDialog({ mode: 'edit', blockId: r.block_id, rule: { ...r, rule_config: { ...r.rule_config } } }); setBadgePopup(null); }}
                            className="text-[11px] text-indigo-600 hover:text-indigo-800 dark:hover:text-indigo-400 font-medium">Edit</button>
                          <button onClick={() => handleDeleteRule(badgePopup.key)}
                            className="text-[11px] text-red-500 hover:text-red-700 font-medium">Delete</button>
                        </div>
                      </div>
                    );
                  })()}
                  {/* Image resize toolbar — shown when an image is clicked */}
                  {selectedImage && (
                    <div style={{ position: 'fixed', left: selectedImage.x, top: selectedImage.y, zIndex: 50 }}
                      className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg shadow-xl p-2 flex items-center gap-2">
                      <span className="text-xs text-slate-500 font-medium">W</span>
                      <input type="number" min={20} max={2000} value={selectedImage.width}
                        onChange={e => {
                          const w = Number(e.target.value);
                          selectedImage.el.style.width = w + 'px';
                          selectedImage.el.removeAttribute('width');
                          setSelectedImage(s => s ? { ...s, width: w } : null);
                          if (editorRef.current) setHtmlContent(htmlWithoutBadges(editorRef.current));
                        }}
                        className="w-16 px-1.5 py-0.5 text-xs border border-slate-300 dark:border-slate-600 rounded bg-white dark:bg-slate-700 text-slate-800 dark:text-white focus:outline-none focus:ring-1 focus:ring-indigo-500" />
                      <span className="text-xs text-slate-500 font-medium">H</span>
                      <input type="number" min={20} max={2000} value={selectedImage.height}
                        onChange={e => {
                          const h = Number(e.target.value);
                          selectedImage.el.style.height = h + 'px';
                          selectedImage.el.removeAttribute('height');
                          setSelectedImage(s => s ? { ...s, height: h } : null);
                          if (editorRef.current) setHtmlContent(htmlWithoutBadges(editorRef.current));
                        }}
                        className="w-16 px-1.5 py-0.5 text-xs border border-slate-300 dark:border-slate-600 rounded bg-white dark:bg-slate-700 text-slate-800 dark:text-white focus:outline-none focus:ring-1 focus:ring-indigo-500" />
                      <button onClick={() => setSelectedImage(null)} className="text-slate-400 hover:text-slate-600 text-xs ml-1">✕</button>
                    </div>
                  )}
                  {/* Row-repeat hover handle — fixed button that appears at the right of a hovered <tr> */}
                  {rowHover && editorStep === 3 && !rowRepeatDialog && (() => {
                    const r = rowHover.el.getBoundingClientRect();
                    if (!r.width) return null;
                    return (
                      <div
                        style={{ position: 'fixed', left: r.right - 94, top: r.top + (r.height - 22) / 2, zIndex: 48, pointerEvents: 'auto' }}
                        onMouseEnter={() => { if (rowHoverTimerRef.current) { clearTimeout(rowHoverTimerRef.current); rowHoverTimerRef.current = null; } }}
                        onMouseLeave={() => { rowHoverTimerRef.current = setTimeout(() => setRowHover(null), 100); }}
                        onClick={() => {
                          const row = rowHover.el;
                          const bid = row.getAttribute('data-block-id') ?? '';
                          const existingRule = bid ? rulesRef.current.find(rx => rx.block_id === bid && rx.rule_type === 'loop') ?? null : null;
                          setRowRepeatDialog({ el: row, existingRule, ruleName: existingRule?.rule_name ?? '', arrayField: existingRule?.rule_config.arrayField ?? '', blockId: bid || uid() });
                          setRowHover(null);
                        }}
                        className="bg-teal-500 hover:bg-teal-600 text-white rounded px-1.5 py-0.5 text-[10px] font-semibold cursor-pointer shadow-md flex items-center gap-1 select-none transition-colors"
                        title="Set row as repeating">
                        ↺ Repeat row
                      </div>
                    );
                  })()}
                  <div className="max-w-[800px] mx-auto shadow-lg rounded overflow-hidden">
                    {/* Header zone */}
                    {effectiveHeader.enabled && (
                      <div
                        style={{ minHeight: `${effectiveHeader.heightMm * 3.78}px`, background: 'rgba(251,191,36,0.12)', borderBottom: '1px dashed #f59e0b', position: 'relative' }}
                        onClick={() => setActiveEditorZone('header')}
                      >
                        <div style={{ position: 'absolute', top: 2, left: 4, fontSize: 9, color: '#b45309', fontWeight: 600, userSelect: 'none', pointerEvents: 'none' }}>
                          HEADER {effectiveHeader.repeatOnEachPage ? '(every page)' : '(first page only)'}
                          {activeEditorZone === 'header' && <span style={{ marginLeft: 6, color: '#d97706' }}>● editing</span>}
                        </div>
                        <div
                          ref={headerEditorRef}
                          contentEditable
                          suppressContentEditableWarning
                          onFocus={() => setActiveEditorZone('header')}
                          onInput={() => { if (headerEditorRef.current) updateHeader({ htmlContent: headerEditorRef.current.innerHTML }); }}
                          className="outline-none px-6 pt-5 pb-2 text-slate-800 dark:text-slate-200"
                          style={{ fontFamily: 'Arial, sans-serif', fontSize: '11px', minHeight: `${effectiveHeader.heightMm * 3.78}px` }}
                          dangerouslySetInnerHTML={{ __html: effectiveHeader.htmlContent || '' }}
                        />
                      </div>
                    )}
                    {/* Content zone */}
                    <div className="bg-white dark:bg-slate-900 min-h-[1000px] p-12" onClick={() => setActiveEditorZone('content')}>
                    {originalFormat === 'pdf' ? (
                      pdfPreviewUrls.length > 0 ? (
                        <div className="flex flex-col gap-4">
                          {pdfPreviewUrls.map((url, i) => (
                            <img key={i} src={url} alt={`Page ${i + 1}`} className="w-full shadow-sm border border-slate-200 dark:border-slate-700" />
                          ))}
                        </div>
                      ) : (
                        <div className="flex items-center justify-center h-64 text-slate-400 dark:text-slate-500">
                          <div className="text-center">
                            <svg className="w-12 h-12 mx-auto mb-3 opacity-50" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                            </svg>
                            <p className="text-sm">Loading PDF preview…</p>
                          </div>
                        </div>
                      )
                    ) : (
                      <div
                        ref={editorRef}
                        contentEditable
                        suppressContentEditableWarning
                        onFocus={() => setActiveEditorZone('content')}
                        onInput={() => { if (editorRef.current) setHtmlContent(htmlWithoutBadges(editorRef.current)); }}
                        onClick={e => {
                          setActiveEditorZone('content');
                          const badge = (e.target as HTMLElement).closest('[data-rule-badge]') as HTMLElement | null;
                          if (badge) {
                            const rect = badge.getBoundingClientRect();
                            setBadgePopup({ x: rect.left, y: rect.bottom + 4, key: badge.getAttribute('data-rule-badge') ?? '' });
                            setSelectedImage(null);
                            return;
                          }
                          setBadgePopup(null);
                          const img = (e.target as HTMLElement).closest('img') as HTMLImageElement | null;
                          if (img) {
                            const rect = img.getBoundingClientRect();
                            setSelectedImage({ el: img, width: img.offsetWidth || img.naturalWidth, height: img.offsetHeight || img.naturalHeight, x: rect.left, y: rect.bottom + 6 });
                          } else {
                            setSelectedImage(null);
                          }
                        }}
                        className="outline-none min-h-[800px] text-slate-800 dark:text-slate-200 leading-relaxed [&_table]:border-collapse [&_table]:w-full [&_td]:border [&_td]:border-slate-300 [&_td]:p-1 [&_th]:border [&_th]:border-slate-300 [&_th]:p-1 [&_th]:bg-slate-50 dark:[&_td]:border-slate-600 dark:[&_th]:border-slate-600 dark:[&_th]:bg-slate-700"
                        style={{ fontFamily: 'Arial, sans-serif', fontSize: '14px' }}
                      />
                    )}
                    </div>
                    {/* Footer zone */}
                    {effectiveFooter.enabled && (
                      <div
                        style={{ minHeight: `${effectiveFooter.heightMm * 3.78}px`, background: 'rgba(251,191,36,0.12)', borderTop: '1px dashed #f59e0b', position: 'relative' }}
                        onClick={() => setActiveEditorZone('footer')}
                      >
                        <div style={{ position: 'absolute', top: 2, left: 4, fontSize: 9, color: '#b45309', fontWeight: 600, userSelect: 'none', pointerEvents: 'none' }}>
                          FOOTER {effectiveFooter.repeatOnEachPage ? '(every page)' : '(first page only)'}
                          {activeEditorZone === 'footer' && <span style={{ marginLeft: 6, color: '#d97706' }}>● editing</span>}
                        </div>
                        <div
                          ref={footerEditorRef}
                          contentEditable
                          suppressContentEditableWarning
                          onFocus={() => setActiveEditorZone('footer')}
                          onInput={() => { if (footerEditorRef.current) updateFooter({ htmlContent: footerEditorRef.current.innerHTML }); }}
                          className="outline-none px-6 pt-5 pb-2 text-slate-800 dark:text-slate-200"
                          style={{ fontFamily: 'Arial, sans-serif', fontSize: '11px', minHeight: `${effectiveFooter.heightMm * 3.78}px` }}
                          dangerouslySetInnerHTML={{ __html: effectiveFooter.htmlContent || '' }}
                        />
                      </div>
                    )}
                  </div>
                  </div>{/* end flex-1 (ruler content wrapper) */}
                  </div>{/* end flex (ruler row) */}
                </div>
              </div>
              {/* Right sidebar: active rule panel + fields */}
              <div className="flex flex-col gap-0 overflow-y-auto" style={{ minWidth: 220 }}>
                {/* Active Rule panel — shows rule for the focused element */}
                <div className="border-b border-slate-200 dark:border-slate-700">
                  <div className="px-3 py-2 flex items-center justify-between bg-slate-50 dark:bg-slate-800/60">
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Active Rule</span>
                    <div className="flex items-center gap-2">
                      {cursorRule && (
                        <button
                          onMouseDown={e => e.preventDefault()}
                          onClick={() => setRuleDialog({ mode: 'edit', blockId: cursorRule.block_id, rule: { ...cursorRule, rule_config: { ...cursorRule.rule_config } } })}
                          className="text-[10px] text-indigo-600 hover:text-indigo-800 dark:text-indigo-400 font-medium">
                          Edit
                        </button>
                      )}
                      <button
                        onMouseDown={e => e.preventDefault()}
                        onClick={addRuleToSelected}
                        disabled={!selectionInEditor}
                        className="text-[10px] px-1.5 py-0.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded transition-colors font-medium"
                        title={selectionInEditor ? 'Add rule to selected element' : 'Click an element in the editor first'}>
                        + Add Rule
                      </button>
                    </div>
                  </div>
                  <div className="px-3 py-2 min-h-[48px]">
                    {cursorRule ? (
                      <div className="text-xs space-y-1">
                        <div className="flex items-center gap-1.5">
                          <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold ${cursorRule.rule_type === 'condition' ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300' : 'bg-teal-100 text-teal-700 dark:bg-teal-900/40 dark:text-teal-300'}`}>
                            {cursorRule.rule_type === 'condition' ? '⚡ Condition' : '↺ Loop'}
                          </span>
                          {cursorRule.rule_name && <span className="font-medium text-slate-700 dark:text-slate-200 truncate">{cursorRule.rule_name}</span>}
                        </div>
                        {cursorRule.rule_type === 'condition' && (
                          <p className="text-slate-600 dark:text-slate-300 leading-snug">
                            <span className="font-medium">{cursorRule.rule_config.field ?? '—'}</span>
                            {' '}{cursorRule.rule_config.operator ?? ''}{' '}
                            <span className="font-medium">{cursorRule.rule_config.value ?? ''}</span>
                          </p>
                        )}
                        {cursorRule.rule_type === 'loop' && (
                          <p className="text-slate-600 dark:text-slate-300 leading-snug">
                            Loop over <span className="font-medium">{cursorRule.rule_config.arrayField ?? '—'}</span>
                          </p>
                        )}
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-400 dark:text-slate-500 italic leading-snug">
                        {selectionInEditor ? 'No rule on this element.' : 'Click an element in the editor.'}
                      </p>
                    )}
                  </div>
                </div>
                <FieldsPanel fields={fields} projectFields={editorProjectSchema} projectName={editorProjectName || undefined} onInsert={insertPlaceholder} />
              </div>
            </div>
          )}

          {/* ── Add Rule Dialog ── */}
          {/* ── Rule Dialog (Add / Edit) — shared by Layout ribbon and Step 4 ── */}
          {ruleDialog && (
            <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
              <div className="bg-white dark:bg-slate-800 rounded-xl shadow-2xl p-6 w-[480px] mx-4 max-h-[90vh] overflow-y-auto">
                <h3 className="text-base font-semibold text-slate-800 dark:text-white mb-1">
                  {ruleDialog.mode === 'add' ? 'Add Rule' : 'Edit Rule'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
                  Rules show/hide or repeat blocks in the rendered document.
                  {ruleDialog.blockId && <> Element: <code className="bg-slate-100 dark:bg-slate-700 px-1 rounded">{ruleDialog.blockId}</code></>}
                </p>

                {/* Rule type selector */}
                <div className="flex gap-2 mb-4">
                  <button
                    onClick={() => setRuleDialog(d => d ? { ...d, rule: { ...d.rule, rule_type: 'condition', rule_config: { field: d.rule.rule_config.field ?? '', operator: d.rule.rule_config.operator ?? 'equals', value: d.rule.rule_config.value ?? '' } } } : null)}
                    className={`flex-1 py-2 text-sm rounded-lg border transition-colors font-medium ${ruleDialog.rule.rule_type === 'condition' ? 'bg-blue-50 border-blue-400 text-blue-700 dark:bg-blue-900/40 dark:border-blue-500 dark:text-blue-300' : 'border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'}`}>
                    Condition (IF)
                  </button>
                  <button
                    onClick={() => setRuleDialog(d => d ? { ...d, rule: { ...d.rule, rule_type: 'loop', rule_config: { arrayField: d.rule.rule_config.arrayField ?? '' } } } : null)}
                    className={`flex-1 py-2 text-sm rounded-lg border transition-colors font-medium ${ruleDialog.rule.rule_type === 'loop' ? 'bg-purple-50 border-purple-400 text-purple-700 dark:bg-purple-900/40 dark:border-purple-500 dark:text-purple-300' : 'border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'}`}>
                    Loop (REPEAT)
                  </button>
                </div>

                {/* Rule name */}
                <div className="mb-3">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Rule name <span className="text-slate-400 font-normal">(displayed in the editor badge)</span></label>
                  <input value={ruleDialog.rule.rule_name ?? ''}
                    onChange={e => setRuleDialog(d => d ? { ...d, rule: { ...d.rule, rule_name: e.target.value } } : null)}
                    className="w-full text-sm border border-slate-300 dark:border-slate-600 rounded-lg px-3 py-2 dark:bg-slate-700 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    placeholder="e.g. Show if policy active" />
                </div>

                {/* Block ID */}
                <div className="mb-3">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Block ID <span className="text-slate-400 font-normal">(auto-assigned, links to <code className="bg-slate-100 dark:bg-slate-700 px-0.5 rounded">data-block-id</code> on the element)</span>
                  </label>
                  <input value={ruleDialog.rule.block_id} readOnly
                    className="w-full text-sm border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 bg-slate-50 dark:bg-slate-700/50 text-slate-400 dark:text-slate-500 font-mono cursor-default select-all" />
                </div>

                {/* Condition fields */}
                {ruleDialog.rule.rule_type === 'condition' && (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Field</label>
                      <input list="rule-field-datalist"
                        value={ruleDialog.rule.rule_config.field ?? ''}
                        onChange={e => setRuleDialog(d => d ? { ...d, rule: { ...d.rule, rule_config: { ...d.rule.rule_config, field: e.target.value } } } : null)}
                        className="w-full text-sm border border-slate-300 dark:border-slate-600 rounded-lg px-3 py-2 dark:bg-slate-700 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                        placeholder="e.g. policy_type" />
                      <datalist id="rule-field-datalist">
                        {[...new Set([
                          ...(fields ?? []).map(f => f.field_name),
                          ...(editorProjectSchema ?? []).map(f => f.field_name),
                        ].filter(Boolean))].map(name => (
                          <option key={name} value={name} />
                        ))}
                      </datalist>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Operator</label>
                      <select value={ruleDialog.rule.rule_config.operator ?? 'equals'}
                        onChange={e => setRuleDialog(d => d ? { ...d, rule: { ...d.rule, rule_config: { ...d.rule.rule_config, operator: e.target.value } } } : null)}
                        className="w-full text-sm border border-slate-300 dark:border-slate-600 rounded-lg px-3 py-2 dark:bg-slate-700 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500">
                        {OPERATORS.map(op => <option key={op} value={op}>{op}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Value</label>
                      <input value={ruleDialog.rule.rule_config.value ?? ''}
                        onChange={e => setRuleDialog(d => d ? { ...d, rule: { ...d.rule, rule_config: { ...d.rule.rule_config, value: e.target.value } } } : null)}
                        className="w-full text-sm border border-slate-300 dark:border-slate-600 rounded-lg px-3 py-2 dark:bg-slate-700 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                        placeholder="e.g. commercial" />
                    </div>
                  </div>
                )}

                {/* Loop field */}
                {ruleDialog.rule.rule_type === 'loop' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Array Field <span className="text-slate-400 font-normal">(fields with type array or marked as array)</span></label>
                    <select
                      value={ruleDialog.rule.rule_config.arrayField ?? ''}
                      onChange={e => setRuleDialog(d => d ? { ...d, rule: { ...d.rule, rule_config: { arrayField: e.target.value } } } : null)}
                      className="w-full text-sm border border-slate-300 dark:border-slate-600 rounded-lg px-3 py-2 dark:bg-slate-700 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500">
                      <option value="">— select array field —</option>
                      {[...fields, ...editorProjectSchema]
                        .filter(f => f.field_type === 'array' || f.is_array)
                        .map(f => <option key={f._key ?? f.field_name} value={f.field_name}>{f.field_name}{f.is_array ? '[]' : ''}</option>)}
                    </select>
                  </div>
                )}

                <div className="flex justify-end gap-2 mt-5">
                  <button onClick={() => setRuleDialog(null)}
                    className="px-4 py-2 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg transition-colors">Cancel</button>
                  <button onClick={handleRuleDialogConfirm} disabled={!ruleDialog.rule.block_id.trim()}
                    className="px-4 py-2 text-sm bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-50 transition-colors font-medium">
                    {ruleDialog.mode === 'add' ? 'Add Rule' : 'Update Rule'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ── Barcode (QR) Dialog ── */}
          {barcodeDialog && (
            <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
              <div className="bg-white dark:bg-slate-800 rounded-xl shadow-2xl p-6 w-96 mx-4">
                <h3 className="text-base font-semibold text-slate-800 dark:text-white mb-4">Insert Barcode (QR)</h3>
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Content</label>
                    <input value={barcodeDialog.content}
                      onChange={e => setBarcodeDialog(d => d ? { ...d, content: e.target.value } : null)}
                      placeholder="URL, text, or data…"
                      className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500" />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Width (px)</label>
                      <input type="number" min={50} max={600} value={barcodeDialog.width}
                        onChange={e => setBarcodeDialog(d => d ? { ...d, width: Number(e.target.value) } : null)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Height (px)</label>
                      <input type="number" min={50} max={600} value={barcodeDialog.height}
                        onChange={e => setBarcodeDialog(d => d ? { ...d, height: Number(e.target.value) } : null)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500" />
                    </div>
                  </div>
                </div>
                <div className="flex justify-end gap-3 mt-5">
                  <button onClick={() => setBarcodeDialog(null)}
                    className="px-4 py-2 text-sm text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white transition-colors">Cancel</button>
                  <button onClick={handleInsertBarcode} disabled={!barcodeDialog.content.trim()}
                    className="px-4 py-2 text-sm bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white rounded-lg font-medium transition-colors">Insert Barcode</button>
                </div>
              </div>
            </div>
          )}

          {/* ── Row Repeat Dialog ── */}
          {rowRepeatDialog && (
            <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
              <div className="bg-white dark:bg-slate-800 rounded-xl shadow-2xl p-6 w-[480px] mx-4">
                <h3 className="text-base font-semibold text-slate-800 dark:text-white mb-1">
                  {rowRepeatDialog.existingRule ? 'Edit Repeating Row' : 'Make Repeating Row'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
                  This row will repeat once per item in the chosen array. Variables like{' '}
                  <code className="bg-slate-100 dark:bg-slate-700 px-1 rounded font-mono">{'{{fieldName}}'}</code>{' '}
                  placed in cells automatically resolve to that item's value.
                </p>
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Rule name</label>
                    <input
                      autoFocus
                      value={rowRepeatDialog.ruleName}
                      onChange={e => setRowRepeatDialog(d => d ? { ...d, ruleName: e.target.value } : null)}
                      placeholder="e.g. Repeat line items"
                      className="w-full text-sm border border-slate-300 dark:border-slate-600 rounded-lg px-3 py-2 dark:bg-slate-700 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Array field <span className="text-slate-400 font-normal">(row repeats once per item)</span>
                    </label>
                    <select
                      value={rowRepeatDialog.arrayField}
                      onChange={e => setRowRepeatDialog(d => d ? { ...d, arrayField: e.target.value } : null)}
                      className="w-full text-sm border border-slate-300 dark:border-slate-600 rounded-lg px-3 py-2 dark:bg-slate-700 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500">
                      <option value="">— select array field —</option>
                      {[...fields, ...editorProjectSchema]
                        .filter(f => f.field_type === 'array' || f.is_array)
                        .map(f => <option key={f._key ?? f.field_name} value={f.field_name}>{f.field_name}{f.is_array ? '[]' : ''}</option>)}
                    </select>
                  </div>
                </div>
                <div className="flex justify-between items-center mt-5">
                  <div>
                    {rowRepeatDialog.existingRule && (
                      <button
                        onClick={() => {
                          rowRepeatDialog.el.removeAttribute('data-block-id');
                          const removedId = rowRepeatDialog.existingRule!.block_id;
                          setRules(r => r.filter(x => x.block_id !== removedId));
                          if (editorRef.current) setHtmlContent(htmlWithoutBadges(editorRef.current));
                          setRowRepeatDialog(null);
                        }}
                        className="px-3 py-2 text-sm text-red-500 hover:text-red-700 dark:text-red-400 font-medium transition-colors">
                        Remove repeat
                      </button>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => setRowRepeatDialog(null)}
                      className="px-4 py-2 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg transition-colors">Cancel</button>
                    <button
                      onClick={() => {
                        if (!rowRepeatDialog.arrayField) return;
                        const { el, blockId, ruleName, arrayField, existingRule } = rowRepeatDialog;
                        el.setAttribute('data-block-id', blockId);
                        if (existingRule) {
                          setRules(r => r.map(x => x.block_id === existingRule.block_id
                            ? { ...x, block_id: blockId, rule_name: ruleName, rule_config: { arrayField } }
                            : x));
                        } else {
                          setRules(r => [...r, { _key: uid(), block_id: blockId, rule_name: ruleName, rule_type: 'loop', rule_config: { arrayField } }]);
                        }
                        if (editorRef.current) setHtmlContent(htmlWithoutBadges(editorRef.current));
                        setRowRepeatDialog(null);
                      }}
                      disabled={!rowRepeatDialog.arrayField}
                      className="px-4 py-2 text-sm bg-teal-600 hover:bg-teal-700 text-white rounded-lg disabled:opacity-50 transition-colors font-medium">
                      {rowRepeatDialog.existingRule ? 'Update' : 'Make Repeating'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ── Step 4: Rules ── */}
          {editorStep === 4 && (
            <div className="flex-1 overflow-y-auto p-6">
              <div className="max-w-[800px] mx-auto">
                <div className="flex items-center justify-between mb-5">
                  <div>
                    <h2 className="text-xl font-semibold text-slate-900 dark:text-white">Rules</h2>
                    <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Rules show/hide blocks (conditions) or repeat them (loops) based on data fields.</p>
                  </div>
                  <button
                    onClick={() => {
                      if (rulesTab === 'conditions') {
                        setRules(r => [...r, { _key: uid(), block_id: '', rule_name: '', rule_type: 'condition', rule_config: { field: '', operator: 'equals', value: '' } }]);
                      } else {
                        setRules(r => [...r, { _key: uid(), block_id: '', rule_name: '', rule_type: 'loop', rule_config: { arrayField: '' } }]);
                      }
                    }}
                    className={`flex items-center gap-1.5 px-3 py-1.5 text-sm text-white rounded-lg transition-colors ${rulesTab === 'conditions' ? 'bg-blue-600 hover:bg-blue-700' : 'bg-purple-600 hover:bg-purple-700'}`}>
                    + {rulesTab === 'conditions' ? 'Add Condition' : 'Add Loop'}
                  </button>
                </div>

                {/* Tabs */}
                <div className="flex border-b border-slate-200 dark:border-slate-700 mb-4">
                  {(['conditions', 'loops'] as const).map(tab => {
                    const count = rules.filter(r => (tab === 'conditions' ? r.rule_type === 'condition' : r.rule_type === 'loop')).length;
                    return (
                      <button key={tab} onClick={() => setRulesTab(tab)}
                        className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${rulesTab === tab ? (tab === 'conditions' ? 'border-blue-500 text-blue-600 dark:text-blue-400' : 'border-purple-500 text-purple-600 dark:text-purple-400') : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-300'}`}>
                        {tab === 'conditions' ? 'Conditions' : 'Loops'}
                        {count > 0 && <span className={`ml-1.5 text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${rulesTab === tab ? (tab === 'conditions' ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300' : 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300') : 'bg-slate-100 dark:bg-slate-700 text-slate-500'}`}>{count}</span>}
                      </button>
                    );
                  })}
                </div>

                {/* Rule rows */}
                {(() => {
                  const filtered = rules.filter(r => rulesTab === 'conditions' ? r.rule_type === 'condition' : r.rule_type === 'loop');
                  if (filtered.length === 0) {
                    return <div className="text-center py-16 text-slate-400 text-sm border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">{rulesTab === 'conditions' ? 'No conditions yet.' : 'No loops yet.'} Add one with the button above.</div>;
                  }
                  return (
                    <div className="space-y-2">
                      {filtered.map(rule => {
                        const globalIdx = rules.findIndex(r => r._key === rule._key);
                        return (
                          <RuleRow key={rule._key} rule={rule} fields={fields} projectFields={editorProjectSchema}
                            onChange={updated => setRules(prev => prev.map((x, i) => i === globalIdx ? updated : x))}
                            onRemove={() => setRules(prev => prev.filter((_, i) => i !== globalIdx))}
                          />
                        );
                      })}
                    </div>
                  );
                })()}

                {previewError && <p className="mt-6 text-sm text-red-600 dark:text-red-400">{previewError}</p>}
              </div>
            </div>
          )}

          {/* ── Step 5: Preview ── */}
          {editorStep === 5 && (
            <div className="flex-1 flex flex-col overflow-hidden">
              <div className="flex-shrink-0 bg-white dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 px-6 py-2 flex items-center gap-3">
                <span className="text-sm font-medium text-slate-700 dark:text-slate-300">HTML Preview</span>
                <span className="text-xs text-slate-400">(rendered with sample data)</span>
              </div>
              <iframe
                srcDoc={previewHtml}
                sandbox="allow-same-origin"
                className="flex-1 bg-white"
                title="Template preview"
              />
            </div>
          )}
        </div>
      </div>
    );
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // RENDER — List view
  // ═══════════════════════════════════════════════════════════════════════════
  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-900">
      {/* Header */}
      <div className="flex-shrink-0 bg-white dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 px-6 py-4 flex items-center gap-4 shadow-sm">
        <button onClick={onBack} className="flex items-center gap-2 text-slate-500 hover:text-slate-800 dark:hover:text-white text-sm font-medium transition-colors">
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
          Back
        </button>
        <div className="h-5 w-px bg-slate-200 dark:bg-slate-600" />
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-white">DocuComp — PDF Template Studio</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">Build reusable PDF templates, define fields and rules, then render via REST API.</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex-shrink-0 bg-white dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 px-6 flex gap-6">
        {(['projects', 'templates', 'apikeys', 'samplePayload'] as ActiveTab[]).map(tab => (
          <button key={tab} onClick={() => setActiveTab(tab)}
            className={`py-3 text-sm font-medium border-b-2 transition-colors ${activeTab === tab ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400' : 'border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'}`}>
            {tab === 'projects' ? 'Projects' : tab === 'templates' ? 'Templates' : tab === 'apikeys' ? 'API Keys' : 'Sample Payload'}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-6">

        {/* ── Projects tab ── */}
        {activeTab === 'projects' && (
          <div className="max-w-[60%] mx-auto">
            {/* Project detail view */}
            {openProject ? (
              <div>
                {/* Back + header */}
                <div className="flex items-center gap-3 mb-6">
                  <button onClick={() => setOpenProject(null)} className="text-sm text-slate-500 hover:text-slate-800 dark:hover:text-white flex items-center gap-1 transition-colors">
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" /></svg>
                    All Projects
                  </button>
                  <span className="text-slate-300 dark:text-slate-600">/</span>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">{openProject.name}</h2>
                </div>

                {/* Sub-tabs */}
                <div className="flex border-b border-slate-200 dark:border-slate-700 mb-6">
                  {(['templates', 'schema'] as const).map(t => (
                    <button key={t} onClick={() => setProjectDetailTab(t)}
                      className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${projectDetailTab === t ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400' : 'border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'}`}>
                      {t === 'templates' ? 'Templates' : 'Schema'}
                    </button>
                  ))}
                </div>

                {/* Templates tab */}
                {projectDetailTab === 'templates' && (
                  <div>
                    <div className="flex items-center justify-between mb-4">
                      <p className="text-sm text-slate-500 dark:text-slate-400">Templates in this project</p>
                      <div className="flex gap-2">
                        <button onClick={() => { setCreatingInProjectId(openProject.id); openEditor(); }}
                          className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg transition-colors">
                          + New Template
                        </button>
                        <button onClick={() => { loadTemplates(); setShowAddExistingModal(true); }}
                          className="flex items-center gap-1.5 px-3 py-1.5 text-sm border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors">
                          + Add Existing
                        </button>
                      </div>
                    </div>
                    {openProject.templates.length === 0 ? (
                      <div className="text-center py-10 text-slate-400 text-sm bg-white dark:bg-slate-800 border border-dashed border-slate-300 dark:border-slate-600 rounded-xl">
                        No templates in this project yet.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {openProject.templates.map(tpl => (
                          <div key={tpl.id} className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-4 flex items-center gap-3">
                            <div className="flex-1 min-w-0">
                              <p className="font-medium text-slate-900 dark:text-white truncate">{tpl.name}</p>
                              {tpl.description && <p className="text-xs text-slate-400 mt-0.5 truncate">{tpl.description}</p>}
                            </div>
                            <div className="flex gap-2 flex-shrink-0">
                              <button onClick={() => openEditor(tpl)} className="text-xs px-2.5 py-1 bg-indigo-50 dark:bg-indigo-900/20 text-indigo-700 dark:text-indigo-400 rounded hover:bg-indigo-100 transition-colors">Open</button>
                              <button onClick={() => handleRemoveTemplateFromProject(tpl.id)} className="text-xs px-2.5 py-1 text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-900/20 rounded transition-colors">Remove</button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Schema tab */}
                {projectDetailTab === 'schema' && (
                  <div>
                    {/* Toolbar */}
                    <div className="flex items-center justify-between mb-4 flex-wrap gap-3">
                      <p className="text-sm text-slate-500 dark:text-slate-400">Common fields shared across all templates in this project.</p>
                      <div className="flex items-center gap-2 flex-wrap">
                        {/* XSD upload */}
                        <label className={`flex items-center gap-1.5 px-3 py-1.5 text-xs border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 rounded-lg cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors ${xsdUploading ? 'opacity-50 pointer-events-none' : ''}`}>
                          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                          </svg>
                          {xsdUploading ? 'Parsing…' : 'Import XSD'}
                          <input type="file" accept=".xsd,.xml" className="hidden" disabled={xsdUploading} onChange={async e => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            setXsdUploading(true);
                            try {
                              const text = await file.text();
                              const parsed = parseXsd(text);
                              if (parsed.length === 0) return;
                              // Replace entire schema: merge parsed fields over existing ones (preserving user edits where field_name matches, adding new, keeping manual-only fields)
                              const parsedMap = new Map(parsed.map(f => [f.field_name, f]));
                              const updated = projectSchema.map(f => {
                                const p = parsedMap.get(f.field_name);
                                return p ? { ...f, field_type: p.field_type, is_array: p.is_array, is_required: p.is_required, description: p.description } : f;
                              });
                              const existingNames = new Set(projectSchema.map(f => f.field_name));
                              const toAdd = parsed.filter(f => !existingNames.has(f.field_name)).map(f => ({ ...f, parent_field: '' }));
                              setProjectSchema([...updated, ...toAdd]);
                            } finally {
                              setXsdUploading(false);
                              e.target.value = '';
                            }
                          }} />
                        </label>
                        <button onClick={() => setProjectSchema(s => [...s, { _key: uid(), field_name: '', field_type: 'string', is_required: false, default_value: '', description: '', parent_field: '', is_array: false }])}
                          className="text-xs px-3 py-1.5 border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors">
                          + Add Field
                        </button>
                        <button onClick={handleSaveProjectSchema} disabled={savingProjectSchema}
                          className="text-xs px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-50 transition-colors font-medium">
                          {savingProjectSchema ? 'Saving…' : 'Save Schema'}
                        </button>
                      </div>
                    </div>

                    {projectSchema.length === 0 ? (
                      <div className="text-center py-16 text-slate-400 text-sm border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
                        No fields yet. Import an XSD or add fields manually.
                      </div>
                    ) : (
                      <>
                        {/* Column header */}
                        <div className="hidden md:flex gap-2 px-3 pb-1 text-xs font-medium text-slate-400 uppercase tracking-wide">
                          <span className="flex-1 min-w-[120px]">Name</span>
                          <span className="w-28">Type</span>
                          <span className="w-16 text-center">Array</span>
                          <span className="w-20 text-center">Required</span>
                          <span className="flex-1">XPath</span>
                          <span className="w-6" />
                        </div>
                        <div className="space-y-2">
                          {projectSchema.map((f, idx) => (
                            <ProjectFieldRow key={f._key} field={f}
                              onChange={updated => setProjectSchema(prev => prev.map((x, i) => i === idx ? updated : x))}
                              onRemove={() => setProjectSchema(prev => prev.filter((_, i) => i !== idx))}
                            />
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            ) : (
              /* Project list view */
              <>
                <div className="flex items-center justify-between mb-6">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">Projects</h2>
                  <button onClick={() => setShowNewProjectForm(v => !v)}
                    className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg transition-colors">
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
                    New Project
                  </button>
                </div>

                {showNewProjectForm && (
                  <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-5 mb-6">
                    <h3 className="text-sm font-medium text-slate-900 dark:text-white mb-3">Create project</h3>
                    <div className="space-y-3">
                      <input value={newProjectName} onChange={e => setNewProjectName(e.target.value)}
                        placeholder="Project name"
                        className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                      <input value={newProjectDesc} onChange={e => setNewProjectDesc(e.target.value)}
                        placeholder="Description (optional)"
                        className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                      <div className="flex gap-3 justify-end">
                        <button onClick={() => { setShowNewProjectForm(false); setNewProjectName(''); setNewProjectDesc(''); }}
                          className="px-3 py-1.5 text-sm border border-slate-300 dark:border-slate-600 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors">
                          Cancel
                        </button>
                        <button onClick={handleCreateProject} disabled={creatingProject || !newProjectName.trim()}
                          className="px-4 py-1.5 text-sm bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-50 transition-colors font-medium">
                          {creatingProject ? 'Creating…' : 'Create'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {projectsLoading && <div className="text-sm text-slate-400 py-8 text-center">Loading…</div>}
                {projectsError && <div className="text-sm text-red-600 dark:text-red-400 py-4">{projectsError}</div>}

                {!projectsLoading && projects.length === 0 && (
                  <div className="text-center py-20">
                    <svg className="w-16 h-16 text-slate-200 dark:text-slate-700 mx-auto mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
                    </svg>
                    <p className="text-slate-500 dark:text-slate-400 text-sm mb-4">No projects yet.</p>
                    <button onClick={() => setShowNewProjectForm(true)} className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm rounded-lg transition-colors">Create your first project</button>
                  </div>
                )}

                {projects.length > 0 && (
                  <div className="flex items-center gap-3 px-4 pb-1 text-xs font-medium text-slate-400 uppercase tracking-wide border-b border-slate-100 dark:border-slate-700 mb-1">
                    <span className="flex-1 min-w-0">Name</span>
                    <span className="w-48 hidden sm:block">Description</span>
                    <span className="w-20 hidden md:block text-center">Templates</span>
                    <span className="w-24 hidden lg:block">Updated</span>
                    <span className="w-32">Actions</span>
                  </div>
                )}
                <div className="space-y-0.5">
                  {projects.map(proj => (
                    <div key={proj.id} className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-4 py-2.5 hover:border-indigo-300 dark:hover:border-indigo-600 transition-colors">
                      {confirmDeleteProjectId === proj.id ? (
                        <div className="flex items-center gap-3">
                          <p className="flex-1 text-xs text-slate-700 dark:text-slate-300">Delete <strong>{proj.name}</strong>? Templates are not deleted.</p>
                          <button onClick={() => handleDeleteProject(proj.id)} className="text-xs px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white rounded transition-colors font-medium">Delete</button>
                          <button onClick={() => setConfirmDeleteProjectId(null)} className="text-xs px-2.5 py-1 border border-slate-300 dark:border-slate-600 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors">Cancel</button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-3">
                          {/* Name */}
                          <div className="flex-1 min-w-0">
                            <button onClick={() => loadProjectDetail(proj.id)} className="text-sm font-medium text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-300 hover:underline truncate block text-left w-full">{proj.name}</button>
                          </div>
                          {/* Description */}
                          <span className="w-48 hidden sm:block text-xs text-slate-400 truncate">{proj.description || '—'}</span>
                          {/* Templates count */}
                          <span className="w-20 hidden md:block text-center text-xs bg-indigo-50 dark:bg-indigo-900/20 text-indigo-600 dark:text-indigo-400 px-2 py-0.5 rounded font-medium whitespace-nowrap">
                            {proj.template_count ?? 0} tpl{(proj.template_count ?? 0) !== 1 ? 's' : ''}
                          </span>
                          {/* Updated */}
                          <span className="w-24 hidden lg:block text-xs text-slate-400 whitespace-nowrap">{new Date(proj.updated_at).toLocaleDateString()}</span>
                          {/* Actions */}
                          <div className="w-32 flex items-center justify-end gap-1 flex-shrink-0">
                            <button onClick={() => loadProjectDetail(proj.id)} className="text-xs px-2.5 py-1 bg-indigo-50 dark:bg-indigo-900/20 text-indigo-700 dark:text-indigo-400 rounded hover:bg-indigo-100 dark:hover:bg-indigo-900/40 transition-colors font-medium">Open</button>
                            <button onClick={() => setConfirmDeleteProjectId(proj.id)} className="text-xs px-2 py-1 text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-900/20 rounded transition-colors">✕</button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}

            {/* Add Existing Template modal */}
            {showAddExistingModal && openProject && (
              <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={() => setShowAddExistingModal(false)}>
                <div className="bg-white dark:bg-slate-800 rounded-xl shadow-xl w-full max-w-lg p-6" onClick={e => e.stopPropagation()}>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white mb-4">Add existing template to "{openProject.name}"</h3>
                  <div className="space-y-2 max-h-80 overflow-y-auto">
                    {templates.filter(t => !openProject.templates.some(pt => pt.id === t.id)).length === 0 ? (
                      <p className="text-sm text-slate-400 text-center py-6">All templates are already in this project.</p>
                    ) : templates.filter(t => !openProject.templates.some(pt => pt.id === t.id)).map(tpl => (
                      <div key={tpl.id} className="flex items-center justify-between gap-3 p-3 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 dark:text-white truncate">{tpl.name}</p>
                          {tpl.description && <p className="text-xs text-slate-400 truncate">{tpl.description}</p>}
                        </div>
                        <button onClick={() => handleAddTemplateToProject(tpl.id)} className="flex-shrink-0 text-xs px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg transition-colors">Add</button>
                      </div>
                    ))}
                  </div>
                  <div className="mt-4 flex justify-end">
                    <button onClick={() => setShowAddExistingModal(false)} className="px-4 py-2 text-sm border border-slate-300 dark:border-slate-600 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors">Close</button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── Templates tab ── */}
        {activeTab === 'templates' && (
          <div className="max-w-[60%] mx-auto">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">Your templates</h2>
              <button onClick={() => { setNewTplModalName(''); setNewTplModalProjectId(''); setShowNewTemplateModal(true); }} className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg transition-colors">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                </svg>
                New Template
              </button>
            </div>

            {listLoading && <div className="text-sm text-slate-400 py-8 text-center">Loading…</div>}
            {listError && <div className="text-sm text-red-600 dark:text-red-400 py-4">{listError}</div>}

            {!listLoading && templates.length === 0 && (
              <div className="text-center py-20">
                <svg className="w-16 h-16 text-slate-200 dark:text-slate-700 mx-auto mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
                <p className="text-slate-500 dark:text-slate-400 text-sm mb-4">No templates yet.</p>
                <button onClick={() => { setNewTplModalName(''); setNewTplModalProjectId(''); setShowNewTemplateModal(true); }} className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm rounded-lg transition-colors">Create your first template</button>
              </div>
            )}

            {/* Column header */}
            {templates.length > 0 && (
              <div className="flex items-center gap-3 px-4 pb-1 text-xs font-medium text-slate-400 uppercase tracking-wide border-b border-slate-100 dark:border-slate-700 mb-1">
                <span className="flex-1 min-w-0">Name</span>
                <span className="w-28 hidden sm:block">Projects</span>
                <span className="w-20 hidden md:block text-center">Format</span>
                <span className="w-20 hidden md:block text-center">Size</span>
                <span className="w-24 hidden lg:block">Updated</span>
                <span className="w-48">Actions</span>
              </div>
            )}
            <div className="space-y-0.5">
              {templates.map(tpl => (
                <div key={tpl.id} className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-4 py-2.5 hover:border-indigo-300 dark:hover:border-indigo-600 transition-colors">
                  {confirmDeleteId === tpl.id ? (
                    <div className="flex items-center gap-3">
                      <p className="flex-1 text-xs text-slate-700 dark:text-slate-300">Delete <strong>{tpl.name}</strong>? Cannot be undone.</p>
                      <button onClick={() => handleDelete(tpl.id)} className="text-xs px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white rounded transition-colors font-medium">Delete</button>
                      <button onClick={() => setConfirmDeleteId(null)} className="text-xs px-2.5 py-1 border border-slate-300 dark:border-slate-600 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors">Cancel</button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-3">
                      {/* Name + description */}
                      <div className="flex-1 min-w-0">
                        <button onClick={() => openEditor(tpl)} className="text-sm font-medium text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-300 hover:underline truncate block text-left w-full">{tpl.name}</button>
                        {tpl.description && <span className="text-xs text-slate-400 truncate block">{tpl.description}</span>}
                      </div>
                      {/* Projects */}
                      <div className="w-28 hidden sm:flex flex-wrap gap-1 items-center">
                        {tpl.projects?.map(p => (
                          <span key={p.id} className="text-[10px] bg-purple-50 dark:bg-purple-900/20 text-purple-700 dark:text-purple-300 px-1.5 py-0.5 rounded whitespace-nowrap">{p.name}</span>
                        ))}
                      </div>
                      {/* Format */}
                      <span className="w-20 hidden md:block text-center text-xs bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400 px-2 py-0.5 rounded uppercase">{tpl.original_format}</span>
                      {/* Page size */}
                      <span className="w-20 hidden md:block text-center text-xs bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 px-2 py-0.5 rounded font-medium">{tpl.page_size ?? 'A4'}</span>
                      {/* Updated */}
                      <span className="w-24 hidden lg:block text-xs text-slate-400 whitespace-nowrap">{new Date(tpl.updated_at).toLocaleDateString()}</span>
                      {/* Actions */}
                      <div className="w-48 flex items-center justify-end gap-1 flex-shrink-0">
                        <button onClick={() => openEditor(tpl)} className="text-xs px-2.5 py-1 bg-indigo-50 dark:bg-indigo-900/20 text-indigo-700 dark:text-indigo-400 rounded hover:bg-indigo-100 dark:hover:bg-indigo-900/40 transition-colors font-medium">Open</button>
                        <button onClick={() => handleDuplicate(tpl)} className="text-xs px-2.5 py-1 bg-slate-50 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded hover:bg-slate-100 dark:hover:bg-slate-600 transition-colors">Duplicate</button>
                        <button onClick={() => handleFetchDoc(tpl)} className="text-xs px-2.5 py-1 bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400 rounded hover:bg-green-100 dark:hover:bg-green-900/40 transition-colors font-medium" title="Open in FetchDoc">FetchDoc</button>
                        <button onClick={() => setConfirmDeleteId(tpl.id)} className="text-xs px-2 py-1 text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-900/20 rounded transition-colors">✕</button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* New Template modal */}
            {showNewTemplateModal && (
              <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={() => setShowNewTemplateModal(false)}>
                <div className="bg-white dark:bg-slate-800 rounded-xl shadow-xl w-full max-w-md p-6" onClick={e => e.stopPropagation()}>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white mb-4">New Template</h3>
                  <div className="space-y-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Template name <span className="text-red-500">*</span></label>
                      <input value={newTplModalName} onChange={e => setNewTplModalName(e.target.value)}
                        placeholder="e.g. Policy Summary Letter"
                        autoFocus
                        className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Link to project <span className="text-slate-400 font-normal">(optional)</span></label>
                      <select value={newTplModalProjectId} onChange={e => setNewTplModalProjectId(e.target.value === '' ? '' : Number(e.target.value))}
                        className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500">
                        <option value="">— No project —</option>
                        {projects.map(p => (
                          <option key={p.id} value={p.id}>{p.name}</option>
                        ))}
                      </select>
                    </div>
                    <div className="flex gap-3 justify-end pt-2">
                      <button onClick={() => setShowNewTemplateModal(false)}
                        className="px-4 py-2 text-sm border border-slate-300 dark:border-slate-600 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors">
                        Cancel
                      </button>
                      <button disabled={!newTplModalName.trim()} onClick={() => {
                        setShowNewTemplateModal(false);
                        if (newTplModalProjectId !== '') setCreatingInProjectId(newTplModalProjectId as number);
                        openEditor();
                        setTimeout(() => setTplName(newTplModalName.trim()), 0);
                      }}
                        className="px-4 py-2 text-sm bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-50 transition-colors font-medium">
                        Create
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── API Keys tab ── */}
        {activeTab === 'apikeys' && (
          <div className="max-w-2xl">
            <div className="mb-6">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white mb-1">API Keys</h2>
              <p className="text-sm text-slate-500 dark:text-slate-400">Keys are used to authenticate calls to <code className="text-xs bg-slate-100 dark:bg-slate-700 px-1 rounded">POST /v1/pdf-render/:templateId</code>. The full key is shown only once at creation.</p>
            </div>

            {/* Create new key */}
            <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-5 mb-6">
              <h3 className="text-sm font-medium text-slate-900 dark:text-white mb-3">Create new key</h3>
              <div className="flex gap-3">
                <input value={newKeyName} onChange={e => setNewKeyName(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleCreateKey()}
                  placeholder="Key name, e.g. Production"
                  className="flex-1 px-3 py-2 text-sm border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <button onClick={handleCreateKey} disabled={keyCreating || !newKeyName.trim()} className="px-4 py-2 text-sm bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-50 transition-colors font-medium">
                  {keyCreating ? 'Creating…' : 'Create'}
                </button>
              </div>

              {createdKey && (
                <div className="mt-4 p-3 bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 rounded-lg">
                  <p className="text-xs font-medium text-green-800 dark:text-green-300 mb-1">Key created — copy it now, it won't be shown again:</p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 text-xs font-mono text-green-900 dark:text-green-100 break-all">{createdKey}</code>
                    <button onClick={() => navigator.clipboard.writeText(createdKey)} className="flex-shrink-0 text-xs px-2 py-1 bg-green-200 dark:bg-green-800 text-green-900 dark:text-green-100 rounded hover:bg-green-300 dark:hover:bg-green-700 transition-colors">Copy</button>
                  </div>
                  <button onClick={() => setCreatedKey(null)} className="mt-2 text-xs text-green-700 dark:text-green-400 hover:underline">Dismiss</button>
                </div>
              )}
            </div>

            {/* Key list */}
            {apiKeys.length === 0 ? (
              <p className="text-sm text-slate-400 py-4 text-center">No API keys yet.</p>
            ) : (
              <div className="space-y-2">
                {apiKeys.map(k => (
                  <div key={k.id} className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-4 py-3">
                    {confirmRevokeId === k.id ? (
                      <div>
                        <p className="text-xs text-slate-700 dark:text-slate-300 mb-2">Revoke key <strong>{k.name}</strong>? Systems using it will be rejected immediately.</p>
                        <div className="flex gap-2">
                          <button onClick={() => handleRevokeKey(k.id)} className="text-xs px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded transition-colors font-medium">Revoke</button>
                          <button onClick={() => setConfirmRevokeId(null)} className="text-xs px-3 py-1.5 border border-slate-300 dark:border-slate-600 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors">Cancel</button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start gap-4">
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-slate-900 dark:text-white">{k.name}</p>
                          <p className="text-xs text-slate-400 mt-0.5">
                            <code>{k.key_prefix}…</code>
                            {' · Created '}{new Date(k.created_at).toLocaleDateString()}
                            {k.last_used_at ? ` · Last used ${new Date(k.last_used_at).toLocaleDateString()}` : ' · Never used'}
                          </p>
                          {revealedKeys[k.id] && (
                            <div className="mt-2 flex items-center gap-2">
                              <code className="text-xs font-mono text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-700 px-2 py-1 rounded break-all">{revealedKeys[k.id]}</code>
                              <button onClick={() => navigator.clipboard.writeText(revealedKeys[k.id])} className="flex-shrink-0 text-xs px-2 py-1 bg-slate-200 dark:bg-slate-600 text-slate-700 dark:text-slate-200 rounded hover:bg-slate-300 dark:hover:bg-slate-500 transition-colors">Copy</button>
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-2 flex-shrink-0">
                          <button onClick={() => handleRevealKey(k.id)} disabled={revealingId === k.id}
                            className="text-xs px-2.5 py-1 border border-slate-300 dark:border-slate-600 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors disabled:opacity-50">
                            {revealingId === k.id ? '…' : revealedKeys[k.id] ? 'Hide' : 'Show Key'}
                          </button>
                          <button onClick={() => setConfirmRevokeId(k.id)} className="text-xs text-red-500 hover:text-red-700 dark:hover:text-red-400 font-medium transition-colors">Revoke</button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* curl examples */}
            <div className="mt-8 bg-slate-900 dark:bg-slate-950 rounded-xl p-5 space-y-5">
              <div>
                <p className="text-xs text-slate-400 uppercase tracking-wide font-medium mb-2">Single template</p>
                <pre className="text-xs text-green-400 font-mono whitespace-pre-wrap leading-relaxed overflow-x-auto">{`curl -X POST \\
  ${window.location.origin}/v1/pdf-render/<templateId> \\
  -H "Authorization: Bearer <your-api-key>" \\
  -H "Content-Type: application/json" \\
  -d '{"data": {"fieldName": "value"}}' \\
  --output rendered.pdf`}</pre>
              </div>
              <div className="border-t border-slate-700 pt-5">
                <p className="text-xs text-slate-400 uppercase tracking-wide font-medium mb-2">Multiple templates → one PDF</p>
                <pre className="text-xs text-green-400 font-mono whitespace-pre-wrap leading-relaxed overflow-x-auto">{`curl -X POST \\
  ${window.location.origin}/v1/pdf-render \\
  -H "Authorization: Bearer <your-api-key>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "shared_data": {"companyName": "Acme"},
    "templates": [
      {"id": 1, "data": {"greeting": "Hello"}},
      {"id": "Invoice Template", "data": {"amount": 500}}
    ]
  }' \\
  --output composed.pdf`}</pre>
                <p className="text-xs text-slate-500 mt-2">Templates render in order. Each gets its own <code className="bg-slate-800 px-1 rounded">data</code> plus <code className="bg-slate-800 px-1 rounded">shared_data</code> merged in. Add <code className="bg-slate-800 px-1 rounded">?debug=1</code> to get JSON instead of a PDF.</p>
              </div>
            </div>
          </div>
        )}

        {/* ── Sample Payload tab ── */}
        {activeTab === 'samplePayload' && (
          <div className="max-w-3xl">
            <div className="mb-6">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white mb-1">Sample Payload</h2>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Choose a project to generate a ready-to-use JSON payload for the multi-template render endpoint{' '}
                <code className="text-xs bg-slate-100 dark:bg-slate-700 px-1 rounded">POST /v1/pdf-render</code>.
              </p>
            </div>

            {/* Project selector */}
            <div className="mb-6">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Project</label>
              {projects.length === 0 ? (
                <p className="text-sm text-slate-400 italic">No projects found. Create a project under the Projects tab first.</p>
              ) : (
                <select
                  value={spProjectId}
                  onChange={e => { setSpProjectId(e.target.value ? Number(e.target.value) : ''); setSpPayload(''); }}
                  className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="">— Choose a project —</option>
                  {projects.map(p => (
                    <option key={p.id} value={p.id}>{p.name} ({p.template_count} template{p.template_count !== 1 ? 's' : ''})</option>
                  ))}
                </select>
              )}
            </div>

            {spLoading && (
              <div className="flex items-center gap-2 text-sm text-slate-500 py-4">
                <svg className="w-4 h-4 animate-spin flex-shrink-0" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                </svg>
                Loading project details…
              </div>
            )}

            {spError && (
              <div className="p-3 bg-red-50 dark:bg-red-900/30 rounded-lg text-sm text-red-700 dark:text-red-300 mb-4">{spError}</div>
            )}

            {spDetail && !spLoading && (
              <>
                {/* Templates — select which to include */}
                <div className="mb-5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-700 flex items-center justify-between bg-slate-50 dark:bg-slate-800/60">
                    <div className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        checked={spDetail.templates.length > 0 && spSelectedIds.size === spDetail.templates.length}
                        ref={el => { if (el) el.indeterminate = spSelectedIds.size > 0 && spSelectedIds.size < spDetail.templates.length; }}
                        onChange={e => setSpSelectedIds(e.target.checked ? new Set(spDetail.templates.map(t => t.id)) : new Set())}
                        className="w-4 h-4 rounded accent-indigo-600 cursor-pointer"
                        title="Select / deselect all"
                      />
                      <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wide">
                        Forms — {spSelectedIds.size} of {spDetail.templates.length} selected
                      </span>
                    </div>
                    {spDetail.schema.length > 0 && (
                      <span className="text-xs text-slate-400 italic">{spDetail.schema.length} shared field{spDetail.schema.length !== 1 ? 's' : ''} → <code className="bg-slate-100 dark:bg-slate-700 px-1 rounded">shared_data</code></span>
                    )}
                  </div>
                  {spDetail.templates.length === 0 ? (
                    <p className="px-4 py-3 text-sm text-slate-400 italic">This project has no templates yet.</p>
                  ) : spDetail.templates.map((t, i) => {
                    const fields = spFieldMap[t.id] ?? [];
                    const sharedKeys = new Set((spDetail.schema ?? []).map(f => f.field_name));
                    const ownFields = fields.filter(f => !sharedKeys.has(f.field_name));
                    const checked = spSelectedIds.has(t.id);
                    return (
                      <div
                        key={t.id}
                        onClick={() => {
                          setSpSelectedIds(prev => {
                            const next = new Set(prev);
                            if (next.has(t.id)) next.delete(t.id); else next.add(t.id);
                            return next;
                          });
                          setSpPayload('');
                        }}
                        className={`px-4 py-3 cursor-pointer transition-colors ${i < spDetail.templates.length - 1 ? 'border-b border-slate-100 dark:border-slate-700/60' : ''} ${checked ? 'bg-white dark:bg-slate-800' : 'bg-slate-50/60 dark:bg-slate-800/40 opacity-60'} hover:bg-indigo-50/40 dark:hover:bg-indigo-900/10`}
                      >
                        <div className="flex items-start gap-3">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {}}
                            onClick={e => e.stopPropagation()}
                            className="mt-0.5 w-4 h-4 rounded accent-indigo-600 cursor-pointer flex-shrink-0"
                          />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className={`text-sm font-medium truncate ${checked ? 'text-slate-800 dark:text-white' : 'text-slate-400 dark:text-slate-500'}`}>{t.name}</p>
                                {t.description && <p className="text-xs text-slate-400 mt-0.5 truncate">{t.description}</p>}
                              </div>
                              <span className="flex-shrink-0 text-xs text-slate-400 mt-0.5">{ownFields.length} field{ownFields.length !== 1 ? 's' : ''}</span>
                            </div>
                            {ownFields.length > 0 && (
                              <div className="mt-2 flex flex-wrap gap-1">
                                {ownFields.map(f => (
                                  <span key={f.field_name} className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] rounded font-mono ${f.is_required ? 'bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300' : 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400'}`}>
                                    {f.field_name}{f.is_required && <span className="text-red-400 ml-0.5">*</span>}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Generate button */}
                <div className="mb-6">
                  <button
                    onClick={generateSamplePayload}
                    disabled={spSelectedIds.size === 0}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors"
                  >
                    Generate Payload{spSelectedIds.size > 0 ? ` (${spSelectedIds.size} form${spSelectedIds.size !== 1 ? 's' : ''})` : ''}
                  </button>
                </div>

                {spPayload && (
                  <>
                    {/* Endpoint + API key + Open in FetchDoc */}
                    <div className="mb-3 flex items-center justify-between gap-3 flex-wrap">
                      <code className="text-xs font-mono text-slate-600 dark:text-slate-300">
                        POST {window.location.origin}/v1/pdf-render
                      </code>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs text-slate-400">API Key:</span>
                        <select
                          value={spApiKeyId}
                          onChange={e => setSpApiKeyId(e.target.value ? Number(e.target.value) : '')}
                          className="text-xs border border-slate-300 dark:border-slate-600 rounded px-2 py-1 bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 focus:outline-none"
                        >
                          <option value="">— choose key —</option>
                          {apiKeys.map(k => (
                            <option key={k.id} value={k.id}>{k.name} ({k.key_prefix}…)</option>
                          ))}
                        </select>
                        <button
                          onClick={() => void testPayloadDebug()}
                          disabled={spDebugLoading || !spApiKeyId}
                          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white rounded-lg transition-colors"
                          title="Validate the payload against the endpoint (runs in debug mode — no PDF generated)"
                        >
                          {spDebugLoading ? (
                            <svg className="w-3 h-3 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"/></svg>
                          ) : '⚡'}
                          Validate
                        </button>
                        <button
                          onClick={() => void openInFetchDoc()}
                          disabled={spOpeningFetchDoc}
                          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg transition-colors"
                          title="Open this payload in FetchDoc with the correct multi-template URL pre-filled"
                        >
                          {spOpeningFetchDoc ? (
                            <svg className="w-3 h-3 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"/></svg>
                          ) : (
                            <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"/></svg>
                          )}
                          Open in FetchDoc
                        </button>
                      </div>
                    </div>

                    {/* JSON payload */}
                    <div className="relative bg-slate-900 rounded-xl mb-4 overflow-hidden">
                      <div className="flex items-center justify-between px-4 py-2 border-b border-slate-700">
                        <span className="text-xs font-medium text-slate-400">Request body (JSON)</span>
                        <button
                          onClick={() => { navigator.clipboard.writeText(spPayload).then(() => { setSpCopied(true); setTimeout(() => setSpCopied(false), 2000); }).catch(() => {}); }}
                          className="px-2 py-0.5 text-[10px] bg-slate-700 hover:bg-slate-600 text-slate-300 rounded transition-colors"
                        >
                          {spCopied ? '✓ Copied' : 'Copy JSON'}
                        </button>
                      </div>
                      <pre className="p-4 text-xs text-slate-200 font-mono overflow-auto max-h-80 whitespace-pre">{spPayload}</pre>
                    </div>

                    {/* curl command */}
                    <div className="relative bg-slate-900 rounded-xl overflow-hidden">
                      <div className="flex items-center justify-between px-4 py-2 border-b border-slate-700">
                        <span className="text-xs font-medium text-slate-400">curl</span>
                        <button
                          onClick={() => { navigator.clipboard.writeText(buildSpCurl()).then(() => { setSpCurlCopied(true); setTimeout(() => setSpCurlCopied(false), 2000); }).catch(() => {}); }}
                          className="px-2 py-0.5 text-[10px] bg-slate-700 hover:bg-slate-600 text-slate-300 rounded transition-colors"
                        >
                          {spCurlCopied ? '✓ Copied' : 'Copy curl'}
                        </button>
                      </div>
                      <pre className="p-4 text-xs text-green-400 font-mono overflow-auto max-h-56 whitespace-pre-wrap">{buildSpCurl()}</pre>
                    </div>

                    <p className="mt-3 text-xs text-slate-400">
                      Fields marked <span className="text-red-400 font-mono">*</span> are required. Replace placeholder values before calling the endpoint.
                      The <strong>Validate</strong> button runs the payload in debug mode — no PDF generated, just confirms the templates render successfully.
                    </p>

                    {spDebugError && (
                      <div className="mt-4 p-3 bg-red-50 dark:bg-red-900/30 rounded-lg text-sm text-red-700 dark:text-red-300">{spDebugError}</div>
                    )}

                    {spDebugResult && (
                      <div className={`mt-4 rounded-xl overflow-hidden border ${spDebugResult.status === 200 ? 'border-green-300 dark:border-green-700' : 'border-red-300 dark:border-red-700'}`}>
                        <div className={`px-4 py-2 flex items-center gap-2 text-xs font-semibold ${spDebugResult.status === 200 ? 'bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-300' : 'bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300'}`}>
                          {spDebugResult.status === 200 ? '✓' : '✗'} HTTP {spDebugResult.status} — {spDebugResult.status === 200 ? `${(spDebugResult.body.pages ?? []).length} template(s) rendered successfully` : 'Request failed'}
                          {spDebugResult.body.errors?.length > 0 && ` · ${spDebugResult.body.errors.length} error(s)`}
                        </div>
                        <pre className="p-4 text-xs text-slate-200 bg-slate-900 font-mono overflow-auto max-h-72 whitespace-pre">{JSON.stringify(spDebugResult.body, null, 2)}</pre>
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

// ── Sub-components ─────────────────────────────────────────────────────────────

const ToolbarBtn: React.FC<{ onClick: () => void; title: string; children: React.ReactNode; className?: string }> = ({ onClick, title, children, className }) => (
  <button onMouseDown={e => { e.preventDefault(); onClick(); }} title={title}
    className={`px-2 py-1 text-xs hover:bg-slate-100 dark:hover:bg-slate-700 rounded transition-colors min-w-[26px] text-center ${className ?? 'text-slate-600 dark:text-slate-300'}`}>
    {children}
  </button>
);

// Small type icon shown before each field in the panel
const TypeIcon: React.FC<{ type: string; isArray?: boolean }> = ({ type, isArray }) => {
  const base = 'inline-flex items-center justify-center w-4 h-4 rounded text-[9px] font-bold flex-shrink-0 leading-none';
  const map: Record<string, string> = {
    string:  'bg-sky-100 dark:bg-sky-900/40 text-sky-700 dark:text-sky-300',
    number:  'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300',
    date:    'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300',
    boolean: 'bg-pink-100 dark:bg-pink-900/40 text-pink-700 dark:text-pink-300',
    array:   'bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300',
    object:  'bg-orange-100 dark:bg-orange-900/40 text-orange-700 dark:text-orange-300',
  };
  const labels: Record<string, string> = { string: 'S', number: '#', date: 'D', boolean: 'B', array: 'A', object: 'O' };
  const cls = map[type] ?? 'bg-slate-100 dark:bg-slate-700 text-slate-500';
  const lbl = labels[type] ?? '?';
  return <span className={`${base} ${cls}`} title={`${type}${isArray ? '[]' : ''}`}>{lbl}</span>;
};

const SYS_FIELDS: { name: string; label: string; desc: string; icon: string }[] = [
  { name: '__sys_date__',          label: 'System Date',   desc: 'MM/DD/YYYY',          icon: '📅' },
  { name: '__sys_time__',          label: 'System Time',   desc: 'HH:MM AM/PM',         icon: '🕐' },
  { name: '__sys_template_name__', label: 'Template Name', desc: 'Name of this template', icon: '📄' },
  { name: '__sys_page_number__',   label: 'Page Number',   desc: 'Current page number', icon: '#' },
  { name: '__sys_page_count__',    label: 'Page Count',    desc: 'Total pages in output', icon: '∑' },
];

const FieldsPanel: React.FC<{
  fields: TemplateField[];
  projectFields?: TemplateField[];
  projectName?: string;
  onInsert: (name: string, label?: string) => void;
}> = ({ fields, projectFields = [], projectName, onInsert }) => {
  const [search, setSearch] = React.useState('');
  const [tplOpen, setTplOpen] = React.useState(true);
  const [prjOpen, setPrjOpen] = React.useState(true);
  const [sysOpen, setSysOpen] = React.useState(true);

  const q = search.toLowerCase();
  const filtered = (list: TemplateField[]) => q ? list.filter(f => f.field_name.toLowerCase().includes(q)) : list;
  const tplFields = filtered(fields);
  const prjFields = filtered(projectFields);
  const sysFields = q ? SYS_FIELDS.filter(f => f.label.toLowerCase().includes(q) || f.desc.toLowerCase().includes(q)) : SYS_FIELDS;

  const Chevron = ({ open }: { open: boolean }) => (
    <svg className={`w-3 h-3 transition-transform flex-shrink-0 ${open ? '' : '-rotate-90'}`} viewBox="0 0 12 8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M1 1.5l5 5 5-5"/>
    </svg>
  );

  return (
    <div className="w-60 flex-shrink-0 bg-white dark:bg-slate-800 border-l border-slate-200 dark:border-slate-700 flex flex-col">
      <div className="px-3 py-2.5 border-b border-slate-200 dark:border-slate-700">
        <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wide mb-1.5">Fields</h3>
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search…"
          className="w-full px-2 py-1 text-xs border border-slate-200 dark:border-slate-600 rounded-md bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-indigo-500" />
      </div>
      <div className="flex-1 overflow-y-auto py-1 px-2">

        {/* ── Template section ── */}
        {fields.length > 0 && (
          <div>
            <button onClick={() => setTplOpen(o => !o)}
              className="w-full flex items-center justify-between px-1 pt-2 pb-0.5 text-indigo-500 dark:text-indigo-400 hover:opacity-80 transition-opacity">
              <span className="text-[10px] font-semibold uppercase tracking-wide">Template</span>
              <Chevron open={tplOpen} />
            </button>
            {tplOpen && (
              tplFields.length > 0 ? tplFields.map(f => (
                <button key={f._key ?? f.field_name} onClick={() => onInsert(f.field_name)}
                  className="w-full text-left flex items-center gap-1.5 px-1.5 py-1 text-xs rounded hover:bg-indigo-50 dark:hover:bg-indigo-900/20 text-indigo-700 dark:text-indigo-300 font-mono transition-colors"
                  title={`Insert {{${f.field_name}}}`}>
                  <TypeIcon type={f.field_type} isArray={f.is_array} />
                  <span className="truncate">{f.field_name}{f.is_array ? '[]' : ''}</span>
                </button>
              )) : search ? (
                <p className="text-[11px] text-slate-400 italic px-1.5 py-1">No matches.</p>
              ) : null
            )}
          </div>
        )}

        {/* ── Project section ── */}
        {projectFields.length > 0 && (
          <div>
            {fields.length > 0 && <div className="border-t border-slate-100 dark:border-slate-700 mt-1.5" />}
            <button onClick={() => setPrjOpen(o => !o)}
              className="w-full flex items-center justify-between px-1 pt-2 pb-0.5 text-purple-500 dark:text-purple-400 hover:opacity-80 transition-opacity">
              <span className="text-[10px] font-semibold uppercase tracking-wide truncate">
                {projectName ? `Project: ${projectName}` : 'Project'}
              </span>
              <Chevron open={prjOpen} />
            </button>
            {prjOpen && (
              prjFields.length > 0 ? prjFields.map(f => (
                <button key={f._key ?? f.field_name} onClick={() => onInsert(f.field_name)}
                  className="w-full text-left flex items-center gap-1.5 px-1.5 py-1 text-xs rounded hover:bg-purple-50 dark:hover:bg-purple-900/20 text-purple-700 dark:text-purple-300 font-mono transition-colors"
                  title={`Insert {{${f.field_name}}}`}>
                  <TypeIcon type={f.field_type} isArray={f.is_array} />
                  <span className="truncate">{f.field_name}{f.is_array ? '[]' : ''}</span>
                </button>
              )) : search ? (
                <p className="text-[11px] text-slate-400 italic px-1.5 py-1">No matches.</p>
              ) : null
            )}
          </div>
        )}

        {/* ── System section (always visible) ── */}
        <div>
          <div className="border-t border-slate-100 dark:border-slate-700 mt-1.5" />
          <button onClick={() => setSysOpen(o => !o)}
            className="w-full flex items-center justify-between px-1 pt-2 pb-0.5 text-amber-600 dark:text-amber-400 hover:opacity-80 transition-opacity">
            <span className="text-[10px] font-semibold uppercase tracking-wide">System</span>
            <Chevron open={sysOpen} />
          </button>
          {sysOpen && (
            sysFields.length > 0 ? sysFields.map(f => (
              <button key={f.name} onClick={() => onInsert(f.name, f.label)}
                className="w-full text-left flex items-center gap-1.5 px-1.5 py-1 text-xs rounded hover:bg-amber-50 dark:hover:bg-amber-900/20 text-amber-700 dark:text-amber-300 transition-colors"
                title={f.desc}>
                <span className="w-4 text-center flex-shrink-0 text-amber-500 dark:text-amber-400 font-bold text-[11px]">{f.icon}</span>
                <span className="font-medium">{f.label}</span>
                <span className="text-[10px] text-slate-400 dark:text-slate-500 ml-auto pl-1 truncate">{f.desc}</span>
              </button>
            )) : search ? (
              <p className="text-[11px] text-slate-400 italic px-1.5 py-1">No matches.</p>
            ) : null
          )}
        </div>

        {/* Empty state when genuinely no template or project fields defined yet */}
        {fields.length === 0 && projectFields.length === 0 && !search && (
          <p className="text-[11px] text-slate-400 dark:text-slate-500 italic px-1 pb-2 mt-1">
            No template fields yet — define them in the Schema step.
          </p>
        )}
      </div>
    </div>
  );
};

const FieldRow: React.FC<{
  field: TemplateField;
  allFields: TemplateField[];
  onChange: (f: TemplateField) => void;
  onRemove: () => void;
}> = ({ field, allFields, onChange, onRemove }) => {
  const inp = 'px-2 py-1.5 text-sm border border-slate-200 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-indigo-500';
  const computedXpath = computeFieldXPath(field, allFields);
  return (
    <div className="flex items-center gap-2 p-2 rounded-lg border border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600 transition-colors">
      {/* field_name */}
      <input value={field.field_name} onChange={e => onChange({ ...field, field_name: e.target.value })}
        placeholder="field_name" className={`${inp} w-36 font-mono flex-shrink-0`} />
      {/* type */}
      <select value={field.field_type} onChange={e => onChange({ ...field, field_type: e.target.value as TemplateField['field_type'] })}
        className={`${inp} w-24 flex-shrink-0`}>
        {FIELD_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
      </select>
      {/* default value */}
      <input value={field.default_value} onChange={e => onChange({ ...field, default_value: e.target.value })}
        placeholder="Default" className={`${inp} w-28 flex-shrink-0`} />
      {/* xpath (editable; placeholder shows computed path) */}
      <input
        value={field.custom_xpath ?? ''}
        onChange={e => onChange({ ...field, custom_xpath: e.target.value })}
        placeholder={computedXpath}
        title={field.custom_xpath ? `Custom: ${field.custom_xpath}` : `Auto: ${computedXpath}`}
        className={`flex-1 min-w-[120px] px-2 py-1.5 text-xs font-mono rounded-lg border focus:outline-none focus:ring-1 focus:ring-indigo-500 ${
          field.custom_xpath
            ? 'border-indigo-300 dark:border-indigo-600 text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-900/20'
            : 'border-slate-200 dark:border-slate-600 text-slate-400 dark:text-slate-500 bg-white dark:bg-slate-700'
        }`}
      />
      {/* required */}
      <label className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap flex-shrink-0">
        <input type="checkbox" checked={field.is_required} onChange={e => onChange({ ...field, is_required: e.target.checked })}
          className="rounded accent-indigo-600" />
        Req
      </label>
      {/* array */}
      <label className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap flex-shrink-0" title="Array field">
        <input type="checkbox" checked={field.is_array ?? false} onChange={e => onChange({ ...field, is_array: e.target.checked })}
          className="rounded accent-purple-600" />
      </label>
      {/* delete */}
      <button onClick={onRemove} className="text-slate-400 hover:text-red-500 transition-colors flex-shrink-0" title="Remove field">
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
};

const ProjectFieldRow: React.FC<{
  field: TemplateField & { is_array?: boolean };
  onChange: (f: TemplateField & { is_array?: boolean }) => void;
  onRemove: () => void;
}> = ({ field, onChange, onRemove }) => {
  const inp = 'px-2.5 py-1.5 text-sm border border-slate-200 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-indigo-500';
  const xpath = `/${field.field_name || '…'}${field.is_array ? '[]' : ''}`;
  return (
    <div className="flex items-center gap-2 p-2 rounded-lg border border-slate-100 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
      <input value={field.field_name} onChange={e => onChange({ ...field, field_name: e.target.value })}
        placeholder="field_name" className={`${inp} flex-1 min-w-[120px] font-mono`} />
      <select value={field.field_type as string} onChange={e => onChange({ ...field, field_type: e.target.value as ProjectFieldType })}
        className={`${inp} w-28 flex-none`}>
        {PROJECT_FIELD_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
      </select>
      {/* Array checkbox */}
      <label className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap w-16 justify-center">
        <input type="checkbox" checked={field.is_array ?? false} onChange={e => onChange({ ...field, is_array: e.target.checked })}
          className="rounded accent-indigo-600" />
        Array
      </label>
      {/* Required checkbox */}
      <label className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap w-20 justify-center">
        <input type="checkbox" checked={field.is_required} onChange={e => onChange({ ...field, is_required: e.target.checked })}
          className="rounded accent-indigo-600" />
        Required
      </label>
      {/* XPath (computed, read-only) */}
      <span className="flex-1 min-w-[100px] text-xs font-mono text-indigo-600 dark:text-indigo-400 truncate px-1" title={xpath}>{xpath}</span>
      <button onClick={onRemove} className="text-slate-400 hover:text-red-500 transition-colors flex-none" title="Remove field">
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
};

const RuleRow: React.FC<{ rule: TemplateRule; fields: TemplateField[]; projectFields?: TemplateField[]; onChange: (r: TemplateRule) => void; onRemove: () => void }> = ({ rule, fields, projectFields = [], onChange, onRemove }) => {
  const inp = 'px-2.5 py-1.5 text-sm border border-slate-200 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-indigo-500';
  return (
    <div className="flex items-center gap-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2">
      {/* Name */}
      <input value={rule.rule_name ?? ''} onChange={e => onChange({ ...rule, rule_name: e.target.value })}
        placeholder="Rule name…" className={`${inp} w-40 flex-shrink-0`} />
      {/* Config — condition */}
      {rule.rule_type === 'condition' && (
        <>
          <select value={rule.rule_config.field ?? ''} onChange={e => onChange({ ...rule, rule_config: { ...rule.rule_config, field: e.target.value } })}
            className={`${inp} w-36 flex-shrink-0`}>
            <option value="">— field —</option>
            {fields.map(f => <option key={f._key ?? f.field_name} value={f.field_name}>{f.field_name}</option>)}
          </select>
          <select value={rule.rule_config.operator ?? 'equals'} onChange={e => onChange({ ...rule, rule_config: { ...rule.rule_config, operator: e.target.value } })}
            className={`${inp} w-32 flex-shrink-0`}>
            {OPERATORS.map(op => <option key={op} value={op}>{op.replace('_', ' ')}</option>)}
          </select>
          {!['not_empty', 'is_empty'].includes(rule.rule_config.operator ?? 'equals') && (
            <input value={rule.rule_config.value ?? ''} onChange={e => onChange({ ...rule, rule_config: { ...rule.rule_config, value: e.target.value } })}
              placeholder="Value" className={`${inp} flex-1 min-w-[80px]`} />
          )}
        </>
      )}
      {/* Config — loop */}
      {rule.rule_type === 'loop' && (
        <>
          <span className="text-sm text-slate-400 dark:text-slate-500 flex-shrink-0">repeat over</span>
          <select value={rule.rule_config.arrayField ?? ''} onChange={e => onChange({ ...rule, rule_config: { ...rule.rule_config, arrayField: e.target.value } })}
            className={`${inp} flex-1 min-w-[120px]`}>
            <option value="">— array field —</option>
            {[...fields, ...projectFields]
              .filter(f => f.field_type === 'array' || f.is_array)
              .map(f => <option key={f._key ?? f.field_name} value={f.field_name}>{f.field_name}{f.is_array && f.field_type !== 'array' ? '[]' : ''}</option>)}
          </select>
        </>
      )}
      {/* Delete */}
      <button onClick={onRemove} className="text-slate-400 hover:text-red-500 transition-colors flex-shrink-0 ml-auto" title="Remove rule">
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
};

const DropZone: React.FC<{ onFile: (f: File) => void; uploading: boolean }> = ({ onFile, uploading }) => {
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault(); setDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) onFile(file);
  };

  return (
    <div
      onDragOver={e => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      onClick={() => inputRef.current?.click()}
      className={`border-2 border-dashed rounded-xl p-12 text-center cursor-pointer transition-colors ${dragging ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-900/20' : 'border-slate-300 dark:border-slate-600 hover:border-indigo-400 dark:hover:border-indigo-500 bg-white dark:bg-slate-800'}`}
    >
      <input ref={inputRef} type="file" accept=".docx,.doc,.html,.htm,.pdf" className="hidden" onChange={e => { if (e.target.files?.[0]) onFile(e.target.files[0]); }} />
      {uploading ? (
        <div className="flex flex-col items-center gap-3">
          <svg className="w-8 h-8 text-indigo-500 animate-spin" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
          <p className="text-sm text-slate-500">Converting document…</p>
        </div>
      ) : (
        <>
          <svg className="w-12 h-12 text-slate-300 dark:text-slate-600 mx-auto mb-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
          </svg>
          <p className="text-sm font-medium text-slate-700 dark:text-slate-300">Drop your file here, or click to browse</p>
          <p className="text-xs text-slate-400 mt-1">.docx, .html or .pdf, up to 50 MB</p>
        </>
      )}
    </div>
  );
};

export default PdfStudio;
