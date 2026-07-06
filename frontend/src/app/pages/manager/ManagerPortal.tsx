/**
 * FaciliPro – Manager Portal
 * Pages: Overview, My Team, Attendance, Payroll, Service Requests, Tasks
 */
import { useState, useEffect, useCallback, useMemo } from "react";
import {
  LayoutDashboard, Users, CalendarCheck2, DollarSign, ClipboardList,
  Building2, LogOut, Menu, X, CheckCircle2, AlertCircle,
  Search, RefreshCw, Shield, MapPin, Plus, Wrench,
  ChevronRight, UserCheck,
} from "lucide-react";
import { useAuth } from "../../../context/AuthContext";
import { useNavigate } from "react-router";
import { managerPortalApi } from "../../../services/api";

// ── Types ─────────────────────────────────────────────────────────────────────
interface OverviewData {
  clients: Client[]; employees: Employee[];
  pendingAttendance: number; pendingSalaries: number; recentRequests: ServiceReq[];
}
interface Client    { id: string; name: string; building_type: string; status: string; total_units: number; is_primary: boolean; }
interface Employee  { id: string; name: string; department: string; role: string; status: string; employee_type: string; designated_client_id: string | null; client_name: string | null; manager_user_id: number; }
interface AttRecord { session_id: number; attendance_id: number; employee_id: string; employee_name: string; department: string; date: string; check_in: string | null; check_out: string | null; status: string; duration_minutes: number; total_minutes: number; is_validated: boolean; validated_by_name: string | null; employee_type: string; source: string; }
interface SalaryRec { id: number | null; employee_id: string; employee_name: string; department: string; month: string; basic: number; allowances: number; overtime: number; deductions: number; net: number; status: string; manager_approved: boolean; approved_by_name: string | null; hours_worked: number; eligible: boolean; overtime_hours: number; has_salary: boolean; }
interface ServiceReq{ id: string; client_id: string; client_name: string; service_type: string; status: string; priority: string; requested_date: string; submitted_by_client: boolean; }
interface Task {
  id: string; client_id: string; client_name: string;
  service_type: string; status: string;
  technician_id: string | null; technician_name: string | null; technician_department: string | null;
  start_date: string | null; completion_date: string | null;
  notes: string | null; progress: number;
  proof_url: string | null; source: string;
  assigned_by: string | null; created_at: string;
}

// ── Helpers ───────────────────────────────────────────────────────────────────
const Rs        = (n: number) => `₹${Number(n).toLocaleString("en-IN")}`;
const fmtDate   = (d: string | null) => d ? new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—";
const fmtTime   = (t: string | null) => { if (!t) return "—"; const [h, m] = t.split(":"); const hr = parseInt(h); return `${hr % 12 || 12}:${m} ${hr >= 12 ? "PM" : "AM"}`; };
const fmtDur    = (m: number) => { if (!m) return "—"; const h = Math.floor(m / 60); const min = m % 60; return h === 0 ? `${min}m` : `${h}h${min > 0 ? ` ${min}m` : ""}`; };
const badge     = (s: string) => {
  const map: Record<string, string> = {
    Present: "bg-emerald-100 text-emerald-700", Late: "bg-orange-100 text-orange-700",
    Absent: "bg-red-100 text-red-700", "On Leave": "bg-yellow-100 text-yellow-700",
    Pending: "bg-yellow-100 text-yellow-700", Assigned: "bg-blue-100 text-blue-700",
    "In Progress": "bg-indigo-100 text-indigo-700", Completed: "bg-emerald-100 text-emerald-700",
    Active: "bg-emerald-100 text-emerald-700", Inactive: "bg-slate-100 text-slate-500",
  };
  return map[s] || "bg-slate-100 text-slate-600";
};

function Spinner() { return <div className="flex justify-center py-16"><div className="w-6 h-6 rounded-full border-2 border-cyan-500 border-t-transparent animate-spin" /></div>; }
function ErrBox({ msg, onRetry }: { msg: string; onRetry?: () => void }) {
  return <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl p-4 text-sm flex items-center gap-3">{msg}{onRetry && <button onClick={onRetry} className="ml-auto underline text-xs">Retry</button>}</div>;
}

// ── Nav ───────────────────────────────────────────────────────────────────────
const NAV = [
  { id: "overview",   label: "Overview",          icon: LayoutDashboard },
  { id: "employees",  label: "My Team",            icon: Users },
  { id: "tasks",      label: "Tasks",              icon: Wrench },
  { id: "attendance", label: "Attendance",         icon: CalendarCheck2 },
  { id: "salary",     label: "Payroll",            icon: DollarSign },
  { id: "requests",   label: "Service Requests",   icon: ClipboardList },
];

// ══════════════════════════════════════════════════════════════════════════════
//  OVERVIEW
// ══════════════════════════════════════════════════════════════════════════════
function Overview({ user }: { user: { name: string } }) {
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setLoading(true); setError(null); setData(await managerPortalApi.overview() as OverviewData); }
    catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (loading) return <Spinner />;
  if (error)   return <ErrBox msg={error} onRetry={load} />;
  if (!data)   return null;

  const safeClients  = Array.isArray(data.clients)        ? data.clients        : [];
  const safeRequests = Array.isArray(data.recentRequests) ? data.recentRequests : [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Good morning, {user.name.split(" ")[0]} 👋</h1>
        <p className="text-slate-500 text-sm mt-0.5">Here's what's happening across your sites today</p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: "Sites Managed",      value: safeClients.length,     icon: Building2,    color: "bg-cyan-50 text-cyan-700" },
          { label: "Team Members",       value: data.employees?.length ?? 0, icon: Users,   color: "bg-blue-50 text-blue-700" },
          { label: "Pending Attendance", value: data.pendingAttendance, icon: AlertCircle,  color: "bg-orange-50 text-orange-700" },
          { label: "Pending Salaries",   value: data.pendingSalaries,   icon: DollarSign,   color: "bg-purple-50 text-purple-700" },
        ].map(s => (
          <div key={s.label} className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm">
            <div className={`w-9 h-9 rounded-lg flex items-center justify-center mb-3 ${s.color}`}><s.icon className="w-4 h-4" /></div>
            <p className="text-2xl font-bold text-slate-900">{s.value}</p>
            <p className="text-xs text-slate-500 mt-0.5">{s.label}</p>
          </div>
        ))}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100"><h3 className="text-sm font-semibold text-slate-800">Assigned Sites</h3></div>
        <div className="divide-y divide-slate-50">
          {safeClients.map(c => (
            <div key={c.id} className="px-5 py-3.5 flex items-center gap-4">
              <div className="w-9 h-9 rounded-lg bg-cyan-50 flex items-center justify-center shrink-0"><Building2 className="w-4 h-4 text-cyan-700" /></div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-slate-800 truncate">{c.name}</p>
                <p className="text-xs text-slate-400">{c.building_type} · {c.total_units} units</p>
              </div>
              {c.is_primary && <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-cyan-100 text-cyan-700">Primary</span>}
              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${badge(c.status)}`}>{c.status}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100"><h3 className="text-sm font-semibold text-slate-800">Recent Service Requests</h3></div>
        <div className="divide-y divide-slate-50">
          {safeRequests.slice(0, 5).map(r => (
            <div key={r.id} className="px-5 py-3.5 flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-slate-800">{r.service_type}</p>
                <p className="text-xs text-slate-400">{r.id} · {r.client_name || r.client_id}</p>
              </div>
              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${r.priority === "High" ? "bg-red-100 text-red-700" : r.priority === "Medium" ? "bg-yellow-100 text-yellow-700" : "bg-slate-100 text-slate-600"}`}>{r.priority}</span>
              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${badge(r.status)}`}>{r.status}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
//  MY TEAM
// ══════════════════════════════════════════════════════════════════════════════
function MyTeam() {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading,   setLoading]   = useState(true);
  const [error,     setError]     = useState<string | null>(null);
  const [search,    setSearch]    = useState("");

  const load = useCallback(async () => {
    try { setLoading(true); setError(null); setEmployees(await managerPortalApi.employees() as Employee[]); }
    catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const filtered = useMemo(() =>
    (Array.isArray(employees) ? employees : [])
      .filter(e => e.name.toLowerCase().includes(search.toLowerCase())),
    [employees, search]
  );

  if (loading) return <Spinner />;
  if (error)   return <ErrBox msg={error} onRetry={load} />;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div><h1 className="text-xl font-bold text-slate-900">My Team</h1><p className="text-slate-500 text-sm">{employees.length} employees under your management</p></div>
        <button onClick={load} className="flex items-center gap-2 text-xs text-slate-500 hover:text-cyan-600 px-3 py-1.5 border border-slate-200 rounded-lg"><RefreshCw className="w-3.5 h-3.5" /> Refresh</button>
      </div>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search employee…"
          className="w-full pl-9 pr-4 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-cyan-400" />
      </div>
      <div className="grid sm:grid-cols-2 gap-4">
        {filtered.map(emp => (
          <div key={emp.id} className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-cyan-100 flex items-center justify-center text-cyan-700 font-bold text-sm shrink-0">
                {emp.name.split(" ").map(n => n[0]).join("").slice(0, 2).toUpperCase()}
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-slate-800 truncate">{emp.name}</p>
                <p className="text-xs text-slate-500">{emp.department} · {emp.role}</p>
                <div className="flex gap-2 mt-2 flex-wrap">
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${badge(emp.status)}`}>{emp.status}</span>
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${emp.employee_type === "designated" ? "bg-purple-100 text-purple-700" : "bg-slate-100 text-slate-600"}`}>{emp.employee_type}</span>
                </div>
                {emp.client_name && <p className="text-[10px] text-slate-400 mt-1.5 flex items-center gap-1"><MapPin className="w-3 h-3" />{emp.client_name}</p>}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
//  TASKS
// ══════════════════════════════════════════════════════════════════════════════
const taskStatusDot: Record<string, string> = {
  Pending: "bg-slate-400", Assigned: "bg-violet-500",
  "In Progress": "bg-blue-500", Completed: "bg-emerald-500",
};

function Tasks() {
  const [tasks,      setTasks]      = useState<Task[]>([]);
  const [employees,  setEmployees]  = useState<Employee[]>([]);
  const [clients,    setClients]    = useState<Client[]>([]);
  const [loading,    setLoading]    = useState(true);
  const [error,      setError]      = useState<string | null>(null);
  const [filter,     setFilter]     = useState("All");
  const [search,     setSearch]     = useState("");

  // Assign modal
  const [assignTarget,  setAssignTarget]  = useState<Task | null>(null);
  const [assignEmpId,   setAssignEmpId]   = useState("");
  const [assigning,     setAssigning]     = useState(false);
  const [assignError,   setAssignError]   = useState("");

  // Create modal
  const [createOpen,    setCreateOpen]    = useState(false);
  const [createForm,    setCreateForm]    = useState({
    client_id: "", service_type: "", technician_id: "",
    contract_id: "", start_date: "", completion_date: "", notes: "",
  });
  const [creating,         setCreating]         = useState(false);
  const [createError,      setCreateError]       = useState("");
  const [managerContracts, setManagerContracts]  = useState<{ id: string; client_id: string; service_scope: string | null; computed_status: string }[]>([]);

  const load = useCallback(async () => {
    try {
      setLoading(true); setError(null);
      const [t, e, c] = await Promise.all([
        managerPortalApi.tasks() as Promise<Task[]>,
        managerPortalApi.employees() as Promise<Employee[]>,
        managerPortalApi.clients() as Promise<Client[]>,
      ]);
      setTasks(Array.isArray(t) ? t : []);
      setEmployees(Array.isArray(e) ? e : []);
      setClients(Array.isArray(c) ? c : []);
    } catch (e) { setError(e instanceof Error ? e.message : "Failed to load"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return tasks.filter(t =>
      (filter === "All" || t.status === filter) &&
      (t.id.toLowerCase().includes(q) ||
       t.service_type.toLowerCase().includes(q) ||
       (t.client_name || "").toLowerCase().includes(q) ||
       (t.technician_name || "").toLowerCase().includes(q))
    );
  }, [tasks, filter, search]);

  const counts = useMemo(() => ({
    pending:     tasks.filter(t => t.status === "Pending").length,
    assigned:    tasks.filter(t => t.status === "Assigned").length,
    in_progress: tasks.filter(t => t.status === "In Progress").length,
    completed:   tasks.filter(t => t.status === "Completed").length,
  }), [tasks]);

  async function submitAssign() {
    if (!assignTarget || !assignEmpId) { setAssignError("Please select a technician."); return; }
    setAssigning(true); setAssignError("");
    try {
      await managerPortalApi.assignTask(assignTarget.id, { technician_id: assignEmpId });
      setAssignTarget(null);
      await load();
    } catch (e) { setAssignError(e instanceof Error ? e.message : "Failed to assign"); }
    finally { setAssigning(false); }
  }

  async function submitCreate() {
    if (!createForm.client_id)    { setCreateError("Select a client."); return; }
    if (!createForm.service_type) { setCreateError("Service type is required."); return; }
    setCreating(true); setCreateError("");
    try {
      await managerPortalApi.createTask({
        ...createForm,
        technician_id:   createForm.technician_id   || null,
        start_date:      createForm.start_date      || null,
        completion_date: createForm.completion_date || null,
        notes:           createForm.notes           || null,
      });
      setCreateOpen(false);
      setCreateForm({ client_id: "", service_type: "", technician_id: "", contract_id: "", start_date: "", completion_date: "", notes: "" });
      await load();
    } catch (e) { setCreateError(e instanceof Error ? e.message : "Failed to create task"); }
    finally { setCreating(false); }
  }

  // Load contracts when a client is selected in the create form
  useEffect(() => {
    if (!createForm.client_id) { setManagerContracts([]); return; }
    managerPortalApi.contracts(createForm.client_id)
      .then(r => setManagerContracts((r as any[]) || []))
      .catch(() => setManagerContracts([]));
    setCreateForm(f => ({ ...f, contract_id: "" }));
  }, [createForm.client_id]);

  if (loading) return <Spinner />;
  if (error)   return <ErrBox msg={error} onRetry={load} />;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Tasks</h1>
          <p className="text-slate-500 text-sm">Assign and track work across your sites</p>
        </div>
        <div className="flex gap-2">
          <button onClick={load} className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-cyan-600 px-3 py-1.5 border border-slate-200 rounded-lg">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
          <button onClick={() => setCreateOpen(true)}
            className="flex items-center gap-1.5 px-4 py-2 bg-cyan-600 text-white rounded-lg text-sm font-semibold hover:bg-cyan-700 transition-colors">
            <Plus className="w-4 h-4" /> New Task
          </button>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: "Pending",     v: counts.pending,     c: "bg-slate-100 text-slate-600" },
          { label: "Assigned",    v: counts.assigned,    c: "bg-violet-100 text-violet-700" },
          { label: "In Progress", v: counts.in_progress, c: "bg-blue-100 text-blue-700" },
          { label: "Completed",   v: counts.completed,   c: "bg-emerald-100 text-emerald-700" },
        ].map(s => (
          <div key={s.label} className="bg-white rounded-xl p-4 border border-slate-200 shadow-sm">
            <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${s.c}`}>{s.label}</span>
            <p className="text-2xl font-bold text-slate-900 mt-2">{s.v}</p>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="flex gap-2 flex-wrap items-center">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Search tasks…"
            className="w-full pl-9 pr-4 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-cyan-400" />
        </div>
        {["All", "Pending", "Assigned", "In Progress", "Completed"].map(f => (
          <button key={f} onClick={() => setFilter(f)}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-all whitespace-nowrap ${
              filter === f ? "bg-cyan-600 text-white border-cyan-600" : "border-slate-200 text-slate-600 hover:border-cyan-300"
            }`}>
            {f}
          </button>
        ))}
      </div>

      {/* Task cards */}
      {filtered.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-12 text-center">
          <Wrench className="w-10 h-10 text-slate-300 mx-auto mb-3" />
          <p className="text-slate-500 text-sm font-medium">No tasks found</p>
          <p className="text-slate-400 text-xs mt-1">Create a task or adjust your filters.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map(task => (
            <div key={task.id} className="bg-white rounded-xl border border-slate-200 shadow-sm px-5 py-4 flex items-start gap-3">
              <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${taskStatusDot[task.status] ?? "bg-slate-300"}`} />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap mb-0.5">
                  <span className="text-sm font-bold text-slate-800">{task.service_type}</span>
                  <span className="text-[10px] font-mono text-slate-400">{task.id}</span>
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${badge(task.status)}`}>{task.status}</span>
                  {task.proof_url && (
                    <span className="text-[10px] bg-emerald-50 text-emerald-700 border border-emerald-100 px-1.5 py-0.5 rounded font-semibold">Proof uploaded</span>
                  )}
                </div>
                <p className="text-xs text-slate-500">{task.client_name}</p>
                <div className="flex gap-3 mt-1.5 flex-wrap text-[11px] text-slate-400">
                  {task.technician_name
                    ? <span className="flex items-center gap-1"><UserCheck className="w-3 h-3" />{task.technician_name}</span>
                    : <span className="text-amber-500 font-medium">Unassigned</span>}
                  {task.start_date && <span>Start: {fmtDate(task.start_date)}</span>}
                  {task.completion_date && <span>Due: {fmtDate(task.completion_date)}</span>}
                  {task.progress > 0 && <span>{task.progress}% complete</span>}
                </div>
              </div>
              {/* Assign button — show for non-completed tasks */}
              {task.status !== "Completed" && (
                <button
                  onClick={() => { setAssignTarget(task); setAssignEmpId(task.technician_id ?? ""); setAssignError(""); }}
                  className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-200 text-cyan-700 text-xs font-semibold hover:bg-cyan-50 transition-colors"
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  {task.technician_id ? "Reassign" : "Assign"}
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* ── Assign modal ── */}
      {assignTarget && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
              <div>
                <h3 className="font-bold text-slate-900">Assign Technician</h3>
                <p className="text-xs text-slate-400 mt-0.5">{assignTarget.id} · {assignTarget.service_type}</p>
              </div>
              <button onClick={() => setAssignTarget(null)} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"><X className="w-4 h-4" /></button>
            </div>
            <div className="px-6 py-5 space-y-4">
              {/* Task summary */}
              <div className="bg-slate-50 rounded-xl p-4 space-y-1">
                <p className="text-xs font-semibold text-slate-600">{assignTarget.client_name}</p>
                <p className="text-xs text-slate-400">{assignTarget.service_type} · {assignTarget.status}</p>
                {assignTarget.technician_name && (
                  <p className="text-xs text-cyan-600">Currently: {assignTarget.technician_name}</p>
                )}
              </div>

              {/* Technician picker */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-2">Select technician</label>
                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-52 overflow-y-auto">
                  {employees.filter(e => e.status === "Active").map(emp => (
                    <label key={emp.id}
                      className={`flex items-center gap-3 px-4 py-3 cursor-pointer hover:bg-slate-50 transition-colors ${assignEmpId === emp.id ? "bg-cyan-50" : ""}`}>
                      <input type="radio" name="technician" value={emp.id}
                        checked={assignEmpId === emp.id}
                        onChange={() => setAssignEmpId(emp.id)}
                        className="accent-cyan-600" />
                      <div className="w-7 h-7 rounded-full bg-cyan-100 flex items-center justify-center text-[10px] font-bold text-cyan-700 shrink-0">
                        {emp.name.split(" ").map(n => n[0]).join("").slice(0, 2).toUpperCase()}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-slate-800 truncate">{emp.name}</p>
                        <p className="text-[11px] text-slate-400">{emp.department}</p>
                      </div>
                      {emp.designated_client_id === assignTarget.client_id && (
                        <span className="text-[10px] bg-purple-100 text-purple-700 px-1.5 py-0.5 rounded font-semibold shrink-0">Dedicated</span>
                      )}
                    </label>
                  ))}
                  {employees.filter(e => e.status === "Active").length === 0 && (
                    <p className="px-4 py-4 text-xs text-slate-400 text-center">No active employees in your team.</p>
                  )}
                </div>
              </div>

              {assignError && (
                <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{assignError}</p>
              )}
            </div>
            <div className="px-6 pb-5 flex gap-3">
              <button onClick={() => setAssignTarget(null)}
                className="flex-1 py-2.5 border border-slate-200 rounded-lg text-sm text-slate-600 hover:bg-slate-50">Cancel</button>
              <button onClick={submitAssign} disabled={assigning || !assignEmpId}
                className="flex-1 py-2.5 bg-cyan-600 text-white rounded-lg text-sm font-semibold hover:bg-cyan-700 disabled:opacity-60 transition-colors">
                {assigning ? "Assigning…" : "Confirm Assignment"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Create task modal ── */}
      {createOpen && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 shrink-0">
              <h3 className="font-bold text-slate-900">New Task</h3>
              <button onClick={() => setCreateOpen(false)} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"><X className="w-4 h-4" /></button>
            </div>
            <div className="overflow-y-auto flex-1 px-6 py-5 space-y-4">
              {/* Client */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Client <span className="text-red-500">*</span></label>
                <select value={createForm.client_id}
                  onChange={e => setCreateForm(f => ({ ...f, client_id: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-cyan-400 bg-white">
                  <option value="">— Select client —</option>
                  {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>

              {/* Link to contract (optional — shown only when client has active contracts) */}
              {managerContracts.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Link to contract <span className="text-slate-400 font-normal">(optional — auto-assigns technician)</span>
                  </label>
                  <select value={createForm.contract_id}
                    onChange={e => setCreateForm(f => ({ ...f, contract_id: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-cyan-400 bg-white">
                    <option value="">— No contract (manual task) —</option>
                    {managerContracts.map(c => (
                      <option key={c.id} value={c.id}>
                        {c.id}{c.service_scope ? ` · ${c.service_scope.slice(0, 40)}` : ""} [{c.computed_status}]
                      </option>
                    ))}
                  </select>
                  {createForm.contract_id && (
                    <p className="text-[11px] text-cyan-700 mt-1">
                      Technician will be auto-assigned from contract roster (lowest workload) unless you pick one below.
                    </p>
                  )}
                </div>
              )}

              {/* Service type */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Service Type <span className="text-red-500">*</span></label>
                <input value={createForm.service_type}
                  onChange={e => setCreateForm(f => ({ ...f, service_type: e.target.value }))}
                  placeholder="e.g. Electrical, Plumbing, Pool Maintenance…"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-cyan-400" />
              </div>

              {/* Assign technician (optional) */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Assign technician (optional)</label>
                <select value={createForm.technician_id}
                  onChange={e => setCreateForm(f => ({ ...f, technician_id: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-cyan-400 bg-white">
                  <option value="">— Unassigned (Pending) —</option>
                  {employees.filter(e => e.status === "Active").map(e => (
                    <option key={e.id} value={e.id}>{e.name} ({e.department})</option>
                  ))}
                </select>
              </div>

              {/* Dates */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Start date</label>
                  <input type="date" value={createForm.start_date}
                    onChange={e => setCreateForm(f => ({ ...f, start_date: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-cyan-400" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Due date</label>
                  <input type="date" value={createForm.completion_date}
                    onChange={e => setCreateForm(f => ({ ...f, completion_date: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-cyan-400" />
                </div>
              </div>

              {/* Notes */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Notes for technician</label>
                <textarea value={createForm.notes}
                  onChange={e => setCreateForm(f => ({ ...f, notes: e.target.value }))}
                  rows={3} placeholder="Specific instructions, access details, materials needed…"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-cyan-400" />
              </div>

              {createError && (
                <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{createError}</p>
              )}
            </div>
            <div className="px-6 pb-5 flex gap-3 shrink-0 border-t border-slate-100 pt-4">
              <button onClick={() => setCreateOpen(false)}
                className="flex-1 py-2.5 border border-slate-200 rounded-lg text-sm text-slate-600 hover:bg-slate-50">Cancel</button>
              <button onClick={submitCreate} disabled={creating}
                className="flex-1 py-2.5 bg-cyan-600 text-white rounded-lg text-sm font-semibold hover:bg-cyan-700 disabled:opacity-60 transition-colors">
                {creating ? "Creating…" : "Create Task"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
//  ATTENDANCE
// ══════════════════════════════════════════════════════════════════════════════
function AttendanceView() {
  const [records,    setRecords]    = useState<AttRecord[]>([]);
  const [loading,    setLoading]    = useState(true);
  const [error,      setError]      = useState<string | null>(null);
  const [date,       setDate]       = useState(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; });
  const [validating, setValidating] = useState<number | null>(null);

  const load = useCallback(async () => {
    try { setLoading(true); setError(null); setRecords(await managerPortalApi.attendance(date) as AttRecord[]); }
    catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
    finally { setLoading(false); }
  }, [date]);
  useEffect(() => { load(); }, [load]);

  async function validate(id: number) {
    setValidating(id);
    try { await managerPortalApi.validateAtt(id); await load(); }
    catch (e) { alert(e instanceof Error ? e.message : "Failed"); }
    finally { setValidating(null); }
  }

  if (loading) return <Spinner />;
  if (error)   return <ErrBox msg={error} onRetry={load} />;

  const safe = Array.isArray(records) ? records : [];
  const unvalidated = safe.filter(r => !r.is_validated).length;

  // Group sessions by employee for cleaner display
  const grouped = safe.reduce((acc, r) => {
    const key = r.employee_id;
    if (!acc[key]) acc[key] = { name: r.employee_name, dept: r.department, type: r.employee_type, status: r.status, sessions: [] };
    acc[key].sessions.push(r);
    return acc;
  }, {} as Record<string, { name: string; dept: string; type: string; status: string; sessions: AttRecord[] }>);

  function fmtSessionTime(ts: string | null) {
    if (!ts) return "—";
    try { return new Date(ts).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }); }
    catch { return "—"; }
  }

  function fmtMins(mins: number | null) {
    if (!mins || mins <= 0) return "—";
    const h = Math.floor(mins / 60), m = Math.round(mins % 60);
    return h > 0 ? `${h}h ${m}m` : `${m}m`;
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Attendance Validation</h1>
          <p className="text-slate-500 text-sm">{unvalidated} session{unvalidated !== 1 ? "s" : ""} awaiting validation</p>
        </div>
        <div className="flex gap-2">
          <input type="date" value={date} onChange={e => setDate(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-cyan-400" />
          <button onClick={load} className="flex items-center gap-2 text-xs px-3 py-2 border border-slate-200 rounded-lg text-slate-500 hover:text-cyan-600"><RefreshCw className="w-3.5 h-3.5" /></button>
        </div>
      </div>

      {safe.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 px-4 py-12 text-center text-slate-400 text-sm">
          No sessions recorded for this date.
        </div>
      ) : Object.entries(grouped).map(([empId, emp]) => (
        <div key={empId} className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          {/* Employee header */}
          <div className="flex items-center justify-between px-4 py-3 bg-slate-50 border-b border-slate-100">
            <div className="flex items-center gap-3">
              <div className="w-7 h-7 rounded-full bg-cyan-100 flex items-center justify-center text-cyan-700 font-bold text-xs">
                {emp.name.charAt(0)}
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-800">{emp.name}</p>
                <p className="text-[10px] text-slate-400">{emp.dept} · <span className={`font-medium ${emp.type === "designated" ? "text-purple-600" : "text-slate-500"}`}>{emp.type}</span></p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${badge(emp.status)}`}>{emp.status}</span>
              <span className="text-[10px] text-slate-400">{emp.sessions.length} session{emp.sessions.length !== 1 ? "s" : ""}</span>
            </div>
          </div>
          {/* Sessions table */}
          <table className="w-full text-xs">
            <thead><tr className="border-b border-slate-50">
              {["#","Check-In","Check-Out","Duration","Source","Validated by","Action"].map(h =>
                <th key={h} className="text-left px-4 py-2 text-slate-400 font-medium whitespace-nowrap">{h}</th>
              )}
            </tr></thead>
            <tbody>
              {emp.sessions.map((s, i) => (
                <tr key={s.session_id} className={`border-t border-slate-50 hover:bg-slate-50 transition-colors ${s.is_validated ? "opacity-60" : ""}`}>
                  <td className="px-4 py-3 text-slate-400 font-mono">{i + 1}</td>
                  <td className="px-4 py-3 font-semibold text-slate-700">{fmtSessionTime(s.check_in)}</td>
                  <td className="px-4 py-3 text-slate-600">{s.check_out ? fmtSessionTime(s.check_out) : <span className="text-emerald-500 font-semibold animate-pulse">Active</span>}</td>
                  <td className="px-4 py-3 text-slate-600">{fmtMins(s.duration_minutes)}</td>
                  <td className="px-4 py-3"><span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 font-medium">{s.source}</span></td>
                  <td className="px-4 py-3 text-slate-400">{s.is_validated ? s.validated_by_name || "—" : "—"}</td>
                  <td className="px-4 py-3">
                    {s.is_validated
                      ? <span className="text-[10px] text-emerald-600 font-semibold flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> Validated</span>
                      : <button onClick={() => validate(s.session_id)} disabled={validating === s.session_id}
                          className="text-[10px] font-semibold px-2.5 py-1 rounded-lg bg-cyan-600 text-white hover:bg-cyan-700 disabled:opacity-50 transition-colors">
                          {validating === s.session_id ? "…" : "Validate"}
                        </button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
//  PAYROLL
// ══════════════════════════════════════════════════════════════════════════════
function Payroll() {
  const [records,   setRecords]   = useState<SalaryRec[]>([]);
  const [loading,   setLoading]   = useState(true);
  const [error,     setError]     = useState<string | null>(null);
  const [month,     setMonth]     = useState(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`; });
  const [approving, setApproving] = useState<number | null>(null);

  const load = useCallback(async () => {
    try { setLoading(true); setError(null); setRecords(await managerPortalApi.salary(month) as SalaryRec[]); }
    catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
    finally { setLoading(false); }
  }, [month]);
  useEffect(() => { load(); }, [load]);

  async function approve(id: number) {
    setApproving(id);
    try { await managerPortalApi.approveSalary(id); await load(); }
    catch (e) { alert(e instanceof Error ? e.message : "Failed"); }
    finally { setApproving(null); }
  }

  if (loading) return <Spinner />;
  if (error)   return <ErrBox msg={error} onRetry={load} />;

  const safe     = Array.isArray(records) ? records : [];
  // Only count records that have a real salary and are pending approval
  const pending  = safe.filter(r => r.has_salary && !r.manager_approved).length;
  const totalNet = safe.reduce((s, r) => s + (r.has_salary ? parseFloat(String(r.net || 0)) : 0), 0);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Payroll Approval</h1>
          <p className="text-slate-500 text-sm">{pending} pending approval · Total: {Rs(totalNet)}</p>
        </div>
        <input type="month" value={month} onChange={e => setMonth(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-cyan-400" />
      </div>
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50">
              <tr>{["Employee","Dept","Month","Basic","Net","Hours Worked","Eligibility","Overtime","Status","Approved","Action"].map(h =>
                <th key={h} className="text-left px-4 py-3 text-slate-400 font-medium whitespace-nowrap">{h}</th>
              )}</tr>
            </thead>
            <tbody>
              {safe.length === 0
                ? <tr><td colSpan={11} className="px-4 py-10 text-center text-slate-400">No employees found.</td></tr>
                : safe.map((r, idx) => {
                  const hoursWorked   = typeof r.hours_worked   === "number" ? r.hours_worked   : 0;
                  const overtimeHours = typeof r.overtime_hours === "number" ? r.overtime_hours : 0;
                  const isEligible    = r.eligible === true;
                  const hasSalary     = r.has_salary === true;
                  // Approve only allowed when: salary exists + eligible + not yet approved
                  const canApprove    = hasSalary && isEligible && !r.manager_approved;

                  // Tooltip explains why Approve is disabled
                  let approveTitle: string | undefined;
                  if (!hasSalary)   approveTitle = "No salary record generated for this month";
                  else if (!isEligible) approveTitle = `Worked ${hoursWorked.toFixed(1)} hrs — requires 160 hrs`;

                  // Row key: prefer salary id, fall back to employee_id (no salary rows have no id)
                  const rowKey = r.id != null ? `sal-${r.id}` : `emp-${r.employee_id}`;

                  return (
                    <tr key={rowKey} className={`border-t border-slate-50 hover:bg-slate-50 ${r.manager_approved ? "opacity-70" : ""}`}>
                      <td className="px-4 py-3 font-medium text-slate-800 whitespace-nowrap">{r.employee_name}</td>
                      <td className="px-4 py-3 text-slate-500">{r.department}</td>
                      <td className="px-4 py-3 text-slate-500">{r.month}</td>
                      <td className="px-4 py-3 text-slate-600">{hasSalary ? Rs(r.basic) : <span className="text-slate-300">—</span>}</td>
                      <td className="px-4 py-3 font-semibold text-slate-800">{hasSalary ? Rs(r.net) : <span className="text-slate-300 font-normal">—</span>}</td>
                      <td className="px-4 py-3 text-slate-600">
                        {hoursWorked === 0
                          ? <span className="text-slate-400">No data</span>
                          : <>{hoursWorked.toFixed(1)} hrs</>}
                        {hoursWorked > 0 && !isEligible &&
                          <div className="text-[10px] text-red-400 mt-0.5">Need 160 hrs</div>}
                      </td>
                      <td className="px-4 py-3">
                        {isEligible
                          ? <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">Eligible</span>
                          : <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-red-100 text-red-600">Not Eligible</span>}
                      </td>
                      <td className="px-4 py-3 text-slate-600">{overtimeHours > 0 ? `${overtimeHours.toFixed(1)} hrs` : "—"}</td>
                      <td className="px-4 py-3">
                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                          r.status === "Paid"          ? "bg-emerald-100 text-emerald-700" :
                          r.status === "Not Generated" ? "bg-slate-100 text-slate-500"    :
                                                         "bg-yellow-100 text-yellow-700"
                        }`}>{r.status}</span>
                      </td>
                      <td className="px-4 py-3">
                        {r.manager_approved
                          ? <span className="text-[10px] text-emerald-600 font-semibold flex items-center gap-1"><CheckCircle2 className="w-3 h-3" />{r.approved_by_name || "Yes"}</span>
                          : <span className="text-[10px] text-slate-400">{hasSalary ? "Pending" : "—"}</span>}
                      </td>
                      <td className="px-4 py-3">
                        {!r.manager_approved && (
                          <button
                            onClick={() => { if (canApprove && r.id != null) approve(r.id); }}
                            disabled={approving === r.id || !canApprove}
                            title={approveTitle}
                            className={`text-[10px] font-semibold px-2.5 py-1 rounded-lg text-white transition-colors ${
                              canApprove ? "bg-cyan-600 hover:bg-cyan-700 disabled:opacity-50" : "bg-slate-300 cursor-not-allowed"
                            }`}>
                            {approving === r.id ? "…" : "Approve"}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
//  SERVICE REQUESTS
// ══════════════════════════════════════════════════════════════════════════════
function ServiceRequests() {
  const [requests, setRequests] = useState<ServiceReq[]>([]);
  const [loading,  setLoading]  = useState(true);
  const [error,    setError]    = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setLoading(true); setError(null); setRequests(await managerPortalApi.serviceRequests() as ServiceReq[]); }
    catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (loading) return <Spinner />;
  if (error)   return <ErrBox msg={error} onRetry={load} />;

  const safe = Array.isArray(requests) ? requests : [];

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div><h1 className="text-xl font-bold text-slate-900">Service Requests</h1><p className="text-slate-500 text-sm">Across all your assigned sites</p></div>
        <button onClick={load} className="flex items-center gap-2 text-xs px-3 py-2 border border-slate-200 rounded-lg text-slate-500 hover:text-cyan-600"><RefreshCw className="w-3.5 h-3.5" /> Refresh</button>
      </div>
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50"><tr>{["ID","Client","Service Type","Priority","Status","Date","Source"].map(h => <th key={h} className="text-left px-4 py-3 text-slate-400 font-medium whitespace-nowrap">{h}</th>)}</tr></thead>
            <tbody>
              {safe.length === 0
                ? <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400">No service requests found.</td></tr>
                : safe.map(r => (
                  <tr key={r.id} className="border-t border-slate-50 hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono text-slate-600 whitespace-nowrap">{r.id}</td>
                    <td className="px-4 py-3 text-slate-700 whitespace-nowrap">{r.client_name || r.client_id}</td>
                    <td className="px-4 py-3 text-slate-600">{r.service_type}</td>
                    <td className="px-4 py-3"><span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${r.priority === "High" ? "bg-red-100 text-red-700" : r.priority === "Medium" ? "bg-yellow-100 text-yellow-700" : "bg-slate-100 text-slate-500"}`}>{r.priority}</span></td>
                    <td className="px-4 py-3"><span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${badge(r.status)}`}>{r.status}</span></td>
                    <td className="px-4 py-3 text-slate-400">{new Date(r.requested_date).toLocaleDateString("en-GB", { day: "2-digit", month: "short" })}</td>
                    <td className="px-4 py-3">{r.submitted_by_client && <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-purple-100 text-purple-700">Client</span>}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
//  ROOT
// ══════════════════════════════════════════════════════════════════════════════
export function ManagerPortal() {
  const { user, logout } = useAuth();
  const navigate          = useNavigate();
  const [page,        setPage]        = useState("overview");
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    if (!user || user.role !== "manager") navigate("/login", { replace: true });
  }, [user]);

  function doLogout() { logout(); navigate("/login", { replace: true }); }

  const PageContent = () => {
    switch (page) {
      case "overview":   return <Overview user={user!} />;
      case "employees":  return <MyTeam />;
      case "tasks":      return <Tasks />;
      case "attendance": return <AttendanceView />;
      case "salary":     return <Payroll />;
      case "requests":   return <ServiceRequests />;
      default:           return null;
    }
  };

  return (
    <div className="min-h-screen flex bg-slate-100" style={{ fontFamily: "'DM Sans', 'Segoe UI', sans-serif" }}>
      <aside className={`fixed inset-y-0 left-0 z-40 w-60 bg-[#0a1628] text-white flex flex-col transition-transform duration-300 ${sidebarOpen ? "translate-x-0" : "-translate-x-full"} lg:relative lg:translate-x-0 lg:shrink-0`}>
        <div className="flex items-center gap-2.5 px-5 py-5 border-b border-white/10">
          <div className="w-8 h-8 rounded-lg bg-cyan-500 flex items-center justify-center shrink-0"><Shield className="w-4 h-4 text-white" /></div>
          <div><p className="font-bold text-sm text-white">FaciliPro</p><p className="text-[10px] text-cyan-400 uppercase tracking-widest">Manager</p></div>
        </div>
        <nav className="flex-1 px-3 py-4 space-y-1">
          {NAV.map(item => (
            <button key={item.id} onClick={() => { setPage(item.id); setSidebarOpen(false); }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all ${page === item.id ? "bg-cyan-600/20 text-cyan-300 border border-cyan-500/30" : "text-slate-400 hover:text-white hover:bg-white/5"}`}>
              <item.icon className="w-4 h-4" />
              {item.label}
            </button>
          ))}
        </nav>
        <div className="px-3 py-4 border-t border-white/10">
          <div className="flex items-center gap-2.5 px-3 mb-3">
            <div className="w-8 h-8 rounded-full bg-cyan-700 flex items-center justify-center text-xs font-bold text-white">{user?.initials}</div>
            <div className="min-w-0"><p className="text-sm font-medium text-white truncate">{user?.name}</p><p className="text-[10px] text-slate-400 truncate">{user?.email}</p></div>
          </div>
          <button onClick={doLogout} className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-sm text-slate-400 hover:text-white hover:bg-white/5 transition-all">
            <LogOut className="w-4 h-4" /> Sign out
          </button>
        </div>
      </aside>

      {sidebarOpen && <div className="fixed inset-0 bg-black/50 z-30 lg:hidden" onClick={() => setSidebarOpen(false)} />}

      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-white border-b border-slate-200 px-5 py-3 flex items-center gap-3 sticky top-0 z-20">
          <button className="lg:hidden p-2 rounded-lg hover:bg-slate-100" onClick={() => setSidebarOpen(!sidebarOpen)}>
            {sidebarOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
          <div className="flex-1">
            <p className="text-sm font-semibold text-slate-800">{NAV.find(n => n.id === page)?.label ?? "Manager Portal"}</p>
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <div className="w-2 h-2 rounded-full bg-cyan-500 animate-pulse" />
            Site Manager
          </div>
        </header>
        <main className="flex-1 p-5 overflow-auto max-w-5xl mx-auto w-full"><PageContent /></main>
      </div>
    </div>
  );
}
