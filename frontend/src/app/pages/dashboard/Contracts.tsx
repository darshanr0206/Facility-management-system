/**
 * Contracts.tsx
 *
 * Production fixes:
 *  computed_status ALWAYS from backend — never derived on client
 *  Issue 4: task_count column from API
 *  Issue 4: "View Tasks" button → /admin/tasks?contract_id=XXX
 *  Issue 4: Technician chips in table + detail drawer
 *  Issue 2: Technicians relational (technician_ids on create/update)
 */
import { useState, useEffect, useMemo } from "react";
import {
  FileSignature, Plus, Search, ChevronDown, X, Calendar,
  Users, CheckCircle2, Clock, Pencil, Trash2, AlertTriangle,
  ChevronRight, ClipboardCheck, CalendarClock, Inbox,
  CheckCircle, XCircle, MessageSquare,
} from "lucide-react";
import { useNavigate } from "react-router";
import { contractsApi, clientsApi, employeesApi } from "../../../services/api";
import type { Contract, ContractTechnician, ContractRequest } from "../../../services/api";

interface ClientOpt { id: string; name: string; }
interface EmpOpt    { id: string; name: string; department: string; }

// Computed status uses date-derived value; stored status used as fallback
const STATUS_STYLE: Record<string, string> = {
  Active:   "bg-emerald-50 text-emerald-700 border border-emerald-200",
  active:   "bg-emerald-50 text-emerald-700 border border-emerald-200",
  Expired:  "bg-slate-100 text-slate-500 border border-slate-200",
  expired:  "bg-slate-100 text-slate-500 border border-slate-200",
  Upcoming: "bg-blue-50 text-blue-600 border border-blue-200",
};

function fmt(d?: string) {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

/** Returns today's local date as YYYY-MM-DD — safe across all timezones */
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function nextId(list: Contract[]) {
  const nums = list.map((c) => parseInt(c.id.replace(/[^0-9]/g, ""))).filter(Boolean);
  return `CON-${Math.max(...nums, 1000) + 1}`;
}


function Spinner() {
  return (
    <div className="flex items-center justify-center py-20">
      <div className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
    </div>
  );
}

const EMPTY_FORM = {
  client_id:      "",
  start_date:     today(),
  end_date:       "",
  service_scope:  "",
  technician_ids: [] as string[],
  sla_terms:      "",
  status:         "active" as "active" | "expired",
};


// ── Contract Requests inbox ────────────────────────────────────────────────
const REQ_STATUS_STYLE: Record<string, string> = {
  Pending:  "bg-amber-100 text-amber-700 border border-amber-200",
  Approved: "bg-emerald-100 text-emerald-700 border border-emerald-200",
  Rejected: "bg-red-100 text-red-600 border border-red-200",
};

function ContractRequests({ onApproved }: { onApproved: () => void }) {
  const [requests,  setRequests]  = useState<ContractRequest[]>([]);
  const [loading,   setLoading]   = useState(true);
  const [filter,    setFilter]    = useState<"all" | "Pending" | "Approved" | "Rejected">("all");
  const [reviewing, setReviewing] = useState<ContractRequest | null>(null);
  const [action,    setAction]    = useState<"approve" | "reject">("approve");
  const [notes,     setNotes]     = useState("");
  const [saving,      setSaving]      = useState(false);
  const [error,       setError]       = useState("");
  const [loadError,   setLoadError]   = useState("");

  const load = async () => {
    try {
      setLoading(true);
      setLoadError("");
      setRequests(await contractsApi.listRequests());
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Failed to load contract requests");
    } finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const filtered = useMemo(() =>
    filter === "all" ? requests : requests.filter(r => r.status === filter),
    [requests, filter]
  );

  const pendingCount  = requests.filter(r => r.status === "Pending").length;
  const approvedCount = requests.filter(r => r.status === "Approved").length;
  const rejectedCount = requests.filter(r => r.status === "Rejected").length;

  function openReview(req: ContractRequest, defaultAction: "approve" | "reject") {
    setReviewing(req);
    setAction(defaultAction);
    setNotes("");
    setError("");
  }

  async function submitReview() {
    if (!reviewing) return;
    setSaving(true); setError("");
    try {
      await contractsApi.reviewRequest(reviewing.id, action, notes || undefined);
      setReviewing(null);
      await load();
      if (action === "approve") onApproved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to submit review");
    } finally { setSaving(false); }
  }

  if (loading) return <Spinner />;
  if (loadError) return (
    <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-red-700 text-sm flex items-center justify-between">
      <span>{loadError}</span>
      <button onClick={load} className="text-xs font-semibold underline ml-4">Retry</button>
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Stats */}
      <div className="grid grid-cols-3 gap-4">
        {[
          { label: "Pending",  v: pendingCount,  c: "bg-amber-50 text-amber-700",    icon: Clock },
          { label: "Approved", v: approvedCount, c: "bg-emerald-50 text-emerald-700", icon: CheckCircle },
          { label: "Rejected", v: rejectedCount, c: "bg-slate-100 text-slate-500",   icon: XCircle },
        ].map(s => (
          <div key={s.label} className="bg-white rounded-xl p-4 border border-slate-200 shadow-sm">
            <div className={`w-9 h-9 rounded-lg flex items-center justify-center mb-3 ${s.c}`}>
              <s.icon className="w-4 h-4" />
            </div>
            <p className="text-2xl font-bold text-slate-900">{s.v}</p>
            <p className="text-slate-400 text-xs mt-0.5">{s.label}</p>
          </div>
        ))}
      </div>

      {/* Filter pills */}
      <div className="flex gap-2 flex-wrap">
        {(["all", "Pending", "Approved", "Rejected"] as const).map(f => (
          <button key={f} onClick={() => setFilter(f)}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-all ${
              filter === f
                ? "bg-blue-700 text-white border-blue-700"
                : "border-slate-200 text-slate-600 hover:border-blue-300"
            }`}>
            {f === "all" ? "All" : f}
            {f === "Pending" && pendingCount > 0 && (
              <span className="ml-1.5 bg-amber-500 text-white text-[10px] font-bold rounded-full px-1.5 py-0.5">
                {pendingCount}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Request cards */}
      {filtered.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-12 text-center">
          <Inbox className="w-10 h-10 text-slate-300 mx-auto mb-3" />
          <p className="text-slate-500 text-sm font-medium">No contract requests</p>
          <p className="text-slate-400 text-xs mt-1">Clients submit requests from their portal — they'll appear here.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map(req => (
            <div key={req.id} className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
              <div className="flex items-start gap-4">
                <div className="w-10 h-10 rounded-full bg-blue-100 flex items-center justify-center text-blue-700 font-bold text-sm shrink-0">
                  {req.client_name.charAt(0).toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div>
                      <p className="font-semibold text-slate-800">{req.client_name}</p>
                      <p className="text-xs text-slate-400 mt-0.5">{req.client_email} · {fmt(req.created_at)}</p>
                    </div>
                    <span className={`text-[10px] font-semibold px-2.5 py-1 rounded-full shrink-0 ${REQ_STATUS_STYLE[req.status]}`}>
                      {req.status}
                    </span>
                  </div>

                  {/* Requested services */}
                  <div className="flex flex-wrap gap-1.5 mt-3">
                    {req.services.map(s => (
                      <span key={s} className="text-[11px] font-medium px-2 py-0.5 bg-slate-100 text-slate-600 rounded-full">{s}</span>
                    ))}
                  </div>

                  {/* Client note */}
                  {req.message && (
                    <div className="mt-3 flex gap-2 bg-slate-50 rounded-lg px-3 py-2.5">
                      <MessageSquare className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                      <p className="text-xs text-slate-600 italic">"{req.message}"</p>
                    </div>
                  )}

                  {/* Review outcome */}
                  {req.status !== "Pending" && (
                    <div className={`mt-3 px-3 py-2 rounded-lg text-xs ${
                      req.status === "Approved"
                        ? "bg-emerald-50 text-emerald-700 border border-emerald-100"
                        : "bg-red-50 text-red-700 border border-red-100"
                    }`}>
                      <span className="font-semibold">{req.status} by {req.reviewed_by_name}</span>
                      {req.reviewed_at && <span className="ml-1 opacity-70">on {fmt(req.reviewed_at)}</span>}
                      {req.review_notes && <p className="mt-1 opacity-80">{req.review_notes}</p>}
                    </div>
                  )}

                  {/* Action buttons — pending only */}
                  {req.status === "Pending" && (
                    <div className="flex gap-2 mt-4">
                      <button onClick={() => openReview(req, "approve")}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 text-white text-xs font-semibold rounded-lg hover:bg-emerald-700 transition-colors">
                        <CheckCircle className="w-3.5 h-3.5" /> Approve
                      </button>
                      <button onClick={() => openReview(req, "reject")}
                        className="flex items-center gap-1.5 px-3 py-1.5 border border-red-200 text-red-600 text-xs font-semibold rounded-lg hover:bg-red-50 transition-colors">
                        <XCircle className="w-3.5 h-3.5" /> Reject
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Review modal */}
      {reviewing && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
              <div>
                <h3 className="font-bold text-slate-900">
                  {action === "approve" ? "Approve" : "Reject"} Contract Request
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">{reviewing.client_name}</p>
              </div>
              <button onClick={() => setReviewing(null)} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-6 py-5 space-y-4">
              {/* Request summary */}
              <div className="bg-slate-50 rounded-xl p-4 space-y-2">
                <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wide">Request summary</p>
                <div className="flex flex-wrap gap-1.5">
                  {reviewing.services.map(s => (
                    <span key={s} className="text-xs px-2 py-0.5 bg-white border border-slate-200 rounded-full text-slate-600">{s}</span>
                  ))}
                </div>
                {reviewing.message && (
                  <p className="text-xs text-slate-500 italic">"{reviewing.message}"</p>
                )}
              </div>

              {/* Decision toggle */}
              <div>
                <p className="text-xs font-medium text-slate-700 mb-2">Decision</p>
                <div className="flex gap-2">
                  {(["approve", "reject"] as const).map(a => (
                    <button key={a} onClick={() => setAction(a)}
                      className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-semibold border capitalize transition-all ${
                        action === a
                          ? a === "approve"
                            ? "bg-emerald-600 text-white border-emerald-600"
                            : "bg-red-600 text-white border-red-600"
                          : "border-slate-200 text-slate-500 hover:border-slate-300"
                      }`}>
                      {a === "approve" ? <CheckCircle className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                      {a}
                    </button>
                  ))}
                </div>
              </div>

              {/* Notes */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Notes to client <span className="text-slate-400 font-normal">(optional)</span>
                </label>
                <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={3}
                  placeholder={
                    action === "approve"
                      ? "e.g. Contract will start next month. Scope confirmed as requested."
                      : "e.g. Unable to service this area currently. Please contact us to discuss alternatives."
                  }
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {action === "approve" && (
                <div className="bg-blue-50 border border-blue-100 rounded-lg px-3 py-2.5 text-xs text-blue-700">
                  After approving, use <strong>New Contract</strong> on the Contracts tab to create the formal contract for this client.
                </div>
              )}

              {error && (
                <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>
              )}
            </div>

            <div className="px-6 pb-5 flex gap-3">
              <button onClick={() => setReviewing(null)}
                className="flex-1 py-2.5 border border-slate-200 rounded-lg text-sm text-slate-600 hover:bg-slate-50">
                Cancel
              </button>
              <button onClick={submitReview} disabled={saving}
                className={`flex-1 py-2.5 rounded-lg text-sm font-semibold text-white disabled:opacity-60 transition-colors ${
                  action === "approve" ? "bg-emerald-600 hover:bg-emerald-700" : "bg-red-600 hover:bg-red-700"
                }`}>
                {saving ? "Saving…" : action === "approve" ? "Approve Request" : "Reject Request"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function Contracts() {
  const navigate = useNavigate();

  const [contracts,  setContracts]  = useState<Contract[]>([]);
  const [clients,    setClients]    = useState<ClientOpt[]>([]);
  const [employees,  setEmployees]  = useState<EmpOpt[]>([]);
  const [loading,    setLoading]    = useState(true);
  const [error,      setError]      = useState<string | null>(null);

  const [search,       setSearch]       = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  const [formOpen,     setFormOpen]     = useState(false);
  const [editTarget,   setEditTarget]   = useState<Contract | null>(null);
  const [detailView,   setDetailView]   = useState<Contract | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Contract | null>(null);
  const [form,         setForm]         = useState({ ...EMPTY_FORM });
  const [formErrors,   setFormErrors]   = useState<Record<string, string>>({});
  const [saving,       setSaving]       = useState(false);

  // Tab state — "contracts" | "requests"
  const [tab,          setTab]          = useState<"contracts" | "requests">("contracts");
  const [pendingCount, setPendingCount] = useState(0);

  useEffect(() => { fetchAll(); fetchPendingCount(); }, []);

  async function fetchAll() {
    try {
      setLoading(true); setError(null);
      const [cRes, clRes, eRes] = await Promise.all([
        contractsApi.list({ limit: "200" }),
        clientsApi.list({ limit: "100" }),
        employeesApi.list({ limit: "100" }),
      ]);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      setContracts(((cRes.data || []) as any[]).map((c) => ({
        ...c,
        technicians: Array.isArray(c.technicians) ? c.technicians : [],
        task_count:  parseInt(c.task_count) || 0,
        computed_status: c.computed_status, // Always from backend — never derived client-side
      })));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      setClients(((clRes.data || []) as any[]).map((c) => ({ id: c.id, name: c.name })));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      setEmployees(((eRes.data || []) as any[]).map((e) => ({ id: e.id, name: e.name, department: e.department })));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }

  async function fetchPendingCount() {
    try {
      const reqs = await contractsApi.listRequests("Pending");
      setPendingCount(Array.isArray(reqs) ? reqs.length : 0);
    } catch { /* non-critical */ }
  }

  // ── Derived ───────────────────────────────────────────────────────────────
  const filtered = useMemo(() => contracts.filter((c) => {
    const q = search.toLowerCase();
    const matchSearch =
      c.id.toLowerCase().includes(q) ||
      (c.client_name  || "").toLowerCase().includes(q) ||
      (c.service_scope || "").toLowerCase().includes(q);

    // Filter uses computed_status for "active"/"expired" matching
    const cs = (c.computed_status || "").toLowerCase();
    const matchStatus = statusFilter === "all" || cs === statusFilter.toLowerCase();

    return matchSearch && matchStatus;
  }), [contracts, search, statusFilter]);

  const active   = contracts.filter((c) => (c.computed_status || "").toLowerCase() === "active").length;
  const expired  = contracts.filter((c) => (c.computed_status || "").toLowerCase() === "expired").length;
  const upcoming = contracts.filter((c) => (c.computed_status || "").toLowerCase() === "upcoming").length;

  // ── Helpers ───────────────────────────────────────────────────────────────
  function openCreate() {
    setEditTarget(null);
    setForm({ ...EMPTY_FORM });
    setFormErrors({});
    setFormOpen(true);
  }

  function openEdit(c: Contract) {
    setEditTarget(c);
    setForm({
      client_id:      c.client_id,
      start_date:     c.start_date,
      end_date:       c.end_date,
      service_scope:  c.service_scope || "",
      technician_ids: (c.technicians || []).map((t) => t.id),
      sla_terms:      c.sla_terms || "",
      status:         c.status,
    });
    setFormErrors({});
    setFormOpen(true);
  }

  function toggleTech(empId: string) {
    setForm((f) => ({
      ...f,
      technician_ids: f.technician_ids.includes(empId)
        ? f.technician_ids.filter((id) => id !== empId)
        : [...f.technician_ids, empId],
    }));
  }

  function validateForm() {
    const e: Record<string, string> = {};
    if (!form.client_id)  e.client_id  = "Client is required.";
    if (!form.start_date) e.start_date = "Start date is required.";
    if (!form.end_date)   e.end_date   = "End date is required.";
    if (form.start_date && form.end_date && form.end_date <= form.start_date)
      e.end_date = "End date must be after start date.";
    setFormErrors(e);
    return Object.keys(e).length === 0;
  }

  async function handleSave() {
    if (!validateForm()) return;
    setSaving(true);
    try {
      const payload = {
        client_id:      form.client_id,
        start_date:     form.start_date,
        end_date:       form.end_date,
        service_scope:  form.service_scope,
        technician_ids: form.technician_ids,
        sla_terms:      form.sla_terms,
        status:         form.status,
      };
      if (editTarget) {
        await contractsApi.update(editTarget.id, payload);
      } else {
        await contractsApi.create({ id: nextId(contracts), ...payload });
      }
      await fetchAll();
      setFormOpen(false);
    } catch (e) {
      alert(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    try {
      await contractsApi.delete(deleteTarget.id);
      await fetchAll();
      setDeleteTarget(null);
    } catch (e) {
      alert(e instanceof Error ? e.message : "Failed to delete");
    }
  }

  function viewTasks(contractId: string) {
    navigate(`/admin/tasks?contract_id=${encodeURIComponent(contractId)}`);
  }

  if (loading) return <Spinner />;
  if (error)   return <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-red-700 text-sm">{error}</div>;

  return (
    <div className="space-y-6">
      {/* ── Header ── */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Contracts</h1>
          <p className="text-slate-500 text-sm">Long-term agreements — define scope, team and SLA terms</p>
        </div>
        {tab === "contracts" && (
          <button onClick={openCreate} className="flex items-center gap-2 px-4 py-2 bg-blue-700 text-white rounded-lg text-sm font-medium hover:bg-blue-800 transition-colors">
            <Plus className="w-4 h-4" /> New Contract
          </button>
        )}
      </div>

      {/* ── Tab switcher ── */}
      <div className="flex gap-1 p-1 bg-slate-100 rounded-xl w-fit">
        <button
          onClick={() => setTab("contracts")}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all ${
            tab === "contracts" ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"
          }`}
        >
          <FileSignature className="w-4 h-4" />
          Contracts
        </button>
        <button
          onClick={() => setTab("requests")}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all ${
            tab === "requests" ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"
          }`}
        >
          <Inbox className="w-4 h-4" />
          Requests
          {pendingCount > 0 && (
            <span className="bg-amber-500 text-white text-[10px] font-bold rounded-full px-1.5 py-0.5 leading-none">
              {pendingCount}
            </span>
          )}
        </button>
      </div>

      {/* ── Requests tab ── */}
      {tab === "requests" && (
        <ContractRequests onApproved={() => { fetchAll(); fetchPendingCount(); }} />
      )}

      {/* ── Contracts tab content ── */}
      {tab === "contracts" && (<>

      {/* ── Stat Cards ── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: "Total",    v: contracts.length, icon: FileSignature,  c: "bg-blue-50 text-blue-700"       },
          { label: "Active",   v: active,            icon: CheckCircle2,   c: "bg-emerald-50 text-emerald-700" },
          { label: "Expired",  v: expired,           icon: Clock,          c: "bg-slate-100 text-slate-500"    },
          { label: "Upcoming", v: upcoming,          icon: CalendarClock,  c: "bg-blue-50 text-blue-600"       },
        ].map((s) => (
          <div key={s.label} className="bg-white rounded-xl p-4 border border-slate-200 shadow-sm">
            <div className={`w-9 h-9 rounded-lg flex items-center justify-center mb-3 ${s.c}`}>
              <s.icon className="w-4 h-4" />
            </div>
            <p className="text-2xl font-bold text-slate-900">{s.v}</p>
            <p className="text-slate-400 text-xs mt-0.5">{s.label}</p>
          </div>
        ))}
      </div>

      {/* ── Table ── */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search by ID, client or scope…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 rounded-lg border border-slate-200 text-sm text-slate-700 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div className="relative">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="pl-3 pr-8 py-2 rounded-lg border border-slate-200 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500 appearance-none bg-white"
            >
              <option value="all">All Status</option>
              <option value="active">Active</option>
              <option value="expired">Expired</option>
              <option value="upcoming">Upcoming</option>
            </select>
            <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50">
              <tr>
                {["Contract ID", "Client", "Duration", "Status", "Technicians", "Tasks", "Scope", "SLA", "Actions"].map((h) => (
                  <th key={h} className="text-left px-4 py-3 text-slate-400 font-medium whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr><td colSpan={9} className="px-5 py-10 text-center text-slate-400 text-sm">No contracts found.</td></tr>
              ) : filtered.map((c) => {
                const cs = c.computed_status || c.status;
                const taskCount = (c as any).task_count || 0;
                return (
                  <tr key={c.id} className="border-t border-slate-50 hover:bg-slate-50/50 transition-colors">
                    <td className="px-4 py-3 font-semibold text-blue-600 whitespace-nowrap">{c.id}</td>
                    <td className="px-4 py-3 font-medium text-slate-800 whitespace-nowrap">{c.client_name || c.client_id}</td>

                    {/* Duration */}
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-1 text-slate-500">
                        <Calendar className="w-3 h-3 shrink-0" />
                        <span>{fmt(c.start_date)}</span>
                        <ChevronRight className="w-3 h-3" />
                        <span>{fmt(c.end_date)}</span>
                      </div>
                    </td>

                    {/* Computed status badge (Issue 4) */}
                    <td className="px-4 py-3">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium capitalize ${STATUS_STYLE[cs] || ""}`}>
                        {cs}
                      </span>
                    </td>

                    {/* Technician chips (Issue 4) */}
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1 max-w-[180px]">
                        {!(c.technicians || []).length
                          ? <span className="text-slate-300 italic">None</span>
                          : <>
                            {(c.technicians || []).slice(0, 2).map((tech) => (
                              <span
                                key={tech.id}
                                className="inline-flex items-center px-2 py-0.5 bg-indigo-50 text-indigo-600 border border-indigo-100 rounded-full text-[10px] font-medium whitespace-nowrap"
                                title={tech.department}
                              >
                                {tech.name}
                              </span>
                            ))}
                            {(c.technicians || []).length > 2 && (
                              <span className="px-2 py-0.5 bg-slate-100 text-slate-500 rounded-full text-[10px]">
                                +{(c.technicians || []).length - 2}
                              </span>
                            )}
                          </>
                        }
                      </div>
                    </td>

                    {/* Task count (Issue 4) */}
                    <td className="px-4 py-3">
                      <button
                        onClick={() => viewTasks(c.id)}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium transition-colors ${
                          taskCount > 0
                            ? "bg-green-50 text-green-700 border border-green-200 hover:bg-green-100"
                            : "bg-slate-50 text-slate-400 border border-slate-100 hover:bg-slate-100"
                        }`}
                        title="View linked tasks"
                      >
                        <ClipboardCheck className="w-2.5 h-2.5" />
                        {taskCount} task{taskCount !== 1 ? "s" : ""}
                      </button>
                    </td>

                    <td className="px-4 py-3 text-slate-500 max-w-[180px]">
                      <p className="truncate">{c.service_scope || "—"}</p>
                    </td>
                    <td className="px-4 py-3 text-slate-500 max-w-[140px]">
                      <p className="truncate">{c.sla_terms || "—"}</p>
                    </td>

                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => viewTasks(c.id)}
                          className="p-1.5 rounded-md text-slate-400 hover:text-green-600 hover:bg-green-50 transition-colors"
                          title="View tasks"
                        >
                          <ClipboardCheck className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => setDetailView(c)}
                          className="p-1.5 rounded-md text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                          title="View details"
                        >
                          <FileSignature className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => openEdit(c)}
                          className="p-1.5 rounded-md text-slate-400 hover:text-amber-600 hover:bg-amber-50 transition-colors"
                          title="Edit"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => setDeleteTarget(c)}
                          className="p-1.5 rounded-md text-slate-400 hover:text-red-500 hover:bg-red-50 transition-colors"
                          title="Delete"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="px-5 py-3 border-t border-slate-100">
          <p className="text-xs text-slate-400">Showing {filtered.length} of {contracts.length} contracts</p>
        </div>
      </div>

      </>)}

      {/* ── CREATE / EDIT MODAL ── */}
      {formOpen && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 shrink-0">
              <div>
                <h3 className="font-bold text-slate-900">{editTarget ? "Edit Contract" : "New Contract"}</h3>
                {editTarget && <p className="text-xs text-slate-400 mt-0.5">{editTarget.id}</p>}
              </div>
              <button onClick={() => setFormOpen(false)} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"><X className="w-4 h-4" /></button>
            </div>

            <div className="overflow-y-auto flex-1 px-6 py-5 space-y-5">
              {/* Client */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Client <span className="text-red-500">*</span></label>
                <select
                  value={form.client_id}
                  onChange={(e) => setForm((f) => ({ ...f, client_id: e.target.value }))}
                  className={`w-full px-3 py-2 rounded-lg border text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500 ${formErrors.client_id ? "border-red-400 bg-red-50" : "border-slate-200"}`}
                >
                  <option value="">— Select client —</option>
                  {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                {formErrors.client_id && <p className="text-red-500 text-[11px] mt-1">{formErrors.client_id}</p>}
              </div>

              {/* Dates */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Start Date <span className="text-red-500">*</span></label>
                  <input
                    type="date"
                    value={form.start_date}
                    onChange={(e) => setForm((f) => ({ ...f, start_date: e.target.value }))}
                    className={`w-full px-3 py-2 rounded-lg border text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${formErrors.start_date ? "border-red-400 bg-red-50" : "border-slate-200"}`}
                  />
                  {formErrors.start_date && <p className="text-red-500 text-[11px] mt-1">{formErrors.start_date}</p>}
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">End Date <span className="text-red-500">*</span></label>
                  <input
                    type="date"
                    value={form.end_date}
                    onChange={(e) => setForm((f) => ({ ...f, end_date: e.target.value }))}
                    className={`w-full px-3 py-2 rounded-lg border text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${formErrors.end_date ? "border-red-400 bg-red-50" : "border-slate-200"}`}
                  />
                  {formErrors.end_date && <p className="text-red-500 text-[11px] mt-1">{formErrors.end_date}</p>}
                </div>
              </div>

              {/* Service scope */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Service Scope</label>
                <textarea
                  rows={3}
                  value={form.service_scope}
                  onChange={(e) => setForm((f) => ({ ...f, service_scope: e.target.value }))}
                  placeholder="Describe services covered under this contract…"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {/* Assigned Technicians */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  <span className="flex items-center gap-1.5"><Users className="w-3.5 h-3.5" /> Assigned Technicians</span>
                </label>
                <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-44 overflow-y-auto">
                  {employees.length === 0
                    ? <p className="px-3 py-3 text-xs text-slate-400">No employees found.</p>
                    : employees.map((emp) => (
                      <label key={emp.id} className={`flex items-center gap-3 px-3 py-2.5 cursor-pointer hover:bg-slate-50 transition-colors ${form.technician_ids.includes(emp.id) ? "bg-indigo-50/50" : ""}`}>
                        <input type="checkbox" checked={form.technician_ids.includes(emp.id)} onChange={() => toggleTech(emp.id)} className="accent-indigo-600 w-3.5 h-3.5" />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-800">{emp.name}</p>
                          <p className="text-[11px] text-slate-400">{emp.department}</p>
                        </div>
                      </label>
                    ))
                  }
                </div>
                {form.technician_ids.length > 0 && (
                  <p className="text-[11px] text-indigo-600 mt-1.5">
                    {form.technician_ids.length} technician{form.technician_ids.length > 1 ? "s" : ""} selected — tasks will auto-assign by lowest workload
                  </p>
                )}
              </div>

              {/* SLA terms */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">SLA Terms</label>
                <textarea
                  rows={2}
                  value={form.sla_terms}
                  onChange={(e) => setForm((f) => ({ ...f, sla_terms: e.target.value }))}
                  placeholder="e.g. Response within 4 hours, resolution within 24 hours…"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {/* Status (stored — overridden by computed at display) */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Stored Status</label>
                <div className="flex gap-3">
                  {(["active", "expired"] as const).map((s) => (
                    <label key={s} className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg border cursor-pointer text-sm font-medium capitalize transition-all ${form.status === s ? (s === "active" ? "border-emerald-500 bg-emerald-50 text-emerald-700" : "border-slate-400 bg-slate-100 text-slate-600") : "border-slate-200 text-slate-400 hover:border-slate-300"}`}>
                      <input type="radio" name="status" value={s} checked={form.status === s} onChange={() => setForm((f) => ({ ...f, status: s }))} className="sr-only" />
                      {s}
                    </label>
                  ))}
                </div>
                <p className="text-[11px] text-slate-400 mt-1">Display status is auto-derived from contract dates.</p>
              </div>
            </div>

            <div className="px-6 pb-5 flex gap-3 shrink-0 border-t border-slate-100 pt-4">
              <button onClick={() => setFormOpen(false)} className="flex-1 py-2 border border-slate-200 rounded-lg text-sm text-slate-600 hover:bg-slate-50">Cancel</button>
              <button onClick={handleSave} disabled={saving} className="flex-1 py-2 bg-blue-700 text-white rounded-lg text-sm font-medium hover:bg-blue-800 disabled:opacity-60">
                {saving ? "Saving…" : editTarget ? "Save Changes" : "Create Contract"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── DETAIL DRAWER ── */}
      {detailView && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-end sm:items-center justify-center sm:justify-end p-4 sm:p-0">
          <div className="bg-white rounded-2xl sm:rounded-none sm:h-full w-full sm:w-[440px] shadow-2xl flex flex-col">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
              <div>
                <h3 className="font-bold text-slate-900">{detailView.id}</h3>
                <div className="flex items-center gap-2 mt-1">
                  <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium capitalize ${STATUS_STYLE[detailView.computed_status || detailView.status]}`}>
                    {detailView.computed_status || detailView.status}
                  </span>
                  {(detailView as any).task_count > 0 && (
                    <span className="text-[10px] px-2 py-0.5 bg-green-50 text-green-700 border border-green-200 rounded-full font-medium">
                      {(detailView as any).task_count} task{(detailView as any).task_count !== 1 ? "s" : ""}
                    </span>
                  )}
                </div>
              </div>
              <button onClick={() => setDetailView(null)} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"><X className="w-4 h-4" /></button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
              <div className="grid grid-cols-2 gap-4">
                <div className="bg-slate-50 rounded-xl p-4">
                  <p className="text-[10px] text-slate-400 uppercase tracking-wide mb-1">Client</p>
                  <p className="text-sm font-semibold text-slate-800">{detailView.client_name || detailView.client_id}</p>
                </div>
                <div className="bg-slate-50 rounded-xl p-4">
                  <p className="text-[10px] text-slate-400 uppercase tracking-wide mb-1">Duration</p>
                  <p className="text-sm font-semibold text-slate-800">{fmt(detailView.start_date)}</p>
                  <p className="text-xs text-slate-400 mt-0.5">to {fmt(detailView.end_date)}</p>
                </div>
              </div>

              {detailView.service_scope && (
                <div>
                  <p className="text-xs font-medium text-slate-500 mb-2">Service Scope</p>
                  <p className="text-sm text-slate-700 bg-slate-50 rounded-xl p-4 leading-relaxed">{detailView.service_scope}</p>
                </div>
              )}

              {detailView.sla_terms && (
                <div>
                  <p className="text-xs font-medium text-slate-500 mb-2">SLA Terms</p>
                  <p className="text-sm text-slate-700 bg-amber-50 border border-amber-100 rounded-xl p-4 leading-relaxed">{detailView.sla_terms}</p>
                </div>
              )}

              {/* Assigned Technicians */}
              <div>
                <p className="text-xs font-medium text-slate-500 mb-2">
                  Assigned Technicians ({(detailView?.technicians || []).length})
                </p>
                {!(detailView?.technicians || []).length
                  ? <p className="text-sm text-slate-400 italic">No technicians assigned</p>
                  : <div className="space-y-2">
                    {(detailView?.technicians || []).map((tech: ContractTechnician) => (
                      <div key={tech.id} className="flex items-center gap-3 px-3 py-2.5 bg-slate-50 rounded-lg">
                        <div className="w-7 h-7 rounded-full bg-indigo-100 flex items-center justify-center text-[10px] font-bold text-indigo-600 shrink-0">
                          {tech.name.charAt(0).toUpperCase()}
                        </div>
                        <div>
                          <p className="text-sm font-medium text-slate-800">{tech.name}</p>
                          <p className="text-[11px] text-slate-400">{tech.department}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                }
              </div>
            </div>

            <div className="px-6 pb-5 flex gap-3 border-t border-slate-100 pt-4 shrink-0">
              <button
                onClick={() => { setDetailView(null); viewTasks(detailView.id); }}
                className="flex-1 py-2 border border-indigo-200 bg-indigo-50 text-indigo-700 rounded-lg text-sm font-medium hover:bg-indigo-100 flex items-center justify-center gap-2"
              >
                <ClipboardCheck className="w-3.5 h-3.5" /> View Tasks
              </button>
              <button
                onClick={() => { setDetailView(null); openEdit(detailView); }}
                className="flex-1 py-2 border border-slate-200 rounded-lg text-sm text-slate-600 hover:bg-slate-50 flex items-center justify-center gap-2"
              >
                <Pencil className="w-3.5 h-3.5" /> Edit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── DELETE CONFIRM ── */}
      {deleteTarget && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl p-6">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-full bg-red-100 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-red-500" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900">Delete Contract</h3>
                <p className="text-xs text-slate-400">{deleteTarget.id}</p>
              </div>
            </div>
            <p className="text-sm text-slate-600 mb-5">
              This will permanently delete the contract for <strong>{deleteTarget.client_name}</strong>. Tasks linked to this contract will have their <code>contract_id</code> set to NULL.
            </p>
            <div className="flex gap-3">
              <button onClick={() => setDeleteTarget(null)} className="flex-1 py-2 border border-slate-200 rounded-lg text-sm text-slate-600 hover:bg-slate-50">Cancel</button>
              <button onClick={handleDelete} className="flex-1 py-2 bg-red-600 text-white rounded-lg text-sm font-medium hover:bg-red-700">Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
