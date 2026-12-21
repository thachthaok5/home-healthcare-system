import React, { useState } from 'react';
import { HeartPulse, LogIn } from 'lucide-react';
import { homePathForRole, login } from '../../lib/api';

const DEMO_ACCOUNTS: { username: string; label: string }[] = [
  { username: 'coordinator1', label: 'Điều phối viên' },
  { username: 'staff1', label: 'Nhân viên y tế' },
  { username: 'cust1', label: 'Khách hàng' },
];

export const LoginPage: React.FC = () => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError('Vui lòng nhập tên đăng nhập và mật khẩu.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const session = await login(username.trim(), password);
      window.location.replace(homePathForRole(session.user.role_name));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không đăng nhập được, vui lòng thử lại.');
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas text-ink flex items-center justify-center px-4">
      <div className="w-full max-w-[380px]">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-brand-400 to-brand-600 text-white flex items-center justify-center shadow-float">
            <HeartPulse className="w-5 h-5" />
          </div>
          <div>
            <div className="font-display text-[20px] font-semibold text-brand-800 leading-tight">CareFlow</div>
            <div className="text-[12px] text-muted">Điều phối Y tế Tại nhà</div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="bg-white rounded-2xl border border-line p-6 space-y-4">
          <h1 className="font-display font-semibold text-[20px] text-ink m-0">Đăng nhập</h1>

          <label className="block">
            <span className="block text-[12.5px] font-semibold text-ink-soft mb-1">Tên đăng nhập</span>
            <input
              type="text"
              autoComplete="username"
              autoFocus
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-line-strong bg-canvas text-[14px] focus:bg-white focus:border-brand-600 outline-none"
            />
          </label>

          <label className="block">
            <span className="block text-[12.5px] font-semibold text-ink-soft mb-1">Mật khẩu</span>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-line-strong bg-canvas text-[14px] focus:bg-white focus:border-brand-600 outline-none"
            />
          </label>

          {error && (
            <div role="alert" className="px-3 py-2 rounded-lg bg-urgent-tint border border-urgent-line text-[13px] text-urgent-ink">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-[14px] font-semibold disabled:opacity-60 cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            {submitting ? 'Đang đăng nhập...' : 'Đăng nhập'}
          </button>
        </form>

        <div className="mt-4 rounded-xl border border-line bg-brand-50 px-4 py-3">
          <div className="text-[12px] font-semibold text-ink-soft mb-2">Tài khoản demo (mật khẩu 123456)</div>
          <div className="flex flex-wrap gap-2">
            {DEMO_ACCOUNTS.map((acc) => (
              <button
                key={acc.username}
                type="button"
                onClick={() => {
                  setUsername(acc.username);
                  setError(null);
                }}
                className="px-2.5 py-1 rounded-full border border-brand-200 bg-white text-[12px] text-brand-700 hover:border-brand-600 cursor-pointer"
                title={acc.label}
              >
                {acc.username} · {acc.label}
              </button>
            ))}
          </div>
        </div>

        <p className="text-[11.5px] text-subtle mt-3 m-0">
          Dữ liệu trong hệ thống là dữ liệu tổng hợp phục vụ demo, không phải dữ liệu bệnh nhân thật.
        </p>
      </div>
    </div>
  );
};

export default LoginPage;
