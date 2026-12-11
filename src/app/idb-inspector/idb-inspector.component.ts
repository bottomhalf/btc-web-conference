import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ChatService } from '../chat/chat.service';
import { MessageTransition } from '../models/chat.model';
import { NotificationService } from '../notifications/services/notification.service';
import {
  ConversationRecord,
  MessageRecord,
  NotificationRecord,
  PendingMessage,
  SyncMetaRecord,
} from '../providers/storage/chat-db.service';
import {
  DbStore,
  IndexedDbService,
  StoreTypeMap,
} from '../providers/storage/indexed-db.service';
import { LocalService } from '../providers/storage/local.service';

export type InspectorTab =
  | 'users'
  | 'groups'
  | 'messages'
  | 'pending'
  | 'notifications'
  | 'syncMeta';

type TransitionFilter = 'all' | MessageTransition;

const TAB_TO_STORE: Record<InspectorTab, DbStore> = {
  users: DbStore.CONVERSATIONS,
  groups: DbStore.CONVERSATIONS,
  messages: DbStore.MESSAGES,
  pending: DbStore.PENDING_MESSAGES,
  notifications: DbStore.NOTIFICATIONS,
  syncMeta: DbStore.SYNC_META,
};

@Component({
  selector: 'app-idb-inspector',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './idb-inspector.component.html',
  styleUrl: './idb-inspector.component.css',
})
export class IdbInspectorComponent implements OnInit {
  private readonly idb = inject(IndexedDbService);
  private readonly chatService = inject(ChatService);
  private readonly notificationService = inject(NotificationService);
  private readonly local = inject(LocalService);

  readonly activeTab = signal<InspectorTab>('users');
  readonly isLoading = signal<boolean>(false);
  readonly isFlushing = signal<boolean>(false);
  readonly statusBanner = signal<{ type: 'success' | 'error'; text: string } | null>(null);
  readonly confirmResetAll = signal<boolean>(false);

  // Raw store snapshots
  readonly conversations = signal<ConversationRecord[]>([]);
  readonly messages = signal<MessageRecord[]>([]);
  readonly pendingMessages = signal<PendingMessage[]>([]);
  readonly notifications = signal<NotificationRecord[]>([]);
  readonly syncMeta = signal<SyncMetaRecord[]>([]);

  // Filters
  readonly searchTerm = signal<string>('');
  readonly conversationFilter = signal<string>('');
  readonly transitionFilter = signal<TransitionFilter>('all');
  readonly unreadOnly = signal<boolean>(false);

  // CRUD Inspector Drawer state
  readonly drawerOpen = signal<boolean>(false);
  readonly drawerMode = signal<'create' | 'edit'>('edit');
  readonly drawerStore = signal<DbStore>(DbStore.CONVERSATIONS);
  readonly drawerPrimaryKey = signal<string>('');
  readonly editorJson = signal<string>('');
  readonly editorError = signal<string | null>(null);

  // Derived collections
  readonly directUsers = computed(() => {
    const q = this.searchTerm().trim().toLowerCase();
    const onlyUnread = this.unreadOnly();
    return this.conversations()
      .filter((c) => !c.isGroup)
      .filter((c) => !onlyUnread || this.getUnreadCount(c) > 0)
      .filter((c) => !q || this.matchesConversationQuery(c, q));
  });

  readonly groups = computed(() => {
    const q = this.searchTerm().trim().toLowerCase();
    const onlyUnread = this.unreadOnly();
    return this.conversations()
      .filter((c) => c.isGroup)
      .filter((c) => !onlyUnread || this.getUnreadCount(c) > 0)
      .filter((c) => !q || this.matchesConversationQuery(c, q));
  });

  readonly filteredMessages = computed(() => {
    const q = this.searchTerm().trim().toLowerCase();
    const convId = this.conversationFilter().trim();
    const tFilter = this.transitionFilter();

    return this.messages().filter((m) => {
      if (convId && m.conversationId !== convId) return false;
      const effTransition = m.transition || m.data?.transition;
      if (tFilter !== 'all' && effTransition !== tFilter) return false;
      if (!q) return true;
      return (
        m.messageId.toLowerCase().includes(q) ||
        m.conversationId.toLowerCase().includes(q) ||
        (m.senderId || '').toLowerCase().includes(q) ||
        (m.data?.senderName || '').toLowerCase().includes(q) ||
        (m.data?.content || '').toLowerCase().includes(q) ||
        (m.data?.type || '').toLowerCase().includes(q)
      );
    });
  });

  readonly filteredPending = computed(() => {
    const q = this.searchTerm().trim().toLowerCase();
    return this.pendingMessages().filter((p) => {
      if (!q) return true;
      return (
        p.messageId.toLowerCase().includes(q) ||
        p.roomId.toLowerCase().includes(q) ||
        (p.event || '').toLowerCase().includes(q) ||
        (p.payload?.content || '').toLowerCase().includes(q)
      );
    });
  });

  readonly filteredNotifications = computed(() => {
    const q = this.searchTerm().trim().toLowerCase();
    const onlyUnread = this.unreadOnly();
    return this.notifications().filter((n) => {
      if (onlyUnread && n.read) return false;
      if (!q) return true;
      return (
        n.id.toLowerCase().includes(q) ||
        n.conversationId.toLowerCase().includes(q) ||
        (n.data?.title || '').toLowerCase().includes(q) ||
        (n.data?.content || '').toLowerCase().includes(q)
      );
    });
  });

  readonly filteredSyncMeta = computed(() => {
    const q = this.searchTerm().trim().toLowerCase();
    return this.syncMeta().filter((s) => {
      if (!q) return true;
      return (
        s.key.toLowerCase().includes(q) ||
        JSON.stringify(s.data || {}).toLowerCase().includes(q)
      );
    });
  });

  readonly directCount = computed(() => this.conversations().filter((c) => !c.isGroup).length);
  readonly groupCount = computed(() => this.conversations().filter((c) => c.isGroup).length);
  readonly directUnreadCount = computed(() =>
    this.conversations()
      .filter((c) => !c.isGroup)
      .reduce((sum, c) => sum + this.getUnreadCount(c), 0)
  );
  readonly groupUnreadCount = computed(() =>
    this.conversations()
      .filter((c) => c.isGroup)
      .reduce((sum, c) => sum + this.getUnreadCount(c), 0)
  );
  readonly unreadNotificationsCount = computed(
    () => this.notifications().filter((n) => !n.read).length
  );
  readonly pendingTransitionsCount = computed(
    () => this.messages().filter((m) => (m.transition || m.data?.transition) === 'pending').length
  );
  readonly sentTransitionsCount = computed(
    () => this.messages().filter((m) => (m.transition || m.data?.transition) === 'sent').length
  );
  readonly failedTransitionsCount = computed(
    () => this.messages().filter((m) => (m.transition || m.data?.transition) === 'failed').length
  );

  ngOnInit(): void {
    this.refreshAll();
  }

  async refreshAll(): Promise<void> {
    this.isLoading.set(true);
    try {
      const [convs, msgs, pending, notifs, meta] = await Promise.all([
        this.idb.getAll(DbStore.CONVERSATIONS, { orderBy: 'lastMessageAt', descending: true }),
        this.idb.getAll(DbStore.MESSAGES, { orderBy: 'createdAt', descending: true }),
        this.idb.getAll(DbStore.PENDING_MESSAGES, { orderBy: 'timestamp', descending: true }),
        this.idb.getAll(DbStore.NOTIFICATIONS, { orderBy: 'timestamp', descending: true }),
        this.idb.getAll(DbStore.SYNC_META),
      ]);
      this.conversations.set(convs);
      this.messages.set(msgs);
      this.pendingMessages.set(pending);
      this.notifications.set(notifs);
      this.syncMeta.set(meta);
    } catch (err) {
      this.showBanner('error', `Failed to load IndexedDB stores: ${this.extractError(err)}`);
    } finally {
      this.isLoading.set(false);
    }
  }

  setTab(tab: InspectorTab): void {
    this.activeTab.set(tab);
    this.confirmResetAll.set(false);
  }

  viewConversationMessages(conversationId: string): void {
    this.conversationFilter.set(conversationId);
    this.activeTab.set('messages');
  }

  clearConversationFilter(): void {
    this.conversationFilter.set('');
  }

  openCreateDrawer(): void {
    const store = TAB_TO_STORE[this.activeTab()];
    const sample = this.buildSampleRecord(store);
    this.drawerMode.set('create');
    this.drawerStore.set(store);
    this.drawerPrimaryKey.set('');
    this.editorError.set(null);
    this.editorJson.set(JSON.stringify(sample, null, 2));
    this.drawerOpen.set(true);
  }

  openEditDrawer<K extends DbStore>(store: K, record: StoreTypeMap[K], pk: string): void {
    this.drawerMode.set('edit');
    this.drawerStore.set(store);
    this.drawerPrimaryKey.set(pk);
    this.editorError.set(null);
    this.editorJson.set(JSON.stringify(record, null, 2));
    this.drawerOpen.set(true);
  }

  closeDrawer(): void {
    this.drawerOpen.set(false);
    this.editorError.set(null);
  }

  async saveDrawerRecord(strictInsert: boolean): Promise<void> {
    this.editorError.set(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(this.editorJson());
    } catch {
      this.editorError.set('Invalid JSON syntax. Please check braces, quotes, and commas.');
      return;
    }

    const store = this.drawerStore();
    try {
      if (store === DbStore.CONVERSATIONS && parsed && typeof parsed === 'object') {
        const convRec = parsed as ConversationRecord;
        const syncedUnread = convRec.unreadCount ?? convRec.data?.unreadCount ?? 0;
        convRec.unreadCount = syncedUnread;
        if (convRec.data) {
          convRec.data.unreadCount = syncedUnread;
        }
      }

      if (strictInsert) {
        await this.idb.insert(store, parsed as StoreTypeMap[typeof store]);
        this.showBanner('success', `Inserted new record into "${store}".`);
      } else {
        await this.idb.upsert(store, parsed as StoreTypeMap[typeof store]);
        this.showBanner('success', `Saved record in "${store}".`);
      }
      if (store === DbStore.CONVERSATIONS || store === DbStore.NOTIFICATIONS) {
        await this.notificationService.hydrateFromIdb();
      }
      this.closeDrawer();
      await this.refreshAll();
    } catch (err) {
      this.editorError.set(this.extractError(err));
    }
  }

  async deleteRecord(store: DbStore, primaryKey: string, event?: Event): Promise<void> {
    event?.stopPropagation();
    if (!primaryKey) return;
    try {
      await this.idb.delete(store, primaryKey);
      if (this.drawerOpen() && this.drawerPrimaryKey() === primaryKey && this.drawerStore() === store) {
        this.closeDrawer();
      }
      this.showBanner('success', `Deleted "${primaryKey}" from "${store}".`);
      await this.refreshAll();
    } catch (err) {
      this.showBanner('error', `Delete failed: ${this.extractError(err)}`);
    }
  }

  async deleteActiveDrawerRecord(): Promise<void> {
    await this.deleteRecord(this.drawerStore(), this.drawerPrimaryKey());
  }

  async flushPendingNow(): Promise<void> {
    this.isFlushing.set(true);
    try {
      await this.chatService.flushPendingMessages(true);
      await this.refreshAll();
      this.showBanner('success', 'Pending outbox flush triggered.');
    } catch (err) {
      this.showBanner('error', `Flush failed: ${this.extractError(err)}`);
    } finally {
      this.isFlushing.set(false);
    }
  }

  async clearActiveStore(): Promise<void> {
    const tab = this.activeTab();
    try {
      if (tab === 'users') {
        const deleted = await this.idb.deleteWhere(DbStore.CONVERSATIONS, { isGroup: false });
        this.showBanner('success', `Removed ${deleted} direct chat records.`);
      } else if (tab === 'groups') {
        const deleted = await this.idb.deleteWhere(DbStore.CONVERSATIONS, { isGroup: true });
        this.showBanner('success', `Removed ${deleted} group records.`);
      } else {
        const store = TAB_TO_STORE[tab];
        await this.idb.clear(store);
        this.showBanner('success', `Cleared all records from "${store}".`);
      }
      await this.refreshAll();
    } catch (err) {
      this.showBanner('error', `Clear failed: ${this.extractError(err)}`);
    }
  }

  async resetAllStores(): Promise<void> {
    if (!this.confirmResetAll()) {
      this.confirmResetAll.set(true);
      return;
    }
    this.confirmResetAll.set(false);
    try {
      await this.idb.clearAll();
      this.closeDrawer();
      await this.refreshAll();
      this.showBanner('success', 'All ConfeetChatDB stores cleared.');
    } catch (err) {
      this.showBanner('error', `Reset failed: ${this.extractError(err)}`);
    }
  }

  exportSnapshot(): void {
    const snapshot = {
      exportedAt: new Date().toISOString(),
      conversations: this.conversations(),
      messages: this.messages(),
      pendingMessages: this.pendingMessages(),
      notifications: this.notifications(),
      syncMeta: this.syncMeta(),
    };
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `confeet-idb-snapshot-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.json`;
    link.click();
    URL.revokeObjectURL(url);
    this.showBanner('success', 'Exported IndexedDB JSON snapshot.');
  }

  async markConversationRead(conv: ConversationRecord, event?: Event): Promise<void> {
    event?.stopPropagation();
    try {
      await this.idb.update(DbStore.CONVERSATIONS, conv.id, {
        unreadCount: 0,
        data: { ...conv.data, unreadCount: 0 },
      });
      this.notificationService.markConversationRead(conv.id);
      this.showBanner('success', `Marked "${conv.id}" read (unreadCount = 0).`);
      await this.refreshAll();
    } catch (err) {
      this.showBanner('error', `Failed to mark conversation read: ${this.extractError(err)}`);
    }
  }

  async markNotificationRead(notif: NotificationRecord, event?: Event): Promise<void> {
    event?.stopPropagation();
    try {
      await this.idb.update(DbStore.NOTIFICATIONS, notif.id, {
        read: true,
        data: { ...notif.data, read: true },
      });
      this.showBanner('success', `Marked notification "${notif.id}" read.`);
      await this.refreshAll();
    } catch (err) {
      this.showBanner('error', `Failed to mark notification read: ${this.extractError(err)}`);
    }
  }

  // Template display helpers
  getUnreadCount(conv: ConversationRecord): number {
    return conv.unreadCount ?? conv.data?.unreadCount ?? 0;
  }

  getDirectPeerName(conv: ConversationRecord): string {
    const currentUserId = this.local.getUser()?.userId;
    const other = conv.data?.participants?.find((p) => p.userId !== currentUserId) || conv.data?.participants?.[0];
    if (other) {
      const full = `${other.firstName || ''} ${other.lastName || ''}`.trim();
      return full || other.name || other.email || other.userId || conv.data?.title || conv.id;
    }
    return conv.data?.title || conv.data?.conversationName || conv.id;
  }

  getDirectPeerMeta(conv: ConversationRecord): string {
    const currentUserId = this.local.getUser()?.userId;
    const other = conv.data?.participants?.find((p) => p.userId !== currentUserId) || conv.data?.participants?.[0];
    if (!other) return 'No participant metadata';
    return [other.userId, other.email, other.status].filter(Boolean).join(' • ');
  }

  getGroupParticipantsPreview(conv: ConversationRecord): string {
    const list = conv.data?.participants || [];
    if (list.length === 0) return 'No members cached';
    return list
      .slice(0, 4)
      .map((p) => `${p.firstName || ''} ${p.lastName || ''}`.trim() || p.name || p.userId || 'Member')
      .join(', ') + (list.length > 4 ? ` +${list.length - 4}` : '');
  }

  getMessageTransition(msg: MessageRecord): string {
    return msg.transition || msg.data?.transition || 'unknown';
  }

  getTransitionClass(transition: string | undefined): string {
    switch (transition) {
      case 'pending':
        return 'badge-pending';
      case 'sending':
        return 'badge-sending';
      case 'sent':
        return 'badge-sent';
      case 'delivered':
        return 'badge-delivered';
      case 'seen':
        return 'badge-seen';
      case 'failed':
        return 'badge-failed';
      default:
        return 'badge-muted';
    }
  }

  formatTimestamp(ms: number | Date | string | null | undefined): string {
    if (!ms) return '—';
    const d = ms instanceof Date ? ms : new Date(ms);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleString();
  }

  getClearButtonLabel(): string {
    switch (this.activeTab()) {
      case 'users':
        return 'Clear Direct Chats';
      case 'groups':
        return 'Clear Groups';
      case 'messages':
        return 'Clear Messages';
      case 'pending':
        return 'Clear Pending';
      case 'notifications':
        return 'Clear Notifications';
      case 'syncMeta':
        return 'Clear Sync Meta';
    }
  }

  private matchesConversationQuery(c: ConversationRecord, q: string): boolean {
    if (c.id.toLowerCase().includes(q)) return true;
    if ((c.data?.title || '').toLowerCase().includes(q)) return true;
    if ((c.data?.conversationName || '').toLowerCase().includes(q)) return true;
    if ((c.data?.lastMessage?.content || '').toLowerCase().includes(q)) return true;
    return Boolean(
      c.data?.participants?.some(
        (p) =>
          (p.userId || '').toLowerCase().includes(q) ||
          (p.firstName || '').toLowerCase().includes(q) ||
          (p.lastName || '').toLowerCase().includes(q) ||
          (p.email || '').toLowerCase().includes(q)
      )
    );
  }

  private buildSampleRecord(store: DbStore): Record<string, unknown> {
    const now = Date.now();
    const id = crypto.randomUUID();
    const currentUserId = this.local.getUser()?.userId || 'USER_1';

    switch (store) {
      case DbStore.CONVERSATIONS: {
        const isGroup = this.activeTab() === 'groups';
        return {
          id: `conv-${id.slice(0, 8)}`,
          type: isGroup ? 'group' : 'direct',
          isGroup,
          lastMessageAt: now,
          unreadCount: 0,
          data: {
            id: `conv-${id.slice(0, 8)}`,
            avatar: '',
            description: '',
            lastMessageAt: new Date(now).toISOString(),
            memberCount: isGroup ? 2 : 1,
            title: isGroup ? 'Test Group' : 'Test Direct User',
            type: isGroup ? 'GROUP' : 'DIRECT',
            searchableMemberInfo: [],
            participantIds: [currentUserId],
            participants: [{ userId: currentUserId, firstName: 'Test', lastName: 'User', status: 'online' }],
            unreadCount: 0,
          },
        };
      }
      case DbStore.MESSAGES:
        return {
          messageId: id,
          conversationId: this.conversationFilter() || 'conv-test',
          type: 'direct',
          isGroup: false,
          senderId: currentUserId,
          createdAt: now,
          status: 0,
          transition: 'pending',
          data: {
            messageId: id,
            conversationId: this.conversationFilter() || 'conv-test',
            senderId: currentUserId,
            senderName: 'Test User',
            type: 'text',
            content: 'Sample IndexedDB test message',
            mentions: [],
            reactions: [],
            clientType: 'web',
            createdAt: new Date(now).toISOString(),
            status: 0,
            transition: 'pending',
          },
        };
      case DbStore.PENDING_MESSAGES:
        return {
          messageId: id,
          roomId: this.conversationFilter() || 'conv-test',
          event: 'send_message',
          timestamp: now,
          retryCount: 0,
          payload: {
            messageId: id,
            conversationId: this.conversationFilter() || 'conv-test',
            senderId: currentUserId,
            type: 'text',
            content: 'Pending outbox test message',
            mentions: [],
            reactions: [],
            clientType: 'web',
            transition: 'pending',
          },
        };
      case DbStore.NOTIFICATIONS:
        return {
          id,
          conversationId: this.conversationFilter() || 'conv-test',
          read: false,
          timestamp: now,
          data: {
            id,
            type: 'message',
            title: 'Test Notification',
            content: 'Sample IndexedDB notification',
            conversationId: this.conversationFilter() || 'conv-test',
            timestamp: new Date(now),
            read: false,
          },
        };
      case DbStore.SYNC_META:
        return {
          key: `sync-${id.slice(0, 8)}`,
          lastSyncedAt: now,
          data: { note: 'Manual sync metadata entry' },
        };
    }
  }

  private showBanner(type: 'success' | 'error', text: string): void {
    this.statusBanner.set({ type, text });
    setTimeout(() => {
      if (this.statusBanner()?.text === text) {
        this.statusBanner.set(null);
      }
    }, 4500);
  }

  private extractError(err: unknown): string {
    if (err instanceof Error) return err.message;
    return String(err);
  }
}
