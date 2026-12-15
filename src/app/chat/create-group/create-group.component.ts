import { Component, OnDestroy, OnInit, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ChatService } from '../chat.service';
import { LocalService } from '../../providers/storage/local.service';
import { MultiUserAutocompleteComponent } from '../../shared/components/multi-user-autocomplete/multi-user-autocomplete.component';
import { SearchResult } from '../../models/search.model';
import { SessionUser } from '../../models/model';
import {
  ConversationSettings,
  GroupPermissionsConfig,
  GroupPolicyConfig,
} from '../../models/chat.model';

export type GroupBuilderTab = 'basics' | 'members' | 'permissions' | 'policies';
export type GroupMemberRole = 'ADMIN' | 'MODERATOR' | 'MEMBER';
export type PolicyPresetKey = 'standard' | 'restricted' | 'open';
export type GroupTemplateKey = 'standup' | 'engineering' | 'client' | 'announcement';

@Component({
  selector: 'app-create-group',
  standalone: true,
  imports: [CommonModule, FormsModule, MultiUserAutocompleteComponent],
  templateUrl: './create-group.component.html',
  styleUrl: './create-group.component.css'
})
export class CreateGroupComponent implements OnInit, OnDestroy {
  user: SessionUser = {
    isMicOn: false,
    isCameraOn: false
  };
  currentUserId: string = '';

  // Reactive signals
  readonly activeTab = signal<GroupBuilderTab>('basics');
  readonly groupName = signal<string>('');
  readonly groupDescription = signal<string>('');
  readonly groupAvatarUrl = signal<string>('');
  readonly selectedColorTheme = signal<string>('linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%)');
  readonly departmentName = signal<string>('');
  readonly organizationId = signal<number | null>(null);
  readonly organizationCode = signal<string>('BOT');

  readonly selectedMembers = signal<SearchResult[]>([]);
  readonly memberRoles = signal<Record<string, GroupMemberRole>>({});
  readonly memberSearchResults = signal<SearchResult[]>([]);
  readonly isCreatingGroup = signal<boolean>(false);

  // Conversation settings (Mongo ConversationSettings)
  readonly conversationSettings = signal<ConversationSettings>({
    allowReactions: true,
    allowPinning: true,
    adminOnlyPost: false,
  });

  // Role/group permissions (aligned with organization_permissions)
  readonly permissions = signal<GroupPermissionsConfig>({
    canCreateMeeting: true,
    canManageMeeting: false,
    canRecordMeeting: true,
    canViewRecording: true,
    canDownloadRecording: false,
    canInviteMembers: true,
    canEditDetails: false,
    canDeleteOwnMessages: true,
  });

  // Meeting & security policies (aligned with organization_meeting_policies & organization_security_settings)
  readonly policy = signal<GroupPolicyConfig>({
    defaultMeetingVisibility: 'ORGANIZATION',
    allowExternalParticipants: false,
    allowGuestAccess: false,
    requireAuthentication: true,
    waitingRoomEnabled: false,
    recordingAllowed: true,
    recordingRequiresAdmin: false,
    screenSharingAllowed: true,
    chatEnabled: true,
    privateChatEnabled: true,
    allowParticipantUnmute: true,
    allowParticipantVideo: true,
    allowMeetingTranscription: false,
    enforceMfa: false,
    maxParticipants: 100,
    maxMeetingDurationMinutes: 240,
    defaultRecordingRetentionDays: 90,
  });

  readonly activePreset = signal<PolicyPresetKey | 'custom'>('standard');

  // Static option catalogs
  readonly avatarThemes = [
    { label: 'Indigo', value: 'linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%)' },
    { label: 'Ocean', value: 'linear-gradient(135deg, #0284c7 0%, #2563eb 100%)' },
    { label: 'Emerald', value: 'linear-gradient(135deg, #059669 0%, #0d9488 100%)' },
    { label: 'Sunset', value: 'linear-gradient(135deg, #ea580c 0%, #db2777 100%)' },
    { label: 'Slate', value: 'linear-gradient(135deg, #334155 0%, #0f172a 100%)' },
  ];

  readonly availableDepartments = [
    'Engineering',
    'Product',
    'Design',
    'Marketing',
    'Sales',
    'Operations',
    'HR',
    'Executive',
  ];

  readonly visibilityOptions: Array<{ value: 'ORGANIZATION' | 'PRIVATE' | 'PUBLIC'; label: string; hint: string }> = [
    { value: 'ORGANIZATION', label: 'Organization', hint: 'Visible & joinable within your workspace org' },
    { value: 'PRIVATE', label: 'Private', hint: 'Invite-only access for added members' },
    { value: 'PUBLIC', label: 'Public', hint: 'Open discovery including cross-org links' },
  ];

  readonly groupTemplates: Array<{
    key: GroupTemplateKey;
    label: string;
    department: string;
    description: string;
    preset: PolicyPresetKey;
    theme: string;
  }> = [
    {
      key: 'standup',
      label: 'Daily Standup',
      department: 'Engineering',
      description: 'Daily async check-ins, sprint blockers, and quick team sync meetings.',
      preset: 'standard',
      theme: 'linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%)'
    },
    {
      key: 'engineering',
      label: 'Product & Engineering',
      department: 'Product',
      description: 'Architecture reviews, release planning, screen sharing, and cloud recordings.',
      preset: 'standard',
      theme: 'linear-gradient(135deg, #0284c7 0%, #2563eb 100%)'
    },
    {
      key: 'client',
      label: 'Client Collaboration',
      department: 'Sales',
      description: 'External stakeholder collaboration with lobby protection and guest access.',
      preset: 'open',
      theme: 'linear-gradient(135deg, #059669 0%, #0d9488 100%)'
    },
    {
      key: 'announcement',
      label: 'Leadership Broadcast',
      department: 'Executive',
      description: 'Admin-only announcements with strict MFA, reactions, and pinned updates.',
      preset: 'restricted',
      theme: 'linear-gradient(135deg, #334155 0%, #0f172a 100%)'
    }
  ];

  // Computed derived reactive state
  readonly groupInitials = computed(() => {
    const clean = this.groupName().trim();
    if (!clean) return 'GC';
    const parts = clean.split(/\s+/).slice(0, 2);
    return parts.map(p => p.charAt(0).toUpperCase()).join('');
  });

  readonly totalMemberCount = computed(() => {
    return this.selectedMembers().length + (this.currentUserId ? 1 : 0);
  });

  readonly adminCount = computed(() => {
    const roles = this.memberRoles();
    const promoted = this.selectedMembers().filter(m => roles[this.getMemberId(m)] === 'ADMIN').length;
    return 1 + promoted;
  });

  readonly moderatorCount = computed(() => {
    const roles = this.memberRoles();
    return this.selectedMembers().filter(m => roles[this.getMemberId(m)] === 'MODERATOR').length;
  });

  readonly enabledPermissionsCount = computed(() => {
    const settings = this.conversationSettings();
    const perms = this.permissions();
    const flags = [
      settings.allowReactions,
      settings.allowPinning,
      !settings.adminOnlyPost,
      perms.canCreateMeeting,
      perms.canManageMeeting,
      perms.canRecordMeeting,
      perms.canViewRecording,
      perms.canDownloadRecording,
      perms.canInviteMembers,
      perms.canEditDetails,
      perms.canDeleteOwnMessages,
    ];
    return flags.filter(Boolean).length;
  });

  readonly enabledPoliciesCount = computed(() => {
    const p = this.policy();
    const flags = [
      p.allowExternalParticipants,
      p.allowGuestAccess,
      p.requireAuthentication,
      p.waitingRoomEnabled,
      p.recordingAllowed,
      p.recordingRequiresAdmin,
      p.screenSharingAllowed,
      p.chatEnabled,
      p.privateChatEnabled,
      p.allowParticipantUnmute,
      p.allowParticipantVideo,
      p.allowMeetingTranscription,
      p.enforceMfa,
    ];
    return flags.filter(Boolean).length;
  });

  readonly isReadyToCreate = computed(() => {
    return this.groupName().trim().length > 0 && this.selectedMembers().length > 0 && !this.isCreatingGroup();
  });

  constructor(
    private local: LocalService,
    public chatService: ChatService,
    private router: Router
  ) {}

  ngOnInit(): void {
    const loginDetail = this.local.getLoginDetail();
    this.user = this.local.getUser() || this.user;
    this.currentUserId = this.user.userId || loginDetail?.userId || '';
    const rawOrgId = loginDetail?.organizationId ?? this.user.organizationId;
    this.organizationId.set(rawOrgId !== undefined && rawOrgId !== null && Number(rawOrgId) > 0 ? Number(rawOrgId) : null);
    this.organizationCode.set((loginDetail?.code || this.user.code || 'BOT').toUpperCase());
    this.chatService.searchResults.set([]);
  }

  setTab(tab: GroupBuilderTab): void {
    this.activeTab.set(tab);
  }

  onMemberSearch(query: string): void {
    if (!query || query.trim().length < 2) {
      this.memberSearchResults.set([]);
      return;
    }

    this.chatService.userAutocompleteSerach(query).then((res: SearchResult[]) => {
      const filtered = (res || []).filter(
        u => (u.user?.userId || u.user?.id) !== this.currentUserId
      );
      this.memberSearchResults.set(filtered);
    });
  }

  onSelectedMembersChange(users: SearchResult[]): void {
    this.selectedMembers.set(users);
    const currentRoles = { ...this.memberRoles() };
    for (const u of users) {
      const id = this.getMemberId(u);
      if (id && !currentRoles[id]) {
        currentRoles[id] = 'MEMBER';
      }
    }
    this.memberRoles.set(currentRoles);
  }

  getMemberId(item: SearchResult): string {
    return item?.user?.userId || item?.user?.id || '';
  }

  getMemberName(item: SearchResult): string {
    const u = item?.user;
    if (!u) return 'Team Member';
    return `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.username || u.email || 'Team Member';
  }

  getMemberInitials(name: string): string {
    const parts = (name || 'U').trim().split(/\s+/).slice(0, 2);
    return parts.map(p => p.charAt(0).toUpperCase()).join('');
  }

  getMemberRole(userId: string): GroupMemberRole {
    return this.memberRoles()[userId] || 'MEMBER';
  }

  setMemberRole(userId: string, role: GroupMemberRole): void {
    if (!userId) return;
    this.memberRoles.update(curr => ({ ...curr, [userId]: role }));
  }

  applyRoleToAllMembers(role: GroupMemberRole): void {
    const updated: Record<string, GroupMemberRole> = {};
    for (const m of this.selectedMembers()) {
      const id = this.getMemberId(m);
      if (id) updated[id] = role;
    }
    this.memberRoles.set(updated);
  }

  removeMember(userId: string): void {
    this.selectedMembers.update(list => list.filter(m => this.getMemberId(m) !== userId));
    this.memberRoles.update(curr => {
      const next = { ...curr };
      delete next[userId];
      return next;
    });
  }

  toggleConversationSetting(key: keyof ConversationSettings, value: boolean): void {
    this.conversationSettings.update(curr => ({ ...curr, [key]: value }));
  }

  togglePermission(key: keyof GroupPermissionsConfig, value: boolean): void {
    this.permissions.update(curr => ({ ...curr, [key]: value }));
  }

  applyGroupTemplate(key: GroupTemplateKey): void {
    const tpl = this.groupTemplates.find(t => t.key === key);
    if (!tpl) return;
    if (!this.groupName().trim()) {
      this.groupName.set(tpl.label);
    }
    this.groupDescription.set(tpl.description);
    this.departmentName.set(tpl.department);
    this.selectedColorTheme.set(tpl.theme);
    this.applyPolicyPreset(tpl.preset);
  }

  setAllPermissions(enabled: boolean): void {
    this.permissions.set({
      canCreateMeeting: enabled,
      canManageMeeting: enabled,
      canRecordMeeting: enabled,
      canViewRecording: enabled,
      canDownloadRecording: enabled,
      canInviteMembers: enabled,
      canEditDetails: enabled,
      canDeleteOwnMessages: enabled,
    });
  }

  updatePolicyField<K extends keyof GroupPolicyConfig>(key: K, value: GroupPolicyConfig[K]): void {
    this.activePreset.set('custom');
    this.policy.update(curr => ({ ...curr, [key]: value }));
  }

  applyPolicyPreset(preset: PolicyPresetKey): void {
    this.activePreset.set(preset);
    if (preset === 'standard') {
      this.conversationSettings.set({
        allowReactions: true,
        allowPinning: true,
        adminOnlyPost: false,
      });
      this.permissions.set({
        canCreateMeeting: true,
        canManageMeeting: false,
        canRecordMeeting: true,
        canViewRecording: true,
        canDownloadRecording: false,
        canInviteMembers: true,
        canEditDetails: false,
        canDeleteOwnMessages: true,
      });
      this.policy.set({
        defaultMeetingVisibility: 'ORGANIZATION',
        allowExternalParticipants: false,
        allowGuestAccess: false,
        requireAuthentication: true,
        waitingRoomEnabled: false,
        recordingAllowed: true,
        recordingRequiresAdmin: false,
        screenSharingAllowed: true,
        chatEnabled: true,
        privateChatEnabled: true,
        allowParticipantUnmute: true,
        allowParticipantVideo: true,
        allowMeetingTranscription: false,
        enforceMfa: false,
        maxParticipants: 100,
        maxMeetingDurationMinutes: 240,
        defaultRecordingRetentionDays: 90,
      });
    } else if (preset === 'restricted') {
      this.conversationSettings.set({
        allowReactions: true,
        allowPinning: true,
        adminOnlyPost: true,
      });
      this.permissions.set({
        canCreateMeeting: false,
        canManageMeeting: false,
        canRecordMeeting: false,
        canViewRecording: true,
        canDownloadRecording: false,
        canInviteMembers: false,
        canEditDetails: false,
        canDeleteOwnMessages: false,
      });
      this.policy.set({
        defaultMeetingVisibility: 'PRIVATE',
        allowExternalParticipants: false,
        allowGuestAccess: false,
        requireAuthentication: true,
        waitingRoomEnabled: true,
        recordingAllowed: true,
        recordingRequiresAdmin: true,
        screenSharingAllowed: true,
        chatEnabled: true,
        privateChatEnabled: false,
        allowParticipantUnmute: false,
        allowParticipantVideo: true,
        allowMeetingTranscription: true,
        enforceMfa: true,
        maxParticipants: 50,
        maxMeetingDurationMinutes: 120,
        defaultRecordingRetentionDays: 30,
      });
    } else {
      // 'open'
      this.conversationSettings.set({
        allowReactions: true,
        allowPinning: true,
        adminOnlyPost: false,
      });
      this.permissions.set({
        canCreateMeeting: true,
        canManageMeeting: true,
        canRecordMeeting: true,
        canViewRecording: true,
        canDownloadRecording: true,
        canInviteMembers: true,
        canEditDetails: true,
        canDeleteOwnMessages: true,
      });
      this.policy.set({
        defaultMeetingVisibility: 'PUBLIC',
        allowExternalParticipants: true,
        allowGuestAccess: true,
        requireAuthentication: false,
        waitingRoomEnabled: false,
        recordingAllowed: true,
        recordingRequiresAdmin: false,
        screenSharingAllowed: true,
        chatEnabled: true,
        privateChatEnabled: true,
        allowParticipantUnmute: true,
        allowParticipantVideo: true,
        allowMeetingTranscription: true,
        enforceMfa: false,
        maxParticipants: 250,
        maxMeetingDurationMinutes: 480,
        defaultRecordingRetentionDays: 180,
      });
    }
  }

  createGroup(): void {
    if (!this.isReadyToCreate()) {
      if (!this.groupName().trim()) {
        this.activeTab.set('basics');
      } else if (this.selectedMembers().length === 0) {
        this.activeTab.set('members');
      }
      return;
    }

    this.isCreatingGroup.set(true);
    const currentPolicy = this.policy();
    const safeMaxParticipants = Math.max(2, Number(currentPolicy.maxParticipants) || 100);
    const safeMaxDuration = Math.max(15, Number(currentPolicy.maxMeetingDurationMinutes) || 240);
    const safeRetentionDays = Math.max(0, Number(currentPolicy.defaultRecordingRetentionDays) || 0);

    const draftGroup = this.chatService.buildDraftGroupConversation(
      this.groupName().trim(),
      this.selectedMembers(),
      this.user,
      'available',
      this.groupDescription().trim(),
      {
        avatar: this.groupAvatarUrl().trim(),
        organizationId: this.organizationId(),
        departmentName: this.departmentName().trim(),
        visibility: currentPolicy.defaultMeetingVisibility,
        memberRoles: this.memberRoles(),
        settings: this.conversationSettings(),
        permissions: this.permissions(),
        policy: {
          ...currentPolicy,
          maxParticipants: safeMaxParticipants,
          maxMeetingDurationMinutes: safeMaxDuration,
          defaultRecordingRetentionDays: safeRetentionDays,
        },
      }
    );

    this.chatService.searchResults.set([]);
    this.router.navigate(['/btc/chat'], {
      state: { channel: draftGroup }
    });
  }

  cancel(): void {
    this.chatService.searchResults.set([]);
    this.router.navigate(['/btc/chat']);
  }

  ngOnDestroy(): void {
    this.chatService.searchResults.set([]);
  }
}
