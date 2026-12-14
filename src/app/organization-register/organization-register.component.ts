import { CommonModule } from '@angular/common';
import { Component, OnInit } from '@angular/core';
import {
  AbstractControl,
  FormBuilder,
  FormGroup,
  FormsModule,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { LandingPage, Login } from '../models/constant';
import {
  BillingCycle,
  OrganizationDetailsRequest,
  OrganizationRequest,
} from '../models/organization.model';
import { HttpService } from '../providers/services/http.service';
import {
  MessageDialogComponent,
  MessageDialogType,
} from '../shared/components/message-dialog/message-dialog.component';

type WizardStep = 1 | 2 | 3;

@Component({
  selector: 'app-organization-register',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, RouterLink, MessageDialogComponent],
  templateUrl: './organization-register.component.html',
  styleUrl: './organization-register.component.css',
})
export class OrganizationRegisterComponent implements OnInit {
  orgForm!: FormGroup;
  currentStep: WizardStep = 1;
  stepAttempted: Record<WizardStep, boolean> = { 1: false, 2: false, 3: false };

  isLoading = false;
  showPassword = false;
  showConfirmPassword = false;
  showOptionalDetails = false;
  private codeManuallyEdited = false;
  private usernameManuallyEdited = false;

  dialogOpen = false;
  dialogType: MessageDialogType = 'info';
  dialogTitle = '';
  dialogMessage = '';
  private redirectToLoginOnConfirm = false;

  selectedPlanCode: string | null = null;
  selectedBillingCycle: BillingCycle = 'MONTHLY';

  readonly steps: Array<{ id: WizardStep; label: string; caption: string; icon: string }> = [
    { id: 1, label: 'Organization', caption: 'Workspace identity', icon: 'fa-building' },
    { id: 2, label: 'Admin Profile', caption: 'Primary contact', icon: 'fa-user-tie' },
    { id: 3, label: 'Security', caption: 'Password & details', icon: 'fa-shield-alt' },
  ];

  readonly organizationTypes: string[] = [
    'PRIVATE_LIMITED',
    'STARTUP',
    'ENTERPRISE',
    'EDUCATIONAL',
    'HEALTHCARE',
    'GOVERNMENT',
    'NON_PROFIT',
    'OTHER',
  ];

  readonly industries: string[] = [
    'IT & Software',
    'SaaS & Cloud',
    'Finance & Banking',
    'Healthcare',
    'Education',
    'Consulting',
    'E-Commerce & Retail',
    'Manufacturing',
    'Media & Entertainment',
    'Other',
  ];

  readonly languages: Array<{ value: string; label: string }> = [
    { value: 'en', label: 'English (en)' },
    { value: 'hi', label: 'Hindi (hi)' },
    { value: 'ar', label: 'Arabic (ar)' },
    { value: 'fr', label: 'French (fr)' },
    { value: 'de', label: 'German (de)' },
    { value: 'es', label: 'Spanish (es)' },
  ];

  readonly timezones: Array<{ value: string; label: string }> = [
    { value: 'Asia/Kolkata', label: 'Asia/Kolkata (IST, UTC+05:30)' },
    { value: 'UTC', label: 'UTC (Coordinated Universal Time)' },
    { value: 'America/New_York', label: 'America/New_York (EST/EDT)' },
    { value: 'America/Chicago', label: 'America/Chicago (CST/CDT)' },
    { value: 'America/Los_Angeles', label: 'America/Los_Angeles (PST/PDT)' },
    { value: 'Europe/London', label: 'Europe/London (GMT/BST)' },
    { value: 'Europe/Berlin', label: 'Europe/Berlin (CET/CEST)' },
    { value: 'Asia/Dubai', label: 'Asia/Dubai (GST, UTC+04:00)' },
    { value: 'Asia/Singapore', label: 'Asia/Singapore (SGT, UTC+08:00)' },
    { value: 'Asia/Tokyo', label: 'Asia/Tokyo (JST, UTC+09:00)' },
    { value: 'Australia/Sydney', label: 'Australia/Sydney (AEST/AEDT)' },
  ];

  private readonly stepControls: Record<WizardStep, string[]> = {
    1: [
      'organizationName',
      'organizationCode',
      'organizationType',
      'industry',
      'website',
      'orgEmail',
      'countryCode',
      'phoneNumber',
      'timezone',
      'defaultLanguage',
    ],
    2: ['firstName', 'lastName', 'email', 'mobile', 'username'],
    3: ['password', 'confirmPassword', 'billingEmail', 'supportEmail'],
  };

  constructor(
    private readonly fb: FormBuilder,
    private readonly httpService: HttpService,
    private readonly router: Router,
    private readonly route: ActivatedRoute
  ) {}

  ngOnInit(): void {
    const planParam = String(this.route.snapshot.queryParamMap.get('plan') || '')
      .trim()
      .toUpperCase();
    const cycleParam = String(this.route.snapshot.queryParamMap.get('cycle') || '')
      .trim()
      .toUpperCase();
    if (planParam) {
      this.selectedPlanCode = planParam;
    }
    if (cycleParam === 'YEARLY' || cycleParam === 'MONTHLY') {
      this.selectedBillingCycle = cycleParam;
    }

    const detectedTz = this.detectTimezone();

    this.orgForm = this.fb.group(
      {
        // Step 1: Organizations table fields
        organizationName: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(250)]],
        organizationCode: [
          '',
          [
            Validators.required,
            Validators.minLength(2),
            Validators.maxLength(20),
            Validators.pattern(/^[A-Za-z0-9]+$/),
          ],
        ],
        organizationType: ['PRIVATE_LIMITED'],
        industry: ['IT & Software'],
        website: ['', [Validators.maxLength(250)]],
        orgEmail: ['', [Validators.email, Validators.maxLength(250)]],
        countryCode: ['+91', [Validators.maxLength(5)]],
        phoneNumber: ['', [Validators.maxLength(30)]],
        timezone: [detectedTz, [Validators.required]],
        defaultLanguage: ['en', [Validators.required]],

        // Step 2: AdminRequest fields
        firstName: ['', [Validators.required, Validators.maxLength(150)]],
        lastName: ['', [Validators.required, Validators.maxLength(150)]],
        email: ['', [Validators.required, Validators.email, Validators.maxLength(150)]],
        mobile: ['', [Validators.required, Validators.pattern(/^[+0-9()\-\s]{7,20}$/)]],
        username: ['', [Validators.maxLength(100)]],

        // Step 3: Password + Optional OrganizationDetailsRequest
        password: ['', [Validators.required, Validators.minLength(8), Validators.maxLength(100)]],
        confirmPassword: ['', [Validators.required]],
        legalName: ['', [Validators.maxLength(250)]],
        registrationNumber: ['', [Validators.maxLength(100)]],
        taxIdentificationNumber: ['', [Validators.maxLength(100)]],
        gstNumber: ['', [Validators.maxLength(30)]],
        addressLine1: ['', [Validators.maxLength(250)]],
        addressLine2: ['', [Validators.maxLength(250)]],
        city: ['', [Validators.maxLength(100)]],
        state: ['', [Validators.maxLength(100)]],
        postalCode: ['', [Validators.maxLength(20)]],
        country: ['India', [Validators.maxLength(100)]],
        billingEmail: ['', [Validators.email, Validators.maxLength(250)]],
        supportEmail: ['', [Validators.email, Validators.maxLength(250)]],
        description: ['', [Validators.maxLength(1000)]],
      },
      { validators: this.passwordMatchValidator }
    );
  }

  private detectTimezone(): string {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (tz && this.timezones.some((t) => t.value === tz)) {
        return tz;
      }
    } catch {
      // Fallback to Asia/Kolkata when Intl is unavailable
    }
    return 'Asia/Kolkata';
  }

  private passwordMatchValidator(group: AbstractControl): ValidationErrors | null {
    const password = group.get('password')?.value || '';
    const confirm = group.get('confirmPassword')?.value || '';
    if (!confirm) return null;
    return password === confirm ? null : { passwordMismatch: true };
  }

  private isStepValid(step: WizardStep): boolean {
    const controlsValid = this.stepControls[step].every((name) => {
      const ctrl = this.orgForm.get(name);
      return ctrl ? ctrl.valid : true;
    });
    if (!controlsValid) return false;
    if (step === 3 && this.orgForm.hasError('passwordMismatch')) {
      return false;
    }
    return true;
  }

  private markStepTouched(step: WizardStep): void {
    this.stepAttempted[step] = true;
    for (const name of this.stepControls[step]) {
      this.orgForm.get(name)?.markAsTouched();
    }
  }

  isStepAttempted(step: WizardStep): boolean {
    return this.stepAttempted[step];
  }

  nextStep(): void {
    this.markStepTouched(this.currentStep);
    if (!this.isStepValid(this.currentStep)) {
      return;
    }
    if (this.currentStep < 3) {
      this.currentStep = (this.currentStep + 1) as WizardStep;
    }
  }

  prevStep(): void {
    if (this.currentStep > 1) {
      this.currentStep = (this.currentStep - 1) as WizardStep;
    }
  }

  goToStep(target: WizardStep): void {
    if (target === this.currentStep || this.isLoading) return;
    if (target < this.currentStep) {
      this.currentStep = target;
      return;
    }

    for (let s = 1; s < target; s++) {
      const step = s as WizardStep;
      this.markStepTouched(step);
      if (!this.isStepValid(step)) {
        this.currentStep = step;
        return;
      }
    }
    this.currentStep = target;
  }

  onOrganizationNameInput(): void {
    if (this.codeManuallyEdited) return;
    const rawName = String(this.orgForm.get('organizationName')?.value || '');
    const suggested = this.deriveOrgCode(rawName);
    this.orgForm.get('organizationCode')?.setValue(suggested, { emitEvent: false });
  }

  onOrganizationCodeInput(): void {
    const ctrl = this.orgForm.get('organizationCode');
    const clean = String(ctrl?.value || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 20);
    ctrl?.setValue(clean, { emitEvent: false });
    this.codeManuallyEdited = clean.length > 0;
  }

  onAdminNameOrEmailInput(): void {
    if (this.usernameManuallyEdited) return;
    const first = String(this.orgForm.get('firstName')?.value || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
    const last = String(this.orgForm.get('lastName')?.value || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
    const suggested = [first, last].filter(Boolean).join('.');
    this.orgForm.get('username')?.setValue(suggested, { emitEvent: false });
  }

  onUsernameInput(): void {
    const val = String(this.orgForm.get('username')?.value || '').trim();
    this.usernameManuallyEdited = val.length > 0;
  }

  private deriveOrgCode(name: string): string {
    const words = name
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);

    if (words.length === 0) return '';
    if (words.length === 1) {
      return words[0].slice(0, 4);
    }

    const initials = words.map((w) => w[0]).join('');
    if (initials.length >= 3) {
      return initials.slice(0, 5);
    }
    return (words[0].slice(0, 2) + words[1].slice(0, 2)).slice(0, 5);
  }

  private optionalText(value: unknown): string | undefined {
    const trimmed = String(value ?? '').trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }

  private buildOptionalDetails(raw: any): OrganizationDetailsRequest | undefined {
    if (!this.showOptionalDetails) {
      return undefined;
    }

    const details: OrganizationDetailsRequest = {
      legalName: this.optionalText(raw.legalName),
      registrationNumber: this.optionalText(raw.registrationNumber),
      taxIdentificationNumber: this.optionalText(raw.taxIdentificationNumber),
      gstNumber: this.optionalText(raw.gstNumber),
      addressLine1: this.optionalText(raw.addressLine1),
      addressLine2: this.optionalText(raw.addressLine2),
      city: this.optionalText(raw.city),
      state: this.optionalText(raw.state),
      postalCode: this.optionalText(raw.postalCode),
      country: this.optionalText(raw.country),
      billingEmail: this.optionalText(raw.billingEmail)?.toLowerCase(),
      supportEmail: this.optionalText(raw.supportEmail)?.toLowerCase(),
      description: this.optionalText(raw.description),
    };

    const hasAnyValue = Object.values(details).some((v) => v !== undefined);
    return hasAnyValue ? details : undefined;
  }

  get sampleEmployeeCode(): string {
    const code = String(this.orgForm?.get('organizationCode')?.value || '').trim().toUpperCase();
    return `${code || 'ORG'}00001`;
  }

  get adminFullNamePreview(): string {
    const first = String(this.orgForm?.get('firstName')?.value || '').trim();
    const last = String(this.orgForm?.get('lastName')?.value || '').trim();
    return `${first} ${last}`.trim() || 'Admin';
  }

  goHome(): void {
    this.router.navigate([`/${LandingPage}`]);
  }

  onDialogConfirm(): void {
    const shouldGoLogin = this.redirectToLoginOnConfirm;
    this.dialogOpen = false;
    this.redirectToLoginOnConfirm = false;
    if (shouldGoLogin) {
      this.router.navigate([`/${Login}`]);
    }
  }

  private showDialog(
    type: MessageDialogType,
    title: string,
    message: string,
    redirectToLogin: boolean
  ): void {
    this.dialogType = type;
    this.dialogTitle = title;
    this.dialogMessage = message;
    this.redirectToLoginOnConfirm = redirectToLogin;
    this.dialogOpen = true;
  }

  async submitOrganization(): Promise<void> {
    if (this.currentStep < 3) {
      this.nextStep();
      return;
    }

    this.markStepTouched(1);
    this.markStepTouched(2);
    this.markStepTouched(3);

    if (!this.isStepValid(1)) {
      this.currentStep = 1;
      return;
    }
    if (!this.isStepValid(2)) {
      this.currentStep = 2;
      return;
    }
    if (this.orgForm.invalid || this.isLoading) {
      return;
    }

    this.isLoading = true;
    const raw = this.orgForm.value;
    const orgCode = String(raw.organizationCode || '').trim().toUpperCase();
    const adminEmail = String(raw.email || '').trim().toLowerCase();
    const details = this.buildOptionalDetails(raw);

    const payload: OrganizationRequest = {
      organizationName: String(raw.organizationName || '').trim(),
      organizationCode: orgCode,
      organizationType: this.optionalText(raw.organizationType),
      industry: this.optionalText(raw.industry),
      website: this.optionalText(raw.website),
      email: this.optionalText(raw.orgEmail)?.toLowerCase() || adminEmail,
      countryCode: this.optionalText(raw.countryCode),
      phoneNumber: this.optionalText(raw.phoneNumber) || String(raw.mobile || '').trim(),
      timezone: String(raw.timezone || 'Asia/Kolkata').trim(),
      defaultLanguage: String(raw.defaultLanguage || 'en').trim(),
      status: 'ACTIVE',
      planCode: this.selectedPlanCode || 'STARTER',
      billingCycle: this.selectedBillingCycle,
      admin: {
        firstName: String(raw.firstName || '').trim(),
        lastName: String(raw.lastName || '').trim(),
        email: adminEmail,
        mobile: String(raw.mobile || '').trim(),
        password: String(raw.password || ''),
        username: this.optionalText(raw.username) || adminEmail,
      },
      ...(details ? { details } : {}),
    };

    try {
      const res: any = await this.httpService.post('organizations/create', payload, {
        maxRetries: 0,
        timeoutMs: 60000,
      });
      this.isLoading = false;

      const body = res?.responseBody;
      const isOk =
        res?.isSuccess === true ||
        res?.httpStatusCode == 200 ||
        res?.httpStatusCode == 201 ||
        Boolean(body?.organizationId || res?.organizationId);

      if (isOk) {
        const createdOrgName = body?.organizationName || payload.organizationName;
        const createdCode = body?.organizationCode || orgCode;
        this.showDialog(
          'success',
          'Organization Registered',
          `${createdOrgName} (${createdCode}) and your Admin account (${payload.admin.email}) are ready. Sign in now to manage your organization profile, departments, and users.`,
          true
        );
      } else {
        const errMsg =
          body?.httpStatusMessage ||
          res?.httpStatusMessage ||
          res?.message ||
          res?.errorMessage ||
          'Organization registration failed. Please check your details and try again.';
        this.showDialog('error', 'Registration Failed', errMsg, false);
      }
    } catch (e: any) {
      this.isLoading = false;
      const errMsg =
        e?.error?.httpStatusMessage ||
        e?.httpStatusMessage ||
        e?.message ||
        'Unable to register organization right now. Please try again.';
      this.showDialog('error', 'Registration Failed', errMsg, false);
    }
  }
}
