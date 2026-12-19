from datetime import datetime, timedelta, timezone
from typing import Optional, Tuple

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.ai.scheduling import SchedulingEngine
from app.models import Assignment, Employee, ServiceRequest

VN_TZ = timezone(timedelta(hours=7))


def _to_vn_tz(dt: datetime) -> datetime:
    if dt.tzinfo is not None:
        return dt.astimezone(VN_TZ)
    return dt.replace(tzinfo=VN_TZ)


def ensure_hard_constraints(
    db: Session,
    employee: Employee,
    request: ServiceRequest,
    start: datetime,
    end: datetime,
    exclude_assignment: Optional[Assignment] = None,
) -> Tuple[datetime, datetime]:
    """
    Kiểm tra đầy đủ 6 ràng buộc cứng (H1–H6) dùng chung SchedulingEngine.check_hard_constraints
    cho mọi endpoint ghi/sửa phân công. Trả về (start, end) đã chuẩn hóa múi giờ UTC+7.
    """
    norm_start = _to_vn_tz(start)
    norm_end = _to_vn_tz(end)

    if norm_end <= norm_start:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Thời gian kết thúc phải sau thời gian bắt đầu",
        )

    old_status: Optional[str] = None
    if exclude_assignment is not None:
        old_status = exclude_assignment.assignment_status
        exclude_assignment.assignment_status = "cancelled"
        db.flush()

    try:
        is_feasible, rejection_reason = SchedulingEngine.check_hard_constraints(
            db, employee, request, norm_start, norm_end
        )
    finally:
        if exclude_assignment is not None and old_status is not None:
            exclude_assignment.assignment_status = old_status
            db.flush()

    if not is_feasible:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=rejection_reason,
        )

    return norm_start, norm_end
