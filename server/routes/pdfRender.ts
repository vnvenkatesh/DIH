import { Router, Request, Response } from 'express';
import pool from '../db.js';
import { requireApiKey } from '../middleware/apiKeyAuth.js';
import { renderTemplate, extractPdfBase64, PAGE_COUNT_SENTINEL, fillHFPlaceholders } from '../lib/templateEngine.js';

const router = Router();

interface HFConfig {
  enabled: boolean;
  heightMm: number;
  repeatOnEachPage: boolean;
  htmlContent: string;
}

// ── Browser launcher ──────────────────────────────────────────────────────────

async function launchBrowser() {
  const isServerless = !!(
    process.env.VERCEL ||
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
    process.env.NOW_REGION
  );

  if (isServerless) {
    console.log('[pdf-render] serverless env — using @sparticuz/chromium');
    const chromiumMod = await import('@sparticuz/chromium');
    const chromium = (chromiumMod as any).default ?? chromiumMod;
    const puppeteerCoreMod = await import('puppeteer-core');
    const puppeteerCore = (puppeteerCoreMod as any).default ?? puppeteerCoreMod;
    const execPath = await chromium.executablePath();
    return puppeteerCore.launch({
      args: [...(chromium.args ?? []), '--disable-gpu', '--no-zygote'],
      defaultViewport: chromium.defaultViewport ?? { width: 1280, height: 720 },
      executablePath: execPath,
      headless: true,
    });
  }

  console.log('[pdf-render] local env — using puppeteer');
  const puppeteerMod = await import('puppeteer');
  const puppeteer = (puppeteerMod as any).default ?? puppeteerMod;
  return puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });
}

// ── System field helpers ─────────────────────────────────────────────────────

/** Inject auto-computed system fields into the data map before rendering. */
function buildSystemData(templateName: string): Record<string, string> {
  const now = new Date();
  const mm   = String(now.getMonth() + 1).padStart(2, '0');
  const dd   = String(now.getDate()).padStart(2, '0');
  const yyyy = now.getFullYear();
  return {
    __sys_date__:          `${mm}/${dd}/${yyyy}`,
    __sys_time__:          now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
    __sys_template_name__: templateName,
  };
}

/** Wrap body HTML in a full document, with optional page-counter reset for mixed-path offsets. */
function buildFullHtml(body: string, styles: string, pageOffset = 0): string {
  const resetCss = pageOffset > 0 ? `body { counter-reset: page ${pageOffset}; }` : '';
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${styles}${resetCss}</style></head><body>${body}</body></html>`;
}

// ── Shared helpers ────────────────────────────────────────────────────────────

/** Load a template + its rules + fields by numeric id or name. */
async function loadTemplateRecord(templateId: string | number, userId: number) {
  const idAsInt = typeof templateId === 'number' ? templateId : parseInt(String(templateId), 10);
  const { rows: tRows } = await pool.query(
    isNaN(idAsInt)
      ? `SELECT * FROM pdf_templates WHERE LOWER(name) = LOWER($1) AND created_by = $2`
      : `SELECT * FROM pdf_templates WHERE id = $1 AND created_by = $2`,
    [isNaN(idAsInt) ? templateId : idAsInt, userId]
  );
  if (!tRows.length) return null;

  const [{ rows: rRows }, { rows: fRows }] = await Promise.all([
    pool.query(
      `SELECT block_id, rule_type, rule_config FROM pdf_template_rules WHERE template_id = $1`,
      [tRows[0].id]
    ),
    pool.query(
      `SELECT field_name, is_required, default_value FROM pdf_template_fields WHERE template_id = $1`,
      [tRows[0].id]
    ),
  ]);

  const tpl = tRows[0];

  // Resolve effective header/footer: template override ?? project default
  let headerConfig: HFConfig | null = tpl.header_override ?? null;
  let footerConfig: HFConfig | null = tpl.footer_override ?? null;

  if (!headerConfig || !footerConfig) {
    const { rows: ptRows } = await pool.query(
      `SELECT project_id FROM pdf_project_templates WHERE template_id = $1 LIMIT 1`,
      [tpl.id]
    );
    if (ptRows.length) {
      const { rows: pRows } = await pool.query(
        `SELECT header_config, footer_config FROM pdf_projects WHERE id = $1`,
        [ptRows[0].project_id]
      );
      if (pRows.length) {
        if (!headerConfig) headerConfig = pRows[0].header_config ?? null;
        if (!footerConfig) footerConfig = pRows[0].footer_config ?? null;
      }
    }
  }

  return { tpl, rRows, fRows, headerConfig, footerConfig };
}

/** Merge data with template defaults; returns merged data or error.
 *  A required field is only "missing" if it is also used as a placeholder
 *  in the HTML (data-placeholder="fieldName").  Fields defined in the schema
 *  but absent from the HTML do not cause failures.
 */
function mergeWithDefaults(
  data: Record<string, any>,
  fRows: any[],
  htmlContent: string
): { merged: Record<string, any>; missing: string[] } {
  // Collect every field name that actually appears in the template HTML
  const usedInHtml = new Set<string>(
    [...htmlContent.matchAll(/\bdata-placeholder="([^"]+)"/g)].map(m => m[1])
  );
  const missing = fRows
    .filter(f => f.is_required && usedInHtml.has(f.field_name) && data[f.field_name] == null)
    .map((f: any) => f.field_name);
  const merged = { ...data };
  for (const f of fRows) {
    if (merged[f.field_name] == null && f.default_value) merged[f.field_name] = f.default_value;
  }
  return { merged, missing };
}

/** Build the Rule objects puppeteer expects from raw DB rows. */
function buildRules(rRows: any[]) {
  return rRows.map((r: any) => ({
    blockId: r.block_id,
    ruleType: r.rule_type as 'condition' | 'loop',
    ruleConfig: typeof r.rule_config === 'string' ? JSON.parse(r.rule_config) : r.rule_config,
  }));
}

/** Extract the <body> content from a full renderTemplate HTML string. */
function extractBody(fullHtml: string): string {
  const match = fullHtml.match(/<body>([\s\S]*)<\/body>/i);
  return match ? match[1] : fullHtml;
}

/** Puppeteer page format string from template page_size column. */
function pageFormat(pageSize?: string): string {
  if (pageSize === 'Letter') return 'Letter';
  if (pageSize === 'Legal') return 'Legal';
  return 'A4';
}

/** CSS margin string from margin_mm column (default 20). */
function marginStr(marginMm?: number): string {
  const mm = marginMm ?? 20;
  return `${mm}mm`;
}

/** Build Puppeteer-compatible header/footer template HTML string. */
function buildPuppeteerHFHtml(htmlContent: string, heightMm: number, marginMm: number, data: Record<string, any>): string {
  const filled = fillHFPlaceholders(htmlContent, data);
  return `<div style="font-size:11px;padding:2px ${marginMm}mm;width:100%;box-sizing:border-box;height:${heightMm}mm;overflow:hidden;font-family:Arial,sans-serif;line-height:1.4;">${filled}</div>`;
}

/** Render one HTML string to a PDF buffer using a Puppeteer page. */
async function renderHtmlToPdf(
  browser: any, html: string, format: string, margin: string,
  hfOpts?: { displayHeaderFooter?: boolean; headerTemplate?: string; footerTemplate?: string; marginTop?: string; marginBottom?: string }
): Promise<Buffer> {
  const pg = await browser.newPage();
  try {
    await pg.setContent(html, { waitUntil: 'load' });
    const bytes = await pg.pdf({
      format,
      printBackground: true,
      ...(hfOpts?.displayHeaderFooter ? {
        displayHeaderFooter: true,
        headerTemplate: hfOpts.headerTemplate ?? '<div></div>',
        footerTemplate: hfOpts.footerTemplate ?? '<div></div>',
      } : {}),
      margin: {
        top: hfOpts?.marginTop ?? margin,
        bottom: hfOpts?.marginBottom ?? margin,
        left: margin,
        right: margin,
      },
    });
    return Buffer.from(bytes);
  } finally {
    await pg.close().catch(() => {});
  }
}

// ── POST /v1/pdf-render — multi-template composition ─────────────────────────
//
//  Body:
//    {
//      "templates": [
//        { "id": 1,              "data": { ... } },
//        { "id": "Cover Letter", "data": { ... } }
//      ],
//      "shared_data": { "companyName": "Acme" }   // merged into every template
//    }
//
//  All rendered HTML bodies are joined with CSS page-breaks → one Puppeteer pass.
//  Page format is taken from the first template; override with ?format=Letter.
//  ?debug=1 returns JSON with per-template rendered HTML instead of a PDF.

router.post('/', requireApiKey, async (req: Request, res: Response) => {
  try {
    const userId = req.apiKeyUserId!;
    const { templates: templateList, shared_data: sharedData = {}, header_config: reqHeader, footer_config: reqFooter } = req.body ?? {};

    if (!Array.isArray(templateList) || templateList.length === 0) {
      return res.status(400).json({
        error: 'Body must include "templates": [{ id, data? }, …]',
      });
    }

    const debugMode = req.query.debug === '1';
    const formatOverride = req.query.format as string | undefined;

    // Per-template output: either an HTML body string or a raw PDF base64
    type OutputItem =
      | { kind: 'html'; body: string; pageSize?: string; marginMm?: number }
      | { kind: 'pdf'; base64: string };

    const outputItems: OutputItem[] = [];
    const debugPages: any[] = [];
    let firstPageSize: string | undefined;
    let firstMarginMm: number | undefined;
    const errors: { index: number; id: string | number; error: string }[] = [];

    for (let i = 0; i < templateList.length; i++) {
      const entry = templateList[i];
      const templateId = entry?.id;
      if (templateId == null) {
        errors.push({ index: i, id: templateId, error: 'Missing "id"' });
        continue;
      }

      const rec = await loadTemplateRecord(templateId, userId);
      if (!rec) {
        errors.push({ index: i, id: templateId, error: `Template "${templateId}" not found` });
        continue;
      }

      const { tpl, rRows, fRows } = rec;
      if (outputItems.length === 0 && errors.length === i) {
        firstPageSize = tpl.page_size;
        firstMarginMm = tpl.margin_mm;
      }

      // PDF-background templates: embed the original PDF pages directly — no HTML rendering
      if (tpl.original_format === 'pdf') {
        const pdfBase64 = extractPdfBase64(tpl.html_content ?? '');
        if (!pdfBase64) {
          errors.push({ index: i, id: templateId, error: `Template "${templateId}" is marked as PDF but has no PDF data` });
          continue;
        }
        if (debugMode) {
          debugPages.push({ index: i, id: templateId, name: tpl.name, html: '', steps: { type: 'pdf-background', pages: (tpl.html_content ?? '').match(/<!--PDF_PAGES:(\d+)-->/)?.[ 1] ?? 'unknown' } });
        } else {
          outputItems.push({ kind: 'pdf', base64: pdfBase64 });
        }
        continue;
      }

      const rawData = { ...sharedData, ...(entry.data ?? {}), ...buildSystemData(tpl.name) };
      const { merged, missing } = mergeWithDefaults(rawData, fRows, tpl.html_content ?? '');
      if (missing.length) {
        errors.push({ index: i, id: templateId, error: `Missing required fields: ${missing.join(', ')}` });
        continue;
      }

      const rules = buildRules(rRows);
      const rendered = renderTemplate(tpl.html_content, rules, merged, debugMode);

      if (debugMode) {
        debugPages.push({ index: i, id: templateId, name: tpl.name, ...(rendered as object) });
      } else {
        outputItems.push({ kind: 'html', body: extractBody(rendered as string), pageSize: tpl.page_size, marginMm: tpl.margin_mm });
      }
    }

    if (debugMode) {
      return res.json({ pages: debugPages, errors });
    }

    if (errors.length && outputItems.length === 0) {
      return res.status(400).json({ error: 'All templates failed to render', details: errors });
    }

    const BASE_STYLES = `
      * { box-sizing: border-box; }
      body { font-family: Arial, sans-serif; font-size: 14px; line-height: 1.5; color: #111; margin: 0; padding: 0; }
      h1 { font-size: 22px; font-weight: 700; margin: 0.5em 0 0.3em; }
      h2 { font-size: 18px; font-weight: 700; margin: 0.4em 0 0.25em; }
      h3 { font-size: 15px; font-weight: 600; margin: 0.3em 0 0.2em; }
      p  { margin: 0 0 0.35em 0; }
      ul, ol { margin: 0 0 0.35em 1.5em; padding: 0; }
      table { border-collapse: collapse; width: 100%; margin-bottom: 0.75em; }
      td, th { border: 1px solid #ccc; padding: 4px 8px; vertical-align: top; }
      th { background: #f4f4f4; font-weight: 600; }
      img { max-width: 100%; height: auto; }
    `;
    const pageBreak = '<div style="page-break-after:always;break-after:page;"></div>';

    const hasPdfTemplates = outputItems.some(o => o.kind === 'pdf');

    const { PDFDocument } = await import('pdf-lib');

    if (!hasPdfTemplates) {
      // ── All-HTML path: single puppeteer render, two-pass when page count is needed ──
      const composedBody = outputItems.map(o => (o as { body: string }).body).join(pageBreak);
      const format = formatOverride ?? pageFormat(firstPageSize);
      const margin = marginStr(firstMarginMm);
      let composedHtml = buildFullHtml(composedBody, BASE_STYLES);

      let browser: any;
      try { browser = await launchBrowser(); }
      catch (e: any) { return res.status(500).json({ error: 'PDF engine failed to start', detail: e.message }); }

      try {
        // If page count is used, do a first render to discover total pages, then re-render with the number
        const hCfgM = reqHeader as HFConfig | undefined;
        const fCfgM = reqFooter as HFConfig | undefined;
        const hRepeatM = hCfgM?.enabled && hCfgM.repeatOnEachPage;
        const fRepeatM = fCfgM?.enabled && fCfgM.repeatOnEachPage;
        const marginMmNum = firstMarginMm ?? 20;
        const hfOpts = (hRepeatM || fRepeatM) ? {
          displayHeaderFooter: true,
          headerTemplate: hRepeatM && hCfgM!.htmlContent ? buildPuppeteerHFHtml(hCfgM!.htmlContent, hCfgM!.heightMm, marginMmNum, sharedData) : '<div></div>',
          footerTemplate: fRepeatM && fCfgM!.htmlContent ? buildPuppeteerHFHtml(fCfgM!.htmlContent, fCfgM!.heightMm, marginMmNum, sharedData) : '<div></div>',
          marginTop: hRepeatM ? `${hCfgM!.heightMm + marginMmNum}mm` : margin,
          marginBottom: fRepeatM ? `${fCfgM!.heightMm + marginMmNum}mm` : margin,
        } : undefined;

        if (composedHtml.includes(PAGE_COUNT_SENTINEL)) {
          const firstPassBuf = await renderHtmlToPdf(browser, composedHtml, format, margin);
          const tmpDoc = await PDFDocument.load(firstPassBuf);
          const totalPages = tmpDoc.getPageCount();
          composedHtml = composedHtml.split(PAGE_COUNT_SENTINEL).join(String(totalPages));
        }
        const pdfBuffer = await renderHtmlToPdf(browser, composedHtml, format, margin, hfOpts);
        res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="composed.pdf"', 'Content-Length': pdfBuffer.length, ...(errors.length ? { 'X-Skipped-Templates': errors.length.toString() } : {}) });
        res.send(pdfBuffer);
      } finally {
        await browser.close().catch(() => {});
      }
      return;
    }

    // ── Mixed path: segment HTML groups and PDF items, merge with pdf-lib ────────
    type Segment =
      | { kind: 'html-group'; bodies: string[]; pageSize?: string; marginMm?: number }
      | { kind: 'pdf'; base64: string };

    const segments: Segment[] = [];
    for (const item of outputItems) {
      if (item.kind === 'html') {
        const last = segments[segments.length - 1];
        if (last && last.kind === 'html-group') {
          last.bodies.push(item.body);
        } else {
          segments.push({ kind: 'html-group', bodies: [item.body], pageSize: item.pageSize, marginMm: item.marginMm });
        }
      } else {
        segments.push({ kind: 'pdf', base64: item.base64 });
      }
    }

    const needsPageNumbers = segments.some(s => s.kind === 'html-group' && s.bodies.join('').includes('dih-sys-page-number'));
    const needsPageCount   = segments.some(s => s.kind === 'html-group' && s.bodies.join('').includes(PAGE_COUNT_SENTINEL));
    const needsTwoPass = needsPageNumbers || needsPageCount;

    // Phase 1 (optional): count pages per segment so we know the page offset for each HTML segment
    // and the grand total for page count placeholders
    const segmentPageCounts: number[] = [];
    let totalPages = 0;

    if (needsTwoPass) {
      let countBrowser: any;
      try { countBrowser = await launchBrowser(); }
      catch (e: any) { return res.status(500).json({ error: 'PDF engine failed to start', detail: e.message }); }
      try {
        for (const seg of segments) {
          if (seg.kind === 'pdf') {
            const bytes = Buffer.from(seg.base64, 'base64');
            const srcDoc = await PDFDocument.load(bytes);
            const cnt = srcDoc.getPageCount();
            segmentPageCounts.push(cnt);
            totalPages += cnt;
          } else {
            const html = buildFullHtml(seg.bodies.join(pageBreak), BASE_STYLES);
            const fmt  = formatOverride ?? pageFormat(seg.pageSize);
            const marg = marginStr(seg.marginMm);
            const pdfBuf = await renderHtmlToPdf(countBrowser, html, fmt, marg);
            const srcDoc = await PDFDocument.load(pdfBuf);
            const cnt = srcDoc.getPageCount();
            segmentPageCounts.push(cnt);
            totalPages += cnt;
          }
        }
      } finally {
        await countBrowser.close().catch(() => {});
      }
    }

    // Compute H/F options for the mixed path
    const mixedHCfg = reqHeader as HFConfig | undefined;
    const mixedFCfg = reqFooter as HFConfig | undefined;
    const mixedHRepeat = mixedHCfg?.enabled && mixedHCfg.repeatOnEachPage;
    const mixedFRepeat = mixedFCfg?.enabled && mixedFCfg.repeatOnEachPage;
    const mixedMarginMm = firstMarginMm ?? 20;
    const mixedHfOpts = (mixedHRepeat || mixedFRepeat) ? {
      displayHeaderFooter: true,
      headerTemplate: mixedHRepeat && mixedHCfg!.htmlContent ? buildPuppeteerHFHtml(mixedHCfg!.htmlContent, mixedHCfg!.heightMm, mixedMarginMm, sharedData) : '<div></div>',
      footerTemplate: mixedFRepeat && mixedFCfg!.htmlContent ? buildPuppeteerHFHtml(mixedFCfg!.htmlContent, mixedFCfg!.heightMm, mixedMarginMm, sharedData) : '<div></div>',
      marginTop: mixedHRepeat ? `${mixedHCfg!.heightMm + mixedMarginMm}mm` : undefined,
      marginBottom: mixedFRepeat ? `${mixedFCfg!.heightMm + mixedMarginMm}mm` : undefined,
    } : undefined;

    // Phase 2: final render — inject page offset (counter-reset) and total page count
    const finalDoc = await PDFDocument.create();
    let browser: any;
    try { browser = await launchBrowser(); }
    catch (e: any) { return res.status(500).json({ error: 'PDF engine failed to start', detail: e.message }); }

    try {
      let cumulativePages = 0;
      for (let i = 0; i < segments.length; i++) {
        const seg = segments[i];
        if (seg.kind === 'pdf') {
          try {
            const pdfBytes = Buffer.from(seg.base64, 'base64');
            const srcDoc = await PDFDocument.load(pdfBytes);
            const copied = await finalDoc.copyPages(srcDoc, srcDoc.getPageIndices());
            copied.forEach(p => finalDoc.addPage(p));
            cumulativePages += segmentPageCounts.length ? segmentPageCounts[i] : srcDoc.getPageCount();
          } catch (e: any) {
            console.error('[pdf-render] failed to merge PDF template:', e.message);
          }
        } else {
          let bodyStr = seg.bodies.join(pageBreak);
          // Replace page count sentinel with actual total (or leave as-is if no two-pass)
          if (needsPageCount) bodyStr = bodyStr.split(PAGE_COUNT_SENTINEL).join(String(totalPages));
          const fmt  = formatOverride ?? pageFormat(seg.pageSize);
          const marg = marginStr(seg.marginMm);
          // Inject counter-reset so page numbers continue from the correct offset
          const segHtml = buildFullHtml(bodyStr, BASE_STYLES, cumulativePages);
          const pdfBytes = await renderHtmlToPdf(browser, segHtml, fmt, marg, mixedHfOpts);
          const srcDoc = await PDFDocument.load(pdfBytes);
          const copied = await finalDoc.copyPages(srcDoc, srcDoc.getPageIndices());
          copied.forEach(p => finalDoc.addPage(p));
          cumulativePages += segmentPageCounts.length ? segmentPageCounts[i] : srcDoc.getPageCount();
        }
      }
    } finally {
      await browser.close().catch(() => {});
    }

    const finalBytes = await finalDoc.save();
    const finalBuffer = Buffer.from(finalBytes);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="composed.pdf"', 'Content-Length': finalBuffer.length, ...(errors.length ? { 'X-Skipped-Templates': errors.length.toString() } : {}) });
    res.send(finalBuffer);
  } catch (err: any) {
    console.error('[pdf-render] multi-template error:', err);
    res.status(500).json({ error: 'PDF generation failed', detail: err.message ?? String(err) });
  }
});

// ── POST /v1/pdf-render/:templateId — single template (unchanged behaviour) ───

router.post('/:templateId', requireApiKey, async (req: Request, res: Response) => {
  try {
    const userId = req.apiKeyUserId!;
    const { templateId } = req.params;
    const data: Record<string, any> = req.body?.data ?? req.body ?? {};

    const rec = await loadTemplateRecord(templateId, userId);
    if (!rec) {
      return res.status(404).json({
        error: `Template "${templateId}" not found. Use the numeric id or the exact template name.`,
      });
    }

    const { tpl, rRows, fRows, headerConfig, footerConfig } = rec;
    const rawData = { ...data, ...buildSystemData(tpl.name) };
    const { merged, missing } = mergeWithDefaults(rawData, fRows, tpl.html_content ?? '');
    if (missing.length) {
      return res.status(400).json({ error: 'Missing required fields', fields: missing });
    }

    const rules = buildRules(rRows);
    const debugMode = req.query.debug === '1';
    const rendered = renderTemplate(tpl.html_content, rules, merged, debugMode);

    if (debugMode) return res.json(rendered);

    const filledHtml = rendered as string;
    const fmt    = pageFormat(tpl.page_size);
    const margin = marginStr(tpl.margin_mm);
    const marginMmNum = tpl.margin_mm ?? 20;

    // Compute header/footer puppeteer options
    const hCfg = headerConfig as HFConfig | null;
    const fCfg = footerConfig as HFConfig | null;
    const hRepeat = hCfg?.enabled && hCfg.repeatOnEachPage;
    const fRepeat = fCfg?.enabled && fCfg.repeatOnEachPage;
    const singleHfOpts = (hRepeat || fRepeat) ? {
      displayHeaderFooter: true,
      headerTemplate: hRepeat && hCfg!.htmlContent ? buildPuppeteerHFHtml(hCfg!.htmlContent, hCfg!.heightMm, marginMmNum, merged) : '<div></div>',
      footerTemplate: fRepeat && fCfg!.htmlContent ? buildPuppeteerHFHtml(fCfg!.htmlContent, fCfg!.heightMm, marginMmNum, merged) : '<div></div>',
      marginTop: hRepeat ? `${hCfg!.heightMm + marginMmNum}mm` : undefined,
      marginBottom: fRepeat ? `${fCfg!.heightMm + marginMmNum}mm` : undefined,
    } : undefined;

    // Non-repeating header/footer: inject as first/last body element
    let finalHtml = filledHtml;
    if (hCfg?.enabled && !hCfg.repeatOnEachPage && hCfg.htmlContent) {
      const hBar = `<div style="width:100%;height:${hCfg.heightMm}mm;overflow:hidden;margin-bottom:4px;">${fillHFPlaceholders(hCfg.htmlContent, merged)}</div>`;
      finalHtml = finalHtml.replace('<body>', `<body>${hBar}`);
    }
    if (fCfg?.enabled && !fCfg.repeatOnEachPage && fCfg.htmlContent) {
      const fBar = `<div style="width:100%;height:${fCfg.heightMm}mm;overflow:hidden;margin-top:4px;">${fillHFPlaceholders(fCfg.htmlContent, merged)}</div>`;
      finalHtml = finalHtml.replace('</body>', `${fBar}</body>`);
    }

    let browser: any;
    try {
      browser = await launchBrowser();
    } catch (launchErr: any) {
      return res.status(500).json({ error: 'PDF engine failed to start', detail: launchErr.message });
    }

    try {
      const pdfBuffer = await renderHtmlToPdf(browser, finalHtml, fmt, margin, singleHfOpts);
      const safeName = tpl.name.replace(/[^a-z0-9]/gi, '_');
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${safeName}.pdf"`,
        'Content-Length': pdfBuffer.length,
      });
      res.send(pdfBuffer);
    } finally {
      await browser.close().catch(() => {});
    }
  } catch (err: any) {
    console.error('[pdf-render] unhandled error:', err);
    res.status(500).json({ error: 'PDF generation failed', detail: err.message ?? String(err) });
  }
});

export default router;
