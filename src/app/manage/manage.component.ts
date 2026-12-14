import { Component, OnInit, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ManageService } from './manage.service';
import {
  EmploymentType,
  ManagedUser,
  RegisterUserRequest,
  UpdateUserRequest,
  UserRole,
  UserStatus,
  UserDepartment,
} from './user-management.model';
import { ThemeService } from '../providers/storage/theme.service';
import { LocalService } from '../providers/storage/local.service';

@Component({
  selector: 'app-manage',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './manage.component.html',
  styleUrl: './manage.component.css'
})
export class ManageComponent implements OnInit {
  public manageService = inject(ManageService);
  public themeService = inject(ThemeService);
  private localService = inject(LocalService);

  // View mode
  viewMode = signal<'table' | 'grid'>('table');

  // Search input model
  searchInput = signal<string>('');

  // Selected filters
  roleFilter = signal<string>('All');
  statusFilter = signal<string>('All');
  departmentFilter = signal<string>('All');

  // Details drawer
  selectedUser = signal<ManagedUser | null>(null);
  isDrawerOpen = signal<boolean>(false);
  activeDrawerTab = signal<'overview' | 'permissions' | 'sessions' | 'activity'>('overview');

  // Add / Edit Modal
  isModalOpen = signal<boolean>(false);
  modalMode = signal<'add' | 'edit'>('add');
  activeModalTab = signal<'account' | 'employment' | 'profile' | 'permissions'>('account');
  showModalPassword = signal<boolean>(false);
  isSavingUser = signal<boolean>(false);
  modalUserForm: Partial<ManagedUser> & {
    mobile?: string;
    password?: string;
    avatarUrl?: string;
    mfaEnabled?: boolean;
  } = this.getEmptyUserForm();

  // Delete modal
  isDeleteModalOpen = signal<boolean>(false);
  userToDelete = signal<ManagedUser | null>(null);

  // Roles Matrix Modal
  isRoleMatrixOpen = signal<boolean>(false);

  // Toast notification state
  toastNotification = signal<{ message: string; type: 'success' | 'danger' | 'info' } | null>(null);
  copiedId = signal<string | null>(null);

  // Roles, Departments, Statuses for dropdowns
  readonly availableRoles: UserRole[] = ['Admin', 'Moderator', 'Host', 'Member', 'Guest'];
  readonly availableDepartments: UserDepartment[] = ['Engineering', 'Product', 'Design', 'Marketing', 'Sales', 'Operations', 'HR', 'Executive'];
  readonly availableEmploymentTypes: Array<{ label: string; value: EmploymentType }> = [
    { label: 'Full Time', value: 'FULL_TIME' },
    { label: 'Part Time', value: 'PART_TIME' },
    { label: 'Contract', value: 'CONTRACT' },
    { label: 'Intern', value: 'INTERN' }
  ];
  readonly availableStatuses: { label: string; value: string }[] = [
    { label: 'All Statuses', value: 'All' },
    { label: 'Online', value: 'online' },
    { label: 'Active', value: 'active' },
    { label: 'Away', value: 'away' },
    { label: 'Busy', value: 'busy' },
    { label: 'Offline', value: 'offline' },
    { label: 'Invited / Pending', value: 'invited' },
    { label: 'Inactive', value: 'inactive' },
    { label: 'Suspended', value: 'suspended' },
    { label: 'Left Organization', value: 'left' }
  ];

  // Soft avatar background colors matching modern aesthetic
  private readonly avatarColors = [
    'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
    'linear-gradient(135deg, #3b82f6 0%, #06b6d4 100%)',
    'linear-gradient(135deg, #10b981 0%, #059669 100%)',
    'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
    'linear-gradient(135deg, #ec4899 0%, #f43f5e 100%)',
    'linear-gradient(135deg, #8b5cf6 0%, #d946ef 100%)',
    'linear-gradient(135deg, #14b8a6 0%, #0284c7 100%)'
  ];

  ngOnInit(): void {
    // Initial fetch of directory users from backend API
    this.manageService.loadUsers();
  }

  // Filter actions
  onSearchChange(query: string): void {
    this.searchInput.set(query);
    this.manageService.setSearchQuery(query);
  }

  onRoleFilterChange(role: string): void {
    this.roleFilter.set(role);
    this.manageService.setRoleFilter(role);
  }

  onStatusFilterChange(status: string): void {
    this.statusFilter.set(status);
    this.manageService.setStatusFilter(status);
  }

  onDepartmentFilterChange(dept: string): void {
    this.departmentFilter.set(dept);
    this.manageService.setDepartmentFilter(dept);
  }

  resetAllFilters(): void {
    this.searchInput.set('');
    this.roleFilter.set('All');
    this.statusFilter.set('All');
    this.departmentFilter.set('All');
    this.manageService.resetFilters();
    this.showToast('Filters cleared', 'info');
  }

  toggleViewMode(mode: 'table' | 'grid'): void {
    this.viewMode.set(mode);
  }

  // User Details Drawer
  openUserDetails(user: ManagedUser): void {
    this.selectedUser.set(user);
    this.activeDrawerTab.set('overview');
    this.isDrawerOpen.set(true);
  }

  closeUserDetails(): void {
    this.isDrawerOpen.set(false);
    setTimeout(() => {
      if (!this.isDrawerOpen()) {
        this.selectedUser.set(null);
      }
    }, 250);
  }

  setDrawerTab(tab: 'overview' | 'permissions' | 'sessions' | 'activity'): void {
    this.activeDrawerTab.set(tab);
  }

  // Add & Edit Modals
  openAddUserModal(): void {
    this.modalMode.set('add');
    this.activeModalTab.set('account');
    this.showModalPassword.set(false);
    this.modalUserForm = this.getEmptyUserForm();
    this.isModalOpen.set(true);
  }

  openEditUserModal(user: ManagedUser, event?: Event): void {
    if (event) event.stopPropagation();
    const loginDetail = this.localService.getLoginDetail();
    this.modalMode.set('edit');
    this.activeModalTab.set('account');
    this.showModalPassword.set(false);
    const cloned = JSON.parse(JSON.stringify(user)) as ManagedUser & Record<string, any>;

    const resolvedRole = (
      cloned.role ||
      (cloned.isOrganizationAdmin ? 'Admin' : this.manageService.mapRoleIdToRole(cloned.roleId))
    ) as UserRole;
    const rawEmpType = String(cloned.employmentType || '').trim().toUpperCase();
    const rawGender = String(cloned.gender || '').trim().toLowerCase();

    this.modalUserForm = {
      ...cloned,
      mobile: cloned.phone || cloned['mobile'] || '',
      phone: cloned.phone || cloned['mobile'] || '',
      avatarUrl: cloned.avatar || cloned['imageURL'] || cloned['avatarUrl'] || '',
      avatar: cloned.avatar || cloned['imageURL'] || cloned['avatarUrl'] || '',
      employeeCode: String(cloned.employeeCode || cloned['empCode'] || '').trim(),
      organizationId: this.getSessionOrganizationId() ?? cloned.organizationId,
      role: resolvedRole,
      roleId: cloned.roleId ?? this.manageService.mapRoleToRoleId(resolvedRole),
      isOrganizationAdmin: Boolean(cloned.isOrganizationAdmin ?? (resolvedRole === 'Admin')),
      department: cloned.department || 'Engineering',
      designation: cloned.designation || '',
      joiningDate: this.formatDateInput(cloned.joiningDate),
      dateOfBirth: this.formatDateInput(cloned.dateOfBirth),
      employmentType: (rawEmpType === 'FULL_TIME' || rawEmpType === 'PART_TIME' || rawEmpType === 'CONTRACT' || rawEmpType === 'INTERN')
        ? rawEmpType as any
        : undefined,
      gender: (rawGender === 'm' || rawGender === 'male')
        ? 'm'
        : (rawGender === 'f' || rawGender === 'female')
          ? 'f'
          : (rawGender === 'o' || rawGender === 'other')
            ? 'o'
            : undefined,
      maritalStatus: Boolean(cloned.maritalStatus),
      pinCode: cloned.pinCode ?? null,
      reportingManagerId: cloned.reportingManagerId ?? undefined,
      mfaEnabled: Boolean(cloned.isTwoFactorEnabled ?? cloned['mfaEnabled'] ?? false),
      isTwoFactorEnabled: Boolean(cloned.isTwoFactorEnabled ?? cloned['mfaEnabled'] ?? false),
      isActive: cloned.isActive ?? (cloned.status !== 'suspended' && cloned.status !== 'inactive' && cloned.status !== 'left'),
      isAccountConfig: cloned.isAccountConfig ?? true,
      code: String(cloned.code || loginDetail?.code || 'BOT').toUpperCase(),
      permissions: cloned.permissions || this.manageService.getDefaultPermissionsForRole(resolvedRole),
      notes: cloned.notes || '',
      password: ''
    };
    this.isModalOpen.set(true);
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

  setModalTab(tab: 'account' | 'employment' | 'profile' | 'permissions'): void {
    if (this.isSavingUser()) return;
    this.activeModalTab.set(tab);
  }

  closeUserModal(): void {
    if (this.isSavingUser()) return;
    this.isModalOpen.set(false);
  }

  onModalRoleChange(role: UserRole): void {
    if (this.modalUserForm) {
      this.modalUserForm.role = role;
      this.modalUserForm.roleId = this.manageService.mapRoleToRoleId(role);
      this.modalUserForm.isOrganizationAdmin = role === 'Admin';
      this.modalUserForm.permissions = this.manageService.getDefaultPermissionsForRole(role);
    }
  }

  private getSessionOrganizationId(): number | undefined {
    const loginDetail = this.localService.getLoginDetail();
    const sessionUser = this.localService.getUser();
    const candidates = [loginDetail?.organizationId, sessionUser?.organizationId];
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

  private optionalTrim(value: unknown): string | undefined {
    const clean = String(value ?? '').trim();
    return clean.length > 0 ? clean : undefined;
  }

  async saveUserModal(): Promise<void> {
    if (this.isSavingUser()) return;

    const firstName = (this.modalUserForm.firstName || '').trim();
    const lastName = (this.modalUserForm.lastName || '').trim();
    const email = (this.modalUserForm.email || '').trim().toLowerCase();
    const mobile = (this.modalUserForm.mobile || this.modalUserForm.phone || '').trim();

    if (!firstName || !email || (this.modalMode() === 'add' && !mobile)) {
      this.activeModalTab.set('account');
      this.showToast('Please fill in required fields (First Name, Email & Mobile Number)', 'danger');
      return;
    }

    const passwordVal = (this.modalUserForm.password || '').trim();
    if (passwordVal && passwordVal.length < 6) {
      this.activeModalTab.set('account');
      this.showToast('Password must be at least 6 characters long', 'danger');
      return;
    }

    const loginDetail = this.localService.getLoginDetail();
    const sessionOrgId = this.getSessionOrganizationId();
    if (!sessionOrgId) {
      this.activeModalTab.set('account');
      this.showToast('Organization ID is missing in the current user session. Please sign in again.', 'danger');
      return;
    }
    this.modalUserForm.organizationId = sessionOrgId;
    const role = (this.modalUserForm.role || 'Member') as UserRole;
    const roleId = this.modalUserForm.roleId ?? this.manageService.mapRoleToRoleId(role);
    const orgCode = (this.modalUserForm.code || loginDetail?.code || 'BOT').trim().toUpperCase().slice(0, 5);
    const pinCodeVal =
      this.modalUserForm.pinCode !== undefined &&
      this.modalUserForm.pinCode !== null &&
      String(this.modalUserForm.pinCode).trim() !== ''
        ? Number(this.modalUserForm.pinCode)
        : undefined;
    const managerIdVal =
      this.modalUserForm.reportingManagerId !== undefined &&
      this.modalUserForm.reportingManagerId !== null &&
      String(this.modalUserForm.reportingManagerId).trim() !== ''
        ? Number(this.modalUserForm.reportingManagerId)
        : undefined;
    const avatarVal = this.optionalTrim(this.modalUserForm.avatarUrl || this.modalUserForm.avatar);
    const isActiveFlag = this.modalUserForm.isActive ?? (this.modalUserForm.status !== 'suspended' && this.modalUserForm.status !== 'inactive');

    const generatedUsername =
      this.optionalTrim(this.modalUserForm.username) ||
      `${firstName.toLowerCase().replace(/[^a-z0-9]/g, '')}.${(lastName || 'user').toLowerCase().replace(/[^a-z0-9]/g, '')}`;

    if (this.modalMode() === 'add') {
      const regUserIdRaw = this.modalUserForm.userId;
      const regEmpCodeRaw = String(this.modalUserForm.employeeCode ?? '').trim();
      if (
        (regUserIdRaw !== undefined && regUserIdRaw !== null && String(regUserIdRaw).trim() !== '' && Number(regUserIdRaw) !== 0) ||
        (regEmpCodeRaw !== '' && regEmpCodeRaw !== '0')
      ) {
        this.activeModalTab.set('account');
        this.showToast('User ID and Employee Code must be null, empty, or 0 for new user registration.', 'danger');
        return;
      }
    } else {
      const editUserIdStr = String(this.modalUserForm.userId ?? '').trim();
      const editNumericUserId = /^\d+$/.test(editUserIdStr) ? Number(editUserIdStr) : NaN;
      const editEmpCode = String(this.modalUserForm.employeeCode ?? '').trim();
      if (!Number.isFinite(editNumericUserId) || editNumericUserId <= 0) {
        this.activeModalTab.set('account');
        this.showToast('User ID is mandatory for update and must not be null, empty, or 0.', 'danger');
        return;
      }
      if (!editEmpCode || editEmpCode === '0') {
        this.activeModalTab.set('account');
        this.showToast('Employee Code is mandatory for update and must not be null, empty, or 0.', 'danger');
        return;
      }
    }

    this.isSavingUser.set(true);
    try {
      if (this.modalMode() === 'add') {
        const registerPayload: RegisterUserRequest = {
          userId: null,
          organizationId: sessionOrgId,
          // Employee Code is generated strictly by the backend on creation
          employeeCode: null,
          firstName,
          lastName,
          fatherName: this.optionalTrim(this.modalUserForm.fatherName),
          motherName: this.optionalTrim(this.modalUserForm.motherName),
          email,
          mobile,
          alternateNumber: this.optionalTrim(this.modalUserForm.alternateNumber),
          address: this.optionalTrim(this.modalUserForm.address),
          city: this.optionalTrim(this.modalUserForm.city),
          ...(pinCodeVal !== undefined ? { pinCode: pinCodeVal } : {}),
          state: this.optionalTrim(this.modalUserForm.state),
          country: this.optionalTrim(this.modalUserForm.country),
          roleId,
          designation: this.optionalTrim(this.modalUserForm.designation),
          departmentId: this.modalUserForm.departmentId,
          department: this.modalUserForm.department,
          ...(managerIdVal !== undefined ? { reportingManagerId: managerIdVal } : {}),
          joiningDate: this.optionalTrim(this.modalUserForm.joiningDate),
          employmentType: this.modalUserForm.employmentType,
          isOrganizationAdmin: Boolean(this.modalUserForm.isOrganizationAdmin),
          status: (this.modalUserForm.status || 'ACTIVE').toUpperCase(),
          dateOfBirth: this.optionalTrim(this.modalUserForm.dateOfBirth),
          gender: this.optionalTrim(this.modalUserForm.gender),
          ...(this.modalUserForm.maritalStatus !== undefined ? { maritalStatus: Boolean(this.modalUserForm.maritalStatus) } : {}),
          nationality: this.optionalTrim(this.modalUserForm.nationality),
          isActive: isActiveFlag,
          imageURL: avatarVal,
          avatarUrl: avatarVal,
          username: generatedUsername,
          password: passwordVal || 'TempPass@123',
          code: orgCode || 'BOT',
          isAccountConfig: this.modalUserForm.isAccountConfig ?? true,
          mfaEnabled: Boolean(this.modalUserForm.mfaEnabled ?? this.modalUserForm.isTwoFactorEnabled),
        };

        const result = await this.manageService.registerUserApi(registerPayload, {
          ...this.modalUserForm,
          firstName,
          lastName,
          email,
          phone: mobile,
          isTwoFactorEnabled: registerPayload.mfaEnabled,
        });
        if (result.success) {
          this.showToast(result.message || `User ${firstName} ${lastName} registered successfully`, 'success');
          this.isModalOpen.set(false);
        } else {
          this.showToast(result.message || 'Failed to register user', 'danger');
        }
      } else if (this.modalUserForm.id) {
        const rawUserId = String(this.modalUserForm.userId ?? '').trim();
        const numericUserId = Number(rawUserId);
        const empCode = String(this.modalUserForm.employeeCode ?? '').trim();
        const updatePayload: UpdateUserRequest = {
          id: this.modalUserForm.id,
          userId: numericUserId,
          organizationId: sessionOrgId,
          employeeCode: empCode,
          firstName,
          lastName,
          fatherName: this.optionalTrim(this.modalUserForm.fatherName),
          motherName: this.optionalTrim(this.modalUserForm.motherName),
          email,
          mobile,
          alternateNumber: this.optionalTrim(this.modalUserForm.alternateNumber),
          username: generatedUsername,
          avatarUrl: avatarVal,
          imageURL: avatarVal,
          status: (this.modalUserForm.status || 'ACTIVE').toUpperCase(),
          code: orgCode || 'BOT',
          roleId,
          designation: this.optionalTrim(this.modalUserForm.designation),
          departmentId: this.modalUserForm.departmentId,
          department: this.modalUserForm.department,
          reportingManagerId: managerIdVal ?? null,
          joiningDate: this.optionalTrim(this.modalUserForm.joiningDate),
          employmentType: this.modalUserForm.employmentType,
          isOrganizationAdmin: Boolean(this.modalUserForm.isOrganizationAdmin),
          dateOfBirth: this.optionalTrim(this.modalUserForm.dateOfBirth),
          gender: this.optionalTrim(this.modalUserForm.gender),
          maritalStatus: Boolean(this.modalUserForm.maritalStatus),
          nationality: this.optionalTrim(this.modalUserForm.nationality),
          address: this.optionalTrim(this.modalUserForm.address),
          city: this.optionalTrim(this.modalUserForm.city),
          state: this.optionalTrim(this.modalUserForm.state),
          country: this.optionalTrim(this.modalUserForm.country),
          pinCode: pinCodeVal ?? null,
          isActive: isActiveFlag,
          isAccountConfig: this.modalUserForm.isAccountConfig ?? true,
          mfaEnabled: Boolean(this.modalUserForm.mfaEnabled ?? this.modalUserForm.isTwoFactorEnabled),
          ...(passwordVal ? { password: passwordVal } : {}),
        };

        const result = await this.manageService.updateUserApi(this.modalUserForm.id, updatePayload, {
          ...this.modalUserForm,
          firstName,
          lastName,
          email,
          phone: mobile,
          isTwoFactorEnabled: updatePayload.mfaEnabled,
        });

        // Refresh details drawer if open
        if (this.selectedUser()?.id === this.modalUserForm.id) {
          const updated = this.manageService.users().find(u => u.id === this.modalUserForm.id);
          if (updated) this.selectedUser.set(updated);
        }

        if (result.success) {
          this.showToast(result.message || `User ${firstName} updated successfully`, 'success');
          this.isModalOpen.set(false);
        } else {
          this.showToast(result.message || 'Failed to update user', 'danger');
        }
      }
    } finally {
      this.isSavingUser.set(false);
    }
  }

  // Delete User Dialog
  openDeleteModal(user: ManagedUser, event?: Event): void {
    if (event) event.stopPropagation();
    this.userToDelete.set(user);
    this.isDeleteModalOpen.set(true);
  }

  closeDeleteModal(): void {
    this.isDeleteModalOpen.set(false);
    this.userToDelete.set(null);
  }

  confirmDeleteUser(): void {
    const user = this.userToDelete();
    if (user) {
      this.manageService.deleteUser(user.id);
      this.showToast(`User ${user.firstName} ${user.lastName} was removed`, 'info');
      if (this.selectedUser()?.id === user.id) {
        this.closeUserDetails();
      }
    }
    this.closeDeleteModal();
  }

  // Quick Action: Toggle user status
  toggleUserStatus(user: ManagedUser, event?: Event): void {
    if (event) event.stopPropagation();
    this.manageService.toggleUserStatus(user.id);
    const updated = this.manageService.users().find(u => u.id === user.id);
    if (updated) {
      this.showToast(`Account status updated to ${updated.status}`, 'success');
      if (this.selectedUser()?.id === user.id) {
        this.selectedUser.set(updated);
      }
    }
  }

  // Bulk actions handlers
  onBulkStatusChange(status: UserStatus): void {
    const count = this.manageService.selectedUserIds().size;
    this.manageService.bulkUpdateStatus(status);
    this.showToast(`Updated status for ${count} users to ${status}`, 'success');
  }

  onBulkRoleChange(role: UserRole): void {
    const count = this.manageService.selectedUserIds().size;
    this.manageService.bulkUpdateRole(role);
    this.showToast(`Assigned role ${role} to ${count} users`, 'success');
  }

  onBulkDelete(): void {
    const count = this.manageService.selectedUserIds().size;
    if (confirm(`Are you sure you want to remove ${count} selected users?`)) {
      this.manageService.bulkDelete();
      this.showToast(`Removed ${count} selected users`, 'info');
    }
  }

  // Role Matrix Modal
  openRoleMatrix(): void {
    this.isRoleMatrixOpen.set(true);
  }

  closeRoleMatrix(): void {
    this.isRoleMatrixOpen.set(false);
  }

  // UI Helpers
  getUserInitials(user: ManagedUser): string {
    const first = (user.firstName || '').trim();
    const last = (user.lastName || '').trim();
    if (first && last) {
      return (first[0] + last[0]).toUpperCase();
    }
    if (first) {
      return first.substring(0, 2).toUpperCase();
    }
    return (user.username || 'U').substring(0, 2).toUpperCase();
  }

  getAvatarBackground(name: string): string {
    if (!name) return this.avatarColors[0];
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
      hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    const idx = Math.abs(hash) % this.avatarColors.length;
    return this.avatarColors[idx];
  }

  getRoleBadgeClass(role: UserRole): string {
    switch (role) {
      case 'Admin': return 'badge-role-admin';
      case 'Moderator': return 'badge-role-moderator';
      case 'Host': return 'badge-role-host';
      case 'Member': return 'badge-role-member';
      case 'Guest': return 'badge-role-guest';
      default: return 'badge-role-member';
    }
  }

  getStatusBadgeClass(status: UserStatus): string {
    switch (status) {
      case 'online':
      case 'active':
        return 'status-badge-active';
      case 'away':
        return 'status-badge-away';
      case 'busy':
        return 'status-badge-busy';
      case 'offline':
        return 'status-badge-offline';
      case 'invited':
        return 'status-badge-invited';
      case 'suspended':
        return 'status-badge-suspended';
      default:
        return 'status-badge-offline';
    }
  }

  getStatusDotClass(status: UserStatus): string {
    switch (status) {
      case 'online':
      case 'active':
        return 'dot-online';
      case 'away':
        return 'dot-away';
      case 'busy':
        return 'dot-busy';
      case 'offline':
        return 'dot-offline';
      case 'invited':
        return 'dot-invited';
      case 'suspended':
        return 'dot-suspended';
      default:
        return 'dot-offline';
    }
  }

  copyToClipboard(text: string, key: string, event?: Event): void {
    if (event) event.stopPropagation();
    if (!navigator.clipboard) return;
    navigator.clipboard.writeText(text).then(() => {
      this.copiedId.set(key);
      this.showToast('Copied to clipboard!', 'info');
      setTimeout(() => {
        if (this.copiedId() === key) {
          this.copiedId.set(null);
        }
      }, 2000);
    });
  }

  formatDate(dateStr: string): string {
    if (!dateStr || dateStr === 'Never') return dateStr || '-';
    const date = new Date(dateStr);
    if (isNaN(date.getTime())) return dateStr;
    return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  formatRelative(dateStr: string): string {
    if (!dateStr || dateStr === 'Never') return dateStr || '-';
    const date = new Date(dateStr);
    if (isNaN(date.getTime())) return dateStr;
    const diff = Math.floor((Date.now() - date.getTime()) / 1000);
    if (diff < 60) return 'Just now';
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    return `${Math.floor(diff / 86400)}d ago`;
  }

  showToast(message: string, type: 'success' | 'danger' | 'info' = 'success'): void {
    this.toastNotification.set({ message, type });
    setTimeout(() => {
      this.toastNotification.set(null);
    }, 3200);
  }

  private getEmptyUserForm(): Partial<ManagedUser> & { mobile?: string; password?: string; avatarUrl?: string; mfaEnabled?: boolean } {
    const loginDetail = this.localService.getLoginDetail();
    const orgId = this.getSessionOrganizationId();
    const orgCode = (loginDetail?.code || 'BOT').toUpperCase();

    return {
      organizationId: orgId,
      departmentId: loginDetail?.departmentId ?? undefined,
      employeeCode: '',
      firstName: '',
      lastName: '',
      fatherName: '',
      motherName: '',
      username: '',
      email: '',
      phone: '',
      mobile: '',
      alternateNumber: '',
      password: '',
      avatarUrl: '',
      role: 'Member',
      roleId: 4,
      status: 'active',
      isOrganizationAdmin: false,
      department: 'Engineering',
      designation: '',
      reportingManagerId: undefined,
      joiningDate: '',
      employmentType: undefined,
      dateOfBirth: '',
      gender: undefined,
      maritalStatus: undefined,
      nationality: '',
      address: '',
      city: '',
      state: '',
      country: '',
      pinCode: null,
      code: orgCode,
      isActive: true,
      isAccountConfig: true,
      isEmailVerified: true,
      isTwoFactorEnabled: false,
      mfaEnabled: false,
      permissions: this.manageService.getDefaultPermissionsForRole('Member'),
      notes: ''
    };
  }
}
