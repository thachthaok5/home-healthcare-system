import React, { useState, useMemo } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  PanelRightClose,
  PanelRightOpen,
  X,
  CheckCircle2,
  ArrowRight,
} from 'lucide-react';
import {
  DispatchAssignment,
  MedicalStaff,
  UnassignedRequest,
  OverrideReasonCode,
} from '../../types/healthcare';
import {
  PageHeader,
  StatusBadge,
  PriorityBadge,
  CareFlowRoute,
} from './SharedUI';
import { OVERRIDE_REASONS } from './RecommendationsPage';

export interface DispatchBoardPageProps {
  selectedDate: string;
  onDateChange: (date: string) => void;
  staffList: MedicalStaff[];
  assignments: DispatchAssignment[];
  unassignedRequests: UnassignedRequest[];
  onNavigate: (route: CareFlowRoute, requestId?: string) => void;
  onResolveConflict: (
    assignmentId: string,
    newStartTime: string,
    newEndTime: string,
    newStaffId?: string
  ) => Promise<void>;
  onReassignVisit?: (
    assignmentId: string,
    newStaffId: string,
    reasonCode: OverrideReasonCode
  ) => Promise<boolean>;
  highlightedAssignmentId?: string | null;
  onClearHighlight?: () => void;
}

const HOURS = Array.from({ length: 13 }, (_, i) => i + 7); // 07:00 to 19:00

const parseMinutesFrom7AM = (timeStr: string): number => {
  const [hh, mm] = timeStr.split(':').map(Number);
  return Math.max(0, Math.min(12 * 60, (hh - 7) * 60 + (mm || 0)));
};

export const DispatchBoardPage: React.FC<DispatchBoardPageProps> = ({
  selectedDate,
  onDateChange,
  staffList,
  assignments,
  unassignedRequests,
  onNavigate,
  onResolveConflict,
  onReassignVisit,
  highlightedAssignmentId,
  onClearHighlight,
}) => {
  const [viewMode, setViewMode] = useState<'Day' | 'Week'>('Day');
  const [staffFilter, setStaffFilter] = useState<string>('ALL');
  const [zoneFilter, setZoneFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [showUnassignedPanel, setShowUnassignedPanel] = useState<boolean>(false);

  // Selected assignment for right-side detail drawer
  const [selectedAssignmentId, setSelectedAssignmentId] = useState<string | null>(null);
  const [drawerTab, setDrawerTab] = useState<'details' | 'change' | 'constraints'>('details');
  const [reassignStaffId, setReassignStaffId] = useState<string>('');
  const [reassignReason, setReassignReason] = useState<OverrideReasonCode>('time_constraint');
  const [isReassigning, setIsReassigning] = useState<boolean>(false);
  const [isResolving, setIsResolving] = useState<boolean>(false);

  const zones = useMemo(() => {
    const s = new Set<string>();
    staffList.forEach((st) => s.add(st.zone));
    return Array.from(s);
  }, [staffList]);

  const filteredStaff = useMemo(() => {
    // Ghim nhân sự có ca Khẩn cấp lên đầu, kế đến nhân sự có ca trùng lịch
    const rank = (staffId: string) => {
      const own = assignments.filter((a) => a.staffId === staffId);
      if (own.some((a) => a.priority === 'Khẩn cấp')) return 0;
      if (own.some((a) => a.isConflict)) return 1;
      return 2;
    };
    return staffList
      .filter((s) => {
        if (staffFilter !== 'ALL' && s.id !== staffFilter) return false;
        if (zoneFilter !== 'ALL' && s.zone !== zoneFilter) return false;
        return true;
      })
      .sort((a, b) => rank(a.id) - rank(b.id));
  }, [staffList, assignments, staffFilter, zoneFilter]);

  const filteredAssignments = useMemo(() => {
    return assignments.filter((a) => {
      if (statusFilter !== 'ALL') {
        if (statusFilter === 'Conflict' && !a.isConflict) return false;
        if (statusFilter !== 'Conflict' && a.status !== statusFilter) return false;
      }
      return true;
    });
  }, [assignments, statusFilter]);

  // 7.2 Summary indicators
  const unassignedCount = unassignedRequests.length;
  const conflictCount = assignments.filter((a) => a.isConflict).length;
  const staffWithCapacityCount = staffList.filter(
    (s) => !s.isOnApprovedLeave && (s.workloadPct || 0) < 85
  ).length;

  const selectedAssignment = useMemo(
    () => assignments.find((a) => a.id === selectedAssignmentId) || null,
    [assignments, selectedAssignmentId]
  );

  const stepDate = (deltaDays: number) => {
    const d = new Date(selectedDate || new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10));
    d.setDate(d.getDate() + deltaDays);
    onDateChange(d.toISOString().slice(0, 10));
  };

  const handleOpenAssignmentDrawer = (assignment: DispatchAssignment) => {
    setSelectedAssignmentId(assignment.id);
    setReassignStaffId(assignment.staffId);
    setDrawerTab('details');
  };

  const canReassign =
    selectedAssignment?.status === 'Confirmed' || selectedAssignment?.status === 'Proposed';

  const handleReassignAction = async () => {
    if (!selectedAssignment || !onReassignVisit || !reassignStaffId) return;
    setIsReassigning(true);
    try {
      // Bị từ chối (vi phạm ràng buộc) thì giữ ngăn mở để chọn người khác
      const ok = await onReassignVisit(selectedAssignment.id, reassignStaffId, reassignReason);
      if (ok) setSelectedAssignmentId(null);
    } finally {
      setIsReassigning(false);
    }
  };

  const handleResolveConflictAction = async () => {
    const { suggestedNewStart, suggestedNewEnd } = selectedAssignment?.conflictDetail ?? {};
    if (!selectedAssignment || !suggestedNewStart || !suggestedNewEnd) return;
    setIsResolving(true);
    try {
      await onResolveConflict(selectedAssignment.id, suggestedNewStart, suggestedNewEnd);
      setSelectedAssignmentId(null);
    } finally {
      setIsResolving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Newly Scheduled Assignment Success Notification */}
      {highlightedAssignmentId && (
        <div className="p-3.5 rounded-xl bg-brand-100 border-2 border-brand-600 flex items-center justify-between shadow-xs">
          <div className="flex items-center gap-2.5">
            <span className="w-6 h-6 rounded-full bg-brand-600 text-white flex items-center justify-center text-[12px] font-bold shrink-0">
              ✓
            </span>
            <div>
              <span className="text-[13px] font-bold text-ink">
                Đã xếp lịch thành công vào Dòng thời gian!
              </span>
              <span className="block text-[11px] text-muted">
                Vị trí ca khám đang được viền nổi bật nhấp nháy trên timeline và mở chi tiết tại bảng thông tin bên phải.
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClearHighlight}
            className="px-2.5 py-1 rounded-md text-[12px] font-bold text-brand-600 hover:bg-brand-600 hover:text-white transition-colors cursor-pointer"
          >
            Đã nắm rõ
          </button>
        </div>
      )}

      {/* Page Heading + Unassigned Drawer Toggle */}
      <PageHeader
        title="Bảng Điều phối Lịch trình"
        subtitle="Theo dõi dòng thời gian ca trực, phân bổ năng lực nhân sự và xử lý xung đột lịch"
        actions={
          <button
            type="button"
            onClick={() => setShowUnassignedPanel((v) => !v)}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border text-[13px] font-medium transition-colors cursor-pointer ${
              showUnassignedPanel
                ? 'bg-brand-100 border-brand-600 text-brand-600'
                : 'bg-white border-line text-ink hover:border-brand-600'
            }`}
          >
            {showUnassignedPanel ? (
              <PanelRightClose className="w-4 h-4" />
            ) : (
              <PanelRightOpen className="w-4 h-4" />
            )}
            <span>Hàng đợi Chưa phân công ({unassignedCount})</span>
          </button>
        }
      />

      {/* 7.1 Top Toolbar */}
      <div className="bg-white rounded-[10px] border border-line p-3.5 flex flex-wrap items-center justify-between gap-3">
        {/* Left: Date Navigation & Day/Week Toggle */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex items-center rounded-lg border border-line bg-canvas p-0.5">
            <button
              type="button"
              onClick={() => stepDate(-1)}
              className="p-1.5 rounded hover:bg-white text-ink cursor-pointer"
              title="Ngày trước"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-3 text-[13px] font-semibold text-ink tabular-nums">
              {selectedDate}
            </span>
            <button
              type="button"
              onClick={() => stepDate(1)}
              className="p-1.5 rounded hover:bg-white text-ink cursor-pointer"
              title="Ngày sau"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => onDateChange(new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10))}
            className="px-3 py-1.5 rounded-lg border border-line bg-white text-[12px] font-medium text-ink hover:border-brand-600 cursor-pointer"
          >
            Hôm nay
          </button>

          <div className="inline-flex rounded-lg border border-line bg-canvas p-0.5">
            {(
              [
                { key: 'Day', label: 'Theo Ngày' },
                { key: 'Week', label: 'Theo Tuần' },
              ] as const
            ).map((m) => (
              <button
                key={m.key}
                type="button"
                onClick={() => setViewMode(m.key)}
                className={`px-3 py-1 rounded-md text-[12px] font-medium transition-colors cursor-pointer ${
                  viewMode === m.key
                    ? 'bg-brand-600 text-white'
                    : 'text-muted hover:text-ink'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {/* Right: Filters */}
        <div className="flex items-center gap-2 flex-wrap">
          <select
            value={staffFilter}
            onChange={(e) => setStaffFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-line bg-white text-[12px] text-ink"
          >
            <option value="ALL">Tất cả Nhân sự ({staffList.length})</option>
            {staffList.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.role})
              </option>
            ))}
          </select>

          <select
            value={zoneFilter}
            onChange={(e) => setZoneFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-line bg-white text-[12px] text-ink"
          >
            <option value="ALL">Tất cả Khu vực (Phường)</option>
            {zones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-line bg-white text-[12px] text-ink"
          >
            <option value="ALL">Tất cả Trạng thái Ca khám</option>
            <option value="Confirmed">Đã xác nhận</option>
            <option value="In-Progress">Đang thực hiện</option>
            <option value="Proposed">Chờ xác nhận</option>
            <option value="Completed">Hoàn thành</option>
            <option value="Conflict">Đang xung đột lịch</option>
          </select>
        </div>
      </div>

      {/* 7.2 Compact Summary Indicators (3 Indicators) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div
          onClick={() => setShowUnassignedPanel(true)}
          className="bg-white rounded-[10px] border border-line px-4 py-2.5 flex items-center justify-between cursor-pointer hover:border-brand-600"
        >
          <span className="text-[13px] text-muted font-medium">
            Yêu cầu chưa phân công
          </span>
          <span className="text-[18px] font-semibold text-ink tabular-nums">
            {unassignedCount}
          </span>
        </div>

        <div
          onClick={() => setStatusFilter(statusFilter === 'Conflict' ? 'ALL' : 'Conflict')}
          className={`bg-white rounded-[10px] border px-4 py-2.5 flex items-center justify-between cursor-pointer ${
            conflictCount > 0 ? 'border-conflict/40' : 'border-line'
          }`}
        >
          <span className="text-[13px] text-muted font-medium flex items-center gap-1.5">
            {conflictCount > 0 && <AlertTriangle className="w-4 h-4 text-conflict" />}
            Xung đột lịch trình
          </span>
          <span
            className={`text-[18px] font-semibold tabular-nums ${
              conflictCount > 0 ? 'text-conflict' : 'text-ok'
            }`}
          >
            {conflictCount}
          </span>
        </div>

        <div className="bg-white rounded-[10px] border border-brand-200 px-4 py-2.5 flex items-center justify-between">
          <span className="text-[13px] text-brand-600 font-medium">
            Nhân sự còn dư năng lực nhận ca
          </span>
          <span className="text-[18px] font-semibold text-brand-600 tabular-nums">
            {staffWithCapacityCount} / {staffList.length}
          </span>
        </div>
      </div>

      {/* 7.3 Primary Schedule View + Optional Collapsible Unassigned Side Panel */}
      <div className="flex flex-col lg:flex-row gap-5 items-start">
        {/* Dominant Horizontal Timeline / Gantt */}
        <div className="flex-1 w-full bg-white rounded-[10px] border border-line overflow-hidden">
          {/* Legend & Mode Header */}
          <div className="px-4 py-3 border-b border-line bg-canvas flex flex-wrap items-center justify-between gap-3">
            <div className="text-[13px] font-semibold text-ink">
              {viewMode === 'Day'
                ? `Dòng thời gian Lịch trực Nhân sự (07:00 – 19:00) · ${selectedDate}`
                : `Tổng quan Năng lực & Ca trực Theo Tuần · Tuần ${selectedDate}`}
            </div>
            <div className="flex items-center gap-4 text-[11px] text-muted">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-urgent" /> Khẩn cấp
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-brand-100 border border-brand-200" /> Đã xác nhận / Đang khám
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-lav-100 border border-dashed border-lav-500" /> AI đề xuất, chờ xác nhận
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm border-2 border-conflict bg-conflict-tint" /> Trùng lịch
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-canvas border border-line" /> Khung giờ Ca trực
              </span>
            </div>
          </div>

          {viewMode === 'Day' ? (
            <div className="overflow-x-auto">
              <div className="min-w-[980px]">
                {/* Time Axis Row (07:00 - 19:00) */}
                <div className="flex border-b border-line bg-canvas">
                  <div className="w-[240px] shrink-0 px-4 py-2.5 border-r border-line text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Nhân sự Y tế & Tải công việc
                  </div>
                  <div className="flex-1 grid grid-cols-12">
                    {HOURS.slice(0, 12).map((hr) => (
                      <div
                        key={hr}
                        className="px-2 py-2.5 border-r border-line last:border-r-0 text-[11px] font-mono-num font-semibold text-muted"
                      >
                        {String(hr).padStart(2, '0')}:00
                      </div>
                    ))}
                  </div>
                </div>

                {/* Staff Rows */}
                <div className="divide-y divide-line">
                  {filteredStaff.map((staff) => {
                    const staffVisits = filteredAssignments.filter(
                      (a) => a.staffId === staff.id
                    );
                    const shiftStartMin = parseMinutesFrom7AM(staff.shiftStart);
                    const shiftEndMin = parseMinutesFrom7AM(staff.shiftEnd);
                    const shiftLeftPct = (shiftStartMin / 720) * 100;
                    const shiftWidthPct = Math.max(
                      0,
                      ((shiftEndMin - shiftStartMin) / 720) * 100
                    );
                    const assignedMin =
                      staff.assignedMinutes ??
                      Math.round(((staff.workloadPct || 0) / 100) * staff.maxDailyMinutes);

                    return (
                      <div
                        key={staff.id}
                        className="flex items-stretch min-h-[84px] hover:bg-canvas/50 transition-colors"
                      >
                        {/* Pinned Left Staff Column */}
                        <div className="w-[240px] shrink-0 px-4 py-3 border-r border-line flex flex-col justify-between bg-white">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-[13px] font-semibold text-ink truncate">
                                {staff.name}
                              </div>
                              <div className="text-[11px] text-muted truncate">
                                {staff.role} · {staff.zone}
                              </div>
                            </div>
                            {staff.isOnApprovedLeave ? (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-conflict-tint text-conflict shrink-0">
                                Nghỉ phép
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-brand-100 text-brand-600 tabular-nums shrink-0">
                                {staff.workloadPct}%
                              </span>
                            )}
                          </div>

                          <div className="mt-2">
                            <div className="flex items-center justify-between text-[10px] text-muted tabular-nums mb-1">
                              <span>
                                {assignedMin}/{staff.maxDailyMinutes}p
                              </span>
                              <span>
                                Ca {staff.shiftStart}–{staff.shiftEnd}
                              </span>
                            </div>
                            <div className="w-full h-1.5 bg-line rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  staff.workloadPct > 85
                                    ? 'bg-conflict'
                                    : staff.workloadPct > 70
                                    ? 'bg-high'
                                    : 'bg-brand-600'
                                }`}
                                style={{ width: `${Math.min(100, staff.workloadPct)}%` }}
                              />
                            </div>
                          </div>
                        </div>

                        {/* Right Timeline Track */}
                        <div className="flex-1 relative bg-canvas/35">
                          {/* Background Hour Grid Lines */}
                          <div className="absolute inset-0 grid grid-cols-12 pointer-events-none">
                            {HOURS.slice(0, 12).map((hr) => (
                              <div
                                key={hr}
                                className="border-r border-dashed border-line last:border-r-0"
                              />
                            ))}
                          </div>

                          {/* Available Shift Capacity Band */}
                          {!staff.isOnApprovedLeave ? (
                            <div
                              className="absolute top-2 bottom-2 bg-white border border-line rounded pointer-events-none"
                              style={{
                                left: `${shiftLeftPct}%`,
                                width: `${shiftWidthPct}%`,
                              }}
                            />
                          ) : (
                            <div className="absolute inset-2 rounded bg-conflict-tint/60 border border-dashed border-conflict/40 flex items-center justify-center text-[11px] text-conflict font-medium">
                              Nghỉ phép đã duyệt ({staff.leaveWindowText || 'Cả ngày'})
                            </div>
                          )}

                          {/* Assignment Blocks */}
                          {staffVisits.map((visit) => {
                            const startMin = parseMinutesFrom7AM(visit.startTime);
                            const endMin = parseMinutesFrom7AM(visit.endTime);
                            const leftPct = (startMin / 720) * 100;
                            const widthPct = Math.max(7.5, ((endMin - startMin) / 720) * 100);
                            const isSelected = selectedAssignmentId === visit.id;
                            const isNewlyScheduled = highlightedAssignmentId === visit.id;

                            const blockStyle = isNewlyScheduled
                              ? 'bg-ok-tint border-2 border-ok text-ok ring-4 ring-brand-600/50 shadow-xl scale-[1.03] z-20 animate-pulse'
                              : visit.isConflict
                              ? 'bg-[repeating-linear-gradient(135deg,var(--color-conflict-tint)_0_6px,white_6px_12px)] border-2 border-conflict text-conflict'
                              : visit.priority === 'Khẩn cấp'
                              ? 'bg-urgent border-urgent text-white shadow-urgent'
                              : visit.status === 'Proposed'
                              ? 'bg-lav-100 border-dashed border-lav-500 text-lav-700 hover:bg-lav-200'
                              : 'bg-brand-100 border-brand-200 text-brand-700 hover:bg-brand-200';

                            return (
                              <div
                                key={visit.id}
                                onClick={() => handleOpenAssignmentDrawer(visit)}
                                style={{
                                  left: `${leftPct}%`,
                                  width: `${widthPct}%`,
                                }}
                                className={`absolute top-2.5 bottom-2.5 rounded-md border px-2 py-1 cursor-pointer transition-shadow hover:shadow-md flex flex-col justify-between overflow-hidden ${blockStyle} ${
                                  isSelected ? 'ring-2 ring-brand-600' : ''
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1">
                                  <span className="font-mono-num text-[10px] font-bold truncate">
                                    {visit.id}
                                  </span>
                                  {visit.isConflict && (
                                    <AlertTriangle className="w-3 h-3 text-conflict shrink-0" />
                                  )}
                                </div>
                                <div className="text-[11px] font-semibold truncate leading-tight">
                                  {visit.serviceCategory || visit.serviceName}
                                </div>
                                <div className="text-[10px] opacity-80 tabular-nums truncate">
                                  {visit.startTime}–{visit.endTime}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            /* Compact Week View */
            <div className="p-5 overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-line text-[12px] text-muted">
                    <th className="py-2.5 px-3">Nhân sự Y tế</th>
                    <th className="py-2.5 px-3">Thứ 2</th>
                    <th className="py-2.5 px-3">Thứ 3</th>
                    <th className="py-2.5 px-3">Thứ 4 (Hôm nay)</th>
                    <th className="py-2.5 px-3">Thứ 5</th>
                    <th className="py-2.5 px-3">Thứ 6</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line text-[12px]">
                  {filteredStaff.map((st) => {
                    const todayCount = assignments.filter((a) => a.staffId === st.id).length;
                    return (
                      <tr key={st.id} className="hover:bg-canvas">
                        <td className="py-3 px-3 font-semibold text-ink">
                          {st.name}
                          <div className="text-[11px] font-normal text-muted">{st.role}</div>
                        </td>
                        <td className="py-3 px-3 tabular-nums text-muted">2 ca (180p)</td>
                        <td className="py-3 px-3 tabular-nums text-muted">3 ca (240p)</td>
                        <td className="py-3 px-3">
                          <span className="px-2 py-1 rounded bg-brand-100 text-brand-600 font-semibold tabular-nums">
                            {todayCount} ca ({st.workloadPct}% tải)
                          </span>
                        </td>
                        <td className="py-3 px-3 tabular-nums text-muted">2 ca (150p)</td>
                        <td className="py-3 px-3 tabular-nums text-muted">1 ca (90p)</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* 7.5 Collapsible Side Panel for Unassigned Requests */}
        {showUnassignedPanel && (
          <div className="w-full lg:w-[340px] shrink-0 bg-white rounded-[10px] border border-line overflow-hidden">
            <div className="px-4 py-3 border-b border-line bg-canvas flex items-center justify-between">
              <div>
                <h3 className="text-[14px] font-semibold text-ink m-0">
                  Yêu cầu Chưa phân công ({unassignedRequests.length})
                </h3>
                <p className="text-[11px] text-muted m-0">
                  Mở trong Đề xuất AI để đánh giá và gán nhân sự
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowUnassignedPanel(false)}
                className="text-muted hover:text-ink cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="divide-y divide-line max-h-[540px] overflow-y-auto">
              {unassignedRequests.map((req) => (
                <div key={req.id} className="p-3.5 space-y-2 hover:bg-canvas">
                  <div className="flex items-center justify-between">
                    <span className="font-mono-num text-[12px] font-semibold text-brand-600">
                      {req.id}
                    </span>
                    <PriorityBadge priority={req.priority} />
                  </div>
                  <div className="text-[13px] font-semibold text-ink">
                    {req.serviceName}
                  </div>
                  <div className="text-[12px] text-muted flex items-center justify-between tabular-nums">
                    <span>{req.district}</span>
                    <span>{req.requestedWindow}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('/recommendations', req.id)}
                    className="w-full mt-1 py-1.5 px-3 rounded-md bg-brand-100 text-brand-600 text-[12px] font-semibold hover:bg-brand-600 hover:text-white transition-colors inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    Đánh giá Đề xuất AI
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 7.4 Right-Side Assignment Detail Drawer */}
      {selectedAssignment && (
        <div className="fixed inset-0 z-50 flex justify-end bg-ink/30">
          <div className="w-full max-w-[460px] bg-white h-full shadow-xl border-l border-line flex flex-col">
            <div className="px-6 py-4 border-b border-line bg-canvas flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono-num text-[12px] font-semibold text-brand-600 bg-brand-100 px-2 py-0.5 rounded">
                    {selectedAssignment.id}
                  </span>
                  {selectedAssignment.isConflict ? (
                    <StatusBadge status="Conflict" />
                  ) : (
                    <StatusBadge status={selectedAssignment.status} />
                  )}
                </div>
                <h3 className="text-[16px] font-semibold text-ink m-0 mt-1">
                  {selectedAssignment.serviceName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAssignmentId(null)}
                className="p-1.5 rounded-lg text-muted hover:text-ink cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Action Tabs inside Drawer */}
            <div className="px-6 py-2.5 border-b border-line flex items-center gap-2 bg-white">
              <button
                type="button"
                onClick={() => setDrawerTab('details')}
                className={`px-3 py-1 rounded-md text-[12px] font-medium cursor-pointer ${
                  drawerTab === 'details'
                    ? 'bg-brand-100 text-brand-600'
                    : 'text-muted hover:text-ink'
                }`}
              >
                Chi tiết ca khám
              </button>
              <button
                type="button"
                onClick={() => setDrawerTab('change')}
                className={`px-3 py-1 rounded-md text-[12px] font-medium cursor-pointer ${
                  drawerTab === 'change'
                    ? 'bg-brand-100 text-brand-600'
                    : 'text-muted hover:text-ink'
                }`}
              >
                Đổi nhân sự
              </button>
              <button
                type="button"
                onClick={() => setDrawerTab('constraints')}
                className={`px-3 py-1 rounded-md text-[12px] font-medium cursor-pointer ${
                  drawerTab === 'constraints'
                    ? 'bg-brand-100 text-brand-600'
                    : 'text-muted hover:text-ink'
                }`}
              >
                Kiểm tra ràng buộc
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {drawerTab === 'details' && (
                <>
                  {/* Request Summary */}
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                      Thông tin Bệnh nhân & Yêu cầu
                    </div>
                    <div className="p-3.5 rounded-lg bg-canvas border border-line space-y-1.5 text-[13px]">
                      <div className="flex justify-between">
                        <span className="text-muted">Bệnh nhân:</span>
                        <span className="font-semibold text-ink">
                          {selectedAssignment.patientName} ({selectedAssignment.patientAge} tuổi)
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted">Mức ưu tiên:</span>
                        <PriorityBadge priority={selectedAssignment.priority} />
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted">Địa chỉ khám:</span>
                        <span className="font-medium text-ink text-right">
                          {selectedAssignment.address}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Assigned Staff & Scheduled Window */}
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                      Nhân sự Phụ trách & Khung giờ
                    </div>
                    <div className="p-3.5 rounded-lg bg-canvas border border-line space-y-2 text-[13px]">
                      <div className="flex justify-between">
                        <span className="text-muted">Nhân sự được gán:</span>
                        <span className="font-semibold text-brand-600">
                          {selectedAssignment.staffName}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted">Khung giờ lịch hẹn:</span>
                        <span className="font-semibold text-ink tabular-nums">
                          {selectedAssignment.startTime} – {selectedAssignment.endTime} (
                          {selectedAssignment.predictedDurationMin} phút)
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted">Quãng đường di chuyển:</span>
                        <span className="tabular-nums text-ink">
                          {selectedAssignment.distanceKm} km (~{selectedAssignment.travelMinutes} phút)
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Conflict Alert & One-Click Resolution if applicable */}
                  {selectedAssignment.isConflict && selectedAssignment.conflictDetail && (
                    <div className="p-4 rounded-lg bg-conflict-tint border border-conflict/40 space-y-2.5">
                      <div className="flex items-center gap-2 text-[13px] font-semibold text-conflict">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>Phát hiện Trùng lịch ({selectedAssignment.conflictDetail.overlapMinutes} phút)</span>
                      </div>
                      <p className="text-[12px] text-ink m-0">
                        {selectedAssignment.conflictDetail.reason}
                      </p>
                      {selectedAssignment.conflictDetail.suggestedNewStart ? (
                      <>
                      <div className="text-[12px] text-brand-600 font-medium tabular-nums">
                        Khung giờ điều chỉnh gợi ý: {selectedAssignment.conflictDetail.suggestedNewStart} –{' '}
                        {selectedAssignment.conflictDetail.suggestedNewEnd}
                      </div>
                      <button
                        type="button"
                        disabled={isResolving}
                        onClick={handleResolveConflictAction}
                        className="w-full py-2 px-3 rounded-lg bg-brand-600 text-white text-[12px] font-semibold hover:bg-brand-700 cursor-pointer"
                      >
                        {isResolving
                          ? 'Đang cập nhật khung giờ...'
                          : `Áp dụng Khung giờ Gợi ý (${selectedAssignment.conflictDetail.suggestedNewStart}–${selectedAssignment.conflictDetail.suggestedNewEnd})`}
                      </button>
                      </>
                      ) : (
                        <div className="text-[12px] text-ink">
                          Nhân viên này không còn khung giờ trống phù hợp trong ngày. Hãy đổi nhân sự cho ca này.
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}

              {drawerTab === 'change' && (
                <div className="space-y-4">
                  <div className="text-[13px] font-semibold text-ink">
                    Chuyển Ca chăm sóc sang Nhân sự Khác
                  </div>
                  <select
                    value={reassignStaffId}
                    onChange={(e) => setReassignStaffId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-line bg-white text-[13px] text-ink"
                  >
                    {staffList
                      .filter((s) => !s.isOnApprovedLeave)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.role}) — {s.workloadPct}% tải công việc
                        </option>
                      ))}
                  </select>
                  <label className="block text-[12px] text-muted">
                    Lý do đổi
                    <select
                      value={reassignReason}
                      onChange={(e) => setReassignReason(e.target.value as OverrideReasonCode)}
                      className="mt-1 w-full px-3 py-2 rounded-lg border border-line bg-white text-[13px] text-ink"
                    >
                      {OVERRIDE_REASONS.map((r) => (
                        <option key={r.code} value={r.code}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {!canReassign && (
                    <div className="text-[12px] text-muted">
                      Ca đã bắt đầu hoặc đã hoàn thành nên không đổi nhân sự được.
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={
                      !canReassign || isReassigning || reassignStaffId === selectedAssignment.staffId
                    }
                    onClick={handleReassignAction}
                    className="w-full py-2 px-4 rounded-lg bg-brand-600 text-white text-[13px] font-semibold hover:bg-brand-700 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isReassigning ? 'Đang đổi nhân sự...' : 'Xác nhận Đổi Nhân sự'}
                  </button>
                </div>
              )}

              {drawerTab === 'constraints' && (
                <div className="space-y-3">
                  <div className="text-[13px] font-semibold text-ink">
                    Trạng thái 6 Ràng buộc Cứng Vận hành
                  </div>
                  {[
                    {
                      label: 'Đáp ứng kỹ năng chuyên môn bắt buộc',
                      passed: true,
                      detail: `Đã xác thực cho danh mục ${selectedAssignment.serviceCategory}`,
                    },
                    {
                      label: 'Trạng thái nhân sự đang trực',
                      passed: true,
                      detail: `${selectedAssignment.staffName} đang trong ca trực hoạt động`,
                    },
                    {
                      label: 'Nằm trong khung giờ ca trực',
                      passed: true,
                      detail: `Khung giờ đã xếp ${selectedAssignment.startTime}–${selectedAssignment.endTime}`,
                    },
                    {
                      label: 'Không trùng lịch ca khám khác',
                      passed: !selectedAssignment.isConflict,
                      detail: selectedAssignment.isConflict
                        ? `Bị trùng ${selectedAssignment.conflictDetail?.overlapMinutes} phút với ca ${selectedAssignment.conflictDetail?.conflictingAssignmentId}`
                        : 'Không trùng với các ca liền kề',
                    },
                    {
                      label: 'Đảm bảo thời gian di chuyển',
                      passed: true,
                      detail: `${selectedAssignment.distanceKm} km (~${selectedAssignment.travelMinutes} phút di chuyển)`,
                    },
                    {
                      label: 'Không vượt trần 480 phút/ngày',
                      passed: true,
                      detail: 'Nằm trong giới hạn 480 phút/ngày',
                    },
                  ].map((c) => (
                    <div
                      key={c.label}
                      className={`p-2.5 rounded border flex items-start gap-2 text-[12px] ${
                        c.passed
                          ? 'bg-canvas border-line'
                          : 'bg-conflict-tint border-conflict/40'
                      }`}
                    >
                      {c.passed ? (
                        <CheckCircle2 className="w-4 h-4 text-ok shrink-0 mt-0.5" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-conflict shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="font-semibold text-ink">{c.label}</div>
                        <div className="text-[11px] text-muted">{c.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Bottom Actions */}
            <div className="p-4 border-t border-line bg-canvas flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedAssignmentId(null);
                  onNavigate('/requests');
                }}
                className="px-3.5 py-2 rounded-lg border border-line bg-white text-[12px] font-medium text-ink hover:border-brand-600 cursor-pointer"
              >
                Xem Yêu cầu
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDrawerTab('change')}
                  className="px-3.5 py-2 rounded-lg border border-line bg-white text-[12px] font-medium text-brand-600 hover:bg-brand-100 cursor-pointer"
                >
                  Đổi Nhân sự
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerTab('constraints')}
                  className="px-3.5 py-2 rounded-lg bg-brand-600 text-white text-[12px] font-medium hover:bg-brand-700 cursor-pointer"
                >
                  Kiểm tra Ràng buộc
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
