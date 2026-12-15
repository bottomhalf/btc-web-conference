import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';
import { BTCUSer, LoginDetailKey } from '../../models/constant';
import { LoginDetail, SessionUser } from '../../models/model';

@Injectable({
  providedIn: 'root'
})
export class LocalService {
  readonly userChanged$ = new Subject<SessionUser>();

  constructor() { }

  setUser(user: SessionUser) {
    localStorage.setItem(BTCUSer, JSON.stringify(user));
    this.userChanged$.next(this.getUser());
  }

  private readSessionLoginDetail(): LoginDetail | null {
    try {
      const sessionRaw = sessionStorage.getItem(LoginDetailKey);
      return sessionRaw ? (JSON.parse(sessionRaw) as LoginDetail) : null;
    } catch {
      return null;
    }
  }

  setLoginDetail(detail: LoginDetail): void {
    if (!detail) return;
    const existing = this.readSessionLoginDetail();
    const incomingOrgId =
      detail.organizationId !== undefined && detail.organizationId !== null && Number(detail.organizationId) > 0
        ? Number(detail.organizationId)
        : null;
    const existingOrgId =
      existing?.organizationId !== undefined &&
      existing?.organizationId !== null &&
      Number(existing.organizationId) > 0 &&
      (!detail.userId || !existing.userId || String(detail.userId) === String(existing.userId))
        ? Number(existing.organizationId)
        : null;

    const sanitized: LoginDetail = {
      ...detail,
      organizationId: incomingOrgId ?? existingOrgId ?? null,
      password: '',
      token: '',
      isLogin: detail.isLogin ?? true,
    };
    sessionStorage.setItem(LoginDetailKey, JSON.stringify(sanitized));
    this.userChanged$.next(this.getUser());
  }

  getLoginDetail(): LoginDetail | null {
    try {
      const sessionRaw = sessionStorage.getItem(LoginDetailKey);
      if (sessionRaw) {
        return JSON.parse(sessionRaw) as LoginDetail;
      }

      // If user opened a new browser tab, hydrate sessionStorage from persisted BTCUser
      const localRaw = localStorage.getItem(BTCUSer);
      if (localRaw) {
        const parsed = JSON.parse(localRaw) as LoginDetail;
        if (parsed && (parsed.userId || parsed.email)) {
          this.setLoginDetail(parsed);
          return parsed;
        }
      }
    } catch {
      // Ignore malformed storage JSON
    }
    return null;
  }

  getUser(): SessionUser {
    let localUser: Partial<SessionUser> = {};
    try {
      const userJson = localStorage.getItem(BTCUSer);
      if (userJson) {
        localUser = JSON.parse(userJson) || {};
      }
    } catch {
      localUser = {};
    }

    const sessionDetail = this.getLoginDetail();
    if (!sessionDetail && Object.keys(localUser).length === 0) {
      return null as any;
    }

    return {
      ...(localUser as SessionUser),
      ...(sessionDetail || {}),
      isMicOn: Boolean(localUser.isMicOn),
      isCameraOn: Boolean(localUser.isCameraOn),
    };
  }

  setMicStatus(isMicOn: boolean) {
    var user = this.getUser();
    if (user) {
      user.isMicOn = isMicOn;
      this.setUser(user);
    }
  }

  setCameraStatus(isCameraOn: boolean) {
    var user = this.getUser();
    if (user) {
      user.isCameraOn = isCameraOn;
      this.setUser(user);
    }
  }

  isLoggedIn(): boolean {
    const detail = this.getLoginDetail();
    if (detail && detail.isLogin === true) {
      return true;
    }
    const user = this.getUser();
    return Boolean(user && user.isLogin === true);
  }

  isValidUser(): boolean {
    const user = this.getUser();
    return Boolean(user && (user.firstName || user.email || user.userId));
  }

  getBrowserName(): string {
    const userAgent = navigator.userAgent;

    if (/edg/i.test(userAgent)) {
      return 'Edge';
    } else if (/chrome|chromium|crios/i.test(userAgent)) {
      return 'Chrome';
    } else if (/firefox|fxios/i.test(userAgent)) {
      return 'Firefox';
    } else if (/safari/i.test(userAgent) && !/chrome|crios|android/i.test(userAgent)) {
      return 'Safari';
    } else if (/opr\//i.test(userAgent)) {
      return 'Opera';
    } else if (/msie|trident/i.test(userAgent)) {
      return 'Internet Explorer';
    } else {
      return 'Unknown';
    }
  }
}
