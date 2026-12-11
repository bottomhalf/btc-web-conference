import { Injectable } from '@angular/core';
import Dexie, { Table } from 'dexie';
import { Conversation, Message, MessageTransition } from '../../models/chat.model';
import { AppNotification } from '../../notifications/services/notification.service';

export interface PendingMessage {
  messageId: string;
  roomId: string;
  event?: string;
  payload: Message;
  timestamp: number; // Used to calculate the 15-day expiration
  retryCount: number;
  nextRetryAt?: number;
  lastAttemptAt?: number;
}

export interface ConversationRecord {
  id: string;
  type: 'direct' | 'group';
  isGroup: boolean;
  lastMessageAt: number;
  unreadCount?: number;
  data: Conversation;
}

export interface MessageRecord {
  messageId: string;
  conversationId: string;
  type: 'direct' | 'group';
  isGroup: boolean;
  senderId: string;
  createdAt: number;
  status: number;
  transition?: MessageTransition;
  data: Message;
}

export interface NotificationRecord {
  id: string;
  conversationId: string;
  read: boolean;
  timestamp: number;
  data: AppNotification;
}

export interface SyncMetaRecord {
  key: string;
  lastSyncedAt: number;
  data?: Record<string, unknown>;
}

@Injectable({
  providedIn: 'root'
})
export class ChatDbService extends Dexie {
  pendingMessages!: Table<PendingMessage, string>;
  conversations!: Table<ConversationRecord, string>;
  messages!: Table<MessageRecord, string>;
  notifications!: Table<NotificationRecord, string>;
  syncMeta!: Table<SyncMetaRecord, string>;

  constructor() {
    super('ConfeetChatDB');
    this.version(1).stores({
      pendingMessages: 'messageId, roomId, timestamp'
    });
    this.version(2).stores({
      pendingMessages: 'messageId, roomId, timestamp',
      chats: 'id, type, lastMessageAt, title',
      groups: 'id, type, lastMessageAt, title',
      messages: 'messageId, id, conversationId, senderId, createdAt, status, [conversationId+createdAt]',
      notifications: 'id, type, conversationId, timestamp, read'
    });
    this.version(3).stores({
      pendingMessages: 'messageId, roomId, timestamp',
      chats: null,
      groups: null,
      conversations: 'id, type, lastMessageAt',
      messages: 'messageId, conversationId, type, senderId, createdAt, status, [conversationId+createdAt]',
      notifications: 'id, conversationId, timestamp',
      syncMeta: 'key'
    });
  }

  async addPendingMessage(messageId: string, roomId: string, payload: any): Promise<void> {
    await this.pendingMessages.put({
      messageId,
      roomId,
      payload,
      timestamp: Date.now(),
      retryCount: 0
    });
  }

  async removePendingMessage(messageId: string): Promise<void> {
    await this.pendingMessages.delete(messageId);
  }

  async getPendingMessagesForRoom(roomId: string): Promise<PendingMessage[]> {
    return await this.pendingMessages.where('roomId').equals(roomId).toArray();
  }

  async getAllPendingMessages(): Promise<PendingMessage[]> {
    return await this.pendingMessages.toArray();
  }

  async incrementRetryCount(messageId: string): Promise<void> {
    const msg = await this.pendingMessages.get(messageId);
    if (msg) {
      await this.pendingMessages.update(messageId, { retryCount: msg.retryCount + 1 });
    }
  }

  async recordRetryAttempt(messageId: string, nextRetryAt: number): Promise<void> {
    const msg = await this.pendingMessages.get(messageId);
    if (msg) {
      await this.pendingMessages.update(messageId, {
        retryCount: (msg.retryCount || 0) + 1,
        lastAttemptAt: Date.now(),
        nextRetryAt,
      });
    }
  }
}
