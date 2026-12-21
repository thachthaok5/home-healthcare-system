"""
Kiểm thử xác thực JWT và phân quyền API theo vai trò (RBAC).

Đăng nhập thật qua /api/v1/auth/login với tài khoản seed (mật khẩu 123456),
không tắt xác thực bằng dependency_overrides.
"""
from typing import List

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.main import app
from app.models import AIPrediction, Assignment, Customer, Employee, ServiceRequest, User
from tests.conftest import auth_headers, pick_working_date, vn_dt

client = TestClient(app)  # không gắn header mặc định: mỗi test tự chọn tài khoản


def _customer_id_of(db: Session, username: str) -> int:
    cid = db.execute(
        select(Customer.customer_id).join(User, Customer.user_id == User.user_id).where(User.username == username)
    ).scalar_one()
    return cid


def _employee_id_of(db: Session, username: str) -> int:
    return db.execute(
        select(Employee.employee_id).join(User, Employee.user_id == User.user_id).where(User.username == username)
    ).scalar_one()


def _request_payload(customer_id: int, db: Session) -> dict:
    d = pick_working_date(db)
    return {
        "customer_id": customer_id,
        "service_id": 1,
        "preferred_start": vn_dt(d, 8, 0).isoformat(),
        "preferred_end": vn_dt(d, 10, 0).isoformat(),
        "address": "Địa chỉ test RBAC",
        "district_code": "LOC_THO",
        "complexity_level": 1,
        "has_special_equip": False,
        "priority": 2,
    }


def _cleanup(db: Session, assignment_ids: List[int], request_ids: List[int]) -> None:
    if assignment_ids:
        db.query(Assignment).filter(Assignment.assignment_id.in_(assignment_ids)).delete(synchronize_session=False)
    if request_ids:
        db.query(AIPrediction).filter(AIPrediction.request_id.in_(request_ids)).delete(synchronize_session=False)
        db.query(ServiceRequest).filter(ServiceRequest.request_id.in_(request_ids)).delete(synchronize_session=False)
    db.commit()


# --------------------------------------------------------------------------- 1. Đăng nhập
def test_login_success_returns_token_and_role():
    res = client.post("/api/v1/auth/login", json={"username": "coordinator1", "password": "123456"})
    assert res.status_code == 200
    data = res.json()
    assert data["access_token"]
    assert data["token_type"] == "bearer"
    assert data["role_name"] == "COORDINATOR"


def test_login_wrong_password_returns_401():
    res = client.post("/api/v1/auth/login", json={"username": "coordinator1", "password": "sai-mat-khau"})
    assert res.status_code == 401


def test_oauth2_token_endpoint_form_login():
    res = client.post("/api/v1/auth/token", data={"username": "staff1", "password": "123456"})
    assert res.status_code == 200
    assert res.json()["access_token"]


def test_me_returns_role_and_linked_profile_ids(db_session: Session):
    me_cust = client.get("/api/v1/auth/me", headers=auth_headers("cust1")).json()
    assert me_cust["role_name"] == "CUSTOMER"
    assert me_cust["customer_id"] == _customer_id_of(db_session, "cust1")
    assert me_cust["employee_id"] is None
    assert me_cust["full_name"]

    me_staff = client.get("/api/v1/auth/me", headers=auth_headers("staff1")).json()
    assert me_staff["role_name"] == "HEALTHCARE_STAFF"
    assert me_staff["employee_id"] == _employee_id_of(db_session, "staff1")
    assert me_staff["customer_id"] is None

    me_coord = client.get("/api/v1/auth/me", headers=auth_headers("coordinator1")).json()
    assert me_coord["role_name"] == "COORDINATOR"
    assert me_coord["customer_id"] is None and me_coord["employee_id"] is None


# --------------------------------------------------------------------------- 2. 401 / 403 cơ bản
def test_missing_or_invalid_token_returns_401():
    assert client.get("/api/v1/service-requests").status_code == 401
    bad = client.get("/api/v1/service-requests", headers={"Authorization": "Bearer khong-hop-le"})
    assert bad.status_code == 401


def test_public_endpoints_stay_open():
    assert client.get("/health").status_code == 200


def test_customer_cannot_use_coordinator_endpoints():
    h = auth_headers("cust1")
    assign = client.post("/api/v1/coordinator/assign", json={"request_id": 1, "employee_id": 1}, headers=h)
    assert assign.status_code == 403
    assert client.get("/api/v1/customers", headers=h).status_code == 403


# --------------------------------------------------------------------------- 3. Dữ liệu của khách hàng
def test_customer_service_requests_are_scoped_to_self(db_session: Session):
    h = auth_headers("cust1")
    cust1_id = _customer_id_of(db_session, "cust1")
    cust2_id = _customer_id_of(db_session, "cust2")

    other = client.get(f"/api/v1/service-requests?customer_id={cust2_id}", headers=h)
    assert other.status_code == 403

    own = client.get("/api/v1/service-requests", headers=h)
    assert own.status_code == 200
    assert all(r["customer_id"] == cust1_id for r in own.json())

    assert client.get(f"/api/v1/customers/{cust1_id}", headers=h).status_code == 200
    assert client.get(f"/api/v1/customers/{cust2_id}", headers=h).status_code == 403


def test_customer_creates_request_only_for_self(db_session: Session):
    h = auth_headers("cust1")
    cust1_id = _customer_id_of(db_session, "cust1")
    cust2_id = _customer_id_of(db_session, "cust2")
    req_ids: List[int] = []
    try:
        other = client.post("/api/v1/service-requests", json=_request_payload(cust2_id, db_session), headers=h)
        assert other.status_code == 403

        own = client.post("/api/v1/service-requests", json=_request_payload(cust1_id, db_session), headers=h)
        assert own.status_code == 201, own.text
        req_ids.append(own.json()["request_id"])
        assert own.json()["customer_id"] == cust1_id
    finally:
        _cleanup(db_session, [], req_ids)


def test_customer_cannot_read_other_customer_request(db_session: Session):
    cust2_id = _customer_id_of(db_session, "cust2")
    req_ids: List[int] = []
    try:
        created = client.post(
            "/api/v1/service-requests",
            json=_request_payload(cust2_id, db_session),
            headers=auth_headers("coordinator1"),
        )
        assert created.status_code == 201, created.text
        rid = created.json()["request_id"]
        req_ids.append(rid)

        assert client.get(f"/api/v1/service-requests/{rid}", headers=auth_headers("cust1")).status_code == 403
        assert client.get(f"/api/v1/service-requests/{rid}", headers=auth_headers("cust2")).status_code == 200
    finally:
        _cleanup(db_session, [], req_ids)


# --------------------------------------------------------------------------- 4. Ca của nhân viên
def test_staff_can_only_start_own_assignment(db_session: Session):
    cust1_id = _customer_id_of(db_session, "cust1")
    staff1_emp = _employee_id_of(db_session, "staff1")
    req_ids: List[int] = []
    asg_ids: List[int] = []
    try:
        created = client.post(
            "/api/v1/service-requests",
            json=_request_payload(cust1_id, db_session),
            headers=auth_headers("coordinator1"),
        )
        assert created.status_code == 201, created.text
        rid = created.json()["request_id"]
        req_ids.append(rid)

        # Dựng sẵn một ca đã xác nhận cho staff1 (bỏ qua bước xếp lịch để test chỉ kiểm phân quyền)
        sr = db_session.get(ServiceRequest, rid)
        asg = Assignment(
            request_id=rid,
            employee_id=staff1_emp,
            scheduled_start=sr.preferred_start,
            scheduled_end=sr.preferred_end,
            assignment_status="confirmed",
        )
        db_session.add(asg)
        sr.status = "assigned"
        db_session.commit()
        asg_ids.append(asg.assignment_id)

        # staff1 thấy ca này trong danh sách của mình, staff2 thì không
        own_list = client.get("/api/v1/assignments", headers=auth_headers("staff1")).json()
        assert all(a["employee_id"] == staff1_emp for a in own_list)
        other_list = client.get("/api/v1/assignments", headers=auth_headers("staff2")).json()
        assert all(a["assignment_id"] != asg.assignment_id for a in other_list)

        forbidden = client.post(f"/api/v1/assignments/{asg.assignment_id}/start", headers=auth_headers("staff2"))
        assert forbidden.status_code == 403

        ok = client.post(f"/api/v1/assignments/{asg.assignment_id}/start", headers=auth_headers("staff1"))
        assert ok.status_code == 200, ok.text
    finally:
        _cleanup(db_session, asg_ids, req_ids)


# --------------------------------------------------------------------------- 5. Quản lý chỉ xem
def test_manager_is_read_only():
    h = auth_headers("manager")
    assert client.get("/api/v1/coordinator/kpis", headers=h).status_code == 200
    assert client.post("/api/v1/coordinator/optimize", json={}, headers=h).status_code == 403
