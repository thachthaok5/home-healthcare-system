import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dayjs, { Dayjs } from 'dayjs';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Checkbox,
  Collapse,
  DatePicker,
  Empty,
  Form,
  Input,
  Radio,
  Select,
  Space,
  Spin,
  Steps,
  Tag,
  TimePicker,
  Tooltip,
  Typography,
} from 'antd';
import {
  CalendarOutlined,
  CheckCircleFilled,
  ClockCircleOutlined,
  EnvironmentOutlined,
  HeartOutlined,
  InfoCircleOutlined,
  ReloadOutlined,
  SendOutlined,
  SwapOutlined,
  UserOutlined,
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
  type PortalAssignment,
  type PortalCustomer,
  type PortalService,
  type PortalServiceRequest,
} from './portalApi';
import { getPriorityMeta, mapRequestStatusToStep } from './requestStatus';

const { Title, Text } = Typography;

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

/** "Thứ Hai, 30/11/2026" theo giờ Việt Nam. */
function formatVnWeekdayDate(isoString?: string | null): string {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  const parts = new Intl.DateTimeFormat('vi-VN', {
    timeZone: VN_TZ,
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';
  return `${capitalizeWords(get('weekday'))}, ${get('day')}/${get('month')}/${get('year')}`;
}

/** Khoá ngày (YYYY-MM-DD) theo giờ Việt Nam, dùng để so sánh cùng ngày. */
function vnDayKey(isoString?: string | null): string | null {
  if (!isoString) return null;
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: VN_TZ }).format(date);
}

function requestCreatedMs(req: PortalServiceRequest): number {
  const ms = req.created_at ? new Date(req.created_at).getTime() : NaN;
  return Number.isNaN(ms) ? 0 : ms;
}

interface ServiceCardPickerProps {
  services: PortalService[];
  value?: number;
  onChange?: (value: number) => void;
}

/** Chọn dịch vụ dạng thẻ; dùng làm control của Form.Item service_id. */
const ServiceCardPicker: React.FC<ServiceCardPickerProps> = ({ services, value, onChange }) => {
  if (services.length === 0) {
    return <Text type="secondary">Chưa có dịch vụ nào khả dụng.</Text>;
  }
  return (
    <div role="radiogroup" className="grid grid-cols-1 min-[769px]:grid-cols-2 gap-2.5">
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
            className="relative text-left rounded-xl bg-white px-3 py-2.5 transition-colors cursor-pointer min-w-0 hover:bg-brand-50"
            style={{
              border: selected ? '2px solid #1A73A0' : '1px solid #E2E8F0',
              padding: selected ? '9px 11px' : '10px 12px',
              background: selected ? '#F1F8FC' : undefined,
            }}
          >
            {selected ? (
              <CheckCircleFilled
                className="absolute top-2 right-2"
                style={{ color: '#1A73A0', fontSize: 16 }}
              />
            ) : null}
            <div className="font-semibold text-[14px] text-ink leading-snug pr-5 break-words">
              {srv.service_name}
            </div>
            {srv.description ? (
              <div className="text-[12px] text-muted truncate mt-0.5" title={srv.description}>
                {srv.description}
              </div>
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-x-2 mt-1.5 text-[12px]">
              <span className="text-brand-700">Khoảng {srv.default_duration} phút</span>
              {price ? <span className="font-semibold text-ink tabular-nums">{price}</span> : null}
            </div>
          </button>
        );
      })}
    </div>
  );
};

function formatVnTimeOnly(isoString?: string | null): string {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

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

export const CustomerPortal: React.FC = () => {
  const { message } = AntdApp.useApp();
  const [form] = Form.useForm<RequestFormValues>();

  // Customer selection state
  const [customers, setCustomers] = useState<PortalCustomer[]>([]);
  const [customersLoading, setCustomersLoading] = useState<boolean>(true);
  const [customersError, setCustomersError] = useState<string | null>(null);
  const [pendingCustomerId, setPendingCustomerId] = useState<number | undefined>(() => {
    const saved = readSavedCustomerId();
    return saved ?? undefined;
  });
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
  const requestCardRefs = useRef<Record<number, HTMLDivElement | null>>({});

  const activeCustomer = useMemo(
    () => customers.find((c) => c.customer_id === activeCustomerId) || null,
    [customers, activeCustomerId]
  );

  // Watch form fields for hints/warnings
  const watchedServiceId = Form.useWatch('service_id', form);
  const watchedStartTime = Form.useWatch('start_time', form);
  const watchedEndTime = Form.useWatch('end_time', form);
  const watchedAddress = Form.useWatch('address', form);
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
      return `Khung giờ đã chọn (${diff} phút) ngắn hơn thời lượng mặc định của dịch vụ (${selectedService.default_duration} phút). Bạn vẫn có thể gửi yêu cầu.`;
    }
    return null;
  }, [selectedService, watchedStartTime, watchedEndTime]);

  const addressModifiedFromProfile = useMemo(() => {
    if (!activeCustomer || !watchedAddress) return false;
    return watchedAddress.trim() !== (activeCustomer.address || '').trim();
  }, [activeCustomer, watchedAddress]);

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
        setPendingCustomerId(undefined);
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
      form.setFieldsValue({
        service_id: undefined,
        preferred_date: dayjs().add(1, 'day'),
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

  const handleEnterPortal = () => {
    if (!pendingCustomerId) {
      message.warning('Vui lòng chọn một tài khoản khách hàng mẫu.');
      return;
    }
    saveCustomerId(pendingCustomerId);
    setActiveCustomerId(pendingCustomerId);
  };

  const handleSwitchAccount = () => {
    saveCustomerId(null);
    setActiveCustomerId(null);
    setRequests([]);
    setSubmitError(null);
    setListError(null);
  };

  const handleSubmitRequest = async (values: RequestFormValues) => {
    if (!activeCustomer) return;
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
        address: values.address.trim(),
        lat: activeCustomer.lat,
        lon: activeCustomer.lon,
        district_code: values.district_code,
        complexity_level: values.complexity_level,
        has_special_equip: Boolean(values.has_special_equip),
        priority: values.priority,
      });

      const durText = created.predicted_duration
        ? ` — thời lượng dự kiến khoảng ${created.predicted_duration} phút`
        : '';
      message.success(`Đã gửi yêu cầu REQ-${created.request_id}${durText}`);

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
      <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
        <Card
          className="w-full max-w-lg border border-line shadow-sm"
          styles={{ body: { padding: 28 } }}
        >
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-xl bg-brand-600 text-white flex items-center justify-center shrink-0">
              <HeartOutlined style={{ fontSize: 20 }} />
            </div>
            <div>
              <Title level={4} style={{ margin: 0, color: '#0F4A63' }}>
                CareFlow – Cổng khách hàng (demo)
              </Title>
              <Text type="secondary" style={{ fontSize: 13 }}>
                Đặt lịch chăm sóc y tế tại nhà &amp; theo dõi trạng thái xử lý
              </Text>
            </div>
          </div>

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

          {customersLoading ? (
            <div className="py-10 flex flex-col items-center gap-2">
              <Spin />
              <Text type="secondary">Đang tải danh sách khách hàng mẫu...</Text>
            </div>
          ) : (
            <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
              <div>
                <Text strong style={{ display: 'block', marginBottom: 6 }}>
                  Chọn tài khoản khách hàng demo
                </Text>
                <Select
                  showSearch
                  size="large"
                  style={{ width: '100%' }}
                  placeholder="Tìm theo tên, số điện thoại hoặc địa chỉ..."
                  value={pendingCustomerId}
                  onChange={(val) => setPendingCustomerId(val)}
                  optionFilterProp="label"
                  options={customers.map((c) => ({
                    value: c.customer_id,
                    label: `${c.full_name} · ${c.phone} · ${c.address}`,
                  }))}
                  optionRender={(option) => {
                    const cust = customers.find((c) => c.customer_id === option.value);
                    if (!cust) return option.label;
                    return (
                      <div className="py-0.5">
                        <div className="font-semibold text-ink">
                          {cust.full_name}{' '}
                          <span className="font-normal text-muted text-xs">({cust.phone})</span>
                        </div>
                        <div className="text-xs text-muted truncate">{cust.address}</div>
                      </div>
                    );
                  }}
                />
              </div>

              <Button
                type="primary"
                size="large"
                block
                disabled={!pendingCustomerId}
                onClick={handleEnterPortal}
              >
                Vào cổng khách hàng
              </Button>

              <Text type="secondary" style={{ fontSize: 12, display: 'block', textAlign: 'center' }}>
                Bản demo dùng tài khoản khách hàng mẫu, không có xác thực mật khẩu.
              </Text>
            </Space>
          )}
        </Card>
      </div>
    );
  }

  const renderRequestCard = (req: PortalServiceRequest) => {
    const asg = assignmentByRequestId.get(req.request_id);
    const mapped = mapRequestStatusToStep(req.status, asg);
    const prio = getPriorityMeta(req.priority);
    const isHighlighted = highlightedRequestId === req.request_id;
    const isCompleted = mapped.stepIndex === 3;

    const statusTagColor =
      mapped.tone === 'brand' ? 'processing' : mapped.tone === 'warning' ? 'warning' : 'default';

    const sameDayAppointment =
      asg && vnDayKey(asg.scheduled_start) === vnDayKey(req.preferred_start);

    const borderClass = prio.isUrgent ? 'border-line border-l-4 border-l-urgent' : 'border-line';

    return (
      <div
        key={req.request_id}
        ref={(el) => {
          requestCardRefs.current[req.request_id] = el;
        }}
        className={`bg-white rounded-2xl border p-4 sm:p-5 transition-colors min-w-0 ${borderClass}`}
        style={{
          borderTopColor: isHighlighted ? '#1A73A0' : undefined,
          borderRightColor: isHighlighted ? '#1A73A0' : undefined,
          borderBottomColor: isHighlighted ? '#1A73A0' : undefined,
          borderLeftColor: isHighlighted && !prio.isUrgent ? '#1A73A0' : undefined,
          animation: isHighlighted ? 'portal-new-card-pulse 1s ease-in-out 3' : undefined,
        }}
      >
        {/* Card Header */}
        <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono-num font-bold text-[14px] text-brand-800">
                REQ-{req.request_id}
              </span>
              {prio.isUrgent ? (
                <Tag color="error" style={{ marginInlineEnd: 0 }}>
                  Khẩn cấp
                </Tag>
              ) : prio.isLow ? (
                <Tag color="default" style={{ marginInlineEnd: 0 }}>
                  Thấp
                </Tag>
              ) : (
                <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                  Bình thường
                </Tag>
              )}
              {req.has_special_equip ? (
                <Tag color="purple" style={{ marginInlineEnd: 0 }}>
                  Thiết bị đặc biệt
                </Tag>
              ) : null}
            </div>
            <div className="font-display font-semibold text-[16px] text-ink mt-1 break-words">
              {req.service_name || `Dịch vụ #${req.service_id}`}
            </div>
          </div>

          <Tooltip title={mapped.inferredInProgress ? 'Theo giờ hẹn của nhân viên' : undefined}>
            {isCompleted ? (
              <Tag
                variant="filled"
                style={{
                  marginInlineEnd: 0,
                  fontSize: 12,
                  background: '#E7F6EE',
                  color: '#0F7A4A',
                  fontWeight: 600,
                }}
              >
                {mapped.label}
              </Tag>
            ) : (
              <Tag color={statusTagColor} style={{ marginInlineEnd: 0, fontSize: 12 }}>
                {mapped.label}
              </Tag>
            )}
          </Tooltip>
        </div>

        {/* Metadata */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[13px] text-ink-soft mb-4">
          <div className="flex items-center gap-2 min-w-0">
            <CalendarOutlined className="text-brand-600 shrink-0" />
            <span className="tabular-nums">
              {formatVnWeekdayDate(req.preferred_start)} · {formatVnTimeOnly(req.preferred_start)} –{' '}
              {formatVnTimeOnly(req.preferred_end)}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <ClockCircleOutlined className="text-lav-700 shrink-0" />
            <span>
              Thời lượng dự kiến:{' '}
              <strong className="tabular-nums">
                {req.predicted_duration ? `khoảng ${req.predicted_duration} phút` : 'Đang tính'}
              </strong>
            </span>
            <Tooltip title="Ước tính bởi hệ thống dựa trên dữ liệu mô phỏng">
              <InfoCircleOutlined
                className="text-muted cursor-help"
                aria-label="Ước tính bởi hệ thống dựa trên dữ liệu mô phỏng"
              />
            </Tooltip>
          </div>
          <div className="flex items-start gap-2 sm:col-span-2 min-w-0">
            <EnvironmentOutlined className="text-brand-600 shrink-0 mt-0.5" />
            <span className="break-words min-w-0">
              {req.address}
              {req.district_code ? ` · Phường ${getWardLabel(req.district_code)}` : ''}
            </span>
          </div>
        </div>

        {/* Assigned Staff Info */}
        {asg ? (
          <div className="mb-4 px-3 py-2.5 rounded-xl bg-brand-50 border border-brand-200 flex flex-wrap items-center justify-between gap-2 text-[13px]">
            <div>
              <span className="text-muted">Nhân viên phụ trách: </span>
              <strong className="text-brand-800">
                {asg.employee_name || `Nhân viên #${asg.employee_id}`}
              </strong>
            </div>
            <div className="text-brand-700 font-medium tabular-nums">
              Giờ hẹn:{' '}
              {sameDayAppointment ? '' : `${formatVnWeekdayDate(asg.scheduled_start)} · `}
              {formatVnTimeOnly(asg.scheduled_start)} – {formatVnTimeOnly(asg.scheduled_end)}
            </div>
          </div>
        ) : null}

        {/* 4-Step Progress Bar */}
        <Steps
          size="small"
          orientation={isMobile ? 'vertical' : 'horizontal'}
          current={mapped.stepIndex}
          items={[
            { title: 'Chờ xử lý' },
            {
              title:
                req.status === 'scheduled' || req.status === 'proposed'
                  ? 'Đã lên lịch'
                  : 'Đã phân công',
            },
            {
              title: mapped.inferredInProgress ? (
                <Tooltip title="Theo giờ hẹn của nhân viên">
                  <span>Đang thực hiện</span>
                </Tooltip>
              ) : (
                'Đang thực hiện'
              ),
            },
            { title: 'Hoàn thành' },
          ]}
        />
      </div>
    );
  };

  // Screen 2: Customer Portal (Form + My Requests)
  return (
    <div className="min-h-screen bg-canvas text-ink overflow-x-hidden">
      <style>{`
        @keyframes portal-new-card-pulse {
          0%, 100% { box-shadow: 0 0 0 0 rgb(26 115 160 / 0); }
          50% { box-shadow: 0 0 0 5px rgb(26 115 160 / 0.22); }
        }
        @media (prefers-reduced-motion: reduce) {
          [style*="portal-new-card-pulse"] { animation: none !important; }
        }
      `}</style>
      {/* Minimal Header */}
      <header className="bg-white border-b border-line sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-brand-600 text-white flex items-center justify-center shrink-0">
              <HeartOutlined style={{ fontSize: 18 }} />
            </div>
            <div className="min-w-0">
              <div className="font-display font-semibold text-[16px] text-brand-800 leading-tight truncate">
                CareFlow – Cổng khách hàng
              </div>
              <div className="text-[12px] text-muted truncate">
                Đặt lịch &amp; theo dõi yêu cầu chăm sóc tại nhà
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-brand-50 border border-brand-200 text-[13px]">
              <UserOutlined className="text-brand-600" />
              <span className="font-semibold text-brand-800">{activeCustomer.full_name}</span>
              <span className="text-muted text-[12px]">({activeCustomer.phone})</span>
            </div>
            <Button
              icon={<SwapOutlined />}
              onClick={handleSwitchAccount}
              aria-label="Đổi tài khoản"
              title={isMobile ? `Đổi tài khoản (${activeCustomer.full_name})` : undefined}
            >
              {isMobile ? null : 'Đổi tài khoản'}
            </Button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Create Service Request Form */}
        <section className="lg:col-span-5">
          <Card
            title={
              <span className="font-display text-brand-800">Tạo yêu cầu dịch vụ</span>
            }
            className="border border-line shadow-sm"
          >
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
              requiredMark={false}
            >
              <Form.Item
                name="service_id"
                label="Dịch vụ chăm sóc"
                rules={[{ required: true, message: 'Vui lòng chọn dịch vụ cần chăm sóc.' }]}
              >
                <ServiceCardPicker services={services} />
              </Form.Item>

              <Form.Item
                name="preferred_date"
                label="Ngày mong muốn"
                rules={[{ required: true, message: 'Vui lòng chọn ngày mong muốn.' }]}
              >
                <DatePicker
                  style={{ width: '100%' }}
                  format="DD/MM/YYYY"
                  placeholder="Chọn ngày"
                  disabledDate={(current) => Boolean(current && current < dayjs().startOf('day'))}
                />
              </Form.Item>

              <div className="grid grid-cols-2 gap-3">
                <Form.Item
                  name="start_time"
                  label="Từ giờ"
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
                  label="Đến giờ"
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
                          return Promise.reject(
                            new Error('Giờ kết thúc phải sau giờ bắt đầu.')
                          );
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

              <div className="flex flex-wrap gap-2 -mt-2 mb-5" aria-label="Chọn nhanh khung giờ">
                {QUICK_SLOTS.map((slot) => {
                  const passed = isTodaySelected && dayjs().hour() >= slot.start;
                  const active =
                    watchedStartTime?.hour() === slot.start &&
                    watchedStartTime?.minute() === 0 &&
                    watchedEndTime?.hour() === slot.end &&
                    watchedEndTime?.minute() === 0;
                  return (
                    <Button
                      key={slot.label}
                      size="small"
                      color={active ? 'primary' : 'default'}
                      variant="outlined"
                      aria-pressed={active}
                      disabled={passed}
                      onClick={() => applyQuickSlot(slot.start, slot.end)}
                    >
                      {slot.label}
                    </Button>
                  );
                })}
              </div>

              {durationWarning ? (
                <Alert
                  type="warning"
                  showIcon
                  message={durationWarning}
                  className="mb-4"
                />
              ) : null}

              <Form.Item
                name="address"
                label="Địa chỉ thực hiện"
                rules={[
                  { required: true, message: 'Vui lòng nhập địa chỉ.' },
                  { whitespace: true, message: 'Địa chỉ không được để trống.' },
                ]}
                extra={
                  addressModifiedFromProfile ? (
                    <span className="text-[12px] text-muted">
                      Toạ độ lấy theo hồ sơ khách hàng (dữ liệu demo)
                    </span>
                  ) : null
                }
              >
                <Input placeholder="Số nhà, tên đường..." />
              </Form.Item>

              <Form.Item
                name="district_code"
                label="Phường (TP. Nha Trang)"
                rules={[{ required: true, message: 'Vui lòng chọn phường.' }]}
              >
                <Select
                  options={NHA_TRANG_WARDS.map((w) => ({
                    value: w.code,
                    label: `Phường ${w.label}`,
                  }))}
                />
              </Form.Item>

              <Form.Item
                name="priority"
                label="Mức độ ưu tiên"
                rules={[{ required: true, message: 'Vui lòng chọn mức độ ưu tiên.' }]}
                extra={
                  <span className="text-[12px] text-muted">
                    Chọn Khẩn cấp khi cần nhân viên đến sớm nhất có thể.
                  </span>
                }
              >
                <Radio.Group optionType="button" buttonStyle="solid">
                  <Radio.Button
                    value={1}
                    style={
                      watchedPriority === 1
                        ? { background: 'var(--color-urgent)', borderColor: 'var(--color-urgent)' }
                        : undefined
                    }
                  >
                    <span
                      className={`font-semibold ${watchedPriority === 1 ? 'text-white' : 'text-urgent'}`}
                    >
                      Khẩn cấp
                    </span>
                  </Radio.Button>
                  <Radio.Button value={2}>Bình thường</Radio.Button>
                  <Radio.Button value={3}>Thấp</Radio.Button>
                </Radio.Group>
              </Form.Item>

              {/* forceRender giữ các Form.Item luôn được mount để vẫn gửi giá trị mặc định khi đang thu gọn */}
              <Collapse
                className="mb-5"
                size="small"
                items={[
                  {
                    key: 'extra',
                    label: 'Thông tin thêm (không bắt buộc)',
                    forceRender: true,
                    children: (
                      <>
                        <Form.Item name="complexity_level" label="Tình trạng người bệnh">
                          <Radio.Group>
                            <Space orientation="vertical" size={4}>
                              <Radio value={1}>Đơn giản</Radio>
                              <Radio value={2}>Cần theo dõi nhiều chỉ số</Radio>
                              <Radio value={3}>Phức tạp / sau phẫu thuật</Radio>
                            </Space>
                          </Radio.Group>
                        </Form.Item>

                        <Form.Item
                          name="has_special_equip"
                          valuePropName="checked"
                          style={{ marginBottom: 0 }}
                        >
                          <Checkbox>Cần mang theo thiết bị y tế đặc biệt</Checkbox>
                        </Form.Item>
                      </>
                    ),
                  },
                ]}
              />

              <Button
                type="primary"
                htmlType="submit"
                size="large"
                block
                icon={<SendOutlined />}
                loading={submitting}
              >
                Gửi yêu cầu
              </Button>
            </Form>
          </Card>
        </section>

        {/* Right: My Requests List & Live Status */}
        <section className="lg:col-span-7 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-white px-4 py-3 rounded-2xl border border-line">
            <div>
              <Title level={5} style={{ margin: 0, color: '#0F4A63' }}>
                Yêu cầu của tôi ({requests.length})
              </Title>
              <Text type="secondary" style={{ fontSize: 12 }}>
                Tự động cập nhật mỗi 10 giây
                {lastUpdatedAt
                  ? ` · Lần cuối: ${lastUpdatedAt.toLocaleTimeString('vi-VN', { hour12: false })}`
                  : ''}
              </Text>
            </div>
            <Button
              icon={<ReloadOutlined />}
              loading={listLoading}
              onClick={() => void loadRequestsAndAssignments(false)}
            >
              Làm mới
            </Button>
          </div>

          {listError ? (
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
          ) : null}

          {listLoading && requests.length === 0 ? (
            <Card className="border border-line">
              <div className="py-12 flex flex-col items-center gap-2">
                <Spin />
                <Text type="secondary">Đang tải yêu cầu của bạn...</Text>
              </div>
            </Card>
          ) : requests.length === 0 ? (
            <Card className="border border-line">
              <Empty
                description={
                  isMobile
                    ? 'Bạn chưa có yêu cầu nào. Điền thông tin ở phía trên để đặt lịch chăm sóc.'
                    : 'Bạn chưa có yêu cầu nào. Điền thông tin bên trái để đặt lịch chăm sóc.'
                }
              />
            </Card>
          ) : (
            <div className="space-y-4">
              {activeRequests.map(renderRequestCard)}
              {completedRequests.length > 0 ? (
                <>
                  <div className="flex items-center gap-3 pt-2" role="separator">
                    <span className="text-[12px] font-semibold uppercase tracking-wide text-muted whitespace-nowrap">
                      Đã hoàn thành ({completedRequests.length})
                    </span>
                    <div className="flex-1 h-px bg-line" />
                  </div>
                  {completedRequests.map(renderRequestCard)}
                </>
              ) : null}
            </div>
          )}
        </section>
      </main>
    </div>
  );
};

export default CustomerPortal;
