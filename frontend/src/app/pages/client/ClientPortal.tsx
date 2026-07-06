/**
 * FaciliPro – Client Portal
 *
 * Contract gatekeeping (spec rule #1):
 *  - Overview shows active contract status prominently
 *  - "New Request" checks for active contract first; if none → redirects to
 *    ContractRequest page with a clear explanation
 *  - ContractRequest page lets clients submit a contract request to admin
 *  - MyContracts page lists all contracts with computed status
 */
import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Home, ClipboardList, FileText, Users, LogOut, Menu, X,
  Plus, Star, AlertCircle, CheckCircle2, Building2, RefreshCw,
  Send, ShieldAlert, FileCheck, ChevronDown, ChevronUp, Clock,
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { useSettings } from '../../../context/SettingsContext';
import { useNavigate } from 'react-router';
import { clientPortalApi } from '../../../services/api';

// ── Types ─────────────────────────────────────────────────────────────────────
interface ClientProfile {
  id: string; name: string; building_type: string; total_units: number;
  site_address: string; status: string;
  manager_name: string | null; manager_email: string | null; contract_end: string | null;
}
interface Contract {
  id: string; client_id: string; start_date: string; end_date: string;
  service_scope: string | null; sla_terms: string | null; status: string;
  computed_status: 'Active' | 'Expired' | 'Upcoming';
  technician_count: number; task_count: number;
}
interface ContractRequest {
  id: number; client_id: string; services: string[]; message: string | null;
  status: 'Pending' | 'Approved' | 'Rejected';
  reviewed_by_name: string | null; reviewed_at: string | null; review_notes: string | null;
  created_at: string;
}
interface SR {
  id: string; service_type: string; status: string; priority: string;
  requested_date: string; description: string; estimated_completion: string | null;
  submitted_by_client: boolean; technician_name: string | null;
  progress: number | null; client_rating: number | null;
}
interface Invoice {
  id: string; amount: number; status: string;
  invoice_date: string; due_date: string | null; service_description: string;
}
interface Employee {
  id: string; name: string; department: string; role: string;
  employee_type: string; status: string;
}
interface OverviewData {
  recentRequests: SR[]; recentInvoices: Invoice[];
  assignedEmployees: Employee[];
  activeContract: Contract | null;
  stats: { total_requests: number; open_requests: number; completed_requests: number };
}

// ── Helpers ───────────────────────────────────────────────────────────────────
const Rs = (n: number) => `₹${Number(n).toLocaleString('en-IN')}`;
const fmtDate = (d: string) => new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

const statusColor: Record<string, string> = {
  Pending: 'bg-yellow-100 text-yellow-700', Assigned: 'bg-blue-100 text-blue-700',
  'In Progress': 'bg-indigo-100 text-indigo-700', Completed: 'bg-emerald-100 text-emerald-700',
  Cancelled: 'bg-red-100 text-red-700', Paid: 'bg-emerald-100 text-emerald-700',
  Overdue: 'bg-red-100 text-red-700', Active: 'bg-emerald-100 text-emerald-700',
  Expired: 'bg-red-100 text-red-700', Upcoming: 'bg-blue-100 text-blue-700',
  Approved: 'bg-emerald-100 text-emerald-700', Rejected: 'bg-red-100 text-red-700',
};

function Spinner() {
  return <div className="flex justify-center py-16"><div className="w-6 h-6 rounded-full border-2 border-amber-500 border-t-transparent animate-spin" /></div>;
}

function ErrorBox({ msg }: { msg: string }) {
  return <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-700 flex gap-2"><AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />{msg}</div>;
}

// ── Contract Status Banner ─────────────────────────────────────────────────────
// Shown at top of every page that needs contract context
function ContractBanner({
  contract, onRequestContract,
}: {
  contract: Contract | null;
  onRequestContract: () => void;
}) {
  if (contract && contract.computed_status === 'Active') {
    const daysLeft = Math.ceil(
      (new Date(contract.end_date).getTime() - Date.now()) / (1000 * 60 * 60 * 24)
    );
    const expiringSoon = daysLeft <= 30;
    return (
      <div className={`rounded-xl border px-4 py-3 flex items-center gap-3 text-sm ${expiringSoon ? 'bg-amber-50 border-amber-200' : 'bg-emerald-50 border-emerald-200'}`}>
        <FileCheck className={`w-4 h-4 shrink-0 ${expiringSoon ? 'text-amber-600' : 'text-emerald-600'}`} />
        <div className="flex-1 min-w-0">
          <span className={`font-semibold ${expiringSoon ? 'text-amber-800' : 'text-emerald-800'}`}>
            {expiringSoon ? `Contract expiring in ${daysLeft} days` : 'Active contract'}
          </span>
          <span className={`ml-2 text-xs ${expiringSoon ? 'text-amber-600' : 'text-emerald-600'}`}>
            Valid until {fmtDate(contract.end_date)}
          </span>
        </div>
        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${statusColor['Active']}`}>Active</span>
      </div>
    );
  }

  // No active contract — show blocker banner
  return (
    <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 flex items-center gap-3">
      <ShieldAlert className="w-5 h-5 text-red-600 shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-red-800">No active contract</p>
        <p className="text-xs text-red-600 mt-0.5">
          {contract?.computed_status === 'Expired'
            ? 'Your contract has expired. Request a renewal to raise service requests.'
            : 'A contract must be in place before you can raise service requests.'}
        </p>
      </div>
      <button
        onClick={onRequestContract}
        className="shrink-0 px-3 py-1.5 bg-red-600 text-white text-xs font-semibold rounded-lg hover:bg-red-700 transition-colors"
      >
        Request contract
      </button>
    </div>
  );
}

// ── Overview ──────────────────────────────────────────────────────────────────
function Overview({
  profile, onRequestContract, onNewRequest,
}: {
  profile: ClientProfile | null;
  onRequestContract: () => void;
  onNewRequest: () => void;
}) {
  const [data, setData]         = useState<OverviewData | null>(null);
  const [loading, setLoading]   = useState(true);
  const [loadError, setLoadError] = useState("");

  const load = useCallback(async () => {
    try { setLoading(true); setLoadError(""); setData(await clientPortalApi.overview() as OverviewData); }
    catch (e) { setLoadError(e instanceof Error ? e.message : "Failed to load overview"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (loading) return <Spinner />;
  if (loadError) return (
    <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-red-700 text-sm flex items-center justify-between">
      <span>{loadError}</span>
      <button onClick={load} className="text-xs font-semibold underline ml-4">Retry</button>
    </div>
  );
  if (!data) return null;

  const safeRequests  = Array.isArray(data.recentRequests)    ? data.recentRequests    : [];
  const safeEmployees = Array.isArray(data.assignedEmployees) ? data.assignedEmployees : [];
  const safeInvoices  = Array.isArray(data.recentInvoices)    ? data.recentInvoices    : [];
  const stats         = data.stats || { total_requests: 0, open_requests: 0, completed_requests: 0 };
  const hasContract   = data.activeContract?.computed_status === 'Active';

  return (
    <div className="space-y-5">
      {/* Site header */}
      {profile && (
        <div className="bg-gradient-to-r from-amber-800 to-amber-900 rounded-2xl p-6 text-white">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
              <Building2 className="w-6 h-6 text-white" />
            </div>
            <div className="flex-1 min-w-0">
              <h2 className="text-xl font-bold">{profile.name}</h2>
              <p className="text-amber-200 text-sm mt-0.5">{profile.site_address || profile.building_type}</p>
              <div className="flex gap-2 mt-3 flex-wrap">
                <span className="text-xs bg-white/20 px-2.5 py-1 rounded-full">{profile.total_units} Units</span>
                <span className="text-xs bg-white/20 px-2.5 py-1 rounded-full">{profile.building_type}</span>
                {profile.manager_name && (
                  <span className="text-xs bg-white/20 px-2.5 py-1 rounded-full">Manager: {profile.manager_name}</span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Contract status banner */}
      <ContractBanner contract={data.activeContract} onRequestContract={onRequestContract} />

      {/* Stats */}
      <div className="grid grid-cols-3 gap-3">
        {[
          { label: 'Total Requests', v: stats.total_requests,   icon: ClipboardList, c: 'bg-amber-50 text-amber-700' },
          { label: 'Open',           v: stats.open_requests,    icon: AlertCircle,   c: 'bg-orange-50 text-orange-700' },
          { label: 'Completed',      v: stats.completed_requests, icon: CheckCircle2, c: 'bg-emerald-50 text-emerald-700' },
        ].map(s => (
          <div key={s.label} className="bg-white rounded-xl p-4 border border-stone-200 shadow-sm">
            <div className={`w-8 h-8 rounded-lg flex items-center justify-center mb-2 ${s.c}`}><s.icon className="w-4 h-4" /></div>
            <p className="text-2xl font-bold text-stone-900">{s.v}</p>
            <p className="text-xs text-stone-500">{s.label}</p>
          </div>
        ))}
      </div>

      {/* Quick action */}
      <button
        onClick={hasContract ? onNewRequest : onRequestContract}
        className={`w-full flex items-center justify-center gap-2 py-3 rounded-xl font-semibold text-sm transition-colors ${
          hasContract
            ? 'bg-amber-700 text-white hover:bg-amber-800'
            : 'bg-stone-200 text-stone-500 cursor-default'
        }`}
      >
        <Plus className="w-4 h-4" />
        {hasContract ? 'Raise a Service Request' : 'Contract required to raise requests'}
      </button>

      {/* Recent requests */}
      {safeRequests.length > 0 && (
        <div className="bg-white rounded-xl border border-stone-200 overflow-hidden">
          <div className="px-5 py-4 border-b border-stone-100">
            <h3 className="text-sm font-semibold text-stone-800">Recent Requests</h3>
          </div>
          {safeRequests.map(r => (
            <div key={r.id} className="px-5 py-3.5 border-t border-stone-50 flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-stone-800">{r.service_type}</p>
                <p className="text-xs text-stone-400">{r.id} · {fmtDate(r.requested_date)}</p>
                {r.technician_name && <p className="text-xs text-stone-400 mt-0.5">👷 {r.technician_name}</p>}
              </div>
              {r.progress != null && r.progress > 0 && (
                <div className="w-16 h-1.5 bg-stone-100 rounded-full overflow-hidden shrink-0">
                  <div className="h-full bg-amber-500 rounded-full" style={{ width: `${r.progress}%` }} />
                </div>
              )}
              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ${statusColor[r.status] || 'bg-stone-100 text-stone-600'}`}>{r.status}</span>
            </div>
          ))}
        </div>
      )}

      {/* On-site team */}
      {safeEmployees.length > 0 && (
        <div className="bg-white rounded-xl border border-stone-200 overflow-hidden">
          <div className="px-5 py-4 border-b border-stone-100"><h3 className="text-sm font-semibold text-stone-800">Your On-Site Team</h3></div>
          <div className="divide-y divide-stone-50">
            {safeEmployees.map(e => (
              <div key={e.id} className="px-5 py-3.5 flex items-center gap-3">
                <div className="w-8 h-8 rounded-full bg-amber-100 flex items-center justify-center text-amber-700 font-bold text-xs shrink-0">
                  {e.name.split(' ').map((n: string) => n[0]).join('').slice(0, 2).toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-stone-800">{e.name}</p>
                  <p className="text-xs text-stone-400">{e.department} · {e.role}</p>
                </div>
                <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${e.status === 'Active' ? 'bg-emerald-100 text-emerald-700' : 'bg-stone-100 text-stone-500'}`}>{e.status}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recent invoices */}
      {safeInvoices.length > 0 && (
        <div className="bg-white rounded-xl border border-stone-200 overflow-hidden">
          <div className="px-5 py-4 border-b border-stone-100"><h3 className="text-sm font-semibold text-stone-800">Recent Invoices</h3></div>
          <div className="divide-y divide-stone-50">
            {safeInvoices.map(inv => (
              <div key={inv.id} className="px-5 py-3.5 flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-stone-800 truncate">{inv.service_description || inv.id}</p>
                  <p className="text-xs text-stone-400">{fmtDate(inv.invoice_date)}{inv.due_date ? ` · Due ${fmtDate(inv.due_date)}` : ''}</p>
                </div>
                <p className="font-semibold text-stone-800 text-sm whitespace-nowrap">{Rs(inv.amount)}</p>
                <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ${statusColor[inv.status] || 'bg-stone-100 text-stone-600'}`}>{inv.status}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ── My Contracts ──────────────────────────────────────────────────────────────
function MyContracts({ onRequestContract }: { onRequestContract: () => void }) {
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [loading, setLoading]     = useState(true);
  const [error, setError]         = useState('');
  const [expanded, setExpanded]   = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true); setError('');
      setContracts((await clientPortalApi.contracts()) as Contract[]);
    } catch (e) { setError(e instanceof Error ? e.message : 'Failed to load'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (loading) return <Spinner />;

  const activeContract = contracts.find(c => c.computed_status === 'Active') || null;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-stone-900">My Contracts</h1>
          <p className="text-stone-500 text-sm">{contracts.length} contract{contracts.length !== 1 ? 's' : ''} on file</p>
        </div>
        <button onClick={load} className="flex items-center gap-1.5 text-xs text-stone-400 hover:text-stone-700 px-3 py-1.5 border border-stone-200 rounded-lg">
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      {error && <ErrorBox msg={error} />}

      <ContractBanner contract={activeContract} onRequestContract={onRequestContract} />

      {contracts.length === 0 ? (
        <div className="bg-white rounded-xl border border-stone-200 p-12 text-center">
          <ShieldAlert className="w-10 h-10 text-stone-300 mx-auto mb-3" />
          <p className="text-stone-500 text-sm font-medium">No contracts yet</p>
          <p className="text-stone-400 text-xs mt-1 mb-4">Contact us to get started with a facility management contract.</p>
          <button onClick={onRequestContract}
            className="px-4 py-2 bg-amber-700 text-white text-sm font-semibold rounded-lg hover:bg-amber-800">
            Request a Contract
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {contracts.map(c => {
            const isOpen = expanded === c.id;
            const daysLeft = Math.ceil((new Date(c.end_date).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
            return (
              <div key={c.id} className="bg-white rounded-xl border border-stone-200 shadow-sm overflow-hidden">
                <button
                  onClick={() => setExpanded(isOpen ? null : c.id)}
                  className="w-full px-5 py-4 flex items-center gap-3 text-left hover:bg-stone-50 transition-colors"
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-stone-800 text-sm">{c.id}</span>
                      <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${statusColor[c.computed_status] || 'bg-stone-100 text-stone-600'}`}>
                        {c.computed_status}
                      </span>
                    </div>
                    <p className="text-xs text-stone-500 mt-0.5">
                      {fmtDate(c.start_date)} → {fmtDate(c.end_date)}
                      {c.computed_status === 'Active' && daysLeft > 0 && (
                        <span className={`ml-2 font-medium ${daysLeft <= 30 ? 'text-amber-600' : 'text-emerald-600'}`}>
                          ({daysLeft} days left)
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-4 shrink-0 text-xs text-stone-400">
                    <span>{c.technician_count} technician{c.technician_count !== 1 ? 's' : ''}</span>
                    <span>{c.task_count} task{c.task_count !== 1 ? 's' : ''}</span>
                    {isOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  </div>
                </button>

                {isOpen && (
                  <div className="px-5 pb-5 border-t border-stone-100 space-y-3 pt-4">
                    {c.service_scope && (
                      <div>
                        <p className="text-[10px] text-stone-400 uppercase tracking-wider font-medium mb-1">Scope of Services</p>
                        <p className="text-sm text-stone-700">{c.service_scope}</p>
                      </div>
                    )}
                    {c.sla_terms && (
                      <div>
                        <p className="text-[10px] text-stone-400 uppercase tracking-wider font-medium mb-1">SLA Terms</p>
                        <p className="text-sm text-stone-700">{c.sla_terms}</p>
                      </div>
                    )}
                    {!c.service_scope && !c.sla_terms && (
                      <p className="text-xs text-stone-400 italic">No additional details on file. Contact your manager for more information.</p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Contract Request ──────────────────────────────────────────────────────────
function ContractRequest() {
  const { settings }   = useSettings();
  const SERVICE_TYPES  = settings.service_types;
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage]   = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError]       = useState('');
  const [done, setDone]         = useState(false);
  const [existing, setExisting] = useState<ContractRequest[]>([]);
  const [loadingExisting, setLoadingExisting] = useState(true);

  // Load existing contract requests on mount
  useEffect(() => {
    clientPortalApi.contractRequests()
      .then(r => setExisting(Array.isArray(r) ? r as ContractRequest[] : []))
      .catch(() => setExisting([]))   // non-critical list; silently empty is acceptable
      .finally(() => setLoadingExisting(false));
  }, [done]);

  function toggle(s: string) {
    setSelected(prev => prev.includes(s) ? prev.filter(x => x !== s) : [...prev, s]);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (selected.length === 0) { setError('Please select at least one service.'); return; }
    setError(''); setSubmitting(true);
    try {
      await clientPortalApi.createContractRequest({ services: selected, message });
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit');
    } finally { setSubmitting(false); }
  }

  const hasPending = existing.some(r => r.status === 'Pending');

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-stone-900">Request a Contract</h1>
        <p className="text-stone-500 text-sm">Tell us what services you need. Our team will get back to you.</p>
      </div>

      {/* Why a contract is needed */}
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
        <p className="text-sm font-semibold text-amber-800 mb-1">Why do I need a contract?</p>
        <p className="text-xs text-amber-700">
          A contract defines the scope of services, SLA terms, and response times.
          It must be approved by our admin team before you can raise service requests.
          Once approved, you'll have full access to submit and track facility requests.
        </p>
      </div>

      {/* Past contract requests */}
      {!loadingExisting && existing.length > 0 && (
        <div className="bg-white rounded-xl border border-stone-200 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-stone-100">
            <p className="text-sm font-semibold text-stone-800">Your previous requests</p>
          </div>
          <div className="divide-y divide-stone-50">
            {existing.map(r => (
              <div key={r.id} className="px-5 py-3.5 flex items-start gap-3">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1">
                    <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${statusColor[r.status]}`}>{r.status}</span>
                    <span className="text-xs text-stone-400">{fmtDate(r.created_at)}</span>
                  </div>
                  <p className="text-xs text-stone-600">{r.services.join(', ')}</p>
                  {r.message && <p className="text-xs text-stone-400 mt-0.5 italic">"{r.message}"</p>}
                  {r.review_notes && (
                    <p className="text-xs text-stone-600 mt-1 bg-stone-50 rounded px-2 py-1">
                      Admin note: {r.review_notes}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Submission success */}
      {done ? (
        <div className="bg-white rounded-xl border border-stone-200 p-10 text-center space-y-3">
          <div className="w-14 h-14 rounded-full bg-emerald-100 flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-7 h-7 text-emerald-600" />
          </div>
          <p className="text-lg font-bold text-stone-800">Request Submitted!</p>
          <p className="text-sm text-stone-500">Our admin team will review your request and get in touch shortly.</p>
        </div>
      ) : hasPending ? (
        <div className="bg-white rounded-xl border border-amber-200 p-8 text-center space-y-2">
          <Clock className="w-10 h-10 text-amber-500 mx-auto" />
          <p className="text-base font-semibold text-stone-800">Request under review</p>
          <p className="text-sm text-stone-500">You already have a pending contract request. We'll notify you once it's reviewed.</p>
        </div>
      ) : (
        <form onSubmit={submit} className="bg-white rounded-xl border border-stone-200 p-6 space-y-5 shadow-sm">
          {error && <ErrorBox msg={error} />}

          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-2">Services needed</label>
            <div className="grid grid-cols-2 gap-2">
              {SERVICE_TYPES.map(s => (
                <button
                  key={s} type="button" onClick={() => toggle(s)}
                  className={`px-3 py-2.5 rounded-lg text-xs font-medium border text-left transition-all ${
                    selected.includes(s)
                      ? 'bg-amber-700 text-white border-amber-700'
                      : 'border-stone-200 text-stone-600 hover:border-amber-300 hover:bg-amber-50'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
            {selected.length > 0 && (
              <p className="text-xs text-amber-700 mt-2 font-medium">
                Selected: {selected.join(', ')}
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1.5">Additional notes (optional)</label>
            <textarea
              value={message} onChange={e => setMessage(e.target.value)}
              rows={3} placeholder="Any specific requirements, timing preferences, or context…"
              className="w-full px-3 py-2.5 rounded-lg border border-stone-200 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400 resize-none"
            />
          </div>

          <button
            type="submit" disabled={submitting || selected.length === 0}
            className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-amber-700 text-white font-semibold text-sm hover:bg-amber-800 disabled:opacity-50 transition-colors"
          >
            <Send className="w-4 h-4" />
            {submitting ? 'Submitting…' : 'Submit Contract Request'}
          </button>
        </form>
      )}
    </div>
  );
}

// ── Submit Service Request ─────────────────────────────────────────────────────
function SubmitRequest({ onSuccess, onNoContract }: { onSuccess: () => void; onNoContract: () => void }) {
  const { settings }   = useSettings();
  const SERVICE_TYPES  = settings.service_types;
  const PRIORITIES     = [...settings.priorities].reverse();
  const [checking, setChecking]     = useState(true);
  const [hasContract, setHasContract] = useState(false);
  const [serviceType, setServiceType] = useState(SERVICE_TYPES[0] || 'Electrical');
  const [description, setDescription] = useState('');
  const [priority, setPriority]     = useState('Medium');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError]           = useState('');
  const [done, setDone]             = useState(false);

  // Check for active contract before rendering the form
  useEffect(() => {
    clientPortalApi.contracts()
      .then(contracts => {
        const active = Array.isArray(contracts) && (contracts as Contract[]).some(c => c.computed_status === 'Active');
        setHasContract(active);
        if (!active) onNoContract();
      })
      .catch(() => setHasContract(false))
      .finally(() => setChecking(false));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(''); setSubmitting(true);
    try {
      await clientPortalApi.createServiceRequest({ service_type: serviceType, description, priority });
      setDone(true);
      setTimeout(onSuccess, 1500);
    } catch (err) {
      const e = err as Error & { code?: string };
      if (e.code === 'NO_ACTIVE_CONTRACT') {
        onNoContract();
      } else {
        setError(e.message || 'Failed to submit');
      }
    } finally { setSubmitting(false); }
  }

  if (checking) return <Spinner />;

  if (!hasContract) return null; // redirect handled by onNoContract above

  if (done) return (
    <div className="flex flex-col items-center justify-center py-20 space-y-3">
      <div className="w-14 h-14 rounded-full bg-emerald-100 flex items-center justify-center">
        <CheckCircle2 className="w-7 h-7 text-emerald-600" />
      </div>
      <p className="text-lg font-bold text-stone-800">Request Submitted!</p>
      <p className="text-sm text-stone-500">Our team will respond shortly.</p>
    </div>
  );

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-stone-900">Submit a Service Request</h1>
        <p className="text-stone-500 text-sm">Describe the issue and our team will get right to it</p>
      </div>
      <form onSubmit={submit} className="bg-white rounded-xl border border-stone-200 p-6 space-y-4 shadow-sm">
        {error && <ErrorBox msg={error} />}
        <div>
          <label className="block text-xs font-medium text-stone-700 mb-1.5">Service Type</label>
          <select value={serviceType} onChange={e => setServiceType(e.target.value)}
            className="w-full px-3 py-2.5 rounded-lg border border-stone-200 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400 bg-white">
            {SERVICE_TYPES.map(s => <option key={s}>{s}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-stone-700 mb-1.5">Priority</label>
          <div className="flex gap-2">
            {PRIORITIES.map(p => (
              <button key={p} type="button" onClick={() => setPriority(p)}
                className={`flex-1 py-2 rounded-lg text-xs font-semibold border transition-all ${priority === p
                  ? p === 'High' ? 'bg-red-500 text-white border-red-500'
                  : p === 'Medium' ? 'bg-amber-500 text-white border-amber-500'
                  : 'bg-stone-500 text-white border-stone-500'
                  : 'border-stone-200 text-stone-500 hover:border-stone-300'}`}>
                {p}
              </button>
            ))}
          </div>
        </div>
        <div>
          <label className="block text-xs font-medium text-stone-700 mb-1.5">Description</label>
          <textarea value={description} onChange={e => setDescription(e.target.value)} required rows={4}
            placeholder="Describe the issue in detail…"
            className="w-full px-3 py-2.5 rounded-lg border border-stone-200 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400 resize-none" />
        </div>
        <button type="submit" disabled={submitting || !description.trim()}
          className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-amber-700 text-white font-semibold text-sm hover:bg-amber-800 disabled:opacity-50 transition-colors">
          <Send className="w-4 h-4" />
          {submitting ? 'Submitting…' : 'Submit Request'}
        </button>
      </form>
    </div>
  );
}

// ── My Requests ───────────────────────────────────────────────────────────────
function MyRequests({ onNew }: { onNew: () => void }) {
  const [requests, setRequests]   = useState<SR[]>([]);
  const [loading, setLoading]     = useState(true);
  const [loadError, setLoadError] = useState('');
  const [filter, setFilter]       = useState('All');
  const [feedbackId, setFeedbackId] = useState<string | null>(null);
  const [rating, setRating]       = useState(5);
  const [feedback, setFeedback]   = useState('');

  const load = useCallback(async () => {
    try { setLoading(true); setLoadError(''); const r = await clientPortalApi.serviceRequests(); setRequests(Array.isArray(r) ? r as SR[] : []); }
    catch (e) { setLoadError(e instanceof Error ? e.message : 'Failed to load requests'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const filtered = useMemo(() => {
    const safe = Array.isArray(requests) ? requests : [];
    return filter === 'All' ? safe : safe.filter(r => r.status === filter);
  }, [requests, filter]);

  async function submitFeedback(id: string) {
    try {
      await clientPortalApi.submitFeedback(id, { rating, feedback });
      setFeedbackId(null); await load();
    } catch (e) { alert(e instanceof Error ? e.message : 'Failed'); }
  }

  if (loading) return <Spinner />;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-xl font-bold text-stone-900">My Requests</h1>
          <p className="text-stone-500 text-sm">{requests.length} total requests</p>
        </div>
        <button onClick={onNew}
          className="flex items-center gap-2 px-4 py-2 bg-amber-700 text-white rounded-xl text-sm font-semibold hover:bg-amber-800">
          <Plus className="w-4 h-4" /> New Request
        </button>
      </div>

      <div className="flex gap-2 flex-wrap">
        {['All', 'Pending', 'Assigned', 'In Progress', 'Completed'].map(s => (
          <button key={s} onClick={() => setFilter(s)}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-all ${filter === s ? 'bg-amber-700 text-white border-amber-700' : 'border-stone-200 text-stone-600 hover:border-amber-300'}`}>
            {s}
          </button>
        ))}
      </div>

      <div className="space-y-3">
        {filtered.length === 0
          ? <div className="bg-white rounded-xl border border-stone-200 p-10 text-center text-stone-400 text-sm">No requests found.</div>
          : filtered.map(r => (
            <div key={r.id} className="bg-white rounded-xl border border-stone-200 p-5 shadow-sm">
              <div className="flex items-start gap-3">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap mb-1">
                    <span className="font-semibold text-stone-800 text-sm">{r.service_type}</span>
                    <span className="text-[10px] font-mono text-stone-400">{r.id}</span>
                    {r.submitted_by_client && (
                      <span className="text-[10px] bg-purple-100 text-purple-700 px-1.5 py-0.5 rounded font-semibold">You submitted</span>
                    )}
                  </div>
                  <p className="text-xs text-stone-500 mt-1 line-clamp-2">{r.description}</p>
                  {r.technician_name && <p className="text-xs text-stone-400 mt-1">👷 {r.technician_name}</p>}
                  {r.estimated_completion && (
                    <p className="text-xs text-stone-400 mt-1">📅 Est. {fmtDate(r.estimated_completion)}</p>
                  )}
                </div>
                <div className="flex flex-col items-end gap-2 shrink-0">
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${statusColor[r.status] || 'bg-stone-100 text-stone-600'}`}>{r.status}</span>
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${r.priority === 'High' ? 'bg-red-100 text-red-700' : r.priority === 'Medium' ? 'bg-yellow-100 text-yellow-700' : 'bg-stone-100 text-stone-500'}`}>{r.priority}</span>
                </div>
              </div>

              {r.progress != null && r.progress > 0 && (
                <div className="mt-3">
                  <div className="flex justify-between mb-1">
                    <span className="text-[10px] text-stone-400">Progress</span>
                    <span className="text-[10px] font-semibold text-stone-700">{r.progress}%</span>
                  </div>
                  <div className="h-1.5 bg-stone-100 rounded-full overflow-hidden">
                    <div className="h-full bg-amber-500 rounded-full" style={{ width: `${r.progress}%` }} />
                  </div>
                </div>
              )}

              {r.status === 'Completed' && !r.client_rating && (
                feedbackId === r.id
                  ? <div className="mt-3 pt-3 border-t border-stone-100 space-y-2">
                      <div className="flex gap-1">{[1,2,3,4,5].map(n => <button key={n} onClick={() => setRating(n)} className="text-xl">{n <= rating ? '★' : '☆'}</button>)}</div>
                      <textarea value={feedback} onChange={e => setFeedback(e.target.value)} placeholder="Share your experience…" rows={2}
                        className="w-full text-xs border border-stone-200 rounded-lg px-3 py-2 focus:outline-none resize-none" />
                      <div className="flex gap-2">
                        <button onClick={() => submitFeedback(r.id)} className="px-3 py-1.5 bg-amber-700 text-white text-xs rounded-lg font-semibold">Submit</button>
                        <button onClick={() => setFeedbackId(null)} className="px-3 py-1.5 border border-stone-200 text-stone-500 text-xs rounded-lg">Cancel</button>
                      </div>
                    </div>
                  : <button onClick={() => setFeedbackId(r.id)} className="mt-3 text-xs text-amber-700 font-semibold flex items-center gap-1">
                      <Star className="w-3.5 h-3.5" /> Rate this service
                    </button>
              )}
              {r.client_rating && (
                <p className="mt-2 text-xs text-stone-400">Your rating: {'★'.repeat(r.client_rating)}{'☆'.repeat(5 - r.client_rating)}</p>
              )}
            </div>
          ))}
      </div>
    </div>
  );
}

// ── Invoices ──────────────────────────────────────────────────────────────────
function Invoices() {
  const [invoices, setInvoices]   = useState<Invoice[]>([]);
  const [loading, setLoading]     = useState(true);
  const [loadError, setLoadError] = useState('');

  const load = useCallback(async () => {
    try { setLoading(true); setLoadError(''); const r = await clientPortalApi.invoices(); setInvoices(Array.isArray(r) ? r as Invoice[] : []); }
    catch (e) { setLoadError(e instanceof Error ? e.message : 'Failed to load invoices'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (loading) return <Spinner />;
  if (loadError) return (
    <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-red-700 text-sm flex items-center justify-between">
      <span>{loadError}</span>
      <button onClick={load} className="text-xs font-semibold underline ml-4">Retry</button>
    </div>
  );
  const safe    = Array.isArray(invoices) ? invoices : [];
  const total   = safe.reduce((s, i) => s + parseFloat(String(i.amount)), 0);
  const paid    = safe.filter(i => i.status === 'Paid').reduce((s, i) => s + parseFloat(String(i.amount)), 0);
  const pending = safe.filter(i => i.status === 'Pending' || i.status === 'Overdue').reduce((s, i) => s + parseFloat(String(i.amount)), 0);

  return (
    <div className="space-y-5">
      <div><h1 className="text-xl font-bold text-stone-900">Invoices & Payments</h1><p className="text-stone-500 text-sm">Your billing history</p></div>
      <div className="grid grid-cols-3 gap-3">
        {[{ label: 'Total Billed', v: total, c: 'text-stone-800' }, { label: 'Paid', v: paid, c: 'text-emerald-700' }, { label: 'Pending', v: pending, c: 'text-red-600' }].map(s => (
          <div key={s.label} className="bg-white rounded-xl border border-stone-200 p-4 shadow-sm">
            <p className={`text-xl font-bold ${s.c}`}>{Rs(s.v)}</p>
            <p className="text-xs text-stone-400 mt-0.5">{s.label}</p>
          </div>
        ))}
      </div>
      <div className="bg-white rounded-xl border border-stone-200 overflow-hidden">
        <table className="w-full text-xs">
          <thead className="bg-stone-50">
            <tr>{['Invoice', 'Description', 'Amount', 'Due Date', 'Status'].map(h => (
              <th key={h} className="text-left px-4 py-3 text-stone-400 font-medium whitespace-nowrap">{h}</th>
            ))}</tr>
          </thead>
          <tbody>
            {safe.length === 0
              ? <tr><td colSpan={5} className="px-4 py-10 text-center text-stone-400">No invoices yet.</td></tr>
              : safe.map(inv => (
                <tr key={inv.id} className="border-t border-stone-50 hover:bg-stone-50">
                  <td className="px-4 py-3 font-mono text-stone-600">{inv.id}</td>
                  <td className="px-4 py-3 text-stone-700 max-w-[200px] truncate">{inv.service_description || '—'}</td>
                  <td className="px-4 py-3 font-semibold text-stone-800">{Rs(inv.amount)}</td>
                  <td className="px-4 py-3 text-stone-400">{inv.due_date ? fmtDate(inv.due_date) : '—'}</td>
                  <td className="px-4 py-3"><span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${statusColor[inv.status] || 'bg-stone-100 text-stone-600'}`}>{inv.status}</span></td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Team ──────────────────────────────────────────────────────────────────────
function TeamPage() {
  const [employees, setEmployees]   = useState<Employee[]>([]);
  const [loading, setLoading]       = useState(true);
  const [loadError, setLoadError]   = useState("");

  const load = useCallback(async () => {
    try { setLoading(true); setLoadError(""); const r = await clientPortalApi.employees(); setEmployees(Array.isArray(r) ? r as Employee[] : []); }
    catch (e) { setLoadError(e instanceof Error ? e.message : "Failed to load team"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (loading) return <Spinner />;
  if (loadError) return (
    <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-red-700 text-sm flex items-center justify-between">
      <span>{loadError}</span>
      <button onClick={load} className="text-xs font-semibold underline ml-4">Retry</button>
    </div>
  );
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-stone-900">Your On-Site Team</h1>
        <p className="text-stone-500 text-sm">{employees.length} employees assigned to your site</p>
      </div>
      {employees.length === 0
        ? <div className="bg-white rounded-xl border border-stone-200 p-10 text-center text-stone-400 text-sm">No employees assigned yet.</div>
        : <div className="grid sm:grid-cols-2 gap-4">
            {employees.map(e => (
              <div key={e.id} className="bg-white rounded-xl border border-stone-200 p-5 shadow-sm flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-amber-100 flex items-center justify-center text-amber-700 font-bold text-sm shrink-0">
                  {e.name.split(' ').map((n: string) => n[0]).join('').slice(0, 2).toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-stone-800 truncate">{e.name}</p>
                  <p className="text-xs text-stone-500">{e.department} · {e.role}</p>
                  <div className="flex gap-2 mt-1.5">
                    <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${e.employee_type === 'designated' ? 'bg-purple-100 text-purple-700' : 'bg-stone-100 text-stone-500'}`}>{e.employee_type}</span>
                    <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${e.status === 'Active' ? 'bg-emerald-100 text-emerald-700' : 'bg-stone-100 text-stone-500'}`}>{e.status}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// ROOT
// ════════════════════════════════════════════════════════════════════════════
const NAV = [
  { id: 'overview',         label: 'Home',             icon: Home },
  { id: 'contracts',        label: 'My Contracts',     icon: FileCheck },
  { id: 'contract-request', label: 'Request Contract', icon: ShieldAlert },
  { id: 'new-request',      label: 'New Request',      icon: Plus },
  { id: 'requests',         label: 'My Requests',      icon: ClipboardList },
  { id: 'invoices',         label: 'Invoices',         icon: FileText },
  { id: 'team',             label: 'My Team',          icon: Users },
];

export function ClientPortal() {
  const { user, logout } = useAuth();
  const navigate         = useNavigate();
  const [page, setPage]             = useState('overview');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [profile, setProfile]       = useState<ClientProfile | null>(null);

  useEffect(() => {
    if (!user || user.role !== 'client') { navigate('/login', { replace: true }); return; }
    clientPortalApi.me().then(p => setProfile(p as ClientProfile))
      .catch(e => console.warn('[ClientPortal] Failed to load profile:', e));
  }, [user]);

  function goTo(p: string) { setPage(p); setSidebarOpen(false); }
  function doLogout() { logout(); navigate('/login', { replace: true }); }

  const PageContent = () => {
    switch (page) {
      case 'overview':
        return <Overview profile={profile} onRequestContract={() => goTo('contract-request')} onNewRequest={() => goTo('new-request')} />;
      case 'contracts':
        return <MyContracts onRequestContract={() => goTo('contract-request')} />;
      case 'contract-request':
        return <ContractRequest />;
      case 'new-request':
        return <SubmitRequest onSuccess={() => goTo('requests')} onNoContract={() => goTo('contract-request')} />;
      case 'requests':
        return <MyRequests onNew={() => goTo('new-request')} />;
      case 'invoices':
        return <Invoices />;
      case 'team':
        return <TeamPage />;
      default:
        return null;
    }
  };

  return (
    <div className="min-h-screen flex" style={{ background: '#f5f0e8', fontFamily: "'DM Sans', 'Segoe UI', sans-serif" }}>
      <aside className={`fixed inset-y-0 left-0 z-40 w-60 bg-[#1a1209] text-white flex flex-col transition-transform duration-300 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'} lg:relative lg:translate-x-0 lg:shrink-0`}>
        <div className="flex items-center gap-2.5 px-5 py-5 border-b border-amber-900/30">
          <div className="w-8 h-8 rounded-lg bg-amber-600 flex items-center justify-center shrink-0">
            <Building2 className="w-4 h-4 text-white" />
          </div>
          <div>
            <p className="font-bold text-sm text-amber-50">{profile?.name || 'FaciliPro'}</p>
            <p className="text-[10px] text-amber-400 uppercase tracking-widest">Resident Portal</p>
          </div>
        </div>
        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {NAV.map(item => (
            <button key={item.id} onClick={() => goTo(item.id)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all ${page === item.id ? 'bg-amber-700/30 text-amber-300 border border-amber-600/30' : 'text-amber-200/60 hover:text-amber-100 hover:bg-white/5'}`}>
              <item.icon className="w-4 h-4 shrink-0" />
              {item.label}
            </button>
          ))}
        </nav>
        <div className="px-3 py-4 border-t border-amber-900/30">
          <div className="flex items-center gap-2.5 px-3 mb-3">
            <div className="w-8 h-8 rounded-full bg-amber-700 flex items-center justify-center text-xs font-bold text-white">{user?.initials}</div>
            <div className="min-w-0">
              <p className="text-sm font-medium text-amber-50 truncate">{user?.name}</p>
              <p className="text-[10px] text-amber-400 truncate">{user?.email}</p>
            </div>
          </div>
          <button onClick={doLogout} className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-sm text-amber-300/60 hover:text-amber-200 hover:bg-white/5 transition-all">
            <LogOut className="w-4 h-4" /> Sign out
          </button>
        </div>
      </aside>

      {sidebarOpen && <div className="fixed inset-0 bg-black/50 z-30 lg:hidden" onClick={() => setSidebarOpen(false)} />}

      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-white border-b border-stone-200 px-5 py-3 flex items-center gap-3 sticky top-0 z-20 shadow-sm">
          <button className="lg:hidden p-2 rounded-lg hover:bg-stone-100" onClick={() => setSidebarOpen(!sidebarOpen)}>
            {sidebarOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
          <div className="flex-1">
            <p className="text-sm font-semibold text-stone-800">{NAV.find(n => n.id === page)?.label ?? 'Portal'}</p>
          </div>
          <button onClick={() => goTo('new-request')}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-700 text-white rounded-lg text-xs font-semibold hover:bg-amber-800 transition-colors">
            <Plus className="w-3.5 h-3.5" /> Request
          </button>
        </header>
        <main className="flex-1 p-5 overflow-auto max-w-2xl mx-auto w-full">
          <PageContent />
        </main>
      </div>
    </div>
  );
}
