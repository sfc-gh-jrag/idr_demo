-- ============================================================================
-- IDR Demo: RAW_DATA Tables
-- Source tables for airline traveler data
-- ============================================================================

USE ROLE SYSADMIN;
USE DATABASE IDR_DEMO;
USE SCHEMA RAW_DATA;

-- -----------------------------------------------------------------------------
-- Dimension: FLIGHT
-- -----------------------------------------------------------------------------
CREATE OR REPLACE TABLE FLIGHT (
    flight_id               STRING PRIMARY KEY,
    flight_number           STRING,
    operating_carrier       STRING,
    marketing_carrier       STRING,
    origin                  STRING,
    destination             STRING,
    scheduled_departure_time TIMESTAMP_NTZ,
    scheduled_arrival_time  TIMESTAMP_NTZ,
    aircraft_type           STRING,
    gate                    STRING,
    terminal                STRING,
    created_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP()
);

-- -----------------------------------------------------------------------------
-- Dimension: LOYALTY_MEMBER
-- -----------------------------------------------------------------------------
CREATE OR REPLACE TABLE LOYALTY_MEMBER (
    loyalty_id              STRING PRIMARY KEY,
    email                   STRING,
    phone                   STRING,
    first_name              STRING,
    last_name               STRING,
    date_of_birth           DATE,
    gender                  STRING,
    address_line1           STRING,
    address_line2           STRING,
    city                    STRING,
    state                   STRING,
    postal_code             STRING,
    country                 STRING,
    tier                    STRING,
    lifetime_miles          INT,
    ytd_miles               INT,
    tier_expiry_date        DATE,
    enrollment_date         DATE,
    preferred_airport       STRING,
    communication_pref      STRING,
    created_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP(),
    updated_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP()
);

-- -----------------------------------------------------------------------------
-- Fact: BOOKING
-- -----------------------------------------------------------------------------
CREATE OR REPLACE TABLE BOOKING (
    booking_id              STRING PRIMARY KEY,
    pnr                     STRING NOT NULL,
    ticket_number           STRING,
    booking_email           STRING,
    booking_phone           STRING,
    loyalty_id              STRING,
    loyalty_id_capture_point STRING,
    loyalty_id_captured_at  TIMESTAMP_NTZ,
    passenger_name          STRING,
    passenger_first_name    STRING,
    passenger_last_name     STRING,
    passenger_dob           DATE,
    passenger_gender        STRING,
    passport_number         STRING,
    passport_country        STRING,
    passport_expiry         DATE,
    known_traveler_num      STRING,
    redress_number          STRING,
    flight_id               STRING,
    flight_number           STRING,
    scheduled_departure_time TIMESTAMP_NTZ,
    scheduled_arrival_time  TIMESTAMP_NTZ,
    actual_departure_time   TIMESTAMP_NTZ,
    actual_arrival_time     TIMESTAMP_NTZ,
    fare_class              STRING,
    cabin_class             STRING,
    fare_basis_code         STRING,
    booking_status          STRING,
    booking_channel         STRING,
    gds_source              STRING,
    seat_number             STRING,
    ssr_codes               ARRAY,
    osi_remarks             STRING,
    checkin_status          STRING,
    checkin_time            TIMESTAMP_NTZ,
    boarding_seq            STRING,
    baggage_count           INT,
    baggage_tags            ARRAY,
    base_fare               DECIMAL(10,2),
    taxes_fees              DECIMAL(10,2),
    total_amount            DECIMAL(10,2),
    currency                STRING,
    payment_method          STRING,
    created_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP(),
    updated_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP()
);

-- -----------------------------------------------------------------------------
-- Fact: ITINERARY_SEGMENT
-- -----------------------------------------------------------------------------
CREATE OR REPLACE TABLE ITINERARY_SEGMENT (
    segment_id              STRING PRIMARY KEY,
    pnr                     STRING NOT NULL,
    segment_seq             INT,
    flight_id               STRING,
    origin                  STRING,
    destination             STRING,
    departure_time          TIMESTAMP_NTZ,
    arrival_time            TIMESTAMP_NTZ,
    operating_carrier       STRING,
    marketing_carrier       STRING,
    fare_class              STRING,
    status                  STRING,
    created_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP()
);

-- -----------------------------------------------------------------------------
-- Fact: ANCILLARY_PURCHASE
-- -----------------------------------------------------------------------------
CREATE OR REPLACE TABLE ANCILLARY_PURCHASE (
    purchase_id             STRING PRIMARY KEY,
    pnr                     STRING,
    booking_id              STRING,
    passenger_name          STRING,
    ancillary_type          STRING,
    ancillary_desc          STRING,
    amount                  DECIMAL(10,2),
    currency                STRING,
    purchased_at            TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP()
);

-- -----------------------------------------------------------------------------
-- Fact: BAGGAGE
-- -----------------------------------------------------------------------------
CREATE OR REPLACE TABLE BAGGAGE (
    baggage_id              STRING PRIMARY KEY,
    pnr                     STRING,
    booking_id              STRING,
    tag_number              STRING,
    passenger_name          STRING,
    weight_kg               DECIMAL(5,2),
    bag_type                STRING,
    status                  STRING,
    last_scan_location      STRING,
    last_scan_time          TIMESTAMP_NTZ,
    created_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP()
);

-- -----------------------------------------------------------------------------
-- Fact: TOUCHPOINT_EVENT
-- -----------------------------------------------------------------------------
CREATE OR REPLACE TABLE TOUCHPOINT_EVENT (
    event_id                STRING PRIMARY KEY,
    pnr                     STRING,
    traveler_identifier     STRING,
    identifier_type         STRING,
    event_type              STRING,
    location                STRING,
    device_id               STRING,
    agent_id                STRING,
    event_timestamp         TIMESTAMP_NTZ,
    event_data              VARIANT,
    created_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP()
);

-- -----------------------------------------------------------------------------
-- Fact: WEB_SESSION
-- -----------------------------------------------------------------------------
CREATE OR REPLACE TABLE WEB_SESSION (
    session_id              STRING PRIMARY KEY,
    cookie_id               STRING,
    logged_in_email         STRING,
    device_type             STRING,
    browser                 STRING,
    os                      STRING,
    ip_address              STRING,
    ip_country              STRING,
    ip_city                 STRING,
    referrer                STRING,
    utm_source              STRING,
    utm_medium              STRING,
    utm_campaign            STRING,
    session_start           TIMESTAMP_NTZ,
    session_end             TIMESTAMP_NTZ,
    pages_viewed            INT,
    converted               BOOLEAN,
    conversion_pnr          STRING,
    created_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP()
);

-- -----------------------------------------------------------------------------
-- Fact: APP_ACTIVITY
-- -----------------------------------------------------------------------------
CREATE OR REPLACE TABLE APP_ACTIVITY (
    activity_id             STRING PRIMARY KEY,
    device_id               STRING,
    device_type             STRING,
    app_version             STRING,
    os_version              STRING,
    logged_in_email         STRING,
    logged_in_loyalty_id    STRING,
    event_type              STRING,
    event_name              STRING,
    event_data              VARIANT,
    screen_name             STRING,
    event_timestamp         TIMESTAMP_NTZ,
    created_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP()
);

-- -----------------------------------------------------------------------------
-- Fact: SEARCH_HISTORY
-- -----------------------------------------------------------------------------
CREATE OR REPLACE TABLE SEARCH_HISTORY (
    search_id               STRING PRIMARY KEY,
    session_id              STRING,
    device_id               STRING,
    cookie_id               STRING,
    logged_in_email         STRING,
    origin                  STRING,
    destination             STRING,
    departure_date          DATE,
    return_date             DATE,
    trip_type               STRING,
    passengers_adult        INT,
    passengers_child        INT,
    passengers_infant       INT,
    cabin_class             STRING,
    flexible_dates          BOOLEAN,
    searched_at             TIMESTAMP_NTZ,
    results_count           INT,
    lowest_fare             DECIMAL(10,2),
    created_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP()
);

-- -----------------------------------------------------------------------------
-- Stage for data loading
-- -----------------------------------------------------------------------------
CREATE OR REPLACE STAGE IDR_STAGE
  FILE_FORMAT = (TYPE = 'CSV' FIELD_OPTIONALLY_ENCLOSED_BY = '"' SKIP_HEADER = 1 NULL_IF = ('', 'NULL'));
