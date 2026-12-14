export type BillingCycle = 'MONTHLY' | 'YEARLY';

export interface AdminRequest {
  firstName: string;
  lastName: string;
  email: string;
  mobile: string;
  password: string;
  username?: string;
  avatarUrl?: string;
}

export interface OrganizationDetailsRequest {
  legalName?: string;
  registrationNumber?: string;
  taxIdentificationNumber?: string;
  gstNumber?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  billingEmail?: string;
  supportEmail?: string;
  description?: string;
}

export interface OrganizationRequest {
  organizationName: string;
  organizationCode: string;
  organizationType?: string;
  industry?: string;
  website?: string;
  logoUrl?: string;
  email?: string;
  phoneNumber?: string;
  countryCode?: string;
  timezone: string;
  defaultLanguage: string;
  status?: string;
  planCode?: string;
  billingCycle?: BillingCycle;
  admin: AdminRequest;
  details?: OrganizationDetailsRequest;
}

export interface OrganizationSummary {
  organizationId: number;
  organizationName: string;
  organizationCode: string;
  organizationType?: string;
  industry?: string;
  timezone: string;
  defaultLanguage: string;
  status: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'INACTIVE' | 'DELETED';
  adminUserId?: number;
  adminEmail?: string;
  employeeCode?: string;
}
