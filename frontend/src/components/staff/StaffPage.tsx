import React, { useCallback, useEffect, useState } from 'react';
import { App as AntdApp, Modal } from 'antd';
import { CalendarDays, CheckCircle2, HeartPulse, LogOut, MapPin, Play, RefreshCw } from 'lucide-react';
import { apiFetch, getAuth, logout, readErrorDetail } from '../../lib/api';

/** Ca làm việc của nhân viên (GET /api/v1/assignments, backend tự lọc theo nhân viên đăng nhập). */
interface StaffAssignment {
  assignment_id: number;
  request_id: number;
  employee_id: number;
  customer_name?: string | null;
  service_name?: string | null;
  scheduled_start: string;
  scheduled_end: string;
  assignment_status: string;
  request_status?: string | null;
  address?: string | null;
  actual_duration?: number | null;
}

const VN_TZ = 'Asia/Ho_Chi_Minh';
const START_TIMES_KEY = 'careflow_staff_start_times';

function todayVn(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: VN_TZ }).format(new Date());
}

function hhmmVn(iso: string | Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: VN_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(typeof iso === 'string' ? new Date(iso) : iso);
}

function readStartTimes(): Record<string, string> {
  try {
    return JSON.parse(window.localStorage.getItem(START_TIMES_KEY) || '{}');
  } catch {
    return {};
  }
}

function saveStartTime(assignmentId: number, iso: string): void {
  const all = readStartTimes();
  all[String(assignmentId)] = iso;
  window.localStorage.setItem(START_TIMES_KEY, JSON.stringify(all));
}

function statusMeta(a: StaffAssignment): { label: string; className: string } {
  if (a.assignment_status === 'completed' || a.request_status === 'completed') {
    return { label: 'Đã hoàn thành', className: 'bg-ok-tint text-ok border-ok-line' };
  }
  if (a.request_status === 'in_progress') {
    return { label: 'Đang thực hiện', className: 'bg-sun-100 text-sun-700 border-sun-300' };
  }
  if (a.assignment_status === 'confirmed') {
    return { label: 'Chưa bắt đầu', className: 'bg-brand-50 text-brand-700 border-brand-200' };
  }
  return { label: 'Chờ điều phối xác nhận', className: 'bg-canvas text-muted border-line' };
}

export const StaffPage: React.FC = () => {
  const { message } = AntdApp.useApp();
  const user = getAuth()?.user;
  const [selectedDate, setSelectedDate] = useState<string>(todayVn());
  const [items, setItems] = useState<StaffAssignment[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  // Modal hoàn thành ca
  const [finishing, setFinishing] = useState<StaffAssignment | null>(null);
  const [actualStart, setActualStart] = useState('');
  const [actualEnd, setActualEnd] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/v1/assignments?target_date=${selectedDate}&limit=100`);
      if (!res.ok) throw new Error(await readErrorDetail(res));
      const data: StaffAssignment[] = await res.json();
      data.sort((a, b) => a.scheduled_start.localeCompare(b.scheduled_start));
      setItems(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được danh sách ca.');
    } finally {
      setLoading(false);
    }
  }, [selectedDate]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleStart = async (a: StaffAssignment) => {
    setBusyId(a.assignment_id);
    try {
      const res = await apiFetch(`/api/v1/assignments/${a.assignment_id}/start`, { method: 'POST' });
      if (!res.ok) throw new Error(await readErrorDetail(res));
      saveStartTime(a.assignment_id, new Date().toISOString());
      message.success(`Đã bắt đầu ca #${a.assignment_id}.`);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Không bắt đầu được ca.');
    } finally {
      setBusyId(null);
    }
  };

  const openFinish = (a: StaffAssignment) => {
    const startedIso = readStartTimes()[String(a.assignment_id)];
    setActualStart(hhmmVn(startedIso || a.scheduled_start));
    setActualEnd(hhmmVn(new Date()));
    setNotes('');
    setFinishing(a);
  };

  const toIsoOnDay = (a: StaffAssignment, hhmm: string): string => {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: VN_TZ }).format(new Date(a.scheduled_start));
    return `${day}T${hhmm}:00+07:00`;
  };

  const handleFinish = async () => {
    if (!finishing) return;
    if (!actualStart || !actualEnd) {
      message.error('Vui lòng nhập giờ bắt đầu và giờ kết thúc thực tế.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch(`/api/v1/assignments/${finishing.assignment_id}/result`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actual_start: toIsoOnDay(finishing, actualStart),
          actual_end: toIsoOnDay(finishing, actualEnd),
          status_outcome: 'successful',
          notes: notes.trim() || null,
        }),
      });
      if (!res.ok) throw new Error(await readErrorDetail(res));
      const data: { actual_duration?: number | null } = await res.json();
      message.success(
        `Đã hoàn thành ca #${finishing.assignment_id}. Thời lượng thực tế: ${data.actual_duration ?? '?'} phút.`
      );
      setFinishing(null);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Không ghi nhận được kết quả ca.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <header className="bg-white/90 backdrop-blur border-b border-line sticky top-0 z-20">
        <div className="max-w-[860px] mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-brand-400 to-brand-600 text-white flex items-center justify-center">
              <HeartPulse className="w-4 h-4" />
            </div>
            <span className="font-display font-semibold text-[16px] text-brand-800">CareFlow · Nhân viên</span>
          </div>
          <div className="flex items-center gap-3 min-w-0">
            <span className="hidden sm:block text-[13px] font-semibold text-ink truncate max-w-[220px]">
              {user?.full_name || user?.username}
            </span>
            <button
              type="button"
              onClick={logout}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-line bg-white text-[12px] text-muted hover:text-ink hover:border-brand-600 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Đăng xuất
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-[860px] mx-auto px-4 py-6">
        <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
          <div>
            <h1 className="font-display font-semibold text-[22px] m-0">Ca làm việc của tôi</h1>
            <p className="text-[13px] text-muted m-0 mt-1">
              Bấm "Bắt đầu ca" khi đến nhà khách hàng, "Hoàn thành ca" khi kết thúc.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white border border-line text-[13px]">
              <CalendarDays className="w-4 h-4 text-brand-600" />
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
                className="outline-none bg-transparent tabular-nums"
                aria-label="Chọn ngày"
              />
            </label>
            <button
              type="button"
              onClick={() => void load()}
              className="p-2 rounded-lg border border-line bg-white text-muted hover:text-brand-600 cursor-pointer"
              title="Làm mới"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-brand-600' : ''}`} />
            </button>
          </div>
        </div>

        {error && (
          <div className="mb-4 px-3 py-2 rounded-lg bg-urgent-tint border border-urgent-line text-[13px] text-urgent-ink">
            {error}
          </div>
        )}

        {!loading && items.length === 0 && !error ? (
          <div className="bg-white rounded-xl border border-line p-8 text-center text-[13px] text-muted">
            Không có ca nào trong ngày đã chọn.
          </div>
        ) : (
          <ul className="list-none m-0 p-0 space-y-3">
            {items.map((a) => {
              const st = statusMeta(a);
              const isDone = a.assignment_status === 'completed' || a.request_status === 'completed';
              const isRunning = !isDone && a.request_status === 'in_progress';
              const canStart = !isDone && !isRunning && a.assignment_status === 'confirmed';
              return (
                <li key={a.assignment_id} className="bg-white rounded-xl border border-line p-4 flex flex-wrap gap-4">
                  <div className="w-[92px] shrink-0">
                    <div className="font-display font-semibold text-[16px] tabular-nums">
                      {hhmmVn(a.scheduled_start)}
                    </div>
                    <div className="text-[12px] text-muted tabular-nums">đến {hhmmVn(a.scheduled_end)}</div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[14.5px]">{a.customer_name || `Yêu cầu #${a.request_id}`}</span>
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${st.className}`}>
                        {st.label}
                      </span>
                    </div>
                    <div className="text-[13px] text-ink-soft mt-0.5">{a.service_name}</div>
                    {a.address && (
                      <div className="flex items-start gap-1 text-[12.5px] text-muted mt-1">
                        <MapPin className="w-3.5 h-3.5 mt-[2px] shrink-0" />
                        <span className="break-words">{a.address}</span>
                      </div>
                    )}
                    {isDone && a.actual_duration != null && (
                      <div className="text-[12.5px] text-ok font-semibold mt-1">
                        Thời lượng thực tế: {a.actual_duration} phút
                      </div>
                    )}
                    <div className="text-[11px] text-subtle mt-1 tabular-nums">Mã ca #{a.assignment_id}</div>
                  </div>
                  <div className="flex items-center gap-2 self-center">
                    {canStart && (
                      <button
                        type="button"
                        disabled={busyId === a.assignment_id}
                        onClick={() => void handleStart(a)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-[13px] font-semibold disabled:opacity-60 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Bắt đầu ca
                      </button>
                    )}
                    {isRunning && (
                      <button
                        type="button"
                        onClick={() => openFinish(a)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-ok hover:opacity-90 text-white text-[13px] font-semibold cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Hoàn thành ca
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </main>

      <Modal
        open={finishing !== null}
        title={finishing ? `Hoàn thành ca #${finishing.assignment_id}` : ''}
        okText="Xác nhận hoàn thành"
        cancelText="Huỷ"
        confirmLoading={saving}
        onOk={() => void handleFinish()}
        onCancel={() => setFinishing(null)}
        destroyOnHidden
      >
        {finishing && (
          <div className="space-y-3 pt-1">
            <div className="text-[13px] text-muted">
              {finishing.customer_name} · {finishing.service_name}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="block text-[12.5px] font-semibold text-ink-soft mb-1">Giờ bắt đầu thực tế</span>
                <input
                  type="time"
                  value={actualStart}
                  onChange={(e) => setActualStart(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-line-strong text-[14px] tabular-nums"
                />
              </label>
              <label className="block">
                <span className="block text-[12.5px] font-semibold text-ink-soft mb-1">Giờ kết thúc thực tế</span>
                <input
                  type="time"
                  value={actualEnd}
                  onChange={(e) => setActualEnd(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-line-strong text-[14px] tabular-nums"
                />
              </label>
            </div>
            <label className="block">
              <span className="block text-[12.5px] font-semibold text-ink-soft mb-1">Ghi chú</span>
              <textarea
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-line-strong text-[14px]"
                placeholder="Tình trạng khách hàng, vật tư đã dùng..."
              />
            </label>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default StaffPage;
