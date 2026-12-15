import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { HttpService } from '../providers/services/http.service';
import { LocalService } from '../providers/storage/local.service';
import { ThemeService } from '../providers/storage/theme.service';
import { SessionManagerService } from '../providers/session-manager.service';
import { LoginDetail, SessionUser } from '../models/model';
import {
  EmploymentType,
  RegisteredUserResponse,
  UpdateUserRequest,
  UserDepartment,
  UserRole,
} from '../manage/user-management.model';

export type ProfileTab = 'overview' | 'edit' | 'security';

export interface ProfileFormModel {
  id: string;
  userId: string;
  organizationId?: number;
  employeeCode: string;
  code: string;
  firstName: string;
  lastName: string;
  fatherName: string;
  motherName: string;
  email: string;
  mobile: string;
  alternateNumber: string;
  username: string;
  avatarUrl: string;
  designation: string;
  department: UserDepartment;
  departmentId?: number;
  reportingManagerId?: number;
  joiningDate: string;
  employmentType?: EmploymentType;
  role: UserRole;
  roleId: number;
  isOrganizationAdmin: boolean;
  dateOfBirth: string;
  gender?: 'm' | 'f' | 'o';
  maritalStatus: boolean;
  nationality: string;
  address: string;
  city: string;
  state: string;
  country: string;
  pinCode: number | null;
  status: string;
  isActive: boolean;
  isAccountConfig: boolean;
  mfaEnabled: boolean;
  createdAt?: string;
  updatedAt?: string;
}

@Component({
  selector: 'app-profile',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './profile.component.html',
  styleUrl: './profile.component.css',
})
export class ProfileComponent implements OnInit {
  private httpService = inject(HttpService);
  private localService = inject(LocalService);
  private router = inject(Router);
  private sessionManager = inject(SessionManagerService);
  public themeService = inject(ThemeService);

  readonly activeTab = signal<ProfileTab>('overview');
  readonly isLoading = signal<boolean>(true);
  readonly isSaving = signal<boolean>(false);
  readonly isSavingPassword = signal<boolean>(false);
  readonly loadError = signal<string | null>(null);
  readonly copiedKey = signal<string | null>(null);
  readonly avatarLoadFailed = signal<boolean>(false);
  readonly toastNotification = signal<{ message: string; type: 'success' | 'danger' | 'info' } | null>(null);

  readonly profile = signal<ProfileFormModel>(this.buildEmptyProfile());
  formModel: ProfileFormModel = this.buildEmptyProfile();

  // Security tab fields
  newPassword: string = '';
  confirmPassword: string = '';
  showNewPassword = signal<boolean>(false);
  showConfirmPassword = signal<boolean>(false);

  readonly departments: UserDepartment[] = [
    'Engineering',
    'Product',
    'Design',
    'Marketing',
    'Sales',
    'Operations',
    'HR',
    'Executive',
  ];

  readonly employmentTypes: { value: EmploymentType; label: string }[] = [
    { value: 'FULL_TIME', label: 'Full Time' },
    { value: 'PART_TIME', label: 'Part Time' },
    { value: 'CONTRACT', label: 'Contract' },
    { value: 'INTERN', label: 'Intern' },
  ];

  readonly roles: UserRole[] = ['Admin', 'Moderator', 'Host', 'Member', 'Guest'];

  readonly fullName = computed(() => {
    const p = this.profile();
    return `${p.firstName || ''} ${p.lastName || ''}`.trim() || p.username || p.email || 'My Account';
  });

  readonly initials = computed(() => {
    const name = this.fullName();
    const parts = name.split(/\s+/).filter(Boolean).slice(0, 2);
    if (parts.length === 0) return 'ME';
    return parts.map(part => part.charAt(0).toUpperCase()).join('');
  });

  readonly avatarColor = computed(() => {
    const palette = ['#5b5fc7', '#4f46e5', '#0ea5e9', '#10b981', '#8b5cf6', '#ec4899', '#f59e0b'];
    const seed = this.fullName() + (this.profile().email || '');
    let hash = 0;
    for (let i = 0; i < seed.length; i++) {
      hash = seed.charCodeAt(i) + ((hash << 5) - hash);
    }
    return palette[Math.abs(hash) % palette.length];
  });

  readonly browserLabel = computed(() => this.localService.getBrowserName());

  ngOnInit(): void {
    this.hydrateFromSession();
    this.fetchCurrentUserFromServer();
  }

  private buildEmptyProfile(): ProfileFormModel {
    return {
      id: '',
      userId: '',
      organizationId: undefined,
      employeeCode: '',
      code: 'BOT',
      firstName: '',
      lastName: '',
      fatherName: '',
      motherName: '',
      email: '',
      mobile: '',
      alternateNumber: '',
      username: '',
      avatarUrl: '',
      designation: '',
      department: 'Engineering',
      departmentId: undefined,
      reportingManagerId: undefined,
      joiningDate: '',
      employmentType: undefined,
      role: 'Member',
      roleId: 4,
      isOrganizationAdmin: false,
      dateOfBirth: '',
      gender: undefined,
      maritalStatus: false,
      nationality: '',
      address: '',
      city: '',
      state: '',
      country: '',
      pinCode: null,
      status: 'ACTIVE',
      isActive: true,
      isAccountConfig: true,
      mfaEnabled: false,
    };
  }

  private hydrateFromSession(): void {
    const loginDetail = this.localService.getLoginDetail();
    const sessionUser = this.localService.getUser();
    const merged = { ...(sessionUser || {}), ...(loginDetail || {}) } as LoginDetail & SessionUser & Record<string, any>;

    const base = this.mapServerToModel(merged, this.buildEmptyProfile());
    this.profile.set(base);
    this.formModel = { ...base };
  }

  async fetchCurrentUserFromServer(): Promise<void> {
    const loginDetail = this.localService.getLoginDetail();
    const sessionUser = this.localService.getUser();
    const lookupId = String(loginDetail?.userId || sessionUser?.userId || '').trim();

    if (!lookupId) {
      this.isLoading.set(false);
      this.loadError.set('Current user identifier is unavailable in your session.');
      return;
    }

    this.isLoading.set(true);
    this.loadError.set(null);
    this.avatarLoadFailed.set(false);

    try {
      const res: any = await this.httpService.get(`user/by-user-id/${encodeURIComponent(lookupId)}`);
      const serverUser = this.unwrapUserResponse(res);
      if (serverUser) {
        const mapped = this.mapServerToModel(serverUser, this.profile());
        this.profile.set(mapped);
        this.formModel = { ...mapped };
        this.syncSessionStorage(mapped, serverUser);
      }
    } catch (err: any) {
      console.warn('Could not refresh profile from user/by-user-id API:', err);
      this.loadError.set('Showing cached session profile. Live server details could not be refreshed.');
    } finally {
      this.isLoading.set(false);
    }
  }

  private unwrapUserResponse(res: any): RegisteredUserResponse | null {
    if (!res) return null;
    if (res.responseBody && typeof res.responseBody === 'object' && !res.responseBody.httpStatusMessage) {
      return res.responseBody as RegisteredUserResponse;
    }
    if (res.id || res.userId || res.email || res.firstName) {
      return res as RegisteredUserResponse;
    }
    return null;
  }

  private mapServerToModel(
    raw: (RegisteredUserResponse | LoginDetail | SessionUser) & Record<string, any>,
    fallback: ProfileFormModel
  ): ProfileFormModel {
    const isAdmin = Boolean(raw.isOrganizationAdmin ?? fallback.isOrganizationAdmin);
    const resolvedRoleId = raw.roleId ?? fallback.roleId ?? (isAdmin ? 1 : 4);
    const resolvedRole: UserRole = isAdmin ? 'Admin' : this.mapRoleIdToRole(resolvedRoleId);

    const rawEmpType = String(raw.employmentType ?? fallback.employmentType ?? '').trim().toUpperCase();
    const validEmpType: EmploymentType | undefined =
      rawEmpType === 'FULL_TIME' || rawEmpType === 'PART_TIME' || rawEmpType === 'CONTRACT' || rawEmpType === 'INTERN'
        ? (rawEmpType as EmploymentType)
        : undefined;

    const rawGender = String(raw.gender ?? fallback.gender ?? '').trim().toLowerCase();
    const validGender: 'm' | 'f' | 'o' | undefined =
      rawGender === 'm' || rawGender === 'male'
        ? 'm'
        : rawGender === 'f' || rawGender === 'female'
          ? 'f'
          : rawGender === 'o' || rawGender === 'other'
            ? 'o'
            : undefined;

    const resolvedDept = (raw.department || raw.departmentName || fallback.department || 'Engineering') as UserDepartment;
    const rawUserIdVal = raw.userId ?? fallback.userId ?? raw.id ?? '';
    const resolvedEmpCode = String(raw.employeeCode || raw['empCode'] || fallback.employeeCode || (typeof raw.id === 'string' && !/^\d+$/.test(raw.id) ? raw.id : '')).trim();
    const resolvedOrgId =
      raw.organizationId !== undefined && raw.organizationId !== null && Number(raw.organizationId) > 0
        ? Number(raw.organizationId)
        : fallback.organizationId;

    return {
      id: String(raw.id ?? fallback.id ?? resolvedEmpCode ?? rawUserIdVal ?? '').trim(),
      userId: String(rawUserIdVal ?? '').trim(),
      organizationId: resolvedOrgId,
      employeeCode: resolvedEmpCode,
      code: String(raw.code || fallback.code || 'BOT').trim().toUpperCase(),
      firstName: String(raw.firstName ?? fallback.firstName ?? '').trim(),
      lastName: String(raw.lastName ?? fallback.lastName ?? '').trim(),
      fatherName: String(raw.fatherName ?? fallback.fatherName ?? '').trim(),
      motherName: String(raw.motherName ?? fallback.motherName ?? '').trim(),
      email: String(raw.email ?? fallback.email ?? '').trim(),
      mobile: String(raw.mobile ?? raw['phone'] ?? fallback.mobile ?? '').trim(),
      alternateNumber: String(raw.alternateNumber ?? fallback.alternateNumber ?? '').trim(),
      username:
        String(raw.username ?? fallback.username ?? '').trim() ||
        `${String(raw.firstName || 'user').toLowerCase()}.${String(raw.lastName || 'me').toLowerCase()}`.replace(/\s+/g, ''),
      avatarUrl: String(raw.imageURL || raw.avatarUrl || fallback.avatarUrl || '').trim(),
      designation: String(raw.designation ?? fallback.designation ?? '').trim(),
      department: resolvedDept,
      departmentId: raw.departmentId ?? fallback.departmentId,
      reportingManagerId: raw.reportingManagerId ?? fallback.reportingManagerId,
      joiningDate: this.formatDateInput(raw.joiningDate ?? fallback.joiningDate),
      employmentType: validEmpType,
      role: resolvedRole,
      roleId: resolvedRoleId,
      isOrganizationAdmin: isAdmin,
      dateOfBirth: this.formatDateInput(raw.dateOfBirth ?? fallback.dateOfBirth),
      gender: validGender,
      maritalStatus: Boolean(raw.maritalStatus ?? fallback.maritalStatus),
      nationality: String(raw.nationality ?? fallback.nationality ?? '').trim(),
      address: String(raw.address ?? fallback.address ?? '').trim(),
      city: String(raw.city ?? fallback.city ?? '').trim(),
      state: String(raw.state ?? fallback.state ?? '').trim(),
      country: String(raw.country ?? fallback.country ?? '').trim(),
      pinCode: raw.pinCode !== undefined && raw.pinCode !== null && String(raw.pinCode).trim() !== '' ? Number(raw.pinCode) : fallback.pinCode,
      status: String(raw.status || fallback.status || 'ACTIVE').toUpperCase(),
      isActive: raw.isActive ?? fallback.isActive ?? true,
      isAccountConfig: raw.isAccountConfig ?? fallback.isAccountConfig ?? true,
      mfaEnabled: Boolean(raw.mfaEnabled ?? raw.isTwoFactorEnabled ?? fallback.mfaEnabled),
      createdAt: raw.createdOn || raw.createdAt || fallback.createdAt,
      updatedAt: raw.updatedOn || raw.updatedAt || fallback.updatedAt,
    };
  }

  private formatDateInput(value?: string | Date | null): string {
    if (!value) return '';
    if (value instanceof Date) {
      return isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
    }
    const raw = String(value).trim();
    if (!raw) return '';
    if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
      return raw.slice(0, 10);
    }
    const parsed = new Date(raw);
    return isNaN(parsed.getTime()) ? '' : parsed.toISOString().slice(0, 10);
  }

  private mapRoleIdToRole(roleId?: number): UserRole {
    switch (roleId) {
      case 1:
        return 'Admin';
      case 2:
        return 'Moderator';
      case 3:
        return 'Host';
      case 5:
        return 'Guest';
      case 4:
      default:
        return 'Member';
    }
  }

  private mapRoleToRoleId(role?: UserRole): number {
    switch (role) {
      case 'Admin':
        return 1;
      case 'Moderator':
        return 2;
      case 'Host':
        return 3;
      case 'Guest':
        return 5;
      case 'Member':
      default:
        return 4;
    }
  }

  setTab(tab: ProfileTab): void {
    if (tab === 'edit') {
      this.formModel = { ...this.profile() };
      this.avatarLoadFailed.set(false);
    }
    this.activeTab.set(tab);
  }

  discardChanges(): void {
    this.formModel = { ...this.profile() };
    this.avatarLoadFailed.set(false);
    this.activeTab.set('overview');
    this.showToast('Unsaved changes discarded', 'info');
  }

  onRoleChange(role: UserRole): void {
    if (!this.profile().isOrganizationAdmin) return;
    this.formModel.role = role;
    this.formModel.roleId = this.mapRoleToRoleId(role);
    this.formModel.isOrganizationAdmin = role === 'Admin';
  }

  private optionalTrim(value: unknown): string | undefined {
    const clean = String(value ?? '').trim();
    return clean.length > 0 ? clean : undefined;
  }

  private resolveSessionOrgId(): number | undefined {
    const loginDetail = this.localService.getLoginDetail();
    const sessionUser = this.localService.getUser();
    const candidates = [this.formModel.organizationId, this.profile().organizationId, loginDetail?.organizationId, sessionUser?.organizationId];
    for (const raw of candidates) {
      if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed > 0) {
          return parsed;
        }
      }
    }
    return undefined;
  }

  async saveProfile(): Promise<void> {
    if (this.isSaving()) return;

    const firstName = (this.formModel.firstName || '').trim();
    const lastName = (this.formModel.lastName || '').trim();
    const email = (this.formModel.email || '').trim().toLowerCase();
    const mobile = (this.formModel.mobile || '').trim();

    if (!firstName || !email || !mobile) {
      this.showToast('First Name, Email, and Mobile Number are required.', 'danger');
      return;
    }

    const orgId = this.resolveSessionOrgId();
    const numericUserId = /^\d+$/.test(String(this.formModel.userId ?? '').trim())
      ? Number(String(this.formModel.userId).trim())
      : NaN;
    const empCode = String(this.formModel.employeeCode ?? '').trim();

    if (!orgId) {
      this.showToast('Organization ID is missing in your profile session. Please refresh or sign in again.', 'danger');
      return;
    }
    if (!Number.isFinite(numericUserId) || numericUserId <= 0) {
      this.showToast('Numeric User ID could not be verified from server yet. Click Refresh and try again.', 'danger');
      return;
    }
    if (!empCode || empCode === '0') {
      this.showToast('Employee Code is required to save profile changes.', 'danger');
      return;
    }

    const targetId = String(this.formModel.id || empCode || numericUserId).trim();
    const pinCodeVal =
      this.formModel.pinCode !== undefined && this.formModel.pinCode !== null && String(this.formModel.pinCode).trim() !== ''
        ? Number(this.formModel.pinCode)
        : null;
    const managerIdVal =
      this.formModel.reportingManagerId !== undefined &&
      this.formModel.reportingManagerId !== null &&
      String(this.formModel.reportingManagerId).trim() !== ''
        ? Number(this.formModel.reportingManagerId)
        : null;
    const avatarVal = this.optionalTrim(this.formModel.avatarUrl);

    const payload: UpdateUserRequest = {
      id: targetId,
      userId: numericUserId,
      organizationId: orgId,
      employeeCode: empCode,
      firstName,
      lastName,
      fatherName: this.optionalTrim(this.formModel.fatherName),
      motherName: this.optionalTrim(this.formModel.motherName),
      email,
      mobile,
      alternateNumber: this.optionalTrim(this.formModel.alternateNumber),
      username:
        this.optionalTrim(this.formModel.username) ||
        `${firstName.toLowerCase().replace(/[^a-z0-9]/g, '')}.${(lastName || 'user').toLowerCase().replace(/[^a-z0-9]/g, '')}`,
      avatarUrl: avatarVal,
      imageURL: avatarVal,
      status: (this.formModel.status || 'ACTIVE').toUpperCase(),
      code: (this.formModel.code || 'BOT').trim().toUpperCase().slice(0, 5),
      roleId: this.formModel.roleId ?? this.mapRoleToRoleId(this.formModel.role),
      designation: this.optionalTrim(this.formModel.designation),
      departmentId: this.formModel.departmentId,
      department: this.formModel.department,
      reportingManagerId: managerIdVal,
      joiningDate: this.optionalTrim(this.formModel.joiningDate),
      employmentType: this.formModel.employmentType,
      isOrganizationAdmin: Boolean(this.formModel.isOrganizationAdmin),
      dateOfBirth: this.optionalTrim(this.formModel.dateOfBirth),
      gender: this.optionalTrim(this.formModel.gender),
      maritalStatus: Boolean(this.formModel.maritalStatus),
      nationality: this.optionalTrim(this.formModel.nationality),
      address: this.optionalTrim(this.formModel.address),
      city: this.optionalTrim(this.formModel.city),
      state: this.optionalTrim(this.formModel.state),
      country: this.optionalTrim(this.formModel.country),
      pinCode: pinCodeVal,
      isActive: Boolean(this.formModel.isActive),
      isAccountConfig: Boolean(this.formModel.isAccountConfig),
      mfaEnabled: Boolean(this.formModel.mfaEnabled),
    };

    this.isSaving.set(true);
    try {
      const res: any = await this.httpService.put(`user/update/${encodeURIComponent(targetId)}`, payload, { maxRetries: 0 });
      const isSuccess = res && (res.isSuccess === true || res.httpStatusCode === 200 || res.httpStatusCode === 201);
      if (!isSuccess) {
        const errMsg =
          res?.responseBody?.httpStatusMessage ||
          res?.httpStatusMessage ||
          res?.message ||
          res?.errorMessage ||
          'Failed to update profile';
        this.showToast(errMsg, 'danger');
        return;
      }

      const returnedUser = this.unwrapUserResponse(res);
      const updatedModel = this.mapServerToModel(returnedUser || (payload as any), {
        ...this.formModel,
        firstName,
        lastName,
        email,
        mobile,
        avatarUrl: avatarVal || '',
      });
      this.profile.set(updatedModel);
      this.formModel = { ...updatedModel };
      this.syncSessionStorage(updatedModel, returnedUser);
      this.activeTab.set('overview');
      this.showToast(res?.httpStatusMessage || 'Your profile has been updated.', 'success');
    } catch (err: any) {
      this.showToast(err?.message || err?.errorMessage || 'Error saving profile changes', 'danger');
    } finally {
      this.isSaving.set(false);
    }
  }

  async savePasswordAndSecurity(changePassword: boolean = true): Promise<void> {
    if (this.isSavingPassword()) return;

    const p = this.profile();
    const orgId = this.resolveSessionOrgId();
    const numericUserId = /^\d+$/.test(String(p.userId ?? '').trim()) ? Number(p.userId) : NaN;
    const empCode = String(p.employeeCode ?? '').trim();

    if (!orgId || !Number.isFinite(numericUserId) || numericUserId <= 0 || !empCode || empCode === '0') {
      this.showToast('Unable to update security settings until profile identifiers are loaded.', 'danger');
      return;
    }

    if (changePassword) {
      const pwd = (this.newPassword || '').trim();
      const confirm = (this.confirmPassword || '').trim();
      if (!pwd || pwd.length < 6) {
        this.showToast('New password must be at least 6 characters long.', 'danger');
        return;
      }
      if (pwd !== confirm) {
        this.showToast('New password and confirm password do not match.', 'danger');
        return;
      }
    }

    const targetId = String(p.id || empCode || numericUserId).trim();
    const payload: UpdateUserRequest = {
      id: targetId,
      userId: numericUserId,
      organizationId: orgId,
      employeeCode: empCode,
      firstName: p.firstName,
      lastName: p.lastName,
      email: p.email,
      mobile: p.mobile,
      username: p.username,
      code: p.code,
      roleId: p.roleId,
      isOrganizationAdmin: p.isOrganizationAdmin,
      isActive: p.isActive,
      isAccountConfig: p.isAccountConfig,
      mfaEnabled: Boolean(this.formModel.mfaEnabled),
      ...(changePassword && this.newPassword.trim() ? { password: this.newPassword.trim() } : {}),
    };

    this.isSavingPassword.set(true);
    try {
      const res: any = await this.httpService.put(`user/update/${encodeURIComponent(targetId)}`, payload, { maxRetries: 0 });
      const isSuccess = res && (res.isSuccess === true || res.httpStatusCode === 200 || res.httpStatusCode === 201);
      if (!isSuccess) {
        const errMsg = res?.responseBody?.httpStatusMessage || res?.httpStatusMessage || res?.message || 'Failed to update security settings';
        this.showToast(errMsg, 'danger');
        return;
      }

      this.profile.update(curr => ({ ...curr, mfaEnabled: Boolean(this.formModel.mfaEnabled) }));
      this.newPassword = '';
      this.confirmPassword = '';
      this.showToast(changePassword ? 'Password and security settings updated.' : 'Security preferences updated.', 'success');
    } catch (err: any) {
      this.showToast(err?.message || 'Error updating security settings', 'danger');
    } finally {
      this.isSavingPassword.set(false);
    }
  }

  private syncSessionStorage(model: ProfileFormModel, serverUser?: RegisteredUserResponse | null): void {
    const existingLogin = this.localService.getLoginDetail();
    const existingSession = this.localService.getUser();

    const updatedLogin: LoginDetail = {
      ...(existingLogin || {}),
      userId: existingLogin?.userId || model.id || model.userId,
      code: model.code || existingLogin?.code,
      email: model.email || existingLogin?.email,
      isActive: model.isActive,
      organizationId: model.organizationId ?? existingLogin?.organizationId ?? null,
      firstName: model.firstName || existingLogin?.firstName,
      lastName: model.lastName ?? existingLogin?.lastName,
      mobile: model.mobile || existingLogin?.mobile,
      designation: model.designation || existingLogin?.designation,
      departmentId: model.departmentId ?? existingLogin?.departmentId ?? null,
      reportingManagerId: model.reportingManagerId ?? existingLogin?.reportingManagerId ?? null,
      joiningDate: model.joiningDate || existingLogin?.joiningDate || null,
      employmentType: model.employmentType || existingLogin?.employmentType,
      isOrganizationAdmin: model.isOrganizationAdmin,
      gender: model.gender || existingLogin?.gender,
      isLogin: existingLogin?.isLogin ?? true,
    };

    this.localService.setLoginDetail(updatedLogin);

    if (existingSession) {
      this.localService.setUser({
        ...existingSession,
        ...updatedLogin,
        userId: existingSession.userId || serverUser?.id || model.id || model.userId,
      });
    }
  }

  copyValue(label: string, value?: string | number | null): void {
    const text = String(value ?? '').trim();
    if (!text) return;
    navigator.clipboard?.writeText(text).then(() => {
      this.copiedKey.set(label);
      setTimeout(() => {
        if (this.copiedKey() === label) this.copiedKey.set(null);
      }, 1500);
    }).catch(() => {});
  }

  getGenderLabel(gender?: string): string {
    switch (String(gender || '').toLowerCase()) {
      case 'm':
      case 'male':
        return 'Male';
      case 'f':
      case 'female':
        return 'Female';
      case 'o':
      case 'other':
        return 'Other';
      default:
        return 'Not specified';
    }
  }

  getEmploymentLabel(type?: string): string {
    return this.employmentTypes.find(t => t.value === type)?.label || 'Not specified';
  }

  formatDisplayDate(value?: string | null): string {
    if (!value) return 'Not set';
    const d = new Date(value);
    if (isNaN(d.getTime())) return String(value);
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  joinParts(parts: Array<string | number | null | undefined>, separator: string = ', '): string {
    return parts
      .map(part => (part !== undefined && part !== null ? String(part).trim() : ''))
      .filter(part => part.length > 0)
      .join(separator);
  }

  openManageUsers(): void {
    this.router.navigate(['/btc/manage']);
  }

  openChat(): void {
    this.router.navigate(['/btc/chat']);
  }

  async signOut(): Promise<void> {
    await this.sessionManager.logout();
  }

  private showToast(message: string, type: 'success' | 'danger' | 'info' = 'info'): void {
    this.toastNotification.set({ message, type });
    setTimeout(() => {
      if (this.toastNotification()?.message === message) {
        this.toastNotification.set(null);
      }
    }, 3500);
  }
}
