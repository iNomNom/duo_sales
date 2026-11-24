# Notes Feature (Google Keep–style Rich Notes)

A theme-matched rich-text and checklist notes feature embedded in the Duo Sales
platform, powered by **TipTap v2 (ProseMirror)**, **`prosemirror-search`**,
**`DOMPurify`**, **`lucide-react`**, and **`@dnd-kit`**. Reachable at **/notes**
via the “Notes” item in the app sidebar.

## Capabilities & Libraries

- **Rich text & checklists (`@tiptap/react`, `@tiptap/starter-kit`, `TaskList`, `TaskItem`, `Underline`, `Highlight`, `Link`, `Placeholder`):**
  Bold, italic, underline, strikethrough, text highlight, headings, bullet/numbered
  lists, interactive Keep-style checklists, blockquotes, wrapped code blocks, and
  clickable links (`Ctrl/Cmd + Click`).
- **Word-wrapped titles & content (`react-textarea-autosize` + CSS wrapping):**
  Long titles, paragraphs, links, and code wrap cleanly across lines inside both
  cards and the editor without single-line horizontal overflow.
- **Search highlighting & jump-to-match (`prosemirror-search`):**
  - Global search highlights matches inside note cards and generates clickable
    match-context snippets.
  - Clicking a card or a specific snippet opens the editor with the in-note Find
    bar active, highlights every occurrence, and **scrolls directly to that
    exact match** (`1 / N` counter + Prev/Next navigation).
  - Pressing `Ctrl/Cmd + F` while editing opens the in-note Find bar.
- **Backward compatibility (`content_html` + `body`):**
  Existing plain-text notes (`body` with `content_html = ''`) load seamlessly,
  render safely, and automatically upgrade to rich HTML when edited—while keeping
  `body` synchronized in plain text for search, backups, and SQL browsing.

## Where things live

```
backend/
  models/db.js                  notes table + safe content_html migration
  routes/notes.js               REST API: CRUD, plain-text/HTML sync, reorder, trash
  tests/notes.test.js           integration tests (node --test tests/notes.test.js)
frontend/src/
  pages/Notes.js                route target
  setupTests.js                 JSDOM + ProseMirror/TipTap test shims
  components/notes/
    NotesFeature.js             page container (collections, search, jump targets, toasts)
    NotesSidebar.js             Notes / Archive / Trash navigation
    NotesToolbar.js             search (Ctrl/Cmd+F), grid/list toggle, refresh
    NotesCanvas.js              masonry grid + list layouts, drag-and-drop (@dnd-kit)
    NoteCard.js                 wrapped rich preview card, match highlights, snippet jump chips
    NoteEditor.js               TipTap modal editor + Find Bar (prosemirror-search) + resize
    NoteComposer.js             “Take a note…” + quick “New checklist” bar
    NoteColorPicker.js          10-color Keep-inspired palette (dark-theme tuned)
    tiptapSearchExtension.js    ProseMirror search extension + occurrence jump & scroll helpers
    useNotes.js                 optimistic store, 600ms debounced autosave, flush on hide/unload
    notesApi.js                 axios API layer (+ keepalive flush)
    notesUtils.js               DOMPurify sanitization, legacy text<->HTML, snippet extraction
    notesTheme.js               design tokens synced to public/index.html CSS variables
```

## API

| Method | Path                 | Purpose                                    |
|--------|----------------------|--------------------------------------------|
| GET    | /api/notes           | All notes for the signed-in user           |
| POST   | /api/notes           | Create (supports `title`, `body`, `contentHtml`; rejects empty notes) |
| PUT    | /api/notes/:id       | Partial update; optional `expectedUpdatedAt` (409 on stale) |
| POST   | /api/notes/reorder   | Persist manual order `{ order: [{id, sortOrder, isPinned}] }` |
| DELETE | /api/notes/trash     | Empty trash                                |
| DELETE | /api/notes/:id       | Permanently delete one note                |

All operations are scoped to `user_id` from the JWT.

## Tests

```
# backend
cd backend && node --test tests/notes.test.js

# frontend
cd frontend && CI=true npm test
```
