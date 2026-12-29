import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Building2,
  ClipboardList,
  Download,
  FileBarChart2,
  LayoutDashboard,
  LogOut,
  Moon,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { User } from '../types';

const NAV_ITEMS = [
  { to: '/', label: '생태계 대시보드', icon: LayoutDashboard },
  { to: '/discovery', label: 'AI 기업 발굴·활동검증', icon: Sparkles },
  { to: '/companies', label: '기업 DB 관리', icon: Building2 },
  { to: '/surveys', label: '설문·수요조사', icon: ClipboardList },
  { to: '/survey-analysis', label: '설문 항목별 분석', icon: FileBarChart2 },
  { to: '/analytics', label: '교차분석·국제협력', icon: BarChart3 },
  { to: '/exports', label: '성과물 출력 센터', icon: Download },
  { to: '/admin', label: '기준정보·보안관리', icon: ShieldCheck },
];

export default function Layout({
  user,
  onLogout,
  children,
}: {
  user: User;
  onLogout: () => void;
  children: React.ReactNode;
}) {
  const { pathname } = useLocation();
  const navigate = useNavigate();

  return (
    <div className="min-h-screen flex bg-slate-50">
      <aside className="w-56 bg-brand-800 text-slate-100 flex flex-col shrink-0">
        <div className="px-5 py-5 border-b border-brand-700">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-blue-500/20 border border-blue-400/30 flex items-center justify-center">
              <Moon className="w-5 h-5 text-blue-300" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight">슬립테크 관리시스템</div>
              <div className="text-[11px] text-blue-200/80">창원산업진흥원 현황조사</div>
            </div>
          </div>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1">
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => {
            const active =
              to === '/' ? pathname === '/' : pathname === to || pathname.startsWith(`${to}/`);
            return (
              <Link
                key={to}
                to={to}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  active
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-200 hover:bg-brand-700/70 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="p-4 border-t border-brand-700 bg-brand-900/40">
          <div className="text-xs text-blue-200/80 mb-1">{user.organization}</div>
          <div className="flex items-center justify-between">
            <div>
              <div className="text-sm font-semibold">{user.name}</div>
              <div className="text-[11px] text-slate-400">{user.role}</div>
            </div>
            <button
              onClick={() => {
                onLogout();
                navigate('/login');
              }}
              className="p-2 rounded-lg hover:bg-brand-700 text-slate-300 hover:text-white"
              title="로그아웃"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      <main className="flex-1 min-w-0 overflow-auto">
        <div className="max-w-[1440px] mx-auto px-5 py-5">{children}</div>
      </main>
    </div>
  );
}
