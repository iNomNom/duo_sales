import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';

const SUPERADMIN_TOKEN_KEY = 'duo_superadmin_token';

const KeyIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3M17 4l3 3"/></svg>
);
const UploadIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
);
const DatabaseIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/><path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3"/></svg>
);

export default function SuperAdmin() {
  const navigate = useNavigate();
  const { loginWithToken } = useAuth();
  const [secretKey, setSecretKey] = useState('');
  const [authed, setAuthed] = useState(() => !!localStorage.getItem(SUPERADMIN_TOKEN_KEY));
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // Tabs: 'admins' | 'all-users' | 'restore'
  const [tab, setTab] = useState('admins');
  const [dataLoaded, setDataLoaded] = useState(false);
  const [admins, setAdmins] = useState([]);
  const [users, setUsers] = useState([]);

  // Supabase DB stats & .db backup restore
  const [dbStats, setDbStats] = useState(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [restoreFile, setRestoreFile] = useState(null);
  const [restoring, setRestoring] = useState(false);
  const [restoreProgress, setRestoreProgress] = useState(0);
  const [restoreResult, setRestoreResult] = useState(null);
  const [restoreError, setRestoreError] = useState('');
  const fileInputRef = useRef(null);

  // Directory Control Modals
  const [pwModal, setPwModal] = useState(null);
  const [newPw, setNewPw] = useState('');
  const [pwMsg, setPwMsg] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState({ name: '', email: '', password: '', role: 'admin' });
  const [createMsg, setCreateMsg] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState(null);
  const [impersonatingId, setImpersonatingId] = useState(null);
  const [userActionMsg, setUserActionMsg] = useState('');
  const [activeFocusField, setActiveFocusField] = useState(null);

  const getAuthHeader = () => {
    const token = localStorage.getItem(SUPERADMIN_TOKEN_KEY);
    return { headers: { Authorization: `Bearer ${token}` } };
  };

  const handleLogout = () => {
    localStorage.removeItem(SUPERADMIN_TOKEN_KEY);
    localStorage.removeItem('duo_refresh_token');
    setAuthed(false);
    setDataLoaded(false);
  };

  const handleVerify = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await axios.post('/api/superadmin/verify', { secretKey });
      localStorage.setItem(SUPERADMIN_TOKEN_KEY, res.data.token);
      setAuthed(true);
    } catch (err) {
      setError(err.response?.data?.error || 'Master Key Verification Aborted.');
    } finally {
      setLoading(false);
    }
  };

  const loadData = async () => {
    try {
      const [adminsRes, usersRes] = await Promise.all([
        axios.get('/api/superadmin/admins', getAuthHeader()),
        axios.get('/api/superadmin/users', getAuthHeader()),
      ]);
      setAdmins(adminsRes.data);
      setUsers(usersRes.data);
      setDataLoaded(true);
    } catch (err) {
      if (err.response?.status === 401) {
        handleLogout();
        setError('Session token rejected. Verification required.');
      }
    }
};

  const loadDbStats = async () => {
    setStatsLoading(true);
    try {
      const res = await axios.get('/api/superadmin/db-stats', getAuthHeader());
      setDbStats(res.data);
    } catch (err) {
      if (err.response?.status === 401) {
        handleLogout();
      }
    } finally {
      setStatsLoading(false);
    }
};

  const handleRestoreDb = async () => {
    if (!restoreFile) return;
    if (!window.confirm(`Restore "${restoreFile.name}" into Supabase? All current records will be replaced atomically with the uploaded backup.`)) return;
    setRestoring(true);
    setRestoreProgress(0);
    setRestoreError('');
    setRestoreResult(null);
    try {
      const res = await axios.post('/api/superadmin/restore-db', restoreFile, {
        headers: {
          ...getAuthHeader().headers,
          'Content-Type': 'application/octet-stream',
        },
        onUploadProgress: (evt) => {
          if (evt.total) setRestoreProgress(Math.round((evt.loaded * 100) / evt.total));
        },
      });
      setRestoreResult(res.data);
      setRestoreFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await Promise.all([loadDbStats(), loadData()]);
    } catch (err) {
      setRestoreError(err.response?.data?.error || 'Failed to restore database backup.');
    } finally {
      setRestoring(false);
    }
};

  const handlePasswordChange = async () => {
    if (!newPw || newPw.length < 6) { setPwMsg('Length restriction error.'); return; }
    try {
      const res = await axios.put(`/api/superadmin/users/${pwModal.id}/password`, { newPassword: newPw }, getAuthHeader());
      setPwMsg(res.data.message);
      setNewPw('');
      setTimeout(() => { setPwModal(null); setPwMsg(''); loadData(); }, 1500);
    } catch (err) {
      setPwMsg(err.response?.data?.error || 'Aborted.');
    }
};

  const handleCreateAdmin = async () => {
    if (!createForm.name || !createForm.email || !createForm.password) {
      setCreateMsg('All structures are required.');
      return;
    }
    try {
      const res = await axios.post('/api/superadmin/admins', createForm, getAuthHeader());
      setCreateMsg(res.data.message);
      setCreateForm({ name: '', email: '', password: '', role: 'admin' });
      setTimeout(() => { setShowCreate(false); setCreateMsg(''); loadData(); loadDbStats(); }, 1500);
    } catch (err) {
      setCreateMsg(err.response?.data?.error || 'Account persistence mismatch.');
    }
};

  const handleLoginAs = async (usr) => {
    setImpersonatingId(usr.id);
    setUserActionMsg('');
    try {
      const res = await axios.post(`/api/superadmin/impersonate/${usr.id}`, {}, getAuthHeader());
      loginWithToken(res.data.token, res.data.user);
      navigate('/');
    } catch (err) {
      setUserActionMsg(err.response?.data?.error || `Failed to sign in as ${usr.name}.`);
    } finally {
      setImpersonatingId(null);
    }
};

  const handleDeleteUser = async (userId) => {
    try {
      await axios.delete(`/api/superadmin/users/${userId}`, getAuthHeader());
      setDeleteConfirm(null);
      loadData();
      loadDbStats();
    } catch (err) {
      alert(err.response?.data?.error || 'Identity deletion aborted.');
    }
};

  useEffect(() => {
    if (authed) {
      if (!dataLoaded) loadData();
      loadDbStats();
    }
  }, [authed]);

  const styles = {
    wrapper: {
      backgroundColor: '#141414',
      color: '#dedede',
      height: '100vh',
      display: 'flex',
      flexDirection: 'column',
      overflow: 'hidden',
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    },
    header: {
      backgroundColor: '#111111',
      borderBottom: '1px solid #2e2e2e',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: '0 20px',
      height: '56px',
      flexShrink: 0,
    },
    breadcrumbs: {
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
      fontSize: '13.5px',
    },
    badge: {
      backgroundColor: '#2a2a2a',
      color: '#34D59A',
      fontSize: '10px',
      fontWeight: '600',
      padding: '2px 6px',
      borderRadius: '4px',
      border: '1px solid rgba(52, 213, 154, 0.2)',
      textTransform: 'uppercase',
    },
    layoutBody: { display: 'flex', flex: 1, overflow: 'hidden' },
    sidebar: {
      width: '240px',
      backgroundColor: '#141414',
      borderRight: '1px solid #2e2e2e',
      padding: '20px 8px',
      display: 'flex',
      flexDirection: 'column',
      justifyContent: 'space-between',
      flexShrink: 0,
    },
    workspace: {
      flex: 1,
      backgroundColor: '#191919',
      overflow: 'hidden',
      display: 'flex',
      flexDirection: 'column',
    },
    btnAccent: {
      backgroundColor: '#34D59A',
      color: '#111111',
      border: 'none',
      padding: '8px 14px',
      borderRadius: '4px',
      fontWeight: '600',
      fontSize: '13px',
      cursor: 'pointer',
      display: 'inline-flex',
      alignItems: 'center',
      gap: '6px',
    },
    btnSecondary: {
      backgroundColor: '#222222',
      border: '1px solid #2e2e2e',
      color: '#dedede',
      padding: '8px 12px',
      borderRadius: '4px',
      fontSize: '13px',
      cursor: 'pointer',
    },
    modalOverlay: {
      position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
      backgroundColor: 'rgba(5, 5, 5, 0.85)',
      backdropFilter: 'blur(8px)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      zIndex: 100, padding: '20px',
    },
    modalCard: {
      backgroundColor: '#141414',
      border: '1px solid #2e2e2e',
      borderRadius: '12px',
      padding: '24px',
      width: '100%',
      maxWidth: '460px',
      boxShadow: '0 20px 80px rgba(0,0,0,0.6)',
    },
  };

  if (!authed) {
    return (
      <div style={{ ...styles.wrapper, minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundImage: 'radial-gradient(circle at top, rgba(52, 213, 154, 0.04) 0%, transparent 50%)', padding: '20px' }}>
        <div style={{ width: '100%', maxWidth: '420px', backgroundColor: '#111111', border: '1px solid #2e2e2e', borderRadius: '12px', padding: '36px', textAlign: 'center', boxShadow: '0 20px 80px rgba(0,0,0,0.5)' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: '24px', backgroundColor: 'rgba(52, 213, 154, 0.1)', border: '1px solid rgba(52, 213, 154, 0.3)', padding: '12px', borderRadius: '12px', boxShadow: '0 0 24px rgba(52, 213, 154, 0.2)' }}>
            <svg width="24" height="24" viewBox="0 0 58 58" fill="none"><path d="M58 0.016V58L35.369 38.559V58H0V0L58 0.016zM7.11 50.96h21.15V23.111l22.631 19.826V7.054L7.11 7.042v43.918z" fill="#34D59A"/></svg>
          </div>
          <h1 style={{ fontSize: '22px', fontWeight: '700', color: '#fff', marginBottom: '8px' }}>Decrypt Console Terminal</h1>
          <p style={{ fontSize: '13.5px', color: '#888888', lineHeight: '1.5', marginBottom: '30px' }}>Verify decryption credentials to access superadmin controls.</p>
          {error && <div style={{ backgroundColor: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.2)', color: '#fca5a5', fontSize: '13px', padding: '10px 14px', borderRadius: '6px', marginBottom: '20px', textAlign: 'left' }}>{error}</div>}
          <form onSubmit={handleVerify}>
            <div style={{ display: 'flex', flexDirection: 'column', textAlign: 'left', marginBottom: '24px' }}>
              <label style={{ fontSize: '11px', textTransform: 'uppercase', color: '#888888', letterSpacing: '0.05em', marginBottom: '8px', fontWeight: '700' }}>Terminal Secret Key</label>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <span style={{ position: 'absolute', left: '14px', color: '#888888', display: 'flex', alignItems: 'center' }}><KeyIcon /></span>
                <input
                  type="password"
                  value={secretKey}
                  onChange={e => setSecretKey(e.target.value)}
                  placeholder="••••••••••••"
                  required
                  onFocus={() => setActiveFocusField('login')}
                  onBlur={() => setActiveFocusField(null)}
                  style={{
                    backgroundColor: '#191919',
                    border: '1px solid #2e2e2e',
                    borderColor: activeFocusField === 'login' ? '#34D59A' : '#2e2e2e',
                    boxShadow: activeFocusField === 'login' ? '0 0 12px rgba(52, 213, 154, 0.15)' : 'none',
                    color: '#fff',
                    fontSize: '14px',
                    padding: '12px 14px 12px 42px',
                    borderRadius: '6px',
                    outline: 'none',
                    width: '100%',
                    transition: 'all 0.15s ease',
                  }}
                />
              </div>
            </div>
            <button type="submit" disabled={loading} style={{ width: '100%', backgroundColor: '#34D59A', color: '#111', fontWeight: '700', border: 'none', fontSize: '14px', padding: '12px', borderRadius: '6px', cursor: 'pointer' }}>
              {loading ? 'Verifying...' : 'Connect to Instance'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div style={styles.wrapper}>
      <header style={styles.header}>
        <div style={styles.breadcrumbs}>
          <svg width="20" height="20" viewBox="0 0 58 58" fill="none"><path d="M58 0.016V58L35.369 38.559V58H0V0L58 0.016zM7.11 50.96h21.15V23.111l22.631 19.826V7.054L7.11 7.042v43.918z" fill="#34D59A"/></svg>
          <span style={{ color: '#555555' }}>/</span>
          <span>Noman Console</span>
          <span style={styles.badge}>Supabase</span>
          <span style={{ color: '#555555' }}>/</span>
          <span style={{ fontWeight: '600', color: '#fff' }}>SuperAdmin Workspace</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
          <span style={{ fontSize: '12px', color: '#34D59A' }}>● Supabase Connected</span>
          <button onClick={handleLogout} style={{ background: 'transparent', border: '1px solid #2e2e2e', color: '#dedede', padding: '6px 12px', borderRadius: '4px', fontSize: '12px', cursor: 'pointer' }}>Exit Terminal</button>
        </div>
      </header>

      <div style={styles.layoutBody}>
        <aside style={styles.sidebar}>
          <div>
            <div style={{ fontSize: '10px', textTransform: 'uppercase', color: '#888888', letterSpacing: '0.1em', paddingLeft: '10px', marginBottom: '8px', fontWeight: '700' }}>System Config</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginBottom: '24px' }}>
              <button onClick={() => setTab('admins')} style={{ display: 'block', width: '100%', textAlign: 'left', background: tab === 'admins' ? 'rgba(255,255,255,0.06)' : 'transparent', border: 'none', color: tab === 'admins' ? '#34D59A' : '#999', padding: '8px 12px', fontSize: '13.5px', borderRadius: '6px', cursor: 'pointer', fontWeight: tab === 'admins' ? '600' : '400' }}>Admins & Managers</button>
              <button onClick={() => setTab('all-users')} style={{ display: 'block', width: '100%', textAlign: 'left', background: tab === 'all-users' ? 'rgba(255,255,255,0.06)' : 'transparent', border: 'none', color: tab === 'all-users' ? '#34D59A' : '#999', padding: '8px 12px', fontSize: '13.5px', borderRadius: '6px', cursor: 'pointer', fontWeight: tab === 'all-users' ? '600' : '400' }}>Directory Users</button>
            </div>

            <div style={{ fontSize: '10px', textTransform: 'uppercase', color: '#888888', letterSpacing: '0.1em', paddingLeft: '10px', marginBottom: '8px', fontWeight: '700' }}>Database Migration</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <button onClick={() => { setTab('restore'); loadDbStats(); }} style={{ display: 'flex', alignItems: 'center', gap: '8px', width: '100%', textAlign: 'left', background: tab === 'restore' ? 'rgba(255,255,255,0.06)' : 'transparent', border: 'none', color: tab === 'restore' ? '#34D59A' : '#999', padding: '8px 12px', fontSize: '13.5px', borderRadius: '6px', cursor: 'pointer', fontWeight: tab === 'restore' ? '600' : '400' }}>
                <DatabaseIcon />
                <span>Restore Backup (.db)</span>
              </button>
            </div>
          </div>

          <div style={{ backgroundColor: '#111111', border: '1px solid #2e2e2e', padding: '12px', borderRadius: '6px', fontSize: '12px' }}>
            <h4 style={{ color: '#fff', fontSize: '12.5px', marginBottom: '4px', margin: 0 }}>Supabase Postgres</h4>
            <p style={{ color: '#888888', margin: '4px 0 0 0', lineHeight: '1.45' }}>Schema edits, DB columns, and SQL queries are managed directly in the Supabase Dashboard.</p>
          </div>
        </aside>

        <main style={styles.workspace}>
          {(tab === 'admins' || tab === 'all-users') && (
            <div style={{ padding: '24px', overflowY: 'auto', flex: 1 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
                <h2 style={{ fontSize: '18px', fontWeight: '700', color: '#fff', margin: 0 }}>{tab === 'admins' ? 'Administrators & Managers Workspace' : 'All Workspace Profiles'}</h2>
                {tab === 'admins' && (
                  <button onClick={() => setShowCreate(true)} style={styles.btnAccent}>+ Provision Account</button>
                )}
              </div>

              {userActionMsg && (
                <div style={{ backgroundColor: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.3)', color: '#fca5a5', padding: '10px 14px', borderRadius: '6px', marginBottom: '14px', fontSize: '13px' }}>
                  {userActionMsg}
                </div>
              )}

              <div style={{ border: '1px solid #2e2e2e', backgroundColor: '#111111', borderRadius: '8px', overflow: 'hidden' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13.5px' }}>
                  <thead>
                    <tr style={{ background: '#161616', borderBottom: '1px solid #2e2e2e' }}>
                      <th style={{ padding: '14px 18px', color: '#888888', fontWeight: '500' }}>Name</th>
                      <th style={{ padding: '14px 18px', color: '#888888', fontWeight: '500' }}>Email ID</th>
                      <th style={{ padding: '14px 18px', color: '#888888', fontWeight: '500' }}>Permission Scope</th>
                      <th style={{ padding: '14px 18px', color: '#888888', fontWeight: '500' }}>Billing Activation</th>
                      <th style={{ padding: '14px 18px', color: '#888888', fontWeight: '500' }}>Registration Date</th>
                      <th style={{ padding: '14px 18px', color: '#888888', fontWeight: '500', textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(tab === 'admins' ? admins : users).map(usr => (
                      <tr key={usr.id} style={{ borderBottom: '1px solid #222222' }}>
                        <td style={{ padding: '14px 18px', color: '#fff', fontWeight: '500' }}>{usr.name}</td>
                        <td style={{ padding: '14px 18px', color: '#999' }}>{usr.email}</td>
                        <td style={{ padding: '14px 18px' }}>
                          <span style={{
                            padding: '3px 8px', borderRadius: '4px', fontSize: '11px', fontWeight: '600', textTransform: 'uppercase',
                            background: usr.role === 'admin' ? 'rgba(52, 213, 154, 0.08)' : 'rgba(59, 130, 246, 0.08)',
                            color: usr.role === 'admin' ? '#34D59A' : '#3b82f6',
                            border: `1px solid ${usr.role === 'admin' ? 'rgba(52, 213, 154, 0.2)' : 'rgba(59, 130, 246, 0.2)'}`,
                          }}>{usr.role}</span>
                        </td>
                        <td style={{ padding: '14px 18px', color: '#999' }}>Day {usr.sales_cycle_start} of month</td>
                        <td style={{ padding: '14px 18px', color: '#666' }}>{usr.created_at ? new Date(usr.created_at).toLocaleDateString() : 'N/A'}</td>
                        <td style={{ padding: '14px 18px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <button
                            onClick={() => handleLoginAs(usr)}
                            disabled={impersonatingId === usr.id}
                            style={{ ...styles.btnAccent, marginRight: '8px', padding: '6px 10px', fontSize: '12px', opacity: impersonatingId === usr.id ? 0.6 : 1 }}
                          >
                            {impersonatingId === usr.id ? 'Logging in...' : 'Login as'}
                          </button>
                          <button onClick={() => { setPwModal(usr); setNewPw(''); setPwMsg(''); }} style={{ ...styles.btnSecondary, marginRight: '8px', padding: '6px 10px', fontSize: '12px' }}>Reset Password</button>
                          <button onClick={() => setDeleteConfirm(usr)} style={{ backgroundColor: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.3)', color: '#fca5a5', padding: '6px 10px', borderRadius: '4px', fontSize: '12px', cursor: 'pointer' }}>Delete</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'restore' && (
            <div style={{ padding: '24px', overflowY: 'auto', flex: 1 }}>
              <div style={{ maxWidth: '760px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
                  <div>
                    <h2 style={{ fontSize: '18px', fontWeight: '700', color: '#fff', margin: 0 }}>Restore Admin Database Backup (.db)</h2>
                    <p style={{ color: '#888888', fontSize: '13px', margin: '6px 0 0 0' }}>Upload the SQLite backup downloaded by an Admin to migrate or restore all records into Supabase without losing any data.</p>
                  </div>
                  <button onClick={loadDbStats} disabled={statsLoading} style={styles.btnSecondary}>
                    {statsLoading ? 'Refreshing...' : 'Refresh Counts'}
                  </button>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '12px', marginBottom: '20px' }}>
                  {[
                    ['Users', dbStats?.counts?.users ?? '—'],
                    ['Sales', dbStats?.counts?.sales ?? '—'],
                    ['Notes', dbStats?.counts?.notes ?? '—'],
                    ['Notifications', dbStats?.counts?.notifications ?? '—'],
                  ].map(([label, val]) => (
                    <div key={label} style={{ backgroundColor: '#111111', border: '1px solid #2e2e2e', borderRadius: '8px', padding: '14px 16px' }}>
                      <div style={{ fontSize: '11px', color: '#888888', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{label}</div>
                      <div style={{ fontSize: '22px', fontWeight: '700', color: '#34D59A', marginTop: '4px' }}>{val}</div>
                    </div>
                  ))}
                </div>

                <div style={{ backgroundColor: '#111111', border: '1px solid #2e2e2e', borderRadius: '10px', padding: '24px' }}>
                  <div style={{ backgroundColor: 'rgba(245, 158, 11, 0.08)', border: '1px solid rgba(245, 158, 11, 0.28)', borderRadius: '8px', padding: '12px 14px', color: '#fcd34d', fontSize: '12.5px', lineHeight: '1.55', marginBottom: '18px' }}>
                    <strong>Atomic Restore Guarantee:</strong> Uploading a <code>.db</code> backup replaces current Supabase records in a single transaction, preserving all original IDs, passwords, sales cycles, notes (including rich HTML), and notifications. If anything fails, everything rolls back cleanly.
                  </div>

                  {restoreError && (
                    <div style={{ backgroundColor: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.3)', borderRadius: '8px', padding: '12px 14px', color: '#fca5a5', fontSize: '13px', marginBottom: '16px' }}>
                      {restoreError}
                    </div>
                  )}

                  {restoreResult && (
                    <div style={{ backgroundColor: 'rgba(52, 213, 154, 0.1)', border: '1px solid rgba(52, 213, 154, 0.3)', borderRadius: '8px', padding: '14px 16px', color: '#34D59A', fontSize: '13px', marginBottom: '16px' }}>
                      <div style={{ fontWeight: '700', marginBottom: '6px' }}>{restoreResult.message}</div>
                      <div style={{ color: '#dedede', fontSize: '12.5px' }}>
                        Restored {restoreResult.counts?.users} users, {restoreResult.counts?.sales} sales, {restoreResult.counts?.notes} notes, and {restoreResult.counts?.notifications} notifications.
                      </div>
                    </div>
                  )}

                  <div style={{ border: '1px dashed #3a3a3a', borderRadius: '8px', padding: '24px', textAlign: 'center', backgroundColor: '#161616', marginBottom: '18px' }}>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".db,.sqlite,.sqlite3"
                      onChange={(e) => {
                        const f = e.target.files && e.target.files[0];
                        setRestoreFile(f || null);
                        setRestoreError('');
                        setRestoreResult(null);
                      }}
                      style={{ color: '#dedede', fontSize: '13px' }}
                    />
                    {restoreFile && (
                      <div style={{ marginTop: '10px', fontSize: '12.5px', color: '#34D59A' }}>
                        Selected: <strong>{restoreFile.name}</strong> ({(restoreFile.size / 1024).toFixed(1)} KB)
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <button
                      onClick={handleRestoreDb}
                      disabled={!restoreFile || restoring}
                      style={{ ...styles.btnAccent, opacity: (!restoreFile || restoring) ? 0.5 : 1, cursor: (!restoreFile || restoring) ? 'not-allowed' : 'pointer' }}
                    >
                      <UploadIcon />
                      <span>{restoring ? `Restoring (${restoreProgress}%)...` : 'Upload & Restore to Supabase'}</span>
                    </button>
                    {restoreFile && !restoring && (
                      <button
                        onClick={() => {
                          setRestoreFile(null);
                          if (fileInputRef.current) fileInputRef.current.value = '';
                        }}
                        style={styles.btnSecondary}
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {pwModal && (
        <div style={styles.modalOverlay}>
          <div style={styles.modalCard}>
            <h3 style={{ margin: '0 0 4px 0', fontSize: '16px', color: '#fff' }}>Bypass Profile Password Assignment</h3>
            <p style={{ color: '#888888', fontSize: '13.5px', lineHeight: '1.5', margin: '0 0 20px 0' }}>Commit password override for <strong>{pwModal.name}</strong>.</p>
            {pwMsg && <div style={{ backgroundColor: 'rgba(52, 213, 154, 0.05)', border: '1px solid rgba(52, 213, 154, 0.2)', color: '#34D59A', fontSize: '13px', padding: '8px 12px', borderRadius: '6px', marginBottom: '16px' }}>{pwMsg}</div>}
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <label style={{ fontSize: '11px', textTransform: 'uppercase', color: '#888888', marginBottom: '6px', fontWeight: '700' }}>Fresh Core Password Override</label>
              <input type="text" value={newPw} onChange={e => setNewPw(e.target.value)} placeholder="Minimum 6 characters" style={{ backgroundColor: '#191919', border: '1px solid #2e2e2e', color: '#fff', fontSize: '13.5px', padding: '10px 14px', borderRadius: '6px', outline: 'none' }} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px', marginTop: '24px' }}>
              <button onClick={() => { setPwModal(null); setPwMsg(''); }} style={styles.btnSecondary}>Cancel</button>
              <button onClick={handlePasswordChange} style={styles.btnAccent}>Commit Override</button>
            </div>
          </div>
        </div>
      )}

      {showCreate && (
        <div style={styles.modalOverlay}>
          <div style={styles.modalCard}>
            <h3 style={{ margin: '0 0 20px 0', fontSize: '16px', color: '#fff' }}>Provision Platform Administrator</h3>
            {createMsg && <div style={{ backgroundColor: 'rgba(52, 213, 154, 0.05)', border: '1px solid rgba(52, 213, 154, 0.2)', color: '#34D59A', fontSize: '13px', padding: '8px 12px', borderRadius: '6px', marginBottom: '16px' }}>{createMsg}</div>}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <label style={{ fontSize: '11px', textTransform: 'uppercase', color: '#888888', marginBottom: '6px', fontWeight: '700' }}>Identity Full Name</label>
                <input type="text" value={createForm.name} onChange={e => setCreateForm({ ...createForm, name: e.target.value })} placeholder="Alexis Smith" style={{ backgroundColor: '#191919', border: '1px solid #2e2e2e', color: '#fff', fontSize: '13.5px', padding: '10px 14px', borderRadius: '6px', outline: 'none' }} />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <label style={{ fontSize: '11px', textTransform: 'uppercase', color: '#888888', marginBottom: '6px', fontWeight: '700' }}>Platform Email ID</label>
                <input type="email" value={createForm.email} onChange={e => setCreateForm({ ...createForm, email: e.target.value })} placeholder="alexis@domain.com" style={{ backgroundColor: '#191919', border: '1px solid #2e2e2e', color: '#fff', fontSize: '13.5px', padding: '10px 14px', borderRadius: '6px', outline: 'none' }} />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <label style={{ fontSize: '11px', textTransform: 'uppercase', color: '#888888', marginBottom: '6px', fontWeight: '700' }}>Platform Core Password</label>
                <input type="text" value={createForm.password} onChange={e => setCreateForm({ ...createForm, password: e.target.value })} placeholder="Minimum 6 characters" style={{ backgroundColor: '#191919', border: '1px solid #2e2e2e', color: '#fff', fontSize: '13.5px', padding: '10px 14px', borderRadius: '6px', outline: 'none' }} />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <label style={{ fontSize: '11px', textTransform: 'uppercase', color: '#888888', marginBottom: '6px', fontWeight: '700' }}>Access Constraints Level</label>
                <select value={createForm.role} onChange={e => setCreateForm({ ...createForm, role: e.target.value })} style={{ backgroundColor: '#191919', border: '1px solid #2e2e2e', color: '#fff', fontSize: '13.5px', padding: '10px 14px', borderRadius: '6px', outline: 'none' }}>
                  <option value="admin">Administrative Scope</option>
                  <option value="manager">Manager Operations Scope</option>
                </select>
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px', marginTop: '24px' }}>
              <button onClick={() => { setShowCreate(false); setCreateMsg(''); }} style={styles.btnSecondary}>Cancel</button>
              <button onClick={handleCreateAdmin} style={styles.btnAccent}>Commit Record</button>
            </div>
          </div>
        </div>
      )}

      {deleteConfirm && (
        <div style={styles.modalOverlay}>
          <div style={{ ...styles.modalCard, borderColor: 'rgba(239, 68, 68, 0.4)' }}>
            <h3 style={{ margin: '0 0 12px 0', fontSize: '16px', color: '#fca5a5' }}>Drop Identity Record</h3>
            <p style={{ color: '#888888', fontSize: '13.5px', lineHeight: '1.5', margin: '0 0 24px 0' }}>Are you sure you want to permanently delete <strong style={{ color: '#fff' }}>{deleteConfirm.name}</strong>?</p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px' }}>
              <button onClick={() => setDeleteConfirm(null)} style={styles.btnSecondary}>Abort</button>
              <button onClick={() => handleDeleteUser(deleteConfirm.id)} style={{ backgroundColor: 'rgba(239, 68, 68, 0.2)', border: '1px solid rgba(239, 68, 68, 0.4)', color: '#fca5a5', padding: '8px 14px', borderRadius: '4px', fontSize: '13px', cursor: 'pointer' }}>Execute Deletion</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
