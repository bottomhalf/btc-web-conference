// chat.model.ts — Canonical Chat, Conversation, Participant & Messaging Models

export interface User {
  id: string;
  userId?: string;
  username: string;
  email: string;
  firstName: string;
  lastName: string;
  avatar: string;
  status: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface Participant {
  userId?: string;
  username?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  avatar?: string;
  joinedAt?: Date | string | null;
  role?: string;
  status?: string;
  lastSeen?: number;

  // Legacy / MeetingDetail alias fields
  name?: string;
  participantsId?: Array<string>;
}

export interface LastMessage {
  messageId: string;
  content: string;
  senderId: string;
  senderName: string;
  sentAt: Date;
}

export interface ConversationSettings {
  allowReactions: boolean;
  allowPinning: boolean;
  adminOnlyPost: boolean;
}

export interface GroupPermissionsConfig {
  canCreateMeeting: boolean;
  canManageMeeting: boolean;
  canRecordMeeting: boolean;
  canViewRecording: boolean;
  canDownloadRecording: boolean;
  canInviteMembers: boolean;
  canEditDetails: boolean;
  canDeleteOwnMessages: boolean;
}

export interface GroupPolicyConfig {
  defaultMeetingVisibility: 'ORGANIZATION' | 'PRIVATE' | 'PUBLIC';
  allowExternalParticipants: boolean;
  allowGuestAccess: boolean;
  requireAuthentication: boolean;
  waitingRoomEnabled: boolean;
  recordingAllowed: boolean;
  recordingRequiresAdmin: boolean;
  screenSharingAllowed: boolean;
  chatEnabled: boolean;
  privateChatEnabled: boolean;
  allowParticipantUnmute: boolean;
  allowParticipantVideo: boolean;
  allowMeetingTranscription: boolean;
  enforceMfa: boolean;
  maxParticipants: number;
  maxMeetingDurationMinutes: number;
  defaultRecordingRetentionDays: number;
}

export interface Conversation {
  id: string;
  avatar: string;
  description: string;
  lastMessageAt: Date | string | null;
  memberCount: number;
  title: string;
  type: 'DIRECT' | 'GROUP' | string;
  searchableMemberInfo: string[];
  participantIds: string[] | null;
  participants: Participant[] | null;
  isNewId?: boolean;
  organizationId?: number | null;
  departmentName?: string;
  visibility?: 'ORGANIZATION' | 'PRIVATE' | 'PUBLIC';
  settings?: ConversationSettings;
  permissions?: GroupPermissionsConfig;
  policy?: GroupPolicyConfig;

  // Backward compatibility fields for legacy components
  conversationId?: string | null;
  conversationName?: string | null;
  conversationAvatar?: string | null;
  conversationType?: 'direct' | 'group' | string | null;
  lastMessage?: LastMessage | null;
  unreadCount?: number;
}

export interface MemberUpdateDetail {
  userId?: string;
  role?: string;
  nickname?: string;
  isMuted?: boolean;
  muteUntilMillis?: number;
  isPinned?: boolean;
  isArchived?: boolean;
  notification?: string;
  status?: string;
}

export interface UpdateChatDetailRequest {
  chatId: string;
  title: string;
  description: string;
  avatar?: string;
  type?: string;
  settings?: ConversationSettings | any;
  memberUpdates?: MemberUpdateDetail[];
}

export type MessageTransition =
  | 'pending'
  | 'sending'
  | 'sent'
  | 'delivered'
  | 'seen'
  | 'failed';

export interface Message {
  id?: string;
  messageId: string;
  conversationId: string;
  senderId: string;
  senderName?: string;
  recievedId?: string | null;
  type: 'text' | 'audio' | 'video' | 'image' | 'file' | 'nudge' | 'system' | string;
  avatar?: string;
  content: string;
  fileUrl?: string | null;
  replyTo?: string | null;
  mentions: string[];
  reactions: Array<{ userId: string; emoji: string }>;
  clientType: 'web' | 'mobile' | 'desktop' | 'api' | string;
  createdAt?: Date | string;
  editedAt?: Date | string | null;
  status?: number;
  sequenceId?: number;
  isNewConversation?: boolean;
  isMentioned?: boolean;
  seenByUserIds?: string[];
  transition?: MessageTransition;
}

export interface MessageDelivered {
  id: string;
  conversationId: string;
  deliveredTo: string;
  deliveredAt: string;
}

export interface MessageSeen {
  messageId: string;
  conversationId: string;
  userId: string;
  seenAt: string;
}

export interface TypingIndicator {
  conversationId: string;
  userId: string;
  isTyping: boolean;
}

export interface WsEvent<T = any> {
  event: string;
  payload: T;
}

export interface ErrorPayload {
  code: number;
  message: string;
}

export interface PongPayload {
  timestamp: string;
}

export interface UserStatusUpdate {
  userId: string;
  status?: string;
  lastSeen?: number;
}
