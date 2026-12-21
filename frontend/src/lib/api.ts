/**
 * Lớp gọi API chung của CareFlow: tự gắn JWT (Authorization: Bearer <token>),
 * lưu phiên đăng nhập trong localStorage (khoá careflow_auth) và xử lý 401.
 */

export const AUTH_STORAGE_KEY = 'careflow_auth';

export type RoleName = 'ADMIN' | 'COORDINATOR' | 'MANAGER' | 'HEALTHCARE_STAFF' | 'CUSTOMER' | string;

export interface AuthUser {
  user_id: number;
  username: string;
  email: string;
  role_name: RoleName;
  status: string;
  full_name?: string | null;
  customer_id?: number | null;
  employee_id?: number | null;
}

export interface AuthSession {
  token: string;
  user: AuthUser;
}

export const OFFICE_ROLES: RoleName[] = ['COORDINATOR', 'ADMIN', 'MANAGER'];
export const WRITE_OFFICE_ROLES: RoleName[] = ['COORDINATOR', 'ADMIN'];

export function getAuth(): AuthSession | null {
  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    if (!parsed?.token || !parsed?.user?.role_name) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function setAuth(session: AuthSession): void {
  window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
}

export function clearAuth(): void {
  window.localStorage.removeItem(AUTH_STORAGE_KEY);
}

/** Trang chủ theo vai trò. */
export function homePathForRole(role: RoleName | undefined | null): string {
  if (role === 'CUSTOMER') return '/portal';
  if (role === 'HEALTHCARE_STAFF') return '/staff';
  if (role && OFFICE_ROLES.includes(role)) return '/overview';
  return '/login';
}

/** Vai trò Quản lý chỉ được xem, không thao tác ghi. */
export function isReadOnlyOffice(): boolean {
  return getAuth()?.user.role_name === 'MANAGER';
}

export function logout(): void {
  clearAuth();
  window.location.replace('/login');
}

/**
 * fetch có gắn token. Khi API trả 401 (thiếu/hết hạn token) thì xoá phiên
 * và chuyển về /login.
 */
export async function apiFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers || {});
  const session = getAuth();
  if (session?.token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${session.token}`);
  }
  const res = await fetch(url, { ...init, headers });
  if (res.status === 401 && !url.includes('/auth/login')) {
    clearAuth();
    if (!window.location.pathname.toLowerCase().startsWith('/login')) {
      window.location.replace('/login');
    }
  }
  return res;
}

/** Lấy thông báo lỗi tiếng Việt từ response lỗi của FastAPI. */
export async function readErrorDetail(res: Response, fallback?: string): Promise<string> {
  if (res.status === 403) {
    const data = await res.json().catch(() => null);
    const detail = data && typeof data === 'object' && 'detail' in data ? String(data.detail) : '';
    return detail || 'Bạn không có quyền thực hiện thao tác này.';
  }
  const data = await res.json().catch(() => null);
  if (data && typeof data === 'object' && 'detail' in data && data.detail) {
    return typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail);
  }
  return fallback || `Lỗi ${res.status}`;
}

/** Đăng nhập: lấy token rồi tải /auth/me, lưu vào localStorage. */
export async function login(username: string, password: string): Promise<AuthSession> {
  const res = await fetch('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  if (!res.ok) {
    if (res.status === 401) throw new Error('Tên đăng nhập hoặc mật khẩu không chính xác.');
    throw new Error(await readErrorDetail(res, 'Không đăng nhập được, vui lòng thử lại.'));
  }
  const tokenData: { access_token: string } = await res.json();
  const meRes = await fetch('/api/v1/auth/me', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  if (!meRes.ok) throw new Error('Không tải được thông tin tài khoản.');
  const user: AuthUser = await meRes.json();
  const session = { token: tokenData.access_token, user };
  setAuth(session);
  return session;
}
