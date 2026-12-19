import dayjs from 'dayjs';
import type { PortalAssignment } from './portalApi';

export interface MappedRequestStatus {
  /** Index 0..3 for antd Steps (current prop) */
  stepIndex: number;
  /** Label displayed in badge / step */
  label: string;
  /** True when step 3 (Đang thực hiện) is inferred client-side from assignment window */
  inferredInProgress: boolean;
  /** Badge tone */
  tone: 'neutral' | 'brand' | 'ok' | 'warning';
}

/**
 * Ánh xạ trạng thái backend -> bước tiến trình 4 bước trên Cổng khách hàng:
 *   Bước 0 (1): Chờ xử lý (pending)
 *   Bước 1 (2): Đã lên lịch / Đã phân công (scheduled, proposed, assigned, confirmed)
 *               - Nếu assigned/confirmed và giờ hiện tại nằm trong [scheduled_start, scheduled_end]:
 *                 vẫn GIỮ ở bước 1 (Đã phân công), nhãn badge "Dự kiến đang thực hiện", inferredInProgress: true, tone "neutral".
 *   Bước 2 (3): Đang thực hiện (chỉ khi backend trả in_progress)
 *   Bước 3 (4): Hoàn thành (completed)
 *   Giá trị lạ khác: giữ nguyên văn, đặt ở bước 0 (1).
 */
export function mapRequestStatusToStep(
  rawStatus: string,
  assignment?: PortalAssignment | null,
  nowMs: number = Date.now()
): MappedRequestStatus {
  const normalized = (rawStatus || '').trim().toLowerCase();

  if (normalized === 'completed') {
    return {
      stepIndex: 3,
      label: 'Hoàn thành',
      inferredInProgress: false,
      tone: 'ok',
    };
  }

  if (normalized === 'in_progress') {
    return {
      stepIndex: 2,
      label: 'Đang thực hiện',
      inferredInProgress: false,
      tone: 'brand',
    };
  }

  if (normalized === 'assigned' || normalized === 'confirmed') {
    // Theo lịch hẹn, nhân viên dự kiến đang chăm sóc -> giữ bước 2 (index 1) với nhãn "Dự kiến đang thực hiện"
    if (assignment?.scheduled_start && assignment?.scheduled_end) {
      const startMs = dayjs(assignment.scheduled_start).valueOf();
      const endMs = dayjs(assignment.scheduled_end).valueOf();
      if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && nowMs >= startMs && nowMs <= endMs) {
        return {
          stepIndex: 1,
          label: 'Dự kiến đang thực hiện',
          inferredInProgress: true,
          tone: 'neutral',
        };
      }
    }
    return {
      stepIndex: 1,
      label: 'Đã phân công',
      inferredInProgress: false,
      tone: 'brand',
    };
  }

  if (normalized === 'scheduled' || normalized === 'proposed') {
    return {
      stepIndex: 1,
      label: 'Đã lên lịch',
      inferredInProgress: false,
      tone: 'brand',
    };
  }

  if (normalized === 'pending') {
    return {
      stepIndex: 0,
      label: 'Chờ xử lý',
      inferredInProgress: false,
      tone: 'warning',
    };
  }

  return {
    stepIndex: 0,
    label: rawStatus || 'Chờ xử lý',
    inferredInProgress: false,
    tone: 'neutral',
  };
}

export function getPriorityMeta(priority: number): {
  label: string;
  isUrgent: boolean;
  isLow: boolean;
} {
  // Theo backend/app/models/demand.py: 1 = Khẩn cấp, 2 = Bình thường, 3 = Thấp
  if (priority === 1) {
    return { label: 'Khẩn cấp', isUrgent: true, isLow: false };
  }
  if (priority === 3) {
    return { label: 'Thấp', isUrgent: false, isLow: true };
  }
  return { label: 'Bình thường', isUrgent: false, isLow: false };
}
