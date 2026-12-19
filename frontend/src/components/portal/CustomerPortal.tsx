import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dayjs, { Dayjs } from 'dayjs';
import {
  Alert,
  App as AntdApp,
  Button,
  Checkbox,
  Collapse,
  DatePicker,
  Form,
  Input,
  Radio,
  Select,
  Space,
  Spin,
  TimePicker,
  Tooltip,
} from 'antd';
import {
  CalendarOutlined,
  CheckOutlined,
  EnvironmentOutlined,
  InfoCircleOutlined,
  ReloadOutlined,
  SearchOutlined,
  SwapOutlined,
} from '@ant-design/icons';
import {
  createPortalServiceRequest,
  fetchAllAssignments,
  fetchCustomerRequests,
  fetchPortalCustomers,
  fetchPortalServices,
  getWardLabel,
  inferWardFromAddress,
  NHA_TRANG_WARDS,
  stripVietnameseAccents,
  type PortalAssignment,
  type PortalCustomer,
  type PortalService,
  type PortalServiceRequest,
} from './portalApi';
import { getPriorityMeta, mapRequestStatusToStep, type MappedRequestStatus } from './requestStatus';

const STORAGE_KEY = 'careflow_portal_customer_id';
const POLL_INTERVAL_MS = 10_000;

function readSavedCustomerId(): number | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function saveCustomerId(customerId: number | null): void {
  try {
    if (customerId === null) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, String(customerId));
    }
  } catch {
    // Ignore storage errors in restricted environments
  }
}

const VN_TZ = 'Asia/Ho_Chi_Minh';
const NEW_CARD_HIGHLIGHT_MS = 3_000;
const MOBILE_QUERY = '(max-width: 768px)';

/** Khung giờ nhanh: chỉ điền sẵn giờ bắt đầu/kết thúc, người dùng vẫn sửa được. */
const QUICK_SLOTS: { label: string; start: number; end: number }[] = [
  { label: 'Sáng 08:00–10:00', start: 8, end: 10 },
  { label: 'Trưa 11:00–13:00', start: 11, end: 13 },
  { label: 'Chiều 14:00–16:00', start: 14, end: 16 },
  { label: 'Tối 17:00–19:00', start: 17, end: 19 },
];

function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(MOBILE_QUERY).matches
      : false
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(MOBILE_QUERY);
    const onChange = () => setIsMobile(mql.matches);
    onChange();
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);
  return isMobile;
}

function formatPrice(value?: number | string | null): string | null {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(num)} ₫`;
}

function capitalizeWords(text: string): string {
  return text.replace(/(^|\s)(\S)/g, (_m, sp: string, ch: string) => sp + ch.toUpperCase());
}

interface VnDateParts {
  day: string;
  month: string;
  year: string;
  weekday: string;
}

function vnDateParts(isoString?: string | null): VnDateParts | null {
  if (!isoString) return null;
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('vi-VN', {
    timeZone: VN_TZ,
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';
  return {
    day: get('day'),
    month: get('month'),
    year: get('year'),
    weekday: capitalizeWords(get('weekday')),
  };
}

/** "Thứ Hai, 30/11/2026" theo giờ Việt Nam. */
function formatVnWeekdayDate(isoString?: string | null): string {
  const p = vnDateParts(isoString);
  if (!p) return isoString || '—';
  return `${p.weekday}, ${p.day}/${p.month}/${p.year}`;
}

/** Khoá ngày (YYYY-MM-DD) theo giờ Việt Nam, dùng để so sánh cùng ngày. */
function vnDayKey(isoString?: string | null): string | null {
  if (!isoString) return null;
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: VN_TZ }).format(date);
}

function formatVnTimeOnly(isoString?: string | null): string {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: VN_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

function requestCreatedMs(req: PortalServiceRequest): number {
  const ms = req.created_at ? new Date(req.created_at).getTime() : NaN;
  return Number.isNaN(ms) ? 0 : ms;
}

function initialsOf(fullName: string): string {
  const words = fullName.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  const first = words.length > 1 ? words[words.length - 2][0] : '';
  return (first + words[words.length - 1][0]).toUpperCase();
}

/* ------------------------------------------------------------------ */
/* Thành phần giao diện nhỏ                                            */
/* ------------------------------------------------------------------ */

const Avatar: React.FC<{ name: string; size?: number }> = ({ name, size = 36 }) => (
  <span
    aria-hidden
    className="inline-flex items-center justify-center rounded-full bg-brand-100 text-brand-800 font-display font-semibold shrink-0"
    style={{ width: size, height: size, fontSize: size * 0.38 }}
  >
    {initialsOf(name)}
  </span>
);

const Wordmark: React.FC = () => (
  <span className="inline-flex items-center gap-2 select-none">
    <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden>
      <rect width="26" height="26" rx="8" fill="#1A73A0" />
      <path
        d="M7 13.5h3.2l1.6-3.8 2.6 7 1.7-3.2H19"
        fill="none"
        stroke="#fff"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
    <span className="font-display font-semibold text-[17px] tracking-tight text-brand-800">
      CareFlow
    </span>
  </span>
);

/** Tiêu đề từng phần của form đặt lịch (là một trình tự thật nên có đánh số). */
const SectionHeading: React.FC<{ index: number; title: string; hint?: React.ReactNode }> = ({
  index,
  title,
  hint,
}) => (
  <div className="flex items-baseline gap-2 mb-2">
    <span className="font-display text-[12.5px] font-semibold text-brand-600 tabular-nums w-3.5 shrink-0">
      {index}
    </span>
    <div className="min-w-0">
      <h3 className="font-display font-semibold text-[14.5px] text-ink m-0 leading-tight">{title}</h3>
      {hint ? <p className="text-[12.5px] text-muted m-0 mt-0.5">{hint}</p> : null}
    </div>
  </div>
);

interface ServiceCardPickerProps {
  services: PortalService[];
  value?: number;
  onChange?: (value: number) => void;
}

/** Chọn dịch vụ dạng thẻ; dùng làm control của Form.Item service_id. */
const ServiceCardPicker: React.FC<ServiceCardPickerProps> = ({ services, value, onChange }) => {
  if (services.length === 0) {
    return <p className="text-muted text-[13px] m-0">Chưa có dịch vụ nào khả dụng.</p>;
  }
  return (
    <div
      role="radiogroup"
      aria-label="Dịch vụ chăm sóc"
      className="grid grid-cols-1 min-[641px]:grid-cols-2 min-[1200px]:grid-cols-3 gap-1.5"
    >
      {services.map((srv) => {
        const selected = value === srv.service_id;
        const price = formatPrice(srv.base_price);
        return (
          <button
            key={srv.service_id}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={`${srv.service_name}, khoảng ${srv.default_duration} phút${price ? `, ${price}` : ''}`}
            onClick={() => onChange?.(srv.service_id)}
            title={srv.service_name}
            className={`cf-option text-left rounded-lg cursor-pointer min-w-0 flex items-center gap-2.5 ${
              selected ? 'is-selected' : ''
            }`}
            style={{ padding: '8px 12px' }}
          >
            <span
              aria-hidden
              className="cf-option-check w-[14px] h-[14px] rounded-full flex items-center justify-center shrink-0"
            >
              {selected ? <CheckOutlined style={{ fontSize: 8, color: '#fff' }} /> : null}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-[13.5px] text-ink leading-5 line-clamp-2">
                {srv.service_name}
              </span>
              <span className="flex items-center justify-between gap-2 text-[12px] leading-4 mt-0.5">
                <span className="text-muted">{srv.default_duration} phút</span>
                {price ? (
                  <span className="font-display font-medium text-ink-soft tabular-nums">{price}</span>
                ) : null}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
};

/** Ô ngày dạng tờ lịch: điểm nhận diện chính của danh sách lịch hẹn. */
const DateLeaf: React.FC<{ iso: string; muted?: boolean }> = ({ iso, muted }) => {
  const p = vnDateParts(iso);
  if (!p) return null;
  return (
    <div
      className={`cf-leaf self-start shrink-0 w-[64px] rounded-xl overflow-hidden text-center ${muted ? 'is-muted' : ''}`}
      aria-label={`${p.weekday}, ${p.day}/${p.month}/${p.year}`}
    >
      <div className="cf-leaf-top text-[11px] font-semibold py-[3px]">Th{Number(p.month)}</div>
      <div className="font-display font-semibold text-[26px] leading-none pt-1.5 tabular-nums">
        {Number(p.day)}
      </div>
      <div className="text-[11px] pb-2 pt-1 cf-leaf-sub">{p.weekday}</div>
    </div>
  );
};

const STATUS_STYLE: Record<number, { bg: string; fg: string }> = {
  0: { bg: '#EEF3F6', fg: '#3E5A6E' },
  1: { bg: '#E3F1F8', fg: '#155F80' },
  2: { bg: '#1A73A0', fg: '#FFFFFF' },
  3: { bg: '#E7F6EE', fg: '#0F7A4A' },
};

const StatusPill: React.FC<{ mapped: MappedRequestStatus }> = ({ mapped }) => {
  const style =
    mapped.tone === 'neutral'
      ? STATUS_STYLE[0]
      : STATUS_STYLE[mapped.stepIndex] ?? STATUS_STYLE[0];
  const pill = (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-[3px] text-[12px] font-semibold whitespace-nowrap"
      style={{ background: style.bg, color: style.fg }}
    >
      {mapped.stepIndex === 2 ? (
        <span className="cf-live-dot w-1.5 h-1.5 rounded-full bg-white" aria-hidden />
      ) : null}
      {mapped.label}
    </span>
  );
  return mapped.inferredInProgress ? (
    <Tooltip title="Theo lịch hẹn, nhân viên dự kiến đang chăm sóc. Trạng thái sẽ chuyển 'Đang thực hiện' khi nhân viên bắt đầu ca.">
      {pill}
    </Tooltip>
  ) : (
    pill
  );
};

/** Thanh tiến trình 4 đoạn: Chờ xử lý → Đã lên lịch/phân công → Đang thực hiện → Hoàn thành. */
const ProgressTrack: React.FC<{ stepIndex: number; secondLabel: string; completed: boolean }> = ({
  stepIndex,
  secondLabel,
  completed,
}) => {
  const labels = ['Chờ xử lý', secondLabel, 'Đang thực hiện', 'Hoàn thành'];
  return (
    <div
      role="progressbar"
      aria-valuemin={1}
      aria-valuemax={4}
      aria-valuenow={stepIndex + 1}
      aria-valuetext={labels[stepIndex]}
      className="grid grid-cols-4 gap-1"
    >
      {labels.map((label, i) => (
        <div key={label} className="min-w-0">
          <div
            className="h-[4px] rounded-full"
            style={{
              background:
                i <= stepIndex ? (completed ? '#0F7A4A' : '#1A73A0') : 'var(--color-line)',
            }}
          />
          <div
            className={`hidden min-[769px]:block text-[11px] mt-1.5 truncate ${
              i === stepIndex ? 'text-ink font-semibold' : 'text-subtle'
            }`}
          >
            {label}
          </div>
        </div>
      ))}
    </div>
  );
};

const SEGMENT_STYLE: React.CSSProperties = {
  flex: 1,
  textAlign: 'center',
  whiteSpace: 'nowrap',
  paddingInline: 6,
};

interface RequestFormValues {
  service_id: number;
  preferred_date: Dayjs;
  start_time: Dayjs;
  end_time: Dayjs;
  address: string;
  district_code: string;
  priority: number;
  complexity_level: number;
  has_special_equip: boolean;
}

/** CSS riêng của cổng khách hàng (trạng thái chọn, tờ lịch, hiệu ứng thẻ mới). */
const PORTAL_CSS = `
  .cf-portal { font-family: var(--font-sans); }
  .cf-option {
    background: #fff;
    border: 1px solid var(--color-line);
    transition: border-color .15s ease, background-color .15s ease;
  }
  .cf-option:hover { border-color: var(--color-line-strong); background: #FAFDFE; }
  .cf-option:focus-visible { outline: 2px solid #1A73A0; outline-offset: 2px; }
  .cf-option .cf-option-check { border: 1.5px solid var(--color-line-strong); background: #fff; }
  .cf-option.is-selected { border-color: #1A73A0; background: #F2F9FC; box-shadow: inset 0 0 0 1px #1A73A0; }
  .cf-option.is-selected .cf-option-check { border-color: #1A73A0; background: #1A73A0; }

  .cf-leaf { background: #fff; border: 1px solid var(--color-line-strong); color: var(--color-ink); }
  .cf-leaf .cf-leaf-top { background: #1A73A0; color: #fff; }
  .cf-leaf .cf-leaf-sub { color: var(--color-muted); }
  .cf-leaf.is-muted { border-color: var(--color-line); color: var(--color-muted); }
  .cf-leaf.is-muted .cf-leaf-top { background: #E9F0F4; color: var(--color-muted); }

  .cf-row { position: relative; transition: background-color .2s ease; }
  .cf-row.is-urgent::before {
    content: ''; position: absolute; left: 0; top: 14px; bottom: 14px; width: 3px;
    border-radius: 0 3px 3px 0; background: var(--color-urgent);
  }
  .cf-row.is-new { animation: cf-new-row 1s ease-in-out 3; }
  @keyframes cf-new-row {
    0%, 100% { box-shadow: inset 0 0 0 1.5px rgb(26 115 160 / 0); background-color: #fff; }
    50% { box-shadow: inset 0 0 0 1.5px rgb(26 115 160 / 0.9); background-color: #F2F9FC; }
  }
  .cf-live-dot { animation: cf-live 1.6s ease-in-out infinite; }
  @keyframes cf-live { 0%, 100% { opacity: 1; } 50% { opacity: .35; } }

  .cf-customer { transition: background-color .15s ease; }
  .cf-customer:hover { background: var(--color-brand-50); }
  .cf-customer:focus-visible { outline: 2px solid #1A73A0; outline-offset: -2px; }

  .cf-wrap { max-width: 1280px; margin-inline: auto; padding-inline: 16px; }
  @media (min-width: 769px) { .cf-wrap { padding-inline: max(24px, 4vw); } }
  @media (min-width: 1600px) { .cf-wrap { max-width: min(92vw, 1600px); } }
  .cf-rows { display: grid; grid-template-columns: minmax(0, 1fr); }
  .cf-rows > * + * { border-top: 1px solid var(--color-line); }
  @media (min-width: 1200px) {
    .cf-rows { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .cf-rows > * + * { border-top: 0; }
    .cf-rows > :nth-child(n + 3) { border-top: 1px solid var(--color-line); }
    .cf-rows > :nth-child(odd):not(:last-child) { border-right: 1px solid var(--color-line); }
  }
  .cf-form .ant-form-item { margin-bottom: 12px; }
  .cf-form .ant-form-item-label { padding-bottom: 2px !important; }
  .cf-form .ant-form-item-extra { min-height: 0; margin-top: 2px; }
  .cf-chip:disabled { opacity: .45; cursor: not-allowed; }
  .cf-link { background: none; border: 0; padding: 0; color: #1A73A0; cursor: pointer; }
  .cf-link:hover { text-decoration: underline; }
  .cf-link:focus-visible { outline: 2px solid #1A73A0; outline-offset: 2px; border-radius: 4px; }
  .cf-more .ant-collapse-header { padding: 4px 8px !important; }
  @media (min-width: 1024px) {
    .cf-submit-bar { position: sticky; bottom: 0; z-index: 2; box-shadow: 0 -1px 0 var(--color-line); }
  }

  @media (prefers-reduced-motion: reduce) {
    .cf-row.is-new, .cf-live-dot { animation: none; }
  }
`;

export const CustomerPortal: React.FC = () => {
  const { message } = AntdApp.useApp();
  const [form] = Form.useForm<RequestFormValues>();

  // Customer selection state
  const [customers, setCustomers] = useState<PortalCustomer[]>([]);
  const [customersLoading, setCustomersLoading] = useState<boolean>(true);
  const [customersError, setCustomersError] = useState<string | null>(null);
  const [customerQuery, setCustomerQuery] = useState<string>('');
  const [activeCustomerId, setActiveCustomerId] = useState<number | null>(() => readSavedCustomerId());

  // Services state
  const [services, setServices] = useState<PortalService[]>([]);
  const [servicesError, setServicesError] = useState<string | null>(null);

  // Requests & assignments state
  const [requests, setRequests] = useState<PortalServiceRequest[]>([]);
  const [assignments, setAssignments] = useState<PortalAssignment[]>([]);
  const [listLoading, setListLoading] = useState<boolean>(false);
  const [listError, setListError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);

  // Submit state
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [highlightedRequestId, setHighlightedRequestId] = useState<number | null>(null);
  const [showCustomTime, setShowCustomTime] = useState<boolean>(false);
  const requestCardRefs = useRef<Record<number, HTMLDivElement | null>>({});

  const activeCustomer = useMemo(
    () => customers.find((c) => c.customer_id === activeCustomerId) || null,
    [customers, activeCustomerId]
  );

  // Watch form fields for hints/warnings
  const watchedServiceId = Form.useWatch('service_id', form);
  const watchedStartTime = Form.useWatch('start_time', form);
  const watchedEndTime = Form.useWatch('end_time', form);
  const watchedDate = Form.useWatch('preferred_date', form);
  const watchedPriority = Form.useWatch('priority', form);
  const isMobile = useIsMobile();

  const isTodaySelected = Boolean(watchedDate && watchedDate.isSame(dayjs(), 'day'));

  // Khi chọn hôm nay: khoá các giờ bắt đầu đã qua
  const disabledStartTime = useCallback(() => {
    if (!isTodaySelected) return {};
    const now = dayjs();
    return {
      disabledHours: () => Array.from({ length: now.hour() }, (_, i) => i),
      disabledMinutes: (selectedHour: number) =>
        selectedHour === now.hour()
          ? Array.from({ length: now.minute() + 1 }, (_, i) => i)
          : [],
    };
  }, [isTodaySelected]);

  const applyQuickSlot = (startHour: number, endHour: number) => {
    const base = dayjs().second(0).millisecond(0);
    form.setFieldsValue({
      start_time: base.hour(startHour).minute(0),
      end_time: base.hour(endHour).minute(0),
    });
    void form.validateFields(['start_time', 'end_time']).catch(() => undefined);
  };

  // Viền nổi bật cho thẻ vừa gửi: nhấp nháy nhẹ trong 3 giây rồi trở lại bình thường
  useEffect(() => {
    if (highlightedRequestId === null) return;
    const timer = window.setTimeout(() => setHighlightedRequestId(null), NEW_CARD_HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [highlightedRequestId]);

  const selectedService = useMemo(
    () => services.find((s) => s.service_id === watchedServiceId) || null,
    [services, watchedServiceId]
  );

  const durationWarning = useMemo(() => {
    if (!selectedService || !watchedStartTime || !watchedEndTime) return null;
    const startMins = watchedStartTime.hour() * 60 + watchedStartTime.minute();
    const endMins = watchedEndTime.hour() * 60 + watchedEndTime.minute();
    const diff = endMins - startMins;
    if (diff > 0 && diff < selectedService.default_duration) {
      return `Khung giờ đã chọn (${diff} phút) ngắn hơn thời lượng thường cần cho dịch vụ này (${selectedService.default_duration} phút). Bạn vẫn có thể gửi yêu cầu.`;
    }
    return null;
  }, [selectedService, watchedStartTime, watchedEndTime]);

  const hasProfileLocation = Boolean(
    activeCustomer &&
      activeCustomer.lat !== null &&
      activeCustomer.lat !== undefined &&
      activeCustomer.lon !== null &&
      activeCustomer.lon !== undefined
  );

  // Load demo customers & services
  const loadInitialCatalogs = useCallback(async () => {
    setCustomersLoading(true);
    setCustomersError(null);
    setServicesError(null);
    try {
      const [custList, srvList] = await Promise.all([
        fetchPortalCustomers(),
        fetchPortalServices().catch((err: Error) => {
          setServicesError(err.message || 'Không tải được danh sách dịch vụ.');
          return [] as PortalService[];
        }),
      ]);
      setCustomers(custList);
      const activeServices = srvList.filter((s) => s.is_active !== false && s.active !== false);
      setServices(activeServices);

      // If saved customerId no longer exists in DB, clear it
      if (activeCustomerId !== null && !custList.some((c) => c.customer_id === activeCustomerId)) {
        setActiveCustomerId(null);
        saveCustomerId(null);
      }
    } catch (err) {
      setCustomersError(err instanceof Error ? err.message : 'Không thể kết nối máy chủ.');
    } finally {
      setCustomersLoading(false);
    }
  }, [activeCustomerId]);

  useEffect(() => {
    void loadInitialCatalogs();
  }, [loadInitialCatalogs]);

  // Prefill form when activeCustomer changes
  const resetFormForCustomer = useCallback(
    (cust: PortalCustomer) => {
      const inferredWard = inferWardFromAddress(cust.address) || NHA_TRANG_WARDS[0].code;
      const tomorrow = dayjs().add(1, 'day');
      const defaultDate = tomorrow.day() === 0 ? tomorrow.add(1, 'day') : tomorrow;
      form.setFieldsValue({
        service_id: undefined,
        preferred_date: defaultDate,
        start_time: dayjs().hour(8).minute(0).second(0),
        end_time: dayjs().hour(10).minute(0).second(0),
        address: cust.address || '',
        district_code: inferredWard,
        priority: 2,
        complexity_level: 1,
        has_special_equip: false,
      });
    },
    [form]
  );

  useEffect(() => {
    if (activeCustomer) {
      resetFormForCustomer(activeCustomer);
    }
  }, [activeCustomer, resetFormForCustomer]);

  // Load customer requests & assignments
  const loadRequestsAndAssignments = useCallback(
    async (silent = false) => {
      if (!activeCustomerId) return;
      if (!silent) setListLoading(true);
      setListError(null);
      try {
        const [reqs, asgs] = await Promise.all([
          fetchCustomerRequests(activeCustomerId),
          fetchAllAssignments().catch(() => [] as PortalAssignment[]),
        ]);
        setRequests(reqs);
        setAssignments(asgs);
        setLastUpdatedAt(new Date());
      } catch (err) {
        setListError(
          err instanceof Error
            ? err.message
            : 'Không thể tải danh sách yêu cầu. Vui lòng kiểm tra kết nối backend.'
        );
      } finally {
        if (!silent) setListLoading(false);
      }
    },
    [activeCustomerId]
  );

  // Initial fetch + 10s visibility-aware polling
  useEffect(() => {
    if (!activeCustomerId) return;
    void loadRequestsAndAssignments(false);

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadRequestsAndAssignments(true);
      }
    }, POLL_INTERVAL_MS);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void loadRequestsAndAssignments(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [activeCustomerId, loadRequestsAndAssignments]);

  // Map assignments by request_id (take latest if multiple)
  const assignmentByRequestId = useMemo(() => {
    const map = new Map<number, PortalAssignment>();
    for (const a of assignments) {
      if (!map.has(a.request_id)) {
        map.set(a.request_id, a);
      }
    }
    return map;
  }, [assignments]);

  // Chưa hoàn thành trước, đã hoàn thành sau; trong mỗi nhóm mới nhất lên đầu
  const { activeRequests, completedRequests } = useMemo(() => {
    const newestFirst = (a: PortalServiceRequest, b: PortalServiceRequest) =>
      requestCreatedMs(b) - requestCreatedMs(a) || b.request_id - a.request_id;
    const isCompleted = (r: PortalServiceRequest) =>
      (r.status || '').trim().toLowerCase() === 'completed';
    return {
      activeRequests: requests.filter((r) => !isCompleted(r)).sort(newestFirst),
      completedRequests: requests.filter(isCompleted).sort(newestFirst),
    };
  }, [requests]);

  const filteredCustomers = useMemo(() => {
    const q = stripVietnameseAccents(customerQuery.trim());
    if (!q) return customers;
    return customers.filter((c) =>
      stripVietnameseAccents(`${c.full_name} ${c.phone} ${c.address}`).includes(q)
    );
  }, [customers, customerQuery]);

  const handleSelectCustomer = (customerId: number) => {
    saveCustomerId(customerId);
    setActiveCustomerId(customerId);
  };

  const handleSwitchAccount = () => {
    saveCustomerId(null);
    setActiveCustomerId(null);
    setCustomerQuery('');
    setRequests([]);
    setSubmitError(null);
    setListError(null);
  };

  const handleSubmitRequest = async (values: RequestFormValues) => {
    if (!activeCustomer || !hasProfileLocation) return;
    setSubmitting(true);
    setSubmitError(null);

    try {
      const dateStr = values.preferred_date.format('YYYY-MM-DD');
      const startIso = `${dateStr}T${values.start_time.format('HH:mm')}:00+07:00`;
      const endIso = `${dateStr}T${values.end_time.format('HH:mm')}:00+07:00`;

      const created = await createPortalServiceRequest({
        customer_id: activeCustomer.customer_id,
        service_id: values.service_id,
        preferred_start: startIso,
        preferred_end: endIso,
        address: activeCustomer.address,
        lat: activeCustomer.lat,
        lon: activeCustomer.lon,
        district_code: values.district_code,
        complexity_level: values.complexity_level,
        has_special_equip: Boolean(values.has_special_equip),
        priority: values.priority,
      });

      const durText = created.predicted_duration
        ? ` Thời lượng dự kiến khoảng ${created.predicted_duration} phút.`
        : '';
      message.success(`Đã gửi yêu cầu #${created.request_id}.${durText}`);

      resetFormForCustomer(activeCustomer);
      await loadRequestsAndAssignments(true);
      setHighlightedRequestId(created.request_id);

      window.setTimeout(() => {
        const el = requestCardRefs.current[created.request_id];
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 150);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Gửi yêu cầu thất bại.';
      setSubmitError(errMsg);
      message.error(errMsg);
    } finally {
      setSubmitting(false);
    }
  };

  // Screen 1: Account selector
  if (!activeCustomerId || !activeCustomer) {
    return (
      <div className="cf-portal min-h-screen bg-canvas text-ink">
        <style>{PORTAL_CSS}</style>
        <div className="max-w-[440px] mx-auto px-4 pt-[12vh] pb-10">
          <Wordmark />
          <h1 className="font-display font-semibold text-[26px] leading-tight text-ink mt-8 mb-2">
            Chọn tài khoản để tiếp tục
          </h1>
          <p className="text-[13px] text-muted m-0 mb-2">
            Chế độ demo: chọn tài khoản khách hàng mô phỏng, chưa có đăng nhập xác thực. Toàn bộ dữ liệu là dữ liệu tổng hợp, không phải dữ liệu bệnh nhân thật.
          </p>
          <p className="text-[14px] text-muted m-0 mb-6">
            Đặt lịch chăm sóc tại nhà và theo dõi từng yêu cầu của bạn.
          </p>

          {customersError ? (
            <Alert
              type="error"
              showIcon
              message="Không thể tải danh sách khách hàng"
              description={customersError}
              action={
                <Button size="small" onClick={() => void loadInitialCatalogs()}>
                  Thử lại
                </Button>
              }
              className="mb-4"
            />
          ) : null}

          <div className="bg-white rounded-2xl border border-line overflow-hidden">
            <div className="p-3 border-b border-line">
              <Input
                allowClear
                size="large"
                variant="filled"
                prefix={<SearchOutlined className="text-subtle" />}
                placeholder="Tìm theo tên, số điện thoại hoặc địa chỉ"
                value={customerQuery}
                onChange={(e) => setCustomerQuery(e.target.value)}
                aria-label="Tìm tài khoản"
              />
            </div>

            {customersLoading ? (
              <div className="py-12 flex flex-col items-center gap-2">
                <Spin />
                <span className="text-muted text-[13px]">Đang tải tài khoản...</span>
              </div>
            ) : filteredCustomers.length === 0 ? (
              <p className="text-muted text-[13px] text-center py-10 m-0">
                Không tìm thấy tài khoản phù hợp.
              </p>
            ) : (
              <ul className="list-none m-0 p-0 max-h-[50vh] overflow-y-auto divide-y divide-line">
                {filteredCustomers.map((c) => (
                  <li key={c.customer_id}>
                    <button
                      type="button"
                      onClick={() => handleSelectCustomer(c.customer_id)}
                      className="cf-customer w-full flex items-center gap-3 px-4 py-3 text-left bg-transparent border-0 cursor-pointer"
                    >
                      <Avatar name={c.full_name} />
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold text-[14px] text-ink truncate">
                          {c.full_name}
                        </span>
                        <span className="block text-[12.5px] text-muted truncate">
                          {c.phone}, {c.address}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <p className="text-[12px] text-subtle mt-4 m-0">
            Bản demo dùng tài khoản khách hàng mẫu, không cần mật khẩu.
          </p>
        </div>
      </div>
    );
  }

  const renderRequestRow = (req: PortalServiceRequest) => {
    const asg = assignmentByRequestId.get(req.request_id);
    const mapped = mapRequestStatusToStep(req.status, asg);
    const prio = getPriorityMeta(req.priority);
    const isHighlighted = highlightedRequestId === req.request_id;
    const isCompleted = mapped.stepIndex === 3;
    const secondLabel =
      req.status === 'scheduled' || req.status === 'proposed' ? 'Đã lên lịch' : 'Đã phân công';

    const sameDayAppointment =
      asg && vnDayKey(asg.scheduled_start) === vnDayKey(req.preferred_start);

    return (
      <div
        key={req.request_id}
        ref={(el) => {
          requestCardRefs.current[req.request_id] = el;
        }}
        className={`cf-row flex gap-4 px-4 sm:px-5 py-4 bg-white ${prio.isUrgent ? 'is-urgent' : ''} ${
          isHighlighted ? 'is-new' : ''
        }`}
      >
        <DateLeaf iso={req.preferred_start} muted={isCompleted} />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
            <h4
              className={`font-display font-semibold text-[15.5px] leading-snug m-0 break-words min-w-0 ${
                isCompleted ? 'text-ink-soft' : 'text-ink'
              }`}
            >
              {req.service_name || `Dịch vụ #${req.service_id}`}
            </h4>
            <StatusPill mapped={mapped} />
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-[13px] text-ink-soft">
            <span className="tabular-nums font-semibold">
              {formatVnTimeOnly(req.preferred_start)} – {formatVnTimeOnly(req.preferred_end)}
            </span>
            <span className="inline-flex items-center gap-1 text-muted">
              Dự kiến{' '}
              {req.predicted_duration ? `khoảng ${req.predicted_duration} phút` : 'đang tính'}
              <Tooltip title="Ước tính bởi hệ thống dựa trên dữ liệu mô phỏng">
                <InfoCircleOutlined
                  className="text-subtle cursor-help"
                  aria-label="Ước tính bởi hệ thống dựa trên dữ liệu mô phỏng"
                />
              </Tooltip>
            </span>
            {prio.isUrgent ? (
              <span className="text-urgent font-semibold text-[12px]">Khẩn cấp</span>
            ) : prio.isLow ? (
              <span className="text-muted text-[12px]">Ưu tiên thấp</span>
            ) : null}
            {req.has_special_equip ? (
              <span className="text-ink-soft text-[12px]">Cần thiết bị đặc biệt</span>
            ) : null}
          </div>

          <div className="flex items-start gap-1.5 mt-1 text-[12.5px] text-muted min-w-0">
            <EnvironmentOutlined className="mt-[3px] shrink-0" />
            <span className="break-words min-w-0">
              {req.address}
              {req.district_code ? `, Phường ${getWardLabel(req.district_code)}` : ''}
            </span>
          </div>

          {asg ? (
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-canvas px-3 py-2 text-[13px]">
              <span className="inline-flex items-center gap-2 min-w-0">
                <Avatar
                  name={asg.employee_name || `NV ${asg.employee_id}`}
                  size={22}
                />
                <span className="text-ink font-semibold truncate">
                  {asg.employee_name || `Nhân viên #${asg.employee_id}`}
                </span>
              </span>
              <span className="text-ink-soft tabular-nums">
                Giờ hẹn:{' '}
                {sameDayAppointment ? '' : `${formatVnWeekdayDate(asg.scheduled_start)}, `}
                {formatVnTimeOnly(asg.scheduled_start)} – {formatVnTimeOnly(asg.scheduled_end)}
              </span>
            </div>
          ) : null}

          <div className="mt-3">
            <ProgressTrack
              stepIndex={mapped.stepIndex}
              secondLabel={secondLabel}
              completed={isCompleted}
            />
          </div>

          <div className="mt-2 text-[11.5px] text-subtle tabular-nums">Mã yêu cầu #{req.request_id}</div>
        </div>
      </div>
    );
  };

  const activeSlot = QUICK_SLOTS.find(
    (slot) =>
      watchedStartTime?.hour() === slot.start &&
      watchedStartTime?.minute() === 0 &&
      watchedEndTime?.hour() === slot.end &&
      watchedEndTime?.minute() === 0
  );

  const summaryDate =
    watchedDate && watchedStartTime && watchedEndTime
      ? `${formatVnWeekdayDate(
          `${watchedDate.format('YYYY-MM-DD')}T${watchedStartTime.format('HH:mm')}:00+07:00`
        )}, ${watchedStartTime.format('HH:mm')} – ${watchedEndTime.format('HH:mm')}`
      : null;

  const updatedText = lastUpdatedAt
    ? `Cập nhật lúc ${lastUpdatedAt.toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })}`
    : 'Tự động cập nhật';

  // Screen 2: Customer Portal (Form + My Requests)
  return (
    <div className="cf-portal min-h-screen bg-canvas text-ink overflow-x-hidden">
      <style>{PORTAL_CSS}</style>

      <header className="bg-white/90 backdrop-blur border-b border-line sticky top-0 z-20">
        <div className="cf-wrap h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Wordmark />
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-brand-50 text-brand-700 border border-brand-200">
              Demo
            </span>
          </div>
          <div className="flex items-center gap-2 min-w-0">
            <Avatar name={activeCustomer.full_name} size={30} />
            <span className="hidden sm:block text-[13.5px] font-semibold text-ink truncate max-w-[200px]">
              {activeCustomer.full_name}
            </span>
            <Tooltip title="Đổi tài khoản">
              <Button
                type="text"
                icon={<SwapOutlined />}
                onClick={handleSwitchAccount}
                aria-label="Đổi tài khoản"
              />
            </Tooltip>
          </div>
        </div>
      </header>

      <main className="cf-wrap pt-7 pb-12">
        <div className="mb-6">
          <h1 className="font-display font-semibold text-[24px] sm:text-[28px] leading-tight text-ink m-0">
            Xin chào, {activeCustomer.full_name}
          </h1>
          <p className="text-[14px] text-muted m-0 mt-1">
            Đặt lịch chăm sóc tại nhà và theo dõi tiến trình từng yêu cầu.
          </p>
        </div>

        <div className="flex flex-col gap-6">
          {/* Trên: đặt lịch mới */}
          <section className="bg-white rounded-2xl border border-line" aria-labelledby="cf-book">
            <div className="px-5 sm:px-6 pt-4 pb-3 border-b border-line">
              <h2 id="cf-book" className="font-display font-semibold text-[17px] text-ink m-0">
                Đặt lịch mới
              </h2>
            </div>

            <div className="px-5 sm:px-6 pt-4">
              {servicesError ? (
                <Alert
                  type="error"
                  showIcon
                  message="Không tải được danh mục dịch vụ"
                  description={servicesError}
                  className="mb-4"
                />
              ) : null}

              {submitError ? (
                <Alert
                  type="error"
                  showIcon
                  closable
                  onClose={() => setSubmitError(null)}
                  message="Không thể gửi yêu cầu"
                  description={submitError}
                  className="mb-4"
                />
              ) : null}

              <Form
                form={form}
                layout="vertical"
                onFinish={handleSubmitRequest}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const target = e.target as HTMLElement | null;
                    if (!target || target.getAttribute('type') !== 'submit') {
                      e.preventDefault();
                    }
                  }
                }}
                onFinishFailed={({ errorFields }) => {
                  // Lỗi ở giờ tuỳ chọn đang bị ẩn thì mở ra để người dùng thấy
                  if (errorFields.some((f) => f.name[0] === 'start_time' || f.name[0] === 'end_time')) {
                    setShowCustomTime(true);
                  }
                }}
                requiredMark={false}
                className="cf-form"
              >
                <SectionHeading index={1} title="Chọn dịch vụ" />
                <Form.Item
                  name="service_id"
                  rules={[{ required: true, message: 'Vui lòng chọn dịch vụ cần chăm sóc.' }]}
                >
                  <ServiceCardPicker services={services} />
                </Form.Item>

                <SectionHeading index={2} title="Chọn thời gian" />
                <div className="grid grid-cols-1 min-[769px]:grid-cols-[230px_1fr_auto] gap-x-3 items-start">
                <Form.Item
                  name="preferred_date"
                  rules={[{ required: true, message: 'Vui lòng chọn ngày mong muốn.' }]}
                  className="!mb-2"
                  extra={
                    <span className="text-[12px] text-muted">
                      Nhận lịch từ thứ Hai đến thứ Bảy.
                    </span>
                  }
                >
                  <DatePicker
                    style={{ width: '100%' }}
                    format={(d: Dayjs) => formatVnWeekdayDate(`${d.format('YYYY-MM-DD')}T12:00:00+07:00`)}
                    inputReadOnly
                    placeholder="Chọn ngày"
                    aria-label="Ngày mong muốn"
                    allowClear={false}
                    disabledDate={(current) =>
                      Boolean(current && (current < dayjs().startOf('day') || current.day() === 0))
                    }
                  />
                </Form.Item>

                <div
                  role="radiogroup"
                  aria-label="Khung giờ"
                  className="grid grid-cols-4 gap-1.5 mb-1.5 min-[769px]:mb-4"
                >
                  {QUICK_SLOTS.map((slot) => {
                    const passed = isTodaySelected && dayjs().hour() >= slot.start;
                    const active =
                      watchedStartTime?.hour() === slot.start &&
                      watchedStartTime?.minute() === 0 &&
                      watchedEndTime?.hour() === slot.end &&
                      watchedEndTime?.minute() === 0;
                    const [name, range] = slot.label.split(' ');
                    return (
                      <button
                        key={slot.label}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        aria-label={slot.label}
                        disabled={passed}
                        onClick={() => applyQuickSlot(slot.start, slot.end)}
                        className={`cf-option cf-chip rounded-lg px-1 text-center min-w-0 ${
                          isMobile ? 'py-1.5' : 'h-8 flex items-center justify-center gap-1.5'
                        } ${active ? 'is-selected' : ''}`}
                      >
                        <span className={`${isMobile ? 'block' : ''} text-[13px] font-semibold text-ink leading-tight`}>
                          {name}
                        </span>
                        <span
                          className={`${isMobile ? 'block mt-0.5' : ''} text-[11.5px] text-muted tabular-nums leading-tight whitespace-nowrap`}
                        >
                          {isMobile ? `${slot.start}–${slot.end}h` : range}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  className="cf-link text-[12.5px] font-semibold hidden min-[769px]:block h-8 whitespace-nowrap"
                  aria-expanded={showCustomTime}
                  onClick={() => setShowCustomTime((v) => !v)}
                >
                  {showCustomTime ? 'Ẩn giờ khác' : 'Giờ khác'}
                </button>
                </div>

                <div
                  className={`flex items-center justify-between gap-2 mb-3 min-h-[22px] ${
                    watchedStartTime && watchedEndTime && !activeSlot ? '' : 'min-[769px]:hidden'
                  }`}
                >
                  <span className="text-[12.5px] text-muted tabular-nums">
                    {watchedStartTime && watchedEndTime && !activeSlot
                      ? `Giờ khác: ${watchedStartTime.format('HH:mm')} – ${watchedEndTime.format('HH:mm')}`
                      : ''}
                  </span>
                  <button
                    type="button"
                    className="cf-link text-[12.5px] font-semibold min-[769px]:hidden"
                    aria-expanded={showCustomTime}
                    onClick={() => setShowCustomTime((v) => !v)}
                  >
                    {showCustomTime ? 'Ẩn giờ khác' : 'Giờ khác'}
                  </button>
                </div>

                {/* Luôn mount để giữ giá trị mặc định và validation; chỉ ẩn khi chưa mở "Giờ khác" */}
                <div className="grid grid-cols-2 gap-3" hidden={!showCustomTime}>
                  <Form.Item
                    name="start_time"
                    label="Từ"
                    rules={[{ required: true, message: 'Chọn giờ bắt đầu.' }]}
                  >
                    <TimePicker
                      style={{ width: '100%' }}
                      format="HH:mm"
                      minuteStep={15}
                      needConfirm={false}
                      placeholder="Từ"
                      disabledTime={disabledStartTime}
                    />
                  </Form.Item>

                  <Form.Item
                    name="end_time"
                    label="Đến"
                    dependencies={['start_time']}
                    rules={[
                      { required: true, message: 'Chọn giờ kết thúc.' },
                      ({ getFieldValue }) => ({
                        validator(_, value: Dayjs | undefined) {
                          const start: Dayjs | undefined = getFieldValue('start_time');
                          if (!value || !start) return Promise.resolve();
                          const startMins = start.hour() * 60 + start.minute();
                          const endMins = value.hour() * 60 + value.minute();
                          if (endMins <= startMins) {
                            return Promise.reject(new Error('Giờ kết thúc phải sau giờ bắt đầu.'));
                          }
                          return Promise.resolve();
                        },
                      }),
                    ]}
                  >
                    <TimePicker
                      style={{ width: '100%' }}
                      format="HH:mm"
                      minuteStep={15}
                      needConfirm={false}
                      placeholder="Đến"
                    />
                  </Form.Item>
                </div>

                {durationWarning ? (
                  <Alert type="warning" showIcon message={durationWarning} className="!mb-3" />
                ) : null}

                <div className="grid grid-cols-1 min-[1200px]:grid-cols-[minmax(0,1fr)_400px] gap-x-8">
                <div className="min-w-0">
                <SectionHeading index={3} title="Địa chỉ chăm sóc" />
                {!hasProfileLocation ? (
                  <Alert
                    type="error"
                    showIcon
                    message="Hồ sơ chưa có vị trí, chưa thể đặt lịch. Vui lòng liên hệ tổng đài."
                    className="!mb-3"
                  />
                ) : null}
                <div className="grid grid-cols-1 min-[769px]:grid-cols-[3fr_2fr] gap-x-3">
                  <Form.Item
                    name="address"
                    rules={[
                      { required: true, message: 'Vui lòng nhập địa chỉ.' },
                      { whitespace: true, message: 'Địa chỉ không được để trống.' },
                    ]}
                    extra={
                      <span className="text-[12px] text-muted">
                        Địa chỉ lấy theo hồ sơ đã xác định vị trí. Muốn chăm sóc ở địa chỉ khác, vui lòng liên hệ tổng đài để cập nhật hồ sơ.
                      </span>
                    }
                  >
                    <Input readOnly placeholder="Số nhà, tên đường" aria-label="Số nhà, tên đường" />
                  </Form.Item>

                  <Form.Item
                    name="district_code"
                    rules={[{ required: true, message: 'Vui lòng chọn phường.' }]}
                  >
                    <Select
                      disabled
                      aria-label="Phường (TP. Nha Trang)"
                      placeholder="Phường"
                      options={NHA_TRANG_WARDS.map((w) => ({
                        value: w.code,
                        label: `Phường ${w.label}`,
                      }))}
                    />
                  </Form.Item>
                </div>

                </div>
                <div className="min-w-0">
                <SectionHeading index={4} title="Mức độ ưu tiên" />
                <Form.Item
                  name="priority"
                  rules={[{ required: true, message: 'Vui lòng chọn mức độ ưu tiên.' }]}
                  extra={
                    <span className="text-[12px] text-muted">
                      Chọn Khẩn cấp khi cần nhân viên đến sớm nhất có thể.
                    </span>
                  }
                >
                  <Radio.Group
                    optionType="button"
                    buttonStyle="solid"
                    style={{ display: 'flex', width: '100%' }}
                  >
                    <Radio.Button
                      value={1}
                      className="flex-1 text-center"
                      style={{
                        ...SEGMENT_STYLE,
                        ...(watchedPriority === 1
                          ? { background: 'var(--color-urgent)', borderColor: 'var(--color-urgent)' }
                          : null),
                      }}
                    >
                      <span
                        className={`font-semibold ${watchedPriority === 1 ? 'text-white' : 'text-urgent'}`}
                      >
                        Khẩn cấp
                      </span>
                    </Radio.Button>
                    <Radio.Button value={2} className="flex-1 text-center" style={SEGMENT_STYLE}>
                      Bình thường
                    </Radio.Button>
                    <Radio.Button value={3} className="flex-1 text-center" style={SEGMENT_STYLE}>
                      Thấp
                    </Radio.Button>
                  </Radio.Group>
                </Form.Item>

                </div>
                </div>

                {/* forceRender giữ các Form.Item luôn được mount để vẫn gửi giá trị mặc định khi đang thu gọn */}
                <Collapse
                  ghost
                  size="small"
                  className="cf-more -mx-2"
                  items={[
                    {
                      key: 'extra',
                      label: (
                        <span className="text-[13px] font-semibold text-brand-700">
                          Thông tin thêm (không bắt buộc)
                        </span>
                      ),
                      forceRender: true,
                      children: (
                        <>
                          <Form.Item name="complexity_level" label="Tình trạng người bệnh">
                            <Radio.Group>
                              <Space orientation="vertical" size={6}>
                                <Radio value={1}>Đơn giản</Radio>
                                <Radio value={2}>Cần theo dõi nhiều chỉ số</Radio>
                                <Radio value={3}>Phức tạp / sau phẫu thuật</Radio>
                              </Space>
                            </Radio.Group>
                          </Form.Item>

                          <Form.Item name="has_special_equip" valuePropName="checked" style={{ marginBottom: 0 }}>
                            <Checkbox>Cần mang theo thiết bị y tế đặc biệt</Checkbox>
                          </Form.Item>
                        </>
                      ),
                    },
                  ]}
                />

                {/* Chân form: tóm tắt + nút gửi, dính đáy màn hình trên máy tính khi form dài hơn màn hình */}
                <div className="cf-submit-bar -mx-5 sm:-mx-6 px-5 sm:px-6 pt-3 pb-5 mt-2 bg-white rounded-b-2xl flex flex-col min-[769px]:flex-row min-[769px]:items-center gap-2 min-[769px]:gap-4">
                  <div className="text-[12.5px] truncate min-w-0 flex-1" aria-live="polite">
                    {selectedService ? (
                      <>
                        <span className="font-semibold text-ink">{selectedService.service_name}</span>
                        {summaryDate ? <span className="text-muted">, {summaryDate}</span> : null}
                      </>
                    ) : (
                      <span className="text-muted">Chọn một dịch vụ để xem tóm tắt lịch hẹn.</span>
                    )}
                  </div>
                  <Button
                    type="primary"
                    htmlType="submit"
                    size="large"
                    block={isMobile}
                    className="shrink-0"
                    loading={submitting}
                    disabled={!hasProfileLocation}
                    icon={<CalendarOutlined />}
                  >
                    Gửi yêu cầu đặt lịch
                  </Button>
                </div>
              </Form>
            </div>
          </section>

          {/* Dưới: lịch đã đặt */}
          <section className="min-w-0" aria-labelledby="cf-list">
            <div className="bg-white rounded-2xl border border-line overflow-hidden">
              <div className="flex items-center justify-between gap-3 px-4 sm:px-5 pt-5 pb-4 border-b border-line">
                <div className="min-w-0">
                  <h2 id="cf-list" className="font-display font-semibold text-[17px] text-ink m-0">
                    Lịch chăm sóc của bạn
                  </h2>
                  <p className="text-[12px] text-subtle m-0 mt-0.5">{updatedText}</p>
                </div>
                <Tooltip title="Làm mới">
                  <Button
                    type="text"
                    icon={<ReloadOutlined />}
                    loading={listLoading}
                    onClick={() => void loadRequestsAndAssignments(false)}
                    aria-label="Làm mới danh sách"
                  />
                </Tooltip>
              </div>

              {listError ? (
                <div className="p-4">
                  <Alert
                    type="error"
                    showIcon
                    message="Không thể tải danh sách yêu cầu"
                    description={listError}
                    action={
                      <Button size="small" onClick={() => void loadRequestsAndAssignments(false)}>
                        Thử lại
                      </Button>
                    }
                  />
                </div>
              ) : null}

              {listLoading && requests.length === 0 ? (
                <div className="py-14 flex flex-col items-center gap-2">
                  <Spin />
                  <span className="text-muted text-[13px]">Đang tải lịch của bạn...</span>
                </div>
              ) : requests.length === 0 ? (
                <div className="py-14 px-6 flex flex-col items-center text-center">
                  <span className="w-11 h-11 rounded-full bg-brand-50 text-brand-600 flex items-center justify-center mb-3">
                    <CalendarOutlined style={{ fontSize: 20 }} />
                  </span>
                  <p className="text-[14px] text-ink-soft m-0 max-w-[340px]">
                    Bạn chưa có yêu cầu nào. Điền thông tin ở phía trên để đặt lịch chăm sóc.
                  </p>
                </div>
              ) : (
                <>
                  {activeRequests.length > 0 ? (
                    <div className="cf-rows">{activeRequests.map(renderRequestRow)}</div>
                  ) : (
                    <p className="text-[13px] text-muted px-5 py-5 m-0">
                      Không có yêu cầu nào đang xử lý.
                    </p>
                  )}
                  {completedRequests.length > 0 ? (
                    <>
                      <div className="px-4 sm:px-5 pt-5 pb-2 border-t border-line bg-canvas/60">
                        <h3 className="font-display font-semibold text-[13.5px] text-muted m-0">
                          Đã hoàn thành ({completedRequests.length})
                        </h3>
                      </div>
                      <div className="cf-rows">{completedRequests.map(renderRequestRow)}</div>
                    </>
                  ) : null}
                </>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};

export default CustomerPortal;
