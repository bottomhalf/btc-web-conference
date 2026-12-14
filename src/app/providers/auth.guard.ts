import { inject } from '@angular/core';
import { CanActivateFn, CanMatchFn } from '@angular/router';
import { LocalService } from './storage/local.service';
import { iNavigation } from './storage/iNavigation';
import { Login, ChatPage } from '../models/constant';

// Flip to true once login/JWT populates user.role / user.roles / user.permissions
// so only Admin or Developer accounts can download and open the IndexedDB Inspector module.
const ENFORCE_IDB_ROLE_GATE = false;
const IDB_INSPECTOR_ALLOWED_ROLES = new Set(['admin', 'developer', 'dev']);
const IDB_INSPECTOR_REQUIRED_PERMISSION = 'idb:inspect';

export function hasIdbInspectorAccess(local: LocalService): boolean {
  if (!local.isLoggedIn()) {
    return false;
  }
  if (!ENFORCE_IDB_ROLE_GATE) {
    return true;
  }

  const loginDetail = local.getLoginDetail();
  if (loginDetail?.isOrganizationAdmin) {
    return true;
  }

  const user = local.getUser();
  const normalizedRole = user?.role?.trim().toLowerCase();
  if (normalizedRole && IDB_INSPECTOR_ALLOWED_ROLES.has(normalizedRole)) {
    return true;
  }
  if (user?.roles?.some(r => IDB_INSPECTOR_ALLOWED_ROLES.has(r.trim().toLowerCase()))) {
    return true;
  }
  return Boolean(user?.permissions?.includes(IDB_INSPECTOR_REQUIRED_PERMISSION));
}

export const authGuard: CanActivateFn = (route, state) => {
  const local = inject(LocalService);
  const nav = inject(iNavigation);

  if (local.isLoggedIn()) {
    return true;
  } else {
    nav.navigate(Login, null);
    return false;
  }
};

export const guestGuard: CanActivateFn = (route, state) => {
  const local = inject(LocalService);
  const nav = inject(iNavigation);

  if (local.isLoggedIn()) {
    nav.navigate(ChatPage, null);
    return false;
  }
  return true;
};

export const idbInspectorMatchGuard: CanMatchFn = () => {
  const local = inject(LocalService);
  return hasIdbInspectorAccess(local);
};
