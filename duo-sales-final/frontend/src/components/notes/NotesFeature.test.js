// Integration tests for the upgraded TipTap notes feature UI:
// create, legacy plain-text compatibility, search highlight + click-to-scroll,
// collections, pin, trash/undo, and grid/list toggle.
import React from 'react';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import NotesFeature from './NotesFeature';
import axios from 'axios';

jest.mock('axios');

let seq = 100;
const serverNote = (body, id = ++seq) => ({
  id,
  title: body.title || '',
  body: body.body || '',
  contentHtml: body.contentHtml || '',
  color: body.color || 'default',
  isPinned: !!body.isPinned,
  isArchived: !!body.isArchived,
  isTrashed: !!body.isTrashed,
  sortOrder: 0,
  createdAt: '2026-06-01T10:00:00.000Z',
  updatedAt: '2026-06-01T10:00:00.000Z',
});

beforeEach(() => {
  seq = 100;
  localStorage.clear();
  axios.get.mockReset();
  axios.post.mockReset();
  axios.put.mockReset();
  axios.delete.mockReset();
  axios.get.mockResolvedValue({ data: [] });
  axios.post.mockImplementation((url, payload) =>
    Promise.resolve({ data: serverNote(payload) }));
  axios.put.mockImplementation((url, payload) => {
    const id = Number(url.split('/').pop());
    return Promise.resolve({ data: serverNote({ ...payload }, id) });
  });
  axios.delete.mockResolvedValue({ data: { message: 'ok' } });
});

async function renderNotes() {
  const utils = render(<NotesFeature />);
  await waitFor(() => expect(axios.get).toHaveBeenCalledWith('/api/notes'));
  await waitFor(() => expect(utils.container.querySelector('.note-card, [role="status"]')).toBeTruthy());
  return utils;
}

test('renders the composer (note + checklist) and empty state when there are no notes', async () => {
  await renderNotes();
  expect(screen.getByText('Take a note…')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /new checklist/i })).toBeInTheDocument();
  expect(await screen.findByText('Notes you add appear here')).toBeInTheDocument();
});

test('creates a note through the TipTap editor and flushes a single POST on close', async () => {
  const user = userEvent.setup();
  await renderNotes();

  await user.click(screen.getByRole('button', { name: /take a note/i }));
  const dialog = await screen.findByRole('dialog', { name: /new note/i });

  const title = within(dialog).getByLabelText('Note title');
  fireEvent.change(title, { target: { value: 'Ideas' } });

  const body = within(dialog).getByLabelText('Note body');
  const firstPara = body.querySelector('p') || body;
  await user.click(firstPara);
  await user.keyboard('Build a treehouse');

  await waitFor(() => expect(body.textContent).toContain('Build a treehouse'));

  await user.click(within(dialog).getByRole('button', { name: /done/i }));

  await waitFor(() => expect(axios.post).toHaveBeenCalledTimes(1));
  const [url, payload] = axios.post.mock.calls[0];
  expect(url).toBe('/api/notes');
  expect(payload.title).toBe('Ideas');
  expect(payload.body).toContain('Build a treehouse');
  expect(payload.contentHtml).toContain('Build a treehouse');

  await waitFor(() => expect(screen.getByText('Build a treehouse')).toBeInTheDocument());
});

test('closing an untouched empty editor creates nothing', async () => {
  await renderNotes();
  fireEvent.click(screen.getByRole('button', { name: /take a note/i }));
  const dialog = await screen.findByRole('dialog', { name: /new note/i });
  fireEvent.click(within(dialog).getByRole('button', { name: /done/i }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(axios.post).not.toHaveBeenCalled();
});

test('backward compatibility: legacy plain-text note opens in TipTap and saves updated rich content', async () => {
  const user = userEvent.setup();
  axios.get.mockResolvedValue({
    data: [serverNote({ title: 'Groceries', body: 'milk\neggs', contentHtml: '' }, 7)],
  });
  await renderNotes();

  await user.click(await screen.findByText('milk'));
  const dialog = await screen.findByRole('dialog', { name: /edit note/i });
  const bodyEl = within(dialog).getByLabelText('Note body');
  expect(bodyEl.textContent).toContain('milk');
  expect(bodyEl.textContent).toContain('eggs');

  const lastPara = bodyEl.querySelector('p:last-child') || bodyEl;
  await user.click(lastPara);
  // JSDOM's empty Range.getClientRects prevents pointer coordinate hit-testing,
  // so place the DOM caret explicitly at the end of the paragraph before typing.
  await act(async () => {
    const sel = window.getSelection();
    sel.selectAllChildren(lastPara);
    sel.collapseToEnd();
  });
  await user.keyboard(' and honey');

  await waitFor(() => expect(bodyEl.textContent).toContain('and honey'));
  await user.click(within(dialog).getByRole('button', { name: /done/i }));

  await waitFor(() => expect(axios.put).toHaveBeenCalled());
  const [url, payload] = axios.put.mock.calls[0];
  expect(url).toBe('/api/notes/7');
  expect(payload.body).toContain('and honey');
  expect(payload.contentHtml).toContain('and honey');
});

test('search highlights matches on cards and clicking a match snippet opens & jumps to that occurrence in editor', async () => {
  const scrollSpy = jest.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
  try {
    axios.get.mockResolvedValue({
      data: [
        serverNote({
          id: 1,
          title: 'Long Trip Plan',
          body: 'First stop alpha\nMiddle section\nSecond stop alpha at the end',
          contentHtml: '<p>First stop alpha</p><p>Middle section</p><p>Second stop alpha at the end</p>',
        }, 1),
        serverNote({ title: 'Work', body: 'email the team', contentHtml: '<p>email the team</p>' }, 2),
      ],
    });
    await renderNotes();

    const input = screen.getByPlaceholderText(/search in notes/i);
    fireEvent.change(input, { target: { value: 'alpha' } });

    expect(await screen.findByText(/showing 1 match/i)).toBeInTheDocument();
    expect(screen.getByText('Long Trip Plan')).toBeInTheDocument();
    expect(screen.queryByText('email the team')).not.toBeInTheDocument();

    const snippets = await screen.findAllByRole('button', { name: /jump to match/i });
    expect(snippets.length).toBe(2);
    fireEvent.click(snippets[1]);

    const dialog = await screen.findByRole('dialog', { name: /edit note/i });
    expect(within(dialog).getByLabelText('Find text in note')).toHaveValue('alpha');
    expect(await within(dialog).findByText('2 / 2')).toBeInTheDocument();

    await waitFor(() => {
      const active = dialog.querySelector('.ProseMirror-active-search-match');
      expect(active).toBeTruthy();
      expect(active.textContent).toBe('alpha');
      expect(scrollSpy).toHaveBeenCalled();
    });
  } finally {
    scrollSpy.mockRestore();
  }
});

test('collection switching shows the right empty states', async () => {
  await renderNotes();
  fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
  expect(await screen.findByText('Your archived notes appear here')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Trash' }));
  expect(await screen.findByText('No notes in Trash')).toBeInTheDocument();
});

test('pin action persists and the Pinned section appears', async () => {
  axios.get.mockResolvedValue({
    data: [serverNote({ title: 'A', body: 'note a', contentHtml: '<p>note a</p>' }, 1)],
  });
  await renderNotes();

  const pinBtn = await screen.findByRole('button', { name: /pin note/i });
  fireEvent.click(pinBtn);
  await waitFor(() => expect(axios.put).toHaveBeenCalledWith('/api/notes/1', expect.objectContaining({ isPinned: true })));
  expect(await screen.findByText('Pinned')).toBeInTheDocument();
});

test('trash then restore round-trips through the API', async () => {
  axios.get.mockResolvedValue({
    data: [serverNote({ title: 'Doomed', body: 'bye', contentHtml: '<p>bye</p>' }, 5)],
  });
  await renderNotes();

  fireEvent.click(screen.getByRole('button', { name: /delete note/i }));
  await waitFor(() => expect(axios.put).toHaveBeenCalledWith('/api/notes/5', expect.objectContaining({ isTrashed: true })));

  const undo = await screen.findByRole('button', { name: /undo/i });
  fireEvent.click(undo);
  await waitFor(() =>
    expect(axios.put).toHaveBeenCalledWith('/api/notes/5', expect.objectContaining({ isTrashed: false }))
  );
});

test('grid/list toggle persists the choice', async () => {
  await renderNotes();
  fireEvent.click(screen.getByRole('button', { name: /list view/i }));
  await waitFor(() => expect(localStorage.getItem('duo_notes_view')).toBe('list'));
  fireEvent.click(screen.getByRole('button', { name: /grid view/i }));
  await waitFor(() => expect(localStorage.getItem('duo_notes_view')).toBe('grid'));
});

test('preserves new draft locally with clock indicator when network fails and syncs interactively later', async () => {
  const user = userEvent.setup();
  axios.post.mockRejectedValue(new Error('Network Error'));
  await renderNotes();

  await user.click(screen.getByRole('button', { name: /take a note/i }));
  const dialog = await screen.findByRole('dialog', { name: /new note/i });
  fireEvent.change(within(dialog).getByLabelText('Note title'), { target: { value: 'Offline Draft' } });
  const body = within(dialog).getByLabelText('Note body');
  await user.click(body.querySelector('p') || body);
  await user.keyboard('Saved without internet');
  await user.click(within(dialog).getByRole('button', { name: /done/i }));

  await waitFor(() => expect(axios.post).toHaveBeenCalled());
  const callsBeforeRetry = axios.post.mock.calls.length;
  // Note is not discarded and shows interactive clock badge
  expect(await screen.findByText('Offline Draft')).toBeInTheDocument();
  expect(screen.getByText('Saved without internet')).toBeInTheDocument();
  const clockBtn = await screen.findByRole('button', { name: /not synced yet/i });
  expect(clockBtn).toHaveTextContent(/draft/i);

  // Click the clock badge to open interactive sync popover, then click "Sync now"
  axios.post.mockImplementation((url, payload) =>
    Promise.resolve({ data: serverNote(payload, 501) }));
  await user.click(clockBtn);
  const syncPopover = await screen.findByRole('dialog', { name: /sync status/i });
  await user.click(within(syncPopover).getByRole('button', { name: /sync now/i }));

  await waitFor(() => expect(axios.post.mock.calls.length).toBeGreaterThan(callsBeforeRetry));
  await waitFor(() => expect(screen.queryByRole('button', { name: /not synced yet/i })).not.toBeInTheDocument());
  expect(screen.getByText('Offline Draft')).toBeInTheDocument();
});

test('keeps edits on existing notes when offline and auto-syncs when online event fires', async () => {
  const user = userEvent.setup();
  axios.get.mockResolvedValue({
    data: [serverNote({ title: 'Synced Note', body: 'v1', contentHtml: '<p>v1</p>' }, 9)],
  });
  axios.put.mockRejectedValue(new Error('Network Error'));
  await renderNotes();

  await user.click(await screen.findByText('Synced Note'));
  const dialog = await screen.findByRole('dialog', { name: /edit note/i });
  fireEvent.change(within(dialog).getByLabelText('Note title'), { target: { value: 'Synced Note v2' } });
  await user.click(within(dialog).getByRole('button', { name: /done/i }));

  await waitFor(() => expect(axios.put).toHaveBeenCalled());
  const putsBeforeOnline = axios.put.mock.calls.length;
  expect(await screen.findByText('Synced Note v2')).toBeInTheDocument();
  expect(await screen.findByRole('button', { name: /not synced yet/i })).toBeInTheDocument();

  // Simulate connection restored
  axios.put.mockImplementation((url, payload) =>
    Promise.resolve({ data: serverNote({ title: 'Synced Note v2', ...payload }, 9) }));
  await act(async () => {
    window.dispatchEvent(new Event('online'));
  });

  await waitFor(() => expect(axios.put.mock.calls.length).toBeGreaterThan(putsBeforeOnline));
  await waitFor(() => expect(screen.queryByRole('button', { name: /not synced yet/i })).not.toBeInTheDocument());
});
test('typing in a searched note does not select or replace the searched text', async () => {
  const scrollSpy = jest.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
  try {
    const user = userEvent.setup();
    axios.get.mockResolvedValue({
      data: [
        serverNote({
          id: 11,
          title: 'Meeting Notes',
          body: 'First alpha and second alpha end',
          contentHtml: '<p>First alpha and second alpha end</p>',
        }, 11),
      ],
    });
    await renderNotes();

    const input = screen.getByPlaceholderText(/search in notes/i);
    fireEvent.change(input, { target: { value: 'alpha' } });
    expect(await screen.findByText(/showing 1 match/i)).toBeInTheDocument();
    await user.click(await screen.findByText('Meeting Notes'));
    const dialog = await screen.findByRole('dialog', { name: /edit note/i });
    expect(within(dialog).getByLabelText('Find text in note')).toHaveValue('alpha');
    expect(await within(dialog).findByText('1 / 2')).toBeInTheDocument();

    const bodyEl = within(dialog).getByLabelText('Note body');
    const para = bodyEl.querySelector('p') || bodyEl;
    await user.click(para);
    await act(async () => {
      const sel = window.getSelection();
      sel.selectAllChildren(para);
      sel.collapseToEnd();
    });

    await user.keyboard(' extra words and alpha');

    await waitFor(() => {
      expect(bodyEl.textContent).toBe('First alpha and second alpha end extra words and alpha');
    });
    expect(await within(dialog).findByText('1 / 3')).toBeInTheDocument();
    expect(window.getSelection().isCollapsed).toBe(true);
  } finally {
    scrollSpy.mockRestore();
  }
});

test('navigating matches and closing find bar keeps collapsed caret so typing does not overwrite match', async () => {
  const scrollSpy = jest.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
  try {
    const user = userEvent.setup();
    axios.get.mockResolvedValue({
      data: [
        serverNote({
          id: 12,
          title: 'Trip',
          body: 'Stop alpha one and alpha two',
          contentHtml: '<p>Stop alpha one and alpha two</p>',
        }, 12),
      ],
    });
    await renderNotes();

    await user.click(await screen.findByText('Trip'));
    const dialog = await screen.findByRole('dialog', { name: /edit note/i });
    await user.click(within(dialog).getByRole('button', { name: /find in note/i }));
    const findInput = within(dialog).getByLabelText('Find text in note');
    await user.type(findInput, 'alpha');
    expect(await within(dialog).findByText('1 / 2')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: /next match/i }));
    expect(await within(dialog).findByText('2 / 2')).toBeInTheDocument();

    const bodyEl = within(dialog).getByLabelText('Note body');
    await user.click(within(dialog).getByRole('button', { name: /close find bar/i }));
    await waitFor(() => expect(bodyEl).toHaveFocus());
    await user.keyboard('!');
    await waitFor(() => {
      expect(bodyEl.textContent).toBe('Stop alpha one and alpha! two');
    });
  } finally {
    scrollSpy.mockRestore();
  }
});
