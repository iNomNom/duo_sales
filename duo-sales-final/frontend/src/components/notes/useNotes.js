// Notes state store: single source of truth for all notes, with optimistic
// updates, per-note debounced autosave, durable local drafts/offline queue,
// stale-response protection, automatic reconnect sync, and last-resort flushes.
// Supports both rich contentHtml and legacy plain-text body.
import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
import {
  fetchNotes, createNoteApi, updateNoteApi, reorderApi, deleteNoteApi,
  emptyTrashApi, updateNoteKeepalive,
} from './notesApi';
import {
  hasStructuralContent,
  isLocalDraftId,
  makeLocalDraftId,
  isRetryableSyncError,
} from './notesUtils';

const AUTOSAVE_DELAY = 600;
const SAVED_FLASH_MS = 1600;
const RETRY_BASE_MS = 6000;
const RETRY_MAX_MS = 30000;

const initial = {
  notes: {},
  loading: true,
  error: null,
  saveState: {},
  syncMeta: {},
  promotedIds: {},
  online: typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean' ? navigator.onLine : true,
};

function reducer(state, action) {
  switch (action.type) {
    case 'LOADING':
      return { ...state, loading: true, error: null };
    case 'LOADED': {
      return {
        ...state,
        notes: action.notes,
        saveState: action.saveState || state.saveState,
        syncMeta: action.syncMeta || state.syncMeta,
        loading: false,
        error: null,
      };
    }
    case 'HYDRATE_OFFLINE': {
      return {
        ...state,
        notes: action.notes,
        saveState: action.saveState,
        syncMeta: action.syncMeta,
        loading: false,
      };
    }
    case 'ERROR':
      return { ...state, loading: false, error: action.error || 'Something went wrong' };
    case 'ONLINE':
      return { ...state, online: action.online };
    case 'UPSERT':
      return {
        ...state,
        notes: {
          ...state.notes,
          [action.note.id]: { ...state.notes[action.note.id], ...action.note },
        },
      };
    case 'PROMOTE_DRAFT': {
      const notes = { ...state.notes };
      delete notes[action.tempId];
      notes[action.note.id] = { ...action.note };
      const saveState = { ...state.saveState };
      delete saveState[action.tempId];
      saveState[action.note.id] = action.saveState || 'saved';
      const syncMeta = { ...state.syncMeta };
      delete syncMeta[action.tempId];
      if (action.syncMeta) syncMeta[action.note.id] = action.syncMeta;
      else delete syncMeta[action.note.id];
      return {
        ...state,
        notes,
        saveState,
        syncMeta,
        promotedIds: { ...state.promotedIds, [action.tempId]: action.note.id },
      };
    }
    case 'PATCH': {
      const prev = state.notes[action.id];
      if (!prev) return state;
      const saveState = { ...state.saveState };
      const syncMeta = { ...state.syncMeta };
      if (action.saving) saveState[action.id] = 'saving';
      else if (action.saved) saveState[action.id] = 'saved';
      else if (action.saveState !== undefined) {
        if (action.saveState) saveState[action.id] = action.saveState;
        else delete saveState[action.id];
      }
      if (action.syncMeta !== undefined) {
        if (action.syncMeta) syncMeta[action.id] = action.syncMeta;
        else delete syncMeta[action.id];
      } else if (action.saved) {
        delete syncMeta[action.id];
      }
      return {
        ...state,
        notes: { ...state.notes, [action.id]: { ...prev, ...action.patch } },
        saveState,
        syncMeta,
      };
    }
    case 'SAVE_STATE': {
      const saveState = { ...state.saveState };
      const syncMeta = { ...state.syncMeta };
      if (action.value) saveState[action.id] = action.value;
      else delete saveState[action.id];
      if (action.syncMeta !== undefined) {
        if (action.syncMeta) syncMeta[action.id] = action.syncMeta;
        else delete syncMeta[action.id];
      } else if (!action.value || action.value === 'saved') {
        delete syncMeta[action.id];
      }
      return { ...state, saveState, syncMeta };
    }
    case 'REMOVE': {
      const notes = { ...state.notes };
      delete notes[action.id];
      const saveState = { ...state.saveState };
      delete saveState[action.id];
      const syncMeta = { ...state.syncMeta };
      delete syncMeta[action.id];
      return { ...state, notes, saveState, syncMeta };
    }
    case 'REPLACE_ALL':
      return { ...state, notes: action.notes };
    default:
      return state;
  }
}

function readToken() {
  try { return localStorage.getItem('duo_token') || ''; } catch { return ''; }
}

function getUserScope() {
  try {
    const raw = localStorage.getItem('duo_user');
    if (raw) {
      const u = JSON.parse(raw);
      if (u && (u.id != null || u.email)) return String(u.id != null ? u.id : u.email);
    }
  } catch {}
  return 'default';
}

const cacheKey = () => `duo_notes_cache_v1_${getUserScope()}`;
const queueKey = () => `duo_notes_queue_v1_${getUserScope()}`;
const workingDraftKey = () => `duo_notes_working_v1_${getUserScope()}`;

function emptyQueue() {
  return { drafts: {}, pendingPatches: {}, pendingDeletes: [], pendingOrder: null };
}

function readQueue() {
  try {
    const raw = localStorage.getItem(queueKey());
    if (!raw) return emptyQueue();
    const parsed = JSON.parse(raw);
    return {
      drafts: parsed && typeof parsed.drafts === 'object' && parsed.drafts ? parsed.drafts : {},
      pendingPatches: parsed && typeof parsed.pendingPatches === 'object' && parsed.pendingPatches ? parsed.pendingPatches : {},
      pendingDeletes: Array.isArray(parsed?.pendingDeletes) ? parsed.pendingDeletes : [],
      pendingOrder: Array.isArray(parsed?.pendingOrder) ? parsed.pendingOrder : null,
    };
  } catch {
    return emptyQueue();
  }
}

function writeQueue(q) {
  try {
    const empty =
      Object.keys(q.drafts || {}).length === 0 &&
      Object.keys(q.pendingPatches || {}).length === 0 &&
      (!q.pendingDeletes || q.pendingDeletes.length === 0) &&
      !q.pendingOrder;
    if (empty) localStorage.removeItem(queueKey());
    else localStorage.setItem(queueKey(), JSON.stringify(q));
  } catch {}
}

function readCachedNotes() {
  try {
    const raw = localStorage.getItem(cacheKey());
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeCachedNotes(notesMap) {
  try {
    const serverOnly = {};
    Object.entries(notesMap || {}).forEach(([k, n]) => {
      if (n && !isLocalDraftId(n.id) && !n.isLocalDraft) serverOnly[k] = n;
    });
    localStorage.setItem(cacheKey(), JSON.stringify(serverOnly));
  } catch {}
}

function readWorkingDraft() {
  try {
    const raw = localStorage.getItem(workingDraftKey());
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function hasQueueWork(q) {
  if (!q) return false;
  const activeDrafts = Object.values(q.drafts || {}).some(d => d && !d.isTrashed);
  return (
    activeDrafts ||
    Object.keys(q.pendingPatches || {}).length > 0 ||
    (q.pendingDeletes || []).length > 0 ||
    Boolean(q.pendingOrder)
  );
}

function buildMergedState(baseServerMap, queue) {
  const notes = { ...(baseServerMap || {}) };
  const saveState = {};
  const syncMeta = {};

  (queue.pendingDeletes || []).forEach(delId => {
    delete notes[delId];
  });

  Object.entries(queue.pendingPatches || {}).forEach(([rawId, entry]) => {
    if (!notes[rawId] || !entry || !entry.patch) return;
    notes[rawId] = { ...notes[rawId], ...entry.patch };
    const st = entry.status === 'error' ? 'error' : 'pending';
    saveState[rawId] = st;
    syncMeta[rawId] = {
      status: st,
      isLocalDraft: false,
      error: entry.error || null,
      updatedAt: entry.updatedAt || notes[rawId].updatedAt,
    };
  });

  Object.entries(queue.drafts || {}).forEach(([draftId, draftNote]) => {
    if (!draftNote) return;
    notes[draftId] = { ...draftNote, id: draftId, isLocalDraft: true };
    const st = draftNote.syncStatus === 'error' ? 'error' : 'pending';
    saveState[draftId] = st;
    syncMeta[draftId] = {
      status: st,
      isLocalDraft: true,
      error: draftNote.syncError || null,
      updatedAt: draftNote.updatedAt,
    };
  });

  return { notes, saveState, syncMeta };
}

export default function useNotes() {
  const [state, dispatch] = useReducer(reducer, initial);

  const notesRef = useRef({});
  notesRef.current = state.notes;
  const promotedRef = useRef({});
  promotedRef.current = state.promotedIds;
  const saveStateRef = useRef({});
  saveStateRef.current = state.saveState;

  const pendingRef = useRef({});        // serverId -> { patch, timer }
  const pendingDraftTimersRef = useRef({}); // draftId -> timer
  const inflightRef = useRef({});       // serverId -> Promise
  const inflightDraftsRef = useRef({}); // draftId -> Promise
  const draftVersionsRef = useRef({});  // draftId -> integer version counter
  const draftCallbacksRef = useRef({}); // draftId -> Array<fn>
  const sentFieldsRef = useRef({});     // serverId -> Set(fields sent, not yet applied)
  const creatingRef = useRef(null);     // latest draft creation promise
  const retryTimerRef = useRef(null);
  const retryDelayRef = useRef(RETRY_BASE_MS);
  const syncingAllRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => () => {
    mountedRef.current = false;
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    Object.values(pendingRef.current).forEach(p => p && p.timer && clearTimeout(p.timer));
    Object.values(pendingDraftTimersRef.current).forEach(t => t && clearTimeout(t));
  }, []);

  const resolveId = useCallback((id) => {
    if (id == null) return id;
    let cur = id;
    const seen = new Set();
    while (promotedRef.current[cur] != null && !seen.has(cur)) {
      seen.add(cur);
      cur = promotedRef.current[cur];
    }
    return cur;
  }, []);

  const clearWorkingDraft = useCallback(() => {
    try { localStorage.removeItem(workingDraftKey()); } catch {}
  }, []);

  const stageWorkingDraft = useCallback((draft) => {
    if (!draft) return;
    const resolved = resolveId(draft.id);
    const titleStr = draft.title || '';
    const bodyStr = draft.body || '';
    const htmlStr = draft.contentHtml || '';
    const now = new Date().toISOString();

    if (resolved == null) {
      const hasContent = titleStr.trim() !== '' || bodyStr.trim() !== '';
      if (!hasContent) {
        clearWorkingDraft();
        return;
      }
      try {
        localStorage.setItem(workingDraftKey(), JSON.stringify({
          title: titleStr,
          body: bodyStr,
          contentHtml: htmlStr,
          color: draft.color || 'default',
          isPinned: !!draft.isPinned,
          updatedAt: now,
        }));
      } catch {}
      return;
    }

    if (isLocalDraftId(resolved)) {
      const q = readQueue();
      const existing = q.drafts[resolved] || notesRef.current[resolved] || {};
      q.drafts[resolved] = {
        ...existing,
        id: resolved,
        title: titleStr,
        body: bodyStr,
        contentHtml: htmlStr,
        color: draft.color || existing.color || 'default',
        isPinned: draft.isPinned !== undefined ? !!draft.isPinned : !!existing.isPinned,
        updatedAt: now,
        isLocalDraft: true,
      };
      writeQueue(q);
      return;
    }

    if (typeof resolved === 'number') {
      const q = readQueue();
      const prevPatch = q.pendingPatches[resolved]?.patch || {};
      q.pendingPatches[resolved] = {
        patch: {
          ...prevPatch,
          title: titleStr,
          body: bodyStr,
          contentHtml: htmlStr,
          color: draft.color || 'default',
          isPinned: !!draft.isPinned,
        },
        updatedAt: now,
        status: 'pending',
        error: q.pendingPatches[resolved]?.error || null,
      };
      writeQueue(q);
    }
  }, [resolveId, clearWorkingDraft]);

  const scheduleRetryRef = useRef(null);

  const load = useCallback(async (silent = false) => {
    const working = readWorkingDraft();
    if (working && ((working.title || '').trim() || (working.body || '').trim() || hasStructuralContent(working.contentHtml))) {
      const q = readQueue();
      const tempId = makeLocalDraftId();
      q.drafts[tempId] = {
        id: tempId,
        title: working.title || '',
        body: working.body || '',
        contentHtml: working.contentHtml || '',
        color: working.color || 'default',
        isPinned: !!working.isPinned,
        isArchived: false,
        isTrashed: false,
        sortOrder: -999999,
        createdAt: working.updatedAt || new Date().toISOString(),
        updatedAt: working.updatedAt || new Date().toISOString(),
        isLocalDraft: true,
        syncStatus: 'pending',
      };
      writeQueue(q);
      clearWorkingDraft();
    }

    const initialQueue = readQueue();
    const cached = readCachedNotes();
    if (!silent && ((cached && Object.keys(cached).length > 0) || hasQueueWork(initialQueue))) {
      const hydrated = buildMergedState(cached || {}, initialQueue);
      dispatch({ type: 'HYDRATE_OFFLINE', ...hydrated });
    } else if (!silent) {
      dispatch({ type: 'LOADING' });
    }

    try {
      const notes = await fetchNotes();
      if (!mountedRef.current) return notes;
      const serverMap = {};
      (notes || []).forEach(n => { serverMap[n.id] = n; });
      writeCachedNotes(serverMap);

      const q = readQueue();
      let queueDirty = false;
      Object.keys(q.pendingPatches).forEach(pid => {
        if (!serverMap[pid]) {
          delete q.pendingPatches[pid];
          queueDirty = true;
        }
      });
      if (queueDirty) writeQueue(q);

      const merged = buildMergedState(serverMap, q);
      dispatch({ type: 'LOADED', ...merged });
      if (hasQueueWork(q) && scheduleRetryRef.current) scheduleRetryRef.current(true);
      return notes;
    } catch (err) {
      if (!mountedRef.current) return [];
      const q = readQueue();
      const fallbackCache = readCachedNotes();
      if (isRetryableSyncError(err) && (fallbackCache || hasQueueWork(q))) {
        const merged = buildMergedState(fallbackCache || {}, q);
        dispatch({ type: 'HYDRATE_OFFLINE', ...merged });
        if (hasQueueWork(q) && scheduleRetryRef.current) scheduleRetryRef.current();
      } else {
        dispatch({ type: 'ERROR', error: err?.response?.data?.error || 'Could not load notes' });
      }
      return [];
    }
  }, [clearWorkingDraft]);

  useEffect(() => { load(); }, [load]);

  const flushNote = useCallback((id, { keepalive = false } = {}) => {
    const resolvedId = resolveId(id);
    const q = readQueue();
    const queuedPatch = q.pendingPatches[resolvedId]?.patch;
    const pending = pendingRef.current[resolvedId];
    if ((!pending && !queuedPatch) || inflightRef.current[resolvedId]) {
      return inflightRef.current[resolvedId] || Promise.resolve(null);
    }
    if (pending) {
      clearTimeout(pending.timer);
      delete pendingRef.current[resolvedId];
    }

    const note = notesRef.current[resolvedId];
    if (!note) return Promise.resolve(null);
    const patch = {};
    Object.entries({ ...(queuedPatch || {}), ...(pending?.patch || {}) }).forEach(([k, v]) => {
      if (v !== undefined) patch[k] = v;
    });
    if (Object.keys(patch).length === 0) return Promise.resolve(null);

    const now = new Date().toISOString();
    q.pendingPatches[resolvedId] = { patch, updatedAt: now, status: 'saving', error: null };
    writeQueue(q);

    if (mountedRef.current) {
      dispatch({
        type: 'SAVE_STATE',
        id: resolvedId,
        value: 'saving',
        syncMeta: { status: 'saving', isLocalDraft: false, error: null, updatedAt: now },
      });
    }

    const payload = { ...patch, expectedUpdatedAt: note.updatedAt };
    if (!sentFieldsRef.current[resolvedId]) sentFieldsRef.current[resolvedId] = new Set();
    Object.keys(patch).forEach(k => sentFieldsRef.current[resolvedId].add(k));

    const request = keepalive
      ? updateNoteKeepalive(resolvedId, payload, readToken())
      : updateNoteApi(resolvedId, payload);

    const promise = Promise.resolve(request)
      .then(serverNote => {
        if (!mountedRef.current || !serverNote || !serverNote.id) return serverNote || null;
        const sent = sentFieldsRef.current[resolvedId] || new Set();
        const merged = { ...serverNote };
        sent.forEach(k => { delete merged[k]; });
        const stillPending = pendingRef.current[resolvedId] && Object.keys(pendingRef.current[resolvedId].patch).length > 0;

        const qAfter = readQueue();
        if (stillPending) {
          qAfter.pendingPatches[resolvedId] = {
            patch: pendingRef.current[resolvedId].patch,
            updatedAt: new Date().toISOString(),
            status: 'pending',
            error: null,
          };
        } else {
          delete qAfter.pendingPatches[resolvedId];
        }
        writeQueue(qAfter);

        dispatch({
          type: 'PATCH',
          id: resolvedId,
          patch: merged,
          saving: stillPending,
          saved: !stillPending,
          syncMeta: stillPending
            ? { status: 'saving', isLocalDraft: false, error: null, updatedAt: new Date().toISOString() }
            : null,
        });
        if (!stillPending) {
          sentFieldsRef.current[resolvedId] = new Set();
          retryDelayRef.current = RETRY_BASE_MS;
          writeCachedNotes({ ...notesRef.current, [resolvedId]: { ...notesRef.current[resolvedId], ...merged } });
          setTimeout(() => {
            if (mountedRef.current && saveStateRef.current[resolvedId] === 'saved') {
              dispatch({ type: 'SAVE_STATE', id: resolvedId, value: null });
            }
          }, SAVED_FLASH_MS);
        }
        return serverNote;
      })
      .catch(err => {
        if (!mountedRef.current) return null;
        if (err && err.response && err.response.status === 409) {
          const qAfter = readQueue();
          delete qAfter.pendingPatches[resolvedId];
          writeQueue(qAfter);
          const serverNote = err.response.data && err.response.data.note;
          if (serverNote) {
            const merged = { ...serverNote };
            (sentFieldsRef.current[resolvedId] || new Set()).forEach(k => { delete merged[k]; });
            dispatch({ type: 'PATCH', id: resolvedId, patch: merged, saveState: null, syncMeta: null });
          }
        } else if (isRetryableSyncError(err)) {
          const newer = pendingRef.current[resolvedId]?.patch || {};
          const preserved = { ...patch, ...newer };
          pendingRef.current[resolvedId] = { patch: preserved, timer: null };
          const reason = (typeof navigator !== 'undefined' && navigator.onLine === false)
            ? 'Offline — saved locally and will sync when back online'
            : 'Connection slow or unavailable — saved locally, retrying automatically';
          const qAfter = readQueue();
          qAfter.pendingPatches[resolvedId] = {
            patch: preserved,
            updatedAt: new Date().toISOString(),
            status: 'pending',
            error: reason,
          };
          writeQueue(qAfter);
          dispatch({
            type: 'SAVE_STATE',
            id: resolvedId,
            value: 'pending',
            syncMeta: { status: 'pending', isLocalDraft: false, error: reason, updatedAt: new Date().toISOString() },
          });
          if (scheduleRetryRef.current) scheduleRetryRef.current();
        } else {
          const qAfter = readQueue();
          delete qAfter.pendingPatches[resolvedId];
          writeQueue(qAfter);
          dispatch({
            type: 'SAVE_STATE',
            id: resolvedId,
            value: 'error',
            syncMeta: { status: 'error', isLocalDraft: false, error: err?.response?.data?.error || 'Could not save note', updatedAt: new Date().toISOString() },
          });
          dispatch({ type: 'ERROR', error: err?.response?.data?.error || 'Could not save note' });
        }
        return null;
      })
      .finally(() => {
        delete inflightRef.current[resolvedId];
        if (pendingRef.current[resolvedId] && pendingRef.current[resolvedId].timer !== null) {
          flushNote(resolvedId);
        }
      });

    inflightRef.current[resolvedId] = promise;
    return promise;
  }, [resolveId]);

  const saveNote = useCallback((id, patch, { immediate = false } = {}) => {
    const resolvedId = resolveId(id);
    const existing = pendingRef.current[resolvedId] || { patch: {} };
    clearTimeout(existing.timer);
    const merged = { ...existing.patch, ...patch };
    const now = new Date().toISOString();

    const q = readQueue();
    const prevQueued = q.pendingPatches[resolvedId]?.patch || {};
    q.pendingPatches[resolvedId] = {
      patch: { ...prevQueued, ...merged },
      updatedAt: now,
      status: immediate ? 'saving' : 'pending',
      error: null,
    };
    writeQueue(q);

    dispatch({
      type: 'PATCH',
      id: resolvedId,
      patch,
      saving: immediate,
      saveState: immediate ? 'saving' : 'pending',
      syncMeta: { status: immediate ? 'saving' : 'pending', isLocalDraft: false, error: null, updatedAt: now },
    });

    if (immediate) {
      pendingRef.current[resolvedId] = { patch: merged, timer: null };
      return flushNote(resolvedId);
    } else {
      const timer = setTimeout(() => flushNote(resolvedId), AUTOSAVE_DELAY);
      pendingRef.current[resolvedId] = { patch: merged, timer };
      return Promise.resolve(null);
    }
  }, [flushNote, resolveId]);

  const flushDraft = useCallback((tempId) => {
    if (!isLocalDraftId(tempId)) return Promise.resolve(null);
    if (inflightDraftsRef.current[tempId]) return inflightDraftsRef.current[tempId];
    if (pendingDraftTimersRef.current[tempId]) {
      clearTimeout(pendingDraftTimersRef.current[tempId]);
      delete pendingDraftTimersRef.current[tempId];
    }

    const q = readQueue();
    const draftNote = notesRef.current[tempId] || q.drafts[tempId];
    if (!draftNote || draftNote.isTrashed) return Promise.resolve(null);

    const sentVersion = draftVersionsRef.current[tempId] || 0;
    const payload = {
      title: draftNote.title || '',
      body: draftNote.body || '',
      contentHtml: draftNote.contentHtml || '',
      color: draftNote.color || 'default',
      isPinned: !!draftNote.isPinned,
      isArchived: !!draftNote.isArchived,
    };

    if (mountedRef.current) {
      dispatch({
        type: 'SAVE_STATE',
        id: tempId,
        value: 'saving',
        syncMeta: { status: 'saving', isLocalDraft: true, error: null, updatedAt: draftNote.updatedAt },
      });
    }

    const promise = createNoteApi(payload)
      .then(created => {
        const qAfter = readQueue();
        const latest = notesRef.current[tempId] || qAfter.drafts[tempId];
        delete qAfter.drafts[tempId];
        writeQueue(qAfter);

        const modifiedWhileInflight = (draftVersionsRef.current[tempId] || 0) !== sentVersion;
        if (mountedRef.current) {
          const finalNote = modifiedWhileInflight && latest
            ? {
                ...created,
                title: latest.title,
                body: latest.body,
                contentHtml: latest.contentHtml,
                color: latest.color,
                isPinned: !!latest.isPinned,
                isArchived: !!latest.isArchived,
                isTrashed: !!latest.isTrashed,
              }
            : created;
          dispatch({
            type: 'PROMOTE_DRAFT',
            tempId,
            note: finalNote,
            saveState: modifiedWhileInflight ? 'pending' : 'saved',
          });
          writeCachedNotes({ ...notesRef.current, [created.id]: finalNote });
        }

        const cbs = draftCallbacksRef.current[tempId] || [];
        delete draftCallbacksRef.current[tempId];
        cbs.forEach(cb => { try { cb(created, tempId); } catch {} });

        if (modifiedWhileInflight && latest && mountedRef.current) {
          saveNote(created.id, {
            title: latest.title,
            body: latest.body,
            contentHtml: latest.contentHtml,
            color: latest.color,
            isPinned: !!latest.isPinned,
            isArchived: !!latest.isArchived,
          }, { immediate: true });
        } else {
          retryDelayRef.current = RETRY_BASE_MS;
          setTimeout(() => {
            if (mountedRef.current && saveStateRef.current[created.id] === 'saved') {
              dispatch({ type: 'SAVE_STATE', id: created.id, value: null });
            }
          }, SAVED_FLASH_MS);
        }
        return created;
      })
      .catch(err => {
        if (!mountedRef.current) return null;
        if (isRetryableSyncError(err)) {
          const reason = (typeof navigator !== 'undefined' && navigator.onLine === false)
            ? 'Offline — saved as draft and will sync when back online'
            : 'Waiting to sync — saved safely on this device';
          const qAfter = readQueue();
          if (qAfter.drafts[tempId]) {
            qAfter.drafts[tempId].syncStatus = 'pending';
            qAfter.drafts[tempId].syncError = reason;
            writeQueue(qAfter);
          }
          dispatch({
            type: 'SAVE_STATE',
            id: tempId,
            value: 'pending',
            syncMeta: { status: 'pending', isLocalDraft: true, error: reason, updatedAt: new Date().toISOString() },
          });
          if (scheduleRetryRef.current) scheduleRetryRef.current();
        } else {
          const errMsg = err?.response?.data?.error || 'Could not save draft';
          const qAfter = readQueue();
          if (qAfter.drafts[tempId]) {
            qAfter.drafts[tempId].syncStatus = 'error';
            qAfter.drafts[tempId].syncError = errMsg;
            writeQueue(qAfter);
          }
          dispatch({
            type: 'SAVE_STATE',
            id: tempId,
            value: 'error',
            syncMeta: { status: 'error', isLocalDraft: true, error: errMsg, updatedAt: new Date().toISOString() },
          });
          dispatch({ type: 'ERROR', error: errMsg });
        }
        return null;
      })
      .finally(() => {
        delete inflightDraftsRef.current[tempId];
      });

    inflightDraftsRef.current[tempId] = promise;
    creatingRef.current = promise;
    return promise;
  }, [saveNote]);

  const saveDraft = useCallback((draft, { immediate = false, onCreated } = {}) => {
    const resolvedId = resolveId(draft.id);
    const titleStr = draft.title || '';
    const bodyStr = draft.body || '';
    const htmlStr = draft.contentHtml || '';
    const meaningful =
      titleStr.trim() !== '' ||
      bodyStr.trim() !== '' ||
      hasStructuralContent(htmlStr) ||
      (draft.color && draft.color !== 'default') ||
      !!draft.isPinned;

    const payload = {
      title: titleStr,
      body: bodyStr,
      contentHtml: htmlStr,
      color: draft.color || 'default',
      isPinned: !!draft.isPinned,
    };

    if (typeof resolvedId === 'number') {
      saveNote(resolvedId, payload, { immediate });
      return Promise.resolve(null);
    }

    const isExistingDraft = isLocalDraftId(resolvedId);
    if (!isExistingDraft) {
      if (!meaningful) return Promise.resolve(null);
    }

    const tempId = isExistingDraft ? resolvedId : makeLocalDraftId();
    const now = new Date().toISOString();
    const existing = notesRef.current[tempId];
    const draftObj = {
      id: tempId,
      title: titleStr,
      body: bodyStr,
      contentHtml: htmlStr,
      color: payload.color,
      isPinned: payload.isPinned,
      isArchived: existing ? !!existing.isArchived : !!draft.isArchived,
      isTrashed: existing ? !!existing.isTrashed : false,
      sortOrder: existing?.sortOrder ?? -999999,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      isLocalDraft: true,
      syncStatus: immediate ? 'saving' : 'pending',
    };

    draftVersionsRef.current[tempId] = (draftVersionsRef.current[tempId] || 0) + 1;
    clearWorkingDraft();

    const q = readQueue();
    q.drafts[tempId] = draftObj;
    writeQueue(q);

    dispatch({ type: 'UPSERT', note: draftObj });
    dispatch({
      type: 'SAVE_STATE',
      id: tempId,
      value: immediate ? 'saving' : 'pending',
      syncMeta: { status: immediate ? 'saving' : 'pending', isLocalDraft: true, error: null, updatedAt: now },
    });

    if (onCreated) {
      if (!draftCallbacksRef.current[tempId]) draftCallbacksRef.current[tempId] = [];
      draftCallbacksRef.current[tempId].push(onCreated);
      try { onCreated(null, tempId); } catch {}
    }

    if (immediate) {
      return flushDraft(tempId);
    }

    if (pendingDraftTimersRef.current[tempId]) clearTimeout(pendingDraftTimersRef.current[tempId]);
    pendingDraftTimersRef.current[tempId] = setTimeout(() => flushDraft(tempId), AUTOSAVE_DELAY);
    return Promise.resolve(draftObj);
  }, [resolveId, saveNote, clearWorkingDraft, flushDraft]);

  const awaitDraft = useCallback(async () => {
    if (creatingRef.current) { try { await creatingRef.current; } catch {} }
  }, []);

  const discardDraft = useCallback((id) => {
    const resolvedId = resolveId(id);
    if (!isLocalDraftId(resolvedId)) return false;
    if (pendingDraftTimersRef.current[resolvedId]) {
      clearTimeout(pendingDraftTimersRef.current[resolvedId]);
      delete pendingDraftTimersRef.current[resolvedId];
    }
    delete draftCallbacksRef.current[resolvedId];
    const q = readQueue();
    delete q.drafts[resolvedId];
    writeQueue(q);
    dispatch({ type: 'REMOVE', id: resolvedId });
    return true;
  }, [resolveId]);

  const mutateNote = useCallback(async (id, patch) => {
    const resolvedId = resolveId(id);
    const prev = notesRef.current[resolvedId];
    if (!prev) return null;

    if (isLocalDraftId(resolvedId)) {
      const now = new Date().toISOString();
      const updated = { ...prev, ...patch, updatedAt: now, isLocalDraft: true };
      const q = readQueue();
      q.drafts[resolvedId] = updated;
      writeQueue(q);
      draftVersionsRef.current[resolvedId] = (draftVersionsRef.current[resolvedId] || 0) + 1;
      dispatch({
        type: 'PATCH',
        id: resolvedId,
        patch: { ...patch, updatedAt: now },
        saveState: 'pending',
        syncMeta: { status: 'pending', isLocalDraft: true, error: null, updatedAt: now },
      });
      return updated;
    }

    dispatch({ type: 'PATCH', id: resolvedId, patch });
    const pending = pendingRef.current[resolvedId];
    const queued = readQueue();
    const mergedPatch = { ...(queued.pendingPatches[resolvedId]?.patch || {}), ...(pending?.patch || {}), ...patch };
    if (pending) { clearTimeout(pending.timer); delete pendingRef.current[resolvedId]; }
    try {
      const serverNote = await updateNoteApi(resolvedId, mergedPatch);
      const qAfter = readQueue();
      delete qAfter.pendingPatches[resolvedId];
      writeQueue(qAfter);
      if (mountedRef.current) {
        dispatch({ type: 'PATCH', id: resolvedId, patch: { ...serverNote }, saved: true, syncMeta: null });
        writeCachedNotes({ ...notesRef.current, [resolvedId]: { ...serverNote } });
      }
      setTimeout(() => {
        if (mountedRef.current && saveStateRef.current[resolvedId] === 'saved') {
          dispatch({ type: 'SAVE_STATE', id: resolvedId, value: null });
        }
      }, SAVED_FLASH_MS);
      return serverNote;
    } catch (err) {
      if (mountedRef.current) {
        if (isRetryableSyncError(err)) {
          const now = new Date().toISOString();
          const reason = (typeof navigator !== 'undefined' && navigator.onLine === false)
            ? 'Offline — saved locally and will sync when back online'
            : 'Waiting to sync — saved safely on this device';
          const qAfter = readQueue();
          qAfter.pendingPatches[resolvedId] = { patch: mergedPatch, updatedAt: now, status: 'pending', error: reason };
          writeQueue(qAfter);
          pendingRef.current[resolvedId] = { patch: mergedPatch, timer: null };
          dispatch({
            type: 'SAVE_STATE',
            id: resolvedId,
            value: 'pending',
            syncMeta: { status: 'pending', isLocalDraft: false, error: reason, updatedAt: now },
          });
          if (scheduleRetryRef.current) scheduleRetryRef.current();
          return { ...prev, ...patch };
        }
        if (prev) {
          dispatch({ type: 'PATCH', id: resolvedId, patch: { ...prev } });
          dispatch({ type: 'ERROR', error: err?.response?.data?.error || 'Could not update note' });
        }
      }
      throw err;
    }
  }, [resolveId]);

  const removeNote = useCallback(async (id) => {
    const resolvedId = resolveId(id);
    if (isLocalDraftId(resolvedId)) {
      return discardDraft(resolvedId);
    }
    const prev = notesRef.current[resolvedId];
    dispatch({ type: 'REMOVE', id: resolvedId });
    const q = readQueue();
    delete q.pendingPatches[resolvedId];
    writeQueue(q);
    try {
      await deleteNoteApi(resolvedId);
      const cached = readCachedNotes();
      if (cached) {
        delete cached[resolvedId];
        writeCachedNotes(cached);
      }
      return true;
    } catch (err) {
      if (mountedRef.current) {
        if (isRetryableSyncError(err)) {
          const qAfter = readQueue();
          if (!qAfter.pendingDeletes.includes(resolvedId)) {
            qAfter.pendingDeletes.push(resolvedId);
            writeQueue(qAfter);
          }
          if (scheduleRetryRef.current) scheduleRetryRef.current();
          return true;
        }
        if (prev) {
          dispatch({ type: 'UPSERT', note: prev });
          dispatch({ type: 'ERROR', error: err?.response?.data?.error || 'Could not delete note' });
        }
      }
      return false;
    }
  }, [resolveId, discardDraft]);

  const emptyTrash = useCallback(async () => {
    const all = notesRef.current;
    const trashed = Object.values(all).filter(n => n.isTrashed);
    const trashedLocalIds = trashed.filter(n => isLocalDraftId(n.id)).map(n => n.id);
    const q = readQueue();
    trashedLocalIds.forEach(id => { delete q.drafts[id]; });
    writeQueue(q);

    dispatch({ type: 'REPLACE_ALL', notes: Object.fromEntries(
      Object.entries(all).filter(([, n]) => !n.isTrashed)
    ) });
    try {
      await emptyTrashApi();
      return true;
    } catch (err) {
      if (mountedRef.current) {
        trashed.forEach(n => dispatch({ type: 'UPSERT', note: n }));
        dispatch({ type: 'ERROR', error: err?.response?.data?.error || 'Could not empty trash' });
      }
      return false;
    }
  }, []);

  const commitOrder = useCallback((pinnedIds, otherIds) => {
    const entries = [];
    pinnedIds.forEach((id, i) => entries.push({ id: resolveId(id), sortOrder: (i + 1) * 10, isPinned: true }));
    otherIds.forEach((id, i) => entries.push({ id: resolveId(id), sortOrder: (i + 1) * 10, isPinned: false }));

    const notes = { ...notesRef.current };
    const q = readQueue();
    entries.forEach(({ id, sortOrder, isPinned }) => {
      if (notes[id]) notes[id] = { ...notes[id], sortOrder, isPinned };
      if (isLocalDraftId(id) && q.drafts[id]) {
        q.drafts[id] = { ...q.drafts[id], sortOrder, isPinned };
      }
    });
    dispatch({ type: 'REPLACE_ALL', notes });

    const serverEntries = entries.filter(e => Number.isInteger(e.id));
    if (serverEntries.length === 0) {
      writeQueue(q);
      return;
    }

    reorderApi(serverEntries)
      .then(() => {
        const qAfter = readQueue();
        qAfter.pendingOrder = null;
        writeQueue(qAfter);
      })
      .catch(err => {
        if (isRetryableSyncError(err)) {
          const qAfter = readQueue();
          qAfter.pendingOrder = serverEntries;
          writeQueue(qAfter);
          if (scheduleRetryRef.current) scheduleRetryRef.current();
          return;
        }
        dispatch({ type: 'ERROR', error: 'Could not save the new order' });
        load(true);
      });
  }, [load, resolveId]);

  const retryNoteSync = useCallback(async (id) => {
    const resolvedId = resolveId(id);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { ok: false, offline: true };
    }
    if (isLocalDraftId(resolvedId)) {
      const created = await flushDraft(resolvedId);
      return { ok: Boolean(created), synced: created ? 1 : 0, offline: false };
    }
    const res = await flushNote(resolvedId);
    return { ok: Boolean(res), synced: res ? 1 : 0, offline: false };
  }, [resolveId, flushDraft, flushNote]);

  const syncAll = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { synced: 0, remaining: Object.keys(readQueue().drafts).length + Object.keys(readQueue().pendingPatches).length, offline: true };
    }
    if (syncingAllRef.current) return { synced: 0, remaining: 0, busy: true };
    syncingAllRef.current = true;
    let synced = 0;
    try {
      const q = readQueue();
      if (q.pendingDeletes.length > 0) {
        const remainingDeletes = [];
        for (const delId of q.pendingDeletes) {
          try {
            await deleteNoteApi(delId);
            synced += 1;
          } catch (err) {
            if (isRetryableSyncError(err)) remainingDeletes.push(delId);
          }
        }
        const qD = readQueue();
        qD.pendingDeletes = remainingDeletes;
        writeQueue(qD);
      }

      for (const draftId of Object.keys(q.drafts || {})) {
        const created = await flushDraft(draftId);
        if (created) synced += 1;
      }

      const patchIds = new Set([
        ...Object.keys(q.pendingPatches || {}),
        ...Object.keys(pendingRef.current || {}),
      ]);
      for (const pid of patchIds) {
        const numId = /^\d+$/.test(String(pid)) ? Number(pid) : pid;
        const res = await flushNote(numId);
        if (res) synced += 1;
      }

      const qOrder = readQueue();
      if (qOrder.pendingOrder && qOrder.pendingOrder.length > 0) {
        try {
          await reorderApi(qOrder.pendingOrder);
          const qClear = readQueue();
          qClear.pendingOrder = null;
          writeQueue(qClear);
          synced += 1;
        } catch {}
      }

      const qLeft = readQueue();
      const remaining =
        Object.values(qLeft.drafts || {}).filter(d => d && !d.isTrashed).length +
        Object.keys(qLeft.pendingPatches || {}).length +
        (qLeft.pendingDeletes || []).length;
      if (remaining === 0) retryDelayRef.current = RETRY_BASE_MS;
      return { synced, remaining, offline: false };
    } finally {
      syncingAllRef.current = false;
    }
  }, [flushDraft, flushNote]);

  const scheduleRetry = useCallback((immediate = false) => {
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    const delay = immediate ? 100 : retryDelayRef.current;
    retryTimerRef.current = setTimeout(() => {
      retryTimerRef.current = null;
      if (!mountedRef.current) return;
      const q = readQueue();
      if (!hasQueueWork(q)) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      retryDelayRef.current = Math.min(RETRY_MAX_MS, Math.round(retryDelayRef.current * 1.6));
      syncAll();
    }, delay);
  }, [syncAll]);
  scheduleRetryRef.current = scheduleRetry;

  const flushAll = useCallback(({ keepalive = false } = {}) => {
    Object.keys(pendingRef.current).forEach(id => flushNote(id, { keepalive }));
  }, [flushNote]);

  useEffect(() => {
    const onOnline = () => {
      if (!mountedRef.current) return;
      dispatch({ type: 'ONLINE', online: true });
      retryDelayRef.current = RETRY_BASE_MS;
      syncAll();
    };
    const onOffline = () => {
      if (!mountedRef.current) return;
      dispatch({ type: 'ONLINE', online: false });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushAll();
      else if (document.visibilityState === 'visible' && hasQueueWork(readQueue())) syncAll();
    };
    const onPageHide = () => flushAll({ keepalive: true });
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [flushAll, syncAll]);

  return useMemo(() => ({
    notes: state.notes,
    loading: state.loading,
    error: state.error,
    saveState: state.saveState,
    syncMeta: state.syncMeta,
    promotedIds: state.promotedIds,
    online: state.online,
    resolveId,
    load,
    saveNote,
    saveDraft,
    stageWorkingDraft,
    clearWorkingDraft,
    discardDraft,
    awaitDraft,
    mutateNote,
    removeNote,
    emptyTrash,
    commitOrder,
    flushAll,
    retryNoteSync,
    syncAll,
    clearError: () => dispatch({ type: 'ERROR', error: null }),
  }), [
    state.notes, state.loading, state.error, state.saveState, state.syncMeta,
    state.promotedIds, state.online, resolveId, load, saveNote, saveDraft,
    stageWorkingDraft, clearWorkingDraft, discardDraft, awaitDraft, mutateNote,
    removeNote, emptyTrash, commitOrder, flushAll, retryNoteSync, syncAll,
  ]);
}
