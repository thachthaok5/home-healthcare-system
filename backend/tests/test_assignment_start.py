"""
Kiểm thử API POST /api/v1/assignments/{assignment_id}/start và quy tắc khóa địa chỉ hồ sơ
khi tạo Service Request (POST /api/v1/service-requests).
"""

from datetime import datetime, timedelta
from typing import List

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.main import app
from app.models import AIPrediction, Assignment, Customer, ServiceRequest, ServiceResult
from tests.conftest import VN_TZ, pick_working_date, vn_dt

# Mặc định gửi token coordinator1: các API nghiệp vụ đều yêu cầu đăng nhập
from tests.conftest import coordinator_client  # noqa: E402

client = coordinator_client()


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
    pytest.skip("Không tìm thấy nhân viên khả dụng trong DB seed")


def _cleanup(
    db: Session,
    assignment_ids: List[int],
    request_ids: List[int],
) -> None:
    if assignment_ids:
        db.query(ServiceResult).filter(ServiceResult.assignment_id.in_(assignment_ids)).delete(
            synchronize_session=False
        )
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
    db.commit()


def test_start_assignment_lifecycle_and_errors(db_session: Session):
    target_date = pick_working_date(db_session)
    req_ids: List[int] = []
    assign_ids: List[int] = []
    try:
        start_dt = vn_dt(target_date, 8, 0)
        end_dt = vn_dt(target_date, 9, 0)
        pref_end_dt = vn_dt(target_date, 10, 0)

        # 1. Tạo request
        req_res = client.post(
            "/api/v1/service-requests",
            json={
                "customer_id": 1,
                "service_id": 1,
                "preferred_start": start_dt.isoformat(),
                "preferred_end": pref_end_dt.isoformat(),
                "address": "12 Lê Thánh Tôn, Lộc Thọ, Nha Trang",
                "district_code": "LOC_THO",
                "complexity_level": 1,
                "has_special_equip": False,
                "priority": 2,
            },
        )
        assert req_res.status_code == 201, req_res.text
        req_id = req_res.json()["request_id"]
        req_ids.append(req_id)

        emp_id = _find_feasible_employee(req_id, start_dt.isoformat(), end_dt.isoformat())

        # 2. Tạo manual assignment (status = proposed)
        asg_res = client.post(
            "/api/v1/assignments/manual",
            json={
                "request_id": req_id,
                "employee_id": emp_id,
                "scheduled_start": start_dt.isoformat(),
                "scheduled_end": end_dt.isoformat(),
            },
        )
        assert asg_res.status_code == 201, asg_res.text
        aid = asg_res.json()["assignment_id"]
        assign_ids.append(aid)

        # Start khi còn proposed -> 400
        start_proposed = client.post(f"/api/v1/assignments/{aid}/start")
        assert start_proposed.status_code == 400

        # 3. Confirm -> Start -> 200 & request status == in_progress
        conf = client.post(
            f"/api/v1/assignments/{aid}/confirm",
            json={"confirmed_by": 2},
        )
        assert conf.status_code == 200, conf.text

        start_ok = client.post(f"/api/v1/assignments/{aid}/start")
        assert start_ok.status_code == 200, start_ok.text
        assert start_ok.json()["assignment_status"] == "confirmed"

        sr_get = client.get(f"/api/v1/service-requests/{req_id}")
        assert sr_get.status_code == 200
        assert sr_get.json()["status"] == "in_progress"

        # 4. Gọi start lần hai -> 400
        start_twice = client.post(f"/api/v1/assignments/{aid}/start")
        assert start_twice.status_code == 400

        # 5. Ghi nhận result -> completed; gọi start lại -> 400
        res_out = client.post(
            f"/api/v1/assignments/{aid}/result",
            json={
                "actual_start": start_dt.isoformat(),
                "actual_end": end_dt.isoformat(),
                "status_outcome": "successful",
                "travel_minutes": 10,
            },
        )
        assert res_out.status_code == 200, res_out.text

        sr_done = client.get(f"/api/v1/service-requests/{req_id}")
        assert sr_done.status_code == 200
        assert sr_done.json()["status"] == "completed"

        start_completed = client.post(f"/api/v1/assignments/{aid}/start")
        assert start_completed.status_code == 400

        # 6. Start ID không tồn tại -> 404
        start_404 = client.post("/api/v1/assignments/99999999/start")
        assert start_404.status_code == 404
    finally:
        _cleanup(db_session, assign_ids, req_ids)


def test_create_service_request_locks_address_to_customer_profile(db_session: Session):
    target_date = pick_working_date(db_session)
    req_ids: List[int] = []
    try:
        cust = db_session.get(Customer, 1)
        assert cust is not None and cust.lat is not None and cust.lon is not None

        res = client.post(
            "/api/v1/service-requests",
            json={
                "customer_id": 1,
                "service_id": 1,
                "preferred_start": vn_dt(target_date, 8, 0).isoformat(),
                "preferred_end": vn_dt(target_date, 10, 0).isoformat(),
                "address": "999 Địa chỉ giả mạo không khớp hồ sơ",
                "lat": 10.7626,
                "lon": 106.6601,
                "district_code": "LOC_THO",
                "complexity_level": 1,
                "has_special_equip": False,
                "priority": 2,
            },
        )
        assert res.status_code == 201, res.text
        data = res.json()
        req_ids.append(data["request_id"])

        assert data["address"] == cust.address
        assert float(data["lat"]) == pytest.approx(float(cust.lat))
        assert float(data["lon"]) == pytest.approx(float(cust.lon))

        db_session.expire_all()
        stored = db_session.get(ServiceRequest, data["request_id"])
        assert stored is not None
        assert stored.address == cust.address
        assert float(stored.latitude) == pytest.approx(float(cust.latitude))
        assert float(stored.longitude) == pytest.approx(float(cust.longitude))
    finally:
        _cleanup(db_session, [], req_ids)


def test_create_service_request_rejects_sunday_returns_400():
    today_vn = datetime.now(VN_TZ).date()
    days_until_sunday = (6 - today_vn.weekday()) % 7
    if days_until_sunday == 0:
        days_until_sunday = 7
    sunday = today_vn + timedelta(days=days_until_sunday)

    res = client.post(
        "/api/v1/service-requests",
        json={
            "customer_id": 1,
            "service_id": 1,
            "preferred_start": vn_dt(sunday, 8, 0).isoformat(),
            "preferred_end": vn_dt(sunday, 10, 0).isoformat(),
            "address": "12 Lê Thánh Tôn, Lộc Thọ, Nha Trang",
            "district_code": "LOC_THO",
            "complexity_level": 1,
            "has_special_equip": False,
            "priority": 2,
        },
    )
    assert res.status_code == 400
    assert "Chủ nhật" in res.json()["detail"]
