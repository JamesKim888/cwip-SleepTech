import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { api } from './api/client';
import Layout from './components/Layout';
import AdminPage from './pages/AdminPage';
import AnalyticsPage from './pages/AnalyticsPage';
import CompaniesPage from './pages/CompaniesPage';
import CompanyDetailPage from './pages/CompanyDetailPage';
import CompanySurveyResultPage from './pages/CompanySurveyResultPage';
import DashboardPage from './pages/DashboardPage';
import DiscoveryPage from './pages/DiscoveryPage';
import ExportsPage from './pages/ExportsPage';
import LoginPage from './pages/LoginPage';
import PublicSurveyPage from './pages/PublicSurveyPage';
import SurveyAnalysisPage from './pages/SurveyAnalysisPage';
import SurveysPage from './pages/SurveysPage';
import { User } from './types';

function loadStoredUser(): User | null {
  try {
    const raw = localStorage.getItem('sleeptech_user');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export default function App() {
  const [user, setUser] = useState<User | null>(loadStoredUser);
  const [authChecked, setAuthChecked] = useState(false);

  // 앱 시작 시 서버 HttpOnly 세션 쿠키 유효성 실시간 검증 (차단·비밀번호 변경 계정 즉시 만료)
  useEffect(() => {
    const path = window.location.pathname;
    if (path === '/survey' || path.startsWith('/s/')) {
      setAuthChecked(true);
      return;
    }
    api
      .get<User>('/api/auth/me')
      .then((res) => {
        localStorage.setItem('sleeptech_user', JSON.stringify(res.data));
        setUser(res.data);
      })
      .catch(() => {
        localStorage.removeItem('sleeptech_user');
        setUser(null);
      })
      .finally(() => setAuthChecked(true));
  }, []);

  const handleLogin = (nextUser: User) => {
    localStorage.setItem('sleeptech_user', JSON.stringify(nextUser));
    setUser(nextUser);
  };

  const handleLogout = async () => {
    try {
      await api.post('/api/auth/logout');
    } catch {
      // ignore
    }
    localStorage.removeItem('sleeptech_user');
    setUser(null);
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-500">
        보안 세션 확인 중...
      </div>
    );
  }

  return (
    <BrowserRouter>
      <Routes>
        {/* 외부 기업 공개 설문 응답 라우트 (로그인 불필요: 공용 /survey 및 기업별 고유 /s/:token) */}
        <Route path="/survey" element={<PublicSurveyPage />} />
        <Route path="/s/:token" element={<PublicSurveyPage />} />

        <Route
          path="/login"
          element={user ? <Navigate to="/" replace /> : <LoginPage onLogin={handleLogin} />}
        />

        <Route
          path="/*"
          element={
            user ? (
              <Layout user={user} onLogout={handleLogout}>
                <Routes>
                  <Route path="/" element={<DashboardPage />} />
                  <Route path="/discovery" element={<DiscoveryPage />} />
                  <Route path="/companies" element={<CompaniesPage />} />
                  <Route path="/companies/:id" element={<CompanyDetailPage />} />
                  <Route path="/companies/:id/survey" element={<CompanySurveyResultPage />} />
                  <Route path="/surveys" element={<SurveysPage />} />
                  <Route path="/survey-analysis" element={<SurveyAnalysisPage />} />
                  <Route path="/analytics" element={<AnalyticsPage />} />
                  <Route path="/exports" element={<ExportsPage />} />
                  <Route path="/admin" element={<AdminPage />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </Layout>
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />
      </Routes>
    </BrowserRouter>
  );
}
