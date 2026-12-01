// Note card: Google Keep-style card with word-wrapping, rich preview,
// search match highlighting, clickable "jump to match" snippets, and DnD.
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Archive,
  ArchiveRestore,
  Clock,
  GripHorizontal,
  Palette,
  Pencil,
  Pin,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  WifiOff,
} from 'lucide-react';
import NoteColorPicker from './NoteColorPicker';
import {
  NOTE_COLORS, CARD_TEXT, CARD_MUTED, RADIUS, popover, iconBtn, iconBtnHover,
} from './notesTheme';
import {
  extractMatchSnippets,
  formatEdited,
  highlightHtml,
  highlightSegments,
  isLocalDraftId,
  noteToCardHtml,
} from './notesUtils';

function HighlightedText({ text, query }) {
  if (!query) return <>{text}</>;
  return (
    <>
      {highlightSegments(text, query).map((seg, i) => (
        seg.hit
          ? <mark key={i} className="duo-search-hit">{seg.text}</mark>
          : <span key={i}>{seg.text}</span>
      ))}
    </>
  );
}

function SyncStatusPopover({
  noteId,
  isDraft,
  syncStatus,
  syncMeta,
  online,
  onRetrySync,
  onOpenNote,
  onDiscardDraft,
  onClose,
}) {
  const ref = useRef(null);

  useEffect(() => {
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) onClose();
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const saving = syncStatus === 'saving';
  const heading = saving
    ? 'Syncing to server…'
    : isDraft
      ? 'Saved locally as draft'
      : 'Unsynced changes';
  const detail = saving
    ? 'Slow connection? Your note is safely stored on this device while it finishes syncing.'
    : !online
      ? 'You appear to be offline. This note is saved on your device and will sync automatically once reconnected.'
      : (syncMeta && syncMeta.error)
        ? syncMeta.error
        : 'Saved safely on this device and waiting to sync with the server.';

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Sync status"
      onClick={(e) => e.stopPropagation()}
      style={{
        ...popover,
        bottom: 'calc(100% + 6px)',
        right: 0,
        width: 248,
        maxWidth: 'calc(100vw - 40px)',
        color: CARD_TEXT,
        cursor: 'default',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 6 }}>
        {!online ? <WifiOff size={14} style={{ color: '#fbbf24', flexShrink: 0 }} />
          : <Clock size={14} style={{ color: saving ? 'var(--accent)' : '#fbbf24', flexShrink: 0 }} />}
        <span style={{ fontSize: 12.5, fontWeight: 600 }}>{heading}</span>
      </div>
      <p style={{ margin: '0 0 10px', fontSize: 11.5, lineHeight: 1.45, color: CARD_MUTED }}>
        {detail}
      </p>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        {onRetrySync && (
          <button
            type="button"
            disabled={saving}
            onClick={(e) => {
              e.stopPropagation();
              onRetrySync(noteId);
              onClose();
            }}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 5,
              padding: '5px 10px', borderRadius: 7, border: 'none',
              background: 'var(--accent)', color: '#fff',
              fontSize: 11.5, fontWeight: 600,
              cursor: saving ? 'not-allowed' : 'pointer',
              opacity: saving ? 0.6 : 1,
            }}
          >
            <RefreshCw size={12} />
            {saving ? 'Syncing…' : 'Sync now'}
          </button>
        )}
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onClose(); onOpenNote && onOpenNote(); }}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 4,
            padding: '5px 9px', borderRadius: 7,
            border: '1px solid var(--border2)', background: 'transparent',
            color: CARD_TEXT, fontSize: 11.5, cursor: 'pointer',
          }}
        >
          <Pencil size={11} />
          Edit
        </button>
        {isDraft && onDiscardDraft && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onClose(); onDiscardDraft(noteId); }}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 4,
              padding: '5px 9px', borderRadius: 7,
              border: '1px solid rgba(248,113,113,0.35)', background: 'transparent',
              color: 'var(--red)', fontSize: 11.5, cursor: 'pointer',
            }}
          >
            <Trash2 size={11} />
            Discard
          </button>
        )}
      </div>
    </div>
  );
}

export function CardShell({
  note, query = '', view = 'grid', collection = 'notes',
  syncStatus = null, syncMeta = null, online = true,
  onOpen, onPin, onColor, onArchive, onTrash, onRestore, onDeleteForever,
  onRetrySync, onDiscardDraft,
  setNodeRef, dragAttributes, dragPointerListeners, dragHandleListeners, isDragging,
  interactive = true, style,
}) {
  const [menu, setMenu] = useState(null);
  const color = NOTE_COLORS[note.color] || NOTE_COLORS.default;
  const title = (note.title || '').trim();
  const draggable = !!dragPointerListeners;
  const isDraft = isLocalDraftId(note.id) || !!note.isLocalDraft;
  const showClock = isDraft || syncStatus === 'saving' || syncStatus === 'pending' || syncStatus === 'error';

  const previewHtml = useMemo(() => {
    const html = noteToCardHtml(note);
    if (!html) return '';
    return query ? highlightHtml(html, query) : html;
  }, [note, query]);

  const matchInfo = useMemo(() => {
    if (!query || !query.trim()) return { snippets: [], totalBodyMatches: 0, totalTitleMatches: 0 };
    return extractMatchSnippets(note, query, { maxSnippets: 3, contextChars: 24 });
  }, [note, query]);

  const open = useCallback((e) => {
    if (isDragging) return;
    if (e && e.target && e.target.closest && e.target.closest('button, a, [role="dialog"]')) return;
    if (query && query.trim()) {
      const hasBodyHit = matchInfo.totalBodyMatches > 0;
      onOpen(note.id, {
        query: query.trim(),
        location: hasBodyHit ? 'body' : 'title',
        occurrenceIndex: 0,
      });
    } else {
      onOpen(note.id, null);
    }
  }, [isDragging, note.id, onOpen, query, matchInfo.totalBodyMatches]);

  const onKeyDown = useCallback((e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      open();
    }
  }, [open]);

  const btnHover = e => { Object.assign(e.currentTarget.style, iconBtnHover); };
  const btnOut = e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = CARD_MUTED; };

  const previewMax = view === 'grid' ? 280 : 110;

  return (
    <div
      ref={setNodeRef}
      {...(interactive ? dragPointerListeners || {} : {})}
      {...(interactive ? dragAttributes || {} : {})}
      role="button"
      tabIndex={interactive ? 0 : -1}
      aria-label={`Open note ${title || (note.body || '').slice(0, 40) || '(untitled)'}`}
      data-id={note.id}
      data-dragging={isDragging || undefined}
      onClick={interactive ? open : undefined}
      onKeyDown={interactive ? onKeyDown : undefined}
      className="note-card"
      style={{
        background: color.bg,
        color: CARD_TEXT,
        borderRadius: RADIUS,
        border: '1px solid var(--border2)',
        padding: '12px 12px 6px',
        cursor: draggable ? 'grab' : 'pointer',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        transform: (style && style.transform) || undefined,
        transition: (style && style.transition) || 'box-shadow 0.15s ease, border-color 0.15s ease',
        boxShadow: isDragging ? '0 8px 24px rgba(0,0,0,0.4)' : 'none',
        position: 'relative',
        minHeight: 100,
        opacity: isDragging ? 0.35 : 1,
        outline: isDragging ? '2px dashed var(--border2)' : undefined,
        outlineOffset: 2,
      }}
    >
      {(title || note.isPinned || dragHandleListeners) && (
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, marginBottom: previewHtml ? 6 : 8 }}>
          <div
            className="note-wrap-text"
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: 14,
              fontWeight: 600,
              lineHeight: 1.4,
            }}
          >
            {title ? <HighlightedText text={title} query={query} /> : null}
          </div>

          {dragHandleListeners && (
            <button
              type="button"
              {...dragHandleListeners}
              aria-label="Reorder note. Press space to pick up, arrow keys to move, space to drop."
              title="Drag to reorder"
              onClick={e => e.stopPropagation()}
              style={{ ...iconBtn, cursor: 'grab', color: 'rgba(232,234,240,0.32)', width: 24, height: 24 }}
              onMouseEnter={e => { e.currentTarget.style.color = 'rgba(232,234,240,0.75)'; }}
              onMouseLeave={e => { e.currentTarget.style.color = 'rgba(232,234,240,0.32)'; }}
            >
              <GripHorizontal size={15} />
            </button>
          )}

          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onPin(note.id, !note.isPinned); }}
            aria-label={note.isPinned ? 'Unpin note' : 'Pin note'}
            aria-pressed={!!note.isPinned}
            title={note.isPinned ? 'Unpin' : 'Pin'}
            style={{ ...iconBtn, color: note.isPinned ? color.chip : CARD_MUTED, width: 28, height: 28 }}
            onMouseEnter={btnHover}
            onMouseLeave={btnOut}
          >
            <Pin size={15} fill={note.isPinned ? 'currentColor' : 'none'} />
          </button>
        </div>
      )}

      {previewHtml ? (
        <div
          className="note-preview note-wrap-text"
          style={{
            maxHeight: previewMax,
            overflow: 'hidden',
            marginBottom: 6,
            maskImage: 'linear-gradient(180deg, #000 84%, transparent 100%)',
            WebkitMaskImage: 'linear-gradient(180deg, #000 84%, transparent 100%)',
          }}
          dangerouslySetInnerHTML={{ __html: previewHtml }}
        />
      ) : !title ? (
        <div style={{ fontSize: 13, color: CARD_MUTED, fontStyle: 'italic', padding: '8px 0 12px' }}>
          Empty note
        </div>
      ) : null}

      {interactive && query && matchInfo.snippets.length > 0 && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            margin: '6px 0 8px',
            paddingTop: 6,
            borderTop: '1px solid var(--border)',
          }}
        >
          <div style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--accent)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span>
              {matchInfo.totalBodyMatches} {matchInfo.totalBodyMatches === 1 ? 'match' : 'matches'} in note — click to jump
            </span>
          </div>
          {matchInfo.snippets.map((snip) => (
            <button
              key={snip.key}
              type="button"
              className="duo-match-pill note-wrap-text"
              aria-label={`Jump to match ${snip.occurrenceIndex + 1}: ${snip.prefix}${snip.match}${snip.suffix}`}
              onClick={(e) => {
                e.stopPropagation();
                onOpen(note.id, {
                  query: query.trim(),
                  location: 'body',
                  occurrenceIndex: snip.occurrenceIndex,
                });
              }}
              title="Open note and scroll to this match"
            >
              <Search size={11} style={{ flexShrink: 0, color: 'var(--accent)', alignSelf: 'center' }} />
              <span style={{ flex: 1, minWidth: 0 }}>
                {snip.prefix}
                <mark className="duo-search-hit">{snip.match}</mark>
                {snip.suffix}
              </span>
            </button>
          ))}
          {matchInfo.totalBodyMatches > matchInfo.snippets.length && (
            <div style={{ fontSize: 10.5, color: CARD_MUTED, paddingLeft: 4 }}>
              +{matchInfo.totalBodyMatches - matchInfo.snippets.length} more inside note…
            </div>
          )}
        </div>
      )}

      {(view === 'list' || previewHtml || title || showClock) && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            margin: '2px 0 6px',
            flexWrap: 'wrap',
          }}
        >
          <span style={{ fontSize: 10.5, color: CARD_MUTED }}>
            {formatEdited(note.updatedAt)}
          </span>
          {showClock && (
            <div style={{ position: 'relative' }}>
              <button
                type="button"
                className={`duo-sync-chip ${syncStatus === 'saving' ? 'duo-sync-chip--saving' : 'duo-sync-chip--pending'}`}
                aria-label={syncStatus === 'saving' ? 'Syncing note — click for status' : 'Not synced yet — click for sync options'}
                aria-expanded={menu === 'sync'}
                title={syncStatus === 'saving' ? 'Saved locally · Syncing to server…' : 'Saved on this device · Not synced yet. Click to sync.'}
                onClick={(e) => {
                  e.stopPropagation();
                  setMenu(menu === 'sync' ? null : 'sync');
                }}
              >
                <Clock size={12} className={syncStatus === 'saving' ? 'duo-clock-pulse' : undefined} />
                <span>
                  {syncStatus === 'saving'
                    ? 'Syncing…'
                    : isDraft
                      ? 'Draft · Not synced'
                      : 'Not synced'}
                </span>
              </button>
              {interactive && menu === 'sync' && (
                <SyncStatusPopover
                  noteId={note.id}
                  isDraft={isDraft}
                  syncStatus={syncStatus}
                  syncMeta={syncMeta}
                  online={online}
                  onRetrySync={onRetrySync}
                  onOpenNote={() => open()}
                  onDiscardDraft={onDiscardDraft}
                  onClose={() => setMenu(null)}
                />
              )}
            </div>
          )}
        </div>
      )}

      <div className="card-actions" style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
        {collection !== 'trash' && (
          <>
            <div style={{ position: 'relative' }}>
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setMenu(menu === 'color' ? null : 'color'); }}
                aria-label="Background color options"
                aria-expanded={menu === 'color'}
                title="Background options"
                style={iconBtn}
                onMouseEnter={btnHover}
                onMouseLeave={btnOut}
              >
                <Palette size={16} />
              </button>
              {menu === 'color' && (
                <NoteColorPicker
                  value={note.color}
                  onSelect={(key) => { onColor(note.id, key); setMenu(null); }}
                  onClose={() => setMenu(null)}
                />
              )}
            </div>

            {collection === 'archive' ? (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onArchive(note.id, false); }}
                aria-label="Unarchive note"
                title="Unarchive"
                style={iconBtn}
                onMouseEnter={btnHover}
                onMouseLeave={btnOut}
              >
                <ArchiveRestore size={16} />
              </button>
            ) : (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onArchive(note.id, true); }}
                aria-label="Archive note"
                title="Archive"
                style={iconBtn}
                onMouseEnter={btnHover}
                onMouseLeave={btnOut}
              >
                <Archive size={16} />
              </button>
            )}

            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onTrash(note.id); }}
              aria-label="Delete note"
              title="Delete"
              style={iconBtn}
              onMouseEnter={btnHover}
              onMouseLeave={btnOut}
            >
              <Trash2 size={16} />
            </button>
          </>
        )}

        {collection === 'trash' && (
          <>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onRestore(note.id); }}
              aria-label="Restore note from trash"
              title="Restore"
              style={iconBtn}
              onMouseEnter={btnHover}
              onMouseLeave={btnOut}
            >
              <RotateCcw size={16} />
            </button>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onDeleteForever(note.id); }}
              aria-label="Delete note forever"
              title="Delete forever"
              style={{ ...iconBtn, color: 'rgba(248,113,113,0.8)' }}
              onMouseEnter={btnHover}
              onMouseLeave={btnOut}
            >
              <Trash2 size={16} />
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function NoteCard(props) {
  const { note, draggable = true, ...rest } = props;
  const {
    attributes, listeners, setNodeRef, transform: sortableTransform,
    transition, isDragging,
  } = useSortable({ id: note.id, disabled: !draggable });

  const pointerListeners = (draggable && listeners)
    ? { onPointerDown: listeners.onPointerDown, onTouchStart: listeners.onTouchStart }
    : {};
  const handleListeners = (draggable && listeners) ? listeners : undefined;

  return (
    <CardShell
      {...rest}
      note={note}
      setNodeRef={setNodeRef}
      dragAttributes={attributes}
      dragPointerListeners={pointerListeners}
      dragHandleListeners={handleListeners}
      isDragging={isDragging}
      style={{
        transform: isDragging ? undefined : CSS.Translate.toString(sortableTransform),
        transition: isDragging ? 'none' : transition,
      }}
    />
  );
}

function areEqual(prev, next) {
  return (
    prev.note === next.note &&
    prev.query === next.query &&
    prev.view === next.view &&
    prev.collection === next.collection &&
    prev.draggable === next.draggable &&
    prev.syncStatus === next.syncStatus &&
    prev.syncMeta === next.syncMeta &&
    prev.online === next.online
  );
}

export default memo(NoteCard, areEqual);
