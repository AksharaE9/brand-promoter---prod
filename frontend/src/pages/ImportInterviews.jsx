import React, { useState, useEffect, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import EnterpriseLayout, { EnterpriseSidebar, EnterpriseTopbar } from '../components/EnterpriseLayout';
import { PageEnter } from '../components/PageMotion';
import UserChip from '../components/UserChip';
import NotificationBell from '../components/NotificationBell';
import { enterpriseFooterLinks, enterpriseNavItems } from '../config/enterpriseNav';
import { apiGet, apiPost, buildApiUrl, getToken } from '../lib/api';
import { IMPORT_INVALIDATION_KEYS } from '../config/queryKeys';

const ACTION_BADGE = {
  CREATE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  UPDATE: 'bg-blue-50 text-blue-700 border-blue-200',
  SKIP: 'bg-slate-100 text-slate-600 border-slate-200',
  CONFLICT: 'bg-amber-50 text-amber-800 border-amber-200',
  ERROR: 'bg-red-50 text-red-700 border-red-200',
};

export default function ImportInterviews() {
  const queryClient = useQueryClient();
  const [batches, setBatches] = useState([]);
  const [activeBatch, setActiveBatch] = useState(null);
  const [file, setFile] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [banner, setBanner] = useState('');
  const [filterAction, setFilterAction] = useState('ALL');
  const [search, setSearch] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [busyAction, setBusyAction] = useState('');

  const loadBatches = async () => {
    try {
      const res = await apiGet('/imports');
      setBatches(res.data || []);
    } catch (err) {
      setError(err?.message || 'Failed to load import history');
    }
  };

  useEffect(() => {
    loadBatches();
  }, []);

  const loadBatchDetail = async (batchId) => {
    setLoading(true);
    setError('');
    try {
      const res = await apiGet(`/imports/${batchId}`);
      setActiveBatch(res.data || null);
      setConfirmText('');
    } catch (err) {
      setError(err?.message || 'Failed to load batch details');
    } finally {
      setLoading(false);
    }
  };

  const handlePreview = async (e) => {
    e.preventDefault();
    if (!file) return setError('Select a .csv file first.');
    if (!/\.csv$/i.test(file.name)) return setError('Only .csv files are accepted.');
    if (file.size > 5 * 1024 * 1024) return setError('File exceeds 5 MB limit.');

    setBusyAction('preview');
    setError('');
    setBanner('');
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch(buildApiUrl('/imports/interviews/preview'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${getToken()}` },
        body: formData,
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Preview failed');
      setBanner(`Dry-run created (${json.data.summary.totalRows} rows). No business data was modified.`);
      await loadBatches();
      await loadBatchDetail(json.data.batch.id);
    } catch (err) {
      setError(err?.message || 'Preview failed');
    } finally {
      setBusyAction('');
    }
  };

  const handleResolve = async (rowId, resolution, candidateId = null) => {
    if (!activeBatch) return;
    setError('');
    try {
      const res = await fetch(buildApiUrl(`/imports/${activeBatch.id}/rows/${rowId}`), {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify({ resolution, candidateId }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Failed to resolve conflict');
      setBanner(`Row resolved as ${resolution}`);
      await loadBatchDetail(activeBatch.id);
    } catch (err) {
      setError(err?.message || 'Failed to resolve conflict');
    }
  };

  const handleCommit = async () => {
    if (!activeBatch || confirmText !== 'IMPORT') return;
    setBusyAction('commit');
    setError('');
    setBanner('');
    try {
      await apiPost(`/imports/${activeBatch.id}/commit`, {});
      for (const key of IMPORT_INVALIDATION_KEYS) {
        queryClient.invalidateQueries({ queryKey: key });
      }
      setBanner('Import committed silently. No messages were sent to candidates.');
      await loadBatches();
      await loadBatchDetail(activeBatch.id);
    } catch (err) {
      setError(err?.message || 'Commit failed — rolled back safely.');
    } finally {
      setBusyAction('');
    }
  };

  const handleRollback = async () => {
    if (!activeBatch) return;
    if (!window.confirm('Undo this import batch? Records created by this batch will be removed.')) return;
    setBusyAction('rollback');
    setError('');
    setBanner('');
    try {
      await apiPost(`/imports/${activeBatch.id}/rollback`, {});
      for (const key of IMPORT_INVALIDATION_KEYS) {
        queryClient.invalidateQueries({ queryKey: key });
      }
      setBanner('Batch rolled back.');
      await loadBatches();
      await loadBatchDetail(activeBatch.id);
    } catch (err) {
      setError(err?.message || 'Rollback failed');
    } finally {
      setBusyAction('');
    }
  };

  const filteredRows = useMemo(() => {
    const rows = activeBatch?.rows || [];
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (filterAction !== 'ALL' && r.action !== filterAction) return false;
      if (!q) return true;
      const name = String(r.raw?.candidate_name || '').toLowerCase();
      const role = String(r.raw?.role || '').toLowerCase();
      const key = String(r.importKey || '').toLowerCase();
      return name.includes(q) || role.includes(q) || key.includes(q);
    });
  }, [activeBatch, filterAction, search]);

  return (
    <EnterpriseLayout
      sidebar={<EnterpriseSidebar active="imports" items={enterpriseNavItems} footerLinks={enterpriseFooterLinks} />}
      topbar={
        <EnterpriseTopbar
          searchPlaceholder="Search batches..."
          right={<><NotificationBell /><UserChip avatarSeed="import-admin" /></>}
        />
      }
    >
      <PageEnter className="p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="os-eyebrow">Admin Data Migration</div>
            <h1 className="os-h1">Import Interviews</h1>
            <p className="text-sm text-slate-500 mt-1">
              Dry-run preview, conflict resolution, silent single-transaction commit, and one-click rollback.
            </p>
          </div>
          {activeBatch && (
            <a
              href={buildApiUrl(`/imports/${activeBatch.id}/report.csv`)}
              className="px-4 py-2 text-xs font-semibold rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
              target="_blank"
              rel="noreferrer"
            >
              Download Report CSV
            </a>
          )}
        </div>

        {error && <div className="os-card p-4 bg-red-50 border-red-200 text-red-700 text-sm">{error}</div>}
        {banner && <div className="os-card p-4 bg-emerald-50 border-emerald-200 text-emerald-800 text-sm">{banner}</div>}

        <form onSubmit={handlePreview} className="bg-white rounded-2xl border border-[#e4ebf1] p-5 flex flex-wrap items-end gap-4">
          <div className="flex-1 min-w-[260px]">
            <label htmlFor="csv-upload" className="block text-xs font-bold uppercase text-slate-500 mb-2">
              Interview Results CSV (max 5 MB, processed in memory)
            </label>
            <input
              id="csv-upload"
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
              className="block w-full text-sm text-slate-600 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-slate-100 file:text-slate-700 file:font-semibold"
            />
          </div>
          <button
            type="submit"
            disabled={busyAction === 'preview' || !file}
            className="px-5 py-2.5 rounded-xl bg-[#2454cf] text-white text-sm font-semibold disabled:opacity-50"
          >
            {busyAction === 'preview' ? 'Running Dry Run...' : 'Run Dry-Run Preview'}
          </button>
        </form>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="bg-white rounded-2xl border border-[#e4ebf1] p-4 space-y-2">
            <h2 className="text-sm font-bold text-slate-800 mb-2">Recent Import Batches</h2>
            {batches.length === 0 ? (
              <p className="text-xs text-slate-400">No import batches yet.</p>
            ) : (
              batches.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => loadBatchDetail(b.id)}
                  className={`w-full text-left p-3 rounded-xl border transition-colors ${
                    activeBatch?.id === b.id ? 'border-[#2454cf] bg-blue-50/40' : 'border-slate-100 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-800 truncate">{b.sourceName}</span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                      {b.status}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    {b.rowCount} rows · {new Date(b.createdAt).toLocaleString()}
                  </div>
                </button>
              ))
            )}
          </div>

          <div className="lg:col-span-2 bg-white rounded-2xl border border-[#e4ebf1] p-5">
            {loading ? (
              <p className="text-sm text-slate-400">Loading batch...</p>
            ) : !activeBatch ? (
              <p className="text-sm text-slate-400">Upload a CSV or select a batch to inspect rows.</p>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">{activeBatch.sourceName}</h2>
                    <p className="text-xs text-slate-500">
                      Status: <strong>{activeBatch.status}</strong> · SHA-256: <code className="text-[11px]">{activeBatch.fileSha256?.slice(0, 12)}…</code>
                    </p>
                  </div>
                  <div className="flex gap-2">
                    {activeBatch.status === 'COMMITTED' && (
                      <button
                        type="button"
                        onClick={handleRollback}
                        disabled={busyAction === 'rollback'}
                        className="px-4 py-2 text-xs font-semibold rounded-xl bg-red-50 text-red-700 border border-red-200 hover:bg-red-100"
                      >
                        {busyAction === 'rollback' ? 'Rolling Back...' : 'Rollback Batch'}
                      </button>
                    )}
                  </div>
                </div>

                {activeBatch.status === 'DRY_RUN' && (
                  <div className="p-4 rounded-xl bg-blue-50 border border-blue-200 flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs text-blue-900">
                      <strong>No messages will be sent to candidates.</strong> Type <code>IMPORT</code> to commit.
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={confirmText}
                        onChange={(e) => setConfirmText(e.target.value)}
                        placeholder="Type IMPORT"
                        className="px-3 py-1.5 text-xs rounded-lg border border-blue-200 bg-white w-32"
                      />
                      <button
                        type="button"
                        onClick={handleCommit}
                        disabled={confirmText !== 'IMPORT' || busyAction === 'commit'}
                        className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-[#2454cf] text-white disabled:opacity-50"
                      >
                        {busyAction === 'commit' ? 'Committing...' : 'Commit Batch'}
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {['ALL', 'CREATE', 'UPDATE', 'SKIP', 'CONFLICT', 'ERROR'].map((a) => (
                    <button
                      key={a}
                      type="button"
                      onClick={() => setFilterAction(a)}
                      className={`px-3 py-1 text-xs font-semibold rounded-full border ${
                        filterAction === a ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200'
                      }`}
                    >
                      {a}
                    </button>
                  ))}
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter name / role / key..."
                    className="ml-auto px-3 py-1.5 text-xs rounded-lg border border-slate-200"
                  />
                </div>

                <div className="overflow-x-auto max-h-[500px] overflow-y-auto border border-slate-100 rounded-xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 sticky top-0">
                      <tr>
                        <th className="p-2.5 font-bold text-slate-500">Candidate</th>
                        <th className="p-2.5 font-bold text-slate-500">Role / Slot</th>
                        <th className="p-2.5 font-bold text-slate-500">Result</th>
                        <th className="p-2.5 font-bold text-slate-500">Action</th>
                        <th className="p-2.5 font-bold text-slate-500">Notes / Resolution</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredRows.map((r) => (
                        <tr key={r.id}>
                          <td className="p-2.5">
                            <div className="font-semibold text-slate-800">
                              {r.candidateId && activeBatch.status === 'COMMITTED' ? (
                                <Link className="text-[#2454cf] hover:underline" to={`/candidates/${r.candidateId}`}>
                                  {r.raw?.candidate_name}
                                </Link>
                              ) : (
                                r.raw?.candidate_name
                              )}
                            </div>
                            <div className="text-[11px] text-slate-400">{r.raw?.phone_e164 || 'No phone'}</div>
                          </td>
                          <td className="p-2.5">
                            <div>{r.raw?.role || 'Unassigned'}</div>
                            <div className="text-[11px] text-slate-400">
                              {r.raw?.interview_date} {r.raw?.interview_time_ist || 'Time not recorded'}
                            </div>
                          </td>
                          <td className="p-2.5">
                            <div>{r.raw?.result === 'AWAITING_RESULT' ? 'Result pending' : r.raw?.result}</div>
                            {r.raw?.rating_as_written && (
                              <div className="text-[11px] text-slate-500">{r.raw.rating_as_written}</div>
                            )}
                            {r.raw?.needs_review === 'Yes' && (
                              <span
                                title={r.raw?.review_question}
                                className="inline-block mt-1 px-1.5 py-0.5 text-[10px] font-bold rounded bg-amber-100 text-amber-800"
                              >
                                Needs review
                              </span>
                            )}
                          </td>
                          <td className="p-2.5">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${ACTION_BADGE[r.action] || ''}`}>
                              {r.action}
                            </span>
                          </td>
                          <td className="p-2.5">
                            <div className="text-[11px] text-slate-600">{r.reason}</div>
                            {r.action === 'CONFLICT' && activeBatch.status === 'DRY_RUN' && (
                              <div className="flex gap-1.5 mt-1.5">
                                <button type="button" onClick={() => handleResolve(r.id, 'SKIP')} className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">Skip</button>
                                <button type="button" onClick={() => handleResolve(r.id, 'LINK', r.candidateId)} className="px-2 py-0.5 rounded bg-blue-100 text-blue-700 font-semibold">Link</button>
                                <button type="button" onClick={() => handleResolve(r.id, 'CREATE')} className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 font-semibold">Create new</button>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      </PageEnter>
    </EnterpriseLayout>
  );
}
