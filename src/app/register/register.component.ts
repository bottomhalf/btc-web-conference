import { CommonModule } from '@angular/common';
import { Component, OnInit } from '@angular/core';
import { FormsModule, ReactiveFormsModule, FormBuilder, FormGroup, Validators } from '@angular/forms';
import { iNavigation } from '../providers/storage/iNavigation';
import { HttpService } from '../providers/services/http.service';
import { Router } from '@angular/router';
import { LandingPage } from '../models/constant';
import {
  MessageDialogComponent,
  MessageDialogType,
} from '../shared/components/message-dialog/message-dialog.component';

@Component({
  selector: 'app-register',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, MessageDialogComponent],
  templateUrl: './register.component.html',
  styleUrl: './register.component.css'
})
export class RegisterComponent implements OnInit {
  registerForm!: FormGroup;
  isSubmitted: boolean = false;
  isLoading: boolean = false;
  dialogOpen: boolean = false;
  dialogType: MessageDialogType = 'info';
  dialogTitle: string = '';
  dialogMessage: string = '';
  private redirectHomeOnConfirm: boolean = false;

  constructor(
    private fb: FormBuilder,
    private nav: iNavigation,
    private httpService: HttpService,
    private router: Router
  ) { }

  ngOnInit(): void {
    this.registerForm = this.fb.group({
      firstName: ['', [Validators.required]],
      lastName: ['', [Validators.required]],
      email: ['', [Validators.required, Validators.email]],
      mobile: ['', [Validators.required]]
    });
  }

  goBack() {
    this.nav.navigate('login', null);
  }

  goToOrganizationRegister(): void {
    this.router.navigate(['/register-organization']);
  }

  onDialogConfirm(): void {
    const shouldRedirect = this.redirectHomeOnConfirm;
    this.dialogOpen = false;
    this.redirectHomeOnConfirm = false;
    if (shouldRedirect) {
      this.router.navigate([`/${LandingPage}`]);
    }
  }

  private showDialog(type: MessageDialogType, title: string, message: string, redirectHome: boolean): void {
    this.dialogType = type;
    this.dialogTitle = title;
    this.dialogMessage = message;
    this.redirectHomeOnConfirm = redirectHome;
    this.dialogOpen = true;
  }

  register() {
    this.isSubmitted = true;
    if (this.registerForm.invalid || this.isLoading) {
      return;
    }

    this.isLoading = true;
    const raw = this.registerForm.value;
    const user = {
      firstName: (raw.firstName || '').trim(),
      lastName: (raw.lastName || '').trim(),
      mobile: (raw.mobile || '').trim(),
      email: (raw.email || '').trim(),
    };

    this.httpService.post("users/register", user, { maxRetries: 0, timeoutMs: 60000 }).then((res: any) => {
      this.isLoading = false;
      const isOk =
        res?.isSuccess === true ||
        res?.httpStatusCode == 200 ||
        res?.httpStatusCode == 201 ||
        Boolean(res?.id || res?.email);

      if (isOk) {
        this.showDialog(
          'success',
          'Registration Successful',
          'Your account has been created. Please check your email for login details.',
          true
        );
      } else {
        const errMsg =
          res?.responseBody?.httpStatusMessage ||
          res?.httpStatusMessage ||
          res?.message ||
          res?.errorMessage ||
          "Registration failed. Please try again.";
        this.showDialog('error', 'Registration Failed', errMsg, false);
      }
    }).catch(e => {
      this.isLoading = false;
      const errMsg =
        e?.error?.httpStatusMessage ||
        e?.httpStatusMessage ||
        e?.message ||
        "Registration failed. Please try again.";
      this.showDialog('error', 'Registration Failed', errMsg, false);
    });
  }
}
