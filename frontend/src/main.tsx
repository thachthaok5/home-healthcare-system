import { createRoot } from 'react-dom/client';
import { ConfigProvider, App as AntdApp } from 'antd';
import App from './App.tsx';
import CustomerPortal from './components/portal/CustomerPortal.tsx';
import LoginPage from './components/auth/LoginPage.tsx';
import StaffPage from './components/staff/StaffPage.tsx';
import { AUTH_STORAGE_KEY, getAuth, homePathForRole } from './lib/api';
import 'leaflet/dist/leaflet.css';
import './index.css';

type Area = 'login' | 'portal' | 'staff' | 'office';

const path = window.location.pathname.toLowerCase();
const requestedArea: Area = path.startsWith('/login')
  ? 'login'
  : path.startsWith('/portal')
    ? 'portal'
    : path.startsWith('/staff')
      ? 'staff'
      : 'office';

/** Điều hướng theo vai trò: chưa đăng nhập → /login; vào sai khu vực → trang đúng vai trò. */
function resolveArea(): Area | null {
  const session = getAuth();
  if (!session) {
    if (requestedArea !== 'login') {
      window.location.replace('/login');
      return null;
    }
    return 'login';
  }
  const home = homePathForRole(session.user.role_name);
  const allowedArea: Area =
    home === '/portal' ? 'portal' : home === '/staff' ? 'staff' : home === '/overview' ? 'office' : 'login';
  if (allowedArea === 'login') {
    // Vai trò không xác định: buộc đăng nhập lại
    if (requestedArea !== 'login') {
      window.location.replace('/login');
      return null;
    }
    return 'login';
  }
  if (requestedArea !== allowedArea) {
    window.location.replace(home);
    return null;
  }
  return allowedArea;
}

const area = resolveArea();

/**
 * Đồng bộ phiên giữa các tab: token lưu chung trong localStorage của trình duyệt.
 * Khi tab khác đăng nhập tài khoản khác hoặc đăng xuất, tab này báo ngắn rồi tải lại
 * để chạy lại điều hướng theo vai trò (tránh giao diện vai trò cũ gửi token vai trò mới).
 */
const sessionUserAtLoad = getAuth()?.user.username ?? null;
window.addEventListener('storage', (e: StorageEvent) => {
  if (e.key !== AUTH_STORAGE_KEY && e.key !== null) return;
  const nowUser = getAuth()?.user.username ?? null;
  if (nowUser === sessionUserAtLoad) return;
  const notice = document.createElement('div');
  notice.setAttribute('role', 'alert');
  notice.textContent = nowUser
    ? `Phiên đăng nhập đã thay đổi ở tab khác (tài khoản ${nowUser}). Đang tải lại trang…`
    : 'Phiên đăng nhập đã thay đổi ở tab khác (đã đăng xuất). Đang tải lại trang…';
  notice.style.cssText =
    'position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:2000;background:#15334A;color:#fff;' +
    'padding:10px 16px;border-radius:10px;border:2px solid #F27A1A;font:600 13px Nunito,system-ui,sans-serif;' +
    'box-shadow:0 8px 24px rgba(0,0,0,.2)';
  document.body.appendChild(notice);
  window.setTimeout(() => window.location.reload(), 1500);
});

createRoot(document.getElementById('root')!).render(
  <ConfigProvider
    theme={{
      token: {
        colorPrimary: '#1A73A0',
        colorError: '#D3132E',
        colorWarning: '#F27A1A',
        colorSuccess: '#0F7A4A',
        colorText: '#15334A',
        colorTextSecondary: '#5A7184',
        colorBorder: '#C4DCE8',
        colorBgLayout: '#F4FAFD',
        borderRadius: 10,
        fontFamily: "'Nunito', 'Be Vietnam Pro', system-ui, sans-serif",
      },
    }}
  >
    <AntdApp>
      {area === 'login' ? (
        <LoginPage />
      ) : area === 'portal' ? (
        <CustomerPortal />
      ) : area === 'staff' ? (
        <StaffPage />
      ) : area === 'office' ? (
        <App />
      ) : null}
    </AntdApp>
  </ConfigProvider>
);
