// Unit tests for notes pure helpers (ordering, search, snippets, sanitization, legacy compatibility).
import {
  inCollection, sortNotes, filterNotes, highlightSegments, highlightHtml,
  extractMatchSnippets, estimateCardHeight, splitIntoColumns,
  columnsForWidth, formatEdited, plainTextToHtml, noteToEditableHtml,
  noteToCardHtml, sanitizeNoteHtml,
} from './notesUtils';

const mk = (over = {}) => ({
  id: 1, title: '', body: '', contentHtml: '', color: 'default', isPinned: false,
  isArchived: false, isTrashed: false,
  sortOrder: 0, createdAt: '2026-01-01T10:00:00.000Z', updatedAt: '2026-01-01T10:00:00.000Z',
  ...over,
});

describe('collection membership', () => {
  it('keeps trash fully isolated', () => {
    const trashed = mk({ isTrashed: true });
    expect(inCollection(trashed, 'notes')).toBe(false);
    expect(inCollection(trashed, 'archive')).toBe(false);
    expect(inCollection(trashed, 'trash')).toBe(true);
  });

  it('separates archived notes', () => {
    const archived = mk({ isArchived: true });
    expect(inCollection(archived, 'notes')).toBe(false);
    expect(inCollection(archived, 'archive')).toBe(true);
  });
});

describe('ordering', () => {
  it('pinned notes sort before unpinned, then by sortOrder', () => {
    const a = mk({ id: 1, sortOrder: 20 });
    const b = mk({ id: 2, sortOrder: 10 });
    const c = mk({ id: 3, isPinned: true, sortOrder: 50 });
    expect(sortNotes([a, b, c]).map(n => n.id)).toEqual([3, 2, 1]);
  });

  it('uses updatedAt as a deterministic tiebreaker (newest first)', () => {
    const a = mk({ id: 1, updatedAt: '2026-01-02T00:00:00.000Z' });
    const b = mk({ id: 2, updatedAt: '2026-01-01T00:00:00.000Z' });
    expect(sortNotes([b, a]).map(n => n.id)).toEqual([1, 2]);
  });
});

describe('backward compatibility & sanitization', () => {
  it('converts legacy plain text notes into clean paragraph HTML', () => {
    const legacy = mk({ body: 'Line <one>\nLine two\n\nPara two' });
    const html = noteToEditableHtml(legacy);
    expect(html).toContain('<p>Line &lt;one&gt;</p>');
    expect(html).toContain('<p>Line two</p>');
    expect(html).toContain('<p><br></p>');
    expect(html).toContain('<p>Para two</p>');
  });

  it('strips unsafe scripts while preserving TipTap formatting and checklists', () => {
    const dirty = '<p>Safe</p><script>alert(1)</script><ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked onclick="alert(1)"><span></span></label><div><p>Done</p></div></li></ul><input type="text" value="bad">';
    const clean = sanitizeNoteHtml(dirty);
    expect(clean).not.toContain('<script>');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('type="text"');
    expect(clean).toContain('data-type="taskList"');
    expect(clean).toContain('type="checkbox"');
  });

  it('renders safe card preview HTML for both legacy and rich notes', () => {
    expect(noteToCardHtml(mk({ body: 'Hello\nWorld' }))).toContain('<p>Hello</p><p>World</p>');
    expect(plainTextToHtml('')).toBe('');
  });
});

describe('search, HTML highlight & match snippets', () => {
  const notes = [
    mk({ id: 1, title: 'Shopping list', body: 'milk and eggs\nalmond milk later' }),
    mk({ id: 2, title: 'Meeting', body: 'discuss the SHOPPING budget' }),
    mk({ id: 3, title: 'Ideas', body: 'portfolio project' }),
  ];

  it('matches case-insensitively across title and body', () => {
    expect(filterNotes(notes, 'shopping').map(n => n.id)).toEqual([1, 2]);
  });

  it('splits plain text around matches safely', () => {
    const segs = highlightSegments('Go Shopping today', 'shopping');
    expect(segs).toEqual([
      { text: 'Go ', hit: false },
      { text: 'Shopping', hit: true },
      { text: ' today', hit: false },
    ]);
  });

  it('highlights matches inside rich HTML text nodes without breaking tag attributes', () => {
    const html = '<p class="milk">Buy <strong>milk</strong> today</p>';
    const highlighted = highlightHtml(html, 'milk');
    expect(highlighted).toContain('class="milk"');
    expect(highlighted).toContain('<mark class="duo-search-hit">milk</mark>');
  });

  it('extracts indexed body match snippets for jump-to-match clicking', () => {
    const longBody = `${'intro '.repeat(25)}target one and middle text ${'gap '.repeat(20)}target two end`;
    const note = mk({ title: 'Target Title', body: longBody });
    const res = extractMatchSnippets(note, 'target', 4);
    expect(res.titleMatches).toBe(1);
    expect(res.bodyMatches).toBe(2);
    expect(res.snippets).toHaveLength(2);
    expect(res.snippets[0].occurrenceIndex).toBe(0);
    expect(res.snippets[1].occurrenceIndex).toBe(1);
    expect(res.snippets[1].match).toBe('target');
  });
});

describe('masonry estimation', () => {
  it('grows with content and clamps long bodies', () => {
    const short = mk({ body: 'hi' });
    const long = mk({ body: Array(80).fill('a long line of text here').join('\n') });
    const hShort = estimateCardHeight(short, 240);
    const hLong = estimateCardHeight(long, 240);
    expect(hLong).toBeGreaterThan(hShort);
    expect(hLong).toBeLessThan(hShort + 400);
  });

  it('balances columns shortest-first while preserving order', () => {
    const notes = [1, 2, 3, 4, 5].map(i => mk({ id: i, body: 'x'.repeat(i * 40) }));
    const cols = splitIntoColumns(notes, 3, 240);
    const flat = cols.flat().map(c => c.note.id);
    expect(flat.slice().sort()).toEqual([1, 2, 3, 4, 5]);
    expect(cols).toHaveLength(3);
  });

  it('computes sensible column counts', () => {
    expect(columnsForWidth(300, 244)).toBe(1);
    expect(columnsForWidth(800, 244)).toBeGreaterThanOrEqual(2);
    expect(columnsForWidth(0, 244)).toBe(1);
  });
});

describe('formatEdited', () => {
  it('formats SQLite-style timestamps without crashing', () => {
    expect(formatEdited('2026-06-10 12:00:00')).toMatch(/Edited/);
    expect(formatEdited('2026-06-10T12:00:00.000Z')).toMatch(/Edited/);
    expect(formatEdited(null)).toBe('');
  });
});
