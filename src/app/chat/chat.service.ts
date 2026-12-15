import { Injectable, Injector, inject, signal } from '@angular/core';
import { Subject, Subscription, distinctUntilChanged, filter, take } from 'rxjs';
import {
    Conversation,
    ConversationSettings,
    ErrorPayload,
    GroupPermissionsConfig,
    GroupPolicyConfig,
    Message,
    MessageDelivered,
    MessageSeen,
    Participant,
    TypingIndicator,
    UpdateChatDetailRequest,
} from '../models/chat.model';
import { SearchResult } from '../models/search.model';
import { HttpService } from '../providers/services/http.service';
import { ConfeetSocketService, WsEvents } from '../providers/socket/confeet-socket.service';
import { GetStatusName, ResponseModel, SessionUser } from '../models/model';
import { LocalService } from '../providers/storage/local.service';
import { ChatDbService } from '../providers/storage/chat-db.service';
import { DbStore, IndexedDbService } from '../providers/storage/indexed-db.service';
import { NotificationService } from '../notifications/services/notification.service';

@Injectable({
    providedIn: 'root'
})
export class ChatService {
    public openChat$ = new Subject<any>();
    public openCreateGroupModal$ = new Subject<void>();

    public triggerCreateGroup(): void {
        this.openCreateGroupModal$.next();
    }

    // Signals for State Management
    public meetingRooms = signal<Conversation[]>([]);
    public messages = signal<Message[]>([]);
    public searchResults = signal<SearchResult[]>([]);
    public isLoading = signal<boolean>(false);
    public isMessagesLoading = signal<boolean>(false);
    public scrollAtBottom = signal<boolean>(false);
    public snackBarState = signal<boolean>(false);
    public snackbarMessageId = signal<string | null>(null);
    public snackbarConversationId = signal<string | null>(null);

    public toggleMessageSnackBar(flag: boolean) {
        this.snackBarState.set(flag);
    }

    public setSnackBarState(flag: boolean, messageId?: string, conversationId?: string) {
        this.snackBarState.set(flag);
        if (flag) {
            this.snackbarMessageId.set(messageId || null);
            this.snackbarConversationId.set(conversationId || null);
        } else {
            this.snackbarMessageId.set(null);
            this.snackbarConversationId.set(null);
        }
    }

    private _isChatActive = signal<boolean>(false);
    readonly isChatActive = this._isChatActive.asReadonly();
    private currentUserId: string = "";

    private socketSubscriptions = new Subscription();
    private initUserListSub: Subscription | null = null;
    private roomsSyncGeneration = 0;
    private latestServerSyncGeneration = 0;
    private processedMessageIds = new Set<string>();
    private readonly idb = inject(IndexedDbService);
    private isFlushingPending = false;
    private readonly retryPollIntervalMs = 5000;
    private readonly baseRetryDelayMs = 5000;
    private readonly maxRetryDelayMs = 5 * 60 * 1000; // 5 minutes

    constructor(private http: HttpService,
        private ws: ConfeetSocketService,
        private local: LocalService,
        private chatDb: ChatDbService,
        private notificationService: NotificationService
    ) {
        const user = this.local.getUser();
        if (user) {
            this.currentUserId = user.userId;
        }
        this.startAutoRetryLoop();
    }

    private startAutoRetryLoop(): void {
        // Flush queued/unacknowledged messages immediately whenever WebSocket connects or reconnects
        this.ws.isConnected$.pipe(
            distinctUntilChanged(),
            filter(isConnected => isConnected)
        ).subscribe(() => {
            this.flushPendingMessages(true);
        });

        // Lightweight periodic check for exponential backoff retries
        setInterval(() => {
            this.flushPendingMessages(false);
        }, this.retryPollIntervalMs);
    }

    private computeNextRetryDelayMs(attemptCount: number): number {
        const exp = Math.min(this.maxRetryDelayMs, this.baseRetryDelayMs * Math.pow(2, Math.max(0, attemptCount - 1)));
        const jitter = Math.round(exp * Math.random() * 0.2);
        return exp + jitter;
    }

    async flushPendingMessages(isReconnect: boolean = false): Promise<void> {
        if (this.isFlushingPending) return;
        const userId = this.currentUserId || this.local.getUser()?.userId || '';
        if (!userId || !this.ws.isConnected) return;
        if (!this.currentUserId) {
            this.currentUserId = userId;
        }

        this.isFlushingPending = true;
        try {
            const pending = await this.chatDb.getAllPendingMessages();
            if (!pending || pending.length === 0) return;

            // Preserve chronological FIFO order
            const ordered = [...pending].sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
            const now = Date.now();
            const FIFTEEN_DAYS_MS = 15 * 24 * 60 * 60 * 1000;

            for (const msg of ordered) {
                if (!this.ws.isConnected) break;

                if (now - msg.timestamp > FIFTEEN_DAYS_MS) {
                    console.warn(`Message ${msg.messageId} expired after 15 days of retries.`);
                    await this.chatDb.removePendingMessage(msg.messageId);
                    await this.idb.update(DbStore.MESSAGES, msg.messageId, { transition: 'failed' });
                    continue;
                }

                const isDue = isReconnect
                    ? !msg.lastAttemptAt || (now - msg.lastAttemptAt >= 1500)
                    : (msg.nextRetryAt ?? 0) <= now;

                if (!isDue) continue;

                await this.ws.sendEvent(msg.event || WsEvents.SEND_MESSAGE, msg.payload);
                const delayMs = this.computeNextRetryDelayMs((msg.retryCount || 0) + 1);
                await this.chatDb.recordRetryAttempt(msg.messageId, Date.now() + delayMs);
            }
        } catch (err) {
            console.error('Error flushing pending messages:', err);
        } finally {
            this.isFlushingPending = false;
        }
    }

    setIsChatStatus(isActive: boolean, requestFrom: string = 'Auto') {
        console.log('[IsChatStatus changed from: ' + requestFrom + '] ------------------------: ', isActive);
        this._isChatActive.set(isActive);
    }

    // Two-step userlist sync:
    // 1. Render cached conversations immediately from IndexedDB.
    // 2. Request `init_userlist` over WebSocket in the background and update the UI.
    async getMeetingRooms(): Promise<void> {
        const syncGen = ++this.roomsSyncGeneration;
        if (this.meetingRooms().length === 0) {
            this.isLoading.set(true);
        }

        // Step 2: Queue background WebSocket sync once connected
        this.initUserListSub?.unsubscribe();
        this.initUserListSub = this.ws.isConnected$.pipe(
            filter(isConnected => isConnected),
            take(1)
        ).subscribe(() => {
            this.ws.getInitUser();
        });

        // Step 1: Hydrate immediately from IndexedDB
        await this.hydrateMeetingRoomsFromIdb(syncGen);
    }

    private mergeUnsavedDrafts(rooms: Conversation[]): Conversation[] {
        const unsavedDrafts = this.meetingRooms().filter(r => r && r.isNewId);
        if (unsavedDrafts.length === 0) {
            return rooms;
        }
        return this.deduplicateRooms([...unsavedDrafts, ...rooms]);
    }

    buildDraftGroupConversation(
        title: string,
        members: SearchResult[],
        user: SessionUser,
        userStatus: string = 'available',
        description: string = '',
        options?: {
            avatar?: string;
            organizationId?: number | null;
            departmentName?: string;
            visibility?: 'ORGANIZATION' | 'PRIVATE' | 'PUBLIC';
            memberRoles?: Record<string, string>;
            settings?: ConversationSettings;
            permissions?: GroupPermissionsConfig;
            policy?: GroupPolicyConfig;
        }
    ): Conversation {
        const currentParticipant: Participant = {
            userId: user.userId,
            username: user.email || '',
            firstName: user.firstName,
            lastName: user.lastName,
            email: user.email,
            avatar: '',
            joinedAt: new Date(),
            role: 'ADMIN',
            status: userStatus
        };

        const memberParticipants: Participant[] = [
            ...(members || [])
                .map(m => m.user)
                .filter((u): u is NonNullable<SearchResult['user']> => Boolean(u))
                .map(u => {
                    const memberId = u.id || u.userId;
                    const assignedRole = options?.memberRoles?.[memberId] || 'MEMBER';
                    return {
                        userId: memberId,
                        username: u.username || u.email || '',
                        firstName: u.firstName || '',
                        lastName: u.lastName || '',
                        email: u.email || '',
                        avatar: u.avatar || '',
                        joinedAt: new Date(),
                        role: assignedRole,
                        status: (u.status || 'offline').toLowerCase()
                    };
                }),
            currentParticipant
        ].filter((p, idx, arr) =>
            Boolean(p.userId) && arr.findIndex(x => x.userId === p.userId) === idx
        );

        const participantIds = memberParticipants.map(p => p.userId || '').filter(Boolean);
        const resolvedTitle = title.trim() || 'Group';
        const resolvedAvatar = options?.avatar || '';

        return {
            id: null as any,
            avatar: resolvedAvatar,
            description,
            lastMessageAt: null,
            memberCount: memberParticipants.length,
            title: resolvedTitle,
            type: 'GROUP',
            searchableMemberInfo: [],
            participantIds,
            participants: memberParticipants,
            isNewId: true,
            organizationId: options?.organizationId ?? user.organizationId ?? null,
            departmentName: options?.departmentName || '',
            visibility: options?.visibility || options?.policy?.defaultMeetingVisibility || 'ORGANIZATION',
            settings: options?.settings,
            permissions: options?.permissions,
            policy: options?.policy,
            conversationId: null,
            conversationType: 'group',
            conversationName: resolvedTitle,
            conversationAvatar: resolvedAvatar,
            lastMessage: null,
            unreadCount: 0
        };
    }

    private async hydrateMeetingRoomsFromIdb(syncGen: number): Promise<void> {
        try {
            const stored = await this.idb.getAll(DbStore.CONVERSATIONS, {
                orderBy: 'lastMessageAt',
                descending: true,
            });

            // Never let a slower IndexedDB read overwrite fresher WebSocket data
            if (this.latestServerSyncGeneration >= syncGen) {
                return;
            }

            if (stored.length > 0) {
                const cachedRooms = this.deduplicateRooms(
                    stored.map(record => this.normalizeConversationDates(record.data))
                );
                this.meetingRooms.set(this.mergeUnsavedDrafts(cachedRooms));
                void this.notificationService.hydrateFromIdb();
            }
        } catch (err) {
            console.error('[ChatService] Failed to hydrate conversations from IndexedDB:', err);
        } finally {
            if (this.meetingRooms().length > 0 || !this.ws.isConnected) {
                this.isLoading.set(false);
            }
        }
    }

    async removeConversationFromCache(conversationId: string): Promise<void> {
        if (!conversationId) return;
        try {
            await Promise.all([
                this.idb.delete(DbStore.CONVERSATIONS, conversationId),
                this.idb.deleteWhere(DbStore.MESSAGES, { conversationId }),
                this.idb.deleteWhere(DbStore.NOTIFICATIONS, { conversationId }),
            ]);
            this.notificationService.markConversationRead(conversationId);
        } catch (err) {
            console.error('[ChatService] Failed to remove deleted conversation from IndexedDB:', err);
        }
    }

    async getPresignedUrl(payload: { fileName: string, contentType: string, conversationId: string }): Promise<any> {
        return this.http.post('storage/presigned-url', payload);
    }

    async startMultipartUpload(payload: { fileName: string, contentType: string, conversationId: string }): Promise<any> {
        return this.http.post('storage/multipart/start', payload);
    }

    updateUserStatus(userId: string, status: string, lastSeen?: number): void {
        this.searchResults.update(results => {
            return results.map(res => {
                if (res.user && (res.user.userId === userId || res.user.id === userId)) {
                    return { ...res, user: { ...res.user, status } };
                }
                if (res.group) {
                    const parts = res.group.participants?.map(p => p.userId === userId ? { ...p, status: status, ...(lastSeen !== undefined ? { lastSeen } : {}) } : p) || [];
                    return { ...res, group: { ...res.group, participants: parts } };
                }
                return res;
            });
        });

        this.meetingRooms.update(rooms => {
            return rooms.map(room => {
                const parts = room.participants?.map(p => p.userId === userId ? { ...p, status: status, ...(lastSeen !== undefined ? { lastSeen } : {}) } : p) || [];
                return { ...room, participants: parts as any };
            });
        });

        const currentConv = this.ws.currentConversation();
        if (currentConv && currentConv.participants) {
            const hasUser = currentConv.participants.some(p => p.userId === userId);
            if (hasUser) {
                const updatedParticipants = currentConv.participants.map(p =>
                    p.userId === userId
                        ? { ...p, status: status, ...(lastSeen !== undefined ? { lastSeen } : {}) }
                        : p
                );
                this.ws.currentConversation.set({
                    ...currentConv,
                    participants: updatedParticipants
                });
            }
        }
    }

    async getMultipartPreSignedUrl(payload: { fileKey: string, uploadId: string, partNumber: number }): Promise<any> {
        return this.http.post('storage/multipart/url', payload);
    }

    async completeMultipartUpload(payload: { fileKey: string, uploadId: string, parts: { partNumber: number, eTag: string }[] }): Promise<any> {
        return this.http.post('storage/multipart/complete', payload);
    }

    async deleteFile(fileKey: string): Promise<any> {
        return this.http.delete(`storage/delete?fileKey=${encodeURIComponent(fileKey)}`);
    }

    async deleteChat(chatId: string, permanent: boolean = true): Promise<ResponseModel> {
        return this.http.delete(`chat/delete-chat/${chatId}?permanent=${permanent}`);
    }

    async updateChatDetail(chatId: string, request: UpdateChatDetailRequest): Promise<ResponseModel> {
        return this.http.put(`chat/update-chat-detail/${chatId}`, request);
    }

    async searchUsers(term: string): Promise<void> {
        if (!term) {
            this.searchResults.set([]);
            return;
        }
        this.isLoading.set(true);
        const res = await this.http.get(`search/typeahead?q=${term}&fs=y`);
        if (res.isSuccess) {
            this.filterSearchResults(res.responseBody['results']);
        }
        this.isLoading.set(false);
    }

    filterSearchResults(results: any): SearchResult[] {
        this.searchResults.set([]);
        if (!results || (!results['users'] && !results['conversations'])) return this.searchResults();

        if (results['users']) {
            this.searchResults.set((results['users'] as any[]).map(user => ({
                user: {
                    id: user.id || user.userId || '',
                    userId: user.userId || user.id || '',
                    username: user.username || user.email || '',
                    firstName: user.firstName || '',
                    lastName: user.lastName || '',
                    email: user.email || '',
                    avatar: user.avatar || user.avatarUrl || '',
                    status: (user.status || 'offline').toLowerCase(),
                    createdAt: user.createdAt,
                    updatedAt: user.updatedAt
                },
                group: null
            })));
        }

        if (results['conversations']) {
            let conversations: SearchResult[] = (results['conversations'] as Conversation[]).map(conversation => ({
                user: null,
                group: conversation
            }));

            this.searchResults.update((current) => [...current, ...conversations]);
        }

        return this.searchResults();
    }

    private sortRoomsByLastMessage(rooms: Conversation[]): Conversation[] {
        return [...rooms].sort((a, b) => {
            const timeA = this.toEpochMillis(a.lastMessageAt) || Date.now();
            const timeB = this.toEpochMillis(b.lastMessageAt);
            return timeB - timeA;
        });
    }

    private isGroupMessage(rawMsg: any, currentConv: Conversation | null): boolean {
        if (currentConv && (currentConv.id === rawMsg?.conversationId || currentConv.conversationId === rawMsg?.conversationId)) {
            return (
                currentConv.type?.toUpperCase() === 'GROUP' ||
                currentConv.conversationType?.toLowerCase() === 'group'
            );
        }

        if (typeof rawMsg?.isGroup === 'boolean') {
            return rawMsg.isGroup;
        }

        const explicitConvType = String(
            rawMsg?.conversationType || rawMsg?.chatType || rawMsg?.roomType || ''
        ).trim().toLowerCase();
        if (explicitConvType === 'group') return true;
        if (explicitConvType === 'direct' || explicitConvType === 'one_to_one' || explicitConvType === 'dm') {
            return false;
        }

        if (Array.isArray(rawMsg?.participants) && rawMsg.participants.length > 2) return true;
        if (Number(rawMsg?.memberCount) > 2) return true;
        if (Boolean(rawMsg?.groupName || rawMsg?.conversationName || rawMsg?.title) && !rawMsg?.recievedId) {
            return true;
        }

        return false;
    }

    private buildConversationFromMessage(message: Message): Conversation {
        const rawMsg = message as any;
        const convId = message.conversationId;
        const currentConv = this.ws.currentConversation();
        const isGroup = this.isGroupMessage(rawMsg, currentConv);
        const msgDate = message.createdAt ? new Date(message.createdAt) : new Date();
        const validDate = isNaN(msgDate.getTime()) ? new Date() : msgDate;

        const mappedParticipants: Participant[] = Array.isArray(rawMsg.participants) && rawMsg.participants.length > 0
            ? rawMsg.participants.map((m: any) => ({
                userId: m.userId || m.id || '',
                username: m.email || m.username || '',
                firstName: m.firstName || '',
                lastName: m.lastName || '',
                email: m.email || '',
                avatar: m.avatar || m.avatarUrl || '',
                joinedAt: this.toDateOrNull(m.joinedAt),
                role: m.role || 'member',
                status: typeof m.status === 'number' ? GetStatusName(m.status) : (m.status || 'online'),
                lastSeen: m.lastSeen || 0
            }))
            : [];

        let participants: Participant[] = mappedParticipants;
        let peerFirstName = '';
        let peerLastName = '';
        let peerAvatar = '';

        if (!isGroup && participants.length === 0) {
            const isIncoming = message.senderId !== this.currentUserId;
            const peerId = isIncoming
                ? (message.senderId || '')
                : (rawMsg.recievedId || rawMsg.recipientId || '');
            const rawPeerName = String(
                isIncoming
                    ? (rawMsg.senderName || `${rawMsg.senderFirstName || ''} ${rawMsg.senderLastName || ''}` || '')
                    : (rawMsg.recipientName || rawMsg.conversationName || rawMsg.title || '')
            ).trim();

            const nameParts = rawPeerName ? rawPeerName.split(/\s+/) : [];
            peerFirstName = rawMsg.senderFirstName && isIncoming
                ? String(rawMsg.senderFirstName).trim()
                : (nameParts[0] || 'User');
            peerLastName = rawMsg.senderLastName && isIncoming
                ? String(rawMsg.senderLastName).trim()
                : (nameParts.length > 1 ? nameParts.slice(1).join(' ') : '');
            peerAvatar = isIncoming
                ? (rawMsg.senderAvatar || rawMsg.avatar || '')
                : (rawMsg.recipientAvatar || rawMsg.conversationAvatar || '');

            if (peerId) {
                participants.push({
                    userId: peerId,
                    username: rawMsg.senderEmail || rawMsg.senderUsername || '',
                    firstName: peerFirstName,
                    lastName: peerLastName,
                    email: rawMsg.senderEmail || '',
                    avatar: peerAvatar,
                    joinedAt: validDate,
                    role: 'member',
                    status: 'online',
                    lastSeen: 0
                });
            }

            const currentUser = this.local.getUser();
            const myId = this.currentUserId || currentUser?.userId || '';
            if (myId && myId !== peerId) {
                participants.push({
                    userId: myId,
                    username: currentUser?.email || '',
                    firstName: currentUser?.firstName || '',
                    lastName: currentUser?.lastName || '',
                    email: currentUser?.email || '',
                    avatar: '',
                    joinedAt: validDate,
                    role: 'member',
                    status: 'online',
                    lastSeen: 0
                });
            }
        } else if (isGroup && participants.length === 0 && message.senderId) {
            const rawSenderName = String(rawMsg.senderName || '').trim();
            const senderParts = rawSenderName ? rawSenderName.split(/\s+/) : [];
            participants.push({
                userId: message.senderId,
                username: rawMsg.senderEmail || '',
                firstName: senderParts[0] || 'Member',
                lastName: senderParts.length > 1 ? senderParts.slice(1).join(' ') : '',
                email: rawMsg.senderEmail || '',
                avatar: rawMsg.senderAvatar || '',
                joinedAt: validDate,
                role: 'member',
                status: 'online',
                lastSeen: 0
            });
        }

        const directTitle = `${peerFirstName} ${peerLastName}`.trim() || rawMsg.title || rawMsg.conversationName || 'Direct Chat';
        const groupTitle = rawMsg.title || rawMsg.conversationName || rawMsg.groupName || (rawMsg.senderName ? `${rawMsg.senderName} Group` : 'Group Chat');
        const resolvedTitle = isGroup ? groupTitle : directTitle;
        const resolvedAvatar = isGroup
            ? (rawMsg.conversationAvatar || rawMsg.groupAvatar || rawMsg.avatar || '')
            : (peerAvatar || rawMsg.conversationAvatar || '');

        const lastMessage = {
            messageId: message.messageId || message.id || '',
            content: message.content || '',
            senderId: message.senderId || '',
            senderName: rawMsg.senderName || '',
            sentAt: validDate
        };

        return {
            id: convId,
            avatar: resolvedAvatar,
            description: rawMsg.description || '',
            lastMessageAt: validDate,
            memberCount: rawMsg.memberCount ?? Math.max(participants.length, isGroup ? 2 : participants.length),
            title: resolvedTitle,
            type: isGroup ? 'GROUP' : 'DIRECT',
            searchableMemberInfo: [],
            participantIds: participants.map(p => p.userId || '').filter(Boolean),
            participants,
            isNewId: false,
            conversationId: convId,
            conversationType: isGroup ? 'group' : 'direct',
            conversationName: resolvedTitle,
            conversationAvatar: resolvedAvatar,
            lastMessage,
            unreadCount: this.notificationService.unreadCounts().get(convId) ?? 0
        };
    }

    private ensureConversationInMeetingRooms(message: Message): Conversation | null {
        const convId = message?.conversationId?.trim();
        if (!convId) return null;

        const existing = this.meetingRooms().find(
            x => x.id === convId || x.conversationId === convId
        );
        if (existing) {
            return existing;
        }

        const newConversation = this.buildConversationFromMessage(message);
        const updatedRooms = this.sortRoomsByLastMessage(
            this.deduplicateRooms([newConversation, ...this.meetingRooms()])
        );
        this.meetingRooms.set(updatedRooms);

        const isGroup = newConversation.type?.toUpperCase() === 'GROUP';
        const lastMessageAtMs = this.toEpochMillis(newConversation.lastMessageAt) || Date.now();
        void this.idb.upsert(DbStore.CONVERSATIONS, {
            id: convId,
            type: isGroup ? 'group' : 'direct',
            isGroup,
            lastMessageAt: lastMessageAtMs,
            unreadCount: this.notificationService.unreadCounts().get(convId) ?? 0,
            data: newConversation,
        }).catch(err => console.error('[ChatService] Failed to cache newly discovered conversation:', err));

        return newConversation;
    }

    updateConversationLastMessage(message: any): void {
        const convId = message?.conversationId;
        if (!convId) return;

        let conversation = this.meetingRooms().find(x => x.id === convId || x.conversationId === convId);
        if (!conversation) {
            conversation = this.ensureConversationInMeetingRooms(message as Message) ?? undefined;
            if (!conversation) return;
        }

        const sentAt = message.createdAt ? new Date(message.createdAt) : new Date();
        const currentRooms = this.meetingRooms();
        const updatedRooms = currentRooms.map(x => (x.id === conversation!.id || x.conversationId === convId) ? {
            ...x,
            lastMessageAt: sentAt,
            lastMessage: {
                messageId: message.messageId,
                content: message.content,
                senderId: message.senderId,
                senderName: message.senderName || '',
                sentAt
            }
        } : x);

        this.meetingRooms.set(this.sortRoomsByLastMessage(updatedRooms));
    }

    async getMessages(conversationId: string, recipientId: string, page: number, limit: number, append: boolean = false): Promise<void> {
        if (page === 1 || !append) {
            this.isMessagesLoading.set(true);
        }
        try {
            // isLoading not set here to avoid flickering entire chat on pagination
            const res = await this.http.get(`messages/get?id=${conversationId ?? ''}&recipientId=${recipientId}&page=${page}&limit=${limit}`);          
            if (res.isSuccess && res.responseBody) {
                var searchedMessage = res.responseBody as SearchedMessage;
                let effectiveConversationId = conversationId;

                const newConvId = searchedMessage.newConversationId?.trim();
                if (searchedMessage.isNewConversation && newConvId) {
                    effectiveConversationId = newConvId;
                    const conv = this.ws.currentConversation();
                    if (conv && (conv.id !== newConvId || conv.conversationId !== newConvId)) {
                        this.ws.currentConversation.set({
                            ...conv,
                            id: newConvId,
                            conversationId: newConvId,
                            isNewId: searchedMessage.isNewConversation
                        });
                        this.ws.currentConversationId.set(newConvId);
                        this.notificationService.setActiveConversation(newConvId);
                        this.meetingRooms.update(rooms =>
                            rooms.map(r => (r === conv || (r.id === conv.id && r.conversationId === conv.conversationId))
                                ? { ...r, id: newConvId, conversationId: newConvId }
                                : r)
                        );
                    }
                }

                if (searchedMessage.searchResult && searchedMessage.searchResult.messages) {
                    var messages = res.responseBody.searchResult.messages;
                    for (let i = 0; i < messages.length; i++) {
                        messages[i].isMentioned = this.isMentioned(messages[i]);
                        messages[i].status = messages[i].status || 1;
                    }

                    // Get local pending messages for this conversation
                    const allPending = await this.chatDb.getAllPendingMessages();
                    const conversationPending = allPending
                        .filter(p => p.roomId === effectiveConversationId)
                        .map(p => p.payload)
                        .sort((a: any, b: any) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

                    messages.reverse();

                    if (append) {
                        if (page > 1) {
                            this.messages.update(current => [...messages, ...current]);
                        } else {
                            this.messages.set([...messages, ...conversationPending]);
                        }
                    } else {
                        this.messages.set([...messages, ...conversationPending]);
                    }
                }                
            }
        } finally {
            if (page === 1 || !append) {
                this.isMessagesLoading.set(false);
            }
        }
    }

    private isMentioned(msg: any): boolean {
        if (!msg || !msg.content || msg.senderId === this.currentUserId) return false;
        if (msg.mentions && Array.isArray(msg.mentions) && msg.mentions.length > 0) {
            if (msg.mentions.some((m: any) => m === this.currentUserId || m.userId === this.currentUserId)) {
                return true;
            }
        }
        // if (this.user && this.user.firstName && msg.content.toLowerCase().includes(this.user.firstName.toLowerCase())) {
        //   return true;
        // }
        return false;
    }

    async createConversation(userId: string, conversation: Conversation): Promise<ResponseModel> {
        const res = await this.http.post(`conversations/create-conversation`, conversation);
        // If successful, we might want to refresh meeting rooms or add this one
        if (res.isSuccess) {
            this.getMeetingRooms();
        }
        return res; // Keep return for Component to know ID of new chat
    }

    async createGroupConversation(userId: string, createGroupRequest: any): Promise<ResponseModel> {
        const res = await this.http.post(`conversations/build-group/${userId}`, createGroupRequest);
        // If successful, we might want to refresh meeting rooms or add this one
        if (res.isSuccess) {
            this.getMeetingRooms();
        }
        return res; // Keep return for Component to know ID of new chat
    }

    async addMembersToGroup(conversationId: string, addedBy: string, userIds: string[]) {
        try {
            const url = `conversations/add-members/${conversationId}?addedBy=${addedBy}`;
            const res: any = await this.http.post(url, userIds);
            return res;
        } catch (error) {
            console.error('Error adding members:', error);
            throw error;
        }
    }

    // Helper Methods
    getConversationName(conversation: Conversation, currentUserId: string): string {
        if (!conversation) return 'Unknown';
        if (conversation.type?.toLowerCase() === 'group') {
            return conversation.title || 'Group';
        } else {
            let participants = (conversation.participants || []).filter((x) => x && x.userId != currentUserId);
            if (participants.length == 0) return conversation.title || 'Unknown';

            if (participants.length == 1) {
                const name = ((participants[0].firstName || '') + ' ' + (participants[0].lastName || '')).trim();
                return name || conversation.title || 'Unknown';
            } else if (participants.length > 2) {
                return (participants[0].firstName || '') + ' and ' + (participants[1].firstName || '');
            } else {
                return (participants[0].firstName || '') + ', ' + (participants[1].firstName || '') + ' +' + `${participants.length - 2}`;
            }
        }
    }

    getCurrentInitiaLetter(conversation: Conversation, currentUserId: string): string {
        if (!conversation) return '';
        if (conversation.type?.toLowerCase() === 'group') {
            return this.getUserInitiaLetter(conversation.title || 'GRP', '');
        }

        let participants = (conversation.participants || []).filter((x) => x && x.userId != currentUserId);
        if (participants.length == 0) return this.getUserInitiaLetter(conversation.title || '', '');

        if (participants.length == 1) {
            return this.getUserInitiaLetter(participants[0].firstName || '', participants[0].lastName || '');
        } else {
            return this.getUserInitiaLetter(conversation.title || 'GRP', '');
        }
    }

    getUserInitiaLetter(fname: string, lname: string): string {
        var name = fname + ' ' + (lname != null && lname != '' ? lname : '');
        if (!name) return '';

        const words = name.split(' ').slice(0, 2);
        const initials = words
            .map((x) => {
                if (x.length > 0) {
                    return x.charAt(0).toUpperCase();
                }
                return '';
            })
            .join('');

        return initials;
    }

    getColorFromName(fname: string, lname: string): string {
        var name = fname + ' ' + (lname != null && lname != '' ? lname : '');
        // Predefined color palette (Google Meet style soft colors)
        const colors = [
            '#f28b829f',
            '#FDD663',
            '#81C995',
            '#AECBFA',
            '#D7AEFB',
            '#FFB300',
            '#34A853',
            '#4285F4',
            '#FBBC05',
            '#ff8075ff',
            '#9AA0A6',
            '#F6C7B6',
        ];

        // Create hash from name
        let hash = 0;
        for (let i = 0; i < name.length; i++) {
            hash = name.charCodeAt(i) + ((hash << 5) - hash);
        }

        // Pick color based on hash
        const index = Math.abs(hash) % colors.length;
        return colors[index];
    }

    async userAutocompleteSerach(term: string): Promise<SearchResult[]> {
        if (!term) {
            this.searchResults.set([]);
            return [];
        }
        this.isLoading.set(true);
        const res = await this.http.get(`user/search?term=${term}&pageNumber=1&pageSize=30`);
        let results: SearchResult[] = [];
        if (res.isSuccess && res.responseBody && res.responseBody.data) {
            results = (res.responseBody.data as any[]).map(user => ({
                user: {
                    id: user.id || user.userId || '',
                    userId: user.userId || user.id || '',
                    username: user.username || user.email || '',
                    email: user.email || '',
                    firstName: user.firstName || '',
                    lastName: user.lastName || '',
                    avatar: user.avatar || user.avatarUrl || '',
                    status: (user.status || 'offline').toLowerCase(),
                    createdAt: user.createdAt,
                    updatedAt: user.updatedAt
                },
                group: null
            }));
            this.searchResults.set(results);
        } else {
            this.searchResults.set([]);
        }
        this.isLoading.set(false);
        return results;
    }

    sendMarkedSeen(messageId: string, conversationId: string) {
        this.ws.markSeen(messageId, this.currentUserId, conversationId);
        this.snackbarMessageId.set(null);
        this.snackbarConversationId.set(null);
    }

    clearSessionData(): void {
        this.messages.set([]);
        this.meetingRooms.set([]);
        this.searchResults.set([]);
    }

    // ==========================================
    // Socket Event Handling
    // ==========================================

    /**
     * Register all WebSocket event subscriptions
     */
    handleSocketEvents(): void {
        // New message received
        this.socketSubscriptions.add(
            this.ws.incomingMessage$.subscribe(message => {
                this.handleNewMessage(message);
            })
        );

        // Init user list received
        this.socketSubscriptions.add(
            this.ws.initUserList$.subscribe(message => {
                console.log("initUserList", message);
                this.handleInitUserList(message);
            })
        );

        // Message sent confirmation
        this.socketSubscriptions.add(
            this.ws.outgoingMessage$.subscribe(message => {
                this.handleMessageSent(message);
            })
        );

        // Delivery receipt
        this.socketSubscriptions.add(
            this.ws.delivered$.subscribe(delivered => {
                this.handleDelivered(delivered);
            })
        );

        // Read receipt
        this.socketSubscriptions.add(
            this.ws.seen$.subscribe(seen => {
                this.handleSeen(seen);
            })
        );

        // Message reactions
        this.socketSubscriptions.add(
            this.ws.messageReacted$.subscribe(event => {
                this.handleMessageReacted(event);
            })
        );

        // Typing indicator
        this.socketSubscriptions.add(
            this.ws.userTyping$.subscribe(typing => {
                this.handleTyping(typing);
            })
        );

        // Error handling
        this.socketSubscriptions.add(
            this.ws.error$.subscribe(error => {
                this.handleError(error);
            })
        );
    }

    /**
     * Add a new message to the active conversation's message list
     */
    private updateMessageState(message: Message): boolean {
        if (message.senderId === this.currentUserId) {
            if (this.notificationService.activeConversationId() === message.conversationId) {
                this.messages.update(msgs =>
                    msgs.map(x => x.messageId === message.messageId
                        ? {
                            ...x,
                            status: message.status || 1,
                            id: message.id,
                            transition: message.transition || (x.transition === 'delivered' || x.transition === 'seen' ? x.transition : 'sent')
                        }
                        : x)
                );
            }
            // Remove from IndexedDB once acknowledged by the server
            if (message.messageId) {
                this.chatDb.removePendingMessage(message.messageId);
            }
            return true;
        } else {
            if (this.notificationService.activeConversationId() === message.conversationId) {
                this.messages.update(msgs => [...msgs, message]);
            }
            return false;
        }
    }

    private toEpochMillis(value: any): number {
        if (!value) return 0;
        const num = Number(value);
        if (!isNaN(num)) return num;
        const ts = new Date(value).getTime();
        return isNaN(ts) ? 0 : ts;
    }

    private toDateOrNull(value: any): Date | null {
        if (!value) return null;
        const num = Number(value);
        const date = !isNaN(num) ? new Date(num) : new Date(value);
        return isNaN(date.getTime()) ? null : date;
    }

    private normalizeConversationDates(conv: Conversation): Conversation {
        const participants = (conv.participants || []).map(p => ({
            ...p,
            joinedAt: p.joinedAt ? this.toDateOrNull(p.joinedAt) : null,
        }));
        const lastMessage = conv.lastMessage
            ? {
                ...conv.lastMessage,
                sentAt: this.toDateOrNull(conv.lastMessage.sentAt) || conv.lastMessage.sentAt,
            }
            : null;
        return {
            ...conv,
            lastMessageAt: this.toDateOrNull(conv.lastMessageAt),
            participants,
            lastMessage,
        };
    }

    private deduplicateRooms(rooms: Conversation[]): Conversation[] {
        const uniqueRooms: Conversation[] = [];
        const seenIds = new Set<string>();
        for (const room of rooms) {
            const roomKey = room.id || room.conversationId;
            if (roomKey && !seenIds.has(roomKey)) {
                seenIds.add(roomKey);
                uniqueRooms.push(room);
            } else if (!roomKey) {
                uniqueRooms.push(room);
            }
        }
        return uniqueRooms;
    }

    private handleInitUserList(message: any) {
        this.latestServerSyncGeneration = this.roomsSyncGeneration;
        this.isLoading.set(false);

        let rawConversations: any[] = [];
        if (message && message.conversations && Array.isArray(message.conversations)) {
            rawConversations = message.conversations;
        } else if (Array.isArray(message)) {
            rawConversations = message;
        }

        rawConversations.sort((a, b) => {
            const timeA = this.toEpochMillis(a.lastMessageAt);
            const timeB = this.toEpochMillis(b.lastMessageAt);
            return timeB - timeA;
        });

        if (rawConversations.length > 0 || (message && message.conversations)) {
            const mappedRooms: Conversation[] = (rawConversations || []).map((conv: any) => {
                const members = conv.participants || conv.members || [];
                const participants: Participant[] = members.map((m: any) => ({
                    userId: m.userId || '',
                    username: m.email || m.username || '',
                    firstName: m.firstName || '',
                    lastName: m.lastName || '',
                    email: m.email || '',
                    avatar: m.avatar || '',
                    joinedAt: this.toDateOrNull(m.joinedAt),
                    role: m.role || 'member',
                    status: GetStatusName(m.status),
                    lastSeen: m.lastSeen || 0
                }));
                const participantIds = participants.map(p => p.userId);
                const convId = conv.id || conv.conversationId || '';

                return {
                    id: convId,
                    avatar: conv.avatar || '',
                    description: conv.description || '',
                    lastMessageAt: this.toDateOrNull(conv.lastMessageAt),
                    memberCount: conv.memberCount ?? participants.length,
                    title: conv.title || conv.conversationName || '',
                    type: (conv.type || '').toUpperCase() === 'GROUP' ? 'GROUP' : 'DIRECT',
                    searchableMemberInfo: [],
                    participantIds: participantIds,
                    participants: participants,
                    isNewId: false,

                    // Legacy fallback fields for backward compatibility
                    conversationId: convId,
                    conversationType: (conv.type || '').toLowerCase() === 'group' ? 'group' : 'direct',
                    conversationName: conv.title || conv.conversationName || '',
                    conversationAvatar: conv.avatar || '',
                    lastMessage: conv.lastMessage || null
                };
            });

            const uniqueRooms = this.deduplicateRooms(mappedRooms);
            this.meetingRooms.set(this.mergeUnsavedDrafts(uniqueRooms));
            void this.notificationService.hydrateFromIdb();
        }

        let chatUsers: SessionUser[] = [];
        let users: SessionUser[] = [];
        let groups: SessionUser[] = [];
        if (message && message["conversationUsers"]) {
            users = message["conversationUsers"] as SessionUser[];
        }

        if (message && message["conversationGroups"]) {
            groups = message["conversationGroups"] as SessionUser[];
        }
    }

    private handleNewMessage(message: Message | string): void {
        if (typeof message === 'string') {
            try {
                const decoded = atob(message);
                message = JSON.parse(decoded) as Message;
            } catch (e) {
                console.error('Failed to decode/parse base64 message:', e);
                return;
            }
        }

        if (message.messageId) {
            if (this.processedMessageIds.has(message.messageId)) {
                return;
            }
            this.processedMessageIds.add(message.messageId);

            if (this.processedMessageIds.size > 1000) {
                const iterator = this.processedMessageIds.values();
                for (let i = 0; i < 500; i++) {
                    this.processedMessageIds.delete(iterator.next().value);
                }
            }
        }

        // Ensure conversation exists in meetingRooms (create Direct or Group entry if first message)
        this.ensureConversationInMeetingRooms(message);

        // Add to current chat view && remove from pending messages if it's a sent message
        // If the message is from the current user, update its state and return early
        if (this.updateMessageState(message)) return;

        if (this.notificationService.activeConversationId() !== message.conversationId) {
            // Increment unread count (signal + IndexedDB) for this conversation
            this.notificationService.incrementUnread(message.conversationId);
            const senderName = (message as any).senderName;
            // Show notification
            this.notificationService.showNotification({
                id: message.messageId,
                type: 'message',
                title: senderName,
                content: message.content,
                conversationId: message.conversationId,
                timestamp: new Date(),
                read: false
            });
        }

        // Update conversation's last message in the list
        this.updateConversationLastMessage(message);

        // Acknowledge message seen
        if (this.scrollAtBottom()) {
            this.sendMarkedSeen(message.messageId, message.conversationId);
        } else {
            this.setSnackBarState(true, message.messageId, message.conversationId);
        }
    }

    private handleMessageSent(message: Message | string): void {
        if (typeof message === 'string') {
            try {
                const decoded = atob(message);
                message = JSON.parse(decoded) as Message;
            } catch (e) {
                console.error('Failed to decode/parse base64 message sent confirmation:', e);
                return;
            }
        }
        
        // Always update message state to ensure it is removed from the pending queue.
        // updateMessageState will internally handle checking the activeConversationId for UI updates.
        this.updateMessageState(message);

        // Update conversation's last message
        this.updateConversationLastMessage(message);
    }

    private handleDelivered(delivered: MessageDelivered): void {
        // Update message status in active conversation
        const msg = this.messages().find(m => m.id === delivered.id);
        if (msg) {
            // Mark as delivered in UI
            console.log('Message delivered:', delivered.id);
            this.messages.update(msgs =>
                msgs.map(x => x.id === delivered.id
                    ? { ...x, status: 2, transition: x.transition === 'seen' ? 'seen' : 'delivered' }
                    : x)
            );
        }
    }

    private handleSeen(seen: MessageSeen): void {
        // Update message status in active conversation
        const msg = this.messages().find(m => m.messageId === seen.messageId);
        if (msg) {
            // Mark as seen in UI            
            this.messages.update(msgs =>
                msgs.map(x => {
                    if (x.messageId === seen.messageId) {
                        const seenByUserIds = x.seenByUserIds || [];
                        const updatedSeenByUserIds = seenByUserIds.includes(seen.userId) ? seenByUserIds : [...seenByUserIds, seen.userId];
                        return { ...x, status: 3, transition: 'seen', seenByUserIds: updatedSeenByUserIds };
                    }
                    return x;
                })
            );

            console.log('Message seen: ', seen.messageId);
        }

        if (seen.userId === this.currentUserId && seen.conversationId) {
            this.notificationService.markConversationRead(seen.conversationId);
        }
    }

    private handleMessageReacted(event: any): void {
        const payload = event && event.payload ? event.payload : event;
        if (!payload || !payload.messageId) return;
        this.messages.update(msgs =>
            msgs.map(m => (m.id === payload.messageId || (m as any).messageId === payload.messageId) ? { ...m, reactions: payload.reactions || [] } : m)
        );
    }

    private handleTyping(typing: TypingIndicator): void {
        this.notificationService.typingUsers.update(users => {
            const newUsers = new Map(users);
            newUsers.set(typing.userId, typing.isTyping);
            return newUsers;
        });
    }

    private handleError(error: ErrorPayload): void {
        console.error('WebSocket error:', error.message);

        this.notificationService.showNotification({
            id: crypto.randomUUID(),
            type: 'error',
            title: 'Connection Error',
            content: error.message,
            conversationId: '',
            timestamp: new Date(),
            read: false
        });
    }

    /**
     * Cleanup socket subscriptions
     */
    destroySocketSubscriptions(): void {
        this.socketSubscriptions.unsubscribe();
        this.socketSubscriptions = new Subscription();
    }
}


export interface SearchedMessage {
    searchResult: any;
    userStatus: any;
    isNewConversation: boolean;
    newConversationId: string;
}