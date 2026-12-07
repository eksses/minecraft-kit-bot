import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { authApi, realtimeClient } from '@/services/apiClient';

const AuthContext = createContext(undefined);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  
  useEffect(() => {
    checkAuth();
  }, []);
  
  const checkAuth = async () => {
    try {
      const res = await authApi.currentUser();
      const userData = res.user || res;
      setUser(userData);
    } catch {
      setUser(null);
      realtimeClient.disconnect();
    } finally {
      setLoading(false);
    }
  };
  
  const login = async (username, password) => {
    const res = await authApi.login(username, password);
    const userData = res.user || res;
    setUser(userData);
  };
  
  const logout = async () => {
    try {
      await authApi.logout();
    } finally {
      realtimeClient.disconnect();
      setUser(null);
    }
  };
  
  const hasRole = (roles) => {
    return user ? roles.includes(user.role) : false;
  };
  
  return (
    <AuthContext.Provider value={{
      user,
      isAuthenticated: !!user,
      loading,
      login,
      logout,
      hasRole
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
}