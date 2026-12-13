import { CommonModule } from '@angular/common';
import { Component, EventEmitter, HostListener, Input, Output } from '@angular/core';

export type MessageDialogType = 'success' | 'error' | 'warning' | 'info';

@Component({
  selector: 'app-message-dialog',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './message-dialog.component.html',
  styleUrl: './message-dialog.component.css',
})
export class MessageDialogComponent {
  @Input() open = false;
  @Input() type: MessageDialogType = 'info';
  @Input() title = '';
  @Input() message = '';
  @Input() confirmText = 'OK';
  @Input() cancelText = '';
  @Input() closeOnBackdrop = false;

  @Output() confirmed = new EventEmitter<void>();
  @Output() cancelled = new EventEmitter<void>();

  getResolvedTitle(): string {
    if (this.title) return this.title;
    switch (this.type) {
      case 'success':
        return 'Success';
      case 'error':
        return 'Something went wrong';
      case 'warning':
        return 'Warning';
      default:
        return 'Notice';
    }
  }

  onBackdropClick(): void {
    if (!this.open || !this.closeOnBackdrop) return;
    this.onCancel();
  }

  onConfirm(): void {
    this.confirmed.emit();
  }

  onCancel(): void {
    if (this.cancelText) {
      this.cancelled.emit();
    } else {
      this.confirmed.emit();
    }
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.open && this.closeOnBackdrop) {
      this.onCancel();
    }
  }
}
