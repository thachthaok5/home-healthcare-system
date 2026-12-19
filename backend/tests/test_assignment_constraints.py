"""
Kiểm thử bộ ràng buộc cứng H1–H6 dùng chung (ensure_hard_constraints) cho các đường phân công:
- POST /api/v1/assignments/manual
- POST /api/v1/assignments/{assignment_id}/override
- POST /api/v1/coordinator/resolve-conflict

Ghi chú về H5 (thời gian di chuyển): không đưa thành test cố định ở đây vì khoảng cách/thời gian
di chuyển phụ thuộc vào ma trận tọa độ khách hàng & routing_cache trong DB seed, dễ gây flaky nếu
tọa độ seed thay đổi. Các ràng buộc H2, H3 (ca trực & nghỉ phép), H4 (trùng lịch), H6 (tải ngày)
và kiểm tra end <= start được kiểm thử đầy đủ dưới đây.
"""

from datetime import date, datetime, timedelta, timezone
from typing import List, Optional

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.main import app
from app.models import (
    AIPrediction,
    Assignment,
    Employee,
    EmployeeAvailability,
    LeaveRequest,
    ServiceRequest,
)

VN_TZ = timezone(timedelta(hours=7))
client = TestClient(app)


def _pick_working_date(db: Session) -> date:
    """
    Chọn ngày gần nhất từ ngày mai trở đi không phải Chủ nhật và có lịch làm việc trong DB.
    Nếu DB seed không còn ngày tương lai, lấy ngày làm việc gần nhất có trong EmployeeAvailability.
    """
    today_vn = datetime.now(VN_TZ).date()
    candidate = today_vn + timedelta(days=1)
    for _ in range(14):
        if candidate.weekday() != 6:
            has_avail = db.execute(
                select(EmployeeAvailability.availability_id).where(
                    EmployeeAvailability.date == candidate,
                    EmployeeAvailability.availability_type == "working",
                )
            ).first()
            if has_avail:
                return candidate
        candidate += timedelta(days=1)

    fallback = db.execute(
        select(EmployeeAvailability.date)
        .where(EmployeeAvailability.availability_type == "working")
        .order_by(EmployeeAvailability.date.desc())
    ).scalars().first()
    if fallback and fallback.weekday() != 6:
        return fallback
    return today_vn + timedelta(days=1 if (today_vn + timedelta(days=1)).weekday() != 6 else 2)


def _iso_vn(d: date, hh: int, mm: int) -> str:
    return datetime(d.year, d.month, d.day, hh, mm, tzinfo=VN_TZ).isoformat()


def _create_test_request(d: date, start_hh: int = 8, end_hh: int = 11) -> int:
    res = client.post(
        "/api/v1/service-requests",
        json={
            "customer_id": 1,
            "service_id": 1,
            "preferred_start": _iso_vn(d, start_hh, 0),
            "preferred_end": _iso_vn(d, end_hh, 0),
            "address": "12 Lê Thánh Tôn, Lộc Thọ, Nha Trang",
            "district_code": "LOC_THO",
            "complexity_level": 1,
            "has_special_equip": False,
            "priority": 2,
        },
    )
    assert res.status_code == 201, res.text
    return res.json()["request_id"]


def _find_feasible_employee(request_id: int, start_iso: str, end_iso: str) -> int:
    emp_res = client.get("/api/v1/employees")
    assert emp_res.status_code == 200
    for emp in emp_res.json():
        chk = client.post(
            "/api/v1/schedule/check-feasibility",
            json={
                "request_id": request_id,
                "employee_id": emp["employee_id"],
                "scheduled_start": start_iso,
                "scheduled_end": end_iso,
            },
        )
        if chk.status_code == 200 and chk.json().get("is_feasible") is True:
            return emp["employee_id"]
    pytest.skip("Không tìm thấy nhân viên khả dụng trong DB seed cho khung giờ test")


def _cleanup(
    db: Session,
    assignment_ids: List[int],
    request_ids: List[int],
    leave_ids: Optional[List[int]] = None,
) -> None:
    if assignment_ids:
        db.query(Assignment).filter(Assignment.assignment_id.in_(assignment_ids)).delete(
            synchronize_session=False
        )
    if request_ids:
        db.query(AIPrediction).filter(AIPrediction.request_id.in_(request_ids)).delete(
            synchronize_session=False
        )
        db.query(ServiceRequest).filter(ServiceRequest.request_id.in_(request_ids)).delete(
            synchronize_session=False
        )
    if leave_ids:
        db.query(LeaveRequest).filter(LeaveRequest.leave_id.in_(leave_ids)).delete(
            synchronize_session=False
        )
    db.commit()


def test_manual_assignment_valid_returns_201(db_session: Session):
    target_date = _pick_working_date(db_session)
    req_ids: List[int] = []
    assign_ids: List[int] = []
    try:
        req_id = _create_test_request(target_date)
        req_ids.append(req_id)
        start_iso = _iso_vn(target_date, 8, 0)
        end_iso = _iso_vn(target_date, 9, 0)
        emp_id = _find_feasible_employee(req_id, start_iso, end_iso)

        res = client.post(
            "/api/v1/assignments/manual",
            json={
                "request_id": req_id,
                "employee_id": emp_id,
                "scheduled_start": start_iso,
                "scheduled_end": end_iso,
                "explanation": "Test hợp lệ trong ca sáng",
            },
        )
        assert res.status_code == 201, res.text
        assign_ids.append(res.json()["assignment_id"])
    finally:
        _cleanup(db_session, assign_ids, req_ids)


def test_manual_assignment_outside_shift_lunch_break_returns_400_h3(db_session: Session):
    target_date = _pick_working_date(db_session)
    req_ids: List[int] = []
    try:
        req_id = _create_test_request(target_date, start_hh=8, end_hh=14)
        req_ids.append(req_id)
        emp_id = _find_feasible_employee(
            req_id, _iso_vn(target_date, 8, 0), _iso_vn(target_date, 9, 0)
        )

        res = client.post(
            "/api/v1/assignments/manual",
            json={
                "request_id": req_id,
                "employee_id": emp_id,
                "scheduled_start": _iso_vn(target_date, 12, 0),
                "scheduled_end": _iso_vn(target_date, 13, 0),
            },
        )
        assert res.status_code == 400
        assert res.json()["detail"].startswith("H3")
    finally:
        _cleanup(db_session, [], req_ids)


def test_manual_assignment_end_before_or_equal_start_returns_400(db_session: Session):
    target_date = _pick_working_date(db_session)
    req_ids: List[int] = []
    try:
        req_id = _create_test_request(target_date)
        req_ids.append(req_id)
        emp_id = _find_feasible_employee(
            req_id, _iso_vn(target_date, 8, 0), _iso_vn(target_date, 9, 0)
        )

        res = client.post(
            "/api/v1/assignments/manual",
            json={
                "request_id": req_id,
                "employee_id": emp_id,
                "scheduled_start": _iso_vn(target_date, 9, 0),
                "scheduled_end": _iso_vn(target_date, 9, 0),
            },
        )
        assert res.status_code == 400
    finally:
        _cleanup(db_session, [], req_ids)


def test_manual_assignment_during_approved_leave_returns_400_h3(db_session: Session):
    target_date = _pick_working_date(db_session)
    req_ids: List[int] = []
    leave_ids: List[int] = []
    try:
        req_id = _create_test_request(target_date)
        req_ids.append(req_id)
        start_iso = _iso_vn(target_date, 8, 0)
        end_iso = _iso_vn(target_date, 9, 0)
        emp_id = _find_feasible_employee(req_id, start_iso, end_iso)

        leave = LeaveRequest(
            employee_id=emp_id,
            from_time=datetime(target_date.year, target_date.month, target_date.day, 7, 30, tzinfo=VN_TZ),
            to_time=datetime(target_date.year, target_date.month, target_date.day, 11, 30, tzinfo=VN_TZ),
            status="approved",
            reason="Nghỉ phép test H3",
        )
        db_session.add(leave)
        db_session.commit()
        db_session.refresh(leave)
        leave_ids.append(leave.leave_id)

        res = client.post(
            "/api/v1/assignments/manual",
            json={
                "request_id": req_id,
                "employee_id": emp_id,
                "scheduled_start": start_iso,
                "scheduled_end": end_iso,
            },
        )
        assert res.status_code == 400
        assert res.json()["detail"].startswith("H3")
    finally:
        _cleanup(db_session, [], req_ids, leave_ids)


def test_manual_assignment_overlap_returns_400_h4(db_session: Session):
    target_date = _pick_working_date(db_session)
    req_ids: List[int] = []
    assign_ids: List[int] = []
    try:
        req1 = _create_test_request(target_date)
        req2 = _create_test_request(target_date)
        req_ids.extend([req1, req2])

        start_iso = _iso_vn(target_date, 8, 0)
        end_iso = _iso_vn(target_date, 9, 0)
        emp_id = _find_feasible_employee(req1, start_iso, end_iso)

        res1 = client.post(
            "/api/v1/assignments/manual",
            json={
                "request_id": req1,
                "employee_id": emp_id,
                "scheduled_start": start_iso,
                "scheduled_end": end_iso,
            },
        )
        assert res1.status_code == 201, res1.text
        assign_ids.append(res1.json()["assignment_id"])

        res2 = client.post(
            "/api/v1/assignments/manual",
            json={
                "request_id": req2,
                "employee_id": emp_id,
                "scheduled_start": _iso_vn(target_date, 8, 30),
                "scheduled_end": _iso_vn(target_date, 9, 30),
            },
        )
        assert res2.status_code == 400
        assert res2.json()["detail"].startswith("H4")
    finally:
        _cleanup(db_session, assign_ids, req_ids)


def test_override_shift_15min_same_employee_excludes_self_returns_200(db_session: Session):
    target_date = _pick_working_date(db_session)
    req_ids: List[int] = []
    assign_ids: List[int] = []
    try:
        req_id = _create_test_request(target_date)
        req_ids.append(req_id)
        start_iso = _iso_vn(target_date, 8, 0)
        end_iso = _iso_vn(target_date, 9, 0)
        emp_id = _find_feasible_employee(req_id, start_iso, end_iso)

        res1 = client.post(
            "/api/v1/assignments/manual",
            json={
                "request_id": req_id,
                "employee_id": emp_id,
                "scheduled_start": start_iso,
                "scheduled_end": end_iso,
            },
        )
        assert res1.status_code == 201, res1.text
        aid = res1.json()["assignment_id"]
        assign_ids.append(aid)

        ov = client.post(
            f"/api/v1/assignments/{aid}/override",
            json={
                "confirmed_by": 2,
                "scheduled_start": _iso_vn(target_date, 7, 45),
                "scheduled_end": _iso_vn(target_date, 8, 45),
                "reason_code": "time_constraint",
                "override_notes": "Lùi 15 phút cùng nhân viên",
            },
        )
        assert ov.status_code == 200, ov.text
        assert ov.json()["assignment_status"] == "confirmed"
    finally:
        _cleanup(db_session, assign_ids, req_ids)


def test_override_outside_shift_returns_400_h3(db_session: Session):
    target_date = _pick_working_date(db_session)
    req_ids: List[int] = []
    assign_ids: List[int] = []
    try:
        req_id = _create_test_request(target_date)
        req_ids.append(req_id)
        start_iso = _iso_vn(target_date, 8, 0)
        end_iso = _iso_vn(target_date, 9, 0)
        emp_id = _find_feasible_employee(req_id, start_iso, end_iso)

        res1 = client.post(
            "/api/v1/assignments/manual",
            json={
                "request_id": req_id,
                "employee_id": emp_id,
                "scheduled_start": start_iso,
                "scheduled_end": end_iso,
            },
        )
        assert res1.status_code == 201
        aid = res1.json()["assignment_id"]
        assign_ids.append(aid)

        ov = client.post(
            f"/api/v1/assignments/{aid}/override",
            json={
                "confirmed_by": 2,
                "scheduled_start": _iso_vn(target_date, 12, 0),
                "scheduled_end": _iso_vn(target_date, 13, 0),
                "reason_code": "time_constraint",
            },
        )
        assert ov.status_code == 400
        assert ov.json()["detail"].startswith("H3")
    finally:
        _cleanup(db_session, assign_ids, req_ids)


def test_resolve_conflict_outside_shift_returns_400_h3_and_does_not_mutate_db(db_session: Session):
    target_date = _pick_working_date(db_session)
    req_ids: List[int] = []
    assign_ids: List[int] = []
    try:
        req_id = _create_test_request(target_date)
        req_ids.append(req_id)
        start_iso = _iso_vn(target_date, 8, 0)
        end_iso = _iso_vn(target_date, 9, 0)
        emp_id = _find_feasible_employee(req_id, start_iso, end_iso)

        res1 = client.post(
            "/api/v1/assignments/manual",
            json={
                "request_id": req_id,
                "employee_id": emp_id,
                "scheduled_start": start_iso,
                "scheduled_end": end_iso,
            },
        )
        assert res1.status_code == 201
        aid = res1.json()["assignment_id"]
        assign_ids.append(aid)

        rc = client.post(
            "/api/v1/coordinator/resolve-conflict",
            json={
                "assignment_id": aid,
                "new_start_time": "12:00",
                "new_end_time": "13:00",
            },
        )
        assert rc.status_code == 400
        assert rc.json()["detail"].startswith("H3")

        db_session.expire_all()
        stored = db_session.get(Assignment, aid)
        assert stored is not None
        assert stored.scheduled_start.astimezone(VN_TZ).hour == 8
        assert stored.scheduled_end.astimezone(VN_TZ).hour == 9
    finally:
        _cleanup(db_session, assign_ids, req_ids)


def test_manual_assignment_exceeds_max_daily_minutes_returns_400_h6(db_session: Session):
    target_date = _pick_working_date(db_session)
    req_ids: List[int] = []
    emp_id: Optional[int] = None
    orig_max: Optional[int] = None
    try:
        req_id = _create_test_request(target_date)
        req_ids.append(req_id)
        start_iso = _iso_vn(target_date, 8, 0)
        end_iso = _iso_vn(target_date, 9, 30)
        emp_id = _find_feasible_employee(req_id, start_iso, end_iso)

        emp = db_session.get(Employee, emp_id)
        assert emp is not None
        orig_max = emp.max_daily_minutes
        emp.max_daily_minutes = 60
        db_session.commit()

        res = client.post(
            "/api/v1/assignments/manual",
            json={
                "request_id": req_id,
                "employee_id": emp_id,
                "scheduled_start": start_iso,
                "scheduled_end": end_iso,
            },
        )
        assert res.status_code == 400
        assert res.json()["detail"].startswith("H6")
    finally:
        if emp_id is not None:
            emp = db_session.get(Employee, emp_id)
            if emp is not None:
                emp.max_daily_minutes = orig_max
                db_session.commit()
        _cleanup(db_session, [], req_ids)
