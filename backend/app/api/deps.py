from typing import List, Optional
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import decode_access_token
from app.db.session import SessionLocal, get_db
from app.models import User, Role, Customer, Employee

# Nhóm vai trò dùng cho phân quyền API (tên vai trò viết HOA theo bảng roles)
COORDINATOR_ROLES = ["COORDINATOR", "ADMIN"]
OFFICE_VIEW_ROLES = ["COORDINATOR", "ADMIN", "MANAGER"]
STAFF_ROLE = "HEALTHCARE_STAFF"
CUSTOMER_ROLE = "CUSTOMER"

# auto_error=False để tự trả thông báo 401 bằng tiếng Việt khi thiếu token
oauth2_scheme = OAuth2PasswordBearer(
    tokenUrl=f"{settings.API_V1_STR}/auth/token",
    auto_error=False,
)


def get_current_user(
    db: Session = Depends(get_db),
    token: Optional[str] = Depends(oauth2_scheme)
) -> User:
    """
    Xác thực JWT token và trích xuất thông tin người dùng hiện tại
    """
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Bạn chưa đăng nhập hoặc thiếu mã truy cập (token)",
            headers={"WWW-Authenticate": "Bearer"},
        )
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Phiên đăng nhập không hợp lệ hoặc đã hết hạn, vui lòng đăng nhập lại",
        headers={"WWW-Authenticate": "Bearer"},
    )
    payload = decode_access_token(token)
    if payload is None:
        raise credentials_exception

    username: Optional[str] = payload.get("sub")
    if username is None:
        raise credentials_exception

    user = db.execute(
        select(User).where(User.username == username)
    ).scalar_one_or_none()

    if user is None:
        raise credentials_exception
    if user.status != "active":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tài khoản này đã bị khóa hoặc ngừng hoạt động"
        )
    return user


def role_of(user: User) -> str:
    return user.role.role_name if user.role else ""


def forbidden(detail: str = "Bạn không có quyền thực hiện thao tác này") -> HTTPException:
    return HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)


def require_roles(allowed_roles: List[str]):
    """
    Dependency kiểm tra quyền theo Role-Based Access Control (RBAC)
    """
    def role_checker(current_user: User = Depends(get_current_user)) -> User:
        if role_of(current_user) not in allowed_roles:
            raise forbidden(
                f"Quyền truy cập bị từ chối. Yêu cầu một trong các vai trò: {', '.join(allowed_roles)}"
            )
        return current_user
    return role_checker


def get_current_customer_id(user: User, db: Session) -> Optional[int]:
    """Tra customer_id gắn với tài khoản (customers.user_id)."""
    return db.execute(
        select(Customer.customer_id).where(Customer.user_id == user.user_id)
    ).scalar_one_or_none()


def get_current_employee_id(user: User, db: Session) -> Optional[int]:
    """Tra employee_id gắn với tài khoản (employees.user_id)."""
    return db.execute(
        select(Employee.employee_id).where(Employee.user_id == user.user_id)
    ).scalar_one_or_none()


def require_customer_id(user: User, db: Session) -> int:
    cid = get_current_customer_id(user, db)
    if cid is None:
        raise forbidden("Tài khoản khách hàng chưa được liên kết với hồ sơ khách hàng")
    return cid


def require_employee_id(user: User, db: Session) -> int:
    eid = get_current_employee_id(user, db)
    if eid is None:
        raise forbidden("Tài khoản nhân viên chưa được liên kết với hồ sơ nhân viên")
    return eid
