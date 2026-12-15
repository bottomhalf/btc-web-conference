import { Component, DestroyRef, ElementRef, HostListener, effect, inject, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { LocalService } from '../providers/storage/local.service';
import { ConfeetSocketService } from '../providers/socket/confeet-socket.service';
import { Subscription } from 'rxjs';
import { Conversation, Message, Participant, User, UserStatusUpdate } from '../models/chat.model';
import { SearchResult } from '../models/search.model';
import { ChatService } from './chat.service';
import { Router } from '@angular/router';
import { GetStatusName, ResponseModel, SessionUser } from '../models/model';

import { NotificationService } from '../notifications/services/notification.service';
import { ServerEventService } from '../providers/socket/server-events/server-event.service';
import { ChatContainerComponent } from './chat-container/chat-container.component';
import { TestSignalService } from '../providers/socket/client-events/call/test-sinal.service';
import { NotifyGroupCreatedService } from '../providers/socket/client-events/group/notify-group-created.service';
import { MobileChatComponent } from './mobile-chat/mobile-chat.component';

@Component({
    selector: 'app-chat',
    standalone: true,
    imports: [CommonModule, FormsModule, ChatContainerComponent, MobileChatComponent],
    templateUrl: './chat.component.html',
    styleUrl: './chat.component.css',
})
export class ChatComponent implements OnInit, OnDestroy {
    // Local state managed by signals in service
    isPageReady: boolean = false;
    today: Date = new Date();
    recieverId?: string = null;
    filterModal: FilterModal = { pageIndex: 1, pageSize: 20, searchString: '1=1' };
    conn: any = null;
    user: SessionUser = {
        isMicOn: false,
        isCameraOn: false,
    };

    searchQuery: string = '';
    isSearching: boolean = false;
    isSidebarSearchOpen: boolean = false;
    sidebarSearchSelectedIndex: number = -1;
    @ViewChild('sidebarSearchContainer') sidebarSearchContainer?: ElementRef<HTMLElement>;

    // New Chat Popup state
    showNewChatPopup: boolean = false;

    // Sidebar collapsible section state
    isChatSectionCollapsed: boolean = false;
    isSpacesSectionCollapsed: boolean = false;

    // Status Popover state (sidebar avatar)
    showStatusPopover: boolean = false;
    popoverTop: number = 0;
    popoverLeft: number = 0;
    userStatus: 'available' | 'busy' | 'dnd' | 'away' | 'offline' = 'available';
    statusMessage: string = '';
    editingStatusMessage: boolean = false;
    tempStatusMessage: string = '';

    failedAvatars = new Set<string>();

    onAvatarError(url: string | null | undefined): void {
        if (url) {
            this.failedAvatars.add(url);
        }
    }

    readonly statusOptions = [
        { value: 'available', label: 'Available', color: '#92c353', icon: 'âœ“' },
        { value: 'busy', label: 'Busy', color: '#c4314b', icon: 'âŠ˜' },
        { value: 'dnd', label: 'Do not disturb', color: '#c4314b', icon: 'âŠ' },
        { value: 'away', label: 'Be right back', color: '#f8d22a', icon: 'â—‹' },
        { value: 'offline', label: 'Appear offline', color: '#8a8886', icon: 'â—‹' },
    ] as const;

    private subscriptions = new Subscription();
    currentUserId: string = "";

    readonly destroyRef = inject(DestroyRef);

    constructor(
        private local: LocalService,
        private ws: ConfeetSocketService,
        public chatService: ChatService,
        private router: Router,
        public notificationService: NotificationService,
        private serverEventService: ServerEventService,
        private testSignalService: TestSignalService,
        private notifyGroupCreatedService: NotifyGroupCreatedService
    ) {
        // React to group notifications
        effect(() => {
            const groupNotification = this.serverEventService.groupNotification();
            if (groupNotification) {
                this.chatService.getMeetingRooms();
                return;
            }
        }, { allowSignalWrites: true });
    }

    ngOnInit() {
        this.testSignalService.execute();
        this.user = this.local.getUser();
        this.currentUserId = this.user.userId;

        // Listen for global search selections
        this.subscriptions.add(
            this.chatService.openChat$.subscribe((user: any) => {
                this.startConversation(user);
            })
        );

        // Listen for Create Group trigger from header or elsewhere
        this.subscriptions.add(
            this.chatService.openCreateGroupModal$.subscribe(() => {
                this.openCreateGroupPage();
            })
        );

        this.subscriptions.add(
            this.ws.checkStatus$.subscribe((res: any) => {
                console.log("Received check status update:", res);
                if (res) {
                    const statusUpdate: UserStatusUpdate = {
                        userId: res.userId || '',
                        status: typeof res.status === 'number' ? GetStatusName(res.status) : (res.status || ''),
                        lastSeen: res.lastSeen !== undefined ? Number(res.lastSeen) : undefined
                    };

                    if (statusUpdate.userId) {
                        if (statusUpdate.userId === this.currentUserId) {
                            const norm = (statusUpdate.status || '').toLowerCase();
                            if (norm === 'online' || norm === 'available') {
                                this.userStatus = 'available';
                            } else if (norm === 'busy') {
                                this.userStatus = 'busy';
                            } else if (norm === 'dnd' || norm === 'do not disturb') {
                                this.userStatus = 'dnd';
                            } else if (norm === 'away' || norm === 'brb') {
                                this.userStatus = 'away';
                            } else if (norm === 'offline' || norm === 'invisible') {
                                this.userStatus = 'offline';
                            }
                        }

                        this.chatService.updateUserStatus(statusUpdate.userId, statusUpdate.status || '', statusUpdate.lastSeen);
                    }
                }
            })
        );

        // Listen for user status updates from other users
        this.subscriptions.add(
            this.ws.userStatus$.subscribe((statusUpdate: any) => {
                console.log("Received status update:", statusUpdate);
                if (statusUpdate && statusUpdate.userId) {
                    const userId = statusUpdate.userId;
                    const status = typeof statusUpdate.status === 'number' ? GetStatusName(statusUpdate.status) : (statusUpdate.status || '');
                    const lastSeen = statusUpdate.lastSeen !== undefined ? Number(statusUpdate.lastSeen) : undefined;

                    if (userId === this.currentUserId) {
                        const norm = (status || '').toLowerCase();
                        if (norm === 'online' || norm === 'available') {
                            this.userStatus = 'available';
                        } else if (norm === 'busy') {
                            this.userStatus = 'busy';
                        } else if (norm === 'dnd' || norm === 'do not disturb') {
                            this.userStatus = 'dnd';
                        } else if (norm === 'away' || norm === 'brb') {
                            this.userStatus = 'away';
                        } else if (norm === 'offline' || norm === 'invisible') {
                            this.userStatus = 'offline';
                        }
                    }

                    this.chatService.updateUserStatus(userId, status, lastSeen);
                }
            })
        );

        this.getConversations();

        var navigation = this.router.getCurrentNavigation();
        const navState = navigation?.extras.state || history.state;
        if (navState?.['openCreateGroup']) {
            this.openCreateGroupPage();
        } else if (navState?.['channel']) {
            const incomingChannel = navState['channel'];
            if (history.state?.['channel']) {
                const { channel, ...restState } = history.state;
                history.replaceState(restState, '');
            }
            this.startConversation(incomingChannel);
        } else if (navState?.['id']) {
            const conversationId = navState['id'];
        }

        this.isPageReady = true;
    }

    // Get typingUsers from NotificationService
    get typingUsers(): Map<string, boolean> {
        return this.notificationService.typingUsers();
    }

    getConversations() {
        this.chatService.getMeetingRooms();
        // State handling for navigation is tricker without the direct promise return
        // We can check the signal effect or assume it loads.
        // For the navigation state check, we can check the signal value immediately if loaded, 
        // or effectively we should move this logic to a computed or effect, or just check after a small delay if strict async is needed.
        // However, since getMeetingRooms awaits, we can just await if we make this async, or use .then() on the void promise if we want.
        // But better pattern:
        // Just call it.
    }

    getCurrentInitiaLetter(conversation: Conversation): string {
        return this.chatService.getCurrentInitiaLetter(conversation, this.currentUserId);
    }

    getConversationName(conversation: Conversation): string {
        return this.chatService.getConversationName(conversation, this.currentUserId);
    }

    getUserInitiaLetter(fname: string, lname: string): string {
        return this.chatService.getUserInitiaLetter(fname, lname);
    }

    getColorFromName(fname: string, lname: string): string {
        return this.chatService.getColorFromName(fname, lname);
    }

    get directConversations(): Conversation[] {
        return this.chatService.meetingRooms().filter(c => c && c.type?.toLowerCase() !== 'group');
    }

    get groupConversations(): Conversation[] {
        return this.chatService.meetingRooms().filter(c => c && c.type?.toLowerCase() === 'group');
    }

    toggleChatSection(): void {
        this.isChatSectionCollapsed = !this.isChatSectionCollapsed;
    }

    toggleSpacesSection(): void {
        this.isSpacesSectionCollapsed = !this.isSpacesSectionCollapsed;
    }

    openCreateGroupPage(event?: Event): void {
        if (event) {
            event.stopPropagation();
        }
        this.router.navigate(['/btc/chat/create-group']);
    }

    openNewChatPopupWithMode(mode: 'new-chat' | 'create-group', event?: Event): void {
        if (event) {
            event.stopPropagation();
        }
        if (mode === 'create-group') {
            this.openCreateGroupPage();
            return;
        }
        this.showNewChatPopup = true;
        this.searchQuery = '';
    }

    getConversationAvatar(conversation: Conversation): string {
        if (!conversation) return '';
        if (conversation.type?.toLowerCase() === 'group') {
            return conversation.avatar || '';
        }
        const participants = (conversation.participants || []).filter(p => p && p.userId !== this.currentUserId);
        if (participants.length > 0 && participants[0].avatar) {
            return participants[0].avatar;
        }
        return conversation.avatar || '';
    }

    getDirectUserStatus(conversation: Conversation): string {
        if (!conversation || conversation.type?.toLowerCase() === 'group') return '';
        const participants = (conversation.participants || []).filter(p => p && p.userId !== this.currentUserId);
        if (participants.length > 0) {
            return (participants[0].status || 'offline').toLowerCase();
        }
        return 'offline';
    }

    getDirectUserStatusColor(conversation: Conversation): string {
        const status = this.getDirectUserStatus(conversation);
        switch (status) {
            case 'available':
            case 'online':
                return '#34A853'; // Google Green
            case 'busy':
            case 'dnd':
                return '#EA4335'; // Google Red
            case 'away':
            case 'brb':
                return '#FBBC05'; // Google Yellow
            default:
                return '#9AA0A6'; // Google Gray
        }
    }

    getNormalizedStatus(statusInput: string): string {
        const s = (statusInput || '').toLowerCase();
        if (s === 'available' || s === 'online') return 'online';
        if (s === 'busy' || s === 'dnd') return 'busy';
        return 'offline';
    }

    @HostListener('document:mousedown', ['$event'])
    onDocumentMouseDown(event: MouseEvent): void {
        if (!this.isSidebarSearchOpen) return;
        const target = event.target as Node | null;
        if (target && this.sidebarSearchContainer?.nativeElement && !this.sidebarSearchContainer.nativeElement.contains(target)) {
            this.isSidebarSearchOpen = false;
            this.sidebarSearchSelectedIndex = -1;
        }
    }

    onSearchFocus(): void {
        if (this.searchQuery.trim().length >= 2) {
            this.isSidebarSearchOpen = true;
            if (this.chatService.searchResults().length > 0 && this.sidebarSearchSelectedIndex < 0) {
                this.sidebarSearchSelectedIndex = 0;
            }
        }
    }

    clearSidebarSearch(): void {
        this.searchQuery = '';
        this.isSearching = false;
        this.isSidebarSearchOpen = false;
        this.sidebarSearchSelectedIndex = -1;
        this.chatService.searchResults.set([]);
    }

    onSidebarSearchKeyDown(event: KeyboardEvent): void {
        const results = this.chatService.searchResults();
        const total = results.length;
        if (!this.isSidebarSearchOpen || total === 0) {
            if (event.key === 'Escape') {
                this.isSidebarSearchOpen = false;
            }
            return;
        }

        switch (event.key) {
            case 'ArrowDown':
                event.preventDefault();
                this.sidebarSearchSelectedIndex =
                    this.sidebarSearchSelectedIndex < 0 ? 0 : (this.sidebarSearchSelectedIndex + 1) % total;
                break;
            case 'ArrowUp':
                event.preventDefault();
                this.sidebarSearchSelectedIndex =
                    this.sidebarSearchSelectedIndex <= 0 ? total - 1 : this.sidebarSearchSelectedIndex - 1;
                break;
            case 'Enter':
                if (this.sidebarSearchSelectedIndex >= 0 && this.sidebarSearchSelectedIndex < total) {
                    event.preventDefault();
                    const picked = results[this.sidebarSearchSelectedIndex];
                    const item = picked.group || picked.user;
                    if (item) {
                        this.startConversation(item);
                    }
                }
                break;
            case 'Escape':
                event.preventDefault();
                this.isSidebarSearchOpen = false;
                this.sidebarSearchSelectedIndex = -1;
                break;
        }
    }

    onSearch() {
        const trimmed = (this.searchQuery || '').trim();
        if (!trimmed || trimmed.length < 2) {
            this.isSearching = false;
            this.isSidebarSearchOpen = false;
            this.sidebarSearchSelectedIndex = -1;
            this.chatService.searchResults.set([]);
            return;
        }

        this.isSidebarSearchOpen = true;
        this.isSearching = true;
        this.chatService.searchUsers(trimmed).then(() => {
            this.isSearching = false;
            this.sidebarSearchSelectedIndex = this.chatService.searchResults().length > 0 ? 0 : -1;
        }).catch(() => {
            this.isSearching = false;
        });
    }

    isConversation(obj: User | Conversation): obj is Conversation {
        return (obj as Conversation).type !== undefined || (obj as Conversation).conversationType !== undefined;
    }

    isGroupConversation(obj: User | Conversation): obj is Conversation {
        return (obj as Conversation).type?.toLowerCase() === 'group' || (obj as Conversation).conversationType === 'group';
    }

    startConversation(selectedConversation: User | Conversation) {
        this.isSidebarSearchOpen = false;
        this.sidebarSearchSelectedIndex = -1;
        if (this.isGroupConversation(selectedConversation)) {
            this.enableConversation(selectedConversation as Conversation);
        } else {
            this.enableNewConversation(selectedConversation as User);
        }
    }

    enableConversation(conversation: Conversation) {
        // Check if conversation exists
        const targetId = conversation.id || conversation.conversationId;
        const existing = this.chatService.meetingRooms().findIndex(
            x => (x.id && x.id === targetId) || (x.conversationId && x.conversationId === targetId)
        );
        if (existing > -1) {
            this.selectChannelForConversation(this.chatService.meetingRooms()[existing]);
        } else {
            console.log("Starting new group chat with", conversation);
            const newConversation = this.createLocalConversation('GROUP', { conversation });
            this.chatService.meetingRooms.update(rooms => [newConversation, ...rooms]);
            this.selectChannelForConversation(newConversation);
        }

        this.searchQuery = '';
        this.chatService.searchResults.set([]);
    }

    enableNewConversation(selectedUser: User) {
        const targetUserId = selectedUser.userId || selectedUser.id;
        // Check if conversation exists
        const existing = this.chatService.meetingRooms().findIndex(x =>
            (x.type || '').toUpperCase() !== 'GROUP' &&
            Array.isArray(x.participantIds) &&
            x.participantIds.includes(targetUserId) &&
            x.participantIds.includes(this.currentUserId) &&
            x.participantIds.length === 2
        );

        if (existing > -1) {
            this.selectChannelForConversation(this.chatService.meetingRooms()[existing]);
        } else {
            console.log("Starting new chat with", selectedUser);
            const newConversation = this.createLocalConversation('DIRECT', { user: selectedUser });
            this.chatService.meetingRooms.update(rooms => [newConversation, ...rooms]);
            this.selectChannelForConversation(newConversation);
        }

        this.searchQuery = '';
        this.chatService.searchResults.set([]);
    }

    createLocalConversation(
        type: 'DIRECT' | 'GROUP',
        source: {
            user?: User;
            conversation?: Partial<Conversation>;
            members?: SearchResult[];
            title?: string;
            description?: string;
        }
    ): Conversation {
        const currentParticipant: Participant = {
            userId: this.user.userId,
            username: this.user.email || '',
            firstName: this.user.firstName,
            lastName: this.user.lastName,
            email: this.user.email,
            avatar: '',
            joinedAt: new Date(),
            role: 'user',
            status: this.userStatus
        };

        if (type === 'GROUP') {
            const conv = source.conversation || {};
            const convId = conv.id || conv.conversationId || null;
            const memberParticipants: Participant[] = Array.isArray(conv.participants) && conv.participants.length > 0
                ? conv.participants
                : [
                    ...(source.members || [])
                        .map(m => m.user)
                        .filter((u): u is User => Boolean(u))
                        .map(u => ({
                            userId: u.id || u.userId,
                            username: u.username || u.email || '',
                            firstName: u.firstName || '',
                            lastName: u.lastName || '',
                            email: u.email || '',
                            avatar: u.avatar || '',
                            joinedAt: new Date(),
                            role: 'member',
                            status: (u.status || 'offline').toLowerCase()
                        })),
                    currentParticipant
                ].filter((p, idx, arr) =>
                    Boolean(p.userId) && arr.findIndex(x => x.userId === p.userId) === idx
                );

            const participantIds = (conv.participantIds && conv.participantIds.length > 0)
                ? conv.participantIds
                : memberParticipants.map(p => p.userId || '').filter(Boolean);
            const resolvedTitle = source.title || conv.title || conv.conversationName || 'Group';
            const resolvedAvatar = conv.avatar || conv.conversationAvatar || '';

            return {
                id: convId as any,
                avatar: resolvedAvatar,
                description: source.description ?? conv.description ?? '',
                lastMessageAt: conv.lastMessageAt ?? null,
                memberCount: conv.memberCount ?? memberParticipants.length,
                title: resolvedTitle,
                type: 'GROUP',
                searchableMemberInfo: conv.searchableMemberInfo || [],
                participantIds,
                participants: memberParticipants,
                isNewId: conv.isNewId ?? false,

                // Legacy fallback support for older modules
                conversationId: convId,
                conversationType: 'group',
                conversationName: resolvedTitle,
                conversationAvatar: resolvedAvatar,
                lastMessage: conv.lastMessage ?? null,
                unreadCount: conv.unreadCount ?? 0
            };
        }

        const selectedUser = source.user!;
        const targetUserId = selectedUser.userId || selectedUser.id;
        const peerName = ((selectedUser.firstName || '') + ' ' + (selectedUser.lastName || '')).trim();
        const directTitle = selectedUser.username || peerName || 'Direct Chat';

        return {
            id: null as any,
            avatar: selectedUser.avatar || '',
            description: source.description ?? '',
            lastMessageAt: null,
            memberCount: 2,
            title: directTitle,
            type: 'DIRECT',
            searchableMemberInfo: [],
            participantIds: [targetUserId, this.currentUserId],
            participants: [
                <Participant>{
                    userId: targetUserId,
                    username: selectedUser.username,
                    firstName: selectedUser.firstName,
                    lastName: selectedUser.lastName,
                    email: selectedUser.email,
                    avatar: selectedUser.avatar,
                    joinedAt: new Date(),
                    role: 'user',
                    status: (selectedUser.status || 'offline').toLowerCase()
                },
                currentParticipant
            ],

            // Legacy fallback support for older modules
            conversationId: null,
            conversationType: 'direct',
            conversationName: directTitle,
            conversationAvatar: selectedUser.avatar || ''
        };
    }

    selectChannelForConversation(conversation: Conversation) {
        if (!conversation) return;
        const currentId = this.ws.currentConversationId();
        const targetId = conversation.id || conversation.conversationId || '';
        if (currentId && targetId && currentId === targetId && this.chatService.messages().length > 0) {
            return;
        }

        this.chatService.isMessagesLoading.set(true);
        this.ws.currentConversation.set(conversation);
        this.ws.currentConversationId.set(targetId || null);

        if (conversation.type !== 'GROUP' && conversation.conversationType !== 'group') {
            const otherParticipant = (conversation.participants || []).find(p => p && p.userId !== this.currentUserId);
            if (otherParticipant?.userId) {
                this.ws.checkStatus(otherParticipant.userId);
            }
        } else {
            this.ws.checkStatus(this.user.userId);
        }

        this.chatService.messages.set([]); // Clear existing messages

        // Notify the NotificationService which conversation is now active
        if (targetId) {
            this.notificationService.setActiveConversation(targetId);
        }
    }

    isConversationSelected(item: Conversation): boolean {
        return Boolean(item && (item.id === this.ws.currentConversationId() || item.conversationId === this.ws.currentConversationId()));
    }

    // New Chat Popup Methods
    toggleNewChatPopup(): void {
        this.showNewChatPopup = !this.showNewChatPopup;
    }

    closeNewChatPopup(): void {
        this.showNewChatPopup = false;
        this.searchQuery = '';
    }

    // Status Popover Methods
    toggleStatusPopover(event: Event): void {
        event.stopPropagation();
        this.showStatusPopover = !this.showStatusPopover;
        if (this.showStatusPopover) {
            this.tempStatusMessage = this.statusMessage;
            this.editingStatusMessage = false;
            // Compute fixed position: appear to the right of the avatar row
            const trigger = (event.currentTarget as HTMLElement) ?? (event.target as HTMLElement);
            const rect = trigger.closest('.user-profile-header')?.getBoundingClientRect()
                ?? trigger.getBoundingClientRect();
            this.popoverTop = rect.bottom + 6;
            this.popoverLeft = rect.left;
            // Close on outside click
            setTimeout(() => {
                document.addEventListener('click', this.closeStatusPopoverHandler);
            }, 0);
        } else {
            document.removeEventListener('click', this.closeStatusPopoverHandler);
        }
    }

    private closeStatusPopoverHandler = () => {
        this.showStatusPopover = false;
        this.editingStatusMessage = false;
        document.removeEventListener('click', this.closeStatusPopoverHandler);
    };

    setUserStatus(status: 'available' | 'busy' | 'dnd' | 'away' | 'offline'): void {
        this.userStatus = status;
        this.ws.updateStatus(status);
    }

    getStatusColor(): string {
        return this.statusOptions.find(s => s.value === this.userStatus)?.color ?? '#92c353';
    }

    getStatusLabel(): string {
        return this.statusOptions.find(s => s.value === this.userStatus)?.label ?? 'Available';
    }

    startEditingStatusMessage(): void {
        this.editingStatusMessage = true;
        this.tempStatusMessage = this.statusMessage;
    }

    saveStatusMessage(): void {
        this.statusMessage = this.tempStatusMessage;
        this.editingStatusMessage = false;
    }

    cancelStatusMessage(): void {
        this.tempStatusMessage = this.statusMessage;
        this.editingStatusMessage = false;
    }

    stopPopoverPropagation(event: Event): void {
        event.stopPropagation();
    }

    ngOnDestroy(): void {
        this.subscriptions.unsubscribe();
        document.removeEventListener('click', this.closeStatusPopoverHandler);
        // Clear active conversation when leaving chat page
        this.notificationService.setActiveConversation(null);
        this.chatService.setIsChatStatus(false);
    }
}

export interface FilterModal {
    searchString: string;
    sortBy?: string;
    pageIndex: number;
    pageSize: number;
}
