import { useState } from 'react';
import { Moon, ShieldCheck } from 'lucide-react';
import { api } from '../api/client';
import { User } from '../types';

export default function LoginPage({ onLogin }: { onLogin: (token: string, user: User) => void }) {
  const [email, setEmail] = useState('admin@esgmi.com');
  const [password, setPassword] = useState('admin1234!');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await api.post('/api/auth/login', { email, password });
      onLogin(res.data.access_token, res.data.user);
    } catch (err: any) {
      setError(err.response?.data?.detail || '로그인에 실패했습니다.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-brand-900 via-brand-800 to-slate-900 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl overflow-hidden">
        <div className="bg-brand-700 px-7 py-6 text-white">
          <div className="flex items-center gap-3 mb-2">
            <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center">
              <Moon className="w-6 h-6 text-blue-200" />
            </div>
            <div>
              <h1 className="text-lg font-bold">슬립테크 연관 기업·산업 관리시스템</h1>
              <p className="text-xs text-blue-200">창원산업진흥원 · AI 기반 국제협력 실증 확산 연계</p>
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-7 space-y-4">
          {error && (
            <div className="p-3 text-sm rounded-lg bg-rose-50 text-rose-700 border border-rose-200">{error}</div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">이메일 계정</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">비밀번호</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
              required
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-lg bg-brand-700 hover:bg-brand-800 text-white font-semibold text-sm transition-colors disabled:opacity-50"
          >
            {loading ? '로그인 중...' : '시스템 로그인'}
          </button>

          <div className="pt-4 border-t border-slate-100">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 mb-2">
              <ShieldCheck className="w-3.5 h-3.5" />
              역할별 빠른 로그인 선택 (시연/운영 계정)
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[
                { label: '총괄관리자', email: 'admin@esgmi.com', pw: 'admin1234!' },
                { label: '조사연구원', email: 'researcher@esgmi.com', pw: 'research1234!' },
                { label: '진흥원 열람', email: 'viewer@cwip.or.kr', pw: 'viewer1234!' },
              ].map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  onClick={() => {
                    setEmail(acc.email);
                    setPassword(acc.pw);
                  }}
                  className="px-2 py-1.5 text-xs rounded-md border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium"
                >
                  {acc.label}
                </button>
              ))}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
