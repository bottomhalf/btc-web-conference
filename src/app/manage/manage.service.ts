import { Injectable, inject, signal, computed } from '@angular/core';
import { ManagedUser, UserStats, UserFilterOptions, UserRole, UserStatus, UserDepartment, EmploymentType, UserPermissions, RegisterUserRequest, RegisteredUserResponse, UpdateUserRequest } from './user-management.model';
import { PagedResponse } from '../models/model';
import { LocalService } from '../providers/storage/local.service';
import { HttpService } from '../providers/services/http.service';

@Injectable({
  providedIn: 'root'
})
export class ManageService {
  private localService = inject(LocalService);
  private httpService = inject(HttpService);

  // Core reactive signals
  private _users = signal<ManagedUser[]>([]);
  private _isLoading = signal<boolean>(false);
  private _error = signal<string | null>(null);
  private _searchQuery = signal<string>('');
  private _selectedRole = signal<string>('All');
  private _selectedStatus = signal<string>('All');
  private _selectedDepartment = signal<string>('All');
  private _sortBy = signal<'name' | 'joinedAt' | 'lastLoginAt' | 'role' | 'status'>('name');
  private _sortDirection = signal<'asc' | 'desc'>('asc');
  private _currentPage = signal<number>(1);
  private _pageSize = signal<number>(10);
  private _totalRecords = signal<number>(0);
  private _selectedUserIds = signal<Set<string>>(new Set());

  // Public readonly views
  readonly users = this._users.asReadonly();
  readonly isLoading = this._isLoading.asReadonly();
  readonly error = this._error.asReadonly();
  readonly searchQuery = this._searchQuery.asReadonly();
  readonly selectedRole = this._selectedRole.asReadonly();
  readonly selectedStatus = this._selectedStatus.asReadonly();
  readonly selectedDepartment = this._selectedDepartment.asReadonly();
  readonly sortBy = this._sortBy.asReadonly();
  readonly sortDirection = this._sortDirection.asReadonly();
  readonly currentPage = this._currentPage.asReadonly();
  readonly pageSize = this._pageSize.asReadonly();
  readonly totalRecords = this._totalRecords.asReadonly();
  readonly selectedUserIds = this._selectedUserIds.asReadonly();

  // Filtered & Sorted computed list
  readonly filteredUsers = computed<ManagedUser[]>(() => {
    let list = [...this._users()];
    const query = this._searchQuery().toLowerCase().trim();
    const role = this._selectedRole();
    const status = this._selectedStatus().toLowerCase();
    const dept = this._selectedDepartment();

    // Query filter
    if (query) {
      list = list.filter(u =>
        u.firstName.toLowerCase().includes(query) ||
        u.lastName.toLowerCase().includes(query) ||
        u.email.toLowerCase().includes(query) ||
        u.userId.toLowerCase().includes(query) ||
        u.username.toLowerCase().includes(query) ||
        u.designation.toLowerCase().includes(query) ||
        u.department.toLowerCase().includes(query)
      );
    }

    // Role filter
    if (role !== 'All') {
      list = list.filter(u => u.role === role);
    }

    // Status filter
    if (status !== 'all') {
      list = list.filter(u => u.status.toLowerCase() === status);
    }

    // Department filter
    if (dept !== 'All') {
      list = list.filter(u => u.department === dept);
    }

    // Sorting
    const sortField = this._sortBy();
    const sortDir = this._sortDirection() === 'asc' ? 1 : -1;

    list.sort((a, b) => {
      let comparison = 0;
      switch (sortField) {
        case 'name':
          const nameA = `${a.firstName} ${a.lastName}`.toLowerCase();
          const nameB = `${b.firstName} ${b.lastName}`.toLowerCase();
          comparison = nameA.localeCompare(nameB);
          break;
        case 'joinedAt':
          comparison = new Date(a.joinedAt).getTime() - new Date(b.joinedAt).getTime();
          break;
        case 'lastLoginAt':
          comparison = new Date(a.lastLoginAt).getTime() - new Date(b.lastLoginAt).getTime();
          break;
        case 'role':
          comparison = a.role.localeCompare(b.role);
          break;
        case 'status':
          comparison = a.status.localeCompare(b.status);
          break;
      }
      return comparison * sortDir;
    });

    return list;
  });

  // Paginated user list
  readonly paginatedUsers = computed<ManagedUser[]>(() => {
    const list = this.filteredUsers();
    const page = this._currentPage();
    const size = this._pageSize();
    const start = (page - 1) * size;
    return list.slice(start, start + size);
  });

  // Pagination stats
  readonly totalFilteredCount = computed(() => this.filteredUsers().length);
  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.totalFilteredCount() / this._pageSize())));

  // Global Statistics
  readonly stats = computed<UserStats>(() => {
    const all = this._users();
    const activeOnline = all.filter(u => u.status === 'online' || u.status === 'active').length;
    const adminsCount = all.filter(u => u.role === 'Admin').length;
    const moderatorsCount = all.filter(u => u.role === 'Moderator').length;
    const invitedCount = all.filter(u => u.status === 'invited').length;
    const suspendedCount = all.filter(u => u.status === 'suspended').length;

    return {
      totalUsers: all.length,
      activeOnline,
      adminsCount,
      moderatorsCount,
      invitedCount,
      suspendedCount,
      growthRatePercent: 0
    };
  });

  constructor() {}

  /**
   * Helper to generate standard permissions by role
   */
  getDefaultPermissionsForRole(role: UserRole): UserPermissions {
    switch (role) {
      case 'Admin':
        return {
          canStartMeeting: true,
          canRecordMeeting: true,
          canShareScreen: true,
          canInviteGuests: true,
          canMuteParticipants: true,
          canManageUsers: true,
          canAccessAdminMonitor: true,
          canManageIntegrations: true
        };
      case 'Moderator':
        return {
          canStartMeeting: true,
          canRecordMeeting: true,
          canShareScreen: true,
          canInviteGuests: true,
          canMuteParticipants: true,
          canManageUsers: false,
          canAccessAdminMonitor: true,
          canManageIntegrations: false
        };
      case 'Host':
        return {
          canStartMeeting: true,
          canRecordMeeting: true,
          canShareScreen: true,
          canInviteGuests: true,
          canMuteParticipants: true,
          canManageUsers: false,
          canAccessAdminMonitor: false,
          canManageIntegrations: false
        };
      case 'Member':
        return {
          canStartMeeting: true,
          canRecordMeeting: false,
          canShareScreen: true,
          canInviteGuests: true,
          canMuteParticipants: false,
          canManageUsers: false,
          canAccessAdminMonitor: false,
          canManageIntegrations: false
        };
      case 'Guest':
        return {
          canStartMeeting: false,
          canRecordMeeting: false,
          canShareScreen: false,
          canInviteGuests: false,
          canMuteParticipants: false,
          canManageUsers: false,
          canAccessAdminMonitor: false,
          canManageIntegrations: false
        };
    }
  }

  // Filter setters
  setSearchQuery(query: string): void {
    this._searchQuery.set(query);
    this._currentPage.set(1);
  }

  setRoleFilter(role: string): void {
    this._selectedRole.set(role);
    this._currentPage.set(1);
  }

  setStatusFilter(status: string): void {
    this._selectedStatus.set(status);
    this._currentPage.set(1);
  }

  setDepartmentFilter(dept: string): void {
    this._selectedDepartment.set(dept);
    this._currentPage.set(1);
  }

  setSorting(field: 'name' | 'joinedAt' | 'lastLoginAt' | 'role' | 'status'): void {
    if (this._sortBy() === field) {
      this._sortDirection.update(dir => dir === 'asc' ? 'desc' : 'asc');
    } else {
      this._sortBy.set(field);
      this._sortDirection.set('asc');
    }
  }

  setPage(page: number): void {
    if (page >= 1) {
      this._currentPage.set(page);
      this.loadUsers(page, this._pageSize());
    }
  }

  setPageSize(size: number): void {
    if (size >= 5) {
      this._pageSize.set(size);
      this._currentPage.set(1);
      this.loadUsers(1, size);
    }
  }

  /**
   * Fetch users from backend API: api/user/get-users?pageNumber=X&pageSize=Y
   */
  async loadUsers(pageNumber: number = this._currentPage(), pageSize: number = this._pageSize()): Promise<void> {
    this._isLoading.set(true);
    this._error.set(null);

    try {
      const url = `user/get-users?pageNumber=${pageNumber}&pageSize=${pageSize}`;
      const res: any = await this.httpService.get(url);

      let pagedData: PagedResponse<RegisteredUserResponse> | null = null;

      if (res) {
        if (res.responseBody && (res.responseBody.data || res.responseBody.totalRecords !== undefined)) {
          pagedData = res.responseBody as PagedResponse<RegisteredUserResponse>;
        } else if (res.data && Array.isArray(res.data)) {
          pagedData = res as PagedResponse<RegisteredUserResponse>;
        } else if (Array.isArray(res)) {
          pagedData = {
            data: res,
            totalRecords: res.length,
            totalPages: Math.ceil(res.length / pageSize),
            currentPage: pageNumber,
            pageSize: pageSize,
            hasNext: false,
            hasPrevious: false
          };
        }
      }

      if (pagedData && Array.isArray(pagedData.data)) {
        const loginDetail = this.localService.getLoginDetail();
        const currentUser = this.localService.getUser();
        const mappedUsers: ManagedUser[] = pagedData.data.map((u: RegisteredUserResponse, index: number) => {
          const idStr = String(u.userId ?? u.id ?? `usr-${index}`);
          const isCurrUser =
            (loginDetail && (loginDetail.userId === idStr || (loginDetail.email && loginDetail.email === u.email))) ||
            (currentUser && (currentUser.userId === idStr || currentUser.email === u.email));
          if (
            isCurrUser &&
            u.organizationId !== undefined &&
            u.organizationId !== null &&
            Number(u.organizationId) > 0 &&
            !(Number(loginDetail?.organizationId) > 0)
          ) {
            const hydratedOrgId = Number(u.organizationId);
            const updatedLogin = { ...(loginDetail || currentUser || {}), organizationId: hydratedOrgId };
            this.localService.setLoginDetail(updatedLogin);
            if (currentUser) {
              this.localService.setUser({ ...currentUser, organizationId: hydratedOrgId });
            }
          }
          const resolvedSessionOrgId =
            loginDetail?.organizationId !== undefined && loginDetail?.organizationId !== null && Number(loginDetail.organizationId) > 0
              ? Number(loginDetail.organizationId)
              : (u.organizationId !== undefined && u.organizationId !== null && Number(u.organizationId) > 0
                  ? Number(u.organizationId)
                  : undefined);
          const isOrgAdmin = u.isOrganizationAdmin ?? (isCurrUser ? Boolean(loginDetail?.isOrganizationAdmin) : false);
          const role: UserRole = isOrgAdmin || isCurrUser ? 'Admin' : this.mapRoleIdToRole(u.roleId);
          const sessionFallback: Partial<ManagedUser> = {
            organizationId: isCurrUser ? resolvedSessionOrgId : undefined,
            firstName: (isCurrUser ? loginDetail?.firstName : undefined) || 'User',
            lastName: (isCurrUser ? loginDetail?.lastName : undefined) || '',
            email: (isCurrUser ? loginDetail?.email : undefined) || '',
            phone: (isCurrUser ? loginDetail?.mobile : undefined) || '',
            departmentId: isCurrUser ? (loginDetail?.departmentId ?? undefined) : undefined,
            designation: isCurrUser ? (loginDetail?.designation || 'Conference Administrator') : 'Team Member',
            reportingManagerId: isCurrUser ? (loginDetail?.reportingManagerId ?? undefined) : undefined,
            joiningDate: isCurrUser ? (loginDetail?.joiningDate || '') : '',
            employmentType: this.normalizeEmploymentType(isCurrUser ? loginDetail?.employmentType : undefined),
            gender: this.normalizeGender(isCurrUser ? loginDetail?.gender : undefined),
            code: (isCurrUser ? loginDetail?.code : undefined) || 'BOT',
            isActive: isCurrUser ? (loginDetail?.isActive ?? true) : true,
            isOrganizationAdmin: isOrgAdmin,
          };

          const normalized = this.extractManagedFieldsFromServer(u, sessionFallback, role);

          return {
            ...normalized,
            id: String(u.id ?? u.userId ?? `usr-${index}`),
            userId: idStr,
            username: u.username || (normalized.firstName ? `${normalized.firstName.toLowerCase()}.${(normalized.lastName || 'user').toLowerCase()}` : `user_${index}`),
            joinedAt: (u.createdOn || u.createdAt) ? new Date((u.createdOn || u.createdAt)!).toISOString() : new Date().toISOString(),
            lastLoginAt: (u.updatedOn || u.updatedAt) ? new Date((u.updatedOn || u.updatedAt)!).toISOString() : 'Never',
            sessions: isCurrUser ? [
              { sessionId: 'sess-curr', device: 'Current Browser Session', platform: 'WebRTC Desktop Client', lastActive: 'Active now', isCurrent: true }
            ] : [],
            recentActivities: [
              { id: 'act-' + idStr, action: 'Directory Sync', description: 'Loaded from directory database', timestamp: 'Just now', category: 'profile' }
            ]
          };
        });

        this._users.set(mappedUsers);
        this._totalRecords.set(pagedData.totalRecords ?? mappedUsers.length);
        this._currentPage.set(pagedData.currentPage ?? pageNumber);
        this._pageSize.set(pagedData.pageSize ?? pageSize);
      } else {
        this._users.set([]);
        this._totalRecords.set(0);
      }
    } catch (err: any) {
      this._users.set([]);
      this._totalRecords.set(0);
      console.warn('Backend API user/get-users returned an error or is offline:', err);
    } finally {
      this._isLoading.set(false);
    }
  }

  resetFilters(): void {
    this._searchQuery.set('');
    this._selectedRole.set('All');
    this._selectedStatus.set('All');
    this._selectedDepartment.set('All');
    this._sortBy.set('name');
    this._sortDirection.set('asc');
    this._currentPage.set(1);
  }

  // Selection management
  toggleSelectUser(userId: string): void {
    this._selectedUserIds.update(set => {
      const newSet = new Set(set);
      if (newSet.has(userId)) {
        newSet.delete(userId);
      } else {
        newSet.add(userId);
      }
      return newSet;
    });
  }

  toggleSelectAll(): void {
    const currentPaginated = this.paginatedUsers();
    const currentSelected = this._selectedUserIds();
    const allSelectedInPage = currentPaginated.every(u => currentSelected.has(u.id));

    this._selectedUserIds.update(set => {
      const newSet = new Set(set);
      if (allSelectedInPage) {
        currentPaginated.forEach(u => newSet.delete(u.id));
      } else {
        currentPaginated.forEach(u => newSet.add(u.id));
      }
      return newSet;
    });
  }

  clearSelection(): void {
    this._selectedUserIds.set(new Set());
  }

  isUserSelected(id: string): boolean {
    return this._selectedUserIds().has(id);
  }

  isAllPageSelected(): boolean {
    const pageUsers = this.paginatedUsers();
    if (pageUsers.length === 0) return false;
    return pageUsers.every(u => this._selectedUserIds().has(u.id));
  }

  private toDateInputValue(value?: string | Date | null): string {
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

  private normalizeStatus(status?: string | null, isActive?: boolean, fallback: UserStatus = 'active'): UserStatus {
    const statusLower = String(status || '').trim().toLowerCase();
    if (
      statusLower === 'online' ||
      statusLower === 'active' ||
      statusLower === 'away' ||
      statusLower === 'busy' ||
      statusLower === 'offline' ||
      statusLower === 'suspended' ||
      statusLower === 'invited' ||
      statusLower === 'inactive' ||
      statusLower === 'left'
    ) {
      return statusLower as UserStatus;
    }
    if (isActive === false) return 'inactive';
    return fallback;
  }

  private normalizeGender(gender?: string | null): 'm' | 'f' | 'o' | undefined {
    const clean = String(gender || '').trim().toLowerCase();
    if (clean === 'm' || clean === 'male') return 'm';
    if (clean === 'f' || clean === 'female') return 'f';
    if (clean === 'o' || clean === 'other') return 'o';
    return undefined;
  }

  private normalizeEmploymentType(empType?: string | null): EmploymentType | undefined {
    const clean = String(empType || '').trim().toUpperCase();
    if (clean === 'FULL_TIME' || clean === 'PART_TIME' || clean === 'CONTRACT' || clean === 'INTERN') {
      return clean as EmploymentType;
    }
    return undefined;
  }

  private extractManagedFieldsFromServer(
    u: RegisteredUserResponse | null | undefined,
    fallback: Partial<ManagedUser>,
    role: UserRole
  ): Omit<ManagedUser, 'id' | 'userId' | 'username' | 'joinedAt' | 'lastLoginAt' | 'sessions' | 'recentActivities'> {
    const isActiveVal = u?.isActive ?? fallback.isActive ?? true;
    const isOrgAdminVal = u?.isOrganizationAdmin ?? fallback.isOrganizationAdmin ?? (role === 'Admin');
    const resolvedEmpCode = (u?.employeeCode || u?.empCode || fallback.employeeCode || '').trim();
    const resolvedDept = (u?.department || u?.departmentName || fallback.department || 'Engineering') as UserDepartment;

    return {
      organizationId: u?.organizationId ?? fallback.organizationId,
      employeeCode: resolvedEmpCode,
      firstName: u?.firstName || fallback.firstName || 'User',
      lastName: u?.lastName ?? fallback.lastName ?? '',
      fatherName: u?.fatherName ?? fallback.fatherName ?? '',
      motherName: u?.motherName ?? fallback.motherName ?? '',
      email: u?.email || fallback.email || '',
      phone: u?.mobile || fallback.phone || '',
      alternateNumber: u?.alternateNumber ?? fallback.alternateNumber ?? '',
      avatar: u?.imageURL || u?.avatarUrl || fallback.avatar || '',
      role,
      roleId: u?.roleId ?? fallback.roleId ?? this.mapRoleToRoleId(role),
      status: this.normalizeStatus(u?.status, isActiveVal, (fallback.status as UserStatus) || 'active'),
      isOrganizationAdmin: isOrgAdminVal,
      department: resolvedDept,
      departmentId: u?.departmentId ?? fallback.departmentId,
      designation: u?.designation || fallback.designation || 'Team Member',
      reportingManagerId: u?.reportingManagerId ?? fallback.reportingManagerId,
      joiningDate: this.toDateInputValue(u?.joiningDate ?? fallback.joiningDate),
      employmentType: this.normalizeEmploymentType(u?.employmentType ?? fallback.employmentType),
      dateOfBirth: this.toDateInputValue(u?.dateOfBirth ?? fallback.dateOfBirth),
      gender: this.normalizeGender(u?.gender ?? fallback.gender),
      maritalStatus: u?.maritalStatus ?? fallback.maritalStatus ?? false,
      nationality: u?.nationality ?? fallback.nationality ?? '',
      address: u?.address ?? fallback.address ?? '',
      city: u?.city ?? fallback.city ?? '',
      state: u?.state ?? fallback.state ?? '',
      country: u?.country ?? fallback.country ?? '',
      pinCode: u?.pinCode ?? fallback.pinCode ?? null,
      code: u?.code || fallback.code || 'BOT',
      isActive: isActiveVal,
      isAccountConfig: u?.isAccountConfig ?? fallback.isAccountConfig ?? true,
      isEmailVerified: true,
      isTwoFactorEnabled: Boolean(u?.mfaEnabled ?? u?.isTwoFactorEnabled ?? fallback.isTwoFactorEnabled ?? false),
      totalMeetingsHosted: u?.totalMeetingsHosted ?? fallback.totalMeetingsHosted ?? 0,
      totalMeetingsAttended: u?.totalMeetingsAttended ?? fallback.totalMeetingsAttended ?? 0,
      permissions: {
        ...this.getDefaultPermissionsForRole(role),
        ...(fallback.permissions || {}),
        ...(u?.permissions || {})
      },
      notes: u?.notes ?? fallback.notes ?? ''
    };
  }

  mapRoleIdToRole(roleId?: number): UserRole {
    switch (roleId) {
      case 1: return 'Admin';
      case 2: return 'Moderator';
      case 3: return 'Host';
      case 5: return 'Guest';
      case 4:
      default:
        return 'Member';
    }
  }

  mapRoleToRoleId(role?: UserRole): number {
    switch (role) {
      case 'Admin': return 1;
      case 'Moderator': return 2;
      case 'Host': return 3;
      case 'Guest': return 5;
      case 'Member':
      default:
        return 4;
    }
  }

  // CRUD Operations
  /**
   * Register or update a user under an organization via backend API: POST api/user/register
   */
  async registerUserApi(payload: RegisterUserRequest, formMeta: Partial<ManagedUser>): Promise<{ success: boolean; message: string; user?: ManagedUser }> {
    const rawUserId = payload.userId;
    const rawEmpCode = payload.employeeCode !== undefined && payload.employeeCode !== null ? String(payload.employeeCode).trim() : '';
    if (
      (rawUserId !== undefined && rawUserId !== null && String(rawUserId).trim() !== '' && Number(rawUserId) !== 0) ||
      (rawEmpCode !== '' && rawEmpCode !== '0')
    ) {
      const errMsg = 'userId and employeeCode must be null, empty, or 0 for user registration';
      this._error.set(errMsg);
      return { success: false, message: errMsg };
    }

    this._isLoading.set(true);
    this._error.set(null);

    try {
      // Calls endpoint: api/user/register (HttpService prepends appServerBaseUrl http://localhost:7801/api/)
      const res: any = await this.httpService.post('user/register', payload, { maxRetries: 0 });

      let responseUser: RegisteredUserResponse | null = null;
      let isSuccess = false;
      let message = 'User registered successfully';

      if (res) {
        if (res.responseBody && typeof res.responseBody === 'object' && !res.responseBody.httpStatusMessage) {
          responseUser = res.responseBody as RegisteredUserResponse;
        } else if (res.id || res.userId || res.username || res.email) {
          responseUser = res as RegisteredUserResponse;
        }

        isSuccess =
          res.isSuccess === true ||
          res.httpStatusCode === 200 ||
          res.httpStatusCode === 201;

        if (!isSuccess) {
          const errMsg =
            res.responseBody?.httpStatusMessage ||
            res.httpStatusMessage ||
            res.message ||
            res.errorMessage ||
            'Failed to register user';
          this._error.set(errMsg);
          return { success: false, message: errMsg };
        }
        message = res.httpStatusMessage || res.message || message;
      } else {
        return { success: false, message: 'Empty response from server' };
      }

      const role = (responseUser?.isOrganizationAdmin ? 'Admin' : undefined) ||
        (responseUser?.roleId !== undefined ? this.mapRoleIdToRole(responseUser.roleId) : undefined) ||
        (formMeta.role || 'Member') as UserRole;
      const serverId = String(responseUser?.id ?? responseUser?.userId ?? ('usr-' + Date.now().toString(36)));
      const serverUserId = String(responseUser?.userId ?? responseUser?.id ?? formMeta.userId ?? serverId);

      const fallbackMeta: Partial<ManagedUser> = {
        ...formMeta,
        organizationId: payload.organizationId,
        employeeCode: payload.employeeCode ?? undefined,
        firstName: payload.firstName,
        lastName: payload.lastName,
        fatherName: payload.fatherName,
        motherName: payload.motherName,
        email: payload.email,
        phone: payload.mobile,
        alternateNumber: payload.alternateNumber,
        avatar: payload.imageURL || payload.avatarUrl,
        roleId: payload.roleId,
        status: formMeta.status,
        isOrganizationAdmin: payload.isOrganizationAdmin,
        departmentId: payload.departmentId,
        designation: payload.designation || formMeta.designation,
        reportingManagerId: payload.reportingManagerId ?? undefined,
        joiningDate: payload.joiningDate,
        employmentType: payload.employmentType as EmploymentType | undefined,
        dateOfBirth: payload.dateOfBirth,
        gender: payload.gender as 'm' | 'f' | 'o' | undefined,
        maritalStatus: payload.maritalStatus,
        nationality: payload.nationality,
        address: payload.address,
        city: payload.city,
        state: payload.state,
        country: payload.country,
        pinCode: payload.pinCode ?? null,
        code: payload.code,
        isActive: payload.isActive,
        isAccountConfig: payload.isAccountConfig,
        isTwoFactorEnabled: payload.mfaEnabled ?? formMeta.isTwoFactorEnabled,
      };

      const normalized = this.extractManagedFieldsFromServer(responseUser, fallbackMeta, role);

      const createdUser: ManagedUser = {
        ...normalized,
        id: serverId,
        userId: serverUserId,
        username: responseUser?.username || payload.username,
        joinedAt: (responseUser?.createdOn || responseUser?.createdAt) ? new Date((responseUser?.createdOn || responseUser?.createdAt)!).toISOString() : new Date().toISOString(),
        lastLoginAt: 'Never',
        recentActivities: [
          {
            id: 'act-' + Date.now(),
            action: 'Account Registered',
            description: 'User registered via user/register API',
            timestamp: 'Just now',
            category: 'profile'
          }
        ]
      };

      this._users.update(users => [createdUser, ...users]);
      return { success: true, message, user: createdUser };

    } catch (err: any) {
      const errMsg = err?.message || err?.errorMessage || 'Registration API error';
      this._error.set(errMsg);
      return { success: false, message: errMsg };
    } finally {
      this._isLoading.set(false);
    }
  }

  /**
   * Update an existing organization user via backend API: PUT api/user/update/{id}
   */
  async updateUserApi(id: string, payload: UpdateUserRequest, formMeta: Partial<ManagedUser>): Promise<{ success: boolean; message: string; user?: ManagedUser }> {
    const numericUserId = Number(payload.userId);
    const trimmedEmpCode = String(payload.employeeCode ?? '').trim();
    if (!Number.isFinite(numericUserId) || numericUserId <= 0) {
      const errMsg = 'userId is mandatory for user update and must not be null, empty, or 0';
      this._error.set(errMsg);
      return { success: false, message: errMsg };
    }
    if (!trimmedEmpCode || trimmedEmpCode === '0') {
      const errMsg = 'employeeCode is mandatory for user update and must not be null, empty, or 0';
      this._error.set(errMsg);
      return { success: false, message: errMsg };
    }

    this._isLoading.set(true);
    this._error.set(null);

    try {
      const targetId = encodeURIComponent(String(payload.id || id).trim());
      // Calls update endpoint: PUT api/user/update/{id}
      const res: any = await this.httpService.put(`user/update/${targetId}`, payload, { maxRetries: 0 });

      let responseUser: RegisteredUserResponse | null = null;
      let isSuccess = false;
      let message = 'User updated successfully';

      if (res) {
        if (res.responseBody && typeof res.responseBody === 'object' && !res.responseBody.httpStatusMessage) {
          responseUser = res.responseBody as RegisteredUserResponse;
        } else if (res.id || res.userId || res.username || res.email) {
          responseUser = res as RegisteredUserResponse;
        }

        isSuccess =
          res.isSuccess === true ||
          res.httpStatusCode === 200 ||
          res.httpStatusCode === 201;

        if (!isSuccess) {
          const errMsg =
            res.responseBody?.httpStatusMessage ||
            res.httpStatusMessage ||
            res.message ||
            res.errorMessage ||
            'Failed to update user';
          this._error.set(errMsg);
          return { success: false, message: errMsg };
        }
        message = res.httpStatusMessage || res.message || message;
      }

      const updatedRole = (
        responseUser?.isOrganizationAdmin
          ? 'Admin'
          : responseUser?.roleId !== undefined
            ? this.mapRoleIdToRole(responseUser.roleId)
            : formMeta.role || 'Member'
      ) as UserRole;
      let updatedUser: ManagedUser | undefined;

      this._users.update(users => users.map(u => {
        if (u.id === id || u.userId === id || (payload.id && (u.id === payload.id || u.userId === payload.id))) {
          const updatedPermissions = formMeta.permissions || (formMeta.role && formMeta.role !== u.role ? this.getDefaultPermissionsForRole(updatedRole) : u.permissions);
          const fallbackMeta: Partial<ManagedUser> = {
            ...u,
            ...formMeta,
            organizationId: payload.organizationId ?? u.organizationId,
            employeeCode: payload.employeeCode ?? u.employeeCode,
            firstName: payload.firstName || u.firstName,
            lastName: payload.lastName ?? u.lastName,
            fatherName: payload.fatherName ?? u.fatherName,
            motherName: payload.motherName ?? u.motherName,
            email: payload.email || u.email,
            phone: payload.mobile || u.phone,
            alternateNumber: payload.alternateNumber ?? u.alternateNumber,
            avatar: payload.imageURL || payload.avatarUrl || u.avatar,
            roleId: payload.roleId ?? u.roleId,
            status: this.normalizeStatus(payload.status, payload.isActive, u.status),
            isOrganizationAdmin: payload.isOrganizationAdmin ?? u.isOrganizationAdmin,
            departmentId: payload.departmentId ?? u.departmentId,
            designation: payload.designation ?? u.designation,
            reportingManagerId: payload.reportingManagerId ?? u.reportingManagerId,
            joiningDate: payload.joiningDate ?? u.joiningDate,
            employmentType: (payload.employmentType as EmploymentType | undefined) ?? u.employmentType,
            dateOfBirth: payload.dateOfBirth ?? u.dateOfBirth,
            gender: (payload.gender as 'm' | 'f' | 'o' | undefined) ?? u.gender,
            maritalStatus: payload.maritalStatus ?? u.maritalStatus,
            nationality: payload.nationality ?? u.nationality,
            address: payload.address ?? u.address,
            city: payload.city ?? u.city,
            state: payload.state ?? u.state,
            country: payload.country ?? u.country,
            pinCode: payload.pinCode ?? u.pinCode,
            code: payload.code ?? u.code,
            isActive: payload.isActive ?? u.isActive,
            isAccountConfig: payload.isAccountConfig ?? u.isAccountConfig,
            isTwoFactorEnabled: payload.mfaEnabled ?? formMeta.isTwoFactorEnabled ?? u.isTwoFactorEnabled,
            permissions: updatedPermissions,
          };

          const normalized = this.extractManagedFieldsFromServer(responseUser, fallbackMeta, updatedRole);

          updatedUser = {
            ...u,
            ...normalized,
            username: responseUser?.username || payload.username || u.username,
            lastLoginAt: (responseUser?.updatedOn || responseUser?.updatedAt)
              ? new Date((responseUser?.updatedOn || responseUser?.updatedAt)!).toISOString()
              : u.lastLoginAt,
            recentActivities: [
              {
                id: 'act-' + Date.now(),
                action: 'Profile Updated',
                description: 'User details updated via PUT user/update API',
                timestamp: 'Just now',
                category: 'admin'
              },
              ...(u.recentActivities || [])
            ]
          };
          return updatedUser;
        }
        return u;
      }));

      return { success: true, message, user: updatedUser };

    } catch (err: any) {
      const errMsg = err?.message || err?.errorMessage || 'Update API error';
      this._error.set(errMsg);
      // Fallback local update
      this.updateUser(id, formMeta);
      const fallbackUser = this._users().find(u => u.id === id || u.userId === id);
      return { success: false, message: errMsg, user: fallbackUser };
    } finally {
      this._isLoading.set(false);
    }
  }

  addUser(user: Partial<ManagedUser>): ManagedUser {
    const role = (user.role || 'Member') as UserRole;
    const newUser: ManagedUser = {
      id: 'usr-' + Date.now().toString(36) + Math.random().toString(36).substring(2, 5),
      userId: user.userId || 'BOT' + Math.floor(1000 + Math.random() * 9000),
      username: user.username || (user.firstName ? user.firstName.toLowerCase() + '.' + (user.lastName || 'user').toLowerCase() : 'new.user'),
      firstName: user.firstName || 'New',
      lastName: user.lastName || 'User',
      email: user.email || 'user@confeet.com',
      phone: user.phone || '',
      role: role,
      status: (user.status || 'invited') as UserStatus,
      department: (user.department || 'Engineering') as UserDepartment,
      designation: user.designation || 'Team Member',
      isEmailVerified: user.isEmailVerified ?? false,
      isTwoFactorEnabled: user.isTwoFactorEnabled ?? false,
      joinedAt: new Date().toISOString(),
      lastLoginAt: 'Never',
      totalMeetingsHosted: 0,
      totalMeetingsAttended: 0,
      permissions: user.permissions || this.getDefaultPermissionsForRole(role),
      notes: user.notes || '',
      recentActivities: [
        { id: 'act-' + Date.now(), action: 'Account Created', description: 'User profile registered in directory', timestamp: 'Just now', category: 'profile' }
      ]
    };

    this._users.update(users => [newUser, ...users]);
    return newUser;
  }

  updateUser(id: string, updates: Partial<ManagedUser>): boolean {
    let found = false;
    this._users.update(users => users.map(u => {
      if (u.id === id) {
        found = true;
        const updatedRole = (updates.role || u.role) as UserRole;
        const updatedPermissions = updates.permissions || (updates.role && updates.role !== u.role ? this.getDefaultPermissionsForRole(updatedRole) : u.permissions);
        return {
          ...u,
          ...updates,
          role: updatedRole,
          permissions: updatedPermissions,
          recentActivities: [
            { id: 'act-' + Date.now(), action: 'Profile Updated', description: 'User details updated by administrator', timestamp: 'Just now', category: 'admin' },
            ...(u.recentActivities || [])
          ]
        };
      }
      return u;
    }));
    return found;
  }

  deleteUser(id: string): boolean {
    let existed = false;
    this._users.update(users => {
      const filtered = users.filter(u => u.id !== id);
      existed = filtered.length !== users.length;
      return filtered;
    });

    this._selectedUserIds.update(set => {
      const newSet = new Set(set);
      newSet.delete(id);
      return newSet;
    });

    return existed;
  }

  toggleUserStatus(id: string): void {
    this._users.update(users => users.map(u => {
      if (u.id === id) {
        const nextStatus: UserStatus = u.status === 'suspended' ? 'active' : 'suspended';
        return {
          ...u,
          status: nextStatus,
          recentActivities: [
            { id: 'act-' + Date.now(), action: 'Status Changed', description: `Status changed to ${nextStatus}`, timestamp: 'Just now', category: 'security' },
            ...(u.recentActivities || [])
          ]
        };
      }
      return u;
    }));
  }

  // Bulk Operations
  bulkUpdateStatus(status: UserStatus): void {
    const selected = this._selectedUserIds();
    if (selected.size === 0) return;

    this._users.update(users => users.map(u => {
      if (selected.has(u.id)) {
        return {
          ...u,
          status,
          recentActivities: [
            { id: 'act-' + Date.now(), action: 'Bulk Status Update', description: `Status changed to ${status}`, timestamp: 'Just now', category: 'admin' },
            ...(u.recentActivities || [])
          ]
        };
      }
      return u;
    }));
    this.clearSelection();
  }

  bulkUpdateRole(role: UserRole): void {
    const selected = this._selectedUserIds();
    if (selected.size === 0) return;

    this._users.update(users => users.map(u => {
      if (selected.has(u.id)) {
        return {
          ...u,
          role,
          permissions: this.getDefaultPermissionsForRole(role),
          recentActivities: [
            { id: 'act-' + Date.now(), action: 'Bulk Role Update', description: `Role updated to ${role}`, timestamp: 'Just now', category: 'admin' },
            ...(u.recentActivities || [])
          ]
        };
      }
      return u;
    }));
    this.clearSelection();
  }

  bulkDelete(): void {
    const selected = this._selectedUserIds();
    if (selected.size === 0) return;

    this._users.update(users => users.filter(u => !selected.has(u.id)));
    this.clearSelection();
  }

  // Export utilities
  exportToCsv(): void {
    const users = this.filteredUsers();
    if (users.length === 0) return;

    const headers = ['User ID', 'First Name', 'Last Name', 'Email', 'Role', 'Status', 'Department', 'Designation', 'Joined Date', 'Meetings Hosted'];
    const rows = users.map(u => [
      `"${u.userId}"`,
      `"${u.firstName}"`,
      `"${u.lastName}"`,
      `"${u.email}"`,
      `"${u.role}"`,
      `"${u.status}"`,
      `"${u.department}"`,
      `"${u.designation}"`,
      `"${new Date(u.joinedAt).toLocaleDateString()}"`,
      u.totalMeetingsHosted
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `confeet_users_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  exportToJson(): void {
    const users = this.filteredUsers();
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(users, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `confeet_users_${new Date().toISOString().split('T')[0]}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  }
}
