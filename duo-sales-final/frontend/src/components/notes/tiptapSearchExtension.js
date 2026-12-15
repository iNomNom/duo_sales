// TipTap extension wrapping prosemirror-search's SearchQuery for in-editor match
// highlighting, match enumeration, Prev/Next navigation, and scroll-to-match
// without selecting matched text during editing.
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { SearchQuery } from 'prosemirror-search';

const searchPluginKey = new PluginKey('duoNoteSearch');

function findAllMatches(state, query) {
  if (!query || !query.valid) return [];
  const matches = [];
  const end = state.doc.content.size;
  for (let pos = 0; ;) {
    const next = query.findNext(state, pos, end);
    if (!next) break;
    matches.push({ from: next.from, to: next.to });
    pos = Math.max(next.to, pos + 1);
  }
  return matches;
}

function buildMatchDecorations(doc, matches, activeIndex) {
  if (!matches.length) return DecorationSet.empty;
  const decos = matches.map((m, idx) =>
    Decoration.inline(m.from, m.to, {
      class: idx === activeIndex
        ? 'ProseMirror-active-search-match'
        : 'ProseMirror-search-match',
    })
  );
  return DecorationSet.create(doc, decos);
}

function normalizeActiveIndex(index, total) {
  if (total <= 0) return -1;
  if (typeof index !== 'number' || Number.isNaN(index)) return 0;
  return ((index % total) + total) % total;
}

export const SearchHighlightExtension = Extension.create({
  name: 'searchHighlight',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: searchPluginKey,
        state: {
          init() {
            return {
              query: new SearchQuery({ search: '' }),
              matches: [],
              activeIndex: -1,
              deco: DecorationSet.empty,
            };
          },
          apply(tr, prev, _oldState, newState) {
            const meta = tr.getMeta(searchPluginKey);
            if (meta && meta.type === 'setQuery') {
              const query = meta.query || new SearchQuery({ search: '' });
              const matches = findAllMatches(newState, query);
              const activeIndex = matches.length
                ? normalizeActiveIndex(meta.activeIndex ?? 0, matches.length)
                : -1;
              return {
                query,
                matches,
                activeIndex,
                deco: buildMatchDecorations(newState.doc, matches, activeIndex),
              };
            }

            let matches = prev.matches;
            let activeIndex = prev.activeIndex;
            let changed = false;

            if (tr.docChanged) {
              matches = findAllMatches(newState, prev.query);
              if (!matches.length) {
                activeIndex = -1;
              } else {
                const prevActive = prev.activeIndex >= 0 ? prev.matches[prev.activeIndex] : null;
                let kept = -1;
                if (prevActive) {
                  const mappedFrom = tr.mapping.map(prevActive.from, 1);
                  const mappedTo = tr.mapping.map(prevActive.to, -1);
                  kept = matches.findIndex(m => m.from === mappedFrom && m.to === mappedTo);
                }
                if (kept !== -1) {
                  activeIndex = kept;
                } else {
                  const fallback = prev.activeIndex >= 0 ? prev.activeIndex : 0;
                  activeIndex = Math.min(fallback, matches.length - 1);
                }
              }
              changed = true;
            }

            if (meta && meta.type === 'setActiveIndex') {
              activeIndex = matches.length
                ? normalizeActiveIndex(meta.activeIndex, matches.length)
                : -1;
              changed = true;
            }

            if (!changed) return prev;
            return {
              query: prev.query,
              matches,
              activeIndex,
              deco: buildMatchDecorations(newState.doc, matches, activeIndex),
            };
          },
        },
        props: {
          decorations(state) {
            const pluginState = searchPluginKey.getState(state);
            return pluginState ? pluginState.deco : DecorationSet.empty;
          },
        },
      }),
    ];
  },
});

export function getEditorMatches(editor) {
  if (!editor || editor.isDestroyed || !editor.view) return [];
  const pluginState = searchPluginKey.getState(editor.view.state);
  return pluginState ? pluginState.matches : [];
}

export function getEditorSearchMeta(editor) {
  if (!editor || editor.isDestroyed || !editor.view) {
    return { total: 0, activeIndex: -1, matches: [] };
  }
  const pluginState = searchPluginKey.getState(editor.view.state);
  if (!pluginState) return { total: 0, activeIndex: -1, matches: [] };
  return {
    total: pluginState.matches.length,
    activeIndex: pluginState.activeIndex,
    matches: pluginState.matches,
  };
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
    if (focusEditor && editor && !editor.isDestroyed) {
      editor.commands.focus();
    }
    return { total: 0, activeIndex: -1, matches: [] };
  }
  const safeIndex = normalizeActiveIndex(index, matches.length);
  const match = matches[safeIndex];

  try {
    // Place a collapsed caret at the end of the match instead of selecting the
    // matched range so typing never overwrites searched text.
    const tr = editor.view.state.tr
      .setMeta(searchPluginKey, { type: 'setActiveIndex', activeIndex: safeIndex })
      .setMeta('addToHistory', false)
      .setSelection(TextSelection.create(editor.view.state.doc, match.to));
    if (scroll) tr.scrollIntoView();
    editor.view.dispatch(tr);
    if (focusEditor) editor.commands.focus();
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

  const tr = editor.view.state.tr
    .setMeta(searchPluginKey, {
      type: 'setQuery',
      query: sq,
      activeIndex: term ? activeIndex : -1,
    })
    .setMeta('addToHistory', false);
  editor.view.dispatch(tr);

  if (!term) {
    if (focusEditor) editor.commands.focus();
    return { total: 0, activeIndex: -1, matches: [] };
  }

  return selectMatchAtIndex(editor, activeIndex, { scroll, focusEditor });
}
