// Modal note editor built on TipTap (ProseMirror) + prosemirror-search.
// Supports rich formatting, interactive checklists, wrapping multi-line titles,
// backward-compatible plain-text upgrades, autosave, resizable modal bounds,
// and in-note find highlighting with click/jump scroll-to-match.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import UnderlineExtension from '@tiptap/extension-underline';
import Highlight from '@tiptap/extension-highlight';
import Link from '@tiptap/extension-link';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Placeholder from '@tiptap/extension-placeholder';
import TextareaAutosize from 'react-textarea-autosize';
import {
  Archive, Bold, Check, ChevronDown, ChevronUp, Clock, Code2, Heading2, Highlighter,
  Italic, Link as LinkIcon, List, ListOrdered, Palette, Pin, PinOff, Quote,
  Redo2, Search, SquareCheck, Strikethrough, Trash2, Underline as UnderlineIcon,
  Undo2, Unlink, WifiOff, X,
} from 'lucide-react';
import NoteColorPicker from './NoteColorPicker';
import { NOTE_COLORS, CARD_TEXT, CARD_MUTED, iconBtn, iconBtnHover } from './notesTheme';
import {
  hasStructuralContent, noteToEditableHtml, sanitizeNoteHtml,
  isLocalDraftId,
} from './notesUtils';
import { SearchHighlightExtension, applyEditorSearch, getEditorSearchMeta, selectMatchAtIndex } from './tiptapSearchExtension';

const AUTOSAVE_DELAY = 600;
const CHECKLIST_TEMPLATE = '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p></p></li></ul>';

function ToolbarButton({ active, disabled, title, ariaLabel, onClick, children }) {
  return (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel || title}
      aria-pressed={active}
      style={{
        width: 28,
        height: 28,
        borderRadius: 6,
        border: 'none',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: disabled ? 'not-allowed' : 'pointer',
        background: active ? 'rgba(79,142,247,0.2)' : 'transparent',
        color: disabled ? 'rgba(232,234,240,0.28)' : active ? 'var(--accent)' : CARD_MUTED,
        padding: 0,
        flexShrink: 0,
        transition: 'background 0.12s, color 0.12s',
      }}
    >
      {children}
    </button>
  );
}

export default function NoteEditor({
  note,                       // server note object or null for a new draft
  collection = 'notes',
  initialMode = 'note',       // 'note' | 'checklist'
  initialMatch = null,        // { query, location, occurrenceIndex } | null
  store,                      // useNotes() api
  onClose,                    // ({ id } | null) => void
  onDraftCreated,             // (createdNote) => void
  onToast,                    // (message, opts) => void
  onRequestDelete,            // (id, snapshot) => void
}) {
  const isNew = !note;
  const [draftId, setDraftId] = useState(note ? note.id : null);
  const [title, setTitle] = useState(note ? (note.title || '') : '');
  const [color, setColor] = useState(note ? (note.color || 'default') : 'default');
  const [isPinned, setIsPinned] = useState(note ? !!note.isPinned : false);
  const [menu, setMenu] = useState(null); // 'color' | 'link' | null
  const [linkUrl, setLinkUrl] = useState('');

  // In-note search state
  const [findOpen, setFindOpen] = useState(Boolean(initialMatch?.query));
  const [findQuery, setFindQuery] = useState(initialMatch?.query || '');
  const [matchMeta, setMatchMeta] = useState({ total: 0, activeIndex: 0 });

  // Resizable modal dimensions
  const [editorWidth, setEditorWidth] = useState(() => {
    try {
      const saved = localStorage.getItem('duo_notes_editor_width');
      return saved ? parseInt(saved, 10) : 660;
    } catch { return 660; }
  });
  const [editorHeight, setEditorHeight] = useState(() => {
    try {
      const saved = localStorage.getItem('duo_notes_editor_height');
      if (saved) return parseInt(saved, 10);
    } catch {}
    return Math.min((typeof window !== 'undefined' ? window.innerHeight : 800) * 0.62, 540);
  });
  const [isResizing, setIsResizing] = useState(null);

  const dialogRef = useRef(null);
  const titleRef = useRef(null);
  const findInputRef = useRef(null);
  const saveTimerRef = useRef(null);
  const localDraftTimerRef = useRef(null);
  const closedCleanlyRef = useRef(false);

  const initialHtmlRef = useRef(null);
  if (initialHtmlRef.current === null) {
    if (!note && initialMode === 'checklist') initialHtmlRef.current = CHECKLIST_TEMPLATE;
    else if (note) initialHtmlRef.current = noteToEditableHtml(note);
    else initialHtmlRef.current = '';
  }

  const bodyDirtyRef = useRef(false);
  const lastSavedRef = useRef({
    title: note?.title || '',
    body: note?.body || '',
    contentHtml: note?.contentHtml || '',
    color: note?.color || 'default',
    isPinned: !!note?.isPinned,
  });

  const draftRef = useRef({
    id: draftId,
    title,
    body: note?.body || '',
    contentHtml: note?.contentHtml || '',
    color,
    isPinned,
  });
  draftRef.current.id = draftId;
  draftRef.current.title = title;
  draftRef.current.color = color;
  draftRef.current.isPinned = isPinned;

  const scheduleSaveRef = useRef(null);
  const findOpenRef = useRef(findOpen);
  findOpenRef.current = findOpen;
  const findQueryRef = useRef(findQuery);
  findQueryRef.current = findQuery;

  const palette = NOTE_COLORS[color] || NOTE_COLORS.default;

  // Follow draft promotion (local draft-... -> server id) without remounting TipTap
  useEffect(() => {
    if (draftId != null && store.promotedIds && store.promotedIds[draftId] != null) {
      const nextId = store.promotedIds[draftId];
      setDraftId(nextId);
      draftRef.current.id = nextId;
    }
  }, [draftId, store.promotedIds]);

  // Persist dimensions
  useEffect(() => {
    try { localStorage.setItem('duo_notes_editor_width', String(editorWidth)); } catch {}
  }, [editorWidth]);
  useEffect(() => {
    try { localStorage.setItem('duo_notes_editor_height', String(editorHeight)); } catch {}
  }, [editorHeight]);

  const persistWorkingLocally = useCallback(() => {
    if (closedCleanlyRef.current) return;
    store.stageWorkingDraft && store.stageWorkingDraft(draftRef.current);
  }, [store]);

  useEffect(() => {
    const onPageHide = () => persistWorkingLocally();
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      if (localDraftTimerRef.current) clearTimeout(localDraftTimerRef.current);
    };
  }, [persistWorkingLocally]);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
      }),
      UnderlineExtension,
      Highlight,
      Link.configure({
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        HTMLAttributes: {
          rel: 'noopener noreferrer nofollow',
          target: '_blank',
        },
      }),
      TaskList.configure({
        HTMLAttributes: { 'data-type': 'taskList', class: 'duo-task-list' },
      }),
      TaskItem.configure({
        nested: true,
        HTMLAttributes: { 'data-type': 'taskItem', class: 'duo-task-item' },
      }),
      Placeholder.configure({
        placeholder: initialMode === 'checklist' ? 'List item…' : 'Take a note…',
      }),
      SearchHighlightExtension,
    ],
    content: initialHtmlRef.current,
    editorProps: {
      attributes: {
        class: 'duo-prosemirror',
        'aria-label': 'Note body',
        role: 'textbox',
        'aria-multiline': 'true',
      },
      handleDOMEvents: {
        focus(view) {
          const sel = typeof window !== 'undefined' && window.getSelection ? window.getSelection() : null;
          if (sel && (sel.rangeCount === 0 || !view.dom.contains(sel.anchorNode))) {
            try {
              const head = view.state?.selection?.head;
              const resolved = typeof head === 'number' ? view.domAtPos(head) : null;
              const range = document.createRange();
              if (resolved && resolved.node && view.dom.contains(resolved.node)) {
                const off = resolved.node.nodeType === 3
                  ? Math.min(resolved.offset, (resolved.node.nodeValue || '').length)
                  : Math.min(resolved.offset, resolved.node.childNodes.length);
                range.setStart(resolved.node, off);
                range.collapse(true);
              } else {
                const target = view.dom.querySelector('p') || view.dom;
                range.selectNodeContents(target);
                range.collapse(true);
              }
              sel.removeAllRanges();
              sel.addRange(range);
            } catch {}
          }
          return false;
        },
      },
      handleClick(_view, _pos, event) {
        // Ctrl/Cmd + Click opens hyperlinks cleanly from inside the editor
        if ((event.ctrlKey || event.metaKey) && event.target && event.target.closest) {
          const anchor = event.target.closest('a[href]');
          if (anchor) {
            window.open(anchor.href, '_blank', 'noopener,noreferrer');
            return true;
          }
        }
        return false;
      },
    },
    onUpdate: ({ editor: ed }) => {
      bodyDirtyRef.current = true;
      const cleanHtml = sanitizeNoteHtml(ed.getHTML());
      const plainText = ed.getText({ blockSeparator: '\n' });
      draftRef.current.body = plainText;
      draftRef.current.contentHtml = cleanHtml;
      scheduleSaveRef.current && scheduleSaveRef.current();

      if (findOpenRef.current && findQueryRef.current.trim()) {
        const res = getEditorSearchMeta(ed);
        setMatchMeta(prev => (
          prev.total === res.total && prev.activeIndex === res.activeIndex
            ? prev
            : { total: res.total, activeIndex: res.activeIndex }
        ));
      }
    },
  });

  // ── Focus management ───────────────────────────────────────────────────────
  const restoreFocusRef = useRef(null);
  const mountFocusRef = useRef({
    isNew,
    initialMode,
    hasInitialQuery: Boolean(initialMatch?.query),
  });

  useEffect(() => {
    restoreFocusRef.current = document.activeElement;
    const { isNew: wasNew, initialMode: mode, hasInitialQuery } = mountFocusRef.current;
    if (wasNew && !hasInitialQuery && mode !== 'checklist' && titleRef.current) {
      titleRef.current.focus();
    } else if (!hasInitialQuery && !wasNew && dialogRef.current) {
      dialogRef.current.focus();
    }
    return () => {
      const el = restoreFocusRef.current;
      if (el && document.contains(el)) el.focus();
    };
  }, []);

  const initialChecklistFocusedRef = useRef(false);
  useEffect(() => {
    if (initialChecklistFocusedRef.current) return;
    if (isNew && initialMode === 'checklist' && !initialMatch?.query && editor && !editor.isDestroyed) {
      initialChecklistFocusedRef.current = true;
      editor.commands.focus('end');
    }
  }, [editor, isNew, initialMode, initialMatch]);

  // Activate search & scroll-to-match when opened from global search or snippet click
  const initialMatchAppliedRef = useRef(false);
  useEffect(() => {
    if (!editor || editor.isDestroyed || !initialMatch?.query || initialMatchAppliedRef.current) return;
    initialMatchAppliedRef.current = true;
    setFindOpen(true);
    setFindQuery(initialMatch.query);
    const targetIdx = initialMatch.location === 'body' ? (initialMatch.occurrenceIndex || 0) : 0;
    const res = applyEditorSearch(editor, initialMatch.query, {
      activeIndex: targetIdx,
      scroll: initialMatch.location === 'body',
      focusEditor: false,
    });
    setMatchMeta({ total: res.total, activeIndex: res.activeIndex });

    if (initialMatch.location === 'title' && titleRef.current) {
      if (typeof titleRef.current.scrollIntoView === 'function') {
        titleRef.current.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
      titleRef.current.focus();
    }
  }, [editor, initialMatch]);

  // ── Autosave ───────────────────────────────────────────────────────────────
  const scheduleSave = useCallback((immediate = false) => {
    if (saveTimerRef.current) { clearTimeout(saveTimerRef.current); saveTimerRef.current = null; }
    if (!immediate) {
      if (localDraftTimerRef.current) clearTimeout(localDraftTimerRef.current);
      localDraftTimerRef.current = setTimeout(() => {
        persistWorkingLocally();
      }, 150);
    }
    const doSave = () => {
      if (editor && !editor.isDestroyed && bodyDirtyRef.current) {
        draftRef.current.contentHtml = sanitizeNoteHtml(editor.getHTML());
        draftRef.current.body = editor.getText({ blockSeparator: '\n' });
      }
      const d = draftRef.current;
      const changed = d.title !== lastSavedRef.current.title
        || d.color !== lastSavedRef.current.color
        || d.isPinned !== lastSavedRef.current.isPinned
        || (bodyDirtyRef.current && (
          d.body !== lastSavedRef.current.body
          || d.contentHtml !== lastSavedRef.current.contentHtml
        ));
      if (!changed) return;

      const hasContent = d.title.trim() !== '' || d.body.trim() !== '' || (bodyDirtyRef.current && hasStructuralContent(d.contentHtml));
      if (d.id == null && !hasContent) return;

      store.saveDraft(d, {
        immediate,
        onCreated: (created, tempId) => {
          if (created && created.id != null) {
            setDraftId(created.id);
            draftRef.current.id = created.id;
            onDraftCreated && onDraftCreated(created);
          } else if (tempId) {
            setDraftId(tempId);
            draftRef.current.id = tempId;
          }
        },
      });
      lastSavedRef.current = {
        title: d.title,
        body: d.body,
        contentHtml: d.contentHtml,
        color: d.color,
        isPinned: d.isPinned,
      };
    };
    if (immediate) doSave();
    else saveTimerRef.current = setTimeout(doSave, AUTOSAVE_DELAY);
  }, [editor, store, onDraftCreated, persistWorkingLocally]);
  scheduleSaveRef.current = scheduleSave;

  // ── In-note Find helpers ───────────────────────────────────────────────────
  const openFindBar = useCallback(() => {
    setFindOpen(true);
    requestAnimationFrame(() => {
      if (findInputRef.current) {
        findInputRef.current.focus();
        findInputRef.current.select();
      }
    });
  }, []);

  const closeFindBar = useCallback(() => {
    setFindOpen(false);
    setFindQuery('');
    setMatchMeta({ total: 0, activeIndex: 0 });
    if (editor && !editor.isDestroyed) {
      applyEditorSearch(editor, '', { scroll: false, focusEditor: true });
    }
  }, [editor]);

  const onFindQueryChange = useCallback((val) => {
    setFindQuery(val);
    if (!editor || editor.isDestroyed) return;
    const res = applyEditorSearch(editor, val, {
      activeIndex: 0,
      scroll: !!val.trim(),
      focusEditor: false,
    });
    setMatchMeta({ total: res.total, activeIndex: res.activeIndex });
  }, [editor]);

  const stepMatch = useCallback((delta) => {
    if (!editor || editor.isDestroyed || !findQuery.trim()) return;
    const total = matchMeta.total;
    if (total <= 0) return;
    const current = matchMeta.activeIndex < 0 ? (delta > 0 ? -1 : 0) : matchMeta.activeIndex;
    const nextIdx = (current + delta + total) % total;
    const res = selectMatchAtIndex(editor, nextIdx, {
      scroll: true,
      focusEditor: false,
    });
    setMatchMeta({ total: res.total, activeIndex: res.activeIndex });
  }, [editor, findQuery, matchMeta]);

  // Capture Ctrl/Cmd+F inside the open editor before the toolbar handles it
  useEffect(() => {
    const onGlobalKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        e.stopPropagation();
        openFindBar();
      }
    };
    window.addEventListener('keydown', onGlobalKey, true);
    return () => window.removeEventListener('keydown', onGlobalKey, true);
  }, [openFindBar]);

  // ── Close: flush, discard empty, restore focus ─────────────────────────────
  const close = useCallback(async () => {
    closedCleanlyRef.current = true;
    if (saveTimerRef.current) { clearTimeout(saveTimerRef.current); saveTimerRef.current = null; }
    if (localDraftTimerRef.current) { clearTimeout(localDraftTimerRef.current); localDraftTimerRef.current = null; }
    store.clearWorkingDraft && store.clearWorkingDraft();
    if (editor && !editor.isDestroyed) {
      if (bodyDirtyRef.current) {
        draftRef.current.contentHtml = sanitizeNoteHtml(editor.getHTML());
        draftRef.current.body = editor.getText({ blockSeparator: '\n' });
      }
      applyEditorSearch(editor, '', { scroll: false, focusEditor: false });
    }
    const d = draftRef.current;
    const resolvedId = store.resolveId ? store.resolveId(d.id) : d.id;
    const hasText = d.title.trim() !== '' || d.body.trim() !== '';
    const hasBlocks = bodyDirtyRef.current && hasStructuralContent(d.contentHtml);

    if (isLocalDraftId(resolvedId) && !hasText && !hasBlocks) {
      store.discardDraft && store.discardDraft(resolvedId);
      onClose && onClose(null);
      return;
    }

    if (typeof resolvedId === 'number' && !hasText && !hasStructuralContent(d.contentHtml)) {
      const prev = store.notes[d.id];
      store.removeNote(d.id).then(ok => {
        if (ok && prev) {
          onToast && onToast('Note deleted', {
            action: 'Undo',
            onAction: () => { store.saveDraft({ id: d.id, ...prev }, { immediate: true }); },
          });
        }
      });
      onClose && onClose(null);
      return;
    }

    if (resolvedId == null && !hasText && !hasBlocks) {
      onClose && onClose(null);
      return;
    }

    scheduleSave(true);
    onClose && onClose({ id: draftRef.current.id });
  }, [editor, store, onClose, onToast, scheduleSave]);

  const closeRef = useRef(null);
  closeRef.current = close;

  // Keyboard trap + Escape inside modal
  useEffect(() => {
    const node = dialogRef.current;
    if (!node) return;
    const trap = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (menu) { setMenu(null); return; }
        if (findOpenRef.current) { closeFindBar(); return; }
        closeRef.current && closeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const focusables = node.querySelectorAll(
        'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])'
      );
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    node.addEventListener('keydown', trap);
    return () => node.removeEventListener('keydown', trap);
  }, [menu, closeFindBar]);

  // ── Actions ────────────────────────────────────────────────────────────────
  const togglePin = () => {
    setIsPinned(p => !p);
    scheduleSave();
  };
  const pickColor = (key) => { setColor(key); setMenu(null); scheduleSave(); };

  const trashFromEditor = () => {
    closedCleanlyRef.current = true;
    store.clearWorkingDraft && store.clearWorkingDraft();
    const d = draftRef.current;
    const resolvedId = store.resolveId ? store.resolveId(d.id) : d.id;
    if (resolvedId == null) { onClose && onClose(null); return; }
    const prev = store.notes[resolvedId];
    onRequestDelete && onRequestDelete(resolvedId, prev);
    onClose && onClose(null);
  };

  const archiveFromEditor = () => {
    closedCleanlyRef.current = true;
    store.clearWorkingDraft && store.clearWorkingDraft();
    const d = draftRef.current;
    const resolvedId = store.resolveId ? store.resolveId(d.id) : d.id;
    if (resolvedId == null) { onClose && onClose(null); return; }
    scheduleSave(true);
    Promise.resolve().then(() => {
      const targetId = store.resolveId ? store.resolveId(draftRef.current.id) : resolvedId;
      if (targetId == null) return;
      store.mutateNote(targetId, { isArchived: true });
      onToast && onToast('Note archived', {
        action: 'Undo',
        onAction: () => store.mutateNote(targetId, { isArchived: false }).catch(() => {}),
      });
    });
    onClose && onClose({ id: resolvedId });
  };

  const openLinkMenu = () => {
    if (!editor) return;
    if (menu === 'link') { setMenu(null); return; }
    const currentHref = editor.getAttributes('link')?.href || '';
    setLinkUrl(currentHref);
    setMenu('link');
  };

  const applyLink = (e) => {
    e.preventDefault();
    if (!editor) return;
    const raw = linkUrl.trim();
    if (!raw) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
    } else {
      const href = /^https?:\/\/|^mailto:/i.test(raw) ? raw : `https://${raw}`;
      editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
    }
    setMenu(null);
  };

  // ── Resize handlers ────────────────────────────────────────────────────────
  const handleResizeStart = useCallback((e, direction) => {
    e.preventDefault();
    e.stopPropagation();
    setIsResizing(direction);
    const startX = e.clientX;
    const startY = e.clientY;
    const startWidth = editorWidth;
    const startHeight = editorHeight;

    const handleMouseMove = (moveEvent) => {
      if (direction === 'width' || direction === 'both') {
        const nextW = Math.max(400, Math.min(window.innerWidth - 32, startWidth + (moveEvent.clientX - startX)));
        setEditorWidth(nextW);
      }
      if (direction === 'height' || direction === 'both') {
        const nextH = Math.max(240, Math.min(window.innerHeight - 48, startHeight + (moveEvent.clientY - startY)));
        setEditorHeight(nextH);
      }
    };
    const handleMouseUp = () => {
      setIsResizing(null);
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  }, [editorWidth, editorHeight]);

  const resolvedDraftId = store.resolveId ? store.resolveId(draftId) : draftId;
  const saveState = resolvedDraftId != null ? store.saveState[resolvedDraftId] : null;
  const isDraftLocal = isLocalDraftId(resolvedDraftId);
  const online = store.online !== false;
  const titleHasMatch = Boolean(findOpen && findQuery.trim() && title.toLowerCase().includes(findQuery.trim().toLowerCase()));

  return createPortal(
    <div
      className="duo-notes"
      onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}
      style={{
        position: 'fixed', inset: 0, zIndex: 90,
        background: 'rgba(8,9,13,0.65)', backdropFilter: 'blur(3px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 16,
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={isNew ? 'New note' : 'Edit note'}
        tabIndex={-1}
        className="note-appear"
        style={{
          width: `${editorWidth}px`,
          maxWidth: 'calc(100vw - 24px)',
          height: `${editorHeight}px`,
          maxHeight: 'calc(100vh - 24px)',
          display: 'flex',
          flexDirection: 'column',
          background: palette.bg,
          color: CARD_TEXT,
          borderRadius: 12,
          border: '1px solid var(--border2)',
          boxShadow: '0 20px 64px rgba(0,0,0,0.58)',
          padding: '14px 16px 10px',
          position: 'relative',
          outline: 'none',
          cursor: isResizing ? (isResizing === 'width' ? 'e-resize' : isResizing === 'height' ? 's-resize' : 'se-resize') : 'default',
        }}
      >
        {/* Header: Wrapping Title + Find toggle + Pin */}
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginBottom: 6 }}>
          <TextareaAutosize
            ref={titleRef}
            value={title}
            onChange={(e) => { setTitle(e.target.value); scheduleSave(); }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                editor && !editor.isDestroyed && editor.commands.focus('start');
              }
            }}
            placeholder="Title"
            aria-label="Note title"
            maxLength={1000}
            minRows={1}
            className="note-title-input"
          />
          <button
            type="button"
            onClick={() => (findOpen ? closeFindBar() : openFindBar())}
            aria-label="Find in note"
            aria-pressed={findOpen}
            title="Find in note (Ctrl+F)"
            style={{ ...iconBtn, color: findOpen ? 'var(--accent)' : CARD_MUTED, flexShrink: 0 }}
            onMouseEnter={e => Object.assign(e.currentTarget.style, iconBtnHover)}
            onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = findOpen ? 'var(--accent)' : CARD_MUTED; }}
          >
            <Search size={17} />
          </button>
          <button
            type="button"
            onClick={togglePin}
            aria-label={isPinned ? 'Unpin note' : 'Pin note'}
            aria-pressed={isPinned}
            title={isPinned ? 'Unpin' : 'Pin'}
            style={{ ...iconBtn, color: isPinned ? palette.chip : CARD_MUTED, flexShrink: 0 }}
            onMouseEnter={e => Object.assign(e.currentTarget.style, iconBtnHover)}
            onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = isPinned ? palette.chip : CARD_MUTED; }}
          >
            {isPinned ? <PinOff size={17} /> : <Pin size={17} />}
          </button>
        </div>

        {/* In-Note Search Bar (ProseMirror Search + Scroll-to-Match) */}
        {findOpen && (
          <div
            role="search"
            aria-label="Find in note"
            style={{
              display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap',
              padding: '6px 10px', marginBottom: 8,
              background: 'rgba(13,15,20,0.55)', border: '1px solid var(--border2)',
              borderRadius: 8,
            }}
          >
            <Search size={14} style={{ color: CARD_MUTED, flexShrink: 0 }} />
            <input
              ref={findInputRef}
              type="text"
              value={findQuery}
              onChange={(e) => onFindQueryChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  stepMatch(e.shiftKey ? -1 : 1);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  closeFindBar();
                }
              }}
              placeholder="Find inside this note…"
              aria-label="Find text in note"
              style={{
                flex: '1 1 140px', minWidth: 100, background: 'transparent',
                border: 'none', outline: 'none', color: CARD_TEXT, fontSize: 12.5,
              }}
            />
            {titleHasMatch && (
              <span style={{
                fontSize: 10.5, padding: '2px 6px', borderRadius: 4,
                background: 'rgba(251,191,36,0.18)', color: 'var(--yellow)', fontWeight: 500,
              }}>
                In title
              </span>
            )}
            <span aria-live="polite" style={{ fontSize: 11.5, color: CARD_MUTED, minWidth: 42, textAlign: 'right' }}>
              {findQuery.trim()
                ? (matchMeta.total > 0 ? `${matchMeta.activeIndex + 1} / ${matchMeta.total}` : '0 / 0')
                : ''}
            </span>
            <button
              type="button"
              onClick={() => stepMatch(-1)}
              disabled={matchMeta.total <= 0}
              aria-label="Previous match"
              title="Previous match (Shift+Enter)"
              style={{ ...iconBtn, width: 26, height: 26, opacity: matchMeta.total > 0 ? 1 : 0.35 }}
            >
              <ChevronUp size={15} />
            </button>
            <button
              type="button"
              onClick={() => stepMatch(1)}
              disabled={matchMeta.total <= 0}
              aria-label="Next match"
              title="Next match (Enter)"
              style={{ ...iconBtn, width: 26, height: 26, opacity: matchMeta.total > 0 ? 1 : 0.35 }}
            >
              <ChevronDown size={15} />
            </button>
            <button
              type="button"
              onClick={closeFindBar}
              aria-label="Close find bar"
              title="Close find"
              style={{ ...iconBtn, width: 26, height: 26 }}
            >
              <X size={14} />
            </button>
          </div>
        )}

        {/* Rich Text Formatting Toolbar */}
        {editor && (
          <div
            role="toolbar"
            aria-label="Formatting options"
            style={{
              display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap',
              padding: '4px 4px 6px', marginBottom: 6,
              borderBottom: '1px solid var(--border)',
              position: 'relative',
            }}
          >
            <ToolbarButton
              title="Bold (Ctrl+B)"
              active={editor.isActive('bold')}
              onClick={() => editor.chain().focus().toggleBold().run()}
            >
              <Bold size={15} />
            </ToolbarButton>
            <ToolbarButton
              title="Italic (Ctrl+I)"
              active={editor.isActive('italic')}
              onClick={() => editor.chain().focus().toggleItalic().run()}
            >
              <Italic size={15} />
            </ToolbarButton>
            <ToolbarButton
              title="Underline (Ctrl+U)"
              active={editor.isActive('underline')}
              onClick={() => editor.chain().focus().toggleUnderline().run()}
            >
              <UnderlineIcon size={15} />
            </ToolbarButton>
            <ToolbarButton
              title="Strikethrough"
              active={editor.isActive('strike')}
              onClick={() => editor.chain().focus().toggleStrike().run()}
            >
              <Strikethrough size={15} />
            </ToolbarButton>
            <ToolbarButton
              title="Highlight"
              active={editor.isActive('highlight')}
              onClick={() => editor.chain().focus().toggleHighlight().run()}
            >
              <Highlighter size={15} />
            </ToolbarButton>

            <span style={{ width: 1, height: 16, background: 'var(--border2)', margin: '0 4px' }} />

            <ToolbarButton
              title="Heading"
              active={editor.isActive('heading', { level: 2 })}
              onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
            >
              <Heading2 size={15} />
            </ToolbarButton>
            <ToolbarButton
              title="Bullet list"
              active={editor.isActive('bulletList')}
              onClick={() => editor.chain().focus().toggleBulletList().run()}
            >
              <List size={15} />
            </ToolbarButton>
            <ToolbarButton
              title="Numbered list"
              active={editor.isActive('orderedList')}
              onClick={() => editor.chain().focus().toggleOrderedList().run()}
            >
              <ListOrdered size={15} />
            </ToolbarButton>
            <ToolbarButton
              title="Checklist"
              active={editor.isActive('taskList')}
              onClick={() => editor.chain().focus().toggleTaskList().run()}
            >
              <SquareCheck size={15} />
            </ToolbarButton>
            <ToolbarButton
              title="Quote"
              active={editor.isActive('blockquote')}
              onClick={() => editor.chain().focus().toggleBlockquote().run()}
            >
              <Quote size={15} />
            </ToolbarButton>
            <ToolbarButton
              title="Code block"
              active={editor.isActive('codeBlock')}
              onClick={() => editor.chain().focus().toggleCodeBlock().run()}
            >
              <Code2 size={15} />
            </ToolbarButton>

            <span style={{ width: 1, height: 16, background: 'var(--border2)', margin: '0 4px' }} />

            <ToolbarButton
              title="Add or edit link"
              active={editor.isActive('link') || menu === 'link'}
              onClick={openLinkMenu}
            >
              <LinkIcon size={15} />
            </ToolbarButton>
            {editor.isActive('link') && (
              <ToolbarButton
                title="Remove link"
                onClick={() => editor.chain().focus().unsetLink().run()}
              >
                <Unlink size={15} />
              </ToolbarButton>
            )}

            <div style={{ flex: 1 }} />

            <ToolbarButton
              title="Undo (Ctrl+Z)"
              disabled={!editor.can().undo()}
              onClick={() => editor.chain().focus().undo().run()}
            >
              <Undo2 size={15} />
            </ToolbarButton>
            <ToolbarButton
              title="Redo (Ctrl+Y)"
              disabled={!editor.can().redo()}
              onClick={() => editor.chain().focus().redo().run()}
            >
              <Redo2 size={15} />
            </ToolbarButton>

            {menu === 'link' && (
              <form
                onSubmit={applyLink}
                style={{
                  position: 'absolute', left: 0, top: 'calc(100% + 4px)', zIndex: 40,
                  display: 'flex', alignItems: 'center', gap: 6,
                  background: 'var(--bg2)', border: '1px solid var(--border2)',
                  borderRadius: 10, padding: '6px 8px',
                  boxShadow: '0 12px 30px rgba(0,0,0,0.45)',
                  width: 'min(360px, 100%)',
                }}
              >
                <input
                  type="text"
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="https://example.com"
                  aria-label="Link URL"
                  autoFocus
                  style={{
                    flex: 1, background: 'var(--bg3)', border: '1px solid var(--border2)',
                    borderRadius: 6, padding: '5px 8px', color: 'var(--text)', fontSize: 12, outline: 'none',
                  }}
                />
                <button
                  type="submit"
                  style={{
                    padding: '5px 10px', borderRadius: 6, border: 'none', cursor: 'pointer',
                    background: 'var(--accent)', color: '#fff', fontSize: 12, fontWeight: 600,
                  }}
                >
                  Apply
                </button>
              </form>
            )}
          </div>
        )}

        {/* Scrollable TipTap Body */}
        <div
          data-testid="note-editor-body"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              close();
            }
          }}
          style={{
            flex: 1,
            minHeight: 120,
            overflowY: 'auto',
            overflowX: 'hidden',
            padding: '4px 2px 10px',
            cursor: 'text',
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && editor && !editor.isDestroyed) {
              editor.commands.focus('end');
            }
          }}
        >
          <EditorContent editor={editor} />
        </div>

        {/* Footer Actions */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 2, borderTop: '1px solid var(--border)', paddingTop: 8 }}>
          <div style={{ position: 'relative' }}>
            <button
              type="button"
              onClick={() => setMenu(menu === 'color' ? null : 'color')}
              aria-label="Background color options" aria-expanded={menu === 'color'}
              title="Background options" style={iconBtn}
              onMouseEnter={e => Object.assign(e.currentTarget.style, iconBtnHover)}
              onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = CARD_MUTED; }}
            >
              <Palette size={17} />
            </button>
            {menu === 'color' && (
              <NoteColorPicker value={color} onSelect={pickColor} onClose={() => setMenu(null)} />
            )}
          </div>

          {!isNew && collection !== 'archive' && (
            <button
              type="button"
              onClick={archiveFromEditor}
              aria-label="Archive note" title="Archive" style={iconBtn}
              onMouseEnter={e => Object.assign(e.currentTarget.style, iconBtnHover)}
              onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = CARD_MUTED; }}
            >
              <Archive size={17} />
            </button>
          )}

          {!isNew && collection !== 'trash' && (
            <button
              type="button"
              onClick={trashFromEditor}
              aria-label="Delete note" title="Delete" style={iconBtn}
              onMouseEnter={e => Object.assign(e.currentTarget.style, iconBtnHover)}
              onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = CARD_MUTED; }}
            >
              <Trash2 size={17} />
            </button>
          )}

          <div style={{ flex: 1 }} />

          {(saveState === 'saving' || saveState === 'pending' || saveState === 'error' || isDraftLocal) ? (
            <button
              type="button"
              onClick={() => {
                scheduleSave(true);
                store.syncAll && store.syncAll();
              }}
              aria-live="polite"
              title={
                !online
                  ? 'Offline — saved safely on this device'
                  : 'Saved locally — click to sync now'
              }
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                marginRight: 10,
                padding: '4px 9px',
                borderRadius: 999,
                border: `1px solid ${saveState === 'saving' ? 'rgba(79,142,247,0.4)' : 'rgba(251,191,36,0.4)'}`,
                background: saveState === 'saving' ? 'rgba(79,142,247,0.12)' : 'rgba(251,191,36,0.12)',
                color: saveState === 'saving' ? 'var(--accent)' : '#fbbf24',
                fontSize: 11,
                fontWeight: 500,
                cursor: 'pointer',
              }}
            >
              {!online ? <WifiOff size={12} /> : <Clock size={12} className={saveState === 'saving' ? 'duo-clock-pulse' : undefined} />}
              <span>
                {saveState === 'saving' ? 'Syncing…'
                  : !online ? 'Offline · Saved locally'
                  : 'Not synced · Retry'}
              </span>
            </button>
          ) : saveState === 'saved' ? (
            <span aria-live="polite" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: CARD_MUTED, marginRight: 10 }}>
              <Check size={12} /> Saved
            </span>
          ) : null}

          <button
            type="button"
            onClick={close}
            style={{
              padding: '7px 16px', borderRadius: 8, border: 'none', cursor: 'pointer',
              background: 'linear-gradient(135deg,#4f8ef7,#6c63ff)',
              color: '#fff', fontSize: 13, fontWeight: 600,
            }}
          >
            Done
          </button>
        </div>

        {/* Resize handles */}
        <div
          onMouseDown={(e) => handleResizeStart(e, 'both')}
          style={{
            position: 'absolute', bottom: 2, right: 2, width: 22, height: 22,
            cursor: 'se-resize', display: 'flex', alignItems: 'flex-end',
            justifyContent: 'flex-end', padding: 4, zIndex: 10, borderRadius: 4,
          }}
        >
          <div style={{
            width: 0, height: 0, borderStyle: 'solid',
            borderWidth: '0 0 9px 9px',
            borderColor: 'transparent transparent var(--muted) transparent',
            opacity: 0.55,
          }} />
        </div>

        <div
          onMouseDown={(e) => handleResizeStart(e, 'width')}
          style={{
            position: 'absolute', top: 0, right: 0, width: 6, height: '100%',
            cursor: 'e-resize', borderTopRightRadius: 12, borderBottomRightRadius: 12, zIndex: 5,
          }}
        />

        <div
          onMouseDown={(e) => handleResizeStart(e, 'height')}
          style={{
            position: 'absolute', bottom: 0, left: 0, width: '100%', height: 6,
            cursor: 's-resize', borderBottomLeftRadius: 12, borderBottomRightRadius: 12, zIndex: 5,
          }}
        />
      </div>
    </div>,
    document.body
  );
}
