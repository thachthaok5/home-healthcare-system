import { apiFetch } from '../../lib/api';

export interface PortalCustomer {
  customer_id: number;
  full_name: string;
  phone: string;
  address: string;
  lat: number;
  lon: number;
  date_of_birth?: string | null;
}

export interface PortalService {
  service_id: number;
  service_name: string;
  description?: string | null;
  default_duration: number;
  base_price?: number | string | null;
  is_active: boolean;
  active?: boolean;
}

export interface PortalServiceRequest {
  request_id: number;
  customer_id: number;
  service_id: number;
  customer_name?: string | null;
  service_name?: string | null;
  preferred_start: string;
  preferred_end: string;
  address: string;
  lat: number;
  lon: number;
  district_code?: string | null;
  complexity_level: number;
  has_special_equip: boolean;
  priority: number;
  status: string;
  created_at?: string | null;
  predicted_duration?: number | null;
}

export interface PortalAssignment {
  assignment_id: number;
  request_id: number;
  employee_id: number;
  employee_name?: string | null;
  customer_name?: string | null;
  service_name?: string | null;
  scheduled_start: string;
  scheduled_end: string;
  assignment_status: string;
  recommendation_score?: number | string | null;
}

export interface CreateServiceRequestPayload {
  customer_id: number;
  service_id: number;
  preferred_start: string;
  preferred_end: string;
  address: string;
  lat: number;
  lon: number;
  district_code: string;
  complexity_level: number;
  has_special_equip: boolean;
  priority: number;
}

export interface WardOption {
  code: string;
  label: string;
}

export const NHA_TRANG_WARDS: WardOption[] = [
  { code: 'LOC_THO', label: 'Lộc Thọ' },
  { code: 'PHUOC_TIEN', label: 'Phước Tiến' },
  { code: 'VAN_THANH', label: 'Vạn Thạnh' },
  { code: 'VINH_PHUOC', label: 'Vĩnh Phước' },
  { code: 'TAN_LAP', label: 'Tân Lập' },
  { code: 'VINH_NGUYEN', label: 'Vĩnh Nguyên' },
  { code: 'PHUOC_HAI', label: 'Phước Hải' },
  { code: 'VINH_HAI', label: 'Vĩnh Hải' },
  { code: 'PHUONG_SAI', label: 'Phương Sài' },
  { code: 'XUONG_HUAN', label: 'Xương Huân' },
];

export function stripVietnameseAccents(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

export function inferWardFromAddress(address?: string | null): string | undefined {
  if (!address) return undefined;
  const normalizedAddr = stripVietnameseAccents(address);
  for (const ward of NHA_TRANG_WARDS) {
    const normalizedWard = stripVietnameseAccents(ward.label);
    if (normalizedAddr.includes(normalizedWard)) {
      return ward.code;
    }
  }
  return undefined;
}

export function getWardLabel(code?: string | null): string {
  if (!code) return 'Chưa rõ phường';
  const found = NHA_TRANG_WARDS.find((w) => w.code === code);
  return found ? found.label : code;
}

async function parseApiResponse<T>(res: Response): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const body = isJson ? await res.json().catch(() => null) : null;

  if (!res.ok) {
    const detail =
      body && typeof body === 'object' && 'detail' in body && body.detail
        ? String(body.detail)
        : `Lỗi máy chủ (${res.status})`;
    throw new Error(detail);
  }
  if (!isJson) {
    throw new Error('Không thể kết nối máy chủ API. Vui lòng kiểm tra backend.');
  }
  return body as T;
}

/** Hồ sơ của khách hàng đang đăng nhập (customer_id lấy từ /auth/me). */
export async function fetchPortalCustomer(customerId: number): Promise<PortalCustomer> {
  const res = await apiFetch(`/api/v1/customers/${customerId}`);
  return parseApiResponse<PortalCustomer>(res);
}

export async function fetchPortalServices(): Promise<PortalService[]> {
  const res = await apiFetch('/api/v1/services');
  return parseApiResponse<PortalService[]>(res);
}

export async function fetchCustomerRequests(customerId: number): Promise<PortalServiceRequest[]> {
  const res = await apiFetch(`/api/v1/service-requests?customer_id=${customerId}&limit=50`);
  return parseApiResponse<PortalServiceRequest[]>(res);
}

export async function fetchAllAssignments(): Promise<PortalAssignment[]> {
  const res = await apiFetch('/api/v1/assignments?limit=100');
  return parseApiResponse<PortalAssignment[]>(res);
}

export async function createPortalServiceRequest(
  payload: CreateServiceRequestPayload
): Promise<PortalServiceRequest> {
  const res = await apiFetch('/api/v1/service-requests', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseApiResponse<PortalServiceRequest>(res);
}
