export type UserRole = 'Admin' | 'Moderator' | 'Host' | 'Member' | 'Guest';
export type UserStatus = 'online' | 'active' | 'away' | 'busy' | 'offline' | 'suspended' | 'invited' | 'inactive' | 'left';
export type UserDepartment = 'Engineering' | 'Product' | 'Design' | 'Marketing' | 'Sales' | 'Operations' | 'HR' | 'Executive';
export type EmploymentType = 'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | 'INTERN';

export interface UserPermissions {
  canStartMeeting: boolean;
  canRecordMeeting: boolean;
  canShareScreen: boolean;
  canInviteGuests: boolean;
  canMuteParticipants: boolean;
  canManageUsers: boolean;
  canAccessAdminMonitor: boolean;
  canManageIntegrations: boolean;
}

export interface UserSessionInfo {
  sessionId: string;
  device: string;
  platform: string;
  ipAddress?: string;
  location?: string;
  lastActive: string;
  isCurrent?: boolean;
}

export interface UserActivityLog {
  id: string;
  action: string;
  description: string;
  timestamp: string;
  icon?: string;
  category: 'meeting' | 'security' | 'profile' | 'admin';
}

export interface ManagedUser {
  id: string;
  userId: string;
  organizationId?: number;
  employeeCode?: string;
  username: string;
  firstName: string;
  lastName: string;
  fatherName?: string;
  motherName?: string;
  email: string;
  phone?: string;
  alternateNumber?: string;
  avatar?: string;
  role: UserRole;
  roleId?: number;
  status: UserStatus;
  isOrganizationAdmin?: boolean;
  department: UserDepartment;
  departmentId?: number;
  designation: string;
  reportingManagerId?: number;
  joiningDate?: string;
  employmentType?: EmploymentType;
  dateOfBirth?: string;
  gender?: 'm' | 'f' | 'o';
  maritalStatus?: boolean;
  nationality?: string;
  address?: string;
  city?: string;
  state?: string;
  country?: string;
  pinCode?: number | null;
  code?: string;
  isActive?: boolean;
  isAccountConfig?: boolean;
  isEmailVerified: boolean;
  isTwoFactorEnabled: boolean;
  joinedAt: string;
  lastLoginAt: string;
  totalMeetingsHosted: number;
  totalMeetingsAttended: number;
  permissions: UserPermissions;
  sessions?: UserSessionInfo[];
  recentActivities?: UserActivityLog[];
  notes?: string;
}

export interface UserStats {
  totalUsers: number;
  activeOnline: number;
  adminsCount: number;
  moderatorsCount: number;
  invitedCount: number;
  suspendedCount: number;
  growthRatePercent: number;
}

export interface UserFilterOptions {
  searchQuery: string;
  role: string;
  status: string;
  department: string;
  sortBy: 'name' | 'joinedAt' | 'lastLoginAt' | 'role' | 'status';
  sortDirection: 'asc' | 'desc';
  page: number;
  pageSize: number;
}

export interface RegisterUserRequest {
  // Strictly null/empty/0 on new registration
  userId?: number | null;
  // Core public.users fields
  organizationId: number;
  employeeCode?: string | null;
  firstName: string;
  lastName: string;
  fatherName?: string;
  motherName?: string;
  email: string;
  mobile: string;
  alternateNumber?: string;
  address?: string;
  city?: string;
  pinCode?: number | null;
  state?: string;
  country?: string;
  roleId?: number;
  designation?: string;
  departmentId?: number;
  department?: string;
  reportingManagerId?: number | null;
  joiningDate?: string;
  employmentType?: string;
  isOrganizationAdmin?: boolean;
  status?: string;
  dateOfBirth?: string;
  gender?: string;
  maritalStatus?: boolean;
  nationality?: string;
  isActive?: boolean;
  imageURL?: string;

  // public.login fields
  username: string;
  password?: string;
  code?: string;
  isAccountConfig?: boolean;
  mfaEnabled?: boolean;
  avatarUrl?: string;
}

export interface RegisteredUserResponse {
  id?: string;
  userId?: number | string;
  organizationId?: number;
  employeeCode?: string;
  empCode?: string;
  avatarUrl?: string;
  imageURL?: string;
  createdAt?: string;
  createdOn?: string;
  email?: string;
  mobile?: string;
  alternateNumber?: string;
  firstName?: string;
  lastName?: string;
  fatherName?: string;
  motherName?: string;
  designation?: string;
  department?: string;
  departmentName?: string;
  departmentId?: number;
  reportingManagerId?: number;
  joiningDate?: string;
  employmentType?: string;
  isOrganizationAdmin?: boolean;
  roleId?: number;
  status?: string;
  dateOfBirth?: string;
  gender?: string;
  maritalStatus?: boolean;
  nationality?: string;
  address?: string;
  city?: string;
  state?: string;
  country?: string;
  pinCode?: number;
  isActive?: boolean;
  isAccountConfig?: boolean;
  mfaEnabled?: boolean;
  isTwoFactorEnabled?: boolean;
  code?: string;
  updatedAt?: string;
  updatedOn?: string;
  username?: string;
  notes?: string;
  permissions?: Partial<UserPermissions>;
  totalMeetingsHosted?: number;
  totalMeetingsAttended?: number;
}

export interface UpdateUserRequest {
  id: string;
  userId: number;
  organizationId: number;
  employeeCode: string;
  firstName?: string;
  lastName?: string;
  fatherName?: string;
  motherName?: string;
  email?: string;
  mobile?: string;
  alternateNumber?: string;
  username?: string;
  avatarUrl?: string;
  imageURL?: string;
  status?: string;
  password?: string;
  code?: string;
  roleId?: number;
  designation?: string;
  departmentId?: number;
  department?: string;
  reportingManagerId?: number | null;
  joiningDate?: string;
  employmentType?: string;
  isOrganizationAdmin?: boolean;
  dateOfBirth?: string;
  gender?: string;
  maritalStatus?: boolean;
  nationality?: string;
  address?: string;
  city?: string;
  state?: string;
  country?: string;
  pinCode?: number | null;
  isActive?: boolean;
  isAccountConfig?: boolean;
  mfaEnabled?: boolean;
}
