import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import axios from 'axios';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  let refreshPromise = null;

  const logout = useCallback(() => {
    localStorage.removeItem('duo_token');
    localStorage.removeItem('duo_refresh_token');
    localStorage.removeItem('duo_user');
    delete axios.defaults.headers.common['Authorization'];
    setUser(null);
  }, []);

  const loginWithToken = useCallback((token, userData, refreshToken) => {
    localStorage.setItem('duo_token', token);
    localStorage.setItem('duo_user', JSON.stringify(userData));
    if (refreshToken) localStorage.setItem('duo_refresh_token', refreshToken);
    axios.defaults.headers.common['Authorization'] = `Bearer ${token}`;
    setUser(userData);
    return userData;
  }, []);

  const login = async (email, password) => {
    const res = await axios.post('/api/auth/login', { email, password });
    return loginWithToken(res.data.token, res.data.user, res.data.refreshToken);
  };

  useEffect(() => {
    let active = true;

    const refreshSession = async () => {
      const refreshToken = localStorage.getItem('duo_refresh_token');
      if (!refreshToken) return false;
      try {
        const res = await axios.post('/api/auth/refresh', { refreshToken });
        if (!active) return false;
        loginWithToken(res.data.token, res.data.user, res.data.refreshToken);
        return true;
      } catch {
        if (active) logout();
        return false;
      }
    };

    const interceptor = axios.interceptors.response.use(
      response => response,
      async error => {
        const response = error.response;
        const request = error.config;
        if (
          !response ||
          response.status !== 401 ||
          !request ||
          request.url?.includes('/api/auth/login') ||
          request.url?.includes('/api/auth/refresh') ||
          request.url?.includes('/api/superadmin/') ||
          request._retry
        ) {
          return Promise.reject(error);
        }

        const refreshToken = localStorage.getItem('duo_refresh_token');
        if (!refreshToken) {
          logout();
          window.location.assign('/login');
          return Promise.reject(error);
        }

        request._retry = true;
        if (!refreshPromise) {
          refreshPromise = axios.post('/api/auth/refresh', { refreshToken })
            .then(res => {
              loginWithToken(res.data.token, res.data.user, res.data.refreshToken);
              return res.data.token;
            })
            .finally(() => { refreshPromise = null; });
        }

        try {
          const newToken = await refreshPromise;
          request.headers = request.headers || {};
          request.headers.Authorization = `Bearer ${newToken}`;
          return axios.request(request);
        } catch {
          logout();
          window.location.assign('/login');
          return Promise.reject(error);
        }
      }
    );

    const token = localStorage.getItem('duo_token');
    const userData = localStorage.getItem('duo_user');

    const initialize = async () => {
      if (token && userData) {
        try {
          setUser(JSON.parse(userData));
        } catch {
          logout();
        }
      }
      await refreshSession();
      if (active) setLoading(false);
    };

    initialize();
    return () => {
      active = false;
      axios.interceptors.response.eject(interceptor);
    };
  }, [loginWithToken, logout]);

  return (
    <AuthContext.Provider value={{ user, login, loginWithToken, logout, loading }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
