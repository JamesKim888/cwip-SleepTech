import axios from 'axios';

// 기존 localStorage 기반 JWT 토큰이 남아있다면 즉시 정리 (HttpOnly 세션 쿠키 전용 전환)
try {
  localStorage.removeItem('sleeptech_token');
} catch {
  // ignore storage errors
}

// 상대경로 baseURL('') + withCredentials: true (HttpOnly 세션 쿠키 자동 전송)
export const api = axios.create({
  baseURL: '',
  timeout: 30000,
  withCredentials: true,
});

api.interceptors.response.use(
  (res) => res,
  (err) => {
    const path = window.location.pathname;
    const isPublicRoute = path.startsWith('/s/') || path === '/survey' || path === '/login';
    if (err.response?.status === 401 && !isPublicRoute) {
      try {
        localStorage.removeItem('sleeptech_user');
      } catch {
        // ignore
      }
      window.location.href = '/login';
    }
    return Promise.reject(err);
  }
);

export async function downloadFile(url: string, filename: string) {
  const res = await api.get(url, { responseType: 'blob' });
  const blobUrl = window.URL.createObjectURL(new Blob([res.data]));
  const link = document.createElement('a');
  link.href = blobUrl;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(blobUrl);
}
