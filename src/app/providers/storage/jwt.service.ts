import { Injectable } from '@angular/core';
import { AccessToken, BTCUSer, LoginDetailKey } from '../../models/constant';
import { LoginDetail } from '../../models/model';

@Injectable({
  providedIn: 'root'
})
export class JwtService {
  constructor() { }

  getJwtToken() {
    let Token = localStorage.getItem(AccessToken);
    return Token;
  }

  setJwtToken(token: string) {
    if (token !== null && token !== undefined && token !== '') {
      localStorage.setItem(AccessToken, token);
    }
  }

  private normalizeLoginDetail(res: any): LoginDetail {
    return {
      loginId: res?.loginId !== undefined && res?.loginId !== null ? String(res.loginId) : undefined,
      userId: res?.userId !== undefined && res?.userId !== null ? String(res.userId) : undefined,
      code: res?.code ?? undefined,
      email: res?.email ?? undefined,
      isActive: res?.isActive ?? null,
      organizationId:
        res?.organizationId !== undefined && res?.organizationId !== null
          ? Number(res.organizationId)
          : null,
      firstName: res?.firstName ?? undefined,
      lastName: res?.lastName ?? undefined,
      mobile: res?.mobile ?? undefined,
      designation: res?.designation ?? undefined,
      departmentId:
        res?.departmentId !== undefined && res?.departmentId !== null
          ? Number(res.departmentId)
          : null,
      reportingManagerId:
        res?.reportingManagerId !== undefined && res?.reportingManagerId !== null
          ? Number(res.reportingManagerId)
          : null,
      joiningDate: res?.joiningDate ?? null,
      employmentType: res?.employmentType ?? undefined,
      isOrganizationAdmin: res?.isOrganizationAdmin ?? null,
      gender: res?.gender ?? undefined,
      isLogin: true,
    };
  }

  setLoginDetail(res: LoginDetail | any, outerAccessToken?: string): boolean {
    if (res !== undefined && res !== null) {
      const token = (res.token || outerAccessToken || '').trim();
      const existingToken = this.getJwtToken();
      this.removeJwtToken();

      if (token) {
        this.setJwtToken(token);
      } else if (existingToken) {
        this.setJwtToken(existingToken);
      }

      const loginDetail = this.normalizeLoginDetail(res);
      sessionStorage.setItem(LoginDetailKey, JSON.stringify(loginDetail));

      const sessionUser = {
        ...res,
        ...loginDetail,
        password: '',
        token: '',
        isLogin: true,
      };
      localStorage.setItem(BTCUSer, JSON.stringify(sessionUser));
      return true;
    }

    return false;
  }

  getLoginDetail(): LoginDetail | null {
    try {
      const raw = sessionStorage.getItem(LoginDetailKey);
      if (!raw) return null;
      return JSON.parse(raw) as LoginDetail;
    } catch {
      return null;
    }
  }

  removeJwtToken() {
    localStorage.removeItem(AccessToken);
    localStorage.removeItem(BTCUSer);
    sessionStorage.removeItem(LoginDetailKey);
  }
}
