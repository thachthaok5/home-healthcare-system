from datetime import date, datetime, time, timedelta, timezone
from typing import Dict, List, Optional, Tuple

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ai.scheduling import SchedulingEngine
from app.models import Assignment, Employee, ScheduleVersion, ServiceRequest

VN_TZ = timezone(timedelta(hours=7))


def _to_vn_tz(dt: datetime) -> datetime:
    if dt.tzinfo is not None:
        return dt.astimezone(VN_TZ)
    return dt.replace(tzinfo=VN_TZ)


def lock_request(db: Session, request_id: int) -> Optional[ServiceRequest]:
    """Khóa dòng yêu cầu để hai thao tác phân công đồng thời không cùng vượt qua bước kiểm tra."""
    return db.execute(
        select(ServiceRequest)
        .where(ServiceRequest.request_id == request_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one_or_none()


def ensure_request_open(
    db: Session, request: ServiceRequest, exclude_assignment: Optional[Assignment] = None
) -> None:
    """
    Một yêu cầu chỉ có tối đa một phân công đã xác nhận, và yêu cầu đang thực hiện hoặc
    đã hoàn thành thì không được phân công lại. Vi phạm trả về 409.
    """
    if request.status == "completed":
        raise HTTPException(status.HTTP_409_CONFLICT, "Yêu cầu đã hoàn thành, không thể phân công lại")
    if request.status == "in_progress":
        raise HTTPException(status.HTTP_409_CONFLICT, "Ca đang được thực hiện, không thể thay đổi phân công")
    query = select(Assignment).where(
        Assignment.request_id == request.request_id,
        Assignment.assignment_status.in_(["confirmed", "completed"]),
    )
    if exclude_assignment is not None:
        query = query.where(Assignment.assignment_id != exclude_assignment.assignment_id)
    other = db.execute(query).scalars().first()
    if other:
        name = other.employee.full_name if other.employee else f"nhân viên {other.employee_id}"
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"Yêu cầu REQ-{request.request_id} đã được phân công cho {name}. "
            "Muốn đổi người, hãy dùng chức năng Đổi nhân sự",
        )


def ensure_assignment_editable(db: Session, assign: Assignment) -> None:
    """Chỉ ca còn ở trạng thái đề xuất hoặc đã xác nhận (chưa bắt đầu) mới được sửa."""
    if assign.assignment_status not in ("proposed", "confirmed"):
        label = {"completed": "đã hoàn thành", "cancelled": "đã bị thay thế"}.get(
            assign.assignment_status, assign.assignment_status
        )
        raise HTTPException(status.HTTP_409_CONFLICT, f"Phân công {label}, không thể thay đổi")
    if assign.request:
        lock_request(db, assign.request_id)
        ensure_request_open(db, assign.request, exclude_assignment=assign)


def cancel_other_proposals(
    db: Session, request_id: int, keep_assignment: Optional[Assignment] = None
) -> None:
    """Bỏ các đề xuất chưa duyệt khác của cùng yêu cầu khi điều phối viên đã chọn phương án."""
    query = select(Assignment).where(
        Assignment.request_id == request_id, Assignment.assignment_status == "proposed"
    )
    if keep_assignment is not None:
        query = query.where(Assignment.assignment_id != keep_assignment.assignment_id)
    for other in db.execute(query).scalars().all():
        other.assignment_status = "cancelled"
    db.flush()


def supersede_unapplied_plans(
    db: Session, target: date, keep_version_id: Optional[int] = None
) -> None:
    """
    Bỏ đề xuất của các phương án OR-Tools trong ngày chưa được áp dụng, để chỉ còn phương án
    mới nhất. Phân công thủ công (không thuộc phiên bản lịch) được giữ nguyên. Không commit.
    """
    day_start = datetime.combine(target, time.min, tzinfo=VN_TZ)
    query = select(Assignment).where(
        Assignment.assignment_status == "proposed",
        Assignment.schedule_version_id.is_not(None),
        Assignment.scheduled_start >= day_start,
        Assignment.scheduled_start < day_start + timedelta(days=1),
    )
    if keep_version_id is not None:
        query = query.where(Assignment.schedule_version_id != keep_version_id)
    stale: List[Assignment] = list(db.execute(query).scalars().all())
    for a in stale:
        a.assignment_status = "cancelled"
    db.flush()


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


def confirm_schedule_version(
    db: Session, version: ScheduleVersion, user_id: int
) -> Tuple[int, List[Dict[str, str]]]:
    """
    Xác nhận các đề xuất của một phiên bản lịch OR-Tools rồi commit.
    Trả về (số ca đã xác nhận, danh sách yêu cầu bị bỏ ra kèm lý do).
    """
    asgs = db.execute(
        select(Assignment)
        .where(
            Assignment.schedule_version_id == version.schedule_version_id,
            Assignment.assignment_status == "proposed",
        )
        .order_by(Assignment.scheduled_start, Assignment.assignment_id)
    ).scalars().all()
    if not asgs:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Phương án này đã được áp dụng hoặc đã bị thay bằng phương án mới hơn",
        )

    supersede_unapplied_plans(db, version.schedule_date, keep_version_id=version.schedule_version_id)
    now_utc = datetime.now(timezone.utc)
    confirmed = 0
    skipped: List[Dict[str, str]] = []
    for a in asgs:
        # Lịch có thể đã đổi sau khi giải, và bộ giải có thể dời giờ chồng lên ca đã chốt,
        # nên kiểm tra lại từng ca; ca không đạt được bỏ ra để điều phối viên xử lý.
        try:
            lock_request(db, a.request_id)
            ensure_request_open(db, a.request, exclude_assignment=a)
            ensure_hard_constraints(
                db, a.employee, a.request, a.scheduled_start, a.scheduled_end, exclude_assignment=a
            )
        except HTTPException as exc:
            a.assignment_status = "cancelled"
            db.flush()
            skipped.append({"requestId": f"REQ-{a.request_id}", "reason": str(exc.detail)})
            continue
        cancel_other_proposals(db, a.request_id, keep_assignment=a)
        a.assignment_status = "confirmed"
        a.confirmed_by = user_id
        a.confirmed_at = now_utc
        a.request.status = "assigned"
        db.flush()
        confirmed += 1
    db.commit()
    return confirmed, skipped
