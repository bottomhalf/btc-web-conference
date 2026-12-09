// search.model.ts — Global Search & Typeahead Models

import { Conversation, Message, User } from './chat.model';

export interface SearchResult {
  user: User;
  group: Conversation;
}

export interface GroupedResults {
  users: User[];
  conversations: Conversation[];
  messages: Message[];
  files: any[];
  userCount: number;
  conversationCount: number;
  messageCount: number;
  fileCount: number;
}

export interface SearchMetadata {
  searchTerm: string;
  totalCount: number;
  page: number;
  limit: number;
  executionTimeMs: number;
  fromCache: boolean;
  isTypeahead: boolean;
  countByType: { [key: string]: number };
}

export interface SearchError {
  code: string;
  message: string;
  retriable: boolean;
}

export interface GlobalSearchResponse {
  results?: GroupedResults;
  metadata?: SearchMetadata;
  error?: SearchError;
}

export interface SearchState {
  query: string;
  results: GlobalSearchResponse | null;
  isLoading: boolean;
  error: string | null;
  isOpen: boolean;
}

export interface HealthResponse {
  status: 'UP' | 'DOWN';
  service: string;
}

export interface MetricsResponse {
  totalSearches: number;
  cacheHits: number;
  cacheHitRate: number;
  failedSearches: number;
  activeSearches: number;
  cacheSize: number;
  isHealthy: boolean;
  poolSize: number;
  activeThreads: number;
  queueSize: number;
}
