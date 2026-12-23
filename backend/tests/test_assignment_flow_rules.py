"""
Quy tắc luồng phân công: mỗi yêu cầu một phân công, không lùi trạng thái, phương án OR-Tools
cũ bị thay thế, kiểm tra lại khi áp dụng, cảnh báo trùng lịch, khách không thấy đề xuất chưa duyệt.
"""

from datetime import timedelta
from typing import List

import pytest
from sqlalchemy.orm import Session

from app.models import (
    AIPrediction, Assignment, RecommendationLog, ScheduleVersion, ServiceRequest, ServiceResult,
)
from tests.conftest import auth_headers, coordinator_client, pick_working_date, vn_dt

client = coordinator_client()
API = "/api/v1"


@pytest.fixture
def day(db_session: Session):
    """Ngày làm việc không có yêu cầu nào khác; dọn sạch dữ liệu test tạo ra."""
    target = pick_working_date(db_session) + timedelta(days=1)
    while target.weekday() == 6 or db_session.query(ServiceRequest).filter(
        ServiceRequest.preferred_start >= vn_dt(target, 0),
        ServiceRequest.preferred_start < vn_dt(target, 23, 59),
    ).count():
        target += timedelta(days=1)
    max_req = max(r for (r,) in db_session.query(ServiceRequest.request_id))
    max_ver = max([v for (v,) in db_session.query(ScheduleVersion.schedule_version_id)] or [0])
    yield target
    db_session.rollback()
    req_ids: List[int] = [
        r for (r,) in db_session.query(ServiceRequest.request_id).filter(ServiceRequest.request_id > max_req)
    ]
    asg_ids = [
        a for (a,) in db_session.query(Assignment.assignment_id).filter(Assignment.request_id.in_(req_ids))
    ]
    for model, cond in (
        (ServiceResult, ServiceResult.assignment_id.in_(asg_ids)),
        (Assignment, Assignment.assignment_id.in_(asg_ids)),
        (RecommendationLog, RecommendationLog.request_id.in_(req_ids)),
        (AIPrediction, AIPrediction.request_id.in_(req_ids)),
        (ServiceRequest, ServiceRequest.request_id.in_(req_ids)),
        (ScheduleVersion, ScheduleVersion.schedule_version_id > max_ver),
    ):
        db_session.query(model).filter(cond).delete(synchronize_session=False)
    db_session.commit()


def _request(day, hour: int, customer: int = 1, hours: int = 2) -> int:
    res = client.post(f"{API}/service-requests", json={
        "customer_id": customer, "service_id": 1, "address": "x",
        "preferred_start": vn_dt(day, hour).isoformat(),
        "preferred_end": vn_dt(day, hour + hours).isoformat(),
    })
    assert res.status_code == 201, res.text
    return res.json()["request_id"]


def _assign(req_id: int, emp_id: int):
    return client.post(f"{API}/coordinator/assign", json={"request_id": req_id, "employee_id": emp_id})


def _optimize(day) -> int:
    res = client.post(f"{API}/coordinator/optimize", json={"target_date": day.isoformat()})
    assert res.status_code == 200, res.text
    return res.json()["scheduleVersionId"]


def _apply(version_id: int, day):
    return client.post(f"{API}/coordinator/optimize/apply", json={
        "schedule_version_id": version_id, "target_date": day.isoformat(),
    })


def _rows(db: Session, req_id: int, *statuses: str) -> List[Assignment]:
    db.rollback()
    q = db.query(Assignment).filter(Assignment.request_id == req_id)
    return q.filter(Assignment.assignment_status.in_(statuses)).all() if statuses else q.all()


def _req_status(db: Session, req_id: int) -> str:
    db.rollback()
    db.expire_all()
    return db.get(ServiceRequest, req_id).status


def _finish(asg_id: int, day) -> None:
    assert client.post(f"{API}/assignments/{asg_id}/start").status_code == 200
    res = client.post(f"{API}/assignments/{asg_id}/result", json={
        "actual_start": vn_dt(day, 8).isoformat(), "actual_end": vn_dt(day, 9).isoformat(),
    })
    assert res.status_code == 200, res.text


def test_second_assign_is_rejected(db_session, day):
    rid = _request(day, 8)
    assert _assign(rid, 1).status_code == 200
    assert _assign(rid, 2).status_code == 409
    assert [a.employee_id for a in _rows(db_session, rid, "confirmed")] == [1]


def test_manual_approval_replaces_unapplied_proposal(db_session, day):
    rid = _request(day, 8)
    version = _optimize(day)
    proposed = _rows(db_session, rid, "proposed")[0].employee_id
    # Duyệt đúng người được đề xuất không bị chính đề xuất đó chặn vì "trùng lịch"
    assert _assign(rid, proposed).status_code == 200
    assert _apply(version, day).status_code == 409
    assert len(_rows(db_session, rid, "confirmed")) == 1


def test_rerun_optimize_keeps_only_latest_plan(db_session, day):
    rids = [_request(day, 8, customer=c) for c in (1, 2)]
    old = _optimize(day)
    new = _optimize(day)
    for rid in rids:
        assert [a.schedule_version_id for a in _rows(db_session, rid, "proposed")] == [new]
    state = client.get(f"{API}/coordinator/dispatch-state", params={"target_date": day.isoformat()}).json()
    assert len(state["assignments"]) == 2
    assert _apply(old, day).status_code == 409
    applied = _apply(new, day)
    assert applied.status_code == 200
    assert applied.json()["confirmedCount"] == 2


def test_apply_skips_shift_overlapping_confirmed_one(db_session, day):
    """Ca đã chốt chen vào sau khi giải: ca trùng bị bỏ ra, yêu cầu trở lại hàng chờ."""
    rid = _request(day, 8)
    version = _optimize(day)
    prop = _rows(db_session, rid, "proposed")[0]
    blocker = _request(day, 8, customer=2)
    db_session.add(Assignment(
        request_id=blocker, employee_id=prop.employee_id, assignment_status="confirmed",
        scheduled_start=prop.scheduled_start, scheduled_end=prop.scheduled_end,
    ))
    db_session.commit()
    res = _apply(version, day)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["confirmedCount"] == 0
    assert body["skippedRequests"][0]["requestId"] == f"REQ-{rid}"
    assert body["skippedRequests"][0]["reason"].startswith("H4")
    assert _req_status(db_session, rid) == "pending"


def test_completed_shift_cannot_go_back(db_session, day):
    rid = _request(day, 8)
    version = _optimize(day)
    assert _apply(version, day).status_code == 200
    asg = _rows(db_session, rid, "confirmed")[0].assignment_id
    _finish(asg, day)
    override = {"new_employee_id": 2, "reason_code": "other"}
    assert client.post(f"{API}/assignments/{asg}/confirm", json={}).status_code == 409
    assert client.post(f"{API}/assignments/{asg}/override", json=override).status_code == 409
    assert client.post(f"{API}/coordinator/resolve-conflict", json={
        "assignment_id": asg, "new_start_time": "09:00", "new_end_time": "09:50",
    }).status_code == 409
    assert _apply(version, day).status_code == 409
    assert _assign(rid, 2).status_code == 409
    assert _req_status(db_session, rid) == "completed"
    assert _rows(db_session, rid)[0].assignment_status == "completed"


def test_in_progress_shift_is_locked_and_shown(db_session, day):
    rid = _request(day, 8)
    assert _assign(rid, 1).status_code == 200
    asg = _rows(db_session, rid, "confirmed")[0].assignment_id
    assert client.post(f"{API}/assignments/{asg}/start").status_code == 200
    res = client.post(f"{API}/assignments/{asg}/override", json={"new_employee_id": 2, "reason_code": "other"})
    assert res.status_code == 409
    params = {"target_date": day.isoformat()}
    state = client.get(f"{API}/coordinator/dispatch-state", params=params).json()
    assert [a["status"] for a in state["assignments"]] == ["In-Progress"]
    kpis = client.get(f"{API}/coordinator/kpis", params=params).json()
    assert kpis["summary"]["inProgressVisits"] == 1


def test_override_moves_shift_and_checks_skill(db_session, day):
    rid = _request(day, 8)
    assert _assign(rid, 1).status_code == 200
    asg = _rows(db_session, rid, "confirmed")[0].assignment_id
    url = f"{API}/assignments/{asg}/override"
    assert client.post(url, json={"new_employee_id": 3, "reason_code": "other"}).status_code == 400
    assert client.post(url, json={"new_employee_id": 2, "reason_code": "other"}).status_code == 200
    assert [a.employee_id for a in _rows(db_session, rid, "confirmed")] == [2]


def test_customer_sees_staff_only_after_approval(db_session, day):
    rid = _request(day, 8)
    version = _optimize(day)
    cust = auth_headers("cust1")

    def visible():
        res = client.get(f"{API}/assignments", headers=cust)
        return [a for a in res.json() if a["request_id"] == rid]

    assert visible() == []
    assert _apply(version, day).status_code == 200
    assert len(visible()) == 1


def test_overlap_is_flagged_and_suggestion_resolves_it(db_session, day):
    first, second = _request(day, 8), _request(day, 8, customer=2)
    assert _assign(first, 1).status_code == 200
    base = _rows(db_session, first, "confirmed")[0]
    db_session.add(Assignment(
        request_id=second, employee_id=1, assignment_status="confirmed",
        scheduled_start=base.scheduled_start + timedelta(minutes=15),
        scheduled_end=base.scheduled_end + timedelta(minutes=15),
    ))
    db_session.commit()
    params = {"target_date": day.isoformat()}
    state = client.get(f"{API}/coordinator/dispatch-state", params=params).json()
    flagged = [a for a in state["assignments"] if a["isConflict"]]
    assert len(flagged) == 1
    detail = flagged[0]["conflictDetail"]
    res = client.post(f"{API}/coordinator/resolve-conflict", json={
        "assignment_id": flagged[0]["id"],
        "new_start_time": detail["suggestedNewStart"], "new_end_time": detail["suggestedNewEnd"],
    })
    assert res.status_code == 200, res.text
    assert not any(a["isConflict"] for a in res.json()["assignments"])
