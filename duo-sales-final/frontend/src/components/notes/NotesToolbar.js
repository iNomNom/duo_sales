// Notes toolbar: search (Ctrl/Cmd+F when editor is closed), grid/list toggle, refresh.
import React, { useEffect, useRef, useState } from 'react';
import { Clock, LayoutGrid, List, Menu, RefreshCw, Search, WifiOff, X } from 'lucide-react';
import { CARD_MUTED, RADIUS } from './notesTheme';
import { collectionLabel } from './NotesEmptyState';

export default function NotesToolbar({
  query,
  onQueryChange,
  view,
  onViewChange,
  onRefresh,
  refreshing,
  sidebarOpen,
  onToggleSidebar,
  searchRef,
  editorOpen = false,
  pendingCount = 0,
  syncingCount = 0,
  online = true,
  onSyncAll,
}) {
  const localRef = useRef(null);
  const inputRef = searchRef || localRef;
  const [focused, setFocused] = useState(false);

  // Ctrl/Cmd + F focuses global notes search unless an editor modal is currently open.
  useEffect(() => {
    const onKey = (e) => {
      if (editorOpen) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        if (inputRef.current) {
          inputRef.current.focus();
          inputRef.current.select();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inputRef, editorOpen]);

  const toggleBtn = (active) => ({
    width: 32,
    height: 32,
    borderRadius: 8,
    border: 'none',
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: active ? 'rgba(79,142,247,0.16)' : 'transparent',
    color: active ? 'var(--accent)' : CARD_MUTED,
  });

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
      <button
        type="button"
        onClick={onToggleSidebar}
        aria-label={sidebarOpen ? 'Hide notes menu' : 'Show notes menu'}
        aria-expanded={sidebarOpen}
        title={sidebarOpen ? 'Hide menu' : 'Show menu'}
        style={{
          ...toggleBtn(false),
          width: 36,
          height: 36,
          flexShrink: 0,
          border: '1px solid var(--border)',
          borderRadius: RADIUS,
          color: 'var(--muted)',
        }}
      >
        <Menu size={17} />
      </button>

      {/* Search */}
      <div
        style={{
          flex: '1 1 220px',
          maxWidth: 560,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          background: 'var(--bg3)',
          border: `1px solid ${focused ? 'var(--accent)' : 'var(--border2)'}`,
          borderRadius: RADIUS,
          padding: '0 10px',
          height: 38,
          transition: 'border-color 0.15s',
        }}
      >
        <Search size={15} style={{ color: CARD_MUTED, flexShrink: 0 }} />
        <input
          ref={inputRef}
          type="text"
          value={query}
          placeholder={`Search in ${collectionLabel(view.collection || 'notes').toLowerCase()}…`}
          aria-label={`Search ${collectionLabel(view.collection || 'notes')}`}
          onChange={e => onQueryChange(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={{
            flex: 1,
            background: 'transparent',
            border: 'none',
            outline: 'none',
            color: 'var(--text)',
            fontSize: 13,
            minWidth: 40,
            fontFamily: 'inherit',
          }}
        />
        {query && (
          <button
            type="button"
            onClick={() => { onQueryChange(''); inputRef.current && inputRef.current.focus(); }}
            aria-label="Clear search"
            title="Clear search"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--muted)',
              cursor: 'pointer',
              display: 'inline-flex',
              padding: 2,
            }}
          >
            <X size={15} />
          </button>
        )}
      </div>

      <span aria-live="polite" style={{ fontSize: 11, color: 'var(--muted)', minWidth: 36 }}>
        {refreshing ? (
          <span className="duo-spin" style={{ display: 'inline-flex' }}>
            <RefreshCw size={14} />
          </span>
        ) : ''}
      </span>

      {(pendingCount > 0 || !online) && (
        <button
          type="button"
          onClick={() => onSyncAll && onSyncAll()}
          aria-label={
            !online
              ? `Offline — ${pendingCount} ${pendingCount === 1 ? 'note' : 'notes'} saved locally`
              : `${pendingCount} ${pendingCount === 1 ? 'note' : 'notes'} waiting to sync — click to sync now`
          }
          title={!online ? 'Saved locally on this device. Will sync automatically when online.' : 'Click to sync unsaved notes now'}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            height: 32,
            padding: '0 10px',
            borderRadius: 999,
            border: `1px solid ${syncingCount > 0 ? 'rgba(79,142,247,0.45)' : 'rgba(251,191,36,0.42)'}`,
            background: syncingCount > 0 ? 'rgba(79,142,247,0.14)' : 'rgba(251,191,36,0.13)',
            color: syncingCount > 0 ? 'var(--accent)' : '#fbbf24',
            fontSize: 12,
            fontWeight: 500,
            cursor: 'pointer',
            whiteSpace: 'nowrap',
          }}
        >
          {!online ? <WifiOff size={13} /> : <Clock size={13} className={syncingCount > 0 ? 'duo-clock-pulse' : undefined} />}
          <span>
            {!online
              ? (pendingCount > 0 ? `Offline · ${pendingCount} saved` : 'Offline')
              : syncingCount > 0
                ? `Syncing ${pendingCount}…`
                : `${pendingCount} not synced · Sync now`}
          </span>
        </button>
      )}

      {/* View toggle */}
      <div
        role="group"
        aria-label="View"
        style={{
          display: 'flex',
          gap: 2,
          background: 'var(--bg3)',
          borderRadius: RADIUS,
          padding: 3,
          border: '1px solid var(--border)',
        }}
      >
        <button
          type="button"
          onClick={() => onViewChange('grid')}
          aria-label="Grid view"
          aria-pressed={view.mode === 'grid'}
          title="Grid view"
          style={toggleBtn(view.mode === 'grid')}
        >
          <LayoutGrid size={16} />
        </button>
        <button
          type="button"
          onClick={() => onViewChange('list')}
          aria-label="List view"
          aria-pressed={view.mode === 'list'}
          title="List view"
          style={toggleBtn(view.mode === 'list')}
        >
          <List size={16} />
        </button>
      </div>

      {/* Refresh */}
      <button
        type="button"
        onClick={onRefresh}
        aria-label="Refresh notes"
        title="Refresh"
        style={{
          ...toggleBtn(false),
          width: 36,
          height: 36,
          flexShrink: 0,
          border: '1px solid var(--border)',
          borderRadius: RADIUS,
          color: 'var(--muted)',
        }}
      >
        <RefreshCw size={16} />
      </button>
    </div>
  );
}
