import { Component, ElementRef, inject, OnDestroy, signal, ViewChild, HostListener } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { MediaPermissions, MediaPermissionsService } from '../providers/services/media-permission.service';
import { Subscription } from 'rxjs';
import { LocalService } from '../providers/storage/local.service';
import { iNavigation } from '../providers/storage/iNavigation';
import { AjaxService } from '../providers/services/ajax.service';
import { ChatPage, Dashboard, MeetingId } from '../models/constant';
import { ResponseModel, SessionUser } from '../models/model';
import { DeviceService } from '../layout/device.service';
import { CallType } from '../models/conference_call/call_model';
import { MeetingService } from '../meeting/meeting.service';
import { ConfeetSocketService } from '../providers/socket/confeet-socket.service';
import { ServerEventService } from '../providers/socket/server-events/server-event.service';
import { InitiateAudioJoiningRequestService } from '../providers/socket/client-events/call/initiate-audio-joining-request.service';
import { environment } from '../../environments/environment';
import { ViewPortService } from '../providers/services/view-port.service';
import { CommonModule } from '@angular/common';

@Component({
    selector: 'app-in-meeting-room',
    standalone: true,
    imports: [FormsModule, CommonModule],
    templateUrl: './in-meeting-room.component.html',
    styleUrl: './in-meeting-room.component.css'
})
export class InMeetingRoomComponent implements OnDestroy {
    @ViewChild('previewVideo') previewVideo!: ElementRef<HTMLVideoElement>;

    // Device selection
    selectedCamera: string | null = null;
    selectedMic: string | null = null;
    selectedSpeaker: string | null = null;

    // Meeting details
    meetingId: string | null = null;
    meetingTitle: string = "";
    callType: string = CallType.VIDEO;

    // Media state - now managed by MeetingService
    private subscription?: Subscription;
    permissions: MediaPermissions = {
        camera: 'unknown',
        microphone: 'unknown',
    };

    // UI state
    isLoggedIn: boolean = false;
    userName: string = "";
    passCode: string = "";
    isSubmitted: boolean = false;
    isValidMeetingId: boolean = false;
    autoJoin: boolean = false;
    private autoJoinTriggered: boolean = false;
    isCopiedMeetingId: boolean = false;
    isPlayingTestSound: boolean = false;

    // Permission Modal State
    showPermissionDeniedModal: boolean = false;
    selectedBrowser: string = 'chrome'; // Default to chrome
    accessToken: string = "";
    queryMeetingId: string | null = null;
    private subscriptions = new Subscription();
    private conversationId: string = null;
    readonly isMobileView = inject(ViewPortService).isMobileView;

    // Parameter overrides
    micParam: boolean | null = null;
    cameraParam: boolean | null = null;

    private parseBooleanParam(val: any): boolean | null {
        if (val === undefined || val === null || val === '') return null;
        if (val === 1 || val === '1' || val === true || val === 'true') return true;
        if (val === 0 || val === '0' || val === false || val === 'false') return false;
        return null;
    }

    constructor(
        private nav: iNavigation,
        private route: ActivatedRoute,
        private router: Router,
        private mediaPerm: MediaPermissionsService,
        public local: LocalService,
        public meetingService: MeetingService,
        private http: AjaxService,
        public deviceService: DeviceService,
        private ws: ConfeetSocketService,
        private serverEventService: ServerEventService,
        private initiateAudioJoiningRequestService: InitiateAudioJoiningRequestService
    ) {
        this.isLoggedIn = local.isLoggedIn();
        this.route.queryParamMap.subscribe(params => {
            this.accessToken = params.get('access_token') || "";
            this.queryMeetingId = params.get('meetingid') || params.get('meetingId') || null;
        });
    }

    async ngOnInit() {
        this.initializeDeviceSelection();
        this.permissions = this.mediaPerm.getCurrentPermissions();

        if (this.isLoggedIn) {
            this.readRoutedMeetingDetail();
            if (this.queryMeetingId && !this.meetingId) {
                this.meetingId = this.queryMeetingId;
                await this.validatMeetingId();
            } else {
                await this.initializeMediaStream();
                this.subscribeToPermissions();
            }
        } else {
            this.readRoutedMeetingDetail();
            if (this.queryMeetingId && !this.meetingId) {
                this.meetingId = this.queryMeetingId;
            }
            if (this.permissions.camera === 'denied' || this.permissions.microphone === 'denied') {
                try {
                    await this.mediaPerm.requestPermissions(true, true);
                    await this.deviceService.loadDevices();
                } catch (e) {
                    console.error('Permission request failed:', e);
                }
            }
            this.autoSelectDevices();
            await this.validatMeetingId();
        }
    }

    hasPermissionDenied(): boolean {
        if (this.isAudioOnlyCall()) {
            return this.permissions.microphone === 'denied';
        }
        return this.permissions.camera === 'denied' || this.permissions.microphone === 'denied';
    }

    getUserDisplayName(): string {
        if (this.isLoggedIn) {
            const u = this.local.getUser();
            return u ? (u.firstName + (u.lastName ? ' ' + u.lastName : '')) : 'You';
        }
        return this.userName || 'Guest User';
    }

    getUserInitials(): string {
        const name = this.getUserDisplayName();
        if (!name) return 'U';
        const parts = name.trim().split(' ');
        if (parts.length >= 2) {
            return (parts[0][0] + parts[1][0]).toUpperCase();
        }
        return name.substring(0, 2).toUpperCase();
    }

    copyMeetingId(): void {
        if (!this.meetingId) return;
        navigator.clipboard.writeText(this.meetingId);
        this.isCopiedMeetingId = true;
        setTimeout(() => {
            this.isCopiedMeetingId = false;
        }, 2000);
    }

    testSpeakerSound(): void {
        if (this.isPlayingTestSound) return;
        this.isPlayingTestSound = true;
        const audio = new Audio('assets/notification-tone.wav');
        if ((audio as any).setSinkId && this.selectedSpeaker) {
            (audio as any).setSinkId(this.selectedSpeaker).catch(() => { });
        }
        audio.play()
            .then(() => {
                setTimeout(() => {
                    this.isPlayingTestSound = false;
                }, 1400);
            })
            .catch(err => {
                console.log('Audio test error:', err);
                this.isPlayingTestSound = false;
            });
    }

    /** Validate meeting ID for non-logged-in users or query links */
    async validatMeetingId() {
        const targetId = this.meetingId || this.queryMeetingId;
        if (targetId) {
            try {
                const res: ResponseModel = await this.http.get('meeting/validateMeetingById?meetingId=' + targetId);
                if (res.responseBody && (res.responseBody.id || res.responseBody.meetingId)) {
                    this.isValidMeetingId = true;
                    this.meetingId = res.responseBody.conversationId || res.responseBody.meetingId;
                    this.meetingTitle = res.responseBody.conversationName || res.responseBody.title || "Meeting";
                    this.conversationId = res.responseBody.conversationId;
                    await this.initializeMediaStream();
                    this.subscribeToPermissions();
                    return;
                }
            } catch (e) {
                console.error('Error validating by meetingId:', e);
            }
        }

        if (!this.accessToken) {
            this.isValidMeetingId = false;
            return;
        }

        try {
            const res: ResponseModel = await this.http.get('meeting/validateMeeting?access_token=' + this.accessToken);

            if (res.responseBody && res.responseBody.id) {
                this.isValidMeetingId = true;
                this.meetingId = res.responseBody.id;
                this.meetingTitle = res.responseBody.conversationName || "Unverified Meeting";
                await this.initializeMediaStream();
                this.subscribeToPermissions();
            }
        } catch (e) {
            this.isValidMeetingId = false;
        }
    }

    destroyPermission() {
        this.permissions = {
            camera: 'unknown',
            microphone: 'unknown',
        };
    }

    @HostListener('window:beforeunload')
    onBeforeUnload(): void {
        if (!this.meetingService.inMeeting()) {
            try {
                this.meetingService.releaseAllMedia();
            } catch (e) {}
        }
    }

    ngOnDestroy() {
        // Use centralized cleanup if not transitioning into an active meeting
        if (!this.meetingService.inMeeting()) {
            this.meetingService.releaseAllMedia().catch((err) => {
                console.warn('[InMeetingRoomComponent] Error in releaseAllMedia during ngOnDestroy:', err);
            });
        }
        this.clearVideoElement();
        try {
            this.subscription?.unsubscribe();
        } catch (e) {}
        try {
            this.subscriptions.unsubscribe();
        } catch (e) {}
        this.destroyPermission();
    }

    // ==================== Permission Modal Methods ====================

    /** Detect browser type */
    private detectBrowser(): void {
        const userAgent = navigator.userAgent.toLowerCase();
        if (userAgent.includes('edg/')) {
            this.selectedBrowser = 'edge';
        } else if (userAgent.includes('firefox')) {
            this.selectedBrowser = 'firefox';
        } else if (userAgent.includes('chrome') || userAgent.includes('crios')) {
            this.selectedBrowser = 'chrome';
        }
    }

    /** Show permission denied modal */
    showPermissionModal(): void {
        this.detectBrowser();
        this.showPermissionDeniedModal = true;
    }

    /** Close permission modal */
    closePermissionModal(): void {
        this.showPermissionDeniedModal = false;
    }

    /** Check permissions again after user fixes them */
    async checkPermissionsAgain(): Promise<void> {
        await this.mediaPerm.forceCheck();

        // If permissions are now granted, close the modal and start preview
        if (this.permissions.camera === 'granted' && this.permissions.microphone === 'granted') {
            this.closePermissionModal();
            await this.initializeMediaStream();
        } else {
            alert('Permissions are still blocked. Please follow the instructions above to enable them.');
        }
    }

    // ==================== Call Type Helpers ====================

    /** Check if this is an audio-only call */
    isAudioOnlyCall(): boolean {
        return this.callType === CallType.AUDIO;
    }

    /** Check if this is a video call */
    isVideoCall(): boolean {
        return this.callType === CallType.VIDEO;
    }

    /** Get the appropriate media constraints based on call type */
    private getMediaConstraints(deviceId?: string): MediaStreamConstraints {
        if (this.isAudioOnlyCall()) {
            // Audio-only call: mic only, no video
            return {
                video: false,
                audio: deviceId ? { deviceId } : true
            };
        } else {
            // Video call: both camera and mic
            return {
                video: deviceId ? { deviceId } : true,
                audio: true
            };
        }
    }

    // ==================== Initialization ====================

    private initializeDeviceSelection() {
        this.selectedCamera = this.deviceService.selectedCamera();
        this.selectedMic = this.deviceService.selectedMic();
        this.selectedSpeaker = this.deviceService.selectedSpeaker();
    }

    /** Read meeting details from router state */
    readRoutedMeetingDetail() {
        const state = history.state;

        if (state?.id) {
            this.meetingId = state.id;
        } else if (this.queryMeetingId) {
            this.meetingId = this.queryMeetingId;
        }

        if (state?.title) {
            this.meetingTitle = state.title;
        }

        if (state?.type) {
            this.callType = state.type;
        }

        // Read joinMeeting / autoJoin parameter
        const rawJoinMeeting = state?.joinMeeting !== undefined
            ? state.joinMeeting
            : (this.route.snapshot.queryParamMap.get('joinMeeting') ?? (state?.autoJoin !== undefined ? state.autoJoin : this.route.snapshot.queryParamMap.get('autoJoin')));
        this.autoJoin = this.parseBooleanParam(rawJoinMeeting) === true;

        // Read mic parameter (0 = off, 1 = on)
        const rawMic = state?.mic !== undefined
            ? state.mic
            : this.route.snapshot.queryParamMap.get('mic');
        this.micParam = this.parseBooleanParam(rawMic);

        // Read camera parameter (0 = off, 1 = on)
        const rawCamera = state?.camera !== undefined
            ? state.camera
            : this.route.snapshot.queryParamMap.get('camera');
        this.cameraParam = this.parseBooleanParam(rawCamera);

        // Fallback to nav service if state is not available
        if (!this.meetingId || !this.meetingTitle) {
            const meetingDetail = this.nav.getValue();
            if (meetingDetail) {
                this.meetingId = this.meetingId || meetingDetail.meetingId;
                this.meetingTitle = this.meetingTitle || meetingDetail.title;
                this.isValidMeetingId = true;
            }
        } else {
            this.isValidMeetingId = true;
        }
    }

    private subscribeToPermissions() {
        if (this.subscription) {
            this.subscription.unsubscribe();
        }
        this.subscription = this.mediaPerm.permissions$.subscribe(permissions => {
            this.permissions = permissions;
            const hasCamera = (this.deviceService.cameras()?.length || 0) > 0;
            const wantsVideo = this.meetingService.isCameraOn();

            const hasRequiredPermissions = this.isAudioOnlyCall() || !wantsVideo || !hasCamera
                ? permissions.microphone === 'granted'
                : permissions.camera === 'granted' && permissions.microphone === 'granted';

            // Auto-join ONLY if joinMeeting (autoJoin) is explicitly enabled
            if (this.autoJoin && hasRequiredPermissions && !this.autoJoinTriggered) {
                this.autoJoinTriggered = true;
                setTimeout(() => {
                    if (!this.meetingService.inMeeting()) {
                        this.joinRoom();
                    }
                }, 100);
                return;
            }

            // Auto-show permission modal if permissions are denied
            if ((wantsVideo && hasCamera && permissions.camera === 'denied') || permissions.microphone === 'denied') {
                setTimeout(() => this.showPermissionModal(), 500);
            }
            // Auto-select first device when permissions are granted
            else if ((!wantsVideo || !hasCamera || permissions.camera === 'granted') && permissions.microphone === 'granted') {
                setTimeout(() => this.autoSelectDevices(), 500);
            }
        });
    }

    /** Auto-select first available device for camera, mic, and speaker */
    private autoSelectDevices() {
        // Auto-select first camera if not already selected
        const cameras = this.deviceService.cameras();
        if (cameras && cameras.length > 0 && !this.selectedCamera) {
            this.selectedCamera = cameras[0].deviceId;
            this.deviceService.selectedCamera.set(cameras[0].deviceId);
        }

        // Auto-select first microphone if not already selected
        const microphones = this.deviceService.microphones();
        if (microphones && microphones.length > 0 && !this.selectedMic) {
            this.selectedMic = microphones[0].deviceId;
            this.deviceService.selectedMic.set(microphones[0].deviceId);
        }

        // Auto-select first speaker if not already selected
        const speakers = this.deviceService.speakers();
        if (speakers && speakers.length > 0 && !this.selectedSpeaker) {
            this.selectedSpeaker = speakers[0].deviceId;
            this.deviceService.selectedSpeaker.set(speakers[0].deviceId);
        }
    }

    private popStateListener = (event: PopStateEvent) => {
        history.pushState(null, '', window.location.href); // push state back
        alert('You cannot navigate back.');
    };

    // ==================== Media Stream Management ====================

    /** Initialize media stream based on call type and parameters - uses centralized MeetingService */
    private async initializeMediaStream() {
        const wantsVideo = this.cameraParam !== null ? this.cameraParam : this.isVideoCall();
        const wantsMic = this.micParam !== null ? this.micParam : true;

        this.meetingService.isCameraOn.set(wantsVideo);
        this.meetingService.isMicOn.set(wantsMic);

        const stream = await this.meetingService.requestMediaPreview(
            wantsVideo,
            this.selectedCamera ?? undefined,
            this.selectedMic ?? undefined
        );

        if (stream) {
            this.attachStreamToVideo(stream);
            if (stream.getVideoTracks().length > 0) this.permissions.camera = 'granted';
            if (stream.getAudioTracks().length > 0) this.permissions.microphone = 'granted';
        }
    }

    /** Start camera & mic preview with selected devices - uses centralized MeetingService */
    async startPreview() {
        const wantsVideo = this.cameraParam !== null ? this.cameraParam : this.isVideoCall();
        const stream = await this.meetingService.requestMediaPreview(
            wantsVideo,
            this.selectedCamera ?? undefined,
            this.selectedMic ?? undefined
        );

        if (stream) {
            this.attachStreamToVideo(stream);
            if (stream.getVideoTracks().length > 0) this.permissions.camera = 'granted';
            if (stream.getAudioTracks().length > 0) this.permissions.microphone = 'granted';
        }
    }

    /** Stop preview - uses centralized MeetingService */
    async stopPreview() {
        this.meetingService.stopMediaPreview();
        this.clearVideoElement();
    }

    private attachStreamToVideo(stream?: MediaStream) {
        const mediaStream = stream || this.meetingService.previewStream();
        if (!mediaStream) return;

        setTimeout(() => {
            if (this.previewVideo?.nativeElement && mediaStream) {
                this.previewVideo.nativeElement.srcObject = mediaStream;
                this.previewVideo.nativeElement.muted = true;
                this.previewVideo.nativeElement.play().catch(e => console.warn('Preview video play warning:', e));
            }
        }, 50);
    }

    private clearVideoElement() {
        if (this.previewVideo?.nativeElement) {
            this.previewVideo.nativeElement.srcObject = null;
        }
    }

    // Removed cleanupMediaStream - now using meetingService.releaseAllMedia()

    // ==================== Room Actions ====================

    async joinRoom() {
        this.isSubmitted = true;

        // Validate permissions based on call type
        if (!this.validatePermissions()) {
            return;
        }

        // Validate user name for non-logged-in users
        if (!this.isLoggedIn && !this.userName) {
            alert("Please add your name");
            return;
        }

        // Stop the preview stream before joining - LiveKit will create its own stream
        this.meetingService.stopMediaPreview();
        this.clearVideoElement();

        this.saveUser();
        this.meetingService.meetingId = this.meetingId;
        this.meetingService.maximize();

        this.meetingService.userJoinRoom();
    }

    private validatePermissions(): boolean {
        const hasCamera = (this.deviceService.cameras()?.length || 0) > 0;
        const wantsVideo = this.meetingService.isCameraOn();

        if (this.isVideoCall() && wantsVideo && hasCamera && this.permissions.camera === 'denied') {
            alert("Please allow camera access in your browser to join with video.");
            return false;
        }

        if (this.permissions.microphone === 'denied') {
            alert("Please allow microphone access in your browser to join.");
            return false;
        }

        return true;
    }

    // ==================== Device Selection ====================

    async onCameraChange(event: any) {
        this.selectedCamera = event.target.value;
        if (this.isVideoCall()) {
            await this.startPreview();
        }
    }

    async onMicChange(event: any) {
        this.selectedMic = event.target.value;
        await this.startPreview();
    }

    onSpeakerChange(event: any) {
        this.selectedSpeaker = event.target.value;
        if (this.previewVideo?.nativeElement && typeof this.previewVideo.nativeElement.setSinkId === 'function') {
            this.previewVideo.nativeElement.setSinkId(this.selectedSpeaker!);
        }
    }

    // ==================== Toggle Controls ====================

    /** Toggle camera - uses centralized MeetingService */
    async toggleCamera() {
        this.callType = CallType.VIDEO;
        await this.meetingService.togglePreviewCamera(this.selectedCamera ?? undefined);
        this.cameraParam = this.meetingService.isCameraOn();

        // Re-attach stream to video element
        const stream = this.meetingService.previewStream();
        if (stream && this.meetingService.isCameraOn()) {
            this.attachStreamToVideo(stream);
        } else {
            this.clearVideoElement();
        }
    }

    /** Toggle mic - uses centralized MeetingService */
    async toggleMic() {
        await this.meetingService.togglePreviewMic(this.selectedMic ?? undefined);
        this.micParam = this.meetingService.isMicOn();
    }

    // ==================== User Management ====================

    private saveUser() {
        let user: SessionUser;

        const isCameraOn = this.cameraParam !== null
            ? this.cameraParam
            : (this.isVideoCall() ? this.meetingService.isCameraOn() : false);

        const isMicOn = this.micParam !== null
            ? this.micParam
            : this.meetingService.isMicOn();

        if (this.local.isLoggedIn()) {
            user = this.local.getUser() || {} as SessionUser;
            user.isCameraOn = isCameraOn;
            user.isMicOn = isMicOn;
        } else {
            const existingUser = this.local.getUser();
            user = {
                userId: existingUser?.userId || ('guest_' + Math.random().toString(36).substring(2, 9)),
                isMicOn: isMicOn,
                isCameraOn: isCameraOn,
                firstName: this.userName,
                isLogin: false,
            };
        }

        this.local.setUser(user);
        this.meetingService.isCameraOn.set(isCameraOn);
        this.meetingService.isMicOn.set(isMicOn);
    }

    // ==================== Navigation ====================

    navToDahsboard() {
        this.nav.navigate(ChatPage, null);
    }
}
