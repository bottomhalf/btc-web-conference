import { Participant } from './chat.model';

export interface ResponseModel {
  accessToken: string;
  httpStatusCode: number;
  httpStatusMessage: string;
  responseBody: any;
  errorCode: string;
  errorMessage: string;
  isSuccess: boolean;
  message: string;
}

export interface PagedResponse<T> {
  data: T[];
  totalRecords: number;
  totalPages: number;
  currentPage: number;
  pageSize: number;
  hasNext: boolean;
  hasPrevious: boolean;
}

export interface MeetingDetail {
  meetingDetailId?: number;
  meetingId: string;
  meetingPassword: string;
  organizedBy?: number;
  agenda?: string;
  title?: string;
  startDate?: Date | string;
  durationInSecond?: number;
  endDate?: Date | string;
  startTime?: Date | string;
  endTime?: Date | string;
  organizerName?: string;
  hasQuickMeeting?: boolean;
  conversationId?: string;
  isAllDay?: boolean;
  repeatType?: number;
  participants?: string; // Stored as string for the backend, can contain JSON or CSV
  participantsId?: Array<string>;
  participantCount?: number;
  participantsDetail?: Array<Participant>;
}

export interface LoginDetail {
  loginId?: string;
  userId?: string;
  code?: string;
  email?: string;
  password?: string;
  isActive?: boolean | null;
  organizationId?: number | null;
  firstName?: string;
  lastName?: string;
  mobile?: string;
  designation?: string;
  departmentId?: number | null;
  reportingManagerId?: number | null;
  joiningDate?: string | null;
  employmentType?: string;
  isOrganizationAdmin?: boolean | null;
  gender?: string;
  token?: string;
  isLogin?: boolean;
}

export interface SessionUser {
  isMicOn: boolean;
  isCameraOn: boolean;
  loginId?: string;
  code?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  mobile?: string;
  userId?: string;
  token?: string;
  isLogin?: boolean;
  isActive?: boolean | null;
  organizationId?: number | null;
  designation?: string;
  departmentId?: number | null;
  reportingManagerId?: number | null;
  joiningDate?: string | null;
  employmentType?: string;
  isOrganizationAdmin?: boolean | null;
  gender?: string;
  status?: 'online' | 'away' | 'busy' | 'offline';
  role?: string;
  roles?: string[];
  permissions?: string[];
}

export enum PresenceStatus {
  PRESENCE_STATUS_UNSPECIFIED = 0,
  ONLINE = 1,
  OFFLINE = 2,
  AWAY = 3,
  BUSY = 4,
  DO_NOT_DISTURB = 5,
  INVISIBLE = 6,
}

export function GetStatusName(status: PresenceStatus): string {
  switch (status) {
    case PresenceStatus.ONLINE:
      return "Online";
    case PresenceStatus.OFFLINE:
      return "Offline";
    case PresenceStatus.AWAY:
      return "Away";
    case PresenceStatus.BUSY:
      return "Busy";
    case PresenceStatus.DO_NOT_DISTURB:
      return "DND";
    case PresenceStatus.INVISIBLE:
      return "Invisible";
    default:
      return "Unknown";
  }
}