from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_db, get_current_user
from app.core.security import verify_password, create_access_token
from app.models import User, Customer, Employee
from app.schemas.auth import LoginRequest, Token, UserOut

router = APIRouter(prefix="/auth", tags=["Authentication & RBAC"])


def _authenticate(db: Session, username: str, password: str) -> Token:
    """Logic đăng nhập dùng chung cho /auth/login (JSON) và /auth/token (OAuth2 form)."""
    user = db.execute(
        select(User).where(User.username == username)
    ).scalar_one_or_none()

    if not user or not verify_password(password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Tên đăng nhập hoặc mật khẩu không chính xác",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if user.status != "active":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tài khoản này đã bị khóa hoặc ngừng hoạt động"
        )

    access_token = create_access_token(subject=user.username)
    return Token(
        access_token=access_token,
        token_type="bearer",
        role_name=user.role.role_name if user.role else None,
    )


@router.post("/login", response_model=Token, summary="Đăng nhập và cấp JWT Token")
def login(login_data: LoginRequest, db: Session = Depends(get_db)):
    return _authenticate(db, login_data.username, login_data.password)


@router.post("/token", response_model=Token, summary="Cấp JWT Token theo chuẩn OAuth2 (dùng cho nút Authorize trên /docs)")
def login_oauth2_form(
    form_data: OAuth2PasswordRequestForm = Depends(),
    db: Session = Depends(get_db),
):
    return _authenticate(db, form_data.username, form_data.password)


@router.get("/me", response_model=UserOut, summary="Lấy thông tin người dùng hiện tại")
def get_me(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    customer = db.execute(
        select(Customer).where(Customer.user_id == current_user.user_id)
    ).scalar_one_or_none()
    employee = db.execute(
        select(Employee).where(Employee.user_id == current_user.user_id)
    ).scalar_one_or_none()
    full_name = (
        customer.full_name if customer
        else employee.full_name if employee
        else current_user.username
    )
    return UserOut(
        user_id=current_user.user_id,
        username=current_user.username,
        email=current_user.email,
        role_name=current_user.role.role_name,
        status=current_user.status,
        full_name=full_name,
        customer_id=customer.customer_id if customer else None,
        employee_id=employee.employee_id if employee else None,
    )
