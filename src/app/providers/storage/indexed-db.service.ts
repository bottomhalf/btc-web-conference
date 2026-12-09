import { Injectable, inject } from '@angular/core';
import { Table, UpdateSpec } from 'dexie';
import {
  ChatDbService,
  ConversationRecord,
  MessageRecord,
  NotificationRecord,
  PendingMessage,
  SyncMetaRecord,
} from './chat-db.service';

/**
 * Strict store identifiers for ConfeetChatDB.
 * Prevents raw magic strings when calling IndexedDbService CRUD methods.
 */
export enum DbStore {
  CONVERSATIONS = 'conversations',
  MESSAGES = 'messages',
  NOTIFICATIONS = 'notifications',
  PENDING_MESSAGES = 'pendingMessages',
  SYNC_META = 'syncMeta',
}

export interface StoreTypeMap {
  [DbStore.CONVERSATIONS]: ConversationRecord;
  [DbStore.MESSAGES]: MessageRecord;
  [DbStore.NOTIFICATIONS]: NotificationRecord;
  [DbStore.PENDING_MESSAGES]: PendingMessage;
  [DbStore.SYNC_META]: SyncMetaRecord;
}

export type FilterCriteria<T> =
  | { [P in keyof T]?: T[P] }
  | ((record: Readonly<T>) => boolean);

export interface QueryOptions<T> {
  orderBy?: Extract<keyof T, string>;
  descending?: boolean;
  offset?: number;
  limit?: number;
}

const STORE_PRIMARY_KEY: Record<DbStore, string> = {
  [DbStore.CONVERSATIONS]: 'id',
  [DbStore.MESSAGES]: 'messageId',
  [DbStore.NOTIFICATIONS]: 'id',
  [DbStore.PENDING_MESSAGES]: 'messageId',
  [DbStore.SYNC_META]: 'key',
};

@Injectable({
  providedIn: 'root',
})
export class IndexedDbService {
  private readonly db = inject(ChatDbService);

  private getTable<K extends DbStore>(store: K): Table<StoreTypeMap[K], string> {
    const table = this.db[store] as unknown as Table<StoreTypeMap[K], string>;
    if (!table) {
      throw new Error(`[IndexedDbService] Unknown store: ${String(store)}`);
    }
    return table;
  }

  private assertValidRecord<K extends DbStore>(
    store: K,
    record: StoreTypeMap[K]
  ): void {
    if (!record || typeof record !== 'object') {
      throw new Error(`[IndexedDbService] Invalid record for store "${store}".`);
    }
    const pkField = STORE_PRIMARY_KEY[store];
    const pkValue = (record as unknown as Record<string, unknown>)[pkField];
    if (typeof pkValue !== 'string' || pkValue.trim().length === 0) {
      throw new Error(
        `[IndexedDbService] Missing required primary key "${pkField}" for store "${store}".`
      );
    }
  }

  private matchesCriteria<T>(record: T, criteria: FilterCriteria<T>): boolean {
    if (typeof criteria === 'function') {
      return criteria(record);
    }
    return Object.entries(criteria).every(([key, expected]) => {
      if (expected === undefined) return true;
      return (record as unknown as Record<string, unknown>)[key] === expected;
    });
  }

  private applyQueryOptions<T>(records: T[], options?: QueryOptions<T>): T[] {
    let result = records;

    if (options?.orderBy) {
      const field = options.orderBy;
      const dir = options.descending ? -1 : 1;
      result = [...result].sort((a, b) => {
        const valA = (a as unknown as Record<string, unknown>)[field];
        const valB = (b as unknown as Record<string, unknown>)[field];
        if (valA === valB) return 0;
        if (valA === null || valA === undefined) return 1 * dir;
        if (valB === null || valB === undefined) return -1 * dir;
        const normA = valA instanceof Date ? valA.getTime() : valA;
        const normB = valB instanceof Date ? valB.getTime() : valB;
        return (normA > normB ? 1 : -1) * dir;
      });
    } else if (options?.descending) {
      result = [...result].reverse();
    }

    const start = options?.offset && options.offset > 0 ? options.offset : 0;
    const end =
      options?.limit !== undefined && options.limit >= 0
        ? start + options.limit
        : undefined;

    if (start > 0 || end !== undefined) {
      result = result.slice(start, end);
    }

    return result;
  }

  // ==================== CREATE / INSERT ====================

  /** Insert a new strictly-typed record (throws if primary key already exists). */
  async insert<K extends DbStore>(
    store: K,
    record: StoreTypeMap[K]
  ): Promise<string> {
    this.assertValidRecord(store, record);
    return await this.getTable(store).add(record);
  }

  /** Insert or overwrite a single strictly-typed record by primary key. */
  async upsert<K extends DbStore>(
    store: K,
    record: StoreTypeMap[K]
  ): Promise<string> {
    this.assertValidRecord(store, record);
    return await this.getTable(store).put(record);
  }

  /** Bulk insert or overwrite multiple strictly-typed records in one transaction. */
  async insertMany<K extends DbStore>(
    store: K,
    records: readonly StoreTypeMap[K][]
  ): Promise<void> {
    if (!records || records.length === 0) return;
    for (const record of records) {
      this.assertValidRecord(store, record);
    }
    await this.getTable(store).bulkPut([...records]);
  }

  // ==================== READ / GET / FILTER ====================

  /** Fetch a single strictly-typed record by its primary key. */
  async getById<K extends DbStore>(
    store: K,
    id: string
  ): Promise<StoreTypeMap[K] | undefined> {
    if (!id) return undefined;
    return await this.getTable(store).get(id);
  }

  /** Fetch all strictly-typed records from a store with optional sorting and pagination. */
  async getAll<K extends DbStore>(
    store: K,
    options?: QueryOptions<StoreTypeMap[K]>
  ): Promise<StoreTypeMap[K][]> {
    const records = await this.getTable(store).toArray();
    return this.applyQueryOptions(records, options);
  }

  /**
   * Strictly filter records using typed field matches (e.g. `{ isGroup: true }`)
   * or a typed predicate function, with optional sorting and pagination.
   */
  async filter<K extends DbStore>(
    store: K,
    criteria: FilterCriteria<StoreTypeMap[K]>,
    options?: QueryOptions<StoreTypeMap[K]>
  ): Promise<StoreTypeMap[K][]> {
    const matched = await this.getTable(store)
      .filter((record) => this.matchesCriteria(record, criteria))
      .toArray();
    return this.applyQueryOptions(matched, options);
  }

  /** Count total records or records matching typed criteria. */
  async count<K extends DbStore>(
    store: K,
    criteria?: FilterCriteria<StoreTypeMap[K]>
  ): Promise<number> {
    if (!criteria) {
      return await this.getTable(store).count();
    }
    return await this.getTable(store)
      .filter((record) => this.matchesCriteria(record, criteria))
      .count();
  }

  // ==================== UPDATE ====================

  /** Partially update a record by primary key with strictly-typed fields. Returns 1 if updated, 0 if not found. */
  async update<K extends DbStore>(
    store: K,
    id: string,
    changes: { [P in keyof StoreTypeMap[K]]?: StoreTypeMap[K][P] }
  ): Promise<number> {
    if (!id) return 0;
    return await this.getTable(store).update(
      id,
      changes as UpdateSpec<StoreTypeMap[K]>
    );
  }

  /** Partially update all records matching typed criteria. Returns count updated. */
  async updateWhere<K extends DbStore>(
    store: K,
    criteria: FilterCriteria<StoreTypeMap[K]>,
    changes: { [P in keyof StoreTypeMap[K]]?: StoreTypeMap[K][P] }
  ): Promise<number> {
    return await this.getTable(store)
      .filter((record) => this.matchesCriteria(record, criteria))
      .modify(changes as UpdateSpec<StoreTypeMap[K]>);
  }

  // ==================== DELETE ====================

  /** Delete a single record by primary key. */
  async delete<K extends DbStore>(store: K, id: string): Promise<void> {
    if (!id) return;
    await this.getTable(store).delete(id);
  }

  /** Delete multiple records by primary keys. */
  async deleteMany<K extends DbStore>(
    store: K,
    ids: readonly string[]
  ): Promise<void> {
    if (!ids || ids.length === 0) return;
    await this.getTable(store).bulkDelete([...ids]);
  }

  /** Delete all records matching typed criteria. Returns number of deleted records. */
  async deleteWhere<K extends DbStore>(
    store: K,
    criteria: FilterCriteria<StoreTypeMap[K]>
  ): Promise<number> {
    return await this.getTable(store)
      .filter((record) => this.matchesCriteria(record, criteria))
      .delete();
  }

  /** Remove all records from a single store. */
  async clear<K extends DbStore>(store: K): Promise<void> {
    await this.getTable(store).clear();
  }

  /** Clear all stores in ConfeetChatDB (e.g., on logout or account deletion). */
  async clearAll(): Promise<void> {
    await Promise.all([
      this.db.conversations.clear(),
      this.db.messages.clear(),
      this.db.notifications.clear(),
      this.db.pendingMessages.clear(),
      this.db.syncMeta.clear(),
    ]);
  }
}
