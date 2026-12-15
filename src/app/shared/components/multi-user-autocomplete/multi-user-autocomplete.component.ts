import {
  Component,
  EventEmitter,
  Input,
  Output,
  ElementRef,
  ViewChild,
  ViewChildren,
  QueryList,
  HostListener,
  OnChanges,
  SimpleChanges,
  ChangeDetectorRef
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { SearchResult } from '../../../models/search.model';

@Component({
  selector: 'app-multi-user-autocomplete',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './multi-user-autocomplete.component.html',
  styleUrl: './multi-user-autocomplete.component.css'
})
export class MultiUserAutocompleteComponent implements OnChanges {
  @Input() placeholder: string = 'Search users by name or email...';
  @Input() selectedUsers: SearchResult[] = [];
  @Input() searchResults: SearchResult[] = [];
  @Input() isLoading: boolean = false;
  @Input() currentUserId: string = '';

  @Output() searchChange = new EventEmitter<string>();
  @Output() selectedUsersChange = new EventEmitter<SearchResult[]>();

  @ViewChild('searchInput') searchInput!: ElementRef<HTMLInputElement>;
  @ViewChild('dropdownContainer') dropdownContainer?: ElementRef<HTMLElement>;
  @ViewChildren('dropdownItem') dropdownItems!: QueryList<ElementRef<HTMLElement>>;

  query: string = '';
  isOpen: boolean = false;
  selectedIndex: number = -1;
  isFocused: boolean = false;

  constructor(
    private elementRef: ElementRef<HTMLElement>,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['searchResults']) {
      const total = this.filteredResults.length;
      if (total === 0) {
        this.selectedIndex = -1;
      } else if (this.selectedIndex < 0 || this.selectedIndex >= total) {
        this.selectedIndex = 0;
      }
      this.scrollActiveItemIntoView();
    }
  }

  @HostListener('document:mousedown', ['$event'])
  onDocumentMouseDown(event: MouseEvent): void {
    if (!this.isOpen) return;
    const target = event.target as Node | null;
    if (target && !this.elementRef.nativeElement.contains(target)) {
      this.isOpen = false;
      this.isFocused = false;
      this.selectedIndex = -1;
    }
  }

  // Predefined soft color palette matching Google Meet/Teams
  readonly colors = [
    '#f28b829f', '#FDD663', '#81C995', '#AECBFA', '#D7AEFB', '#FFB300',
    '#34A853', '#4285F4', '#FBBC05', '#EA4335', '#9AA0A6', '#F6C7B6'
  ];

  getColorFromName(name: string): string {
    if (!name) return '#9AA0A6';
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
      hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    const index = Math.abs(hash) % this.colors.length;
    return this.colors[index];
  }

  getInitials(name: string): string {
    if (!name) return '';
    const words = name.trim().split(' ').slice(0, 2);
    return words.map(w => w.length > 0 ? w.charAt(0).toUpperCase() : '').join('');
  }

  get filteredResults(): SearchResult[] {
    return (this.searchResults || []); //.filter(u => u && u.userId !== this.currentUserId);
  }

  getItemId(item: any): string {
    return item?.user?.userId || item?.user?.id || item?.group?.id || item?.conversationId || item?.userId || item?.id || '';
  }

  getItemName(item: any): string {
    if (item?.user) {
      return ((item.user.firstName || '') + ' ' + (item.user.lastName || '')).trim() || item.user.username || item.user.email || 'Unknown';
    }
    if (item?.group) {
      return item.group.title || 'Group';
    }
    return item?.name || '';
  }

  getItemAvatar(item: any): string {
    return item?.user?.avatar || item?.group?.avatar || item?.avatar || '';
  }

  getItemSubtext(item: any): string {
    if (item?.user) {
      return item.user.email || 'Member';
    }
    if (item?.group) {
      return 'Group';
    }
    return item?.designation || item?.email || 'Member';
  }

  isSelected(user: SearchResult | any): boolean {
    const targetId = this.getItemId(user);
    return Boolean(targetId) && this.selectedUsers.some(u => this.getItemId(u) === targetId);
  }

  onInput(): void {
    this.selectedIndex = this.filteredResults.length > 0 ? 0 : -1;
    this.isOpen = true;
    this.searchChange.emit(this.query);
  }

  onFocus(): void {
    this.isFocused = true;
    this.isOpen = true;
    if (this.filteredResults.length > 0 && this.selectedIndex < 0) {
      this.selectedIndex = 0;
    }
  }

  onBlur(): void {
    // Keep dropdown open on blur; only close when clicking outside the component or pressing Escape
    this.isFocused = false;
  }

  onContainerClick(): void {
    this.isOpen = true;
    this.searchInput?.nativeElement?.focus();
  }

  toggleSelection(user: SearchResult, event?: Event): void {
    if (event) {
      event.stopPropagation();
    }
    if (this.isSelected(user)) {
      this.removeUser(user);
    } else {
      this.addUser(user);
    }
  }

  addUser(user: SearchResult): void {
    if (!this.isSelected(user)) {
      const updated = [...this.selectedUsers, user];
      this.selectedUsersChange.emit(updated);
    }
    this.query = '';
    this.searchChange.emit('');
    this.selectedIndex = -1;
    this.searchInput?.nativeElement?.focus();
  }

  removeUser(user: SearchResult | any, event?: Event): void {
    if (event) {
      event.stopPropagation();
    }
    const targetId = this.getItemId(user);
    const updated = this.selectedUsers.filter(u => this.getItemId(u) !== targetId);
    this.selectedUsersChange.emit(updated);
    this.searchInput?.nativeElement?.focus();
  }

  removeLastUser(event: KeyboardEvent): void {
    if (this.query === '' && this.selectedUsers.length > 0 && event.key === 'Backspace') {
      const updated = this.selectedUsers.slice(0, -1);
      this.selectedUsersChange.emit(updated);
    }
  }

  onOptionMouseMove(idx: number): void {
    if (this.selectedIndex !== idx) {
      this.selectedIndex = idx;
      this.cdr.markForCheck();
    }
  }

  @HostListener('document:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    const isInputFocused = document.activeElement === this.searchInput?.nativeElement;
    if (event.key === 'Backspace' && isInputFocused) {
      this.removeLastUser(event);
      return;
    }

    const total = this.filteredResults.length;
    if (!this.isOpen && isInputFocused && total > 0 && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      this.isOpen = true;
    }
    if (!this.isOpen || total === 0) return;

    const target = event.target as HTMLElement | null;
    if (
      !isInputFocused &&
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') &&
      !this.elementRef.nativeElement.contains(target)
    ) {
      return;
    }

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        event.stopPropagation();
        this.selectedIndex = this.selectedIndex < 0 ? 0 : (this.selectedIndex + 1) % total;
        this.cdr.markForCheck();
        this.scrollActiveItemIntoView();
        break;
      case 'ArrowUp':
        event.preventDefault();
        event.stopPropagation();
        this.selectedIndex = this.selectedIndex <= 0 ? total - 1 : this.selectedIndex - 1;
        this.cdr.markForCheck();
        this.scrollActiveItemIntoView();
        break;
      case 'Enter':
        event.preventDefault();
        event.stopPropagation();
        if (this.selectedIndex >= 0 && this.selectedIndex < total) {
          this.toggleSelection(this.filteredResults[this.selectedIndex]);
        }
        break;
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        this.isOpen = false;
        this.isFocused = false;
        this.selectedIndex = -1;
        this.cdr.markForCheck();
        break;
    }
  }

  private scrollActiveItemIntoView(): void {
    if (this.selectedIndex < 0) return;
    setTimeout(() => {
      const container = this.dropdownContainer?.nativeElement;
      const itemEl = this.dropdownItems?.get(this.selectedIndex)?.nativeElement;
      if (!itemEl) return;

      if (container) {
        const itemTop = itemEl.offsetTop;
        const itemBottom = itemTop + itemEl.offsetHeight;
        const viewTop = container.scrollTop;
        const viewBottom = viewTop + container.clientHeight;
        if (itemTop < viewTop) {
          container.scrollTop = itemTop;
        } else if (itemBottom > viewBottom) {
          container.scrollTop = itemBottom - container.clientHeight;
        }
      } else {
        itemEl.scrollIntoView({ block: 'nearest' });
      }
    });
  }
}
