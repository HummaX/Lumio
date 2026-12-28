import {
  AdminUserItem,
  AuthPolicy,
  UserPermissions,
  UserRole,
  UserSession,
} from '../types';
import { request, setAuthToken } from './http';

export const authApi = {
  // -------------------- Auth --------------------
  async getAuthStatus(): Promise<{ auth_required: boolean; web_code_required?: boolean }> {
    return await request<{ auth_required: boolean; web_code_required?: boolean }>('/api/auth/status');
  },

  async getMe(strict = false): Promise<UserSession> {
    return await request<UserSession>(`/api/auth/me${strict ? '?strict=1' : ''}`);
  },

  async verifyWebCode(code: string): Promise<UserSession> {
    const data = await request<{ access_token?: string }>('/api/auth/web-code/verify', {
      method: 'POST',
      body: JSON.stringify({ code: code.replace(/\D/g, '') }),
    });
    if (data && data.access_token) {
      setAuthToken(data.access_token);
    }
    return await authApi.getMe(true);
  },

  async adminListUsers(): Promise<{ users: AdminUserItem[]; policy: AuthPolicy }> {
    return await request<{ users: AdminUserItem[]; policy: AuthPolicy }>('/api/auth/admin/users');
  },

  async adminCreateUser(payload: {
    username: string;
    password: string;
    display_name?: string;
    role: UserRole;
    permissions?: Partial<UserPermissions>;
  }): Promise<AdminUserItem> {
    return await request<AdminUserItem>('/api/auth/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async adminUpdateUser(
    username: string,
    patch: {
      role?: UserRole;
      display_name?: string;
      password?: string;
      disabled?: boolean;
      permissions?: Partial<UserPermissions>;
    }
  ): Promise<AdminUserItem> {
    return await request<AdminUserItem>(`/api/auth/admin/users/${encodeURIComponent(username)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  async adminDeleteUser(username: string): Promise<{ deleted: boolean; username: string }> {
    return await request<{ deleted: boolean; username: string }>(
      `/api/auth/admin/users/${encodeURIComponent(username)}`,
      { method: 'DELETE' }
    );
  },

  async adminUpdateAuthPolicy(policy: AuthPolicy): Promise<AuthPolicy> {
    return await request<AuthPolicy>('/api/auth/admin/policy', {
      method: 'POST',
      body: JSON.stringify(policy),
    });
  },

  async login(username: string, password: string): Promise<UserSession> {
    const data = await request<{ access_token?: string }>('/api/auth/token', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    if (data && data.access_token) {
      setAuthToken(data.access_token);
    }
    return await authApi.getMe();
  },

  async logout(): Promise<void> {
    try {
      await request('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network error during sign out
    }
    setAuthToken(null);
  },
};
