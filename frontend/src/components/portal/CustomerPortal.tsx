import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dayjs, { Dayjs } from 'dayjs';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Checkbox,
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
  ClockCircleOutlined,
  EnvironmentOutlined,
  HeartOutlined,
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

function formatVnDateTime(isoString?: string | null): string {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour12: false,
  }).format(date);
}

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
        preferred_date: dayjs(),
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
        ? ` — AI dự báo thời lượng: ${created.predicted_duration} phút`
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
            <Space direction="vertical" size="middle" style={{ width: '100%' }}>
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

  // Screen 2: Customer Portal (Form + My Requests)
  return (
    <div className="min-h-screen bg-canvas text-ink">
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
            <Button icon={<SwapOutlined />} onClick={handleSwitchAccount}>
              Đổi tài khoản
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
              requiredMark="optional"
            >
              <Form.Item
                name="service_id"
                label="Dịch vụ chăm sóc"
                rules={[{ required: true, message: 'Vui lòng chọn dịch vụ cần chăm sóc.' }]}
              >
                <Select
                  placeholder="Chọn dịch vụ..."
                  optionFilterProp="label"
                  showSearch
                  options={services.map((s) => ({
                    value: s.service_id,
                    label: `${s.service_name} (${s.default_duration} phút)`,
                  }))}
                  optionRender={(option) => {
                    const srv = services.find((s) => s.service_id === option.value);
                    if (!srv) return option.label;
                    return (
                      <div className="py-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-ink">{srv.service_name}</span>
                          <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                            {srv.default_duration} phút
                          </Tag>
                        </div>
                        {srv.description ? (
                          <div className="text-xs text-muted whitespace-normal mt-0.5">
                            {srv.description}
                          </div>
                        ) : null}
                      </div>
                    );
                  }}
                />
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
              >
                <Radio.Group optionType="button" buttonStyle="solid">
                  <Radio.Button value={1}>
                    <span className="text-urgent font-semibold">Khẩn cấp</span>
                  </Radio.Button>
                  <Radio.Button value={2}>Bình thường</Radio.Button>
                  <Radio.Button value={3}>Thấp</Radio.Button>
                </Radio.Group>
              </Form.Item>

              <Form.Item
                name="complexity_level"
                label="Mức độ phức tạp"
                extra="1: Cơ bản · 2: Trung bình (theo dõi nhiều chỉ số) · 3: Phức tạp (thủ thuật chuyên sâu)"
              >
                <Radio.Group>
                  <Radio value={1}>Mức 1 (Cơ bản)</Radio>
                  <Radio value={2}>Mức 2 (Trung bình)</Radio>
                  <Radio value={3}>Mức 3 (Phức tạp)</Radio>
                </Radio.Group>
              </Form.Item>

              <Form.Item name="has_special_equip" valuePropName="checked">
                <Checkbox>Cần mang theo thiết bị y tế đặc biệt</Checkbox>
              </Form.Item>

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
              <Empty description="Chưa có yêu cầu dịch vụ nào. Hãy tạo yêu cầu ở biểu mẫu bên cạnh." />
            </Card>
          ) : (
            <div className="space-y-4">
              {requests.map((req) => {
                const asg = assignmentByRequestId.get(req.request_id);
                const mapped = mapRequestStatusToStep(req.status, asg);
                const prio = getPriorityMeta(req.priority);
                const isHighlighted = highlightedRequestId === req.request_id;

                const statusTagColor =
                  mapped.tone === 'ok'
                    ? 'success'
                    : mapped.tone === 'brand'
                    ? 'processing'
                    : mapped.tone === 'warning'
                    ? 'warning'
                    : 'default';

                return (
                  <div
                    key={req.request_id}
                    ref={(el) => {
                      requestCardRefs.current[req.request_id] = el;
                    }}
                    className={`bg-white rounded-2xl border p-4 sm:p-5 transition-all ${
                      prio.isUrgent
                        ? 'border-line border-l-4 border-l-urgent'
                        : isHighlighted
                        ? 'border-brand-600 ring-2 ring-brand-200'
                        : 'border-line'
                    }`}
                  >
                    {/* Card Header */}
                    <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
                      <div>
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
                        <div className="font-display font-semibold text-[16px] text-ink mt-1">
                          {req.service_name || `Dịch vụ #${req.service_id}`}
                        </div>
                      </div>

                      <Tooltip
                        title={mapped.inferredInProgress ? 'Suy ra theo giờ hẹn' : undefined}
                      >
                        <Tag color={statusTagColor} style={{ marginInlineEnd: 0, fontSize: 12 }}>
                          {mapped.label}
                        </Tag>
                      </Tooltip>
                    </div>

                    {/* Metadata */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[13px] text-ink-soft mb-4">
                      <div className="flex items-center gap-2">
                        <CalendarOutlined className="text-brand-600 shrink-0" />
                        <span className="tabular-nums">
                          {formatVnDateTime(req.preferred_start)} –{' '}
                          {formatVnTimeOnly(req.preferred_end)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <ClockCircleOutlined className="text-lav-700 shrink-0" />
                        <span>
                          Dự báo AI:{' '}
                          <strong className="tabular-nums">
                            {req.predicted_duration ? `${req.predicted_duration} phút` : 'Đang tính'}
                          </strong>
                        </span>
                      </div>
                      <div className="flex items-start gap-2 sm:col-span-2">
                        <EnvironmentOutlined className="text-brand-600 shrink-0 mt-0.5" />
                        <span>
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
                          Giờ hẹn: {formatVnDateTime(asg.scheduled_start)} –{' '}
                          {formatVnTimeOnly(asg.scheduled_end)}
                        </div>
                      </div>
                    ) : null}

                    {/* 4-Step Progress Bar */}
                    <Steps
                      size="small"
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
                            <Tooltip title="Suy ra theo giờ hẹn">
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
              })}
            </div>
          )}
        </section>
      </main>
    </div>
  );
};

export default CustomerPortal;
