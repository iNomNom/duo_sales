// Pure helpers for the notes feature: sanitization, backward-compatible
// plain-text <-> HTML conversion, search match highlighting & snippet
// indexing, ordering, and masonry estimation.
import DOMPurify from 'dompurify';

// ── Collections ──────────────────────────────────────────────────────────────
export const COLLECTIONS = {
  notes: 'Notes',
  archive: 'Archive',
  trash: 'Trash',
};

export function inCollection(note, collection) {
  if (note.isTrashed) return collection === 'trash';
  switch (collection) {
    case 'notes': return !note.isArchived;
    case 'archive': return note.isArchived;
    default: return false;
  }
}

// ── Sanitization & Legacy Backward Compatibility ─────────────────────────────
let purifyConfigured = false;
function ensurePurifyConfigured() {
  if (purifyConfigured || typeof DOMPurify?.addHook !== 'function') return;
  purifyConfigured = true;
  DOMPurify.addHook('uponSanitizeElement', (node, data) => {
    if (data.tagName === 'input') {
      const type = (node.getAttribute?.('type') || '').toLowerCase();
      const parentLi = node.closest ? node.closest('li[data-type="taskItem"]') : null;
      if (type !== 'checkbox' || !parentLi) {
        node.parentNode && node.parentNode.removeChild(node);
      }
    }
  });
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'INPUT') {
      const keep = new Set(['type', 'checked', 'disabled']);
      Array.from(node.attributes || []).forEach(attr => {
        if (!keep.has(attr.name.toLowerCase())) node.removeAttribute(attr.name);
      });
    }
    if (node.tagName === 'A') {
      const href = node.getAttribute('href') || '';
      if (href && !/^(https?:|mailto:|tel:|\/|#)/i.test(href.trim())) {
        node.removeAttribute('href');
      }
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer nofollow');
    }
  });
}

const PURIFY_CONFIG = {
  ALLOWED_TAGS: [
    'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'mark',
    'code', 'pre', 'blockquote', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4',
    'hr', 'a', 'div', 'span', 'label', 'input',
  ],
  ALLOWED_ATTR: [
    'href', 'target', 'rel', 'data-type', 'data-checked',
    'type', 'checked', 'disabled', 'class',
  ],
  ALLOW_DATA_ATTR: false,
};

export function sanitizeNoteHtml(html) {
  if (!html || typeof html !== 'string') return '';
  if (typeof DOMPurify?.sanitize === 'function') {
    ensurePurifyConfigured();
    return DOMPurify.sanitize(html, PURIFY_CONFIG);
  }
  return html;
}

export function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Convert legacy plain-text notes (stored before rich-text upgrade) into TipTap HTML.
export function plainTextToHtml(text) {
  if (!text || typeof text !== 'string') return '';
  const normalized = text.replace(/\r\n/g, '\n');
  if (!normalized.trim()) return '';
  return normalized
    .split('\n')
    .map(line => (line.length ? `<p>${escapeHtml(line)}</p>` : '<p><br></p>'))
    .join('');
}

export function hasStructuralContent(html) {
  if (!html || typeof html !== 'string') return false;
  return /<(ul|ol|pre|blockquote|hr|h[1-6])\b/i.test(html);
}

// Returns sanitized HTML suitable for TipTap editor,
// transparently upgrading legacy plain-text notes on read.
export function noteToEditableHtml(note) {
  if (!note) return '';
  if (note.contentHtml && note.contentHtml.trim()) {
    return sanitizeNoteHtml(note.contentHtml);
  }
  if (note.body && note.body.trim()) {
    return plainTextToHtml(note.body);
  }
  return '';
}

export function noteToCardHtml(note) {
  return noteToEditableHtml(note);
}

export function htmlToPlainText(html) {
  if (!html || typeof html !== 'string') return '';
  const safe = sanitizeNoteHtml(html);
  if (typeof document !== 'undefined') {
    const tmp = document.createElement('div');
    tmp.innerHTML = safe
      .replace(/<\s*br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|h[1-6]|li|blockquote|pre)>/gi, '\n');
    return (tmp.textContent || '')
      .replace(/\r\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  return safe
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|blockquote|pre)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function getSearchableBody(note) {
  if (!note) return '';
  if (note.body && note.body.trim()) return note.body;
  if (note.contentHtml && note.contentHtml.trim()) return htmlToPlainText(note.contentHtml);
  return '';
}

// Safely highlight matches inside HTML text nodes without corrupting tags or markup.
export function highlightHtml(html, query) {
  const safe = sanitizeNoteHtml(html);
  const q = (query || '').trim();
  if (!safe || !q || typeof document === 'undefined') return safe;

  const container = document.createElement('div');
  container.innerHTML = safe;
  const lowerQ = q.toLowerCase();

  const walk = (node) => {
    const children = Array.from(node.childNodes);
    for (const child of children) {
      if (child.nodeType === 3) {
        const text = child.nodeValue || '';
        const lower = text.toLowerCase();
        if (!lower.includes(lowerQ)) continue;

        const frag = document.createDocumentFragment();
        let idx = 0;
        while (idx < text.length) {
          const hit = lower.indexOf(lowerQ, idx);
          if (hit === -1) {
            frag.appendChild(document.createTextNode(text.slice(idx)));
            break;
          }
          if (hit > idx) {
            frag.appendChild(document.createTextNode(text.slice(idx, hit)));
          }
          const mark = document.createElement('mark');
          mark.className = 'duo-search-hit';
          mark.textContent = text.slice(hit, hit + q.length);
          frag.appendChild(mark);
          idx = hit + q.length;
        }
        child.parentNode.replaceChild(frag, child);
      } else if (child.nodeType === 1 && child.tagName !== 'SCRIPT' && child.tagName !== 'STYLE') {
        walk(child);
      }
    }
  };

  walk(container);
  return container.innerHTML;
}

// ── Ordering ─────────────────────────────────────────────────────────────────
export function compareNotes(a, b) {
  if (!!a.isPinned !== !!b.isPinned) return a.isPinned ? -1 : 1;
  const ao = a.sortOrder != null ? a.sortOrder : 0;
  const bo = b.sortOrder != null ? b.sortOrder : 0;
  if (ao !== bo) return ao - bo;
  return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
}

export function sortNotes(list) {
  return [...list].sort(compareNotes);
}

// ── Search & Match Snippets ──────────────────────────────────────────────────
export function matchesQuery(note, query) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return true;
  const title = (note.title || '').toLowerCase();
  const body = getSearchableBody(note).toLowerCase();
  return title.includes(q) || body.includes(q);
}

export function filterNotes(list, query) {
  return query && query.trim() ? list.filter(n => matchesQuery(n, query)) : list;
}

export function highlightSegments(text, query) {
  const str = String(text || '');
  const q = (query || '').trim().toLowerCase();
  if (!q) return [{ text: str, hit: false }];
  const segments = [];
  const lower = str.toLowerCase();
  let i = 0;
  while (i < str.length) {
    const hit = lower.indexOf(q, i);
    if (hit === -1) { segments.push({ text: str.slice(i), hit: false }); break; }
    if (hit > i) segments.push({ text: str.slice(i, hit), hit: false });
    segments.push({ text: str.slice(hit, hit + q.length), hit: true });
    i = hit + q.length;
  }
  return segments.length ? segments : [{ text: str, hit: false }];
}

// Extract clickable match snippets with exact occurrence indices so clicking a
// snippet opens the note and scrolls straight to that match in the editor.
export function extractMatchSnippets(note, query, optsOrMax = {}) {
  const maxSnippets = typeof optsOrMax === 'number'
    ? optsOrMax
    : (optsOrMax.maxSnippets ?? 4);
  const contextChars = typeof optsOrMax === 'object' && optsOrMax.contextChars != null
    ? optsOrMax.contextChars
    : 28;

  const q = (query || '').trim();
  if (!q) {
    return {
      snippets: [],
      totalBodyMatches: 0,
      totalTitleMatches: 0,
      bodyMatches: 0,
      titleMatches: 0,
    };
  }

  const lowerQ = q.toLowerCase();
  const title = note.title || '';
  const body = getSearchableBody(note);

  let totalTitleMatches = 0;
  if (title) {
    const lt = title.toLowerCase();
    let pos = 0;
    while (pos < lt.length) {
      const hit = lt.indexOf(lowerQ, pos);
      if (hit === -1) break;
      totalTitleMatches += 1;
      pos = hit + q.length;
    }
  }

  const snippets = [];
  let totalBodyMatches = 0;
  if (body) {
    const lb = body.toLowerCase();
    let pos = 0;
    while (pos < lb.length) {
      const hit = lb.indexOf(lowerQ, pos);
      if (hit === -1) break;
      if (snippets.length < maxSnippets) {
        const start = Math.max(0, hit - contextChars);
        const end = Math.min(body.length, hit + q.length + contextChars);
        const prefix = (start > 0 ? '…' : '') + body.slice(start, hit).replace(/\s+/g, ' ');
        const match = body.slice(hit, hit + q.length);
        const suffix = body.slice(hit + q.length, end).replace(/\s+/g, ' ') + (end < body.length ? '…' : '');
        snippets.push({
          key: `body-${totalBodyMatches}`,
          location: 'body',
          occurrenceIndex: totalBodyMatches,
          prefix,
          match,
          suffix,
        });
      }
      totalBodyMatches += 1;
      pos = hit + q.length;
    }
  }

  return {
    snippets,
    totalBodyMatches,
    totalTitleMatches,
    bodyMatches: totalBodyMatches,
    titleMatches: totalTitleMatches,
  };
}

// ── Masonry estimation ───────────────────────────────────────────────────────
export function estimateCardHeight(note, width) {
  const inner = Math.max(120, width - 32);
  const charsPerLine = Math.max(12, Math.floor(inner / 7.6));
  const title = note.title || '';
  const body = getSearchableBody(note);
  const lines = text => text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil((l.length || 1) / charsPerLine)), 0);
  const titleLines = title ? lines(title) : 0;
  const bodyLines = body ? Math.min(lines(body), 10) : 1;
  const footer = 40;
  const edited = 22;
  return 44 + titleLines * 21 + bodyLines * 20 + footer + edited;
}

export function splitIntoColumns(ordered, cols, width) {
  const columns = Array.from({ length: cols }, () => []);
  const heights = new Array(cols).fill(0);
  ordered.forEach((note, index) => {
    let target = 0;
    for (let c = 1; c < cols; c++) if (heights[c] < heights[target]) target = c;
    columns[target].push({ note, index });
    heights[target] += estimateCardHeight(note, width);
  });
  return columns;
}

export function columnsForWidth(width, minCardWidth) {
  if (width <= 0) return 1;
  return Math.max(1, Math.min(6, Math.floor((width + 12) / (minCardWidth + 12))));
}

// ── Misc ─────────────────────────────────────────────────────────────────────
function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function sameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export function formatEdited(iso) {
  if (!iso) return '';
  const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z');
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  if (sameDay(startOfDay(d), startOfDay(now))) {
    return `Edited ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  }
  return `Edited ${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}`;
}

export function titleOf(note) {
  return (note.title || '').trim();
}

export function previewOf(note) {
  return getSearchableBody(note);
}

// ── Local Drafts & Offline Sync Helpers ──────────────────────────────────────
export const LOCAL_DRAFT_PREFIX = 'draft-';

export function isLocalDraftId(id) {
  return typeof id === 'string' && id.startsWith(LOCAL_DRAFT_PREFIX);
}

export function makeLocalDraftId() {
  return `${LOCAL_DRAFT_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function isRetryableSyncError(err) {
  if (!err) return true;
  if (!err.response) return true;
  const status = err.response.status;
  return status >= 500 || status === 408 || status === 429;
}
