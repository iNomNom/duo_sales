// Collapsed "Take a note…" composer at the top of the canvas (Keep-style)
// with quick-create buttons for plain/rich notes and interactive checklists.
import React from 'react';
import { CheckSquare, Palette } from 'lucide-react';
import { NOTE_COLORS, CARD_MUTED, RADIUS, iconBtn, iconBtnHover } from './notesTheme';

export default function NoteComposer({ onNewNote }) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        maxWidth: 640,
        margin: '0 auto 20px',
        padding: '6px 10px 6px 16px',
        background: 'var(--bg3)',
        color: CARD_MUTED,
        border: '1px solid var(--border2)',
        borderRadius: RADIUS,
        boxShadow: '0 1px 3px rgba(0,0,0,0.25)',
        transition: 'box-shadow 0.15s, border-color 0.15s',
      }}
      onMouseEnter={e => { e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.35)'; }}
      onMouseLeave={e => { e.currentTarget.style.boxShadow = '0 1px 3px rgba(0,0,0,0.25)'; }}
    >
      <button
        type="button"
        aria-label="Take a note"
        onClick={() => onNewNote({ mode: 'note' })}
        style={{
          flex: 1,
          background: 'transparent',
          border: 'none',
          padding: '6px 0',
          textAlign: 'left',
          color: CARD_MUTED,
          fontSize: 13.5,
          cursor: 'text',
          fontFamily: 'inherit',
        }}
      >
        Take a note…
      </button>

      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginRight: 4 }} aria-hidden="true">
          {['yellow', 'teal', 'pink'].map(k => (
            <span
              key={k}
              style={{
                width: 12,
                height: 12,
                borderRadius: '50%',
                background: NOTE_COLORS[k].bg,
                border: '1px solid var(--border2)',
              }}
            />
          ))}
        </span>

        <button
          type="button"
          onClick={() => onNewNote({ mode: 'checklist' })}
          aria-label="New checklist"
          title="New checklist"
          style={iconBtn}
          onMouseEnter={e => Object.assign(e.currentTarget.style, iconBtnHover)}
          onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = CARD_MUTED; }}
        >
          <CheckSquare size={17} />
        </button>

        <button
          type="button"
          onClick={() => onNewNote({ mode: 'note' })}
          aria-label="New colored note"
          title="New note"
          style={iconBtn}
          onMouseEnter={e => Object.assign(e.currentTarget.style, iconBtnHover)}
          onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = CARD_MUTED; }}
        >
          <Palette size={17} />
        </button>
      </div>
    </div>
  );
}
