/**
 * FaciliPro API Service Layer
 * FIXES:
 *  - request() now unwraps { success, data, ... } envelope safely
 *  - All list responses default to { data: [], total: 0 } on null/undefined
 *  - Safe fallback for any API that returns null/undefined
 */

const BASE_URL = import.meta.env.VITE_API_URL || "http://localhost:5000/api";

// ─── Token helpers ─────────────────────────────────────────────────────────
const TOKEN_KEY = "facilipro_token";

export const setToken   = (token: string) => localStorage.setItem(TOKEN_KEY, token);
export const getToken   = ()               => localStorage.getItem(TOKEN_KEY);
export const clearToken = ()               => localStorage.removeItem(TOKEN_KEY);

// ─── Fetch wrapper ─────────────────────────────────────────────────────────
async function request<T = unknown>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const res  = await fetch(`${BASE_URL}${path}`, { ...options, headers });

  // 401 = token invalid/expired → clear session and redirect to login
  if (res.status === 401) {
    clearToken();
    window.location.href = "/login";
    throw new Error("Session expired. Please log in again.");
  }

  // 403 = authenticated but not authorised (role/permission issue).
  // Do NOT clear the token or redirect — surface the error to the caller only.
  if (res.status === 403) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody?.error || errBody?.message || "Access denied. You do not have permission to perform this action.");
  }

  const raw = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(raw?.error || raw?.message || `Request failed (${res.status})`);

  // Unwrap { success, data, ... } envelope if present; otherwise return raw
  if (raw && typeof raw === "object" && "success" in raw && "data" in raw) {
    // For list responses: keep pagination meta on the same level, nest rows under .data
    if (raw.total !== undefined || raw.page !== undefined) {
      return {
        ...raw,
        data: Array.isArray(raw.data) ? raw.data : [],
      } as T;
    }
    return (raw.data ?? raw) as T;
  }

  return raw as T;
}

// Convenience verbs
const get   = <T>(path: string)                 => request<T>(path, { method: "GET" });
const post  = <T>(path: string, body: unknown)  => request<T>(path, { method: "POST",  body: JSON.stringify(body) });
const put   = <T>(path: string, body: unknown)  => request<T>(path, { method: "PUT",   body: JSON.stringify(body) });
const patch = <T>(path: string, body?: unknown) => request<T>(path, { method: "PATCH", body: JSON.stringify(body) });
const del   = <T>(path: string)                 => request<T>(path, { method: "DELETE" });

// ─── Auth ──────────────────────────────────────────────────────────────────
export interface LoginPayload { email: string; password: string; role?: string }
export interface AuthUser { id: number; name: string; email: string; role: string }
export interface LoginResponse { token: string; user: AuthUser }

export const authApi = {
  login:          (data: LoginPayload) => post<LoginResponse>("/auth/login", data),
  me:             ()                   => get<AuthUser>("/auth/me"),
  changePassword: (data: { currentPassword: string; newPassword: string }) =>
                    post("/auth/change-password", data),
};

// ─── Dashboard ─────────────────────────────────────────────────────────────
export const dashboardApi = {
  summary:         () => get("/dashboard/summary"),
  recentRequests:  () => get<unknown[]>("/dashboard/recent-requests").then(d => Array.isArray(d) ? d : []),
  inventoryAlerts: () => get<unknown[]>("/dashboard/inventory-alerts").then(d => Array.isArray(d) ? d : []),
};

// ─── Employees ─────────────────────────────────────────────────────────────
export interface Employee {
  id: string; name: string; email?: string; phone?: string;
  department: string; role: string; joined_date?: string;
  status: "Active" | "Inactive" | "On Leave";
}

export const employeesApi = {
  list: (params?: Record<string, string>) => {
    const qs = params ? "?" + new URLSearchParams(params).toString() : "";
    return get<{ data: Employee[]; total: number }>(`/employees${qs}`)
      .then(r => ({ data: Array.isArray(r?.data) ? r.data : [], total: r?.total ?? 0 }));
  },
  stats:  ()             => get("/employees/stats"),
  get:    (id: string)   => get<Employee>(`/employees/${id}`),
  create: (data: Partial<Employee>) => post<Employee>("/employees", data),
  update: (id: string, data: Partial<Employee>) => put<Employee>(`/employees/${id}`, data),
  delete: (id: string)   => del(`/employees/${id}`),
};

// ─── Attendance ────────────────────────────────────────────────────────────
export interface AttendanceRecord {
  id: number; employee_id: string; employee_name: string;
  department: string; date: string; check_in?: string;
  check_out?: string; status: string;
}

export const attendanceApi = {
  list: (params?: Record<string, string>) => {
    const qs = params ? "?" + new URLSearchParams(params).toString() : "";
    return get<{ data: AttendanceRecord[]; total: number }>(`/attendance${qs}`)
      .then(r => ({ data: Array.isArray(r?.data) ? r.data : [], total: r?.total ?? 0 }));
  },
  stats:  (date?: string) => get(`/attendance/stats${date ? "?date=" + date : ""}`),
  create: (data: Partial<AttendanceRecord>) => post<AttendanceRecord>("/attendance", data),
  update: (id: number, data: Partial<AttendanceRecord>) =>
            put<AttendanceRecord>(`/attendance/${id}`, data),
};

// ─── Clients ───────────────────────────────────────────────────────────────
export interface Client {
  id: string; name: string; contact_person?: string; email?: string;
  phone?: string; location?: string; services?: string[];
  contract_type?: string; contract_start?: string; contract_end?: string;
  status: "Active" | "Inactive" | "Pending";
}

export const clientsApi = {
  list: (params?: Record<string, string>) => {
    const qs = params ? "?" + new URLSearchParams(params).toString() : "";
    return get<{ data: Client[]; total: number }>(`/clients${qs}`)
      .then(r => ({ data: Array.isArray(r?.data) ? r.data : [], total: r?.total ?? 0 }));
  },
  stats:  ()             => get("/clients/stats"),
  get:    (id: string)   => get<Client>(`/clients/${id}`),
  create: (data: Partial<Client>) => post<Client>("/clients", data),
  update: (id: string, data: Partial<Client>) => put<Client>(`/clients/${id}`, data),
  delete: (id: string)   => del(`/clients/${id}`),
};

// ─── Service Requests ──────────────────────────────────────────────────────
export interface ServiceRequest {
  id: string; client_id: string; client_name?: string;
  service_type: string; description?: string;
  priority: "High" | "Medium" | "Low"; status: string;
  requested_date: string; technician_name?: string;
  outcome?: "Success" | "Failure" | null;
}

export const serviceRequestsApi = {
  list: (params?: Record<string, string>) => {
    const qs = params ? "?" + new URLSearchParams(params).toString() : "";
    return get<{ data: ServiceRequest[]; total: number }>(`/service-requests${qs}`)
      .then(r => ({ data: Array.isArray(r?.data) ? r.data : [], total: r?.total ?? 0 }));
  },
  stats:  ()             => get("/service-requests/stats"),
  get:    (id: string)   => get<ServiceRequest>(`/service-requests/${id}`),
  create: (data: Partial<ServiceRequest>) => post<ServiceRequest>("/service-requests", data),
  update: (id: string, data: Partial<ServiceRequest>) =>
            put<ServiceRequest>(`/service-requests/${id}`, data),
  delete: (id: string)   => del(`/service-requests/${id}`),
};

// ─── Tasks ─────────────────────────────────────────────────────────────────
export type TaskSource = "contract" | "service_request" | "manual";

export interface Task {
  id: string;
  request_id?: string;
  service_request_id?: string;
  contract_id?: string;
  technician_id?: string;
  client_id: string;
  client_name?: string;
  technician_name?: string;
  contract_ref?: string;
  contract_name?: string;
  service_request_ref?: string;
  service_type: string;
  start_date?: string;
  completion_date?: string;
  status: "Pending" | "Assigned" | "In Progress" | "Completed";
  source: TaskSource;
  outcome?: "Success" | "Failure" | null;
  progress: number;
  notes?: string;
  assigned_by?: string | null;
  updated_by?: string | null;
  updated_at?: string;
  created_at?: string;
}

export const tasksApi = {
  list: (params?: Record<string, string>) => {
    const qs = params ? "?" + new URLSearchParams(params).toString() : "";
    return get<{ data: Task[]; total: number; page: number; limit: number; pages: number }>(`/tasks${qs}`)
      .then(r => ({
        data:  Array.isArray(r?.data) ? r.data : [],
        total: r?.total ?? 0,
        page:  r?.page  ?? 1,
        limit: r?.limit ?? 50,
        pages: r?.pages ?? 0,
      }));
  },
  stats:        ()                                => get("/tasks/stats"),
  get:          (id: string)                      => get<Task>(`/tasks/${id}`),
  create:       (data: Partial<Task>)             => post<Task>("/tasks", data),
  update:       (id: string, data: Partial<Task>) => put<Task>(`/tasks/${id}`, data),
  delete:       (id: string)                      => del(`/tasks/${id}`),
  gateTimeline: (id: string)                      => get(`/tasks/${id}/gate-timeline`),
  byContract:   (contractId: string)              =>
    get<{ data: Task[] }>(`/tasks?contract_id=${encodeURIComponent(contractId)}&limit=200`)
      .then(r => ({ data: Array.isArray(r?.data) ? r.data : [] })),
  bySource:     (source: TaskSource)              =>
    get<{ data: Task[] }>(`/tasks?source=${source}&limit=200`)
      .then(r => ({ data: Array.isArray(r?.data) ? r.data : [] })),
};

// ─── Contracts ─────────────────────────────────────────────────────────────
export interface ContractTechnician {
  id: string;
  name: string;
  department: string;
}

export interface Contract {
  id: string;
  client_id: string;
  client_name?: string;
  start_date: string;
  end_date: string;
  service_scope?: string;
  technicians: ContractTechnician[];
  technician_count?: number;
  task_count?: number;
  sla_terms?: string;
  status: "active" | "expired";
  computed_status: "Active" | "Expired" | "Upcoming" | string;
  created_at?: string;
  updated_at?: string;
}

export const contractsApi = {
  list: (params?: Record<string, string>) => {
    const qs = params ? "?" + new URLSearchParams(params).toString() : "";
    return get<{ data: Contract[]; total: number; page: number; limit: number; pages: number }>(`/contracts${qs}`)
      .then(r => ({
        data:  Array.isArray(r?.data) ? r.data : [],
        total: r?.total ?? 0,
        page:  r?.page  ?? 1,
        limit: r?.limit ?? 50,
        pages: r?.pages ?? 0,
      }));
  },
  get:    (id: string)                                                => get<Contract>(`/contracts/${id}`),
  create: (data: Partial<Contract> & { technician_ids?: string[] })  => post<Contract>("/contracts", data),
  update: (id: string, data: Partial<Contract> & { technician_ids?: string[] }) =>
            put<Contract>(`/contracts/${id}`, data),
  delete: (id: string)                                               => del(`/contracts/${id}`),
  linkedTasks: (id: string) =>
    get<{ data: Task[] }>(`/contracts/${id}/tasks`)
      .then(r => ({ data: Array.isArray(r?.data) ? r.data : [] })),
  addTechnician:    (contractId: string, technicianId: string)       =>
    post<Contract>(`/contracts/${contractId}/technicians`, { technician_id: technicianId }),
  removeTechnician: (contractId: string, technicianId: string)       =>
    del<Contract>(`/contracts/${contractId}/technicians/${technicianId}`),
  listRequests: (status?: string) => {
    const qs = status ? `?status=${encodeURIComponent(status)}` : "";
    return get<{ success: boolean; data: ContractRequest[] }>(`/contracts/requests${qs}`)
      .then(r => Array.isArray(r?.data) ? r.data : []);
  },
  reviewRequest: (id: number, action: "approve" | "reject", review_notes?: string) =>
    post<{ success: boolean; data: ContractRequest }>(`/contracts/requests/${id}/review`, { action, review_notes }),
};

export interface ContractRequest {
  id: number;
  client_id: string;
  client_name: string;
  client_email: string;
  services: string[];
  message: string | null;
  status: "Pending" | "Approved" | "Rejected";
  reviewed_by: number | null;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  review_notes: string | null;
  created_at: string;
}

// ─── Inventory ─────────────────────────────────────────────────────────────
export interface InventoryItem {
  id: string; name: string; category: string;
  quantity: number; min_quantity: number;
  supplier?: string; unit: string; last_updated: string;
  status?: string;
}

export const inventoryApi = {
  list: (params?: Record<string, string>) => {
    const qs = params ? "?" + new URLSearchParams(params).toString() : "";
    return get<{ data: InventoryItem[]; total: number }>(`/inventory${qs}`)
      .then(r => ({ data: Array.isArray(r?.data) ? r.data : [], total: r?.total ?? 0 }));
  },
  stats:  ()             => get("/inventory/stats"),
  get:    (id: string)   => get<InventoryItem>(`/inventory/${id}`),
  create: (data: Partial<InventoryItem>) => post<InventoryItem>("/inventory", data),
  update: (id: string, data: Partial<InventoryItem>) => put<InventoryItem>(`/inventory/${id}`, data),
  delete: (id: string)   => del(`/inventory/${id}`),
  adjust: (id: string, delta: number) => patch<InventoryItem>(`/inventory/${id}`, { delta }),
};

// ─── Invoices ──────────────────────────────────────────────────────────────
export interface Invoice {
  id: string; client_id: string; client_name?: string;
  amount: number; tax?: number; discount?: number; total?: number;
  status: "Draft" | "Sent" | "Paid" | "Overdue" | "Cancelled";
  issue_date: string; due_date?: string; paid_date?: string;
  service_description?: string;
}

export const invoicesApi = {
  list: (params?: Record<string, string>) => {
    const qs = params ? "?" + new URLSearchParams(params).toString() : "";
    return get<{ data: Invoice[]; total: number }>(`/invoices${qs}`)
      .then(r => ({ data: Array.isArray(r?.data) ? r.data : [], total: r?.total ?? 0 }));
  },
  stats:   ()             => get("/invoices/stats"),
  get:     (id: string)   => get<Invoice>(`/invoices/${id}`),
  create:  (data: Partial<Invoice>) => post<Invoice>("/invoices", data),
  update:  (id: string, data: Partial<Invoice>) => put<Invoice>(`/invoices/${id}`, data),
  delete:  (id: string)   => del(`/invoices/${id}`),
  markPaid:(id: string)   => patch<Invoice>(`/invoices/${id}/mark-paid`),
};

// ─── Salary ────────────────────────────────────────────────────────────────
export interface SalaryRecord {
  id: number; employee_id: string; employee_name?: string;
  month: string; basic_salary: number; allowances?: number;
  deductions?: number; net_salary?: number;
  status: "Pending" | "Processed" | "Paid";
}

export const salaryApi = {
  list: (params?: Record<string, string>) => {
    const qs = params ? "?" + new URLSearchParams(params).toString() : "";
    return get<{ data: SalaryRecord[]; total: number }>(`/salary${qs}`)
      .then(r => ({ data: Array.isArray(r?.data) ? r.data : [], total: r?.total ?? 0 }));
  },
  stats:    (month?: string) => get(`/salary/stats${month ? "?month=" + encodeURIComponent(month) : ""}`),
  get:      (empId: string, month: string) =>
              get<SalaryRecord>(`/salary/${empId}/${encodeURIComponent(month)}`),
  create:   (data: Partial<SalaryRecord>) => post<SalaryRecord>("/salary", data),
  update:   (id: number, data: Partial<SalaryRecord>) => put<SalaryRecord>(`/salary/${id}`, data),
  markPaid: (id: number) => patch<SalaryRecord>(`/salary/${id}/mark-paid`),
};

// ─── Offer Letters ─────────────────────────────────────────────────────────
export interface OfferLetter {
  id: string; candidate_name: string; position: string;
  department?: string; salary_offered?: number;
  joining_date?: string; issued_date?: string;
  status: "Drafted" | "Sent" | "Accepted" | "Rejected" | "Expired";
  valid_till?: string; issued_by_name?: string;
  notes?: string;
}

export const offerLettersApi = {
  list: (params?: Record<string, string>) => {
    const qs = params ? "?" + new URLSearchParams(params).toString() : "";
    return get<{ data: OfferLetter[]; total: number }>(`/offer-letters${qs}`)
      .then(r => ({ data: Array.isArray(r?.data) ? r.data : [], total: r?.total ?? 0 }));
  },
  stats:  ()             => get("/offer-letters/stats"),
  get:    (id: string)   => get<OfferLetter>(`/offer-letters/${id}`),
  create: (data: Partial<OfferLetter>) => post<OfferLetter>("/offer-letters", data),
  update: (id: string, data: Partial<OfferLetter>) => put<OfferLetter>(`/offer-letters/${id}`, data),
  delete: (id: string)   => del(`/offer-letters/${id}`),
};

// ─── Support Contacts ──────────────────────────────────────────────────────
export interface SupportContact {
  id: number; name: string; role?: string; department?: string;
  phone: string; email?: string; availability?: string; is_active: boolean;
}

export const supportContactsApi = {
  list: (params?: Record<string, string>) => {
    const qs = params ? "?" + new URLSearchParams(params).toString() : "";
    return get<SupportContact[]>(`/support-contacts${qs}`)
      .then(r => (Array.isArray(r) ? r : []));
  },
  create: (data: Partial<SupportContact>) => post<SupportContact>("/support-contacts", data),
  update: (id: number, data: Partial<SupportContact>) =>
            put<SupportContact>(`/support-contacts/${id}`, data),
  delete: (id: number) => del(`/support-contacts/${id}`),
};

// ─── Contact Enquiries ─────────────────────────────────────────────────────
export const contactApi = {
  submit: (data: { name: string; phone?: string; email: string; service?: string; message: string }) =>
    post("/contact", data),
  list: (params?: Record<string, string>) => {
    const qs = params ? "?" + new URLSearchParams(params).toString() : "";
    return get(`/contact${qs}`);
  },
  updateStatus: (id: number, status: string) =>
    patch(`/contact/${id}/status`, { status }),
};

// ─── Settings ───────────────────────────────────────────────────────────────
export interface AppSettings {
  departments: string[];
  service_types: string[];
  contract_types: string[];
  inventory_categories: string[];
  building_types: string[];
  employee_roles: string[];
  priorities: string[];
  attendance_statuses: string[];
  task_statuses: string[];
  client_statuses: string[];
  employee_statuses: string[];
}

export const settingsApi = {
  get:    ()                                        => get<AppSettings>("/settings"),
  update: (key: keyof AppSettings, value: string[]) =>
            put<AppSettings>("/settings", { key, value }),
};

// ─── Manager Portal ─────────────────────────────────────────────────────────
// Scoped to the logged-in manager's assigned clients and employees.

export interface ManagerOverview {
  clients: unknown[];
  employees: unknown[];
  pendingAttendance: number;
  pendingSalaries: number;
  recentRequests: unknown[];
}

export const managerPortalApi = {
  overview:        ()                                      => get<ManagerOverview>("/manager/overview"),
  employees:       ()                                      => get<unknown[]>("/manager/employees"),
  clients:         ()                                      => get<unknown[]>("/manager/clients"),
  tasks:           ()                                      => get<unknown[]>("/manager/tasks"),
  attendance:      (date: string)                          => get<unknown[]>(`/manager/attendance?date=${encodeURIComponent(date)}`),
  validateAtt:     (id: number)                            => post<unknown>(`/manager/attendance/session/${id}/validate`, {}),
  salary:          (month: string)                         => get<unknown[]>(`/manager/salary?month=${encodeURIComponent(month)}`),
  approveSalary:   (id: number)                            => post<unknown>(`/manager/salary/${id}/approve`, {}),
  contracts:       (clientId?: string)                    => {
    const qs = clientId ? `?client_id=${encodeURIComponent(clientId)}` : "";
    return get<unknown[]>(`/manager/contracts${qs}`);
  },
  serviceRequests: ()                                      => get<unknown[]>("/manager/service-requests"),
  assignTask:      (id: string, body: object)              => post<unknown>(`/manager/tasks/${id}/assign`, body),
  createTask:      (body: object)                          => post<unknown>("/manager/tasks", body),
};

// ─── Client Portal ──────────────────────────────────────────────────────────
// Scoped to the logged-in client's site and data.

export const clientPortalApi = {
  me:               ()                                     => get<unknown>("/client/me"),
  overview:         ()                                     => get<unknown>("/client/overview"),
  contracts:        ()                                     => get<unknown[]>("/client/contracts"),
  contractRequests: ()                                     => get<unknown[]>("/client/contract-requests"),
  createContractRequest: (body: object)                   => post<unknown>("/client/contract-requests", body),
  serviceRequests:  ()                                     => get<unknown[]>("/client/service-requests"),
  createServiceRequest: (body: object)                    => post<unknown>("/client/service-requests", body),
  submitFeedback:   (id: string, body: object)             => post<unknown>(`/client/service-requests/${id}/feedback`, body),
  invoices:         ()                                     => get<unknown[]>("/client/invoices"),
  employees:        ()                                     => get<unknown[]>("/client/employees"),
};

// ─── Employee Portal ─────────────────────────────────────────────────────────
// Extends employeeSelfApi with portal-specific endpoints (check-in/out, contracts).

export interface EmpPortalTodayRecord {
  id: number; date: string; check_in: string | null;
  check_out: string | null; status: string; notes: string | null;
}
export interface EmpPortalAttSession {
  id: number; check_in: string; check_out: string | null; duration_minutes: number | null;
}

export const employeePortalApi = {
  me:              ()                                      => get<unknown>("/employee/me"),
  attendance:      (p?: Record<string, string>)            => {
    const qs = p ? "?" + new URLSearchParams(p).toString() : "";
    return get<unknown>(`/employee/attendance${qs}`);
  },
  attendanceToday: ()                                      => get<EmpPortalTodayRecord | null>("/employee/attendance/today"),
  checkIn:         (body: { latitude?: number; longitude?: number }) =>
    post<unknown>("/employee/attendance/checkin", body),
  checkOut:        (body: { latitude?: number; longitude?: number }) =>
    post<unknown>("/employee/attendance/checkout", body),
  workOrders:      (p?: Record<string, string>)            => {
    const qs = p ? "?" + new URLSearchParams(p).toString() : "";
    return get<unknown>(`/employee/tasks${qs}`);
  },
  updateProgress:  (id: string, body: object)              => patch<unknown>(`/employee/tasks/${id}/progress`, body),
  salary:          (p?: Record<string, string>)            => {
    const qs = p ? "?" + new URLSearchParams(p).toString() : "";
    return get<unknown>(`/employee/salary${qs}`);
  },
  salaryMonth:     (month: string)                         => get<unknown>(`/employee/salary/${encodeURIComponent(month)}`),
  support:         ()                                      => get<unknown[]>("/employee/support-contacts"),
  contracts:       ()                                      => get<unknown[]>("/employee/contracts"),
};

// ─── Reports ─────────────────────────────────────────────────────────────────

export const reportsApi = {
  employees:       (params: URLSearchParams) => get<unknown[]>(`/employees?${params}`).then(d => Array.isArray(d) ? d : (d as any)?.data ?? []),
  serviceRequests: (params: URLSearchParams) => get<unknown[]>(`/service-requests?${params}`).then(d => Array.isArray(d) ? d : (d as any)?.data ?? []),
  attendance:      (params: URLSearchParams) => get<unknown[]>(`/attendance?${params}`).then(d => Array.isArray(d) ? d : (d as any)?.data ?? []),
  salary:          (params: URLSearchParams) => get<unknown[]>(`/salary?${params}`).then(d => Array.isArray(d) ? d : (d as any)?.data ?? []),
};

// ─── Attendance (monthly summary) ────────────────────────────────────────────
// Extends attendanceApi with the monthly-summary endpoint.

export const attendanceMonthlySummaryApi = {
  fetch: (month: string) => {
    const params = new URLSearchParams({ month });
    return get<{ data: unknown[] }>(`/attendance/monthly-summary?${params}`)
      .then(r => (r as any)?.data ?? []);
  },
};
