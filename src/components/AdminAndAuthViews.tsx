import React, { useState, useEffect } from 'react';
import {
  Shield,
  UserPlus,
  KeyRound,
  Plus,
  Trash2,
  Sliders,
  Tag as TagIcon,
  Server,
  CheckCircle2,
  Lock,
  ArrowRight,
  ArrowLeft,
} from 'lucide-react';
import type {
  AuditLogRecord,
  FieldDefinition,
  FieldValueType,
  TagRecord,
  UserRecord,
  UserRole,
} from '../types/folio';
import { apiFetch, formatDateShort, setAuthToken } from '../lib/utils';

// ============================================================================
// 1. AUTHENTICATION PAGE (/auth)
// ============================================================================
interface AuthLoginViewProps {
  onLoginSuccess: (user: UserRecord) => void;
}

export const AuthLoginView: React.FC<AuthLoginViewProps> = ({ onLoginSuccess }) => {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('admin123');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Authentication failed');
        return;
      }
      if (data.token) {
        setAuthToken(data.token);
      }
      onLoginSuccess(data.user);
    } catch {
      setError('Network error while connecting to authentication service.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[82vh] flex items-center justify-center px-6 py-12 font-sans-ui">
      <div className="w-full max-w-md rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/80 dark:bg-[#1C1917] p-8 shadow-sm space-y-6" dir="rtl">
        <div className="space-y-1.5 border-b border-[#E7E2D8] dark:border-[#2E2A27] pb-4">
          <div className="flex items-center gap-2 text-xs font-medium text-[#9A3412] dark:text-[#FB923C]">
            <Lock className="w-3.5 h-3.5" />
            <span>سامانه کنترل دسترسی مبتنی بر نقش (RBAC)</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-serif-display font-extrabold text-[#0C0A09] dark:text-[#FAF8F5]">
            ورود به استودیو تحریریه فولیو
          </h1>
          <p className="text-xs text-[#78716C] dark:text-[#A8A29E]">
            جهت دسترسی به استودیو نگارش (<code className="font-mono-tabular" dir="ltr">/editor</code>) و مدیریت سامانه (<code className="font-mono-tabular" dir="ltr">/admin/users</code>) وارد شوید.
          </p>
        </div>

        {/* One-Click Seeded Credential Presets for Testing */}
        <div className="p-3 rounded-md border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] space-y-2">
          <div className="text-[11px] font-medium text-[#78716C]">
            حساب‌های آزمایشی پیش‌فرض (جهت پر کردن خودکار کلیک کنید):
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setUsername('admin');
                setPassword('admin123');
              }}
              className="px-2.5 py-1.5 rounded border border-[#E7E2D8] dark:border-[#2E2A27] hover:border-[#9A3412] text-right transition-colors"
            >
              <div className="text-xs font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
                مدیر ارشد (@admin)
              </div>
              <div className="text-[10px] font-mono-tabular text-[#78716C]" dir="ltr">Pass: admin123</div>
            </button>

            <button
              type="button"
              onClick={() => {
                setUsername('elena');
                setPassword('editor123');
              }}
              className="px-2.5 py-1.5 rounded border border-[#E7E2D8] dark:border-[#2E2A27] hover:border-[#9A3412] text-right transition-colors"
            >
              <div className="text-xs font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
                دبیر تحریریه (@elena)
              </div>
              <div className="text-[10px] font-mono-tabular text-[#78716C]" dir="ltr">Pass: editor123</div>
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB]">
              نام کاربری
            </label>
            <input
              type="text"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full px-3 py-2 rounded-md border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-sm font-mono-tabular focus:outline-none focus:border-[#9A3412]"
              dir="ltr"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB]">
              رمز عبور
            </label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3 py-2 rounded-md border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-sm font-mono-tabular focus:outline-none focus:border-[#9A3412]"
              dir="ltr"
            />
          </div>

          {error && (
            <div className="p-3 rounded border border-red-500/30 bg-red-500/10 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-md bg-[#9A3412] text-white text-xs font-semibold hover:bg-[#7C2D12] disabled:opacity-50 transition-colors shadow-sm"
          >
            <span>{loading ? 'در حال بررسی اطلاعات کاربری…' : 'ورود به استودیو تحریریه'}</span>
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
        </form>
      </div>
    </div>
  );
};

// ============================================================================
// 2. ADMIN DASHBOARD (/admin/users — Users RBAC, Dynamic Fields, Tags & AAA Audit)
// ============================================================================
interface AdminDashboardProps {
  currentUser: UserRecord;
  fieldDefinitions: FieldDefinition[];
  tags: TagRecord[];
  onRefreshSchema: () => void;
}

export const AdminDashboardView: React.FC<AdminDashboardProps> = ({
  currentUser,
  fieldDefinitions,
  tags,
  onRefreshSchema,
}) => {
  const [activeSection, setActiveSection] = useState<'users' | 'fields' | 'airgap'>('users');
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);

  // Create User State
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('EDITOR');
  const [userFeedback, setUserFeedback] = useState<string | null>(null);
  const [userError, setUserError] = useState<string | null>(null);

  // Create Dynamic Field State
  const [fieldName, setFieldName] = useState('');
  const [fieldLabel, setFieldLabel] = useState('');
  const [fieldType, setFieldType] = useState<FieldValueType>('STRING');
  const [fieldOptions, setFieldOptions] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);

  // Create Tag State
  const [newTagName, setNewTagName] = useState('');

  const fetchUsersAndAudit = async () => {
    const res = await apiFetch('/api/admin/users');
    if (res.ok) {
      const data = await res.json();
      setUsers(data.users || []);
      setAuditLogs(data.auditLogs || []);
    }
  };

  useEffect(() => {
    fetchUsersAndAudit();
  }, []);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setUserError(null);
    setUserFeedback(null);

    const res = await apiFetch('/api/admin/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: newUsername.trim(),
        displayName: newDisplayName.trim(),
        password: newPassword,
        role: newRole,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setUserError(data.error || 'Could not create user');
      return;
    }
    setNewUsername('');
    setNewDisplayName('');
    setNewPassword('');
    setUserFeedback(`Created ${data.user.role} account @${data.user.username}. They can now sign in at /auth.`);
    fetchUsersAndAudit();
  };

  const handleToggleUserRole = async (u: UserRecord) => {
    const nextRole: UserRole = u.role === 'ADMIN' ? 'EDITOR' : 'ADMIN';
    await apiFetch(`/api/admin/users/${u.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: nextRole }),
    });
    fetchUsersAndAudit();
  };

  const handleToggleUserActive = async (u: UserRecord) => {
    await apiFetch(`/api/admin/users/${u.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: !u.isActive }),
    });
    fetchUsersAndAudit();
  };

  const handleCreateField = async (e: React.FormEvent) => {
    e.preventDefault();
    setFieldError(null);
    const cleanKey =
      fieldName.trim() ||
      fieldLabel
        .trim()
        .replace(/[^a-zA-Z0-9]+(.)/g, (_, chr) => chr.toUpperCase())
        .replace(/^[^a-zA-Z]+/, '')
        .replace(/^./, (c) => c.toLowerCase());

    const optionsArr =
      fieldType === 'KEYWORD' && fieldOptions.trim()
        ? fieldOptions
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;

    const res = await apiFetch('/api/admin/fields', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: cleanKey,
        label: fieldLabel.trim(),
        type: fieldType,
        options: optionsArr,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFieldError(data.error || 'Failed to create field');
      return;
    }
    setFieldName('');
    setFieldLabel('');
    setFieldOptions('');
    onRefreshSchema();
    fetchUsersAndAudit();
  };

  const handleDeleteField = async (id: string) => {
    await apiFetch(`/api/admin/fields/${id}`, { method: 'DELETE' });
    onRefreshSchema();
  };

  const handleCreateTag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTagName.trim()) return;
    await apiFetch('/api/admin/tags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newTagName.trim() }),
    });
    setNewTagName('');
    onRefreshSchema();
  };

  const handleDeleteTag = async (id: string) => {
    await apiFetch(`/api/admin/tags/${id}`, { method: 'DELETE' });
    onRefreshSchema();
  };

  return (
    <div className="max-w-7xl mx-auto px-6 py-8 font-sans-ui space-y-8" dir="rtl">
      {/* Header & Section Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E7E2D8] dark:border-[#2E2A27] pb-5">
        <div>
          <h1 className="text-2xl sm:text-3xl font-serif-display font-extrabold text-[#0C0A09] dark:text-[#FAF8F5]">
            پیشخوان مدیریت — کاربران، فیلدهای پویا و برچسب‌ها
          </h1>
          <p className="text-xs text-[#78716C] mt-0.5">
            مسیر: <code className="font-mono-tabular" dir="ltr">/admin/users</code> · وارد شده با حساب مدیر ارشد: <strong>@{currentUser.username}</strong>
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-md bg-[#EBE6DF] dark:bg-[#262320] border border-[#E7E2D8] dark:border-[#2E2A27]">
          <button
            type="button"
            onClick={() => setActiveSection('users')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeSection === 'users'
                ? 'bg-[#FBF9F5] dark:bg-[#141210] text-[#1C1917] dark:text-[#F5F2EB] shadow-2xs font-semibold'
                : 'text-[#78716C] hover:text-[#1C1917]'
            }`}
          >
            <Shield className="w-3.5 h-3.5 text-[#9A3412]" />
            <span>کاربران و ثبت رویدادها ({users.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSection('fields')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeSection === 'fields'
                ? 'bg-[#FBF9F5] dark:bg-[#141210] text-[#1C1917] dark:text-[#F5F2EB] shadow-2xs font-semibold'
                : 'text-[#78716C] hover:text-[#1C1917]'
            }`}
          >
            <Sliders className="w-3.5 h-3.5 text-[#9A3412]" />
            <span>فیلدهای پویا و برچسب‌ها ({fieldDefinitions.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSection('airgap')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeSection === 'airgap'
                ? 'bg-[#FBF9F5] dark:bg-[#141210] text-[#1C1917] dark:text-[#F5F2EB] shadow-2xs font-semibold'
                : 'text-[#78716C] hover:text-[#1C1917]'
            }`}
          >
            <Server className="w-3.5 h-3.5 text-[#9A3412]" />
            <span>معماری محلی و داکر (Docker)</span>
          </button>
        </div>
      </div>

      {/* SECTION 1: USER MANAGEMENT & AAA AUDIT LOGS */}
      {activeSection === 'users' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Left 4 Cols: Create User Form */}
          <div className="lg:col-span-4">
            <form
              onSubmit={handleCreateUser}
              className="p-5 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/70 dark:bg-[#1C1917] space-y-4"
            >
              <div className="flex items-center gap-2 border-b border-[#E7E2D8] dark:border-[#2E2A27] pb-3">
                <UserPlus className="w-4 h-4 text-[#9A3412]" />
                <h2 className="text-sm font-semibold">ایجاد حساب کاربری جدید</h2>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium">نام کاربری (لاتین)</label>
                <input
                  type="text"
                  required
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  placeholder="مثال: s_kiani"
                  className="w-full px-3 py-1.5 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs font-mono-tabular"
                  dir="ltr"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium">نام و نام خانوادگی (نمایشی)</label>
                <input
                  type="text"
                  required
                  value={newDisplayName}
                  onChange={(e) => setNewDisplayName(e.target.value)}
                  placeholder="مثال: دکتر سهراب کیانی (پژوهشگر تاریخ)"
                  className="w-full px-3 py-1.5 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium">رمز عبور اولیه</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="حداقل ۶ نویسه..."
                  className="w-full px-3 py-1.5 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs font-mono-tabular"
                  dir="ltr"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium">نقش و سطح دسترسی</label>
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as UserRole)}
                  className="w-full px-3 py-1.5 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs"
                >
                  <option value="EDITOR">دبیر تحریریه (نگارش و ورود اسناد)</option>
                  <option value="ADMIN">مدیر ارشد (مدیریت کامل کاربران و ساختارها)</option>
                </select>
              </div>

              {userFeedback && (
                <div className="p-2.5 rounded border border-[#14532D]/40 bg-[#14532D]/10 text-xs text-[#14532D] dark:text-[#4ADE80]">
                  {userFeedback}
                </div>
              )}

              {userError && (
                <div className="p-2.5 rounded border border-red-500/40 bg-red-500/10 text-xs text-red-600">
                  {userError}
                </div>
              )}

              <button
                type="submit"
                className="w-full py-2 px-4 rounded bg-[#9A3412] text-white text-xs font-medium hover:bg-[#7C2D12] transition-colors shadow-sm"
              >
                ثبت و فعال‌سازی حساب کاربری
              </button>
            </form>
          </div>

          {/* Right 8 Cols: Users Directory + AAA Security Audit Log */}
          <div className="lg:col-span-8 space-y-6">
            <div className="rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#1C1917] overflow-hidden">
              <div className="px-4 py-3 border-b border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#141210] flex items-center justify-between">
                <span className="text-xs font-semibold">فهرست کاربران و نقش‌های تحریریه</span>
                <span className="text-[11px] font-mono-tabular text-[#78716C]" dir="ltr">
                  PBKDF2-SHA512 + Signed Tokens
                </span>
              </div>
              <table className="w-full text-right border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E7E2D8] dark:border-[#2E2A27] text-[#78716C]">
                    <th className="py-2.5 px-4">نام کاربری</th>
                    <th className="py-2.5 px-4">عنوان نمایشی</th>
                    <th className="py-2.5 px-4">نقش</th>
                    <th className="py-2.5 px-4">وضعیت</th>
                    <th className="py-2.5 px-4 text-left">عملیات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E7E2D8] dark:divide-[#2E2A27]">
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-[#F4EFE6]/40 dark:hover:bg-[#262320]/40">
                      <td className="py-2.5 px-4 font-mono-tabular font-medium" dir="ltr">@{u.username}</td>
                      <td className="py-2.5 px-4">{u.displayName}</td>
                      <td className="py-2.5 px-4 font-mono-tabular">
                        <span
                          className={
                            u.role === 'ADMIN'
                              ? 'text-[#9A3412] dark:text-[#FB923C] font-semibold'
                              : 'text-[#1C1917] dark:text-[#F5F2EB]'
                          }
                        >
                          {u.role === 'ADMIN' ? 'مدیر ارشد' : 'دبیر تحریریه'}
                        </span>
                      </td>
                      <td className="py-2.5 px-4">
                        {u.isActive ? (
                          <span className="text-[#14532D] dark:text-[#4ADE80] font-medium">
                            فعال
                          </span>
                        ) : (
                          <span className="text-red-600">معلق</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-left space-x-2 space-x-reverse">
                        <button
                          type="button"
                          onClick={() => handleToggleUserRole(u)}
                          className="px-2 py-1 rounded border border-[#E7E2D8] dark:border-[#2E2A27] text-[11px] hover:border-[#9A3412]"
                        >
                          تغییر به {u.role === 'ADMIN' ? 'دبیر' : 'مدیر'}
                        </button>
                        {u.username !== 'admin' && (
                          <button
                            type="button"
                            onClick={() => handleToggleUserActive(u)}
                            className="px-2 py-1 rounded border border-[#E7E2D8] dark:border-[#2E2A27] text-[11px] hover:border-red-600"
                          >
                            {u.isActive ? 'تعلیق' : 'فعال‌سازی'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* AAA Accounting / Audit Log */}
            <div className="rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#1C1917] overflow-hidden">
              <div className="px-4 py-3 border-b border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#141210] flex items-center justify-between">
                <span className="text-xs font-semibold">
                  دفتر ثبت رویدادهای امنیتی و تغییرات تحریریه (Audit Log)
                </span>
                <KeyRound className="w-3.5 h-3.5 text-[#78716C]" />
              </div>
              <div className="max-h-56 overflow-y-auto divide-y divide-[#E7E2D8] dark:divide-[#2E2A27] text-xs">
                {auditLogs.map((log) => (
                  <div key={log.id} className="px-4 py-2 flex items-center justify-between gap-4">
                    <div className="flex items-center gap-2 truncate">
                      <span className="font-mono-tabular font-semibold text-[#9A3412]">
                        {log.action}
                      </span>
                      <span className="text-[#78716C]" dir="ltr">@{log.username}</span>
                      <span className="text-[#292524] dark:text-[#E7E5E4] truncate">
                        — {log.details}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono-tabular text-[#78716C] shrink-0">
                      {formatDateShort(log.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 2: DYNAMIC FIELDS SCHEMA BUILDER & TAG MANAGEMENT */}
      {activeSection === 'fields' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Left 5 Cols: Create Dynamic Field + Create Tag */}
          <div className="lg:col-span-5 space-y-6">
            <form
              onSubmit={handleCreateField}
              className="p-5 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/70 dark:bg-[#1C1917] space-y-4"
            >
              <div className="border-b border-[#E7E2D8] dark:border-[#2E2A27] pb-3">
                <h2 className="text-sm font-semibold">تعریف فیلد فراداده‌ای جدید برای اسناد</h2>
                <p className="text-xs text-[#78716C] mt-1">
                  فیلدهای جدید به نوار کناری استودیو افزوده شده و فیلترهای جستجوی آن به طور خودکار در صفحه اصلی فعال می‌گردد.
                </p>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium">عنوان فیلد (نمایش به کاربر)</label>
                <input
                  type="text"
                  required
                  value={fieldLabel}
                  onChange={(e) => setFieldLabel(e.target.value)}
                  placeholder="مثال: سده تاریخی، محل کاوش یا موزه نگهدارنده"
                  className="w-full px-3 py-1.5 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium">
                  شناسه فیلد (اختیاری — در صورت خالی بودن خودکار ایجاد می‌شود)
                </label>
                <input
                  type="text"
                  value={fieldName}
                  onChange={(e) => setFieldName(e.target.value)}
                  placeholder="e.g. historicalCentury"
                  className="w-full px-3 py-1.5 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs font-mono-tabular"
                  dir="ltr"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium">نوع داده</label>
                <select
                  value={fieldType}
                  onChange={(e) => setFieldType(e.target.value as FieldValueType)}
                  className="w-full px-3 py-1.5 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs"
                >
                  <option value="STRING">متن ساده (STRING)</option>
                  <option value="NUMBER">عدد و معیار مقداری (NUMBER)</option>
                  <option value="DATE">تاریخ و سال (DATE)</option>
                  <option value="KEYWORD">کلیدواژه و دسته‌بندی موضوعی (KEYWORD)</option>
                </select>
              </div>

              {fieldType === 'KEYWORD' && (
                <div className="space-y-1">
                  <label className="block text-xs font-medium">
                    گزینه‌های پیشنهادی کلیدواژه (با ویرگول جدا کنید)
                  </label>
                  <input
                    type="text"
                    value={fieldOptions}
                    onChange={(e) => setFieldOptions(e.target.value)}
                    placeholder="مثال: سلجوقی، ایلخانی، صفوی، تیموری"
                    className="w-full px-3 py-1.5 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs"
                  />
                </div>
              )}

              {fieldError && (
                <div className="p-2.5 rounded border border-red-500/40 bg-red-500/10 text-xs text-red-600">
                  {fieldError}
                </div>
              )}

              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-4 rounded bg-[#9A3412] text-white text-xs font-medium hover:bg-[#7C2D12] shadow-sm"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>افزودن فیلد به ساختار اسناد</span>
              </button>
            </form>

            {/* Define Tag Form */}
            <form
              onSubmit={handleCreateTag}
              className="p-5 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/70 dark:bg-[#1C1917] space-y-3"
            >
              <div className="flex items-center gap-2">
                <TagIcon className="w-4 h-4 text-[#9A3412]" />
                <h2 className="text-sm font-semibold">ایجاد برچسب موضوعی جدید</h2>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={newTagName}
                  onChange={(e) => setNewTagName(e.target.value)}
                  placeholder="نام برچسب جدید (مانند: گچ‌بری)..."
                  className="flex-1 px-3 py-1.5 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs"
                />
                <button
                  type="submit"
                  className="px-3.5 py-1.5 rounded bg-[#9A3412] text-white text-xs font-medium hover:bg-[#7C2D12] whitespace-nowrap shadow-sm"
                >
                  افزودن برچسب
                </button>
              </div>
            </form>
          </div>

          {/* Right 7 Cols: Active Dynamic Fields Schema & Tags */}
          <div className="lg:col-span-7 space-y-6">
            <div className="rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#1C1917] overflow-hidden">
              <div className="px-4 py-3 border-b border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#141210] flex items-center justify-between">
                <span className="text-xs font-semibold">
                  فیلدهای فعال فراداده اسناد
                </span>
                <span className="text-[11px] font-mono-tabular text-[#78716C]">
                  پشتیبانی از انواع: متنی · عددی · تاریخی · کلیدواژه
                </span>
              </div>
              <table className="w-full text-right border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E7E2D8] dark:border-[#2E2A27] text-[#78716C]">
                    <th className="py-2.5 px-4">عنوان فیلد</th>
                    <th className="py-2.5 px-4">کلید سامانه</th>
                    <th className="py-2.5 px-4">نوع مقدار</th>
                    <th className="py-2.5 px-4 text-left">عملیات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E7E2D8] dark:divide-[#2E2A27]">
                  {fieldDefinitions.map((f) => (
                    <tr key={f.id}>
                      <td className="py-2.5 px-4 font-medium">
                        {f.label}
                        {f.isDefault && (
                          <span className="mr-2 text-[10px] font-mono-tabular text-[#9A3412]">
                            [پیش‌فرض سامانه]
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 font-mono-tabular text-[#78716C]" dir="ltr">{f.name}</td>
                      <td className="py-2.5 px-4 font-mono-tabular">{f.type}</td>
                      <td className="py-2.5 px-4 text-left">
                        {!f.isDefault && (
                          <button
                            type="button"
                            onClick={() => handleDeleteField(f.id)}
                            className="p-1 text-[#78716C] hover:text-red-600"
                            title="حذف فیلد"
                          >
                            <Trash2 className="w-3.5 h-3.5 inline" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Tags List */}
            <div className="p-5 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#1C1917] space-y-3">
              <div className="text-xs font-semibold">برچسب‌های موضوعی ثبت‌شده ({tags.length})</div>
              <div className="flex flex-wrap gap-2">
                {tags.map((t) => (
                  <div
                    key={t.id}
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#141210] text-xs"
                  >
                    <span>#{t.name}</span>
                    <span className="font-mono-tabular text-[11px] text-[#78716C]">
                      ({t.postCount || 0})
                    </span>
                    <button
                      type="button"
                      onClick={() => handleDeleteTag(t.id)}
                      className="text-[#78716C] hover:text-red-600"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 3: AIR-GAPPED MONOREPO, PRISMA & DOCKER COMPOSE TOPOLOGY */}
      {activeSection === 'airgap' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="p-5 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/60 dark:bg-[#1C1917] space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#14532D] dark:text-[#4ADE80]">
              <CheckCircle2 className="w-4 h-4" />
              <span>معماری خودمیزبان و مستقل</span>
            </div>
            <p className="text-xs text-[#57534E] dark:text-[#A8A29E] leading-relaxed">
              اجرای کاملاً مستقل بدون نیاز به اینترنت و بدون ارسال داده‌ها به خارج از سرور با سازگاری کامل با استانداردهای وب مدرن.
            </p>
          </div>

          <div className="p-5 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/60 dark:bg-[#1C1917] space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#14532D] dark:text-[#4ADE80]">
              <CheckCircle2 className="w-4 h-4" />
              <span>مخزن محتوایی ضد تکرار (SHA-256)</span>
            </div>
            <p className="text-xs text-[#57534E] dark:text-[#A8A29E] leading-relaxed">
              هر تصویر یا پرونده چندرسانه‌ای بارگذاری‌شده یا واردشده از ابسیدین با هش SHA-256 بررسی شده و از ذخیره داده‌های تکراری جلوگیری می‌شود.
            </p>
          </div>

          <div className="p-5 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/60 dark:bg-[#1C1917] space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#14532D] dark:text-[#4ADE80]">
              <CheckCircle2 className="w-4 h-4" />
              <span>کانتینرهای توسعه و استقرار داکر (Docker)</span>
            </div>
            <p className="text-xs text-[#57534E] dark:text-[#A8A29E] leading-relaxed">
              پشتیبانی دوگانه هم برای حالت توسعه زنده با بارگذاری مجدد سریع (<code className="font-mono-tabular">docker-compose.dev.yml</code>) و هم برای نسخه نهایی کامپایل‌شده (<code className="font-mono-tabular">docker-compose.yml</code>).
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
