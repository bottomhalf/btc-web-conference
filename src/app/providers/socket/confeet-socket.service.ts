import { Injectable, inject, signal } from '@angular/core';
import { filter, map, Observable, Subject, takeUntil, BehaviorSubject } from 'rxjs';
import { GetStatusName, SessionUser } from '../../models/model';
import {
    Conversation,
    ErrorPayload,
    Message,
    MessageDelivered,
    MessageSeen,
    MessageTransition,
    Participant,
    PongPayload,
    TypingIndicator,
    WsEvent,
} from '../../models/chat.model';
import { environment } from '../../../environments/environment';
import { DbStore, IndexedDbService } from '../storage/indexed-db.service';
import { ConversationRecord, MessageRecord } from '../storage/chat-db.service';

@Injectable({
    providedIn: 'root',
})
export class ConfeetSocketService {
    private readonly idb = inject(IndexedDbService);
    private ws: WebSocket | null = null;
    private messageSubject = new Subject<WsEvent>();
    private incomingQueue: Promise<void> = Promise.resolve();
    private isConnectedSubject = new BehaviorSubject<boolean>(false);
    public isConnected$ = this.isConnectedSubject.asObservable();

    // Exposed observables for each event type
    incomingMessage$: Observable<Message>;
    outgoingMessage$: Observable<Message>;
    delivered$: Observable<MessageDelivered>;
    seen$: Observable<MessageSeen>;
    userTyping$: Observable<TypingIndicator>;
    error$: Observable<ErrorPayload>;
    pong$: Observable<PongPayload>;
    initUserList$: Observable<SessionUser[]>;
    messageReacted$: Observable<any>;
    userStatus$: Observable<any>;
    checkStatus$: Observable<any>;
    //--------------------------------------------------------------
    currentConversation = signal<Conversation | null>(null);
    currentConversationId = signal<string | null>(null);

    private readonly baseReconnectDelayMs = 1000;
    private readonly maxReconnectDelayMs = 30000;
    private reconnectAttempts = 0;
    private heartbeatInterval = environment.heartbeatInterval; // 30 seconds
    private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    private isExplicitDisconnect: boolean = false;
    private senderId!: string;
    private url!: string;

    constructor() {
        // Setup filtered observables
        this.incomingMessage$ = this.onEvent<Message>(WsEvents.NEW_MESSAGE);
        this.outgoingMessage$ = this.onEvent<Message>(WsEvents.MESSAGE_SENT);
        this.delivered$ = this.onEvent<MessageDelivered>(WsEvents.DELIVERED);
        this.seen$ = this.onEvent<MessageSeen>(WsEvents.MARK_SEEN);
        this.userTyping$ = this.onEvent<TypingIndicator>(WsEvents.USER_TYPING);
        this.error$ = this.onEvent<ErrorPayload>(WsEvents.ERROR);
        this.pong$ = this.onEvent<PongPayload>(WsEvents.PONG);
        this.initUserList$ = this.onEvent<SessionUser[]>(WsEvents.INIT_USERLIST);
        this.messageReacted$ = this.onEvent<any>(WsEvents.MESSAGE_REACTED);
        this.userStatus$ = this.onEvent<any>(WsEvents.USER_STATUS);
        this.checkStatus$ = this.onEvent<any>(WsEvents.CHECK_STATUS);
        if (typeof window !== 'undefined') {
            window.addEventListener('online', this.handleBrowserOnline);
        }
    }

    private handleBrowserOnline = (): void => {
        this.reconnectNow();
    };

    reconnectNow(): void {
        if (this.isExplicitDisconnect || !this.url || !this.senderId) return;
        if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
            return;
        }
        this.reconnectAttempts = 0;
        this.stopReconnectTimer();
        this.initSocket();
    }

    private computeReconnectDelayMs(): number {
        const exp = Math.min(this.maxReconnectDelayMs, this.baseReconnectDelayMs * Math.pow(2, this.reconnectAttempts));
        const jitter = Math.round(exp * Math.random() * 0.25);
        return exp + jitter;
    }

    connect(url: string, senderId: string) {
        this.url = url;
        this.senderId = senderId;
        this.isExplicitDisconnect = false;

        if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
            return;
        }

        this.stopReconnectTimer();
        this.initSocket();
    }

    private initSocket() {
        if (this.isExplicitDisconnect) return;
        this.stopReconnectTimer();

        console.log("Connecting to: " + this.url);
        this.ws = new WebSocket(`${this.url}?userId=${this.senderId}`);

        this.ws.onopen = () => {
            if (this.isExplicitDisconnect) {
                this.disconnect();
                return;
            }
            console.log('WS connected');
            this.reconnectAttempts = 0;
            this.sendPing(this.senderId);
            this.startHeartbeat(this.senderId);

            // Broadcast the user's status to other users
            // Read from local storage or default to 'available'
            const storedStatus = localStorage.getItem('user_status') || 'available';
            this.updateStatus(storedStatus);

            this.isConnectedSubject.next(true);
        };

        // Single Incoming Gate: queue frames FIFO so IndexedDB commits before UI dispatch
        this.ws.onmessage = (event) => {
            this.incomingQueue = this.incomingQueue
                .then(() => this.handleIncomingFrame(event.data))
                .catch((err) => {
                    console.error('[IncomingGate] Error handling WS message:', err);
                });
        };

        this.ws.onerror = (error) => {
            console.error('WS error:', error);
        };

        this.ws.onclose = () => {
            this.isConnectedSubject.next(false);
            this.stopHeartbeat();
            this.ws = null;

            if (!this.isExplicitDisconnect) {
                const delay = this.computeReconnectDelayMs();
                this.reconnectAttempts++;
                console.warn(`WS closed, reconnecting in ${delay}ms (attempt ${this.reconnectAttempts})...`);
                this.stopReconnectTimer();
                this.reconnectTimer = setTimeout(() => this.initSocket(), delay);
            } else {
                console.log('WS closed (explicit disconnect). Will not reconnect.');
            }
        };
    }

    // Generic event listener
    private onEvent<T>(eventType: string): Observable<T> {
        return this.messageSubject.pipe(
            filter(e => e.event === eventType),
            map(e => e.payload as T)
        );
    }

    // Send message
    sendMessage(message: Partial<Message>): void {
        this.send(WsEvents.SEND_MESSAGE, message);
    }

    // Send message reaction
    sendMessageReaction(payload: { messageId: string, conversationId: string, userId: number | string, emoji: string }): void {
        this.send(WsEvents.REACT_MESSAGE, payload);
    }

    get isConnected(): boolean {
        return this.ws?.readyState === WebSocket.OPEN;
    }

    // Send message
    getInitUser(): void {
        this.send(WsEvents.INIT_USERLIST, {});
    }

    updateStatus(status: string): void {
        this.send(WsEvents.UPDATE_STATUS, { status });
    }

    checkStatus(userId: string): void {
        this.send(WsEvents.CHECK_STATUS, { userId });
    }

    // Mark as delivered
    markDelivered(id: string, userId: string, conversationId: string): void {
        this.send(WsEvents.MARK_DELIVERED, {
            id,
            conversationId,
            userId,
            deliveredAt: new Date().toISOString()
        });
    }

    // Mark as seen
    markSeen(messageId: string, userId: string, conversationId: string): void {
        this.send(WsEvents.MARK_SEEN, {
            messageId,
            conversationId,
            userId,
            seenAt: new Date().toISOString()
        });
    }

    // Send typing indicator
    sendTyping(conversationId: string, isTyping: boolean): void {
        this.send(WsEvents.TYPING, {
            conversationId,
            isTyping
        });
    }

    // Expose messageSubject for other services (like ServerEventService)
    getMessageSubject() {
        return this.messageSubject;
    }

    // Expose send method for other services
    sendEvent<T>(event: string, payload: T): Promise<void> {
        return this.send(event, payload);
    }

    // Single Outgoing Gate: every message to Go server passes here (IndexedDB-first)
    private async send<T>(event: string, payload: T): Promise<void> {
        const isChatEvent = this.isOutgoingChatEvent(event, payload);
        if (isChatEvent) {
            const msg = payload as unknown as Message;
            msg.transition = 'pending';
            await this.persistOutgoingMessageToIdb(event, msg);
        }

        if (this.ws?.readyState === WebSocket.OPEN) {
            if (isChatEvent) {
                const msg = payload as unknown as Message;
                msg.transition = 'sending';
                await this.updateOutgoingTransitionInIdb(event, msg, 'sending');
            }

            try {
                const wsEvent: WsEvent<T> = { event, payload };
                this.ws.send(JSON.stringify(wsEvent));

                if (isChatEvent) {
                    const msg = payload as unknown as Message;
                    msg.transition = 'sent';
                    await this.updateOutgoingTransitionInIdb(event, msg, 'sent');
                    if (event === WsEvents.SEND_NOTIFICATION) {
                        await this.idb.delete(DbStore.PENDING_MESSAGES, msg.messageId);
                    }
                }
            } catch (err) {
                console.error(`Error sending WS event "${event}":`, err);
                if (isChatEvent) {
                    const msg = payload as unknown as Message;
                    msg.transition = 'failed';
                    await this.updateOutgoingTransitionInIdb(event, msg, 'failed');
                }
            }
        }
    }

    private isOutgoingChatEvent(event: string, payload: unknown): boolean {
        if (event !== WsEvents.SEND_MESSAGE && event !== WsEvents.SEND_NOTIFICATION) {
            return false;
        }
        const candidate = payload as Partial<Message> | null;
        return Boolean(candidate && candidate.messageId && candidate.conversationId);
    }

    private isDirectRecipientOnlyNotification(event: string, msg: Message): boolean {
        return (
            event === WsEvents.SEND_NOTIFICATION &&
            Boolean(msg.recievedId) &&
            msg.recievedId !== this.senderId
        );
    }

    private async resolveIsGroup(conversationId: string): Promise<boolean> {
        const current = this.currentConversation();
        if (current && (current.id === conversationId || current.conversationId === conversationId)) {
            return (
                current.type?.toUpperCase() === 'GROUP' ||
                current.conversationType?.toLowerCase() === 'group'
            );
        }
        try {
            const stored = await this.idb.getById(DbStore.CONVERSATIONS, conversationId);
            return stored?.isGroup ?? false;
        } catch {
            return false;
        }
    }

    private toEpochMillis(value: unknown): number {
        if (!value) return Date.now();
        if (value instanceof Date) return value.getTime();
        const num = Number(value);
        if (!isNaN(num)) return num;
        const parsed = new Date(String(value)).getTime();
        return isNaN(parsed) ? Date.now() : parsed;
    }

    private async persistOutgoingMessageToIdb(event: string, msg: Message): Promise<void> {
        try {
            const existingPending = await this.idb.getById(DbStore.PENDING_MESSAGES, msg.messageId);
            const snapshot: Message = { ...msg, transition: msg.transition || 'pending' };

            await this.idb.upsert(DbStore.PENDING_MESSAGES, {
                messageId: msg.messageId,
                roomId: msg.conversationId,
                event,
                payload: snapshot,
                timestamp: existingPending?.timestamp ?? Date.now(),
                retryCount: existingPending?.retryCount ?? 0,
                nextRetryAt: existingPending?.nextRetryAt,
                lastAttemptAt: existingPending?.lastAttemptAt,
            });

            if (this.isDirectRecipientOnlyNotification(event, msg)) {
                return;
            }

            const isGroup = await this.resolveIsGroup(msg.conversationId);
            const createdAtMs = this.toEpochMillis(msg.createdAt);
            const record: MessageRecord = {
                messageId: msg.messageId,
                conversationId: msg.conversationId,
                type: isGroup ? 'group' : 'direct',
                isGroup,
                senderId: msg.senderId || this.senderId || '',
                createdAt: createdAtMs,
                status: msg.status ?? 0,
                transition: snapshot.transition,
                data: snapshot,
            };
            await this.idb.upsert(DbStore.MESSAGES, record);
            await this.updateConversationLastMessageInIdb(msg, createdAtMs);
        } catch (err) {
            console.error('[OutgoingGate] Failed to persist outgoing message to IndexedDB:', err);
        }
    }

    private async updateConversationLastMessageInIdb(msg: Message, sentAtMs: number): Promise<void> {
        const storedConv = await this.idb.getById(DbStore.CONVERSATIONS, msg.conversationId);
        if (!storedConv) return;

        const updatedLastMsg = {
            messageId: msg.messageId,
            content: msg.content || '',
            senderId: msg.senderId || this.senderId || '',
            senderName: msg.senderName || '',
            sentAt: new Date(sentAtMs),
        };
        await this.idb.update(DbStore.CONVERSATIONS, msg.conversationId, {
            lastMessageAt: sentAtMs,
            data: {
                ...storedConv.data,
                lastMessageAt: new Date(sentAtMs),
                lastMessage: updatedLastMsg,
            },
        });
    }

    private async handleIncomingFrame(rawData: string): Promise<void> {
        const wsEvent = JSON.parse(rawData) as WsEvent;
        if (
            (wsEvent.event === WsEvents.NEW_MESSAGE || wsEvent.event === WsEvents.MESSAGE_SENT) &&
            typeof wsEvent.payload === 'string'
        ) {
            wsEvent.payload = this.decodeBase64JsonIfNeeded(wsEvent.payload);
        }

        await this.persistIncomingEventToIdb(wsEvent);
        this.messageSubject.next(wsEvent);
    }

    private decodeBase64JsonIfNeeded(payload: string): unknown {
        try {
            return JSON.parse(atob(payload));
        } catch {
            return payload;
        }
    }

    private transitionRank(transition?: MessageTransition): number {
        switch (transition) {
            case 'failed': return 0;
            case 'pending': return 1;
            case 'sending': return 2;
            case 'sent': return 3;
            case 'delivered': return 4;
            case 'seen': return 5;
            default: return -1;
        }
    }

    private async persistIncomingEventToIdb(wsEvent: WsEvent): Promise<void> {
        try {
            switch (wsEvent.event) {
                case WsEvents.NEW_MESSAGE:
                case WsEvents.MESSAGE_SENT:
                case WsEvents.SEND_NOTIFICATION:
                    await this.persistIncomingChatMessage(wsEvent.payload);
                    break;
                case WsEvents.INIT_USERLIST:
                    await this.persistIncomingInitUserList(wsEvent.payload);
                    break;
                case WsEvents.DELIVERED:
                    await this.persistIncomingDelivered(wsEvent.payload as MessageDelivered);
                    break;
                case WsEvents.MARK_SEEN:
                    await this.persistIncomingSeen(wsEvent.payload as MessageSeen);
                    break;
                case WsEvents.MESSAGE_REACTED:
                    await this.persistIncomingReaction(wsEvent.payload);
                    break;
                default:
                    break;
            }
        } catch (err) {
            console.error(`[IncomingGate] Failed to persist "${wsEvent.event}" to IndexedDB:`, err);
        }
    }

    private async persistIncomingChatMessage(payload: unknown): Promise<void> {
        const msg = payload as Message | null;
        if (!msg || typeof msg !== 'object') return;
        const messageId = msg.messageId || msg.id;
        if (!messageId || !msg.conversationId) return;

        msg.messageId = messageId;
        const existing = await this.idb.getById(DbStore.MESSAGES, messageId);
        const incomingTransition: MessageTransition =
            msg.transition ||
            (msg.status === 3 ? 'seen' : msg.status === 2 ? 'delivered' : 'sent');

        const effectiveTransition =
            this.transitionRank(existing?.transition) > this.transitionRank(incomingTransition)
                ? existing!.transition!
                : incomingTransition;
        const effectiveStatus = Math.max(existing?.status ?? 0, msg.status ?? 1);
        const createdAtMs = existing?.createdAt ?? this.toEpochMillis(msg.createdAt);

        msg.transition = effectiveTransition;
        msg.status = effectiveStatus;

        const isGroup = existing?.isGroup ?? (await this.resolveIsGroup(msg.conversationId));
        const snapshot: Message = { ...(existing?.data || {}), ...msg, messageId, transition: effectiveTransition, status: effectiveStatus };

        const record: MessageRecord = {
            messageId,
            conversationId: msg.conversationId,
            type: isGroup ? 'group' : 'direct',
            isGroup,
            senderId: msg.senderId || existing?.senderId || '',
            createdAt: createdAtMs,
            status: effectiveStatus,
            transition: effectiveTransition,
            data: snapshot,
        };
        await this.idb.upsert(DbStore.MESSAGES, record);

        if (msg.senderId === this.senderId) {
            await this.idb.delete(DbStore.PENDING_MESSAGES, messageId);
        }
        await this.updateConversationLastMessageInIdb(snapshot, createdAtMs);
    }

    private async persistIncomingInitUserList(message: any): Promise<void> {
        let rawConversations: any[] = [];
        let hasAuthoritativeList = false;
        if (message && Array.isArray(message.conversations)) {
            rawConversations = message.conversations;
            hasAuthoritativeList = true;
        } else if (Array.isArray(message)) {
            rawConversations = message;
            hasAuthoritativeList = true;
        }
        if (!hasAuthoritativeList) return;

        const existingList = await this.idb.getAll(DbStore.CONVERSATIONS);
        const existingMap = new Map<string, ConversationRecord>(existingList.map((c) => [c.id, c]));

        const records: ConversationRecord[] = [];
        const serverConvIds = new Set<string>();
        for (const conv of rawConversations) {
            const convId = conv?.id || conv?.conversationId || '';
            if (!convId) continue;
            serverConvIds.add(convId);

            const existing = existingMap.get(convId);
            const unreadCount =
                conv.unreadCount !== undefined
                    ? Math.max(0, Number(conv.unreadCount) || 0)
                    : (existing?.unreadCount ?? 0);

            const members = conv.participants || conv.members || [];
            const participants: Participant[] = members.map((m: any) => ({
                userId: m.userId || '',
                username: m.email || m.username || '',
                firstName: m.firstName || '',
                lastName: m.lastName || '',
                email: m.email || '',
                avatar: m.avatar || '',
                joinedAt: m.joinedAt ? new Date(this.toEpochMillis(m.joinedAt)) : null,
                role: m.role || 'member',
                status: typeof m.status === 'number' ? GetStatusName(m.status) : (m.status || ''),
                lastSeen: m.lastSeen || 0,
            }));
            const isGroup = (conv.type || '').toUpperCase() === 'GROUP';
            const lastMessageAtMs = conv.lastMessageAt ? this.toEpochMillis(conv.lastMessageAt) : 0;

            const mappedConv: Conversation = {
                id: convId,
                avatar: conv.avatar || '',
                description: conv.description || '',
                lastMessageAt: lastMessageAtMs ? new Date(lastMessageAtMs) : null,
                memberCount: conv.memberCount ?? participants.length,
                title: conv.title || conv.conversationName || '',
                type: isGroup ? 'GROUP' : 'DIRECT',
                searchableMemberInfo: conv.searchableMemberInfo || [],
                participantIds: participants.map((p) => p.userId || '').filter(Boolean),
                participants,
                isNewId: false,
                conversationId: convId,
                conversationType: isGroup ? 'group' : 'direct',
                conversationName: conv.title || conv.conversationName || '',
                conversationAvatar: conv.avatar || '',
                lastMessage: conv.lastMessage || null,
                unreadCount,
            };

            records.push({
                id: convId,
                type: isGroup ? 'group' : 'direct',
                isGroup,
                lastMessageAt: lastMessageAtMs,
                unreadCount,
                data: mappedConv,
            });
        }

        const staleIds = existingList
            .filter((c) => !serverConvIds.has(c.id) && !c.data?.isNewId)
            .map((c) => c.id);
        if (staleIds.length > 0) {
            await this.idb.deleteMany(DbStore.CONVERSATIONS, staleIds);
        }

        if (records.length > 0) {
            await this.idb.insertMany(DbStore.CONVERSATIONS, records);
        }

        await this.idb.upsert(DbStore.SYNC_META, {
            key: 'init_userlist',
            lastSyncedAt: Date.now(),
            data: { conversationCount: records.length },
        });
    }

    private async persistIncomingDelivered(delivered: MessageDelivered): Promise<void> {
        if (!delivered || !delivered.id) return;
        const matched = await this.idb.filter(
            DbStore.MESSAGES,
            (r) => r.data?.id === delivered.id || r.messageId === delivered.id
        );
        for (const existing of matched) {
            const transition: MessageTransition = existing.transition === 'seen' ? 'seen' : 'delivered';
            const status = Math.max(existing.status ?? 0, 2);
            await this.idb.update(DbStore.MESSAGES, existing.messageId, {
                status,
                transition,
                data: { ...existing.data, status, transition },
            });
        }
    }

    private async persistIncomingSeen(seen: MessageSeen): Promise<void> {
        if (!seen || !seen.messageId) return;
        const existing = await this.idb.getById(DbStore.MESSAGES, seen.messageId);
        if (!existing) return;

        const currentSeenIds = existing.data?.seenByUserIds || [];
        const updatedSeenIds =
            seen.userId && !currentSeenIds.includes(seen.userId)
                ? [...currentSeenIds, seen.userId]
                : currentSeenIds;

        await this.idb.update(DbStore.MESSAGES, existing.messageId, {
            status: 3,
            transition: 'seen',
            data: {
                ...existing.data,
                status: 3,
                transition: 'seen',
                seenByUserIds: updatedSeenIds,
            },
        });
    }

    private async persistIncomingReaction(event: any): Promise<void> {
        const payload = event && event.payload ? event.payload : event;
        if (!payload || !payload.messageId) return;

        let target = await this.idb.getById(DbStore.MESSAGES, payload.messageId);
        if (!target) {
            const matches = await this.idb.filter(
                DbStore.MESSAGES,
                (r) => r.data?.id === payload.messageId
            );
            target = matches[0];
        }
        if (!target) return;

        const reactions = payload.reactions || [];
        await this.idb.update(DbStore.MESSAGES, target.messageId, {
            data: { ...target.data, reactions },
        });
    }

    private async updateOutgoingTransitionInIdb(
        event: string,
        msg: Message,
        transition: MessageTransition
    ): Promise<void> {
        try {
            const snapshot: Message = { ...msg, transition };
            const pendingUpdate: { payload: Message; lastAttemptAt?: number; nextRetryAt?: number } = {
                payload: snapshot,
            };
            if (transition === 'sent') {
                const now = Date.now();
                const existing = await this.idb.getById(DbStore.PENDING_MESSAGES, msg.messageId);
                pendingUpdate.lastAttemptAt = now;
                pendingUpdate.nextRetryAt = existing?.nextRetryAt ?? (now + 5000);
            }
            await this.idb.update(DbStore.PENDING_MESSAGES, msg.messageId, pendingUpdate);

            if (!this.isDirectRecipientOnlyNotification(event, msg)) {
                await this.idb.update(DbStore.MESSAGES, msg.messageId, {
                    transition,
                    data: snapshot,
                });
            }
        } catch (err) {
            console.error('[OutgoingGate] Failed to update transition in IndexedDB:', err);
        }
    }

    disconnect(): void {
        this.isExplicitDisconnect = true;
        this.stopHeartbeat();
        this.stopReconnectTimer();
        this.isConnectedSubject.next(false);
        if (this.ws) {
            const socket = this.ws;
            this.ws = null;
            socket.onopen = null;
            socket.onmessage = null;
            socket.onerror = null;
            socket.onclose = null;
            try {
                socket.close();
            } catch (err) {
                console.error('Error closing WebSocket:', err);
            }
        }
    }

    private stopReconnectTimer(): void {
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
    }

    // Heartbeat methods
    private startHeartbeat(userId: string): void {
        this.stopHeartbeat(); // Clear any existing timer
        if (this.isExplicitDisconnect) return;
        console.log('Starting heartbeat with interval:', this.heartbeatInterval, 'ms');

        this.heartbeatTimer = setInterval(() => {
            this.sendPing(userId);
        }, this.heartbeatInterval);
    }

    private stopHeartbeat(): void {
        if (this.heartbeatTimer) {
            console.log('Stopping heartbeat');
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
        }
    }

    private sendPing(userId: string): void {
        if (this.isExplicitDisconnect || this.ws?.readyState !== WebSocket.OPEN) {
            this.stopHeartbeat();
            return;
        }
        console.log('Sending heartbeat ping');
        this.send(WsEvents.HEARTBEAT, { userId });
    }
}


// Event type constants (matching Go backend)
export const WsEvents = {
    // Client -> Server
    SEND_MESSAGE: 'send_message',
    SEND_NOTIFICATION: 'send_notification',
    MARK_DELIVERED: 'mark_delivered',
    MARK_SEEN: 'mark_seen',
    TYPING: 'typing',
    AUDIO_CALL_REQUEST: 'audio_call_request',
    REACT_MESSAGE: 'react_message',
    HEARTBEAT: 'heartbeat', // Client sends ping for heartbeat
    INIT_USERLIST: 'init_userlist',
    UPDATE_STATUS: 'update_status',
    CHECK_STATUS: 'check_status',

    // Server -> Client
    NEW_MESSAGE: 'new_message',
    MESSAGE_SENT: 'message_sent',
    MESSAGE_REACTED: 'message_reacted',
    DELIVERED: 'delivered',
    SEEN: 'mark_seen',
    USER_TYPING: 'user_typing',
    USER_STATUS: 'user_status',
    ERROR: 'error',
    PONG: 'pong' // Server responds with pong
} as const;