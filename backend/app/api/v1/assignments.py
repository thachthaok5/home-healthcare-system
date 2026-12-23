from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.constraints import (
    cancel_other_proposals, ensure_assignment_editable, ensure_hard_constraints,
    ensure_request_open, lock_request,
)
from app.api.deps import (
    get_db, get_current_user, require_roles, role_of, forbidden,
    require_customer_id, require_employee_id,
    COORDINATOR_ROLES, OFFICE_VIEW_ROLES, STAFF_ROLE, CUSTOMER_ROLE,
)
from app.models import (
    User, Assignment, ServiceRequest, Employee, ServiceResult,
    AIPrediction, Rating
)
from app.schemas.assignment import (
    ManualAssignmentCreate, AssignmentConfirmRequest, AssignmentOverrideRequest,
    ServiceResultRecordRequest, AssignmentOut, ServiceResultOut, RatingCreate,
    OVERRIDE_REASON_METADATA, OverrideReasonCode
)

router = APIRouter(prefix="/assignments", tags=["Assignments & Execution"])

VN_TZ = timezone(timedelta(hours=7))
COORDINATOR_ONLY = [Depends(require_roles(COORDINATOR_ROLES))]


def _ensure_staff_owns(current_user: User, assign: Assignment, db: Session) -> None:
    """Điều phối viên/ADMIN thao tác mọi ca; nhân viên y tế chỉ thao tác ca của mình."""
    role = role_of(current_user)
    if role in COORDINATOR_ROLES:
        return
    if role == STAFF_ROLE:
        if assign.employee_id != require_employee_id(current_user, db):
            raise forbidden("Nhân viên chỉ được thao tác trên ca được phân công cho mình")
        return
    raise forbidden()


@router.get("/override-reasons", dependencies=COORDINATOR_ONLY, summary="Danh mục lý do can thiệp điều phối thủ công (Human-in-the-loop)")
def get_override_reasons():
    """
    Trả về danh mục chuẩn hóa các lý do điều phối viên có thể can thiệp
    thay đổi đề xuất của AI / Solver phục vụ giao diện Dropdown.
    """
    return {
        "success": True,
        "total": len(OVERRIDE_REASON_METADATA),
        "data": OVERRIDE_REASON_METADATA
    }


@router.get("", response_model=List[AssignmentOut], summary="Danh sách phân công nhân sự")
def list_assignments(
    status_filter: Optional[str] = None,
    employee_id: Optional[int] = None,
    target_date: Optional[date] = Query(None, description="Lọc theo ngày làm việc (giờ Việt Nam)"),
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    query = select(Assignment)
    role = role_of(current_user)
    if role == STAFF_ROLE:
        own_emp = require_employee_id(current_user, db)
        if employee_id is not None and employee_id != own_emp:
            raise forbidden("Nhân viên chỉ được xem ca của chính mình")
        employee_id = own_emp
    elif role == CUSTOMER_ROLE:
        own_cust = require_customer_id(current_user, db)
        query = query.join(ServiceRequest, Assignment.request_id == ServiceRequest.request_id).where(
            ServiceRequest.customer_id == own_cust
        )
    elif role not in OFFICE_VIEW_ROLES:
        raise forbidden()
    if target_date:
        day_start = datetime.combine(target_date, time.min, tzinfo=VN_TZ)
        query = query.where(
            Assignment.scheduled_start >= day_start,
            Assignment.scheduled_start < day_start + timedelta(days=1),
        )
    if status_filter:
        query = query.where(Assignment.assignment_status == status_filter)
    else:
        query = query.where(Assignment.assignment_status != "cancelled")
    if role == CUSTOMER_ROLE:
        # Khách chỉ thấy nhân viên sau khi điều phối viên xác nhận (BR09)
        query = query.where(Assignment.assignment_status.not_in(["proposed", "cancelled"]))
    if employee_id:
        query = query.where(Assignment.employee_id == employee_id)
    query = query.order_by(Assignment.scheduled_start.desc()).offset(skip).limit(limit)

    assignments = db.execute(query).scalars().all()
    results = []
    for a in assignments:
        results.append(AssignmentOut(
            assignment_id=a.assignment_id,
            request_id=a.request_id,
            employee_id=a.employee_id,
            employee_name=a.employee.full_name if a.employee else None,
            customer_name=a.request.customer.full_name if a.request and a.request.customer else None,
            service_name=a.request.service.service_name if a.request and a.request.service else None,
            scheduled_start=a.scheduled_start,
            scheduled_end=a.scheduled_end,
            assignment_status=a.assignment_status,
            recommendation_score=a.recommendation_score,
            explanation=a.explanation,
            confirmed_by=a.confirmed_by,
            confirmed_at=a.confirmed_at,
            override_reason=a.override_reason,
            created_at=a.created_at,
            request_status=a.request.status if a.request else None,
            address=a.request.address if a.request else None,
            actual_duration=a.service_result.actual_duration if a.service_result else None,
        ))
    return results


@router.post("/manual", dependencies=COORDINATOR_ONLY, response_model=AssignmentOut, status_code=status.HTTP_201_CREATED, summary="Tạo phân công thủ công (Điều phối viên chỉ định)")
def create_manual_assignment(
    assign_in: ManualAssignmentCreate,
    db: Session = Depends(get_db)
):
    # 1. Kiểm tra request và employee
    sr = lock_request(db, assign_in.request_id)
    if not sr:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy yêu cầu dịch vụ")
    ensure_request_open(db, sr)
    
    emp = db.get(Employee, assign_in.employee_id)
    if not emp:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy nhân viên")
    
    # Lựa chọn của điều phối viên thay cho đề xuất chưa duyệt trước đó của cùng yêu cầu
    cancel_other_proposals(db, sr.request_id)
    scheduled_start, scheduled_end = ensure_hard_constraints(
        db, emp, sr, assign_in.scheduled_start, assign_in.scheduled_end
    )

    # 2. Tìm prediction_id liên kết nếu có
    pred = db.execute(
        select(AIPrediction).where(AIPrediction.request_id == sr.request_id)
    ).scalars().first()

    assign = Assignment(
        request_id=sr.request_id,
        employee_id=emp.employee_id,
        prediction_id=pred.prediction_id if pred else None,
        scheduled_start=scheduled_start,
        scheduled_end=scheduled_end,
        assignment_status="proposed",
        recommendation_score=Decimal("1.0000"),
        explanation=assign_in.explanation
    )
    db.add(assign)
    sr.status = "scheduled"
    db.commit()
    db.refresh(assign)

    return AssignmentOut(
        assignment_id=assign.assignment_id,
        request_id=assign.request_id,
        employee_id=assign.employee_id,
        employee_name=emp.full_name,
        customer_name=sr.customer.full_name if sr.customer else None,
        service_name=sr.service.service_name if sr.service else None,
        scheduled_start=assign.scheduled_start,
        scheduled_end=assign.scheduled_end,
        assignment_status=assign.assignment_status,
        recommendation_score=assign.recommendation_score,
        explanation=assign.explanation,
        confirmed_by=assign.confirmed_by,
        confirmed_at=assign.confirmed_at,
        override_reason=assign.override_reason,
        created_at=assign.created_at
    )


@router.post("/{assignment_id}/confirm", response_model=AssignmentOut, summary="Điều phối viên phê duyệt phân công")
def confirm_assignment(
    assignment_id: int,
    confirm_in: AssignmentConfirmRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(COORDINATOR_ROLES)),
):
    assign = db.get(Assignment, assignment_id)
    if not assign:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phân công")
    
    if assign.assignment_status != "proposed":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Chỉ xác nhận được phân công đang ở trạng thái đề xuất",
        )
    ensure_assignment_editable(db, assign)
    if assign.request:
        cancel_other_proposals(db, assign.request_id, keep_assignment=assign)
        ensure_hard_constraints(
            db, assign.employee, assign.request, assign.scheduled_start, assign.scheduled_end,
            exclude_assignment=assign,
        )
        assign.request.status = "assigned"

    assign.assignment_status = "confirmed"
    assign.confirmed_by = current_user.user_id  # người phê duyệt lấy từ token
    assign.confirmed_at = datetime.now(timezone.utc)
    if confirm_in.reason_code:
        label = next((item["label"] for item in OVERRIDE_REASON_METADATA if item["code"] == confirm_in.reason_code.value), confirm_in.reason_code.value)
        formatted = f"[{confirm_in.reason_code.value.upper()}] {label}"
        if confirm_in.override_notes:
            formatted += f" - {confirm_in.override_notes}"
        assign.override_reason = formatted
    elif confirm_in.override_reason:
        assign.override_reason = confirm_in.override_reason

    db.commit()
    db.refresh(assign)

    return AssignmentOut(
        assignment_id=assign.assignment_id,
        request_id=assign.request_id,
        employee_id=assign.employee_id,
        employee_name=assign.employee.full_name if assign.employee else None,
        customer_name=assign.request.customer.full_name if assign.request and assign.request.customer else None,
        service_name=assign.request.service.service_name if assign.request and assign.request.service else None,
        scheduled_start=assign.scheduled_start,
        scheduled_end=assign.scheduled_end,
        assignment_status=assign.assignment_status,
        recommendation_score=assign.recommendation_score,
        explanation=assign.explanation,
        confirmed_by=assign.confirmed_by,
        confirmed_at=assign.confirmed_at,
        override_reason=assign.override_reason,
        created_at=assign.created_at
    )


@router.post("/{assignment_id}/override", response_model=AssignmentOut, summary="Điều phối viên can thiệp thay đổi phân công (Human-in-the-loop Override)")
def override_assignment(
    assignment_id: int,
    override_in: AssignmentOverrideRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(COORDINATOR_ROLES)),
):
    """
    Cho phép điều phối viên ghi đè (override) quyết định gợi ý của AI/Solver:
    - Thay đổi nhân sự được phân công (kiểm tra trạng thái active, kỹ năng bắt buộc, trùng lịch).
    - Cập nhật thời gian bắt đầu/kết thúc nếu cần.
    - Bắt buộc ghi nhận lý do chuẩn hóa (reason_code) và ghi chú nghiệp vụ (override_notes).
    - Tự động chuyển trạng thái thành confirmed kèm thông tin người phê duyệt.
    """
    assign = db.get(Assignment, assignment_id)
    if not assign:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phân công")

    sr = assign.request
    if not sr:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Phân công không gắn với yêu cầu dịch vụ",
        )
    ensure_assignment_editable(db, assign)
    target_emp_id = override_in.new_employee_id or assign.employee_id
    new_start = override_in.scheduled_start or assign.scheduled_start
    new_end = override_in.scheduled_end or assign.scheduled_end

    # Kiểm tra nhân viên mục tiêu
    emp = db.get(Employee, target_emp_id)
    if not emp:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy nhân viên được chỉ định")

    cancel_other_proposals(db, sr.request_id, keep_assignment=assign)
    new_start, new_end = ensure_hard_constraints(
        db, emp, sr, new_start, new_end, exclude_assignment=assign
    )

    # Cập nhật thông tin phân công
    sr.status = "assigned"
    assign.employee_id = emp.employee_id
    assign.scheduled_start = new_start
    assign.scheduled_end = new_end
    assign.assignment_status = "confirmed"
    assign.confirmed_by = current_user.user_id  # người phê duyệt lấy từ token
    assign.confirmed_at = datetime.now(timezone.utc)

    # Định dạng lý do chuẩn hóa
    label = next((item["label"] for item in OVERRIDE_REASON_METADATA if item["code"] == override_in.reason_code.value), override_in.reason_code.value)
    formatted_reason = f"[{override_in.reason_code.value.upper()}] {label}"
    if override_in.override_notes:
        formatted_reason += f" - Ghi chú: {override_in.override_notes}"
    assign.override_reason = formatted_reason
    assign.explanation = f"Điều phối viên can thiệp thủ công: {formatted_reason}"

    db.commit()
    db.refresh(assign)

    return AssignmentOut(
        assignment_id=assign.assignment_id,
        request_id=assign.request_id,
        employee_id=assign.employee_id,
        employee_name=emp.full_name,
        customer_name=assign.request.customer.full_name if assign.request and assign.request.customer else None,
        service_name=assign.request.service.service_name if assign.request and assign.request.service else None,
        scheduled_start=assign.scheduled_start,
        scheduled_end=assign.scheduled_end,
        assignment_status=assign.assignment_status,
        recommendation_score=assign.recommendation_score,
        explanation=assign.explanation,
        confirmed_by=assign.confirmed_by,
        confirmed_at=assign.confirmed_at,
        override_reason=assign.override_reason,
        created_at=assign.created_at
    )


@router.post(
    "/{assignment_id}/start",
    response_model=AssignmentOut,
    summary="Nhân viên bắt đầu ca (chuyển yêu cầu sang Đang thực hiện)",
)
def start_assignment(
    assignment_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if role_of(current_user) not in COORDINATOR_ROLES and role_of(current_user) != STAFF_ROLE:
        raise forbidden()
    assign = db.get(Assignment, assignment_id)
    if not assign:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy phân công",
        )
    _ensure_staff_owns(current_user, assign, db)

    if assign.assignment_status != "confirmed":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Chỉ bắt đầu được ca đã được điều phối viên xác nhận",
        )

    sr = assign.request
    if not sr:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Phân công không gắn với yêu cầu dịch vụ",
        )

    if sr.status == "in_progress":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Ca này đã bắt đầu",
        )
    if sr.status == "completed":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Ca này đã hoàn thành",
        )
    if sr.status not in ("scheduled", "assigned"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Trạng thái yêu cầu không hợp lệ để bắt đầu ca",
        )

    sr.status = "in_progress"
    db.commit()
    db.refresh(assign)

    return AssignmentOut(
        assignment_id=assign.assignment_id,
        request_id=assign.request_id,
        employee_id=assign.employee_id,
        employee_name=assign.employee.full_name if assign.employee else None,
        customer_name=sr.customer.full_name if sr.customer else None,
        service_name=sr.service.service_name if sr.service else None,
        scheduled_start=assign.scheduled_start,
        scheduled_end=assign.scheduled_end,
        assignment_status=assign.assignment_status,
        recommendation_score=assign.recommendation_score,
        explanation=assign.explanation,
        confirmed_by=assign.confirmed_by,
        confirmed_at=assign.confirmed_at,
        override_reason=assign.override_reason,
        created_at=assign.created_at,
    )


@router.post("/{assignment_id}/result", response_model=ServiceResultOut, summary="Ghi nhận kết quả thực hiện và tính actual_duration")
def record_service_result(
    assignment_id: int,
    res_in: ServiceResultRecordRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if role_of(current_user) not in COORDINATOR_ROLES and role_of(current_user) != STAFF_ROLE:
        raise forbidden()
    assign = db.get(Assignment, assignment_id)
    if not assign:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phân công")
    _ensure_staff_owns(current_user, assign, db)
    
    if assign.assignment_status == "cancelled":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Phân công đã bị thay thế, không thể ghi kết quả"
        )

    # Tính actual_duration = actual_end - actual_start (phút)
    duration_delta = res_in.actual_end - res_in.actual_start
    actual_mins = int(duration_delta.total_seconds() / 60)
    if actual_mins <= 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Thời gian kết thúc thực tế phải sau thời gian bắt đầu")

    # Kiểm tra đã có result chưa (vì UNIQUE(assignment_id))
    existing_result = db.execute(
        select(ServiceResult).where(ServiceResult.assignment_id == assignment_id)
    ).scalar_one_or_none()

    if existing_result:
        existing_result.actual_start = res_in.actual_start
        existing_result.actual_end = res_in.actual_end
        existing_result.actual_duration = actual_mins
        existing_result.status_outcome = res_in.status_outcome
        existing_result.travel_minutes = res_in.travel_minutes
        existing_result.outcome = res_in.outcome
        existing_result.notes = res_in.notes
        sr_res = existing_result
    else:
        sr_res = ServiceResult(
            assignment_id=assignment_id,
            actual_start=res_in.actual_start,
            actual_end=res_in.actual_end,
            actual_duration=actual_mins,  # TARGET CHO ML HUẤN LUYỆN
            status_outcome=res_in.status_outcome,
            travel_minutes=res_in.travel_minutes,
            outcome=res_in.outcome,
            notes=res_in.notes
        )
        db.add(sr_res)
    
    assign.assignment_status = "completed"
    if assign.request:
        assign.request.status = "completed"

    db.commit()
    db.refresh(sr_res)
    return sr_res


@router.post("/{assignment_id}/rate", status_code=status.HTTP_201_CREATED, summary="Đánh giá chất lượng dịch vụ (Rating)")
def rate_assignment(
    assignment_id: int,
    rate_in: RatingCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    role = role_of(current_user)
    if role not in COORDINATOR_ROLES and role != CUSTOMER_ROLE:
        raise forbidden()
    assign = db.get(Assignment, assignment_id)
    if not assign:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phân công")
    if role == CUSTOMER_ROLE and (
        not assign.request or assign.request.customer_id != require_customer_id(current_user, db)
    ):
        raise forbidden("Khách hàng chỉ được đánh giá ca thuộc yêu cầu của mình")
    
    # Kiểm tra đã đánh giá chưa (UNIQUE(assignment_id))
    existing_rating = db.execute(
        select(Rating).where(Rating.assignment_id == assignment_id)
    ).scalar_one_or_none()

    if existing_rating:
        existing_rating.score = rate_in.score
        existing_rating.comment = rate_in.comment
        r_obj = existing_rating
    else:
        r_obj = Rating(
            assignment_id=assignment_id,
            score=rate_in.score,
            comment=rate_in.comment
        )
        db.add(r_obj)
    
    db.commit()
    db.refresh(r_obj)
    return {
        "rating_id": r_obj.rating_id,
        "assignment_id": r_obj.assignment_id,
        "score": r_obj.score,
        "comment": r_obj.comment
    }

