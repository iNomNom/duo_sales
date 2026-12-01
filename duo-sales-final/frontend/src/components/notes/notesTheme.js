// Shared visual tokens and scoped CSS for the notes feature, aligned with
// the app's existing dark theme (CSS variables defined in public/index.html).

export const NOTE_COLORS = {
  default: { bg: '#1a1d28', hover: '#20242f', chip: '#7a7f96', label: 'Default' },
  red:     { bg: '#4a2724', hover: '#55302c', chip: '#f28b82', label: 'Red' },
  orange:  { bg: '#4a341d', hover: '#553d25', chip: '#fbbc04', label: 'Orange' },
  yellow:  { bg: '#4d4519', hover: '#585020', chip: '#fff475', label: 'Yellow' },
  green:   { bg: '#25402a', hover: '#2c4b31', chip: '#ccff90', label: 'Green' },
  teal:    { bg: '#1e3f3c', hover: '#264a47', chip: '#a7ffeb', label: 'Teal' },
  blue:    { bg: '#20394e', hover: '#27445c', chip: '#aecbfa', label: 'Blue' },
  purple:  { bg: '#392e52', hover: '#423760', chip: '#d7aefb', label: 'Purple' },
  pink:    { bg: '#472a40', hover: '#52324a', chip: '#fdcfe8', label: 'Pink' },
  gray:    { bg: '#2b2f3a', hover: '#333847', chip: '#c8ccd8', label: 'Gray' },
};

export const COLOR_KEYS = Object.keys(NOTE_COLORS);

// Card text colors (every palette shade is dark enough for light-on-dark contrast).
export const CARD_TEXT = '#e8eaf0';
export const CARD_MUTED = 'rgba(232, 234, 240, 0.65)';

export const RADIUS = 10;
export const GAP = 12;
export const MIN_CARD_WIDTH = 244;

// Compact icon-button used across cards, editor and toolbars.
export const iconBtn = {
  width: 32,
  height: 32,
  borderRadius: 999,
  border: 'none',
  background: 'transparent',
  color: CARD_MUTED,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: 'pointer',
  padding: 0,
  flexShrink: 0,
};

export const iconBtnHover = {
  background: 'rgba(255,255,255,0.08)',
  color: CARD_TEXT,
};

// Popover surface (color picker, link input).
export const popover = {
  position: 'absolute',
  background: '#22252f',
  border: '1px solid var(--border2)',
  borderRadius: 12,
  boxShadow: '0 12px 32px rgba(0,0,0,0.5)',
  padding: 10,
  zIndex: 60,
};

// Scoped stylesheet for both the main Notes view and portaled NoteEditor modal
// (both carry the .duo-notes class so styles apply cleanly without leaking).
export const NOTES_STYLES = `
  .duo-notes :focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .duo-notes [data-dragging='true'] { cursor: grabbing !important; }
  .duo-notes .note-appear { animation: duoNoteIn 0.14s ease-out; }
  @keyframes duoNoteIn {
    from { opacity: 0; transform: scale(0.985); }
    to   { opacity: 1; transform: scale(1); }
  }
  .duo-notes .duo-snackbar { animation: duoSnackIn 0.18s ease-out; }
  @keyframes duoSnackIn {
    from { opacity: 0; transform: translateY(8px); }
    to   { opacity: 1; transform: translateY(0); }
  }
  .duo-notes .duo-spin { animation: duoSpin 0.9s linear infinite; }
  @keyframes duoSpin { to { transform: rotate(360deg); } }

  .duo-notes .note-card .card-actions { opacity: 0; transition: opacity 0.14s ease; }
  .duo-notes .note-card:hover .card-actions,
  .duo-notes .note-card:focus-within .card-actions { opacity: 1; }
  @media (hover: none) {
    .duo-notes .note-card .card-actions { opacity: 1; }
  }

  /* ── Guaranteed word wrapping for titles, cards, code blocks & editor ──── */
  .duo-notes .note-wrap-text,
  .duo-notes .note-title-input,
  .duo-notes .note-preview,
  .duo-notes .note-preview *,
  .duo-notes .duo-prosemirror,
  .duo-notes .duo-prosemirror * {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    word-break: break-word;
    max-width: 100%;
  }

  .duo-notes .note-title-input {
    width: 100%;
    background: transparent;
    border: none;
    outline: none;
    color: #e8eaf0;
    font-size: 17px;
    font-weight: 600;
    line-height: 1.4;
    padding: 4px 0;
    resize: none;
    overflow: hidden;
    font-family: inherit;
    box-sizing: border-box;
  }
  .duo-notes .note-title-input::placeholder {
    color: rgba(232, 234, 240, 0.42);
  }

  /* ── Rich Card Preview & TipTap Editor Content ─────────────────────────── */
  .duo-notes .note-preview {
    font-size: 13px;
    line-height: 1.55;
    color: #e8eaf0;
  }
  .duo-notes .note-preview > *:first-child,
  .duo-notes .duo-prosemirror > *:first-child { margin-top: 0; }
  .duo-notes .note-preview > *:last-child,
  .duo-notes .duo-prosemirror > *:last-child { margin-bottom: 0; }

  .duo-notes .note-preview p,
  .duo-notes .duo-prosemirror p { margin: 0 0 6px; }

  .duo-notes .note-preview h1,
  .duo-notes .duo-prosemirror h1 { font-size: 18px; font-weight: 600; line-height: 1.3; margin: 10px 0 6px; }
  .duo-notes .note-preview h2,
  .duo-notes .duo-prosemirror h2 { font-size: 15.5px; font-weight: 600; line-height: 1.35; margin: 8px 0 5px; }
  .duo-notes .note-preview h3,
  .duo-notes .duo-prosemirror h3 { font-size: 14px; font-weight: 600; line-height: 1.4; margin: 6px 0 4px; }

  .duo-notes .note-preview ul,
  .duo-notes .note-preview ol,
  .duo-notes .duo-prosemirror ul,
  .duo-notes .duo-prosemirror ol {
    margin: 4px 0 6px;
    padding-left: 20px;
  }
  .duo-notes .note-preview li,
  .duo-notes .duo-prosemirror li { margin: 2px 0; }
  .duo-notes .note-preview li > p,
  .duo-notes .duo-prosemirror li > p { margin: 0; }

  .duo-notes .note-preview ul[data-type="taskList"],
  .duo-notes .duo-prosemirror ul[data-type="taskList"],
  .duo-notes .duo-prosemirror ul.duo-task-list {
    list-style: none;
    padding-left: 2px;
    margin: 4px 0 6px;
  }
  .duo-notes .note-preview li[data-type="taskItem"],
  .duo-notes .duo-prosemirror li[data-type="taskItem"],
  .duo-notes .duo-prosemirror li[data-checked],
  .duo-notes .duo-prosemirror li.duo-task-item {
    display: flex;
    flex-direction: row;
    flex-wrap: nowrap;
    align-items: flex-start;
    gap: 8px;
    margin: 4px 0;
    list-style: none;
    white-space: normal;
  }
  .duo-notes .note-preview li[data-type="taskItem"] > label,
  .duo-notes .duo-prosemirror li[data-type="taskItem"] > label,
  .duo-notes .duo-prosemirror li[data-checked] > label,
  .duo-notes .duo-prosemirror li.duo-task-item > label {
    flex: 0 0 auto;
    width: auto;
    display: inline-flex;
    align-items: center;
    margin: 0;
    padding-top: 3px;
    white-space: normal;
    user-select: none;
    cursor: pointer;
  }
  .duo-notes .note-preview li[data-type="taskItem"] input[type="checkbox"],
  .duo-notes .duo-prosemirror li[data-type="taskItem"] input[type="checkbox"],
  .duo-notes .duo-prosemirror li[data-checked] input[type="checkbox"] {
    width: 15px;
    height: 15px;
    margin: 0;
    accent-color: var(--accent);
    cursor: pointer;
    flex-shrink: 0;
  }
  .duo-notes .note-preview li[data-type="taskItem"] input[type="checkbox"] {
    pointer-events: none;
  }
  .duo-notes .note-preview li[data-type="taskItem"] > div,
  .duo-notes .duo-prosemirror li[data-type="taskItem"] > div,
  .duo-notes .duo-prosemirror li[data-checked] > div,
  .duo-notes .duo-prosemirror li.duo-task-item > div {
    flex: 1 1 auto;
    min-width: 0;
    width: auto;
  }
  .duo-notes .note-preview li[data-type="taskItem"] > div > p,
  .duo-notes .duo-prosemirror li[data-checked] > div > p {
    margin: 0;
  }
  .duo-notes .note-preview li[data-type="taskItem"][data-checked="true"] > div,
  .duo-notes .duo-prosemirror li[data-type="taskItem"][data-checked="true"] > div,
  .duo-notes .duo-prosemirror li[data-checked="true"] > div {
    text-decoration: line-through;
    opacity: 0.55;
  }

  .duo-notes .note-preview blockquote,
  .duo-notes .duo-prosemirror blockquote {
    margin: 6px 0;
    padding: 4px 0 4px 12px;
    border-left: 3px solid var(--accent);
    color: rgba(232, 234, 240, 0.82);
  }

  .duo-notes .note-preview code,
  .duo-notes .duo-prosemirror code {
    font-family: 'DM Mono', monospace;
    font-size: 12px;
    background: rgba(0, 0, 0, 0.28);
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 4px;
    padding: 1px 5px;
  }

  .duo-notes .note-preview pre,
  .duo-notes .duo-prosemirror pre {
    font-family: 'DM Mono', monospace;
    font-size: 12px;
    line-height: 1.5;
    background: rgba(8, 10, 15, 0.45);
    border: 1px solid rgba(255, 255, 255, 0.09);
    border-radius: 8px;
    padding: 10px 12px;
    margin: 6px 0;
    overflow-x: hidden;
  }
  .duo-notes .note-preview pre code,
  .duo-notes .duo-prosemirror pre code {
    background: transparent;
    border: none;
    padding: 0;
    font-size: inherit;
  }

  .duo-notes .note-preview mark:not(.duo-search-hit),
  .duo-notes .duo-prosemirror mark {
    background: rgba(251, 191, 36, 0.25);
    color: #fff;
    border-radius: 3px;
    padding: 0 2px;
  }

  .duo-notes .note-preview a,
  .duo-notes .duo-prosemirror a {
    color: var(--accent);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }

  .duo-notes .note-preview hr,
  .duo-notes .duo-prosemirror hr {
    border: none;
    border-top: 1px solid var(--border2);
    margin: 10px 0;
  }

  /* TipTap editor canvas & placeholder */
  .duo-notes .duo-prosemirror {
    outline: none;
    font-size: 13.5px;
    line-height: 1.6;
    color: #e8eaf0;
    min-height: 140px;
    padding: 4px 0 12px;
  }
  .duo-notes .duo-prosemirror p.is-editor-empty:first-child::before {
    content: attr(data-placeholder);
    float: left;
    color: rgba(232, 234, 240, 0.42);
    pointer-events: none;
    height: 0;
  }

  /* ── Search Highlighting (Cards + prosemirror-search in Editor) ────────── */
  .duo-notes .duo-search-hit {
    background: rgba(251, 191, 36, 0.34);
    color: #fff;
    border-radius: 3px;
    padding: 0 2px;
  }

  .duo-notes .ProseMirror-search-match {
    background: rgba(251, 191, 36, 0.30);
    color: #fff;
    border-radius: 3px;
  }

  .duo-notes .ProseMirror-active-search-match {
    background: rgba(79, 142, 247, 0.55);
    color: #fff;
    outline: 2px solid var(--accent);
    border-radius: 3px;
    animation: duoMatchPulse 0.45s ease-out;
  }

  @keyframes duoMatchPulse {
    0%   { box-shadow: 0 0 0 4px rgba(79, 142, 247, 0.45); }
    100% { box-shadow: 0 0 0 0 rgba(79, 142, 247, 0); }
  }

  .duo-notes .duo-match-pill {
    display: flex;
    align-items: baseline;
    gap: 6px;
    width: 100%;
    text-align: left;
    background: rgba(13, 15, 20, 0.42);
    border: 1px solid var(--border2);
    border-radius: 6px;
    padding: 4px 8px;
    font-size: 11.5px;
    line-height: 1.4;
    color: rgba(232, 234, 240, 0.85);
    cursor: pointer;
    transition: border-color 0.12s, background 0.12s;
  }
  .duo-notes .duo-match-pill:hover {
    border-color: var(--accent);
    background: rgba(79, 142, 247, 0.14);
  }

  /* ── Sync / Draft Clock Indicator & Popover ───────────────────────────── */
  .duo-notes .duo-sync-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 500;
    cursor: pointer;
    line-height: 1.4;
    transition: background 0.14s ease, border-color 0.14s ease, transform 0.1s ease;
  }
  .duo-notes .duo-sync-chip--pending {
    background: rgba(251, 191, 36, 0.14);
    border: 1px solid rgba(251, 191, 36, 0.36);
    color: #fbbf24;
  }
  .duo-notes .duo-sync-chip--pending:hover {
    background: rgba(251, 191, 36, 0.24);
    border-color: rgba(251, 191, 36, 0.65);
  }
  .duo-notes .duo-sync-chip--saving {
    background: rgba(79, 142, 247, 0.14);
    border: 1px solid rgba(79, 142, 247, 0.36);
    color: var(--accent);
  }
  .duo-notes .duo-sync-chip--saving:hover {
    background: rgba(79, 142, 247, 0.24);
  }
  .duo-notes .duo-clock-pulse {
    animation: duoClockPulse 1.4s ease-in-out infinite;
  }
  @keyframes duoClockPulse {
    0%, 100% { opacity: 1; transform: scale(1); }
    50%      { opacity: 0.48; transform: scale(0.92); }
  }

  @media (prefers-reduced-motion: reduce) {
    .duo-notes *, .duo-notes *::before, .duo-notes *::after {
      animation-duration: 0.001s !important;
      transition-duration: 0.001s !important;
    }
  }
`;
