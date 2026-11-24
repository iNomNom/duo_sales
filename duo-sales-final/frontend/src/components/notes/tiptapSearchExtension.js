// TipTap extension wrapping prosemirror-search for in-editor match
// highlighting, match enumeration, Prev/Next navigation, and scroll-to-match.
import { Extension } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import {
  search,
  SearchQuery,
  setSearchState,
  getMatchHighlights,
} from 'prosemirror-search';

export const SearchHighlightExtension = Extension.create({
  name: 'searchHighlight',
  addProseMirrorPlugins() {
    return [search()];
  },
});

export function getEditorMatches(editor) {
  if (!editor || editor.isDestroyed || !editor.view) return [];
  const highlights = getMatchHighlights(editor.view.state);
  if (!highlights || typeof highlights.find !== 'function') return [];
  return highlights
    .find()
    .map(dec => ({ from: dec.from, to: dec.to }))
    .sort((a, b) => a.from - b.from || a.to - b.to);
}

export function scrollActiveMatchIntoView(editor, fallbackPos = null) {
  if (!editor || editor.isDestroyed || !editor.view) return;
  const run = () => {
    if (!editor || editor.isDestroyed || !editor.view) return;
    const root = editor.view.dom;
    const activeEl = root && root.querySelector('.ProseMirror-active-search-match');
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
      return;
    }
    if (fallbackPos != null) {
      try {
        const domAt = editor.view.domAtPos(fallbackPos);
        const node = domAt && domAt.node;
        const el = node && (node.nodeType === 1 ? node : node.parentElement);
        if (el && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
        }
      } catch {
        // Ignore out-of-range positions in headless/unmounted environments
      }
    }
  };
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => requestAnimationFrame(run));
  } else {
    run();
  }
}

export function selectMatchAtIndex(editor, index, { scroll = true, focusEditor = false } = {}) {
  const matches = getEditorMatches(editor);
  if (!matches.length) {
    return { total: 0, activeIndex: -1, matches: [] };
  }
  const safeIndex = ((index % matches.length) + matches.length) % matches.length;
  const match = matches[safeIndex];

  try {
    const tr = editor.view.state.tr.setSelection(
      TextSelection.create(editor.view.state.doc, match.from, match.to)
    );
    if (scroll) tr.scrollIntoView();
    editor.view.dispatch(tr);
    if (focusEditor) editor.view.focus();
    if (scroll) scrollActiveMatchIntoView(editor, match.from);
  } catch {
    // Ignore selection errors if doc updated concurrently
  }

  return { total: matches.length, activeIndex: safeIndex, matches };
}

export function applyEditorSearch(
  editor,
  queryStr,
  { activeIndex = 0, scroll = false, focusEditor = false } = {}
) {
  if (!editor || editor.isDestroyed || !editor.view) {
    return { total: 0, activeIndex: -1, matches: [] };
  }
  const term = (queryStr || '').trim();
  const sq = new SearchQuery({
    search: term,
    caseSensitive: false,
    literal: true,
  });

  const tr = setSearchState(editor.view.state.tr, sq);
  editor.view.dispatch(tr);

  if (!term) {
    return { total: 0, activeIndex: -1, matches: [] };
  }

  return selectMatchAtIndex(editor, activeIndex, { scroll, focusEditor });
}
