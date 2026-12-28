import axios from 'axios';

// 상대경로 baseURL('') 사용:
// - 로컬 개발: Vite 프록시(/api -> 127.0.0.1:8000)
// - 운영 배포: portal.esgmi.com:7000 (향후 포트 삭제 시 portal.esgmi.com) Nginx 프록시에서 코드 수정 없이 동작
export const api = axios.create({
  baseURL: '',
  timeout: 30000,
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('sleeptech_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.response?.status === 401 && !window.location.pathname.startsWith('/s/')) {
      localStorage.removeItem('sleeptech_token');
      localStorage.removeItem('sleeptech_user');
      if (window.location.pathname !== '/login') {
        window.location.href = '/login';
      }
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
