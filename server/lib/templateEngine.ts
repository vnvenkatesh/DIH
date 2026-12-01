/**
 * Template rendering engine.
 * Replaces placeholder chips, evaluates conditional blocks, expands loops,
 * then strips all editor markup before handing clean HTML to Puppeteer.
 */

interface RuleConfig {
  field?: string;
  operator?: string;
  value?: string | number | boolean;
  arrayField?: string;
}

interface Rule {
  blockId: string;
  ruleType: 'condition' | 'loop';
  ruleConfig: RuleConfig;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function resolvePath(data: Record<string, any>, path: string): any {
  return path.split('.').reduce((obj, key) => {
    if (obj == null) return undefined;
    const arrMatch = key.match(/^(\w+)\[(\d+)\]$/);
    if (arrMatch) return obj[arrMatch[1]]?.[parseInt(arrMatch[2], 10)];
    return obj[key];
  }, data);
}

function evaluateCondition(config: RuleConfig, data: Record<string, any>): boolean {
  if (!config.field) return true;
  const actual = resolvePath(data, config.field);
  const expected = config.value;
  const operator = config.operator ?? 'equals';
  switch (operator) {
    case 'equals':     return String(actual ?? '') === String(expected ?? '');
    case 'not_equals': return String(actual ?? '') !== String(expected ?? '');
    case 'contains':   return String(actual ?? '').includes(String(expected ?? ''));
    case 'not_empty':  return actual != null && actual !== '';
    case 'is_empty':   return actual == null || actual === '';
    case 'gt':         return Number(actual) > Number(expected);
    case 'lt':         return Number(actual) < Number(expected);
    default:           return Boolean(actual);
  }
}

/**
 * Find an element with data-block-id="blockId" using depth counting.
 * Supports any tag name: <p>, <td>, <tr>, <div>, <h1>–<h6>, <li>, etc.
 */
function findBlock(
  html: string,
  blockId: string
): { start: number; end: number; inner: string; tagName: string; openTagHtml: string } | null {
  const openPattern = new RegExp(`<([a-zA-Z][a-zA-Z0-9]*)[^>]*\\bdata-block-id="${escapeRegex(blockId)}"[^>]*>`, 'i');
  const match = openPattern.exec(html);
  if (!match) {
    console.warn(`[templateEngine] findBlock: no match for blockId="${blockId}"`);
    return null;
  }

  const tagName = match[1].toLowerCase();
  const openTag = `<${tagName}`;
  const closeTag = `</${tagName}>`;
  const htmlLower = html.toLowerCase();

  const openStart = match.index;
  let pos = openStart + match[0].length;
  let depth = 1;

  while (pos < html.length && depth > 0) {
    const nextOpen = htmlLower.indexOf(openTag, pos);
    const nextClose = htmlLower.indexOf(closeTag, pos);
    if (nextClose === -1) break;

    if (nextOpen !== -1 && nextOpen < nextClose) {
      depth++;
      pos = nextOpen + openTag.length;
    } else {
      depth--;
      if (depth === 0) {
        const end = nextClose + closeTag.length;
        return { start: openStart, end, inner: html.slice(openStart + match[0].length, nextClose), tagName, openTagHtml: match[0] };
      }
      pos = nextClose + closeTag.length;
    }
  }

  console.warn(`[templateEngine] findBlock: depth never reached 0 for blockId="${blockId}" tag="${tagName}"`);
  return null;
}

/**
 * Strip the visual rule-block header div (contenteditable="false") that the WYSIWYG editor
 * injects. For non-div targets (p, td, tr, etc.) this regex won't match, leaving content intact.
 */
function stripBlockHeader(inner: string): string {
  return inner.replace(/^\s*<div[^>]*\bcontenteditable="false"[^>]*>[\s\S]*?<\/div>\s*/i, '');
}

/** Replace placeholder chip spans AND raw {{field}} text with resolved data values */
function fillPlaceholders(html: string, data: Record<string, any>): string {
  // Replace chip-based placeholders (inserted via field picker)
  let result = html.replace(
    /<span[^>]*\bdata-placeholder="([^"]+)"[^>]*>[^<]*<\/span>/gi,
    (_match, field) => {
      // Page number: CSS counter handles display — emit a styled span
      if (field === '__sys_page_number__') return '<span class="dih-sys-page-number"></span>';
      // Page count: sentinel replaced post-render once total pages are known
      if (field === '__sys_page_count__') return `<span class="dih-sys-page-count">${PAGE_COUNT_SENTINEL}</span>`;
      const val = resolvePath(data, field);
      return val != null ? String(val) : '';
    }
  );
  // Also replace raw {{fieldName}} typed directly (not as a chip)
  result = result.replace(/\{\{([^}]+)\}\}/g, (_match, field) => {
    const f = field.trim();
    if (f === '__sys_page_number__') return '<span class="dih-sys-page-number"></span>';
    if (f === '__sys_page_count__') return `<span class="dih-sys-page-count">${PAGE_COUNT_SENTINEL}</span>`;
    const val = resolvePath(data, f);
    return val != null ? String(val) : _match;
  });
  return result;
}

/** Strip editor-only rule-badge superscripts so they don't appear in the output PDF */
function stripRuleBadges(html: string): string {
  return html.replace(/<sup[^>]*\bdata-rule-badge="[^"]*"[^>]*>[\s\S]*?<\/sup>/gi, '');
}

/** Remove blocks where the condition evaluates to false */
function applyConditions(html: string, rules: Rule[], data: Record<string, any>): string {
  for (const rule of rules.filter(r => r.ruleType === 'condition')) {
    const show = evaluateCondition(rule.ruleConfig, data);
    console.log(
      `[templateEngine] condition blockId="${rule.blockId}" ` +
      `field="${rule.ruleConfig.field}" op="${rule.ruleConfig.operator}" ` +
      `expected="${rule.ruleConfig.value}" actual="${resolvePath(data, rule.ruleConfig.field ?? '')}" ` +
      `→ show=${show}`
    );
    if (!show) {
      const block = findBlock(html, rule.blockId);
      if (block) {
        console.log(`[templateEngine] removing block "${rule.blockId}" (start=${block.start} end=${block.end})`);
        html = html.slice(0, block.start) + html.slice(block.end);
      } else {
        console.warn(`[templateEngine] block "${rule.blockId}" not found in HTML — cannot hide`);
      }
    }
  }
  return html;
}

/** Repeat block content for each item in an array field */
function expandLoops(html: string, rules: Rule[], data: Record<string, any>): string {
  for (const rule of rules.filter(r => r.ruleType === 'loop')) {
    const rawItems = resolvePath(data, rule.ruleConfig.arrayField ?? '') ?? [];
    // Guard: only iterate if the resolved value is actually an array
    const items: any[] = Array.isArray(rawItems) ? rawItems : [];
    console.log(`[templateEngine] loop blockId="${rule.blockId}" arrayField="${rule.ruleConfig.arrayField}" items=${items.length}`);
    const block = findBlock(html, rule.blockId);
    if (!block) continue;
    const innerContent = stripBlockHeader(block.inner);
    // Build a clean opening tag without the data-block-id so repeated rows don't trigger further processing
    const cleanOpenTag = block.openTagHtml.replace(/\s*data-block-id="[^"]*"/, '');
    const closeTag = `</${block.tagName}>`;
    const expanded = items.map((item, index) =>
      cleanOpenTag + fillPlaceholders(innerContent, { ...data, ...item, _item: item, _loopIndex: index }) + closeTag
    ).join('');
    html = html.slice(0, block.start) + expanded + html.slice(block.end);
  }
  return html;
}

/**
 * Expand rows/elements that carry data-loop-field="arrayPath" directly (no separate rule needed).
 * Handles <tr data-loop-field="items"> style inline loop annotations inserted by the Layout editor.
 */
function expandInlineLoops(html: string, data: Record<string, any>): string {
  // Match any opening tag that has data-loop-field (but NOT already processed)
  const re = /<([a-zA-Z][a-zA-Z0-9]*)[^>]*\bdata-loop-field="([^"]+)"[^>]*>/i;
  for (let safety = 0; safety < 50; safety++) {
    const m = re.exec(html);
    if (!m) break;

    const arrayField = m[2];
    // Inject a temporary data-block-id before the closing > so findBlock can locate it
    const injectAt = m.index + m[0].length - 1; // position of '>'
    const tempId = `_il${safety}`;
    const patched = html.slice(0, injectAt) + ` data-block-id="${tempId}"` + html.slice(injectAt);

    const block = findBlock(patched, tempId);
    if (!block) {
      // Avoid infinite loop — mark as processed
      html = html.slice(0, m.index) + m[0].replace('data-loop-field=', 'data-loopf-done=') + html.slice(m.index + m[0].length);
      continue;
    }

    const rawItems = resolvePath(data, arrayField) ?? [];
    const items: any[] = Array.isArray(rawItems) ? rawItems : [];
    console.log(`[templateEngine] inline-loop tag="${block.tagName}" arrayField="${arrayField}" items=${items.length}`);

    const innerContent = stripBlockHeader(block.inner);
    const cleanOpenTag = block.openTagHtml
      .replace(/\s*data-block-id="[^"]*"/, '')
      .replace(/\s*data-loop-field="[^"]*"/, '');
    const closeTag = `</${block.tagName}>`;

    const expanded = items.map((item, index) =>
      cleanOpenTag + fillPlaceholders(innerContent, { ...data, ...item, _item: item, _loopIndex: index }) + closeTag
    ).join('');

    html = patched.slice(0, block.start) + expanded + patched.slice(block.end);
  }
  return html;
}

/** Unwrap all remaining data-block-id elements: strip wrapper + header, keep inner content */
function unwrapBlocks(html: string): string {
  while (/\bdata-block-id="/.test(html)) {
    const match = /<([a-zA-Z][a-zA-Z0-9]*)[^>]*\bdata-block-id="([^"]*)"[^>]*>/.exec(html);
    if (!match) break;
    const blockId = match[2];
    const block = findBlock(html, blockId);
    if (!block) break; // safety — avoid infinite loop on malformed HTML
    html = html.slice(0, block.start) + stripBlockHeader(block.inner) + html.slice(block.end);
  }
  return html;
}

// Matches the editor's font-size (14px) and tight paragraph spacing so the PDF
// looks like the WYSIWYG preview.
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
  .dih-sys-page-number::before { content: counter(page); }
  .dih-sys-page-count { /* text content is the page count number, replaced before render */ }
`;

/** Sentinel injected into HTML for page count; replaced with the real number after PDF is rendered. */
export const PAGE_COUNT_SENTINEL = '\u0000SYS_PAGE_COUNT\u0000';

/** Extract the base64 PDF data from PDF-background html_content markers. Returns null if not a PDF template. */
export function extractPdfBase64(htmlContent: string): string | null {
  const m = htmlContent.match(/<!--PDF_DATA:([A-Za-z0-9+/=\r\n]+)-->/);
  return m ? m[1].replace(/[\r\n]/g, '') : null;
}

export function renderTemplate(
  htmlContent: string,
  rules: Rule[],
  data: Record<string, any>,
  debug = false
): string | { html: string; steps: Record<string, any> } {
  const htmlBlockIds = [...htmlContent.matchAll(/\bdata-block-id="([^"]+)"/g)].map(m => m[1]);
  const ruleBlockIds = rules.map(r => r.blockId);
  console.log(`[templateEngine] htmlBlockIds=${JSON.stringify(htmlBlockIds)} ruleBlockIds=${JSON.stringify(ruleBlockIds)}`);

  let html = htmlContent;
  html = expandLoops(html, rules, data);
  html = expandInlineLoops(html, data);
  html = applyConditions(html, rules, data);
  html = fillPlaceholders(html, data);
  html = stripRuleBadges(html);   // remove editor-only badge <sup> elements
  html = unwrapBlocks(html);

  const finalHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>${BASE_STYLES}</style>
</head>
<body>${html}</body>
</html>`;

  if (debug) {
    return {
      html: finalHtml,
      steps: {
        htmlBlockIds,
        ruleBlockIds,
        rules,
        data,
      },
    };
  }

  return finalHtml;
}

/**
 * Fill placeholders in header/footer HTML for Puppeteer's displayHeaderFooter mode.
 * Page number and page count map to Puppeteer's .pageNumber/.totalPages classes.
 */
export function fillHFPlaceholders(html: string, data: Record<string, any>): string {
  let result = html.replace(
    /<span[^>]*\bdata-placeholder="([^"]+)"[^>]*>[^<]*<\/span>/gi,
    (_match, field) => {
      if (field === '__sys_page_number__') return '<span class="pageNumber"></span>';
      if (field === '__sys_page_count__') return '<span class="totalPages"></span>';
      const val = resolvePath(data, field);
      return val != null ? String(val) : '';
    }
  );
  result = result.replace(/\{\{([^}]+)\}\}/g, (_match, field) => {
    const f = field.trim();
    if (f === '__sys_page_number__') return '<span class="pageNumber"></span>';
    if (f === '__sys_page_count__') return '<span class="totalPages"></span>';
    const val = resolvePath(data, f);
    return val != null ? String(val) : _match;
  });
  return result;
}
