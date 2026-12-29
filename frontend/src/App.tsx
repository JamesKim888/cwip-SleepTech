import { useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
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

  const handleLogin = (token: string, nextUser: User) => {
    localStorage.setItem('sleeptech_token', token);
    localStorage.setItem('sleeptech_user', JSON.stringify(nextUser));
    setUser(nextUser);
  };

  const handleLogout = () => {
    localStorage.removeItem('sleeptech_token');
    localStorage.removeItem('sleeptech_user');
    setUser(null);
  };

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
