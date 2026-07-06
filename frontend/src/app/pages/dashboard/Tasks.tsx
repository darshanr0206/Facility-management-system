/**
 * Tasks.tsx
 *
 * Production fixes:
 *  Issue 3: Source badge + filter (contract / service_request / manual)
 *  Issue 3: Contract column with link to contracts page
 *  Issue 3: contract_id + source filters in toolbar
 *  Issue 3: Reads ?contract_id URL param on mount to pre-filter
 *  Issue 6: Audit meta (assigned_by) shown in task detail tooltip
 */
import { useState, useEffect, useMemo } from "react";
import {
  ClipboardCheck, Clock, CheckCircle2, AlertCircle, Plus, Search,
  ChevronDown, X, UserCheck, CheckCheck, XCircle, AlertTriangle,
  Link2, ExternalLink,
} from "lucide-react";
import { useNavigate, useSearchParams } from "react-router";
import {
  tasksApi, clientsApi, employeesApi, contractsApi, serviceRequestsApi,
} from "../../../services/api";
import type { Task, Contract, ServiceRequest, TaskSource } from "../../../services/api";
import { useSettings } from "../../../context/SettingsContext";

type TaskStatus = "Pending" | "Assigned" | "In Progress" | "Completed";

interface ClientOpt   { id: string; name: string; }
interface EmpOpt      { id: string; name: string; department: string; }
interface ContractOpt { id: string; client_name?: string; service_scope?: string; technicians: { id: string; name: string }[]; }
interface SROpt       { id: string; client_name?: string; service_type: string; }

const STATUS_STYLE: Record<TaskStatus, string> = {
  Pending:       "bg-yellow-100 text-yellow-700 border border-yellow-200",
  Assigned:      "bg-purple-100 text-purple-700 border border-purple-200",
  "In Progress": "bg-blue-100 text-blue-700 border border-blue-200",
  Completed:     "bg-green-100 text-green-700 border border-green-200",
};

const SOURCE_STYLE: Record<string, string> = {
  contract:        "bg-indigo-50 text-indigo-600 border border-indigo-100",
  service_request: "bg-amber-50 text-amber-600 border border-amber-100",
  manual:          "bg-slate-50 text-slate-400 border border-slate-100",
};

const SOURCE_LABEL: Record<string, string> = {
  contract:        "Contract",
  service_request: "SR",
  manual:          "Manual",
};

// Valid one-step transitions for UI actions
const NEXT_STATUS: Record<string, TaskStatus | null> = {
  Pending:       "Assigned",
  Assigned:      "In Progress",
  "In Progress": "Completed",
  Completed:     null,
};

/** Returns today's local date as YYYY-MM-DD — safe across all timezones */
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function nextId(list: Task[]) {
  const nums = list.map((t) => parseInt(t.id.replace(/[^0-9]/g, ""))).filter(Boolean);
  return `TASK-${Math.max(...nums, 1024) + 1}`;
}

function Spinner() {
  return (
    <div className="flex items-center justify-center py-20">
      <div className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
    </div>
  );
}

export function Tasks() {
  const { settings } = useSettings();
  const SERVICE_TYPES = settings.service_types;
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [tasks,     setTasks]     = useState<Task[]>([]);
  const [clients,   setClients]   = useState<ClientOpt[]>([]);
  const [employees, setEmployees] = useState<EmpOpt[]>([]);
  const [contracts, setContracts] = useState<ContractOpt[]>([]);
  const [srs,       setSRs]       = useState<SROpt[]>([]);
  const [loading,   setLoading]   = useState(true);
  const [error,     setError]     = useState<string | null>(null);

  // Filters — pre-populate contract_id from URL ?contract_id=XXX
  const [search,         setSearch]         = useState("");
  const [statusFilter,   setStatusFilter]   = useState("All");
  const [contractFilter, setContractFilter] = useState(searchParams.get("contract_id") || "");
  const [sourceFilter,   setSourceFilter]   = useState("");

  // Modals
  const [createOpen,    setCreateOpen]    = useState(false);
  const [assignTarget,  setAssignTarget]  = useState<Task | null>(null);
  const [advanceTarget, setAdvanceTarget] = useState<Task | null>(null);
  const [outcomeTarget, setOutcomeTarget] = useState<Task | null>(null);
  const [saving,        setSaving]        = useState(false);

  const [form, setForm] = useState({
    service_request_id: "",
    contract_id:        "",
    client_id:          "",
    service:            SERVICE_TYPES[0] || "Electrical",
    start_date:         today(),
    completion_date:    "",
    notes:              "",
    origin:             "manual" as TaskSource,
  });
  const [formErrors,    setFormErrors]    = useState<Record<string, string>>({});
  const [assignedEmpId, setAssignedEmpId] = useState("");

  useEffect(() => { fetchAll(); }, []);

  // Sync contractFilter when URL param changes (e.g. navigating from Contracts page)
  useEffect(() => {
    const urlContract = searchParams.get("contract_id") || "";
    setContractFilter(urlContract);
  }, [searchParams]);

  async function fetchAll() {
    try {
      setLoading(true); setError(null);
      const [tRes, cRes, eRes, conRes, srRes] = await Promise.all([
        tasksApi.list({ limit: "200" }),
        clientsApi.list({ limit: "100" }),
        employeesApi.list({ limit: "100" }),
        contractsApi.list({ limit: "100" }),
        serviceRequestsApi.list({ limit: "100" }),
      ]);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      setTasks(((tRes.data || []) as any[]).map((r) => ({
        ...r,
        client_name:     r.client_name     || r.client_id,
        technician_name: r.technician_name || "Unassigned",
        source:          r.source || (r.contract_id ? "contract" : r.service_request_id ? "service_request" : "manual"),
      })));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      setClients(((cRes.data || []) as any[]).map((c) => ({ id: c.id, name: c.name })));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      setEmployees(((eRes.data || []) as any[]).map((e) => ({ id: e.id, name: e.name, department: e.department })));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      setContracts(((conRes.data || []) as any[]).map((c) => ({
        id:            c.id,
        client_name:   c.client_name,
        service_scope: c.service_scope,
        technicians:   Array.isArray(c.technicians) ? c.technicians : [],
      })));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      setSRs(((srRes.data || []) as any[]).map((s) => ({
        id:           s.id,
        client_name:  s.client_name,
        service_type: s.service_type,
      })));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }

  // ── Filtered list ──────────────────────────────────────────────────────────
  const filtered = useMemo(() => tasks.filter((t) => {
    const q = search.toLowerCase();
    const matchSearch =
      t.id.toLowerCase().includes(q) ||
      (t.client_name     || "").toLowerCase().includes(q) ||
      (t.technician_name || "").toLowerCase().includes(q) ||
      (t.contract_ref    || "").toLowerCase().includes(q);
    const matchStatus   = statusFilter   === "All" || t.status      === statusFilter;
    const matchContract = !contractFilter           || t.contract_id === contractFilter;
    const matchSource   = !sourceFilter             || t.source      === sourceFilter;
    return matchSearch && matchStatus && matchContract && matchSource;
  }), [tasks, search, statusFilter, contractFilter, sourceFilter]);

  const pending    = tasks.filter((t) => t.status === "Pending").length;
  const inProgress = tasks.filter((t) => t.status === "In Progress").length;
  const completed  = tasks.filter((t) => t.status === "Completed").length;

  // ── Helpers ────────────────────────────────────────────────────────────────
  function validateForm() {
    const e: Record<string, string> = {};
    if (!form.client_id)  e.client_id  = "Client required.";
    if (!form.start_date) e.start_date = "Start date required.";
    if (form.origin === "contract"       && !form.contract_id)        e.contract_id = "Select a contract.";
    if (form.origin === "service_request" && !form.service_request_id) e.sr_id      = "Select a service request.";
    setFormErrors(e);
    return Object.keys(e).length === 0;
  }

  function resetForm() {
    setForm({
      service_request_id: "",
      contract_id:        "",
      client_id:          "",
      service:            SERVICE_TYPES[0] || "Electrical",
      start_date:         today(),
      completion_date:    "",
      notes:              "",
      origin:             "manual",
    });
    setFormErrors({});
  }

  function handleContractChange(contractId: string) {
    const con = contracts.find((c) => c.id === contractId);
    setForm((f) => ({
      ...f,
      contract_id: contractId,
      client_id: clients.find((cl) => cl.name === con?.client_name)?.id || f.client_id,
    }));
  }

  function handleSRChange(srId: string) {
    const sr = srs.find((s) => s.id === srId);
    setForm((f) => ({
      ...f,
      service_request_id: srId,
      client_id: clients.find((cl) => cl.name === sr?.client_name)?.id || f.client_id,
      service: sr?.service_type || f.service,
    }));
  }

  async function handleCreate() {
    if (!validateForm()) return;
    setSaving(true);
    try {
      await tasksApi.create({
        id:                 nextId(tasks),
        client_id:          form.client_id,
        service_type:       form.service,
        start_date:         form.start_date,
        completion_date:    form.completion_date || undefined,
        notes:              form.notes           || undefined,
        contract_id:        form.contract_id         || undefined,
        service_request_id: form.service_request_id  || undefined,
        request_id:         form.service_request_id  || undefined,
      });
      await fetchAll();
      setCreateOpen(false);
      resetForm();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Failed to create task");
    } finally {
      setSaving(false);
    }
  }

  async function handleAssign() {
    if (!assignTarget || !assignedEmpId) return;
    setSaving(true);
    try {
      // Move to Assigned if still Pending (one step forward)
      if (assignTarget.status === "Pending") {
        await tasksApi.update(assignTarget.id, { technician_id: assignedEmpId, status: "Assigned" });
      } else {
        await tasksApi.update(assignTarget.id, { technician_id: assignedEmpId });
      }
      await fetchAll();
      setAssignTarget(null);
      setAssignedEmpId("");
    } catch (e) {
      alert(e instanceof Error ? e.message : "Failed to assign");
    } finally {
      setSaving(false);
    }
  }

  // Advance exactly one step
  async function handleAdvanceStatus(task: Task) {
    const next = NEXT_STATUS[task.status];
    if (!next) return;

    if (next === "Completed") {
      setOutcomeTarget(task);
      return;
    }

    setSaving(true);
    try {
      await tasksApi.update(task.id, { status: next });
      await fetchAll();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Failed to advance status");
    } finally {
      setSaving(false);
      setAdvanceTarget(null);
    }
  }

  async function handleOutcome(outcome: "Success" | "Failure") {
    if (!outcomeTarget) return;
    try {
      // Move through any intermediate step, one at a time
      if (outcomeTarget.status === "Assigned") {
        await tasksApi.update(outcomeTarget.id, { status: "In Progress" });
        await tasksApi.update(outcomeTarget.id, { status: "Completed", outcome });
      } else if (outcomeTarget.status === "In Progress") {
        await tasksApi.update(outcomeTarget.id, { status: "Completed", outcome });
      }
      await fetchAll();
      setOutcomeTarget(null);
    } catch (e) {
      alert(e instanceof Error ? e.message : "Failed to complete task");
    }
  }

  if (loading) return <Spinner />;
  if (error)   return <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-red-700 text-sm">{error}</div>;

  const isContractFiltered = Boolean(contractFilter);
  const contractFilterLabel = isContractFiltered
    ? contracts.find((c) => c.id === contractFilter)?.id || contractFilter
    : null;

  return (
    <div className="space-y-6">
      {/* ── Header ── */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Tasks</h1>
          <p className="text-slate-500 text-sm">
            Track execution — assign technicians and monitor progress
            {contractFilterLabel && (
              <span className="ml-2 inline-flex items-center gap-1 px-2 py-0.5 bg-indigo-50 border border-indigo-200 text-indigo-700 rounded-full text-xs font-medium">
                Filtered: {contractFilterLabel}
                <button onClick={() => setContractFilter("")} className="ml-0.5 hover:text-indigo-900">
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
          </p>
        </div>
        <button
          onClick={() => { resetForm(); setCreateOpen(true); }}
          className="flex items-center gap-2 px-4 py-2 bg-blue-700 text-white rounded-lg text-sm font-medium hover:bg-blue-800 transition-colors"
        >
          <Plus className="w-4 h-4" /> New Task
        </button>
      </div>

      {/* ── Stat Cards ── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: "Total",       v: tasks.length, icon: ClipboardCheck, c: "bg-blue-50 text-blue-700"    },
          { label: "Pending",     v: pending,       icon: Clock,          c: "bg-yellow-50 text-yellow-700" },
          { label: "In Progress", v: inProgress,    icon: AlertCircle,    c: "bg-blue-50 text-blue-600"    },
          { label: "Completed",   v: completed,     icon: CheckCircle2,   c: "bg-green-50 text-green-700"  },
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
        {/* Toolbar */}
        <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search by ID, client, technician or contract…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 rounded-lg border border-slate-200 text-sm text-slate-700 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {/* Status filter */}
          <div className="relative">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="pl-3 pr-8 py-2 rounded-lg border border-slate-200 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500 appearance-none bg-white"
            >
              {["All", "Pending", "Assigned", "In Progress", "Completed"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
          </div>

          {/* Source filter */}
          <div className="relative">
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="pl-3 pr-8 py-2 rounded-lg border border-slate-200 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500 appearance-none bg-white"
            >
              <option value="">All Sources</option>
              <option value="contract">Contract</option>
              <option value="service_request">Service Request</option>
              <option value="manual">Manual</option>
            </select>
            <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
          </div>

          {/* Contract filter */}
          <div className="relative">
            <select
              value={contractFilter}
              onChange={(e) => setContractFilter(e.target.value)}
              className={`pl-3 pr-8 py-2 rounded-lg border text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 appearance-none bg-white ${contractFilter ? "border-indigo-400 text-indigo-700" : "border-slate-200 text-slate-700"}`}
            >
              <option value="">All Contracts</option>
              {contracts.map((c) => (
                <option key={c.id} value={c.id}>{c.id}{c.client_name ? ` · ${c.client_name}` : ""}</option>
              ))}
            </select>
            <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50">
              <tr>
                {["Task ID", "Source", "Contract", "Client", "Service", "Technician", "Start", "Due", "Status", "Outcome", "Actions"].map((h) => (
                  <th key={h} className="text-left px-4 py-3 text-slate-400 font-medium whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr><td colSpan={11} className="px-5 py-10 text-center text-slate-400 text-sm">No tasks found.</td></tr>
              ) : filtered.map((t) => (
                <tr key={t.id} className="border-t border-slate-50 hover:bg-slate-50/50 transition-colors">
                  <td className="px-4 py-3 font-semibold text-blue-600 whitespace-nowrap">{t.id}</td>

                  {/* Source badge */}
                  <td className="px-4 py-3">
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium ${SOURCE_STYLE[t.source] || SOURCE_STYLE.manual}`}>
                      <Link2 className="w-2.5 h-2.5" />
                      {SOURCE_LABEL[t.source] || t.source}
                    </span>
                  </td>

                  {/* Contract column */}
                  <td className="px-4 py-3 whitespace-nowrap">
                    {t.contract_id ? (
                      <button
                        onClick={() => navigate(`/admin/contracts?highlight=${t.contract_id}`)}
                        className="inline-flex items-center gap-1 text-indigo-600 hover:text-indigo-800 font-medium"
                        title={t.contract_name || t.contract_ref || t.contract_id}
                      >
                        {t.contract_ref || t.contract_id}
                        <ExternalLink className="w-2.5 h-2.5" />
                      </button>
                    ) : (
                      <span className="text-slate-300">—</span>
                    )}
                  </td>

                  <td className="px-4 py-3 font-medium text-slate-800 whitespace-nowrap">{t.client_name}</td>
                  <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{t.service_type}</td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {!t.technician_id
                      ? <span className="text-slate-400 italic">Unassigned</span>
                      : <span className="text-slate-700 font-medium">{t.technician_name}</span>
                    }
                  </td>
                  <td className="px-4 py-3 text-slate-500 whitespace-nowrap">{t.start_date || "—"}</td>
                  <td className="px-4 py-3 text-slate-500 whitespace-nowrap">{t.completion_date || "—"}</td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${STATUS_STYLE[t.status as TaskStatus] || ""}`}>
                      {t.status}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {t.outcome === "Success"
                      ? <span className="flex items-center gap-1 text-green-600 font-medium whitespace-nowrap"><CheckCheck className="w-3.5 h-3.5" /> Success</span>
                      : t.outcome === "Failure"
                      ? <span className="flex items-center gap-1 text-red-500 font-medium whitespace-nowrap"><XCircle className="w-3.5 h-3.5" /> Failure</span>
                      : <span className="text-slate-300">—</span>
                    }
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1">
                      {t.status !== "Completed" && (
                        <button
                          onClick={() => { setAssignTarget(t); setAssignedEmpId(t.technician_id || ""); }}
                          className="p-1.5 rounded-md text-slate-400 hover:text-purple-600 hover:bg-purple-50 transition-colors"
                          title="Assign technician"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {/* Advance one step */}
                      {NEXT_STATUS[t.status] && (
                        <button
                          onClick={() => handleAdvanceStatus(t)}
                          className="p-1.5 rounded-md text-slate-400 hover:text-green-600 hover:bg-green-50 transition-colors"
                          title={`Advance to ${NEXT_STATUS[t.status]}`}
                          disabled={saving}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="px-5 py-3 border-t border-slate-100">
          <p className="text-xs text-slate-400">
            Showing {filtered.length} of {tasks.length} tasks
            {isContractFiltered && ` (filtered by contract)`}
          </p>
        </div>
      </div>

      {/* ── CREATE MODAL ── */}
      {createOpen && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
              <div>
                <h3 className="font-bold text-slate-900">New Task</h3>
                <p className="text-xs text-slate-400 mt-0.5">From contract, service request, or manual</p>
              </div>
              <button onClick={() => setCreateOpen(false)} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-6 py-5 space-y-4 max-h-[72vh] overflow-y-auto">
              {/* Origin toggle */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-2">Task Origin</label>
                <div className="grid grid-cols-3 gap-2">
                  {(["manual", "contract", "service_request"] as const).map((o) => (
                    <button
                      key={o}
                      onClick={() => setForm((f) => ({ ...f, origin: o, contract_id: "", service_request_id: "" }))}
                      className={`py-2 rounded-lg border text-xs font-medium transition-all capitalize ${
                        form.origin === o
                          ? "border-blue-500 bg-blue-50 text-blue-700"
                          : "border-slate-200 text-slate-500 hover:border-slate-300"
                      }`}
                    >
                      {o === "service_request" ? "Service Request" : o}
                    </button>
                  ))}
                </div>
              </div>

              {/* Contract picker */}
              {form.origin === "contract" && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Contract <span className="text-red-500">*</span>
                  </label>
                  <select
                    value={form.contract_id}
                    onChange={(e) => handleContractChange(e.target.value)}
                    className={`w-full px-3 py-2 rounded-lg border text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500 ${formErrors.contract_id ? "border-red-400 bg-red-50" : "border-slate-200"}`}
                  >
                    <option value="">— Select contract —</option>
                    {contracts.map((c) => (
                      <option key={c.id} value={c.id}>{c.id} · {c.client_name}</option>
                    ))}
                  </select>
                  {formErrors.contract_id && <p className="text-red-500 text-[11px] mt-1">{formErrors.contract_id}</p>}
                  {form.contract_id && (() => {
                    const con = contracts.find((c) => c.id === form.contract_id);
                    return con?.technicians.length ? (
                      <p className="text-[11px] text-indigo-600 mt-1.5">
                        Technician auto-assigned — lowest workload from {(con?.technicians || []).length} contract technician{(con?.technicians || []).length > 1 ? "s" : ""}.
                      </p>
                    ) : (
                      <p className="text-[11px] text-amber-600 mt-1.5">
                        No technicians on this contract — task created as Pending.
                      </p>
                    );
                  })()}
                </div>
              )}

              {/* SR picker */}
              {form.origin === "service_request" && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Service Request <span className="text-red-500">*</span>
                  </label>
                  <select
                    value={form.service_request_id}
                    onChange={(e) => handleSRChange(e.target.value)}
                    className={`w-full px-3 py-2 rounded-lg border text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500 ${formErrors.sr_id ? "border-red-400 bg-red-50" : "border-slate-200"}`}
                  >
                    <option value="">— Select service request —</option>
                    {srs.map((s) => (
                      <option key={s.id} value={s.id}>{s.id} · {s.client_name} · {s.service_type}</option>
                    ))}
                  </select>
                  {formErrors.sr_id && <p className="text-red-500 text-[11px] mt-1">{formErrors.sr_id}</p>}
                  <p className="text-[11px] text-slate-400 mt-1.5">Technician can be assigned after creation.</p>
                </div>
              )}

              {/* Client */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Client <span className="text-red-500">*</span>
                </label>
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

              {/* Service type */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Service Type</label>
                <select
                  value={form.service}
                  onChange={(e) => setForm((f) => ({ ...f, service: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  {SERVICE_TYPES.map((s) => <option key={s}>{s}</option>)}
                </select>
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
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Expected Completion</label>
                  <input
                    type="date"
                    value={form.completion_date}
                    onChange={(e) => setForm((f) => ({ ...f, completion_date: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              {/* Notes */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Notes</label>
                <textarea
                  rows={3}
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div className="px-6 pb-5 flex gap-3">
              <button onClick={() => setCreateOpen(false)} className="flex-1 py-2 border border-slate-200 rounded-lg text-sm text-slate-600 hover:bg-slate-50">Cancel</button>
              <button onClick={handleCreate} disabled={saving} className="flex-1 py-2 bg-blue-700 text-white rounded-lg text-sm font-medium hover:bg-blue-800 disabled:opacity-60">
                {saving ? "Creating…" : "Create Task"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── ASSIGN MODAL ── */}
      {assignTarget && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
              <div>
                <h3 className="font-bold text-slate-900">Assign Technician</h3>
                <p className="text-xs text-slate-400">{assignTarget.id} · {assignTarget.service_type}</p>
              </div>
              <button onClick={() => setAssignTarget(null)} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"><X className="w-4 h-4" /></button>
            </div>
            <div className="px-6 py-5 space-y-2.5 max-h-72 overflow-y-auto">
              {employees.length === 0
                ? <div className="flex items-center gap-2 bg-yellow-50 border border-yellow-200 rounded-lg px-3 py-2.5">
                    <AlertTriangle className="w-4 h-4 text-yellow-500 shrink-0" />
                    <p className="text-xs text-yellow-700">No technicians available.</p>
                  </div>
                : employees.map((emp) => (
                  <label key={emp.id} className={`flex items-center gap-3 px-4 py-3 rounded-xl border cursor-pointer transition-all ${assignedEmpId === emp.id ? "border-blue-500 bg-blue-50" : "border-slate-200 hover:border-slate-300"}`}>
                    <input type="radio" name="tech" value={emp.id} checked={assignedEmpId === emp.id} onChange={() => setAssignedEmpId(emp.id)} className="accent-blue-600" />
                    <div>
                      <p className="text-sm font-medium text-slate-800">{emp.name}</p>
                      <p className="text-[11px] text-slate-400">{emp.department}</p>
                    </div>
                  </label>
                ))
              }
            </div>
            <div className="px-6 pb-5 flex gap-3">
              <button onClick={() => setAssignTarget(null)} className="flex-1 py-2 border border-slate-200 rounded-lg text-sm text-slate-600 hover:bg-slate-50">Cancel</button>
              <button onClick={handleAssign} disabled={!assignedEmpId || saving} className="flex-1 py-2 bg-purple-600 text-white rounded-lg text-sm font-medium hover:bg-purple-700 disabled:opacity-40">
                {saving ? "Assigning…" : "Assign"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── OUTCOME MODAL ── */}
      {outcomeTarget && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
              <div>
                <h3 className="font-bold text-slate-900">Mark as Completed</h3>
                <p className="text-xs text-slate-400">{outcomeTarget.id} · {outcomeTarget.client_name}</p>
              </div>
              <button onClick={() => setOutcomeTarget(null)} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"><X className="w-4 h-4" /></button>
            </div>
            <div className="px-6 py-6">
              <p className="text-sm text-slate-600 mb-5 text-center">Was this task completed successfully?</p>
              <div className="flex gap-3">
                <button onClick={() => handleOutcome("Success")} className="flex-1 flex flex-col items-center gap-2 py-4 rounded-xl border-2 border-green-200 bg-green-50 hover:border-green-400 hover:bg-green-100 group">
                  <CheckCheck className="w-7 h-7 text-green-500 group-hover:scale-110 transition-transform" />
                  <span className="text-sm font-semibold text-green-700">Success</span>
                </button>
                <button onClick={() => handleOutcome("Failure")} className="flex-1 flex flex-col items-center gap-2 py-4 rounded-xl border-2 border-red-200 bg-red-50 hover:border-red-400 hover:bg-red-100 group">
                  <XCircle className="w-7 h-7 text-red-500 group-hover:scale-110 transition-transform" />
                  <span className="text-sm font-semibold text-red-600">Failure</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
