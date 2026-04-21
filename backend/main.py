import os
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import Optional, List
from datetime import date
import snowflake.connector
from contextlib import contextmanager

app = FastAPI(title="Traveler 360 API", version="1.0.0")

IDR_DATABASE = os.getenv("IDR_DATABASE", "IDR_DEMO")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

SPCS_TOKEN_PATH = '/snowflake/session/token'

def is_running_in_spcs():
    return os.path.exists(SPCS_TOKEN_PATH)

@contextmanager
def get_connection():
    if is_running_in_spcs():
        with open(SPCS_TOKEN_PATH, 'r') as f:
            token = f.read()
        conn = snowflake.connector.connect(
            host=os.getenv('SNOWFLAKE_HOST'),
            account=os.getenv('SNOWFLAKE_ACCOUNT'),
            token=token,
            authenticator='oauth',
            warehouse="IDR_DEMO_WH",
            database=IDR_DATABASE,
            schema="GOLD"
        )
    else:
        conn = snowflake.connector.connect(
            connection_name=os.getenv("SNOWFLAKE_CONNECTION_NAME", "aws-east1"),
            warehouse="IDR_DEMO_WH",
            database=IDR_DATABASE,
            schema="GOLD"
        )
    try:
        yield conn
    finally:
        conn.close()

class TravelerProfile(BaseModel):
    traveler_id: str
    full_name: Optional[str]
    first_name: Optional[str]
    last_name: Optional[str]
    date_of_birth: Optional[date]
    gender: Optional[str]
    nationality: Optional[str]
    primary_email: Optional[str]
    primary_phone: Optional[str]
    primary_loyalty_id: Optional[str]
    loyalty_tier: Optional[str]
    lifetime_miles: Optional[int]
    address_city: Optional[str]
    address_state: Optional[str]
    address_country: Optional[str]
    confidence_score: Optional[float]
    source_count: Optional[int]
    total_bookings: Optional[int]
    total_flights: Optional[int]
    preferred_airport: Optional[str]
    communication_pref: Optional[str]
    has_pending_review: Optional[bool] = False

class TravelerListResponse(BaseModel):
    travelers: List[TravelerProfile]
    total: int
    showing: int

class IdentifierMapping(BaseModel):
    identifier_type: str
    identifier_value: str
    source_system: str
    is_primary: bool

class BookingRecord(BaseModel):
    booking_id: str
    pnr: str
    booking_status: Optional[str]
    cabin_class: Optional[str]
    total_amount: Optional[float]
    flight_id: Optional[str]
    origin: Optional[str]
    destination: Optional[str]
    sched_departure: Optional[str]
    sched_arrival: Optional[str]
    actual_departure: Optional[str]
    actual_arrival: Optional[str]

class HouseholdMember(BaseModel):
    traveler_id: str
    full_name: str
    relationship_type: Optional[str]

class TravelerDetail(BaseModel):
    profile: TravelerProfile
    identifiers: List[IdentifierMapping]
    bookings: List[BookingRecord]
    household_members: List[HouseholdMember]

class BookingCreate(BaseModel):
    pnr: str
    booking_email: Optional[str]
    booking_phone: Optional[str]
    loyalty_id: Optional[str]
    passenger_first_name: str
    passenger_last_name: str
    passenger_dob: date
    passenger_gender: Optional[str]
    flight_id: Optional[str]
    cabin_class: Optional[str] = "ECONOMY"
    total_amount: Optional[float] = 0

class BaggageRecord(BaseModel):
    baggage_id: str
    tag_number: Optional[str]
    weight_kg: Optional[float]
    bag_type: Optional[str]
    status: Optional[str]
    last_scan_location: Optional[str]
    last_scan_time: Optional[str]

class AncillaryPurchase(BaseModel):
    purchase_id: str
    ancillary_type: Optional[str]
    ancillary_desc: Optional[str]
    amount: Optional[float]
    currency: Optional[str]
    purchased_at: Optional[str]

class BookingDetail(BaseModel):
    booking_id: str
    pnr: str
    booking_status: Optional[str]
    cabin_class: Optional[str]
    fare_class: Optional[str]
    seat_number: Optional[str]
    total_amount: Optional[float]
    base_fare: Optional[float]
    taxes_fees: Optional[float]
    currency: Optional[str]
    payment_method: Optional[str]
    booking_channel: Optional[str]
    checkin_status: Optional[str]
    checkin_time: Optional[str]
    passenger_name: Optional[str]
    passenger_first_name: Optional[str]
    passenger_last_name: Optional[str]
    passenger_dob: Optional[str]
    booking_email: Optional[str]
    booking_phone: Optional[str]
    loyalty_id: Optional[str]
    flight_id: Optional[str]
    origin: Optional[str]
    destination: Optional[str]
    sched_departure: Optional[str]
    sched_arrival: Optional[str]
    actual_departure: Optional[str]
    actual_arrival: Optional[str]
    baggage: List[BaggageRecord]
    ancillary_purchases: List[AncillaryPurchase]

class MatchExplanation(BaseModel):
    match_id: str
    identifier_1: str
    identifier_2: str
    match_type: str
    match_rule: str
    rule_description: str
    match_score: float
    weight: str
    source_1: Optional[str]
    source_2: Optional[str]
    processed_at: Optional[str]
    match_details: Optional[dict] = None

class SourceRecord(BaseModel):
    record_id: str
    source: str
    name: Optional[str]
    email: Optional[str]
    phone: Optional[str]
    dob: Optional[str]
    pnr: Optional[str]
    loyalty_tier: Optional[str]
    loyalty_id: Optional[str] = None

class IDRExplanation(BaseModel):
    traveler_id: str
    cluster_confidence: float
    rules_applied: List[str]
    total_identifiers: int
    source_systems: List[str]
    matches: List[MatchExplanation]
    source_records: List[SourceRecord]

class EngagementRecord(BaseModel):
    engagement_id: str
    content_id: Optional[str]
    title: Optional[str]
    genre: Optional[str]
    content_tier: Optional[str]
    engagement_status: Optional[str]
    platform: Optional[str]
    started_at: Optional[str]
    ended_at: Optional[str]
    duration_minutes: Optional[int]
    revenue: Optional[float]

class EngagementDetail(BaseModel):
    engagement_id: str
    content_id: Optional[str]
    title: Optional[str]
    genre: Optional[str]
    content_type: Optional[str]
    rating: Optional[str]
    content_tier: Optional[str]
    engagement_status: Optional[str]
    platform: Optional[str]
    started_at: Optional[str]
    ended_at: Optional[str]
    duration_minutes: Optional[int]
    revenue: Optional[float]
    currency: Optional[str]
    payment_method: Optional[str]
    viewer_name: Optional[str]
    viewer_first_name: Optional[str]
    viewer_last_name: Optional[str]
    viewer_dob: Optional[str]
    viewer_email: Optional[str]
    viewer_phone: Optional[str]
    account_id: Optional[str]
    device_id: Optional[str]

class SubscriberDetail(BaseModel):
    profile: TravelerProfile
    identifiers: List[IdentifierMapping]
    engagements: List[EngagementRecord]
    household_members: List[HouseholdMember]

_rules_cache = None
_rules_cache_time = None

def get_matching_rules(conn):
    global _rules_cache, _rules_cache_time
    import time
    if _rules_cache and _rules_cache_time and (time.time() - _rules_cache_time) < 300:
        return _rules_cache
    
    cursor = conn.cursor()
    cursor.execute(f"""
        SELECT rule_id, rule_description, base_score, match_type
        FROM {IDR_DATABASE}.CONFIG.IDR_MATCHING_RULES 
        WHERE is_active = TRUE
    """)
    rules = {}
    for row in cursor.fetchall():
        rules[row[0]] = {
            "description": row[1] or f"{row[3]} matching rule",
            "weight": f"{int((row[2] or 1.0) * 100)}%"
        }
    _rules_cache = rules
    _rules_cache_time = time.time()
    return rules

class MatchForReview(BaseModel):
    match_id: str
    identifier_id_1: str
    identifier_id_2: str
    match_type: str
    match_rule: str
    match_score: float
    match_details: dict
    name_1: Optional[str]
    name_2: Optional[str]

class MatchingRule(BaseModel):
    rule_id: str
    rule_name: str
    rule_description: Optional[str]
    match_type: str
    base_score: Optional[float]

class AISummary(BaseModel):
    summary: str
    prompt: str

@app.get("/health")
def health_check():
    return {"status": "healthy"}

@app.get("/api/matching-rules", response_model=List[MatchingRule])
def get_all_matching_rules():
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(f"""
            SELECT rule_id, rule_name, rule_description, match_type, base_score
            FROM {IDR_DATABASE}.CONFIG.IDR_MATCHING_RULES 
            WHERE is_active = TRUE
            ORDER BY rule_priority
        """)
        rows = cursor.fetchall()
        return [MatchingRule(
            rule_id=r[0],
            rule_name=r[1],
            rule_description=r[2],
            match_type=r[3],
            base_score=r[4]
        ) for r in rows]

@app.get("/api/profiles/{traveler_id}/ai-summary", response_model=AISummary)
def get_traveler_ai_summary(traveler_id: str, industry: Optional[str] = Query('TRAVEL')):
    return _get_travel_ai_summary(traveler_id, industry)

def _get_travel_ai_summary(traveler_id: str, industry: Optional[str] = None):
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(f"""
            SELECT tp.full_name, tp.first_name, tp.last_name, tp.date_of_birth, tp.gender,
                   tp.nationality, tp.primary_email, tp.primary_phone, tp.primary_loyalty_id,
                   tp.loyalty_tier, tp.lifetime_miles, tp.address_city, tp.address_state,
                   tp.address_country, tp.total_bookings, tp.total_flights,
                   lm.preferred_airport, lm.communication_pref
            FROM {IDR_DATABASE}.GOLD.TRAVELER_PROFILE tp
            LEFT JOIN {IDR_DATABASE}.BRONZE.CUSTOMER_BASE lm ON tp.primary_loyalty_id = lm.loyalty_id
            WHERE tp.traveler_id = %s
        """, (traveler_id,))
        row = cursor.fetchone()
        
        if not row:
            raise HTTPException(status_code=404, detail="Traveler not found")
        
        cursor.execute(f"""
            SELECT COUNT(*) FROM {IDR_DATABASE}.GOLD.HOUSEHOLD_MEMBER
            WHERE traveler_id = %s
        """, (traveler_id,))
        household_count = cursor.fetchone()[0]
        
        if industry and industry.upper() == 'ME':
            prompt = f"""You are a customer insights AI for a streaming media platform. Generate a brief 2-3 sentence profile summary for this subscriber. Be professional and highlight key insights useful for subscriber engagement and retention.

Subscriber Profile:
- Name: {row[0]}
- Subscription Plan: {row[9] or 'Free'}
- Watch Hours: {row[10] or 0:,}
- Total Sessions: {row[14] or 0}
- Content Viewed: {row[15] or 0}
- Preferred Genre: {row[16] or 'Not specified'}
- Location: {row[11] or ''}, {row[13] or ''}
- Communication Preference: {row[17] or 'Not specified'}
- Household Members: {household_count}

Write a concise, personalized summary:"""
        else:
            prompt = f"""You are a customer service AI for an airline. Generate a brief 2-3 sentence profile summary for this traveler. Be professional and highlight key insights useful for customer service.

Traveler Profile:
- Name: {row[0]}
- Loyalty Tier: {row[9] or 'Standard'}
- Lifetime Miles: {row[10] or 0:,}
- Total Bookings: {row[14] or 0}
- Total Flights: {row[15] or 0}
- Home Airport: {row[16] or 'Not specified'}
- Location: {row[11] or ''}, {row[13] or ''}
- Communication Preference: {row[17] or 'Not specified'}
- Household Members: {household_count}

Write a concise, personalized summary:"""

        cursor.execute(f"""
            SELECT SNOWFLAKE.CORTEX.COMPLETE('claude-4-sonnet', %s)
        """, (prompt,))
        
        result = cursor.fetchone()
        return AISummary(summary=result[0].strip(), prompt=prompt)

@app.get("/api/profiles", response_model=TravelerListResponse)
def search_travelers(
    q: Optional[str] = Query(None, description="Search by name, email, or loyalty ID"),
    limit: int = Query(50, le=100),
    sort: Optional[str] = Query(None, description="Sort order: 'recent' for most recent profiles, default is alphabetical")
):
    return _search_travel_profiles(q, limit, sort)



def _search_travel_profiles(q, limit, sort):
    with get_connection() as conn:
        cursor = conn.cursor()
        
        cursor.execute(f"SELECT COUNT(*) FROM {IDR_DATABASE}.GOLD.TRAVELER_PROFILE")
        total_count = cursor.fetchone()[0]
        
        cursor.execute(f"""
            SELECT DISTINCT c.cluster_id
            FROM {IDR_DATABASE}.SILVER.IDR_CORE_MATCH_LOG m
            JOIN {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER c ON c.match_id = m.match_id
            WHERE m.decision = 'REVIEW'
        """)
        pending_review_travelers = {r[0] for r in cursor.fetchall()}
        
        if q:
            search_term = f"%{q.upper()}%"
            cursor.execute(f"""
                SELECT DISTINCT tp.traveler_id, tp.full_name, tp.first_name, tp.last_name, tp.date_of_birth, tp.gender,
                       tp.nationality, tp.primary_email, tp.primary_phone, tp.primary_loyalty_id, tp.loyalty_tier,
                       tp.lifetime_miles, tp.address_city, tp.address_state, tp.address_country,
                       tp.confidence_score, tp.source_count, tp.total_bookings, tp.total_flights,
                       lm.preferred_airport, lm.communication_pref
                FROM {IDR_DATABASE}.GOLD.TRAVELER_PROFILE tp
                LEFT JOIN {IDR_DATABASE}.BRONZE.CUSTOMER_BASE lm ON tp.primary_loyalty_id = lm.loyalty_id
                LEFT JOIN {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER c ON c.cluster_id = tp.traveler_id AND c.status = 'ACTIVE'
                LEFT JOIN {IDR_DATABASE}.BRONZE.BOOKING b ON ARRAY_CONTAINS(b.booking_id::VARIANT, c.source_record_ids)
                WHERE UPPER(tp.full_name) LIKE %s 
                   OR UPPER(tp.primary_email) LIKE %s
                   OR UPPER(tp.primary_loyalty_id) LIKE %s
                   OR UPPER(tp.traveler_id) LIKE %s
                   OR UPPER(b.booking_id) LIKE %s
                   OR UPPER(b.pnr) LIKE %s
                LIMIT %s
            """, (search_term, search_term, search_term, search_term, search_term, search_term, limit))
        elif sort == 'recent':
            cursor.execute(f"""
                SELECT tp.traveler_id, tp.full_name, tp.first_name, tp.last_name, tp.date_of_birth, tp.gender,
                       tp.nationality, tp.primary_email, tp.primary_phone, tp.primary_loyalty_id, tp.loyalty_tier,
                       tp.lifetime_miles, tp.address_city, tp.address_state, tp.address_country,
                       tp.confidence_score, tp.source_count, tp.total_bookings, tp.total_flights,
                       lm.preferred_airport, lm.communication_pref
                FROM {IDR_DATABASE}.GOLD.TRAVELER_PROFILE tp
                LEFT JOIN {IDR_DATABASE}.BRONZE.CUSTOMER_BASE lm ON tp.primary_loyalty_id = lm.loyalty_id
                ORDER BY tp.resolved_at DESC NULLS LAST
                LIMIT %s
            """, (limit,))
        else:
            cursor.execute(f"""
                SELECT tp.traveler_id, tp.full_name, tp.first_name, tp.last_name, tp.date_of_birth, tp.gender,
                       tp.nationality, tp.primary_email, tp.primary_phone, tp.primary_loyalty_id, tp.loyalty_tier,
                       tp.lifetime_miles, tp.address_city, tp.address_state, tp.address_country,
                       tp.confidence_score, tp.source_count, tp.total_bookings, tp.total_flights,
                       lm.preferred_airport, lm.communication_pref
                FROM {IDR_DATABASE}.GOLD.TRAVELER_PROFILE tp
                LEFT JOIN {IDR_DATABASE}.BRONZE.CUSTOMER_BASE lm ON tp.primary_loyalty_id = lm.loyalty_id
                ORDER BY tp.full_name
                LIMIT %s
            """, (limit,))
        
        rows = cursor.fetchall()
        travelers = [TravelerProfile(
            traveler_id=r[0], full_name=r[1], first_name=r[2], last_name=r[3],
            date_of_birth=r[4], gender=r[5], nationality=r[6], primary_email=r[7], primary_phone=r[8],
            primary_loyalty_id=r[9], loyalty_tier=r[10], lifetime_miles=r[11],
            address_city=r[12], address_state=r[13], address_country=r[14],
            confidence_score=r[15], source_count=r[16], total_bookings=r[17], total_flights=r[18],
            preferred_airport=r[19], communication_pref=r[20], has_pending_review=r[0] in pending_review_travelers
        ) for r in rows]
        
        return TravelerListResponse(travelers=travelers, total=total_count, showing=len(travelers))

@app.get("/api/profiles/{traveler_id}", response_model=TravelerDetail)
def get_traveler(traveler_id: str):
    return _get_travel_profile_detail(traveler_id)

def _get_travel_profile_detail(traveler_id: str):
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(f"""
            SELECT tp.traveler_id, tp.full_name, tp.first_name, tp.last_name, tp.date_of_birth, tp.gender,
                   tp.nationality, tp.primary_email, tp.primary_phone, tp.primary_loyalty_id, tp.loyalty_tier,
                   tp.lifetime_miles, tp.address_city, tp.address_state, tp.address_country,
                   tp.confidence_score, tp.source_count, tp.total_bookings, tp.total_flights,
                   lm.preferred_airport, lm.communication_pref
            FROM {IDR_DATABASE}.GOLD.TRAVELER_PROFILE tp
            LEFT JOIN {IDR_DATABASE}.BRONZE.CUSTOMER_BASE lm ON tp.primary_loyalty_id = lm.loyalty_id
            WHERE tp.traveler_id = %s
        """, (traveler_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Traveler not found")
        
        profile = TravelerProfile(
            traveler_id=row[0], full_name=row[1], first_name=row[2], last_name=row[3],
            date_of_birth=row[4], gender=row[5], nationality=row[6], primary_email=row[7], primary_phone=row[8],
            primary_loyalty_id=row[9], loyalty_tier=row[10], lifetime_miles=row[11],
            address_city=row[12], address_state=row[13], address_country=row[14],
            confidence_score=row[15], source_count=row[16], total_bookings=row[17], total_flights=row[18],
            preferred_airport=row[19], communication_pref=row[20]
        )
        
        cursor.execute(f"""
            SELECT DISTINCT e.identifier_type, e.identifier_value, l.source_type AS source_system,
                   CASE WHEN e.identifier_type IN ('EMAIL', 'PHONE', 'LOYALTY_ID') THEN TRUE ELSE FALSE END as is_primary
            FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER c,
                 TABLE(FLATTEN(c.source_record_ids)) fl
            JOIN {IDR_DATABASE}.SILVER.IDR_CORE_IDENTIFIER_LINK l ON fl.value::VARCHAR = l.source_record_id AND l.is_active = TRUE
            JOIN {IDR_DATABASE}.SILVER.IDR_CORE_ENTITY_IDENTIFIERS e ON l.identifier_id = e.identifier_id AND e.is_active = TRUE
            WHERE c.cluster_id = %s
            ORDER BY e.identifier_type, is_primary DESC
        """, (traveler_id,))
        identifiers = [IdentifierMapping(
            identifier_type=r[0], identifier_value=r[1], source_system=r[2], is_primary=r[3]
        ) for r in cursor.fetchall()]
        
        cursor.execute(f"""
            SELECT b.booking_id, b.pnr, b.booking_status, b.cabin_class, b.total_amount, b.flight_id,
                   f.origin, f.destination, b.scheduled_departure_time, b.scheduled_arrival_time,
                   b.actual_departure_time, b.actual_arrival_time
            FROM {IDR_DATABASE}.BRONZE.BOOKING b
            LEFT JOIN {IDR_DATABASE}.BRONZE.FLIGHT f ON b.flight_id = f.flight_id
            WHERE b.booking_id IN (
                SELECT fl.value::VARCHAR
                FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER c,
                     TABLE(FLATTEN(c.source_record_ids)) fl
                WHERE c.cluster_id = %s AND fl.value::VARCHAR LIKE 'BK%%'
            )
            ORDER BY b.scheduled_departure_time DESC NULLS LAST
        """, (traveler_id,))
        bookings = [BookingRecord(
            booking_id=r[0], pnr=r[1], booking_status=r[2], cabin_class=r[3], 
            total_amount=float(r[4]) if r[4] else None, flight_id=r[5],
            origin=r[6], destination=r[7],
            sched_departure=r[8].isoformat() if r[8] else None,
            sched_arrival=r[9].isoformat() if r[9] else None,
            actual_departure=r[10].isoformat() if r[10] else None,
            actual_arrival=r[11].isoformat() if r[11] else None
        ) for r in cursor.fetchall()]
        
        cursor.execute(f"""
            SELECT DISTINCT tp2.traveler_id, tp2.full_name, 'HOUSEHOLD' as relationship_type
            FROM {IDR_DATABASE}.GOLD.HOUSEHOLD_MEMBER hm1
            JOIN {IDR_DATABASE}.GOLD.HOUSEHOLD_MEMBER hm2 ON hm1.household_id = hm2.household_id
            JOIN {IDR_DATABASE}.GOLD.TRAVELER_PROFILE tp2 ON hm2.traveler_id = tp2.traveler_id
            WHERE hm1.traveler_id = %s AND hm2.traveler_id != %s
        """, (traveler_id, traveler_id))
        household = [HouseholdMember(
            traveler_id=r[0], full_name=r[1], relationship_type=r[2]
        ) for r in cursor.fetchall()]
        
        return TravelerDetail(profile=profile, identifiers=identifiers, bookings=bookings, household_members=household)

@app.get("/api/subscribers/{subscriber_id}", response_model=SubscriberDetail)
def get_subscriber(subscriber_id: str):
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(f"""
            SELECT tp.traveler_id, tp.full_name, tp.first_name, tp.last_name, tp.date_of_birth, tp.gender,
                   tp.nationality, tp.primary_email, tp.primary_phone, tp.primary_loyalty_id, tp.loyalty_tier,
                   tp.lifetime_miles, tp.address_city, tp.address_state, tp.address_country,
                   tp.confidence_score, tp.source_count, tp.total_bookings, tp.total_flights,
                   lm.preferred_airport, lm.communication_pref
            FROM {IDR_DATABASE}.GOLD.TRAVELER_PROFILE tp
            LEFT JOIN {IDR_DATABASE}.BRONZE.CUSTOMER_BASE lm ON tp.primary_loyalty_id = lm.loyalty_id
            WHERE tp.traveler_id = %s
        """, (subscriber_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Subscriber not found")
        
        profile = TravelerProfile(
            traveler_id=row[0], full_name=row[1], first_name=row[2], last_name=row[3],
            date_of_birth=row[4], gender=row[5], nationality=row[6], primary_email=row[7], primary_phone=row[8],
            primary_loyalty_id=row[9], loyalty_tier=row[10], lifetime_miles=row[11],
            address_city=row[12], address_state=row[13], address_country=row[14],
            confidence_score=row[15], source_count=row[16], total_bookings=row[17], total_flights=row[18],
            preferred_airport=row[19], communication_pref=row[20]
        )
        
        cursor.execute(f"""
            SELECT DISTINCT e.identifier_type, e.identifier_value, l.source_type AS source_system,
                   CASE WHEN e.identifier_type IN ('EMAIL', 'PHONE', 'LOYALTY_ID') THEN TRUE ELSE FALSE END as is_primary
            FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER c,
                 TABLE(FLATTEN(c.source_record_ids)) fl
            JOIN {IDR_DATABASE}.SILVER.IDR_CORE_IDENTIFIER_LINK l ON fl.value::VARCHAR = l.source_record_id AND l.is_active = TRUE
            JOIN {IDR_DATABASE}.SILVER.IDR_CORE_ENTITY_IDENTIFIERS e ON l.identifier_id = e.identifier_id AND e.is_active = TRUE
            WHERE c.cluster_id = %s
            ORDER BY e.identifier_type, is_primary DESC
        """, (subscriber_id,))
        identifiers = [IdentifierMapping(
            identifier_type=r[0], identifier_value=r[1], source_system=r[2], is_primary=r[3]
        ) for r in cursor.fetchall()]
        
        cursor.execute(f"""
            SELECT e.engagement_id, e.content_id, c.title, c.genre,
                   e.content_tier, e.engagement_status, e.platform,
                   e.started_at, e.ended_at, e.duration_minutes, e.revenue
            FROM {IDR_DATABASE}.SUBSCRIBER.ENGAGEMENT e
            LEFT JOIN {IDR_DATABASE}.SUBSCRIBER.CONTENT c ON e.content_id = c.content_id
            WHERE e.engagement_id IN (
                SELECT fl.value::VARCHAR
                FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER cl,
                     TABLE(FLATTEN(cl.source_record_ids)) fl
                WHERE cl.cluster_id = %s AND fl.value::VARCHAR LIKE 'BK%%'
            )
            ORDER BY e.started_at DESC NULLS LAST
        """, (subscriber_id,))
        engagements = [EngagementRecord(
            engagement_id=r[0], content_id=r[1], title=r[2], genre=r[3],
            content_tier=r[4], engagement_status=r[5], platform=r[6],
            started_at=r[7].isoformat() if r[7] else None,
            ended_at=r[8].isoformat() if r[8] else None,
            duration_minutes=r[9], revenue=float(r[10]) if r[10] else None
        ) for r in cursor.fetchall()]
        
        cursor.execute(f"""
            SELECT DISTINCT tp2.traveler_id, tp2.full_name, 'HOUSEHOLD' as relationship_type
            FROM {IDR_DATABASE}.GOLD.HOUSEHOLD_MEMBER hm1
            JOIN {IDR_DATABASE}.GOLD.HOUSEHOLD_MEMBER hm2 ON hm1.household_id = hm2.household_id
            JOIN {IDR_DATABASE}.GOLD.TRAVELER_PROFILE tp2 ON hm2.traveler_id = tp2.traveler_id
            WHERE hm1.traveler_id = %s AND hm2.traveler_id != %s
        """, (subscriber_id, subscriber_id))
        household = [HouseholdMember(
            traveler_id=r[0], full_name=r[1], relationship_type=r[2]
        ) for r in cursor.fetchall()]
        
        return SubscriberDetail(profile=profile, identifiers=identifiers, engagements=engagements, household_members=household)

@app.get("/api/engagements/{engagement_id}", response_model=EngagementDetail)
def get_engagement_detail(engagement_id: str):
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(f"""
            SELECT e.engagement_id, e.content_id, c.title, c.genre, c.content_type, c.rating,
                   e.content_tier, e.engagement_status, e.platform,
                   e.started_at, e.ended_at, e.duration_minutes,
                   e.revenue, e.currency, e.payment_method,
                   e.viewer_name, e.viewer_first_name, e.viewer_last_name,
                   e.viewer_dob, e.viewer_email, e.viewer_phone, e.account_id, e.device_id
            FROM {IDR_DATABASE}.SUBSCRIBER.ENGAGEMENT e
            LEFT JOIN {IDR_DATABASE}.SUBSCRIBER.CONTENT c ON e.content_id = c.content_id
            WHERE e.engagement_id = %s
        """, (engagement_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Engagement not found")
        
        return EngagementDetail(
            engagement_id=row[0], content_id=row[1], title=row[2], genre=row[3],
            content_type=row[4], rating=row[5], content_tier=row[6],
            engagement_status=row[7], platform=row[8],
            started_at=row[9].isoformat() if row[9] else None,
            ended_at=row[10].isoformat() if row[10] else None,
            duration_minutes=row[11],
            revenue=float(row[12]) if row[12] else None,
            currency=row[13], payment_method=row[14],
            viewer_name=row[15], viewer_first_name=row[16], viewer_last_name=row[17],
            viewer_dob=str(row[18]) if row[18] else None,
            viewer_email=row[19], viewer_phone=row[20],
            account_id=row[21], device_id=row[22]
        )

@app.get("/api/bookings/{booking_id}", response_model=BookingDetail)
def get_booking_detail(booking_id: str):
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(f"""
            SELECT b.booking_id, b.pnr, b.booking_status, b.cabin_class, b.fare_class,
                   b.seat_number, b.total_amount, b.base_fare, b.taxes_fees, b.currency,
                   b.payment_method, b.booking_channel, b.checkin_status, b.checkin_time,
                   b.passenger_name, b.passenger_first_name, b.passenger_last_name, 
                   b.passenger_dob, b.booking_email, b.booking_phone, b.loyalty_id,
                   b.flight_id, f.origin, f.destination,
                   b.scheduled_departure_time, b.scheduled_arrival_time,
                   b.actual_departure_time, b.actual_arrival_time
            FROM {IDR_DATABASE}.BRONZE.BOOKING b
            LEFT JOIN {IDR_DATABASE}.BRONZE.FLIGHT f ON b.flight_id = f.flight_id
            WHERE b.booking_id = %s
        """, (booking_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Booking not found")
        
        pnr = row[1]
        
        cursor.execute(f"""
            SELECT baggage_id, tag_number, weight_kg, bag_type, status, 
                   last_scan_location, last_scan_time
            FROM {IDR_DATABASE}.BRONZE.BAGGAGE
            WHERE pnr = %s
            ORDER BY last_scan_time DESC
        """, (pnr,))
        baggage = [BaggageRecord(
            baggage_id=r[0], tag_number=r[1], weight_kg=float(r[2]) if r[2] else None,
            bag_type=r[3], status=r[4], last_scan_location=r[5],
            last_scan_time=str(r[6]) if r[6] else None
        ) for r in cursor.fetchall()]
        
        cursor.execute(f"""
            SELECT purchase_id, ancillary_type, ancillary_desc, amount, currency, purchased_at
            FROM {IDR_DATABASE}.BRONZE.ANCILLARY_PURCHASE
            WHERE pnr = %s OR booking_id = %s
            ORDER BY purchased_at DESC
        """, (pnr, booking_id))
        ancillary = [AncillaryPurchase(
            purchase_id=r[0], ancillary_type=r[1], ancillary_desc=r[2],
            amount=float(r[3]) if r[3] else None, currency=r[4],
            purchased_at=str(r[5]) if r[5] else None
        ) for r in cursor.fetchall()]
        
        return BookingDetail(
            booking_id=row[0], pnr=row[1], booking_status=row[2], cabin_class=row[3],
            fare_class=row[4], seat_number=row[5], 
            total_amount=float(row[6]) if row[6] else None,
            base_fare=float(row[7]) if row[7] else None,
            taxes_fees=float(row[8]) if row[8] else None,
            currency=row[9], payment_method=row[10], booking_channel=row[11],
            checkin_status=row[12], checkin_time=str(row[13]) if row[13] else None,
            passenger_name=row[14], 
            passenger_first_name=row[15], passenger_last_name=row[16],
            passenger_dob=str(row[17]) if row[17] else None,
            booking_email=row[18], booking_phone=row[19], loyalty_id=row[20],
            flight_id=row[21], origin=row[22], destination=row[23],
            sched_departure=str(row[24]) if row[24] else None,
            sched_arrival=str(row[25]) if row[25] else None,
            actual_departure=str(row[26]) if row[26] else None,
            actual_arrival=str(row[27]) if row[27] else None,
            baggage=baggage, ancillary_purchases=ancillary
        )

@app.post("/api/bookings", response_model=dict)
def create_booking(booking: BookingCreate):
    with get_connection() as conn:
        cursor = conn.cursor()
        import uuid
        booking_id = f"BK-{uuid.uuid4().hex[:8].upper()}"
        
        cursor.execute(f"""
            INSERT INTO {IDR_DATABASE}.BRONZE.BOOKING 
            (booking_id, pnr, booking_email, booking_phone, loyalty_id, 
             passenger_name, passenger_first_name, passenger_last_name, 
             passenger_dob, passenger_gender, flight_id, cabin_class, 
             booking_status, total_amount, currency)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'CONFIRMED', %s, 'USD')
        """, (
            booking_id, booking.pnr, booking.booking_email, booking.booking_phone,
            booking.loyalty_id, f"{booking.passenger_first_name} {booking.passenger_last_name}",
            booking.passenger_first_name, booking.passenger_last_name,
            booking.passenger_dob, booking.passenger_gender, booking.flight_id,
            booking.cabin_class, booking.total_amount
        ))
        conn.commit()
        
        return {"booking_id": booking_id, "status": "created", "message": "Booking created. Run IDR to resolve traveler."}

@app.get("/api/review/pending", response_model=List[MatchForReview])
def get_pending_reviews():
    import json as json_module
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(f"""
            SELECT ml.match_id, 
                   ml.source_record_ids[0]::VARCHAR as src_1,
                   ml.source_record_ids[1]::VARCHAR as src_2,
                   ml.decision as match_type,
                   'match' as match_rule, 
                   1.0 as match_score, 
                   TO_VARCHAR(ml.match_details) as match_details
            FROM {IDR_DATABASE}.SILVER.IDR_CORE_MATCH_LOG ml
            WHERE ml.decision = 'REVIEW'
            ORDER BY ml.created_at DESC
        """)
        rows = cursor.fetchall()
        results = []
        for r in rows:
            details = {}
            if r[6]:
                try:
                    details = json_module.loads(r[6])
                except:
                    pass
            results.append(MatchForReview(
                match_id=r[0], identifier_id_1=r[1] or '', identifier_id_2=r[2] or '',
                match_type=r[3], match_rule=r[4], match_score=r[5],
                match_details=details,
                name_1=None, name_2=None
            ))
        return results

@app.post("/api/review/{match_id}/approve")
def approve_match(match_id: str):
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(f"""
            UPDATE {IDR_DATABASE}.SILVER.IDR_CORE_MATCH_LOG 
            SET decision = 'MATCH'
            WHERE match_id = %s
        """, (match_id,))
        conn.commit()
        return {"status": "approved", "match_id": match_id}

@app.post("/api/review/{match_id}/reject")
def reject_match(match_id: str):
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(f"""
            UPDATE {IDR_DATABASE}.SILVER.IDR_CORE_MATCH_LOG 
            SET decision = 'NO_MATCH'
            WHERE match_id = %s
        """, (match_id,))
        conn.commit()
        return {"status": "rejected", "match_id": match_id}

@app.get("/api/profiles/{traveler_id}/idr-explanation", response_model=IDRExplanation)
def get_idr_explanation(traveler_id: str):
    import json as json_module
    with get_connection() as conn:
        cursor = conn.cursor()
        
        cursor.execute(f"""
            SELECT c.cluster_id, c.source_record_ids, c.identifier_ids, c.match_id,
                   TO_VARCHAR(m.match_details) as match_details
            FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER c
            LEFT JOIN {IDR_DATABASE}.SILVER.IDR_CORE_MATCH_LOG m ON c.match_id = m.match_id AND m.is_current = TRUE
            WHERE c.cluster_id = %s AND c.status = 'ACTIVE'
        """, (traveler_id,))
        cluster = cursor.fetchone()
        
        if not cluster:
            raise HTTPException(status_code=404, detail="Cluster not found")
        
        raw_src_ids = cluster[1]
        if isinstance(raw_src_ids, str) and raw_src_ids.startswith('['):
            source_record_ids = json_module.loads(raw_src_ids)
        elif isinstance(raw_src_ids, list):
            source_record_ids = raw_src_ids
        else:
            source_record_ids = []
        
        raw_ids = cluster[2]
        if isinstance(raw_ids, str) and raw_ids.startswith('['):
            identifier_ids = json_module.loads(raw_ids)
        elif isinstance(raw_ids, list):
            identifier_ids = raw_ids
        else:
            identifier_ids = []
        
        match_details_raw = cluster[4]
        match_details = {}
        if match_details_raw:
            try:
                match_details = json_module.loads(match_details_raw)
            except:
                pass
        
        rules_used = []
        edge_scores = []
        if match_details.get('rules'):
            rules_used = list(set([r.get('rule', '') for r in match_details['rules']]))
            edge_scores = [float(r.get('score', 1.0)) for r in match_details['rules'] if r.get('score') is not None]
        
        if edge_scores:
            cluster_confidence = min(edge_scores)
        elif len(source_record_ids) > 1:
            cluster_confidence = 1.0
        else:
            cluster_confidence = 0.5
        
        def _detect_source_system(sr):
            return 'LOYALTY' if sr.startswith('LYL') else 'BOOKING'

        source_systems = list(set([_detect_source_system(sr) for sr in source_record_ids]))
        
        matching_rules = get_matching_rules(conn)
        
        matches = []
        if len(source_record_ids) > 1:
            source_list = "','".join(source_record_ids)
            cursor.execute(f"""
                SELECT NEW_SOURCE_RECORD_ID, MATCHED_SOURCE_RECORD_ID, RULE_NAME, MATCH_SCORE, IDENTIFIER_1, IDENTIFIER_2, CREATED_AT
                FROM {IDR_DATABASE}.SILVER.IDR_CORE_MATCH_RESULTS
                WHERE IS_ACTIVE = TRUE
                  AND NEW_SOURCE_RECORD_ID IN ('{source_list}')
                  AND MATCHED_SOURCE_RECORD_ID IN ('{source_list}')
            """)
            match_results_rows = cursor.fetchall()
            
            if match_results_rows:
                for i, r in enumerate(match_results_rows):
                    rule_name = r[2] or 'unknown'
                    rule_meta = matching_rules.get(rule_name, {"description": rule_name, "weight": "N/A"})
                    src1 = _detect_source_system(r[0])
                    src2 = _detect_source_system(r[1])
                    
                    if rule_name == 'AI_REVIEW_APPROVED':
                        ai_info = {}
                        if r[4]:
                            try:
                                ai_info = json_module.loads(r[4])
                            except:
                                pass
                        matches.append(MatchExplanation(
                            match_id=f"{cluster[3]}-ai-{i}",
                            identifier_1=r[0],
                            identifier_2=r[1],
                            match_type='AI_REVIEW',
                            match_rule='AI_REVIEW_APPROVED',
                            rule_description=f"AI Review approved by {ai_info.get('reviewer', 'unknown')}",
                            match_score=float(r[3]) if r[3] else float(ai_info.get('ai_score', 0.65)),
                            weight="AI",
                            source_1=src1,
                            source_2=src2,
                            processed_at=str(r[6]) if r[6] else None,
                            match_details={"ai_reasoning": ai_info.get('ai_reasoning', ''), "reviewer": ai_info.get('reviewer', '')}
                        ))
                    else:
                        matches.append(MatchExplanation(
                            match_id=f"{cluster[3]}-{i}",
                            identifier_1=r[0],
                            identifier_2=r[1],
                            match_type='IDENTITY',
                            match_rule=rule_name,
                            rule_description=rule_meta["description"],
                            match_score=float(r[3]) if r[3] else 1.0,
                            weight=rule_meta["weight"],
                            source_1=src1,
                            source_2=src2,
                            processed_at=str(r[6]) if r[6] else None,
                            match_details={"identifier_1": r[4], "identifier_2": r[5]}
                        ))
            else:
                cursor.execute(f"""
                    SELECT MATCH_DETAILS
                    FROM {IDR_DATABASE}.SILVER.IDR_CORE_MATCH_LOG
                    WHERE MATCH_ID = '{cluster[3]}'
                      AND IS_CURRENT = TRUE
                """)
                log_row = cursor.fetchone()
                if log_row and log_row[0]:
                    match_details = log_row[0] if isinstance(log_row[0], dict) else json_module.loads(log_row[0])
                    if match_details.get('rules'):
                        def extract_record_id(identifier_id):
                            if not identifier_id:
                                return None
                            parts = identifier_id.split('-')
                            if len(parts) >= 2:
                                return parts[1]
                            return None
                        
                        for i, rule_info in enumerate(match_details['rules']):
                            rule_name = rule_info.get('rule', 'unknown')
                            if rule_name == 'AI_REVIEW_APPROVED':
                                continue
                            
                            id1_raw = rule_info.get('id1', '')
                            id2_raw = rule_info.get('id2', '')
                            rec1 = extract_record_id(id1_raw)
                            rec2 = extract_record_id(id2_raw)
                            
                            if not rec1 or not rec2 or rec1 == rec2:
                                continue
                            
                            rule_meta = matching_rules.get(rule_name, {"description": rule_name, "weight": "N/A"})
                            src1 = _detect_source_system(rec1)
                            src2 = _detect_source_system(rec2)
                            
                            matches.append(MatchExplanation(
                                match_id=f"{cluster[3]}-{i}",
                                identifier_1=rec1,
                                identifier_2=rec2,
                                match_type='IDENTITY',
                                match_rule=rule_name,
                                rule_description=rule_meta["description"],
                                match_score=float(rule_info.get('score', 1.0)),
                                weight=rule_meta["weight"],
                                source_1=src1,
                                source_2=src2,
                                processed_at=None,
                                match_details={"identifier_1": id1_raw, "identifier_2": id2_raw}
                            ))
        
        source_records = []
        booking_ids = set()
        loyalty_ids = set()
        for sr in source_record_ids:
            if sr.startswith('BK'):
                booking_ids.add(sr)
            elif sr.startswith('LYL'):
                loyalty_ids.add(sr)
        
        if booking_ids:
            booking_list = "','".join(booking_ids)
            cursor.execute(f"""
                SELECT booking_id, passenger_first_name || ' ' || passenger_last_name as name,
                       booking_email, booking_phone, passenger_dob, pnr, loyalty_id
                FROM {IDR_DATABASE}.BRONZE.BOOKING
                WHERE booking_id IN ('{booking_list}')
            """)
            for r in cursor.fetchall():
                source_records.append(SourceRecord(
                    record_id=r[0],
                    source='BOOKING',
                    name=r[1],
                    email=r[2],
                    phone=r[3],
                    dob=str(r[4]) if r[4] else None,
                    pnr=r[5],
                    loyalty_tier=None,
                    loyalty_id=r[6]
                ))
        
        if loyalty_ids:
            loyalty_list = "','".join(loyalty_ids)
            cursor.execute(f"""
                SELECT loyalty_id, first_name || ' ' || last_name as name,
                       email, phone, date_of_birth, tier
                FROM {IDR_DATABASE}.BRONZE.CUSTOMER_BASE
                WHERE loyalty_id IN ('{loyalty_list}')
            """)
            for r in cursor.fetchall():
                source_records.append(SourceRecord(
                    record_id=r[0],
                    source='LOYALTY',
                    name=r[1],
                    email=r[2],
                    phone=r[3],
                    dob=str(r[4]) if r[4] else None,
                    pnr=None,
                    loyalty_tier=r[5],
                    loyalty_id=r[0]
                ))
        
        return IDRExplanation(
            traveler_id=traveler_id,
            cluster_confidence=cluster_confidence,
            rules_applied=rules_used,
            total_identifiers=len(identifier_ids),
            source_systems=source_systems,
            matches=matches,
            source_records=source_records
        )

@app.get("/api/match/{match_id}/idr-explanation", response_model=IDRExplanation)
def get_match_idr_explanation(match_id: str):
    import json as json_module
    with get_connection() as conn:
        cursor = conn.cursor()
        
        cursor.execute(f"""
            SELECT c.cluster_id
            FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER c
            WHERE c.match_id = %s
        """, (match_id,))
        cluster_row = cursor.fetchone()
        if not cluster_row:
            raise HTTPException(status_code=404, detail="Match not found")
        
        return get_idr_explanation(cluster_row[0])

@app.get("/api/stats")
def get_stats():
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(f"""
            SELECT 
                (SELECT COUNT(*) FROM {IDR_DATABASE}.GOLD.TRAVELER_PROFILE) as total_travelers,
                (SELECT COUNT(*) FROM {IDR_DATABASE}.BRONZE.BOOKING) as total_bookings,
                (SELECT COUNT(*) FROM {IDR_DATABASE}.BRONZE.CUSTOMER_BASE) as total_loyalty_members,
                (SELECT COUNT(*) FROM {IDR_DATABASE}.SILVER.IDR_CORE_MATCH_LOG WHERE decision = 'REVIEW') as pending_reviews,
                (SELECT COUNT(*) FROM {IDR_DATABASE}.GOLD.HOUSEHOLD) as households,
                (SELECT MAX(EVENT_TIMESTAMP) FROM {IDR_DATABASE}.SILVER.IDR_CORE_EVENT_LOG WHERE event_type IN ('IDR_RUN', 'IDR_COMPLETE')) as last_idr_run
        """)
        row = cursor.fetchone()
        return {
            "use_case": "TRAVEL",
            "total_travelers": row[0],
            "total_bookings": row[1],
            "total_loyalty_members": row[2],
            "pending_reviews": row[3],
            "households": row[4],
            "last_idr_run": row[5].isoformat() if row[5] else None
        }

@app.get("/api/dt-refresh")
def get_dt_refresh_time():
    dt_name = 'TRAVELER_PROFILE'
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(f"SHOW DYNAMIC TABLES LIKE '{dt_name}' IN DATABASE {IDR_DATABASE}")
        row = cursor.fetchone()
        if row:
            data_timestamp = row[20] if len(row) > 20 else None
            return {"data_timestamp": data_timestamp.isoformat() if data_timestamp else None}
        return {"data_timestamp": None}

@app.get("/api/idr/last-run")
def get_last_idr_run():
    import json
    with get_connection() as conn:
        cursor = conn.cursor()
        
        cursor.execute(f"""
            SELECT state, query_start_time, scheduled_time
            FROM TABLE(INFORMATION_SCHEMA.TASK_HISTORY(
                TASK_NAME => 'IDR_INCREMENTAL_TASK',
                SCHEDULED_TIME_RANGE_START => DATEADD('hour', -1, CURRENT_TIMESTAMP())
            ))
            WHERE state IN ('EXECUTING', 'SCHEDULED')
            ORDER BY scheduled_time DESC
            LIMIT 1
        """)
        task_row = cursor.fetchone()
        is_running = task_row and task_row[0] == 'EXECUTING'
        running_since = task_row[1].isoformat() if is_running and task_row[1] else None
        
        cursor.execute(f"""
            SELECT event_id, event_timestamp, processing_time_ms, event_details
            FROM {IDR_DATABASE}.SILVER.IDR_CORE_EVENT_LOG 
            WHERE event_type = 'IDR_COMPLETE' AND event_details IS NOT NULL
            ORDER BY event_timestamp DESC 
            LIMIT 1
        """)
        row = cursor.fetchone()
        if not row:
            if is_running:
                return {
                    "event_id": None,
                    "timestamp": None,
                    "processing_time_ms": None,
                    "details": None,
                    "clusters": None,
                    "is_running": True,
                    "running_since": running_since,
                    "use_case": "TRAVEL"
                }
            return None
        details = row[3]
        if isinstance(details, str):
            details = json.loads(details)
        event_timestamp = row[1]
        processing_time_ms = row[2] or 60000
        
        cursor.execute(f"""
            SELECT 
                SUM(CASE WHEN EVENT_TYPE = 'CREATED' THEN 1 ELSE 0 END) as clusters_created,
                SUM(CASE WHEN EVENT_TYPE = 'MERGED' THEN 1 ELSE 0 END) as clusters_merged,
                SUM(CASE WHEN EVENT_TYPE IN ('UPDATED', 'MEMBERS_ADDED') THEN 1 ELSE 0 END) as clusters_updated
            FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER_LOG
            WHERE CREATED_AT >= DATEADD(millisecond, -%s, %s)
              AND CREATED_AT <= DATEADD(minute, 1, %s)
        """, (processing_time_ms + 60000, event_timestamp, event_timestamp))
        cluster_row = cursor.fetchone()
        
        return {
            "event_id": row[0],
            "timestamp": event_timestamp.isoformat() if event_timestamp else None,
            "processing_time_ms": row[2],
            "details": details,
            "clusters": {
                "created": cluster_row[0] or 0 if cluster_row else 0,
                "merged": cluster_row[1] or 0 if cluster_row else 0,
                "updated": cluster_row[2] or 0 if cluster_row else 0
            },
            "is_running": is_running,
            "running_since": running_since,
            "use_case": "TRAVEL"
        }

@app.get("/api/idr/history")
def get_idr_history(limit: int = 50, minutes: int = None):
    with get_connection() as conn:
        cursor = conn.cursor()
        if minutes:
            cursor.execute(f"""
                SELECT 
                    event_id, 
                    event_timestamp, 
                    processing_time_ms,
                    event_details:totals:source_records:total_inserts::INT as src_inserts,
                    event_details:totals:source_records:total_deletes::INT as src_deletes,
                    event_details:totals:profiles:created::INT as prof_created,
                    event_details:totals:profiles:updated::INT as prof_updated,
                    event_details:totals:profiles:merged::INT as prof_merged,
                    event_details:totals:active_travelers::INT as travelers,
                    event_details:stages:extract:duration_ms::INT as extract_ms,
                    event_details:stages:match:duration_ms::INT as match_ms,
                    event_details:stages:cluster:duration_ms::INT as cluster_ms,
                    -- Backward compat: fallback to old field names
                    COALESCE(event_details:totals:source_records:total_inserts::INT, event_details:totals:records:created::INT) as created,
                    COALESCE(event_details:totals:profiles:updated::INT, event_details:totals:records:updated::INT) as updated,
                    COALESCE(event_details:totals:profiles:merged::INT, event_details:totals:records:merged::INT) as merged
                FROM {IDR_DATABASE}.SILVER.IDR_CORE_EVENT_LOG 
                WHERE event_type = 'IDR_COMPLETE' AND event_details IS NOT NULL
                  AND event_timestamp >= DATEADD(minute, -%s, CURRENT_TIMESTAMP())
                ORDER BY event_timestamp ASC
            """, (minutes,))
        else:
            cursor.execute(f"""
                SELECT 
                    event_id, 
                    event_timestamp, 
                    processing_time_ms,
                    event_details:totals:source_records:total_inserts::INT as src_inserts,
                    event_details:totals:source_records:total_deletes::INT as src_deletes,
                    event_details:totals:profiles:created::INT as prof_created,
                    event_details:totals:profiles:updated::INT as prof_updated,
                    event_details:totals:profiles:merged::INT as prof_merged,
                    event_details:totals:active_travelers::INT as travelers,
                    event_details:stages:extract:duration_ms::INT as extract_ms,
                    event_details:stages:match:duration_ms::INT as match_ms,
                    event_details:stages:cluster:duration_ms::INT as cluster_ms,
                    -- Backward compat: fallback to old field names
                    COALESCE(event_details:totals:source_records:total_inserts::INT, event_details:totals:records:created::INT) as created,
                    COALESCE(event_details:totals:profiles:updated::INT, event_details:totals:records:updated::INT) as updated,
                    COALESCE(event_details:totals:profiles:merged::INT, event_details:totals:records:merged::INT) as merged
                FROM {IDR_DATABASE}.SILVER.IDR_CORE_EVENT_LOG 
                WHERE event_type = 'IDR_COMPLETE' AND event_details IS NOT NULL
                ORDER BY event_timestamp DESC 
                LIMIT %s
            """, (limit,))
        rows = cursor.fetchall()
        return [{
            "event_id": row[0],
            "timestamp": row[1].isoformat() if row[1] else None,
            "processing_time_ms": row[2],
            "src_inserts": row[3],
            "src_deletes": row[4],
            "prof_created": row[5],
            "prof_updated": row[6],
            "prof_merged": row[7],
            "travelers": row[8],
            "extract_ms": row[9],
            "match_ms": row[10],
            "cluster_ms": row[11],
            # Backward compatible fields
            "created": row[12],
            "updated": row[13],
            "merged": row[14]
        } for row in rows]

@app.get("/api/idr/run-clusters")
def get_run_clusters(event_type: str, timestamp: str, window_ms: int):
    import json as json_module
    from datetime import datetime
    type_map = {
        "CREATED": ("CREATED",),
        "MERGED": ("MERGED",),
        "UPDATED": ("UPDATED", "MEMBERS_ADDED"),
    }
    db_types = type_map.get(event_type.upper())
    if not db_types:
        return []
    with get_connection() as conn:
        cursor = conn.cursor()
        placeholders = ",".join(["%s"] * len(db_types))
        cursor.execute(f"""
            SELECT DISTINCT cl.cluster_id, cl.event_type, cl.source_record_ids, cl.created_at,
                   tp.traveler_id, tp.first_name, tp.last_name
            FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER_LOG cl
            LEFT JOIN {IDR_DATABASE}.GOLD.TRAVELER_PROFILE tp ON cl.cluster_id = tp.traveler_id
            WHERE cl.event_type IN ({placeholders})
              AND cl.created_at >= DATEADD(millisecond, -{window_ms + 60000}, %s::TIMESTAMP_NTZ)
              AND cl.created_at <= DATEADD(minute, 1, %s::TIMESTAMP_NTZ)
            ORDER BY cl.created_at DESC
        """, (*db_types, timestamp, timestamp))
        rows = cursor.fetchall()
        results = []
        for row in rows:
            src_ids = []
            if row[2]:
                try:
                    src_ids = json_module.loads(row[2]) if row[2].startswith('[') else row[2].split(',')
                except:
                    src_ids = row[2].split(',')
            results.append({
                "cluster_id": row[0],
                "event_type": row[1],
                "source_record_count": len(src_ids),
                "created_at": row[3].isoformat() if row[3] else None,
                "traveler_id": row[4],
                "name": f"{row[5] or ''} {row[6] or ''}".strip() or None,
            })
        return results

class ClusterLineageEvent(BaseModel):
    log_id: str
    cluster_id: str
    event_type: str
    source_record_ids: Optional[str]
    previous_source_record_ids: Optional[str]
    merged_from_clusters: Optional[str]
    event_details: Optional[dict]
    created_at: Optional[str]

@app.get("/api/profiles/{traveler_id}/lineage")
def get_traveler_lineage(traveler_id: str):
    import json as json_module
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(f"""
            SELECT cluster_id FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER 
            WHERE cluster_id = %s AND status = 'ACTIVE'
        """, (traveler_id,))
        cluster_row = cursor.fetchone()
        
        if not cluster_row:
            return {"cluster_id": None, "lineage": [], "merged_clusters": [], "source_records": {}}
        
        cluster_id = cluster_row[0]
        
        cursor.execute(f"""
            SELECT 
                cl.log_id, cl.cluster_id, cl.event_type, cl.source_record_ids,
                cl.previous_source_record_ids, cl.merged_from_clusters,
                cl.event_details, cl.created_at, cl.match_id,
                TO_VARCHAR(ml.match_details) as match_details
            FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER_LOG cl
            LEFT JOIN {IDR_DATABASE}.SILVER.IDR_CORE_MATCH_LOG ml ON cl.match_id = ml.match_id
            WHERE cl.cluster_id = %s
            ORDER BY cl.created_at ASC
        """, (cluster_id,))
        lineage_rows = cursor.fetchall()
        
        cursor.execute(f"""
            SELECT 
                cl.log_id, cl.cluster_id, cl.event_type, cl.source_record_ids,
                cl.previous_source_record_ids, cl.merged_from_clusters,
                cl.event_details, cl.created_at, cl.match_id,
                TO_VARCHAR(ml.match_details) as match_details
            FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER_LOG cl
            LEFT JOIN {IDR_DATABASE}.SILVER.IDR_CORE_MATCH_LOG ml ON cl.match_id = ml.match_id
            WHERE cl.merged_from_clusters = %s
            ORDER BY cl.created_at ASC
        """, (cluster_id,))
        merged_into_rows = cursor.fetchall()
        
        merged_cluster_ids = set()
        for row in lineage_rows:
            if row[5]:
                merged_cluster_ids.add(row[5])
        
        merged_lineage = []
        for merged_id in merged_cluster_ids:
            cursor.execute(f"""
                SELECT 
                    cl.log_id, cl.cluster_id, cl.event_type, cl.source_record_ids,
                    cl.previous_source_record_ids, cl.merged_from_clusters,
                    cl.event_details, cl.created_at, cl.match_id,
                    TO_VARCHAR(ml.match_details) as match_details
                FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER_LOG cl
                LEFT JOIN {IDR_DATABASE}.SILVER.IDR_CORE_MATCH_LOG ml ON cl.match_id = ml.match_id
                WHERE cl.cluster_id = %s
                ORDER BY cl.created_at ASC
            """, (merged_id,))
            merged_lineage.extend(cursor.fetchall())
        
        all_record_ids = set()
        for row in lineage_rows + merged_lineage:
            if row[3]:
                try:
                    ids = json_module.loads(row[3]) if row[3].startswith('[') else row[3].split(',')
                    all_record_ids.update(ids)
                except:
                    all_record_ids.update(row[3].split(','))
            if row[4]:
                try:
                    ids = json_module.loads(row[4]) if row[4].startswith('[') else row[4].split(',')
                    all_record_ids.update(ids)
                except:
                    all_record_ids.update(row[4].split(','))
        
        source_records = {}
        booking_ids = [r for r in all_record_ids if r.startswith('BK')]
        loyalty_ids = [r for r in all_record_ids if r.startswith('LYL')]
        
        if booking_ids:
            placeholders = ','.join(['%s'] * len(booking_ids))
            cursor.execute(f"""
                SELECT booking_id, passenger_first_name || ' ' || passenger_last_name as name,
                       booking_email, booking_phone, passenger_dob, pnr, loyalty_id
                FROM {IDR_DATABASE}.BRONZE.BOOKING
                WHERE booking_id IN ({placeholders})
            """, booking_ids)
            for r in cursor.fetchall():
                source_records[r[0]] = {
                    "record_id": r[0],
                    "source": "BOOKING",
                    "name": r[1],
                    "email": r[2],
                    "phone": r[3],
                    "dob": str(r[4]) if r[4] else None,
                    "pnr": r[5],
                    "loyalty_id": r[6]
                }
        
        if loyalty_ids:
            placeholders = ','.join(['%s'] * len(loyalty_ids))
            cursor.execute(f"""
                SELECT loyalty_id, first_name || ' ' || last_name as name,
                       email, phone, date_of_birth, tier, lifetime_miles
                FROM {IDR_DATABASE}.BRONZE.CUSTOMER_BASE
                WHERE loyalty_id IN ({placeholders})
            """, loyalty_ids)
            for r in cursor.fetchall():
                source_records[r[0]] = {
                    "record_id": r[0],
                    "source": "LOYALTY",
                    "name": r[1],
                    "email": r[2],
                    "phone": r[3],
                    "dob": str(r[4]) if r[4] else None,
                    "tier": r[5],
                    "lifetime_miles": r[6]
                }
        
        def format_row(row):
            event_details = row[6]
            if isinstance(event_details, str):
                try:
                    event_details = json_module.loads(event_details)
                except:
                    event_details = None
            match_details = None
            if len(row) > 9 and row[9]:
                try:
                    match_details = json_module.loads(row[9])
                except:
                    pass
            
            # Check for AI review info if match_details has no rules
            if match_details and not match_details.get('rules') and match_details.get('members'):
                members = match_details.get('members', [])
                if len(members) >= 2:
                    cursor.execute(f"""
                        SELECT RULE_NAME, MATCH_SCORE, IDENTIFIER_1, CREATED_AT
                        FROM {IDR_DATABASE}.SILVER.IDR_CORE_MATCH_RESULTS
                        WHERE RULE_NAME = 'AI_REVIEW_APPROVED'
                          AND NEW_SOURCE_RECORD_ID IN (%s, %s)
                          AND MATCHED_SOURCE_RECORD_ID IN (%s, %s)
                        LIMIT 1
                    """, (members[0], members[1], members[0], members[1]))
                    ai_row = cursor.fetchone()
                    if ai_row and ai_row[2]:
                        try:
                            ai_info = json_module.loads(ai_row[2])
                            match_details['rules'] = [{
                                'rule': 'AI_REVIEW_APPROVED',
                                'score': ai_row[1] or ai_info.get('ai_score', 0.65),
                                'id1': members[0],
                                'id2': members[1],
                                'ai_reasoning': ai_info.get('ai_reasoning', ''),
                                'reviewer': ai_info.get('reviewer', ''),
                                'type': 'AI_REVIEW'
                            }]
                        except:
                            pass
            
            return {
                "log_id": row[0],
                "cluster_id": row[1],
                "event_type": row[2],
                "source_record_ids": row[3],
                "previous_source_record_ids": row[4],
                "merged_from_clusters": row[5],
                "event_details": event_details if isinstance(event_details, dict) else None,
                "created_at": row[7].isoformat() if row[7] else None,
                "match_id": row[8] if len(row) > 8 else None,
                "match_details": match_details
            }
        
        return {
            "cluster_id": cluster_id,
            "lineage": [format_row(r) for r in lineage_rows],
            "merged_clusters": [format_row(r) for r in merged_lineage],
            "absorbed_into": [format_row(r) for r in merged_into_rows],
            "source_records": source_records
        }

class AICandidatePair(BaseModel):
    candidate_id: str
    cluster_id_1: str
    cluster_id_2: str
    blocking_tier: int
    blocking_name: Optional[str]
    blocking_key_value: Optional[str]
    weight: Optional[int]
    status: str
    ai_score: Optional[float]
    ai_reasoning: Optional[str]
    ai_evaluated_at: Optional[str]
    reviewed_by: Optional[str] = None
    reviewed_at: Optional[str] = None
    review_decision: Optional[str] = None
    profile_1: Optional[dict] = None
    profile_2: Optional[dict] = None

class AIReviewStats(BaseModel):
    total_candidates: int
    pending: int
    match: int
    review: int
    no_match: int
    avg_score: Optional[float]

class AIReviewDecision(BaseModel):
    decision: str  # 'MATCH', 'NO_MATCH'
    reason: Optional[str] = None

@app.get("/api/ai-review/stats", response_model=AIReviewStats)
def get_ai_review_stats():
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(f"""
            SELECT 
                COUNT(*) as total,
                SUM(CASE WHEN STATUS = 'PENDING' THEN 1 ELSE 0 END) as pending,
                SUM(CASE WHEN STATUS = 'MATCH' THEN 1 ELSE 0 END) as match,
                SUM(CASE WHEN STATUS = 'REVIEW' THEN 1 ELSE 0 END) as review,
                SUM(CASE WHEN STATUS = 'NO_MATCH' THEN 1 ELSE 0 END) as no_match,
                AVG(AI_SCORE) as avg_score
            FROM {IDR_DATABASE}.SILVER.IDR_ML_AI_CANDIDATE_PAIRS
        """)
        row = cursor.fetchone()
        return AIReviewStats(
            total_candidates=row[0] or 0,
            pending=row[1] or 0,
            match=row[2] or 0,
            review=row[3] or 0,
            no_match=row[4] or 0,
            avg_score=float(row[5]) if row[5] else None
        )

@app.get("/api/ai-review/candidates", response_model=List[AICandidatePair])
def get_ai_candidates(
    status: Optional[str] = Query(None, description="Filter by status: PENDING, MATCH, REVIEW, NO_MATCH, or DECIDED for history"),
    min_score: Optional[float] = Query(None, description="Minimum AI score"),
    max_score: Optional[float] = Query(None, description="Maximum AI score"),
    include_decided: bool = Query(False, description="Include items that have been decided"),
    limit: int = Query(50, le=200)
):
    with get_connection() as conn:
        cursor = conn.cursor()
        
        where_clauses = []
        params = []
        
        if status == 'DECIDED':
            where_clauses.append("cp.REVIEWED_AT IS NOT NULL")
        elif status:
            where_clauses.append("cp.STATUS = %s")
            params.append(status.upper())
        
        if not include_decided and status != 'DECIDED':
            where_clauses.append("cp.REVIEWED_AT IS NULL")
        
        if min_score is not None:
            where_clauses.append("cp.AI_SCORE >= %s")
            params.append(min_score)
        if max_score is not None:
            where_clauses.append("cp.AI_SCORE <= %s")
            params.append(max_score)
        
        where_sql = " AND ".join(where_clauses) if where_clauses else "1=1"
        
        order_by = "cp.REVIEWED_AT DESC" if status == 'DECIDED' else "cp.AI_SCORE DESC NULLS LAST, cp.BLOCKING_TIER ASC"
        
        cursor.execute(f"""
            SELECT 
                cp.CANDIDATE_ID, cp.CLUSTER_ID_1, cp.CLUSTER_ID_2,
                cp.BLOCKING_TIER, cp.BLOCKING_NAME, cp.BLOCKING_KEY_VALUE,
                cp.WEIGHT, cp.STATUS, cp.AI_SCORE, cp.AI_REASONING, cp.AI_EVALUATED_AT,
                c1.BEST_FIRST_NAME, c1.BEST_LAST_NAME, c1.BEST_EMAIL, c1.BEST_PHONE, c1.BEST_DOB, c1.BEST_CITY,
                c2.BEST_FIRST_NAME, c2.BEST_LAST_NAME, c2.BEST_EMAIL, c2.BEST_PHONE, c2.BEST_DOB, c2.BEST_CITY,
                cp.REVIEWED_BY, cp.REVIEWED_AT, cp.REVIEW_DECISION
            FROM {IDR_DATABASE}.SILVER.IDR_ML_AI_CANDIDATE_PAIRS cp
            LEFT JOIN {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER c1 ON cp.CLUSTER_ID_1 = c1.CLUSTER_ID
            LEFT JOIN {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER c2 ON cp.CLUSTER_ID_2 = c2.CLUSTER_ID
            WHERE {where_sql}
            ORDER BY {order_by}
            LIMIT %s
        """, params + [limit])
        
        results = []
        for r in cursor.fetchall():
            results.append(AICandidatePair(
                candidate_id=r[0],
                cluster_id_1=r[1],
                cluster_id_2=r[2],
                blocking_tier=r[3],
                blocking_name=r[4],
                blocking_key_value=r[5],
                weight=r[6],
                status=r[7],
                ai_score=float(r[8]) if r[8] else None,
                ai_reasoning=r[9],
                ai_evaluated_at=r[10].isoformat() if r[10] else None,
                profile_1={
                    "first_name": r[11], "last_name": r[12], "email": r[13],
                    "phone": r[14], "dob": str(r[15]) if r[15] else None, "city": r[16]
                } if r[11] else None,
                profile_2={
                    "first_name": r[17], "last_name": r[18], "email": r[19],
                    "phone": r[20], "dob": str(r[21]) if r[21] else None, "city": r[22]
                } if r[17] else None,
                reviewed_by=r[23],
                reviewed_at=r[24].isoformat() if r[24] else None,
                review_decision=r[25]
            ))
        return results

@app.get("/api/ai-review/candidates/{candidate_id}", response_model=AICandidatePair)
def get_ai_candidate_detail(candidate_id: str):
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(f"""
            SELECT 
                cp.CANDIDATE_ID, cp.CLUSTER_ID_1, cp.CLUSTER_ID_2,
                cp.BLOCKING_TIER, cp.BLOCKING_NAME, cp.BLOCKING_KEY_VALUE,
                cp.WEIGHT, cp.STATUS, cp.AI_SCORE, cp.AI_REASONING, cp.AI_EVALUATED_AT,
                c1.BEST_FIRST_NAME, c1.BEST_LAST_NAME, c1.BEST_EMAIL, c1.BEST_PHONE, c1.BEST_DOB, c1.BEST_CITY,
                c2.BEST_FIRST_NAME, c2.BEST_LAST_NAME, c2.BEST_EMAIL, c2.BEST_PHONE, c2.BEST_DOB, c2.BEST_CITY
            FROM {IDR_DATABASE}.SILVER.IDR_ML_AI_CANDIDATE_PAIRS cp
            LEFT JOIN {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER c1 ON cp.CLUSTER_ID_1 = c1.CLUSTER_ID
            LEFT JOIN {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER c2 ON cp.CLUSTER_ID_2 = c2.CLUSTER_ID
            WHERE cp.CANDIDATE_ID = %s
        """, (candidate_id,))
        r = cursor.fetchone()
        if not r:
            raise HTTPException(status_code=404, detail="Candidate not found")
        
        return AICandidatePair(
            candidate_id=r[0],
            cluster_id_1=r[1],
            cluster_id_2=r[2],
            blocking_tier=r[3],
            blocking_name=r[4],
            blocking_key_value=r[5],
            weight=r[6],
            status=r[7],
            ai_score=float(r[8]) if r[8] else None,
            ai_reasoning=r[9],
            ai_evaluated_at=r[10].isoformat() if r[10] else None,
            profile_1={
                "first_name": r[11], "last_name": r[12], "email": r[13],
                "phone": r[14], "dob": str(r[15]) if r[15] else None, "city": r[16]
            } if r[11] else None,
            profile_2={
                "first_name": r[17], "last_name": r[18], "email": r[19],
                "phone": r[20], "dob": str(r[21]) if r[21] else None, "city": r[22]
            } if r[17] else None
        )

@app.post("/api/ai-review/candidates/{candidate_id}/decision")
def submit_ai_review_decision(candidate_id: str, decision: AIReviewDecision):
    if decision.decision not in ('MATCH', 'NO_MATCH'):
        raise HTTPException(status_code=400, detail="Decision must be MATCH or NO_MATCH")
    
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(f"""
            UPDATE {IDR_DATABASE}.SILVER.IDR_ML_AI_CANDIDATE_PAIRS
            SET STATUS = %s, 
                AI_REASONING = COALESCE(%s, AI_REASONING),
                AI_EVALUATED_AT = CURRENT_TIMESTAMP(),
                REVIEWED_BY = %s,
                REVIEWED_AT = CURRENT_TIMESTAMP(),
                REVIEW_DECISION = %s
            WHERE CANDIDATE_ID = %s
        """, (decision.decision, decision.reason, 'reviewer', decision.decision, candidate_id))
        
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Candidate not found")
        
        merge_result = None
        if decision.decision == 'MATCH':
            cursor.execute(f"CALL IDR.PROCEDURES.SP_PREPARE_AI_MERGE('{IDR_DATABASE}', %s, %s)", 
                          (candidate_id, 'reviewer'))
            prepare_result = cursor.fetchone()[0]
            if prepare_result.startswith('Error'):
                raise HTTPException(status_code=400, detail=prepare_result)
            
            cursor.execute(f"CALL IDR.PROCEDURES.SP_UPDATE_CLUSTERS('{IDR_DATABASE}')")
            
            cursor.execute(f"CALL IDR.PROCEDURES.SP_FINALIZE_AI_MERGE('{IDR_DATABASE}', %s, %s)",
                          (candidate_id, 'reviewer'))
            merge_result = prepare_result
        
        conn.commit()
        
        return {
            "status": "updated", 
            "candidate_id": candidate_id, 
            "decision": decision.decision,
            "merge_executed": decision.decision == 'MATCH',
            "merge_result": merge_result
        }

@app.post("/api/ai-review/run-evaluation")
def run_ai_evaluation(max_pairs: int = Query(1000, le=2000)):
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(f"CALL IDR.PROCEDURES.SP_IDENTIFY_AI_CANDIDATES('{IDR_DATABASE}', %s, %s, %s)", (1000, 0, False))
        identify_result = cursor.fetchone()
        cursor.execute(f"CALL IDR.PROCEDURES.SP_AI_EVALUATE_CANDIDATES('{IDR_DATABASE}', %s)", (max_pairs,))
        eval_result = cursor.fetchone()
        return {
            "identify": identify_result[0] if identify_result else {},
            "evaluate": eval_result[0] if eval_result else {}
        }

class AIEvaluationLogEntry(BaseModel):
    log_id: str
    session_id: str
    transaction_id: str
    batch_number: int
    batch_size: int
    records_processed: int
    matches: int
    reviews: int
    no_matches: int
    errors: int
    start_time: Optional[str]
    end_time: Optional[str]
    duration_ms: Optional[int]
    status: str
    error_message: Optional[str]

class AIEvaluationSession(BaseModel):
    session_id: str
    total_batches: int
    total_records: int
    total_matches: int
    total_reviews: int
    total_no_matches: int
    total_errors: int
    total_duration_ms: int
    start_time: Optional[str]
    end_time: Optional[str]
    batches: List[AIEvaluationLogEntry]

@app.get("/api/ai-review/logs")
def get_ai_evaluation_logs(limit: int = Query(10, le=20)):
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(f"""
            SELECT 
                LOG_ID, SESSION_ID, TRANSACTION_ID, BATCH_NUMBER, BATCH_SIZE,
                RECORDS_PROCESSED, MATCHES, REVIEWS, NO_MATCHES, ERRORS,
                START_TIME, END_TIME, DURATION_MS, STATUS, ERROR_MESSAGE
            FROM {IDR_DATABASE}.SILVER.IDR_ML_AI_EVALUATION_LOG
            ORDER BY START_TIME DESC
            LIMIT 200
        """)
        rows = cursor.fetchall()
        
        sessions_map: dict = {}
        for r in rows:
            session_id = r[1]
            entry = AIEvaluationLogEntry(
                log_id=r[0],
                session_id=r[1],
                transaction_id=r[2],
                batch_number=r[3],
                batch_size=r[4],
                records_processed=r[5],
                matches=r[6],
                reviews=r[7],
                no_matches=r[8],
                errors=r[9],
                start_time=r[10].isoformat() if r[10] else None,
                end_time=r[11].isoformat() if r[11] else None,
                duration_ms=r[12],
                status=r[13],
                error_message=r[14]
            )
            
            if session_id not in sessions_map:
                sessions_map[session_id] = {
                    "session_id": session_id,
                    "batches": [],
                    "total_records": 0,
                    "total_matches": 0,
                    "total_reviews": 0,
                    "total_no_matches": 0,
                    "total_errors": 0,
                    "total_duration_ms": 0,
                    "start_time": None,
                    "end_time": None
                }
            
            sessions_map[session_id]["batches"].append(entry)
            sessions_map[session_id]["total_records"] += entry.records_processed
            sessions_map[session_id]["total_matches"] += entry.matches
            sessions_map[session_id]["total_reviews"] += entry.reviews
            sessions_map[session_id]["total_no_matches"] += entry.no_matches
            sessions_map[session_id]["total_errors"] += entry.errors
            sessions_map[session_id]["total_duration_ms"] += entry.duration_ms or 0
            
            if entry.start_time:
                if not sessions_map[session_id]["start_time"] or entry.start_time < sessions_map[session_id]["start_time"]:
                    sessions_map[session_id]["start_time"] = entry.start_time
            if entry.end_time:
                if not sessions_map[session_id]["end_time"] or entry.end_time > sessions_map[session_id]["end_time"]:
                    sessions_map[session_id]["end_time"] = entry.end_time
        
        sessions = []
        for sid, sdata in sessions_map.items():
            sdata["batches"].sort(key=lambda x: x.batch_number)
            sessions.append(AIEvaluationSession(
                session_id=sdata["session_id"],
                total_batches=len(sdata["batches"]),
                total_records=sdata["total_records"],
                total_matches=sdata["total_matches"],
                total_reviews=sdata["total_reviews"],
                total_no_matches=sdata["total_no_matches"],
                total_errors=sdata["total_errors"],
                total_duration_ms=sdata["total_duration_ms"],
                start_time=sdata["start_time"],
                end_time=sdata["end_time"],
                batches=sdata["batches"]
            ))
        
        sessions.sort(key=lambda x: x.start_time or "", reverse=True)
        return sessions[:limit]

@app.post("/api/ai-review/run-identification")
def run_ai_identification(
    max_per_tier: int = Query(1000),
    min_weight: int = Query(0),
    full_rebuild: bool = Query(False)
):
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(f"CALL IDR.PROCEDURES.SP_IDENTIFY_AI_CANDIDATES('{IDR_DATABASE}', %s, %s, %s)", 
                      (max_per_tier, min_weight, full_rebuild))
        result = cursor.fetchone()
        return result[0] if result else {"error": "No result returned"}

class SegmentQuery(BaseModel):
    question: str

class SegmentResult(BaseModel):
    sql: Optional[str]
    results: Optional[List[dict]]
    total_count: int
    sample_size: int
    error: Optional[str]
    suggestions: Optional[List[str]]
    interpretation: Optional[str] = None

@app.post("/api/segment/query", response_model=SegmentResult)
async def query_segment(query: SegmentQuery):
    """Query Cortex Analyst using the semantic view for audience segmentation"""
    import requests
    
    with get_connection() as conn:
        cursor = conn.cursor()
        host = conn.host.replace('_', '-').lower()
        token = conn.rest.token
        
        request_body = {
            "messages": [
                {"role": "user", "content": [{"type": "text", "text": query.question}]}
            ],
            "semantic_view": "{IDR_DATABASE}.APP.TRAVELER_SEGMENTATION"
        }
        
        try:
            resp = requests.post(
                url=f"https://{host}/api/v2/cortex/analyst/message",
                json=request_body,
                headers={
                    "Authorization": f'Snowflake Token="{token}"',
                    "Content-Type": "application/json",
                },
                timeout=60
            )
            
            if resp.status_code >= 400:
                return SegmentResult(
                    sql=None,
                    results=None,
                    row_count=0,
                    error=f"Cortex Analyst error: {resp.text}",
                    suggestions=None
                )
            
            response_data = resp.json()
            message_content = response_data.get("message", {}).get("content", [])
            
            sql_statement = None
            suggestions = None
            interpretation = None
            
            for item in message_content:
                if item.get("type") == "sql":
                    sql_statement = item.get("statement")
                elif item.get("type") == "suggestions":
                    suggestions = item.get("suggestions", [])
                elif item.get("type") == "text":
                    interpretation = item.get("text")
            
            if sql_statement:
                import re
                # Remove any existing LIMIT clause first
                base_sql = re.sub(r'\s+LIMIT\s+\d+\s*;?\s*$', '', sql_statement, flags=re.IGNORECASE).rstrip(';')
                
                # Get total count from base SQL without LIMIT
                count_sql = f"SELECT COUNT(*) FROM ({base_sql}) AS _subq"
                try:
                    cursor.execute(count_sql)
                    total_count = cursor.fetchone()[0]
                except:
                    total_count = 0
                
                # Execute original SQL (with its LIMIT if any) or add LIMIT 100
                if re.search(r'\s+LIMIT\s+\d+', sql_statement, flags=re.IGNORECASE):
                    cursor.execute(sql_statement.rstrip(';'))
                else:
                    cursor.execute(f"{base_sql} LIMIT 100")
                columns = [desc[0] for desc in cursor.description]
                rows = cursor.fetchall()
                results = [dict(zip(columns, row)) for row in rows]
                
                for r in results:
                    for k, v in r.items():
                        if hasattr(v, 'isoformat'):
                            r[k] = v.isoformat()
                        elif isinstance(v, (int, float, str, bool, type(None))):
                            pass
                        else:
                            r[k] = str(v)
                
                return SegmentResult(
                    sql=sql_statement,
                    results=results,
                    total_count=total_count,
                    sample_size=len(results),
                    error=None,
                    suggestions=suggestions,
                    interpretation=interpretation
                )
            else:
                text_response = ""
                for item in message_content:
                    if item.get("type") == "text":
                        text_response = item.get("text", "")
                        break
                
                return SegmentResult(
                    sql=None,
                    results=None,
                    total_count=0,
                    sample_size=0,
                    error=text_response or "No SQL generated",
                    suggestions=suggestions
                )
                
        except requests.exceptions.Timeout:
            return SegmentResult(
                sql=None,
                results=None,
                total_count=0,
                sample_size=0,
                error="Request timed out",
                suggestions=None
            )
        except Exception as e:
            return SegmentResult(
                sql=None,
                results=None,
                total_count=0,
                sample_size=0,
                error=str(e),
                suggestions=None
            )

class SemanticViewField(BaseModel):
    name: str
    data_type: str
    expression: Optional[str] = None
    synonyms: List[str] = []

class SemanticViewTable(BaseModel):
    name: str
    comment: Optional[str] = None
    dimensions: List[SemanticViewField] = []
    facts: List[SemanticViewField] = []
    metrics: List[SemanticViewField] = []

class SemanticViewRelationship(BaseModel):
    from_table: str
    to_table: str
    foreign_key: List[str]
    ref_key: List[str]

class SemanticViewSchema(BaseModel):
    name: str
    comment: Optional[str] = None
    ai_instructions: Optional[str] = None
    tables: List[SemanticViewTable] = []
    relationships: List[SemanticViewRelationship] = []

@app.get("/api/semantic-view/schema", response_model=SemanticViewSchema)
def get_semantic_view_schema():
    import json as json_module
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(f"DESCRIBE SEMANTIC VIEW {IDR_DATABASE}.APP.TRAVELER_SEGMENTATION")
        rows = cursor.fetchall()
        
        schema = SemanticViewSchema(name="TRAVELER_SEGMENTATION")
        tables_map: dict = {}
        relationships: List[SemanticViewRelationship] = []
        
        current_relationship = {}
        
        for row in rows:
            object_kind = row[0]
            object_name = row[1]
            parent_entity = row[2]
            prop = row[3]
            prop_value = row[4]
            
            if object_kind == '' and prop == 'COMMENT':
                schema.comment = prop_value
            elif object_kind == 'CUSTOM_INSTRUCTION' and prop == 'AI_SQL_GENERATION':
                schema.ai_instructions = prop_value
            elif object_kind == 'TABLE':
                if object_name not in tables_map:
                    tables_map[object_name] = SemanticViewTable(name=object_name)
                if prop == 'COMMENT':
                    tables_map[object_name].comment = prop_value
            elif object_kind == 'DIMENSION':
                table_name = parent_entity
                if table_name not in tables_map:
                    tables_map[table_name] = SemanticViewTable(name=table_name)
                
                existing = next((d for d in tables_map[table_name].dimensions if d.name == object_name), None)
                if not existing:
                    existing = SemanticViewField(name=object_name, data_type='')
                    tables_map[table_name].dimensions.append(existing)
                
                if prop == 'DATA_TYPE':
                    existing.data_type = prop_value
                elif prop == 'EXPRESSION':
                    existing.expression = prop_value
                elif prop == 'SYNONYMS':
                    try:
                        existing.synonyms = json_module.loads(prop_value) if prop_value else []
                    except:
                        existing.synonyms = []
            elif object_kind == 'FACT':
                table_name = parent_entity
                if table_name not in tables_map:
                    tables_map[table_name] = SemanticViewTable(name=table_name)
                
                existing = next((f for f in tables_map[table_name].facts if f.name == object_name), None)
                if not existing:
                    existing = SemanticViewField(name=object_name, data_type='')
                    tables_map[table_name].facts.append(existing)
                
                if prop == 'DATA_TYPE':
                    existing.data_type = prop_value
                elif prop == 'EXPRESSION':
                    existing.expression = prop_value
                elif prop == 'SYNONYMS':
                    try:
                        existing.synonyms = json_module.loads(prop_value) if prop_value else []
                    except:
                        existing.synonyms = []
            elif object_kind == 'METRIC':
                table_name = parent_entity
                if table_name not in tables_map:
                    tables_map[table_name] = SemanticViewTable(name=table_name)
                
                existing = next((m for m in tables_map[table_name].metrics if m.name == object_name), None)
                if not existing:
                    existing = SemanticViewField(name=object_name, data_type='')
                    tables_map[table_name].metrics.append(existing)
                
                if prop == 'DATA_TYPE':
                    existing.data_type = prop_value
                elif prop == 'EXPRESSION':
                    existing.expression = prop_value
                elif prop == 'SYNONYMS':
                    try:
                        existing.synonyms = json_module.loads(prop_value) if prop_value else []
                    except:
                        existing.synonyms = []
            elif object_kind == 'RELATIONSHIP':
                rel_id = object_name
                if rel_id not in current_relationship:
                    current_relationship[rel_id] = {'from': '', 'to': '', 'fk': [], 'rk': []}
                
                if prop == 'TABLE':
                    current_relationship[rel_id]['from'] = prop_value
                elif prop == 'REF_TABLE':
                    current_relationship[rel_id]['to'] = prop_value
                elif prop == 'FOREIGN_KEY':
                    try:
                        current_relationship[rel_id]['fk'] = json_module.loads(prop_value) if prop_value else []
                    except:
                        current_relationship[rel_id]['fk'] = []
                elif prop == 'REF_KEY':
                    try:
                        current_relationship[rel_id]['rk'] = json_module.loads(prop_value) if prop_value else []
                    except:
                        current_relationship[rel_id]['rk'] = []
        
        for rel_id, rel_data in current_relationship.items():
            if rel_data['from'] and rel_data['to']:
                relationships.append(SemanticViewRelationship(
                    from_table=rel_data['from'],
                    to_table=rel_data['to'],
                    foreign_key=rel_data['fk'],
                    ref_key=rel_data['rk']
                ))
        
        schema.tables = list(tables_map.values())
        schema.relationships = relationships
        
        return schema

@app.post("/api/generate-data")
def generate_data():
    import random
    import string
    import csv
    import tempfile
    import shutil
    import uuid
    import hashlib
    from datetime import datetime, timedelta, timezone
    from pathlib import Path

    return _generate_travel_data()

def _generate_travel_data():
    import random
    import string
    import csv
    import tempfile
    import shutil
    import uuid
    from datetime import datetime, timedelta
    from pathlib import Path

    FIRST_NAMES = ["James", "Mary", "John", "Patricia", "Robert", "Jennifer", "Michael", "Linda",
                   "David", "Elizabeth", "William", "Barbara", "Richard", "Susan", "Joseph", "Jessica",
                   "Thomas", "Sarah", "Christopher", "Karen", "Charles", "Lisa", "Daniel", "Nancy",
                   "Matthew", "Betty", "Anthony", "Margaret", "Mark", "Sandra", "Donald", "Ashley",
                   "Steven", "Kimberly", "Paul", "Emily", "Andrew", "Donna", "Joshua", "Michelle",
                   "Kenneth", "Carol", "Kevin", "Amanda", "Brian", "Dorothy", "George", "Melissa",
                   "Timothy", "Deborah", "Ronald", "Stephanie", "Edward", "Rebecca", "Jason", "Sharon",
                   "Jeffrey", "Laura", "Ryan", "Cynthia", "Jacob", "Kathleen", "Gary", "Amy",
                   "Nicholas", "Angela", "Eric", "Shirley", "Jonathan", "Anna", "Stephen", "Brenda",
                   "Larry", "Pamela", "Justin", "Emma", "Scott", "Nicole", "Brandon", "Helen",
                   "Benjamin", "Samantha", "Samuel", "Katherine", "Raymond", "Christine", "Gregory", "Debra",
                   "Frank", "Rachel", "Alexander", "Carolyn", "Patrick", "Janet", "Jack", "Catherine"]
    LAST_NAMES = ["Smith", "Johnson", "Williams", "Brown", "Jones", "Garcia", "Miller", "Davis",
                  "Rodriguez", "Martinez", "Hernandez", "Lopez", "Gonzalez", "Wilson", "Anderson", "Thomas",
                  "Taylor", "Moore", "Jackson", "Martin", "Lee", "Perez", "Thompson", "White",
                  "Harris", "Sanchez", "Clark", "Ramirez", "Lewis", "Robinson", "Walker", "Young",
                  "Allen", "King", "Wright", "Scott", "Torres", "Nguyen", "Hill", "Flores",
                  "Green", "Adams", "Nelson", "Baker", "Hall", "Rivera", "Campbell", "Mitchell",
                  "Carter", "Roberts", "Gomez", "Phillips", "Evans", "Turner", "Diaz", "Parker"]
    US_AIRPORTS = ['JFK', 'LAX', 'ORD', 'DFW', 'DEN', 'SFO', 'SEA', 'ATL', 'MIA', 'BOS',
                   'PHX', 'IAH', 'LAS', 'MCO', 'EWR', 'MSP', 'DTW', 'PHL', 'CLT', 'SLC']
    US_CITIES = {
        'CA': ['Los Angeles', 'San Francisco', 'San Diego'],
        'NY': ['New York', 'Buffalo', 'Rochester'],
        'TX': ['Houston', 'Dallas', 'Austin'],
        'FL': ['Miami', 'Orlando', 'Tampa'],
        'IL': ['Chicago', 'Aurora', 'Naperville'],
        'GA': ['Atlanta', 'Augusta', 'Savannah'],
        'WA': ['Seattle', 'Spokane', 'Tacoma'],
        'MA': ['Boston', 'Worcester', 'Springfield'],
    }
    STREET_NAMES = ['Main St', 'Oak Ave', 'Maple Dr', 'Cedar Ln', 'Pine Rd', 'Elm St',
                    'Washington Blvd', 'Park Ave', 'Lake Dr', 'Hill Rd']
    EMAIL_DOMAINS = ['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'icloud.com', 'aol.com']
    LOYALTY_TIERS = ['BRONZE', 'SILVER', 'GOLD', 'PLATINUM']
    TIER_WEIGHTS = [0.50, 0.30, 0.15, 0.05]
    CABIN_CLASSES = ['Economy', 'Premium Economy', 'Business', 'First']
    FARE_CLASSES = ['Y', 'B', 'M', 'H', 'K', 'L', 'Q', 'V', 'W', 'S', 'N']
    BOOKING_CHANNELS = ['Web', 'Mobile App', 'Call Center', 'Airport Kiosk', 'Travel Agent']
    GDS_SOURCES = ['Amadeus', 'Sabre', 'Travelport', 'Direct']
    PAYMENT_METHODS = ['Credit Card', 'Debit Card', 'Apple Pay', 'Google Pay', 'PayPal']

    def random_us_phone():
        area_code = random.randint(201, 999)
        while area_code in [211, 311, 411, 511, 611, 711, 811, 911]:
            area_code = random.randint(201, 999)
        return f"({area_code}){random.randint(200, 999)}-{random.randint(1000, 9999)}"

    def random_us_address():
        state = random.choice(list(US_CITIES.keys()) if random.random() < 0.7 else ['CA', 'NY', 'TX', 'FL'])
        city = random.choice(US_CITIES.get(state, ['Springfield']))
        return {
            'line1': f"{random.randint(100, 9999)} {random.choice(STREET_NAMES)}",
            'city': city, 'state': state,
            'postal': f"{random.randint(10000, 99999)}", 'country': 'US'
        }

    def random_pnr():
        return ''.join(random.choices(string.ascii_uppercase + string.digits, k=6))

    def random_ticket():
        return ''.join(random.choices(string.digits, k=13))

    def random_dob(min_age=22, max_age=70):
        today = datetime.now()
        start = today - timedelta(days=max_age * 365)
        end = today - timedelta(days=min_age * 365)
        delta = end - start
        return (start + timedelta(days=random.randint(0, delta.days))).strftime('%Y-%m-%d')

    def random_seat():
        return f"{random.randint(1, 45)}{random.choice(['A', 'B', 'C', 'D', 'E', 'F'])}"

    def vary_email(email):
        if random.random() < 0.7:
            return email
        local, domain = email.split('@')
        variation_type = random.choice(['dot', 'plus', 'typo', 'domain'])
        if variation_type == 'dot':
            if '.' in local:
                return local.replace('.', '') + '@' + domain
            else:
                mid = len(local) // 2
                return local[:mid] + '.' + local[mid:] + '@' + domain
        elif variation_type == 'plus':
            return local + '+' + random.choice(['work', 'travel', 'personal']) + '@' + domain
        elif variation_type == 'typo':
            if len(local) > 3:
                idx = random.randint(1, len(local) - 2)
                return local[:idx] + local[idx + 1] + local[idx] + local[idx + 2:] + '@' + domain
        elif variation_type == 'domain':
            return local + '@' + random.choice(EMAIL_DOMAINS)
        return email

    def vary_phone(phone):
        if random.random() < 0.7:
            return phone
        digits = ''.join(c for c in phone if c.isdigit())
        if random.random() < 0.5:
            return digits
        else:
            return f"+1-{digits[:3]}-{digits[3:6]}-{digits[6:]}"

    def fuzzy_name(name):
        strategies = ['swap', 'initial', 'truncate', 'typo', 'nickname']
        strategy = random.choice(strategies)
        if strategy == 'swap' and len(name) > 3:
            idx = random.randint(1, len(name) - 2)
            return name[:idx] + name[idx + 1] + name[idx] + name[idx + 2:]
        elif strategy == 'initial':
            return name[0]
        elif strategy == 'truncate' and len(name) > 4:
            return name[:random.randint(3, len(name) - 1)]
        elif strategy == 'typo' and len(name) > 2:
            idx = random.randint(0, len(name) - 1)
            replacement = random.choice('aeiou') if name[idx].lower() not in 'aeiou' else random.choice('bcdfghjklmnpqrstvwxyz')
            return name[:idx] + replacement + name[idx + 1:]
        else:
            nicknames = {
                'James': 'Jim', 'Robert': 'Bob', 'William': 'Bill', 'Richard': 'Rick',
                'Michael': 'Mike', 'Thomas': 'Tom', 'Christopher': 'Chris', 'Daniel': 'Dan',
                'Matthew': 'Matt', 'Anthony': 'Tony', 'Joseph': 'Joe', 'Steven': 'Steve',
                'Jennifer': 'Jen', 'Elizabeth': 'Liz', 'Katherine': 'Kate', 'Patricia': 'Pat',
                'Margaret': 'Maggie', 'Rebecca': 'Becky', 'Jessica': 'Jess', 'Stephanie': 'Steph',
                'Nicholas': 'Nick', 'Benjamin': 'Ben', 'Timothy': 'Tim', 'Jonathan': 'Jon',
            }
            return nicknames.get(name, name[:3] if len(name) > 3 else name)

    try:
        tmp_dir = tempfile.mkdtemp(prefix='idr_datagen_')
        now = datetime.now()
        run_id = uuid.uuid4().hex[:8].upper()

        with get_connection() as conn:
            cursor = conn.cursor()

            cursor.execute(f"""
                SELECT FLIGHT_ID, FLIGHT_NUMBER, ORIGIN, DESTINATION,
                       SCHEDULED_DEPARTURE_TIME, SCHEDULED_ARRIVAL_TIME
                FROM {IDR_DATABASE}.BRONZE.FLIGHT ORDER BY FLIGHT_ID
            """)
            flights = []
            for row in cursor:
                flights.append({
                    'flight_id': row[0], 'flight_number': row[1],
                    'origin': row[2], 'destination': row[3],
                    'scheduled_departure_time': row[4], 'scheduled_arrival_time': row[5]
                })
            if not flights:
                raise HTTPException(status_code=500, detail="No flights found in BRONZE.FLIGHT")

            cursor.execute(f"SELECT MAX(CAST(REPLACE(BOOKING_ID, 'BK', '') AS INT)) FROM {IDR_DATABASE}.BRONZE.BOOKING")
            max_bk = cursor.fetchone()[0] or 0
            booking_id_counter = max_bk + 1

            cursor.execute(f"SELECT MAX(CAST(REPLACE(LOYALTY_ID, 'LYL', '') AS INT)) FROM {IDR_DATABASE}.BRONZE.CUSTOMER_BASE")
            max_lyl = cursor.fetchone()[0] or 0
            loyalty_id_counter = max_lyl + 1

            cursor.execute(f"""
                SELECT BOOKING_ID, PASSENGER_FIRST_NAME, PASSENGER_LAST_NAME,
                       PASSENGER_DOB, PASSENGER_GENDER, BOOKING_EMAIL, BOOKING_PHONE, LOYALTY_ID
                FROM {IDR_DATABASE}.BRONZE.BOOKING
                WHERE PASSENGER_FIRST_NAME IS NOT NULL AND PASSENGER_DOB IS NOT NULL
                ORDER BY RANDOM()
                LIMIT 10
            """)
            existing_profiles = []
            for row in cursor:
                existing_profiles.append({
                    'source_booking_id': row[0],
                    'first_name': row[1], 'last_name': row[2],
                    'date_of_birth': row[3].strftime('%Y-%m-%d') if hasattr(row[3], 'strftime') else str(row[3]),
                    'gender': row[4], 'email': row[5] or '', 'phone': row[6] or '',
                    'loyalty_id': row[7] or '',
                })

            doppelganger_pairs = []

            loyalty_members = []
            for i in range(10):
                first_name = random.choice(FIRST_NAMES)
                last_name = random.choice(LAST_NAMES)
                address = random_us_address()
                tier = random.choices(LOYALTY_TIERS, weights=TIER_WEIGHTS)[0]
                tier_miles = {'BRONZE': (0, 25000), 'SILVER': (25000, 50000), 'GOLD': (50000, 100000), 'PLATINUM': (100000, 500000)}
                lifetime_miles = random.randint(*tier_miles[tier])
                ytd_miles = random.randint(0, min(lifetime_miles, 50000))
                loyalty_members.append({
                    'loyalty_id': f"LYL{loyalty_id_counter + i:09d}",
                    'email': f"{first_name.lower()}.{last_name.lower()}{random.randint(1, 999)}@{random.choice(EMAIL_DOMAINS)}",
                    'phone': random_us_phone(),
                    'first_name': first_name, 'last_name': last_name,
                    'date_of_birth': random_dob(), 'gender': random.choice(['M', 'F']),
                    'address_line1': address['line1'], 'address_line2': '',
                    'city': address['city'], 'state': address['state'],
                    'postal_code': address['postal'], 'country': 'US', 'nationality': 'US',
                    'tier': tier, 'lifetime_miles': lifetime_miles, 'ytd_miles': ytd_miles,
                    'tier_expiry_date': (now + timedelta(days=365)).strftime('%Y-%m-%d'),
                    'enrollment_date': (now - timedelta(days=random.randint(365, 3650))).strftime('%Y-%m-%d'),
                    'preferred_airport': random.choice(US_AIRPORTS),
                    'communication_pref': random.choice(['SMS', 'EMAIL', 'NONE']),
                    'created_at': now.strftime('%Y-%m-%d %H:%M:%S'),
                    'updated_at': now.strftime('%Y-%m-%d %H:%M:%S'),
                })

            total_bookings = 50
            loyalty_booking_count = total_bookings // 2
            non_loyalty_booking_count = total_bookings - loyalty_booking_count
            bookings = []
            bk_counter = booking_id_counter

            def parse_time(time_val):
                if isinstance(time_val, str):
                    parts = time_val.split(':')
                    return int(parts[0]), int(parts[1]), int(parts[2]) if len(parts) > 2 else 0
                elif hasattr(time_val, 'hour'):
                    return time_val.hour, time_val.minute, time_val.second
                return 12, 0, 0

            def make_booking(profile, loyalty_id=''):
                nonlocal bk_counter
                flight = random.choice(flights)
                is_future = random.random() < 0.40
                if is_future:
                    flight_date = now.date() + timedelta(days=random.randint(1, 180))
                    status = 'CONFIRMED'
                else:
                    flight_date = now.date() - timedelta(days=random.randint(1, 365))
                    status = 'COMPLETED' if random.random() < 0.80 else 'CANCELLED'

                dep_h, dep_m, dep_s = parse_time(flight['scheduled_departure_time'])
                arr_h, arr_m, arr_s = parse_time(flight['scheduled_arrival_time'])
                scheduled_departure = datetime.combine(flight_date, datetime.min.time().replace(hour=dep_h, minute=dep_m, second=dep_s))
                arrival_date = flight_date + timedelta(days=1) if arr_h < dep_h else flight_date
                scheduled_arrival = datetime.combine(arrival_date, datetime.min.time().replace(hour=arr_h, minute=arr_m, second=arr_s))

                if status == 'COMPLETED':
                    actual_departure = scheduled_departure + timedelta(minutes=random.randint(0, 90))
                    actual_arrival = scheduled_arrival + timedelta(minutes=random.randint(0, 90))
                else:
                    actual_departure = None
                    actual_arrival = None

                cabin = random.choices(CABIN_CLASSES, weights=[0.70, 0.15, 0.12, 0.03])[0]
                base_fare = round(random.uniform(150, 1500), 2)
                taxes = round(base_fare * random.uniform(0.1, 0.2), 2)
                created_at = scheduled_departure - timedelta(days=random.randint(7, 90))
                has_baggage = random.random() < 0.35
                baggage_count = random.randint(1, 3) if has_baggage else 0

                booking = {
                    'booking_id': f"BK{bk_counter:08d}",
                    'pnr': random_pnr(),
                    'ticket_number': random_ticket(),
                    'booking_email': vary_email(profile['email']),
                    'booking_phone': vary_phone(profile['phone']),
                    'loyalty_id': loyalty_id,
                    'loyalty_id_capture_point': random.choice(['Booking', 'Check-In', 'Profile']) if loyalty_id else '',
                    'loyalty_id_captured_at': created_at.strftime('%Y-%m-%d %H:%M:%S') if loyalty_id else '',
                    'passenger_name': f"{profile['last_name']}/{profile['first_name']}",
                    'passenger_first_name': profile['first_name'],
                    'passenger_last_name': profile['last_name'],
                    'passenger_dob': profile['date_of_birth'],
                    'passenger_gender': profile['gender'],
                    'passport_number': '', 'passport_country': '', 'passport_expiry': '',
                    'known_traveler_num': str(random.randint(100000000, 999999999)) if random.random() < 0.3 else '',
                    'redress_number': '',
                    'flight_id': flight['flight_id'],
                    'flight_number': flight['flight_number'],
                    'scheduled_departure_time': scheduled_departure.strftime('%Y-%m-%d %H:%M:%S'),
                    'scheduled_arrival_time': scheduled_arrival.strftime('%Y-%m-%d %H:%M:%S'),
                    'actual_departure_time': actual_departure.strftime('%Y-%m-%d %H:%M:%S') if actual_departure else '',
                    'actual_arrival_time': actual_arrival.strftime('%Y-%m-%d %H:%M:%S') if actual_arrival else '',
                    'fare_class': random.choice(FARE_CLASSES),
                    'cabin_class': cabin,
                    'fare_basis_code': ''.join(random.choices(string.ascii_uppercase + string.digits, k=7)),
                    'booking_status': status,
                    'booking_channel': random.choice(BOOKING_CHANNELS),
                    'gds_source': random.choice(GDS_SOURCES),
                    'seat_number': random_seat() if status != 'CANCELLED' else '',
                    'ssr_codes': '', 'osi_remarks': '',
                    'checkin_status': 'Checked-In' if status == 'COMPLETED' else 'Not Checked In',
                    'checkin_time': (scheduled_departure - timedelta(hours=random.randint(2, 24))).strftime('%Y-%m-%d %H:%M:%S') if status == 'COMPLETED' else '',
                    'boarding_seq': str(random.randint(1, 200)) if status == 'COMPLETED' else '',
                    'baggage_count': baggage_count, 'baggage_tags': '[]',
                    'base_fare': base_fare, 'taxes_fees': taxes,
                    'total_amount': round(base_fare + taxes, 2),
                    'currency': 'USD',
                    'payment_method': random.choice(PAYMENT_METHODS),
                    'created_at': created_at.strftime('%Y-%m-%d %H:%M:%S'),
                    'updated_at': now.strftime('%Y-%m-%d %H:%M:%S'),
                }
                bk_counter += 1
                return booking

            loyalty_bookings_generated = 0
            member_idx = 0
            while loyalty_bookings_generated < loyalty_booking_count and member_idx < len(loyalty_members):
                member = loyalty_members[member_idx]
                profile = {
                    'first_name': member['first_name'], 'last_name': member['last_name'],
                    'email': member['email'], 'phone': member['phone'],
                    'date_of_birth': member['date_of_birth'], 'gender': member['gender'],
                }
                num_bookings = random.randint(3, 7)
                for _ in range(num_bookings):
                    if loyalty_bookings_generated >= loyalty_booking_count:
                        break
                    bookings.append(make_booking(profile, member['loyalty_id']))
                    loyalty_bookings_generated += 1
                member_idx += 1

            doppelganger_count = min(len(existing_profiles), total_bookings // 5)
            doppelganger_generated = 0
            for ep in existing_profiles[:doppelganger_count]:
                fuzzed_first = fuzzy_name(ep['first_name'])
                fuzzed_last = ep['last_name'] if random.random() < 0.7 else fuzzy_name(ep['last_name'])
                share_email = random.random() < 0.5
                profile = {
                    'first_name': fuzzed_first,
                    'last_name': fuzzed_last,
                    'email': ep['email'] if share_email else f"{fuzzed_first.lower()}.{fuzzed_last.lower()}{random.randint(1, 999)}@{random.choice(EMAIL_DOMAINS)}",
                    'phone': ep['phone'] if not share_email else random_us_phone(),
                    'date_of_birth': ep['date_of_birth'],
                    'gender': ep['gender'],
                }
                bk = make_booking(profile, '')
                bookings.append(bk)
                doppelganger_pairs.append({
                    'new_booking_id': bk['booking_id'],
                    'source_booking_id': ep['source_booking_id'],
                    'original_name': f"{ep['first_name']} {ep['last_name']}",
                    'fuzzy_name': f"{fuzzed_first} {fuzzed_last}",
                    'shared': 'email' if share_email else 'phone',
                })
                doppelganger_generated += 1

            vector_only_count = min(len(existing_profiles), 5)
            vector_only_generated = 0
            vector_only_pairs = []
            for ep in existing_profiles[:vector_only_count]:
                alt_first_names = {
                    'James': 'Santiago', 'Robert': 'Roberto', 'William': 'Guillaume',
                    'Michael': 'Mikhail', 'David': 'Dawid', 'John': 'Giovanni',
                    'Richard': 'Ricardo', 'Thomas': 'Tomasz', 'Christopher': 'Cristobal',
                    'Daniel': 'Daniele', 'Joseph': 'Giuseppe', 'Charles': 'Karel',
                    'Matthew': 'Matthieu', 'Anthony': 'Antoine', 'Mark': 'Marco',
                    'Steven': 'Stefan', 'Paul': 'Pablo', 'Andrew': 'Andrei',
                    'Kenneth': 'Kenichi', 'George': 'Jorge', 'Edward': 'Eduardo',
                    'Brian': 'Brayan', 'Kevin': 'Kelvin', 'Jason': 'Jayson',
                    'Mary': 'Maria', 'Patricia': 'Patrizia', 'Jennifer': 'Genevieve',
                    'Linda': 'Belinda', 'Elizabeth': 'Elisabetta', 'Barbara': 'Bärbel',
                    'Susan': 'Suzanne', 'Jessica': 'Yessica', 'Sarah': 'Sahra',
                    'Karen': 'Karin', 'Lisa': 'Liisa', 'Nancy': 'Nansi',
                    'Margaret': 'Marguerite', 'Sandra': 'Alessandra', 'Ashley': 'Ashleigh',
                    'Emily': 'Emilie', 'Donna': 'Madonna', 'Michelle': 'Micheline',
                }
                alt_first = alt_first_names.get(ep['first_name'], ep['first_name'][::-1].capitalize())
                drop_phone = vector_only_generated >= (vector_only_count - 2)
                profile = {
                    'first_name': alt_first,
                    'last_name': ep['last_name'],
                    'email': ep['email'],
                    'phone': '' if drop_phone else ep['phone'],
                    'date_of_birth': '',
                    'gender': ep['gender'],
                }
                bk = make_booking(profile, '')
                bk['passenger_dob'] = ''
                if drop_phone:
                    bk['booking_phone'] = ''
                bookings.append(bk)
                missing_tag = 'Missing DOB+Phone' if drop_phone else 'Missing DOB'
                vector_only_pairs.append({
                    'new_booking_id': bk['booking_id'],
                    'source_booking_id': ep['source_booking_id'],
                    'original_name': f"{ep['first_name']} {ep['last_name']}",
                    'vector_name': f"{alt_first} {ep['last_name']}",
                    'shared': 'email' if drop_phone else 'email+phone',
                    'missing': 'dob+phone' if drop_phone else 'dob',
                    'tag': missing_tag,
                })
                vector_only_generated += 1

            non_loyalty_booking_count = total_bookings - loyalty_booking_count - doppelganger_generated - vector_only_generated
            non_loyalty_generated = 0
            while non_loyalty_generated < non_loyalty_booking_count:
                first_name = random.choice(FIRST_NAMES)
                last_name = random.choice(LAST_NAMES)
                profile = {
                    'first_name': first_name, 'last_name': last_name,
                    'email': f"{first_name.lower()}.{last_name.lower()}{random.randint(1, 999)}@{random.choice(EMAIL_DOMAINS)}",
                    'phone': random_us_phone(),
                    'date_of_birth': random_dob(), 'gender': random.choice(['M', 'F']),
                }
                num_bookings = random.randint(3, 7)
                for _ in range(num_bookings):
                    if non_loyalty_generated >= non_loyalty_booking_count:
                        break
                    bookings.append(make_booking(profile, ''))
                    non_loyalty_generated += 1

            loyalty_columns = [
                'loyalty_id', 'email', 'phone', 'first_name', 'last_name', 'date_of_birth', 'gender',
                'address_line1', 'address_line2', 'city', 'state', 'postal_code', 'country', 'nationality',
                'tier', 'lifetime_miles', 'ytd_miles', 'tier_expiry_date', 'enrollment_date',
                'preferred_airport', 'communication_pref', 'created_at', 'updated_at'
            ]
            booking_columns = [
                'booking_id', 'pnr', 'ticket_number', 'booking_email', 'booking_phone',
                'loyalty_id', 'loyalty_id_capture_point', 'loyalty_id_captured_at',
                'passenger_name', 'passenger_first_name', 'passenger_last_name',
                'passenger_dob', 'passenger_gender', 'passport_number', 'passport_country',
                'passport_expiry', 'known_traveler_num', 'redress_number', 'flight_id', 'flight_number',
                'scheduled_departure_time', 'scheduled_arrival_time', 'actual_departure_time', 'actual_arrival_time',
                'fare_class', 'cabin_class', 'fare_basis_code', 'booking_status',
                'booking_channel', 'gds_source', 'seat_number', 'ssr_codes', 'osi_remarks',
                'checkin_status', 'checkin_time', 'boarding_seq', 'baggage_count',
                'baggage_tags', 'base_fare', 'taxes_fees', 'total_amount', 'currency',
                'payment_method', 'created_at', 'updated_at'
            ]

            loyalty_csv = Path(tmp_dir) / f'loyalty_members_{run_id}.csv'
            with open(loyalty_csv, 'w', newline='', encoding='utf-8') as f:
                writer = csv.DictWriter(f, fieldnames=loyalty_columns, extrasaction='ignore')
                writer.writeheader()
                writer.writerows(loyalty_members)

            bookings_csv = Path(tmp_dir) / f'bookings_{run_id}.csv'
            with open(bookings_csv, 'w', newline='', encoding='utf-8') as f:
                writer = csv.DictWriter(f, fieldnames=booking_columns, extrasaction='ignore')
                writer.writeheader()
                writer.writerows(bookings)

            stage_path = f"@{IDR_DATABASE}.BRONZE.SAMPLE_DATA_STAGE"

            cursor.execute(f"PUT 'file://{loyalty_csv}' '{stage_path}/generated/' AUTO_COMPRESS=FALSE OVERWRITE=TRUE")
            cursor.execute(f"PUT 'file://{bookings_csv}' '{stage_path}/generated/' AUTO_COMPRESS=FALSE OVERWRITE=TRUE")

            cursor.execute(f"""
                COPY INTO {IDR_DATABASE}.BRONZE.CUSTOMER_BASE
                FROM {stage_path}/generated/loyalty_members_{run_id}.csv
                FILE_FORMAT = (TYPE = CSV PARSE_HEADER = TRUE FIELD_OPTIONALLY_ENCLOSED_BY = '"' EMPTY_FIELD_AS_NULL = TRUE)
                MATCH_BY_COLUMN_NAME = CASE_INSENSITIVE
                ON_ERROR = 'CONTINUE'
            """)
            loyalty_result = cursor.fetchone()
            loyalty_loaded = loyalty_result[3] if loyalty_result else 0

            cursor.execute(f"""
                COPY INTO {IDR_DATABASE}.BRONZE.BOOKING
                FROM {stage_path}/generated/bookings_{run_id}.csv
                FILE_FORMAT = (TYPE = CSV PARSE_HEADER = TRUE FIELD_OPTIONALLY_ENCLOSED_BY = '"' EMPTY_FIELD_AS_NULL = TRUE)
                MATCH_BY_COLUMN_NAME = CASE_INSENSITIVE
                ON_ERROR = 'CONTINUE'
            """)
            booking_result = cursor.fetchone()
            bookings_loaded = booking_result[3] if booking_result else 0

            new_booking_ids = [b['booking_id'] for b in bookings]
            id_list = ','.join(f"'{bid}'" for bid in new_booking_ids)

            cursor.execute(f"""
                INSERT INTO {IDR_DATABASE}.SUBSCRIBER.CONTENT (CONTENT_ID, TITLE, GENRE, CONTENT_TYPE, RATING, DURATION_MINUTES, RELEASE_DATE, STATUS)
                SELECT DISTINCT
                    f.FLIGHT_ID AS CONTENT_ID,
                    CASE MOD(ABS(HASH(f.FLIGHT_ID)), 40)
                        WHEN 0 THEN 'The Last Frontier' WHEN 1 THEN 'Midnight Chronicles'
                        WHEN 2 THEN 'Ocean''s Echo' WHEN 3 THEN 'Neon Nights'
                        WHEN 4 THEN 'The Forgotten Kingdom' WHEN 5 THEN 'Starfall'
                        WHEN 6 THEN 'Whispers in the Dark' WHEN 7 THEN 'Urban Legends'
                        WHEN 8 THEN 'The Great Divide' WHEN 9 THEN 'Phoenix Rising'
                        WHEN 10 THEN 'Silent Waters' WHEN 11 THEN 'Code Red'
                        WHEN 12 THEN 'The Nomad' WHEN 13 THEN 'Broken Compass'
                        WHEN 14 THEN 'Shadow Protocol' WHEN 15 THEN 'Emerald City'
                        WHEN 16 THEN 'The Architect' WHEN 17 THEN 'Crimson Tide: Reborn'
                        WHEN 18 THEN 'Into the Wild' WHEN 19 THEN 'Glass House'
                        WHEN 20 THEN 'The Signal' WHEN 21 THEN 'Parallel Lives'
                        WHEN 22 THEN 'Desert Storm' WHEN 23 THEN 'The Remedy'
                        WHEN 24 THEN 'After Midnight' WHEN 25 THEN 'Iron Will'
                        WHEN 26 THEN 'The Vault' WHEN 27 THEN 'Northern Lights'
                        WHEN 28 THEN 'Rogue Element' WHEN 29 THEN 'The Crossing'
                        WHEN 30 THEN 'Deep Blue' WHEN 31 THEN 'Firewall'
                        WHEN 32 THEN 'The Witness' WHEN 33 THEN 'Gravity Falls'
                        WHEN 34 THEN 'Black Mirror: Extended' WHEN 35 THEN 'The Undertow'
                        WHEN 36 THEN 'Summit' WHEN 37 THEN 'Lost Signal'
                        WHEN 38 THEN 'The Return' ELSE 'Echoes'
                    END AS TITLE,
                    CASE MOD(ABS(HASH(f.FLIGHT_ID || 'genre')), 10)
                        WHEN 0 THEN 'Drama' WHEN 1 THEN 'Comedy' WHEN 2 THEN 'Action'
                        WHEN 3 THEN 'Thriller' WHEN 4 THEN 'Sci-Fi' WHEN 5 THEN 'Documentary'
                        WHEN 6 THEN 'Horror' WHEN 7 THEN 'Romance' WHEN 8 THEN 'Animation' ELSE 'Reality'
                    END AS GENRE,
                    CASE MOD(ABS(HASH(f.FLIGHT_ID || 'type')), 3)
                        WHEN 0 THEN 'Movie' WHEN 1 THEN 'Series' ELSE 'Live'
                    END AS CONTENT_TYPE,
                    CASE MOD(ABS(HASH(f.FLIGHT_ID || 'rating')), 5)
                        WHEN 0 THEN 'PG' WHEN 1 THEN 'PG-13' WHEN 2 THEN 'R' WHEN 3 THEN 'TV-MA' ELSE 'TV-14'
                    END AS RATING,
                    CASE
                        WHEN DATEDIFF(MINUTE, f.SCHEDULED_DEPARTURE_TIME, f.SCHEDULED_ARRIVAL_TIME) > 0
                        THEN LEAST(GREATEST(DATEDIFF(MINUTE, f.SCHEDULED_DEPARTURE_TIME, f.SCHEDULED_ARRIVAL_TIME) / 3, 20), 180)
                        ELSE 90
                    END AS DURATION_MINUTES,
                    COALESCE(f.SCHEDULED_DEPARTURE_TIME::DATE, CURRENT_DATE()) AS RELEASE_DATE,
                    'Available' AS STATUS
                FROM {IDR_DATABASE}.BRONZE.FLIGHT f
                WHERE f.FLIGHT_ID IN (SELECT DISTINCT FLIGHT_ID FROM {IDR_DATABASE}.BRONZE.BOOKING WHERE BOOKING_ID IN ({id_list}))
                  AND f.FLIGHT_ID NOT IN (SELECT CONTENT_ID FROM {IDR_DATABASE}.SUBSCRIBER.CONTENT)
            """)

            cursor.execute(f"""
                INSERT INTO {IDR_DATABASE}.SUBSCRIBER.ENGAGEMENT (
                    ENGAGEMENT_ID, CONTENT_ID, ENGAGEMENT_STATUS, CONTENT_TIER, PLATFORM,
                    STARTED_AT, ENDED_AT, DURATION_MINUTES, REVENUE, CURRENCY, PAYMENT_METHOD,
                    VIEWER_NAME, VIEWER_FIRST_NAME, VIEWER_LAST_NAME, VIEWER_DOB, VIEWER_GENDER,
                    VIEWER_EMAIL, VIEWER_PHONE, ACCOUNT_ID, DEVICE_ID, CREATED_AT, UPDATED_AT
                )
                SELECT
                    b.BOOKING_ID,
                    b.FLIGHT_ID,
                    CASE
                        WHEN b.BOOKING_STATUS = 'COMPLETED' THEN 'Completed'
                        WHEN b.BOOKING_STATUS = 'CONFIRMED' THEN 'In Progress'
                        ELSE 'Abandoned'
                    END,
                    CASE
                        WHEN b.CABIN_CLASS = 'Economy' THEN 'Free'
                        WHEN b.CABIN_CLASS = 'Premium Economy' THEN 'Standard'
                        WHEN b.CABIN_CLASS = 'Business' THEN 'Premium'
                        WHEN b.CABIN_CLASS = 'First' THEN 'Premium Plus'
                        ELSE 'Free'
                    END,
                    CASE
                        WHEN b.BOOKING_CHANNEL = 'Web' THEN 'Web'
                        WHEN b.BOOKING_CHANNEL = 'Mobile App' THEN 'iOS'
                        WHEN b.BOOKING_CHANNEL = 'Travel Agent' THEN 'Smart TV'
                        WHEN b.BOOKING_CHANNEL = 'Call Center' THEN 'Roku'
                        WHEN b.BOOKING_CHANNEL = 'Airport Kiosk' THEN 'Android'
                        ELSE 'Web'
                    END,
                    b.SCHEDULED_DEPARTURE_TIME,
                    b.SCHEDULED_ARRIVAL_TIME,
                    CASE
                        WHEN b.SCHEDULED_DEPARTURE_TIME IS NOT NULL AND b.SCHEDULED_ARRIVAL_TIME IS NOT NULL
                        THEN DATEDIFF(MINUTE, b.SCHEDULED_DEPARTURE_TIME, b.SCHEDULED_ARRIVAL_TIME)
                        ELSE NULL
                    END,
                    b.TOTAL_AMOUNT,
                    b.CURRENCY,
                    b.PAYMENT_METHOD,
                    b.PASSENGER_NAME,
                    b.PASSENGER_FIRST_NAME,
                    b.PASSENGER_LAST_NAME,
                    b.PASSENGER_DOB,
                    b.PASSENGER_GENDER,
                    b.BOOKING_EMAIL,
                    b.BOOKING_PHONE,
                    b.LOYALTY_ID,
                    'DEV-' || LPAD(MOD(ABS(HASH(b.BOOKING_ID)), 99999)::VARCHAR, 5, '0'),
                    b.CREATED_AT,
                    b.UPDATED_AT
                FROM {IDR_DATABASE}.BRONZE.BOOKING b
                WHERE b.BOOKING_ID IN ({id_list})
                  AND b.BOOKING_ID NOT IN (SELECT ENGAGEMENT_ID FROM {IDR_DATABASE}.SUBSCRIBER.ENGAGEMENT)
            """)
            engagements_inserted = cursor.rowcount or 0

            sample_loyalty_ids = [m['loyalty_id'] for m in loyalty_members[:3]]
            sample_booking_ids = [b['booking_id'] for b in bookings if b['loyalty_id'] == '' and b['booking_id'] not in [d['new_booking_id'] for d in doppelganger_pairs]][:3]

        shutil.rmtree(tmp_dir, ignore_errors=True)

        return {
            "status": "success",
            "loyalty_created": loyalty_loaded,
            "bookings_created": bookings_loaded,
            "engagements_created": engagements_inserted,
            "run_id": run_id,
            "response": {
                "doppelgangers": doppelganger_pairs,
                "vector_only": vector_only_pairs,
                "sample_booking_ids": sample_booking_ids,
                "sample_loyalty_ids": sample_loyalty_ids,
            },
        }

    except HTTPException:
        raise
    except Exception as e:
        if 'tmp_dir' in locals():
            shutil.rmtree(tmp_dir, ignore_errors=True)
        raise HTTPException(status_code=500, detail=str(e))

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
