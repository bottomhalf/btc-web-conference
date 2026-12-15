import { Routes, UrlSegment } from "@angular/router";
import { authGuard, guestGuard, idbInspectorMatchGuard } from "./providers/auth.guard";
import { SplashComponent } from "./splash/splash.component";
// Import our new fallback component
import { UnderConstructionComponent } from "./shared/components/under-construction/under-construction.component";
import { PrivacyPolicyComponent } from "./pages/privacy-policy/privacy-policy.component";
import { AccountDeletionComponent } from "./pages/account-deletion/account-deletion.component";
import { HelpCenterComponent } from "./pages/help-center/help-center.component";

// Custom route matcher
export function btcRouteMatcher(segments: UrlSegment[]) {
  const fullPath = segments.map(s => s.path).join('');

  // Regex: starts with btc, must have exactly 3 hyphens
  const pattern = /^btc-[^-]+-[^-]+$/;

  if (pattern.test(fullPath)) {
    return {
      consumed: segments
    };
  }
  return null;
}

export const routes: Routes = [
  {
    path: '',
    component: SplashComponent,
  },
  {
    path: 'home',
    loadComponent: () =>
      import('./landing/landing.component').then(c => c.LandingComponent),
  },
  {
    path: 'leadership/:role',
    loadComponent: () =>
      import('./leadership/leadership.component').then(c => c.LeadershipComponent),
  },
  {
    path: 'login',
    loadComponent: () =>
      import('./login/login.component').then(c => c.LoginComponent),
    canActivate: [guestGuard],
  },
  {
    path: 'register',
    loadComponent: () =>
      import('./register/register.component').then(c => c.RegisterComponent),
    canActivate: [guestGuard],
  },
  {
    path: 'register-organization',
    loadComponent: () =>
      import('./organization-register/organization-register.component').then(
        c => c.OrganizationRegisterComponent
      ),
    canActivate: [guestGuard],
  },
  {
    path: 'btc',
    loadComponent: () =>
      import('./layout/layout.component').then(c => c.LayoutComponent),
    canActivate: [authGuard],
    canActivateChild: [authGuard],
    children: [
      {
        path: 'dashboard',
        loadComponent: () =>
          import('./dashboard/dashboard.component').then(c => c.DashboardComponent),
      },
      {
        path: 'in-meeting-room',
        loadComponent: () =>
          import('./in-meeting-room/in-meeting-room.component').then(c => c.InMeetingRoomComponent),
      },
      {
        path: 'meeting/:id',
        loadComponent: () =>
          import('./meeting/meeting.component').then(c => c.MeetingComponent),
      },
      {
        path: 'meeting-room/:id',
        loadComponent: () =>
          import('./meeting-room/meeting-room.component').then(c => c.MeetingRoomComponent),
      },
      {
        path: 'chat',
        loadComponent: () =>
          import('./chat/chat.component').then(c => c.ChatComponent),
      },
      {
        path: 'chat/create-group',
        loadComponent: () =>
          import('./chat/create-group/create-group.component').then(c => c.CreateGroupComponent),
      },
      {
        path: 'calendar',
        loadComponent: () =>
          import('./calendar/calendar.component').then(c => c.CalendarComponent),
      },
      {
        path: 'monitor-dashboard',
        loadComponent: () =>
          import('./monitor-dashboard/monitor-dashboard.component').then(c => c.MonitorDashboardComponent),
      },
      {
        path: 'profile',
        loadComponent: () =>
          import('./profile/profile.component').then(c => c.ProfileComponent),
      },
      {
        path: 'manage',
        loadComponent: () =>
          import('./manage/manage.component').then(c => c.ManageComponent),
      },
      {
        path: 'idb-inspector',
        canMatch: [idbInspectorMatchGuard],
        loadChildren: () =>
          import('./idb-inspector/idb-inspector.routes').then(m => m.IDB_INSPECTOR_ROUTES),
      },
      {
        path: 'edit-meeting/:id',
        loadComponent: () =>
          import('./meeting-edit/meeting-edit.component').then(c => c.MeetingEditComponent),
      },
      {
        path: 'edit-meeting',
        loadComponent: () =>
          import('./meeting-edit/meeting-edit.component').then(c => c.MeetingEditComponent),
      }
    ],
  },

  // ==========================================================================
  // New Internal Link Routes Redirecting to Fallback
  // ==========================================================================
  { path: 'pricing', component: UnderConstructionComponent },
  { path: 'security', component: UnderConstructionComponent },
  { path: 'integrations', component: UnderConstructionComponent },
  { path: 'blog', component: UnderConstructionComponent },
  { path: 'careers', component: UnderConstructionComponent },
  // You can change this to a real component when your Contact form layout is ready!

  // ==========================================================================
  //  New Legal Link Routes Redirecting to Fallback
  // ==========================================================================
  { path: 'privacy-policy', component: PrivacyPolicyComponent },
  { path: 'account-deletion', component: AccountDeletionComponent },
  { path: 'help-center', component: HelpCenterComponent },
  { path: 'terms-of-service', component: UnderConstructionComponent },
  { path: 'cookie-policy', component: UnderConstructionComponent },
  { path: 'under-construction', component: UnderConstructionComponent },

  // ==========================================================================
  // Wildcard Route: Catches any unmapped broken paths and safely shows construction fallback
  // ==========================================================================
  { path: '**', component: UnderConstructionComponent }
];