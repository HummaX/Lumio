import React, { useState } from 'react';
import { UserPlus } from 'lucide-react';
import { api } from '../../api/client';
import { UserPermissions, UserRole } from '../../types';
import { defaultPermissionsForRole } from '../../utils/permissions';
import { UserPermissionsPicker } from './UserPermissionsPicker';

interface AdminAddUserFormProps {
  onCreated: () => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

export const AdminAddUserForm: React.FC<AdminAddUserFormProps> = ({ onCreated, onNotify }) => {
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('member');
  const [permissions, setPermissions] = useState<UserPermissions>(() =>
    defaultPermissionsForRole('member')
  );
  const [creating, setCreating] = useState(false);

  const handleRoleChange = (nextRole: UserRole) => {
    setRole(nextRole);
    setPermissions(defaultPermissionsForRole(nextRole));
  };

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!username.trim() || !password) return;
        setCreating(true);
        try {
          await api.adminCreateUser({
            username: username.trim().toLowerCase(),
            display_name: displayName.trim() || undefined,
            password,
            role,
            permissions,
          });
          setUsername('');
          setDisplayName('');
          setPassword('');
          setRole('member');
          setPermissions(defaultPermissionsForRole('member'));
          onNotify('User account created with feature permissions', 'success');
          onCreated();
        } catch (err: unknown) {
          onNotify(err instanceof Error ? err.message : 'Failed to create user', 'error');
        } finally {
          setCreating(false);
        }
      }}
      className="p-4 rounded-xl dc-docs-panel space-y-3.5"
    >
      <div className="flex items-center justify-between">
        <span className="text-[10.5px] font-mono uppercase tracking-[0.14em] text-zinc-500">
          Create New Account
        </span>
        <span className="text-[10.5px] font-mono text-zinc-400">
          Argon2id hashed · role-scoped
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
        <input
          type="text"
          required
          minLength={3}
          maxLength={32}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="Username (e.g. alex)"
          className="dc-docs-input px-3 py-2 rounded-lg text-xs"
        />
        <input
          type="text"
          maxLength={64}
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          placeholder="Display name (optional)"
          className="dc-docs-input px-3 py-2 rounded-lg text-xs"
        />
        <input
          type="password"
          required
          minLength={6}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password (min 6 chars)"
          className="dc-docs-input px-3 py-2 rounded-lg text-xs"
        />
        <select
          value={role}
          onChange={(e) => handleRoleChange(e.target.value as UserRole)}
          className="dc-docs-input px-2.5 py-2 rounded-lg text-xs font-mono"
        >
          <option value="admin">admin (Full + Admin)</option>
          <option value="member">member (Stream &amp; Upload)</option>
          <option value="viewer">viewer (Cinema Only)</option>
        </select>
        <button
          type="submit"
          disabled={creating}
          className="dc-docs-cta px-3.5 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
        >
          <UserPlus className="w-3.5 h-3.5" />
          <span>{creating ? 'Adding...' : 'Add User'}</span>
        </button>
      </div>

      <UserPermissionsPicker role={role} permissions={permissions} onChange={setPermissions} />
    </form>
  );
};
