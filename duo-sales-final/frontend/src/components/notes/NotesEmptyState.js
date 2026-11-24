// Google Keep-style empty states with clean Lucide icons.
import React from 'react';
import { Archive, Lightbulb, Search, Trash2 } from 'lucide-react';
import { COLLECTIONS } from './notesUtils';

const COPY = {
  notes: {
    Icon: Lightbulb,
    title: 'Notes you add appear here',
    body: 'Click “Take a note…” at the top to jot down your first thought.',
  },
  archive: {
    Icon: Archive,
    title: 'Your archived notes appear here',
    body: 'Archiving hides a note from the main view without deleting it.',
  },
  trash: {
    Icon: Trash2,
    title: 'No notes in Trash',
    body: 'Notes you delete are kept here for 30 days before being removed forever.',
  },
  search: {
    Icon: Search,
    title: 'No matching notes',
    body: null,
  },
};

export default function NotesEmptyState({ variant = 'notes', query = '' }) {
  const copy = COPY[variant] || COPY.notes;
  const { Icon } = copy;
  return (
    <div
      role="status"
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        textAlign: 'center',
        padding: '72px 24px',
        color: 'var(--muted)',
        maxWidth: 420,
        margin: '0 auto',
      }}
    >
      <div
        aria-hidden="true"
        style={{
          width: 110,
          height: 110,
          borderRadius: '50%',
          background: 'var(--bg3)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          marginBottom: 20,
        }}
      >
        <Icon size={42} strokeWidth={1.6} />
      </div>
      <div style={{ fontSize: 15, fontWeight: 500, color: 'var(--text)', marginBottom: 6 }}>
        {copy.title}
      </div>
      <div style={{ fontSize: 13, lineHeight: 1.55 }}>
        {variant === 'search' ? <>No notes match “{query}” in this view.</> : copy.body}
      </div>
    </div>
  );
}

export function collectionLabel(collection) {
  return COLLECTIONS[collection] || 'Notes';
}
