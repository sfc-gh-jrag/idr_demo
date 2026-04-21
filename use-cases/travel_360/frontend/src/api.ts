import axios from 'axios';

const API_BASE = import.meta.env.VITE_API_URL || '';

export const api = axios.create({
  baseURL: API_BASE,
});

export interface TravelerProfile {
  traveler_id: string;
  full_name: string | null;
  first_name: string | null;
  last_name: string | null;
  date_of_birth: string | null;
  gender: string | null;
  nationality: string | null;
  primary_email: string | null;
  primary_phone: string | null;
  primary_loyalty_id: string | null;
  loyalty_tier: string | null;
  lifetime_miles: number | null;
  address_city: string | null;
  address_state: string | null;
  address_country: string | null;
  confidence_score: number | null;
  source_count: number | null;
  total_bookings: number | null;
  total_flights: number | null;
  preferred_airport: string | null;
  communication_pref: string | null;
  has_pending_review?: boolean;
}

export interface IdentifierMapping {
  identifier_type: string;
  identifier_value: string;
  source_system: string;
  is_primary: boolean;
}

export interface BookingRecord {
  booking_id: string;
  pnr: string;
  booking_status: string | null;
  cabin_class: string | null;
  total_amount: number | null;
  flight_id: string | null;
  origin: string | null;
  destination: string | null;
  sched_departure: string | null;
  sched_arrival: string | null;
  actual_departure: string | null;
  actual_arrival: string | null;
}

export interface BaggageRecord {
  baggage_id: string;
  tag_number: string | null;
  weight_kg: number | null;
  bag_type: string | null;
  status: string | null;
  last_scan_location: string | null;
  last_scan_time: string | null;
}

export interface AncillaryPurchase {
  purchase_id: string;
  ancillary_type: string | null;
  ancillary_desc: string | null;
  amount: number | null;
  currency: string | null;
  purchased_at: string | null;
}

export interface BookingDetail {
  booking_id: string;
  pnr: string;
  booking_status: string | null;
  cabin_class: string | null;
  fare_class: string | null;
  seat_number: string | null;
  total_amount: number | null;
  base_fare: number | null;
  taxes_fees: number | null;
  currency: string | null;
  payment_method: string | null;
  booking_channel: string | null;
  checkin_status: string | null;
  checkin_time: string | null;
  passenger_name: string | null;
  passenger_first_name: string | null;
  passenger_last_name: string | null;
  passenger_dob: string | null;
  booking_email: string | null;
  booking_phone: string | null;
  loyalty_id: string | null;
  flight_id: string | null;
  origin: string | null;
  destination: string | null;
  sched_departure: string | null;
  sched_arrival: string | null;
  actual_departure: string | null;
  actual_arrival: string | null;
  baggage: BaggageRecord[];
  ancillary_purchases: AncillaryPurchase[];
}

export interface HouseholdMember {
  traveler_id: string;
  full_name: string;
  relationship_type: string | null;
}

export interface TravelerDetail {
  profile: TravelerProfile;
  identifiers: IdentifierMapping[];
  bookings: BookingRecord[];
  household_members: HouseholdMember[];
}

export interface MatchForReview {
  match_id: string;
  identifier_id_1: string;
  identifier_id_2: string;
  match_type: string;
  match_rule: string;
  match_score: number;
  match_details: Record<string, unknown>;
  name_1: string | null;
  name_2: string | null;
}

export interface Stats {
  use_case?: string;
  total_travelers: number;
  total_bookings: number;
  total_loyalty_members: number;
  total_experian_links?: number;
  pending_reviews: number;
  households: number;
  last_idr_run: string | null;
}

export interface MatchExplanation {
  match_id: string;
  identifier_1: string;
  identifier_2: string;
  match_type: string;
  match_rule: string;
  rule_description: string;
  match_score: number;
  weight: string;
  source_1: string | null;
  source_2: string | null;
  processed_at: string | null;
  match_details: Record<string, unknown> | null;
}

export interface SourceRecord {
  record_id: string;
  source: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  dob: string | null;
  pnr: string | null;
  loyalty_tier: string | null;
  loyalty_id?: string | null;
}

export interface IDRExplanation {
  traveler_id: string;
  cluster_confidence: number;
  rules_applied: string[];
  total_identifiers: number;
  source_systems: string[];
  matches: MatchExplanation[];
  source_records: SourceRecord[];
}

export interface BookingCreate {
  pnr: string;
  booking_email?: string;
  booking_phone?: string;
  loyalty_id?: string;
  passenger_first_name: string;
  passenger_last_name: string;
  passenger_dob: string;
  passenger_gender?: string;
  flight_id?: string;
  cabin_class?: string;
  total_amount?: number;
}

export interface MatchingRule {
  rule_id: string;
  rule_name: string;
  rule_description: string | null;
  match_type: string;
  base_score: number | null;
}

export interface AISummary {
  summary: string;
  prompt: string;
}

export interface IDRRunDetails {
  event_id: string | null;
  timestamp: string | null;
  processing_time_ms: number | null;
  use_case?: string;
  details: {
    totals: {
      identifiers: { total: number; by_type: Record<string, number>; by_source: Record<string, number> };
      matches: { total: number; by_rule: Record<string, number> };
      active_travelers: number;
      active_clusters?: number;
      clusters: { total: number; by_status: Record<string, number> };
      records?: { created: number; updated: number; merged: number };
      source_records?: { total_inserts: number; total_deletes: number; by_table?: Record<string, number> };
      profiles?: { created: number; updated: number; merged: number };
      profile_index?: { clusters_updated: number };
    };
    stages: {
      extract: { duration_ms: number; result?: string };
      match: { duration_ms: number; result?: string };
      cluster: { duration_ms: number; result?: string };
      standardize?: { duration_ms: number; status?: string; table_counts?: Record<string, number>; total_rows?: number };
      custom_standardize?: { duration_ms: number; result?: string };
      profile_index?: { duration_ms: number; result?: string };
      golden_records?: { duration_ms: number; result?: string };
    };
    start_time?: string;
    end_time?: string;
    total_duration_ms?: number;
  } | null;
  clusters?: {
    created: number;
    merged: number;
    updated: number;
  } | null;
  is_running?: boolean;
  running_since?: string | null;
}

export interface IDRRunHistory {
  event_id: string;
  timestamp: string | null;
  processing_time_ms: number | null;
  // Source record metrics
  src_inserts: number | null;
  src_deletes: number | null;
  // Profile metrics
  prof_created: number | null;
  prof_updated: number | null;
  prof_merged: number | null;
  // Backward compat
  created: number | null;
  updated: number | null;
  merged: number | null;
  travelers: number | null;
  extract_ms: number | null;
  match_ms: number | null;
  cluster_ms: number | null;
}

export interface MatchRule {
  rule: string;
  score: number;
  source_1: string;
  source_2: string;
  type?: string;
  ai_reasoning?: string;
  reviewer?: string;
}

export interface MatchDetails {
  members?: string[];
  rules?: MatchRule[];
}

export interface ClusterLineageEvent {
  log_id: string;
  cluster_id: string;
  event_type: string;
  source_record_ids: string | null;
  previous_source_record_ids: string | null;
  merged_from_clusters: string | null;
  event_details: Record<string, unknown> | null;
  created_at: string | null;
  match_id?: string | null;
  match_details?: MatchDetails | null;
}

export interface LineageSourceRecord {
  record_id: string;
  source: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  dob: string | null;
  pnr?: string | null;
  loyalty_id?: string | null;
  tier?: string | null;
  lifetime_miles?: number | null;
}

export interface ClusterLineage {
  cluster_id: string | null;
  lineage: ClusterLineageEvent[];
  merged_clusters: ClusterLineageEvent[];
  absorbed_into: ClusterLineageEvent[];
  source_records: Record<string, LineageSourceRecord>;
}

export interface TravelerListResponse {
  travelers: TravelerProfile[];
  total: number;
  showing: number;
}

export const fetchTravelers = async (q?: string, sort?: string, limit?: number): Promise<TravelerListResponse> => {
  const { data } = await api.get('/api/profiles', { params: { q, sort, limit } });
  return data;
};

export const fetchTraveler = async (id: string): Promise<TravelerDetail> => {
  const { data } = await api.get(`/api/profiles/${id}`);
  return data;
};

export interface EngagementRecord {
  engagement_id: string;
  content_id: string | null;
  title: string | null;
  genre: string | null;
  content_tier: string | null;
  engagement_status: string | null;
  platform: string | null;
  started_at: string | null;
  ended_at: string | null;
  duration_minutes: number | null;
  revenue: number | null;
}

export interface EngagementDetail {
  engagement_id: string;
  content_id: string | null;
  title: string | null;
  genre: string | null;
  content_type: string | null;
  rating: string | null;
  content_tier: string | null;
  engagement_status: string | null;
  platform: string | null;
  started_at: string | null;
  ended_at: string | null;
  duration_minutes: number | null;
  revenue: number | null;
  currency: string | null;
  payment_method: string | null;
  viewer_name: string | null;
  viewer_first_name: string | null;
  viewer_last_name: string | null;
  viewer_dob: string | null;
  viewer_email: string | null;
  viewer_phone: string | null;
  account_id: string | null;
  device_id: string | null;
}

export interface SubscriberDetail {
  profile: TravelerProfile;
  identifiers: IdentifierMapping[];
  engagements: EngagementRecord[];
  household_members: HouseholdMember[];
}

export const fetchSubscriber = async (id: string): Promise<SubscriberDetail> => {
  const { data } = await api.get(`/api/subscribers/${id}`);
  return data;
};

export const fetchEngagementDetail = async (id: string): Promise<EngagementDetail> => {
  const { data } = await api.get(`/api/engagements/${id}`);
  return data;
};

export const fetchIDRExplanation = async (id: string): Promise<IDRExplanation> => {
  const { data } = await api.get(`/api/profiles/${id}/idr-explanation`);
  return data;
};

export const fetchMatchIDRExplanation = async (matchId: string): Promise<IDRExplanation> => {
  const { data } = await api.get(`/api/match/${matchId}/idr-explanation`);
  return data;
};

export const fetchStats = async (): Promise<Stats> => {
  const { data } = await api.get('/api/stats');
  return data;
};

export const fetchPendingReviews = async (): Promise<MatchForReview[]> => {
  const { data } = await api.get('/api/review/pending');
  return data;
};

export const createBooking = async (booking: BookingCreate): Promise<{ booking_id: string }> => {
  const { data } = await api.post('/api/bookings', booking);
  return data;
};

export const fetchBookingDetail = async (bookingId: string): Promise<BookingDetail> => {
  const { data } = await api.get(`/api/bookings/${bookingId}`);
  return data;
};

export const approveMatch = async (matchId: string): Promise<void> => {
  await api.post(`/api/review/${matchId}/approve`);
};

export const rejectMatch = async (matchId: string): Promise<void> => {
  await api.post(`/api/review/${matchId}/reject`);
};

export const fetchMatchingRules = async (): Promise<MatchingRule[]> => {
  const { data } = await api.get('/api/matching-rules');
  return data;
};

export const fetchTravelerAISummary = async (id: string, industry?: string): Promise<AISummary> => {
  const { data } = await api.get(`/api/profiles/${id}/ai-summary`, { params: { industry } });
  return data;
};

export const fetchLastIDRRun = async (): Promise<IDRRunDetails | null> => {
  const { data } = await api.get('/api/idr/last-run');
  return data;
};

export const fetchIDRHistory = async (limit = 50, minutes?: number): Promise<IDRRunHistory[]> => {
  const params: { limit?: number; minutes?: number } = {};
  if (minutes) {
    params.minutes = minutes;
  } else {
    params.limit = limit;
  }
  const { data } = await api.get('/api/idr/history', { params });
  return data;
};

export interface RunCluster {
  cluster_id: string;
  event_type: string;
  source_record_count: number;
  created_at: string;
  traveler_id: string | null;
  name: string | null;
}

export const fetchRunClusters = async (
  eventType: string, timestamp: string, windowMs: number
): Promise<RunCluster[]> => {
  const { data } = await api.get('/api/idr/run-clusters', {
    params: { event_type: eventType, timestamp, window_ms: windowMs }
  });
  return data;
};

export const fetchTravelerLineage = async (id: string): Promise<ClusterLineage> => {
  const { data } = await api.get(`/api/profiles/${id}/lineage`);
  return data;
};

export interface SegmentQuery {
  question: string;
}

export interface SegmentResult {
  sql: string | null;
  results: Record<string, unknown>[] | null;
  total_count: number;
  sample_size: number;
  error: string | null;
  suggestions: string[] | null;
  interpretation: string | null;
}

export const querySegment = async (query: SegmentQuery): Promise<SegmentResult> => {
  const { data } = await api.post('/api/segment/query', query);
  return data;
};

// Semantic View Schema Types
export interface SemanticViewField {
  name: string;
  data_type: string;
  expression: string | null;
  synonyms: string[];
}

export interface SemanticViewTable {
  name: string;
  comment: string | null;
  dimensions: SemanticViewField[];
  facts: SemanticViewField[];
  metrics: SemanticViewField[];
}

export interface SemanticViewRelationship {
  from_table: string;
  to_table: string;
  foreign_key: string[];
  ref_key: string[];
}

export interface SemanticViewSchema {
  name: string;
  comment: string | null;
  ai_instructions: string | null;
  tables: SemanticViewTable[];
  relationships: SemanticViewRelationship[];
}

export const fetchSemanticViewSchema = async (): Promise<SemanticViewSchema> => {
  const { data } = await api.get('/api/semantic-view/schema');
  return data;
};

// AI Review Types
export interface AICandidatePair {
  candidate_id: string;
  cluster_id_1: string;
  cluster_id_2: string;
  blocking_tier: number;
  blocking_name: string | null;
  blocking_key_value: string | null;
  weight: number | null;
  status: string;
  ai_score: number | null;
  ai_reasoning: string | null;
  ai_evaluated_at: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_decision: string | null;
  profile_1: {
    first_name: string | null;
    last_name: string | null;
    email: string | null;
    phone: string | null;
    dob: string | null;
    city: string | null;
  } | null;
  profile_2: {
    first_name: string | null;
    last_name: string | null;
    email: string | null;
    phone: string | null;
    dob: string | null;
    city: string | null;
  } | null;
}

export interface AIReviewStats {
  total_candidates: number;
  pending: number;
  match: number;
  review: number;
  no_match: number;
  avg_score: number | null;
}

export const fetchAIReviewStats = async (): Promise<AIReviewStats> => {
  const { data } = await api.get('/api/ai-review/stats');
  return data;
};

export const fetchAICandidates = async (params?: {
  status?: string;
  min_score?: number;
  max_score?: number;
  include_decided?: boolean;
  limit?: number;
}): Promise<AICandidatePair[]> => {
  const { data } = await api.get('/api/ai-review/candidates', { params });
  return data;
};

export const fetchAICandidate = async (candidateId: string): Promise<AICandidatePair> => {
  const { data } = await api.get(`/api/ai-review/candidates/${candidateId}`);
  return data;
};

export const submitAIReviewDecision = async (
  candidateId: string,
  decision: string,
  reason?: string
): Promise<void> => {
  await api.post(`/api/ai-review/candidates/${candidateId}/decision`, { decision, reason });
};

export const runAIEvaluation = async (maxPairs?: number): Promise<Record<string, unknown>> => {
  const { data } = await api.post('/api/ai-review/run-evaluation', null, { 
    params: { max_pairs: maxPairs } 
  });
  return data;
};

export const runAIIdentification = async (params?: {
  max_per_tier?: number;
  min_weight?: number;
  full_rebuild?: boolean;
}): Promise<Record<string, unknown>> => {
  const { data } = await api.post('/api/ai-review/run-identification', null, { params });
  return data;
};

// AI Evaluation Log Types
export interface AIEvaluationLogEntry {
  log_id: string;
  session_id: string;
  transaction_id: string;
  batch_number: number;
  batch_size: number;
  records_processed: number;
  matches: number;
  reviews: number;
  no_matches: number;
  errors: number;
  start_time: string | null;
  end_time: string | null;
  duration_ms: number | null;
  status: string;
  error_message: string | null;
}

export interface AIEvaluationSession {
  session_id: string;
  total_batches: number;
  total_records: number;
  total_matches: number;
  total_reviews: number;
  total_no_matches: number;
  total_errors: number;
  total_duration_ms: number;
  start_time: string | null;
  end_time: string | null;
  batches: AIEvaluationLogEntry[];
}

export const fetchAIEvaluationLogs = async (limit = 5): Promise<AIEvaluationSession[]> => {
  const { data } = await api.get('/api/ai-review/logs', { params: { limit } });
  return data;
};

export interface DTRefreshInfo {
  data_timestamp: string | null;
}

export const fetchDTRefresh = async (): Promise<DTRefreshInfo> => {
  const { data } = await api.get('/api/dt-refresh');
  return data;
};

export interface DoppelgangerPair {
  new_booking_id: string;
  source_booking_id: string;
  original_name: string;
  fuzzy_name: string;
  shared: string;
}

export interface VectorOnlyPair {
  new_booking_id: string;
  source_booking_id: string;
  original_name: string;
  vector_name: string;
  shared: string;
  missing: string;
  tag: string;
}

export interface GenerateDataResult {
  status: string;
  [key: string]: unknown;
  response: Record<string, unknown>;
}

export const generateData = async (): Promise<GenerateDataResult> => {
  const { data } = await api.post('/api/generate-data');
  return data;
};
