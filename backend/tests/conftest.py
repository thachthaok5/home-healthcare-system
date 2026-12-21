from datetime import date, datetime, timedelta, timezone
import sys
from pathlib import Path
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

BASE_DIR = Path(__file__).resolve().parent.parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

from app.db.session import SessionLocal
from app.models import EmployeeAvailability

VN_TZ = timezone(timedelta(hours=7))


def pick_working_date(db: Session) -> date:
    """
    Chọn ngày làm việc gần nhất từ ngày mai trở đi (không phải Chủ nhật và có
    EmployeeAvailability working trong DB). Nếu cửa sổ seed đã qua, lấy ngày
    làm việc gần nhất còn trong EmployeeAvailability.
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


def vn_dt(d: date, hh: int, mm: int = 0) -> datetime:
    """Tạo datetime theo múi giờ Việt Nam (UTC+7)."""
    return datetime(d.year, d.month, d.day, hh, mm, tzinfo=VN_TZ)


@pytest.fixture(scope="function")
def db_session():
    """Tạo database session cho mỗi test function và rollback sau khi xong"""
    session = SessionLocal()
    try:
        yield session
    finally:
        session.rollback()
        session.close()


# ---------------------------------------------------------------------------
# Xác thực JWT cho test API: đăng nhập thật qua /api/v1/auth/login (không tắt
# xác thực bằng dependency_overrides). Token được cache theo username.
# ---------------------------------------------------------------------------
DEMO_PASSWORD = "123456"
_TOKEN_CACHE: dict = {}


def auth_headers(username: str, password: str = DEMO_PASSWORD) -> dict:
    """Đăng nhập bằng tài khoản bất kỳ và trả về header Authorization: Bearer."""
    key = (username, password)
    if key not in _TOKEN_CACHE:
        from fastapi.testclient import TestClient
        from app.main import app

        res = TestClient(app).post(
            "/api/v1/auth/login", json={"username": username, "password": password}
        )
        assert res.status_code == 200, f"Đăng nhập {username} thất bại: {res.text}"
        _TOKEN_CACHE[key] = res.json()["access_token"]
    return {"Authorization": f"Bearer {_TOKEN_CACHE[key]}"}


def coordinator_client():
    """TestClient mặc định gửi kèm token của coordinator1 (dùng cho test nghiệp vụ cũ)."""
    from fastapi.testclient import TestClient
    from app.main import app

    c = TestClient(app)
    c.headers.update(auth_headers("coordinator1"))
    return c


@pytest.fixture
def login_headers():
    """Tiện ích lấy header cho username bất kỳ: login_headers("staff2")."""
    return auth_headers


@pytest.fixture
def coordinator_headers():
    return auth_headers("coordinator1")


@pytest.fixture
def staff_headers():
    return auth_headers("staff1")


@pytest.fixture
def customer_headers():
    return auth_headers("cust1")
