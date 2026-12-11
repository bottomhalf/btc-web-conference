import { Injectable, computed, inject, signal } from '@angular/core';
import { DbStore, IndexedDbService } from '../../providers/storage/indexed-db.service';

export interface AppNotification {
    id: string;
    type: 'message' | 'delivered' | 'seen' | 'typing' | 'error' | 'warning';
    title: string;
    content: string;
    conversationId: string;
    timestamp: Date;
    read: boolean;
}

@Injectable({
    providedIn: 'root'
})
export class NotificationService {
    // Global state signals
    public unreadCounts = signal<Map<string, number>>(new Map());
    public notifications = signal<AppNotification[]>([]);
    public typingUsers = signal<Map<string, boolean>>(new Map());

    // Computed signals
    public totalUnreadCount = computed(() => {
        let total = 0;
        this.unreadCounts().forEach(count => total += count);
        return total;
    });

    // Active conversation tracking (set by ChatComponent)
    public activeConversationId = signal<string | null>(null);

    private readonly idb = inject(IndexedDbService);
    private initialized = false;

    constructor() { }

    /**
     * Initialize notification service state.
     * Should be called once from LayoutComponent after socket connection.
     */
    initialize(): void {
        if (this.initialized) {
            console.warn('NotificationService already initialized');
            return;
        }

        this.initialized = true;
        void this.hydrateFromIdb();
        console.log('NotificationService initialized');
    }

    async hydrateFromIdb(): Promise<void> {
        try {
            const [conversations, storedNotifications] = await Promise.all([
                this.idb.getAll(DbStore.CONVERSATIONS),
                this.idb.getAll(DbStore.NOTIFICATIONS, { orderBy: 'timestamp', descending: true, limit: 50 }),
            ]);

            const activeConvId = this.activeConversationId();
            this.unreadCounts.update(current => {
                const merged = new Map(current);
                for (const conv of conversations) {
                    const count = conv.unreadCount ?? conv.data?.unreadCount ?? 0;
                    if (conv.id === activeConvId) {
                        merged.delete(conv.id);
                    } else if (count > 0) {
                        merged.set(conv.id, Math.max(merged.get(conv.id) ?? 0, count));
                    }
                }
                return merged;
            });

            if (storedNotifications.length > 0) {
                const hydrated = storedNotifications.map(n => n.data);
                this.notifications.update(existing => {
                    const seenIds = new Set(existing.map(n => n.id));
                    const merged = [...existing];
                    for (const item of hydrated) {
                        if (!seenIds.has(item.id)) {
                            seenIds.add(item.id);
                            merged.push(item);
                        }
                    }
                    return merged.slice(0, 50);
                });
            }
        } catch (err) {
            console.error('[NotificationService] Failed to hydrate from IndexedDB:', err);
        }
    }

    /**
     * Set the currently active conversation (when user opens a chat)
     */
    setActiveConversation(conversationId: string | null): void {
        this.activeConversationId.set(conversationId);

        // Clear unread count for this conversation
        if (conversationId) {
            this.markConversationRead(conversationId);
        }
    }

    incrementUnread(conversationId: string): void {
        if (!conversationId) return;
        let nextCount = 1;
        this.unreadCounts.update(counts => {
            const newCounts = new Map(counts);
            nextCount = (Number(newCounts.get(conversationId)) || 0) + 1;
            newCounts.set(conversationId, nextCount);
            return newCounts;
        });
        void this.persistConversationUnread(conversationId, nextCount);
    }

    /**
     * Mark all messages in a conversation as read
     */
    markConversationRead(conversationId: string): void {
        if (!conversationId) return;
        this.unreadCounts.update(counts => {
            const newCounts = new Map(counts);
            newCounts.delete(conversationId);
            return newCounts;
        });
        void this.persistConversationUnread(conversationId, 0);
        void this.markConversationNotificationsRead(conversationId);
    }

    private async persistConversationUnread(conversationId: string, unreadCount: number): Promise<void> {
        try {
            const stored = await this.idb.getById(DbStore.CONVERSATIONS, conversationId);
            if (!stored) return;

            await this.idb.update(DbStore.CONVERSATIONS, conversationId, {
                unreadCount,
                data: {
                    ...stored.data,
                    unreadCount,
                },
            });
        } catch (err) {
            console.error('[NotificationService] Failed to persist unreadCount to IndexedDB:', err);
        }
    }

    private async markConversationNotificationsRead(conversationId: string): Promise<void> {
        try {
            const matched = await this.idb.filter(DbStore.NOTIFICATIONS, { conversationId, read: false });
            for (const item of matched) {
                await this.idb.update(DbStore.NOTIFICATIONS, item.id, {
                    read: true,
                    data: { ...item.data, read: true },
                });
            }
        } catch (err) {
            console.error('[NotificationService] Failed to mark notifications read in IndexedDB:', err);
        }
    }

    showNotification(notification: AppNotification): void {
        // Add to notifications list
        this.notifications.update(notifs => [notification, ...notifs].slice(0, 50));

        void this.idb
            .upsert(DbStore.NOTIFICATIONS, {
                id: notification.id,
                conversationId: notification.conversationId || '',
                read: notification.read ?? false,
                timestamp: notification.timestamp instanceof Date
                    ? notification.timestamp.getTime()
                    : (new Date(notification.timestamp).getTime() || Date.now()),
                data: notification,
            })
            .catch(err => console.error('[NotificationService] Failed to persist notification to IndexedDB:', err));

        // Show browser notification if permission granted
        if (typeof Notification !== 'undefined') {
            if (Notification.permission === 'granted') {
                new Notification(notification.title, {
                    body: notification.content,
                    icon: '/assets/icons/notification-icon.png',
                    tag: notification.id
                });
            } else if (Notification.permission !== 'denied') {
                Notification.requestPermission();
            }
        }
    }

    /**
     * Clear a specific notification
     */
    clearNotification(notificationId: string): void {
        this.notifications.update(notifs =>
            notifs.filter(n => n.id !== notificationId)
        );
        void this.idb
            .delete(DbStore.NOTIFICATIONS, notificationId)
            .catch(err => console.error('[NotificationService] Failed to delete notification from IndexedDB:', err));
    }

    /**
     * Clear all notifications
     */
    clearAllNotifications(): void {
        this.notifications.set([]);
        void this.idb
            .clear(DbStore.NOTIFICATIONS)
            .catch(err => console.error('[NotificationService] Failed to clear notifications from IndexedDB:', err));
    }

    /**
     * Cleanup subscriptions and clear local state
     */
    destroy(): void {
        this.initialized = false;
        this.notifications.set([]);
        this.unreadCounts.set(new Map());
        this.typingUsers.set(new Map());
        this.activeConversationId.set(null);
    }
}
