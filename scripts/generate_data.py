#!/usr/bin/env python3
"""
IDR Demo - Data Generator v3
Generates loyalty members, bookings, baggage, and ancillary data
with proper PII linkage and realistic distributions.

Usage:
  python generate_data_v3.py --bookings 1000 --loyalty 100 --upload
  
Flags:
  --bookings N     Total number of bookings to generate (default: 1000)
  --loyalty N      Number of loyalty members to generate (default: 100)
  --upload         Upload generated CSVs to Snowflake stage
  --use-snowflake  Load existing flights from Snowflake
"""

import os
import random
import string
import csv
import json
import argparse
from datetime import datetime, timedelta
from pathlib import Path

random.seed(42)

OUTPUT_DIR = Path(__file__).parent.parent / 'data'
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

US_AIRPORTS = ['JFK', 'LAX', 'ORD', 'DFW', 'DEN', 'SFO', 'SEA', 'ATL', 'MIA', 'BOS',
               'PHX', 'IAH', 'LAS', 'MCO', 'EWR', 'MSP', 'DTW', 'PHL', 'CLT', 'SLC']

LOYALTY_TIERS = ['BRONZE', 'SILVER', 'GOLD', 'PLATINUM']
TIER_WEIGHTS = [0.50, 0.30, 0.15, 0.05]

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

US_STATES = ['AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA', 'HI', 'ID', 'IL',
             'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT',
             'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI',
             'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY']

US_CITIES = {
    'CA': ['Los Angeles', 'San Francisco', 'San Diego', 'San Jose', 'Sacramento'],
    'NY': ['New York', 'Buffalo', 'Rochester', 'Albany', 'Syracuse'],
    'TX': ['Houston', 'Dallas', 'Austin', 'San Antonio', 'Fort Worth'],
    'FL': ['Miami', 'Orlando', 'Tampa', 'Jacksonville', 'Fort Lauderdale'],
    'IL': ['Chicago', 'Aurora', 'Naperville', 'Joliet', 'Rockford'],
    'PA': ['Philadelphia', 'Pittsburgh', 'Allentown', 'Erie', 'Reading'],
    'AZ': ['Phoenix', 'Tucson', 'Mesa', 'Scottsdale', 'Chandler'],
    'GA': ['Atlanta', 'Augusta', 'Columbus', 'Savannah', 'Athens'],
    'WA': ['Seattle', 'Spokane', 'Tacoma', 'Vancouver', 'Bellevue'],
    'MA': ['Boston', 'Worcester', 'Springfield', 'Cambridge', 'Lowell'],
}

STREET_NAMES = ['Main St', 'Oak Ave', 'Maple Dr', 'Cedar Ln', 'Pine Rd', 'Elm St', 
                'Washington Blvd', 'Park Ave', 'Lake Dr', 'Hill Rd', 'Valley Way',
                'Forest Dr', 'Sunset Blvd', 'River Rd', 'Mountain View Dr']

EMAIL_DOMAINS = ['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'icloud.com', 'aol.com']

CABIN_CLASSES = ['Economy', 'Premium Economy', 'Business', 'First']
FARE_CLASSES = ['Y', 'B', 'M', 'H', 'K', 'L', 'Q', 'V', 'W', 'S', 'N']
BOOKING_CHANNELS = ['Web', 'Mobile App', 'Call Center', 'Airport Kiosk', 'Travel Agent']
GDS_SOURCES = ['Amadeus', 'Sabre', 'Travelport', 'Direct']
PAYMENT_METHODS = ['Credit Card', 'Debit Card', 'Apple Pay', 'Google Pay', 'PayPal']

NON_BAGGAGE_ANCILLARY = ['Special Meal', 'WiFi', 'Seat Upgrade', 'Priority Boarding', 'Lounge Access']
BAGGAGE_ANCILLARY = ['Extra Bag', 'Overweight Bag', 'Oversized Bag', 'Sports Equipment']


def random_us_phone():
    area_code = random.randint(201, 999)
    while area_code in [211, 311, 411, 511, 611, 711, 811, 911]:
        area_code = random.randint(201, 999)
    return f"({area_code}){random.randint(200, 999)}-{random.randint(1000, 9999)}"


def random_us_address():
    state = random.choice(list(US_CITIES.keys()) if random.random() < 0.7 else US_STATES)
    if state in US_CITIES:
        city = random.choice(US_CITIES[state])
    else:
        city = f"{random.choice(['North', 'South', 'East', 'West', ''])} {random.choice(LAST_NAMES)}ville".strip()
    
    return {
        'line1': f"{random.randint(100, 9999)} {random.choice(STREET_NAMES)}",
        'city': city,
        'state': state,
        'postal': f"{random.randint(10000, 99999)}",
        'country': 'US'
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


def get_snowflake_connection():
    import snowflake.connector
    return snowflake.connector.connect(connection_name=os.getenv("SNOWFLAKE_CONNECTION_NAME", "aws-east1"))


def load_flights_from_snowflake():
    conn = get_snowflake_connection()
    cursor = conn.cursor()
    cursor.execute("USE WAREHOUSE IDR_DEMO_WH")
    cursor.execute("""
        SELECT FLIGHT_ID, FLIGHT_NUMBER, ORIGIN, DESTINATION, 
               SCHEDULED_DEPARTURE_TIME, SCHEDULED_ARRIVAL_TIME
        FROM IDR_DEMO.BRONZE.FLIGHT 
        ORDER BY FLIGHT_ID
    """)
    flights = []
    for row in cursor:
        flights.append({
            'flight_id': row[0],
            'flight_number': row[1],
            'origin': row[2],
            'destination': row[3],
            'scheduled_departure_time': row[4],
            'scheduled_arrival_time': row[5]
        })
    cursor.close()
    conn.close()
    print(f"Loaded {len(flights)} flights from Snowflake")
    return flights


def generate_flights(count=100):
    """Generate flights with time-of-day schedules (no specific date)"""
    flights = []
    carriers = ['UA', 'AA', 'DL', 'WN', 'AS', 'B6']
    
    for i in range(count):
        origin, dest = random.sample(US_AIRPORTS, 2)
        dep_hour = random.randint(6, 22)
        dep_minute = random.choice([0, 15, 30, 45])
        flight_duration_hours = random.uniform(1.5, 6.0)
        arr_hour = dep_hour + int(flight_duration_hours)
        arr_minute = dep_minute + int((flight_duration_hours % 1) * 60)
        if arr_minute >= 60:
            arr_hour += 1
            arr_minute -= 60
        arr_hour = arr_hour % 24
        
        flights.append({
            'flight_id': f"FL{2000 + i:04d}",
            'flight_number': f"{random.choice(carriers)}{random.randint(100, 9999)}",
            'origin': origin,
            'destination': dest,
            'scheduled_departure_time': f"{dep_hour:02d}:{dep_minute:02d}:00",
            'scheduled_arrival_time': f"{arr_hour:02d}:{arr_minute:02d}:00"
        })
    
    return flights


def generate_loyalty_members(count=100):
    """Generate loyalty members with US-only data"""
    print(f"Generating {count} loyalty members...")
    members = []
    now = datetime.now()
    
    for i in range(count):
        first_name = random.choice(FIRST_NAMES)
        last_name = random.choice(LAST_NAMES)
        address = random_us_address()
        
        tier = random.choices(LOYALTY_TIERS, weights=TIER_WEIGHTS)[0]
        tier_miles = {
            'BRONZE': (0, 25000),
            'SILVER': (25000, 50000),
            'GOLD': (50000, 100000),
            'PLATINUM': (100000, 500000)
        }
        lifetime_miles = random.randint(*tier_miles[tier])
        ytd_miles = random.randint(0, min(lifetime_miles, 50000))
        
        member = {
            'loyalty_id': f"LYL{800000000 + i:09d}",
            'email': f"{first_name.lower()}.{last_name.lower()}{random.randint(1, 999)}@{random.choice(EMAIL_DOMAINS)}",
            'phone': random_us_phone(),
            'first_name': first_name,
            'last_name': last_name,
            'date_of_birth': random_dob(),
            'gender': random.choice(['M', 'F']),
            'address_line1': address['line1'],
            'address_line2': '',
            'city': address['city'],
            'state': address['state'],
            'postal_code': address['postal'],
            'country': 'US',
            'nationality': 'US',
            'tier': tier,
            'lifetime_miles': lifetime_miles,
            'ytd_miles': ytd_miles,
            'tier_expiry_date': (now + timedelta(days=365)).strftime('%Y-%m-%d'),
            'enrollment_date': (now - timedelta(days=random.randint(365, 3650))).strftime('%Y-%m-%d'),
            'preferred_airport': random.choice(US_AIRPORTS),
            'communication_pref': random.choice(['SMS', 'EMAIL', 'NONE']),
            'created_at': now.strftime('%Y-%m-%d %H:%M:%S'),
            'updated_at': now.strftime('%Y-%m-%d %H:%M:%S'),
        }
        members.append(member)
    
    return members


def generate_bookings(total_bookings, loyalty_members, flights):
    """
    Generate bookings split 50/50 between loyalty and non-loyalty travelers.
    Each traveler gets 3-7 bookings.
    Uses flight time-of-day and applies random dates (past or future).
    """
    print(f"Generating {total_bookings} bookings...")
    
    now = datetime.now()
    loyalty_booking_count = total_bookings // 2
    non_loyalty_booking_count = total_bookings - loyalty_booking_count
    
    bookings = []
    booking_id_counter = 1500
    
    def parse_time(time_val):
        """Parse time from various formats to (hour, minute, second)"""
        if isinstance(time_val, str):
            parts = time_val.split(':')
            return int(parts[0]), int(parts[1]), int(parts[2]) if len(parts) > 2 else 0
        elif hasattr(time_val, 'hour'):
            return time_val.hour, time_val.minute, time_val.second
        else:
            return 12, 0, 0
    
    def create_booking(profile, is_loyalty_member, loyalty_id=''):
        nonlocal booking_id_counter
        
        flight = random.choice(flights)
        is_future = random.random() < 0.40
        
        if is_future:
            flight_date = now.date() + timedelta(days=random.randint(1, 180))
            status = 'CONFIRMED'
        else:
            flight_date = now.date() - timedelta(days=random.randint(1, 365))
            if random.random() < 0.80:
                status = 'COMPLETED'
            else:
                status = 'CANCELLED'
        
        dep_h, dep_m, dep_s = parse_time(flight['scheduled_departure_time'])
        arr_h, arr_m, arr_s = parse_time(flight['scheduled_arrival_time'])
        
        scheduled_departure = datetime.combine(flight_date, datetime.min.time().replace(hour=dep_h, minute=dep_m, second=dep_s))
        if arr_h < dep_h:
            arrival_date = flight_date + timedelta(days=1)
        else:
            arrival_date = flight_date
        scheduled_arrival = datetime.combine(arrival_date, datetime.min.time().replace(hour=arr_h, minute=arr_m, second=arr_s))
        
        if status == 'COMPLETED':
            dep_delay_minutes = random.randint(0, 90)
            arr_delay_minutes = random.randint(0, 90)
            actual_departure = scheduled_departure + timedelta(minutes=dep_delay_minutes)
            actual_arrival = scheduled_arrival + timedelta(minutes=arr_delay_minutes)
        else:
            actual_departure = None
            actual_arrival = None
        
        booking_email = vary_email(profile['email'])
        booking_phone = vary_phone(profile['phone'])
        
        cabin = random.choices(CABIN_CLASSES, weights=[0.70, 0.15, 0.12, 0.03])[0]
        base_fare = round(random.uniform(150, 1500), 2)
        taxes = round(base_fare * random.uniform(0.1, 0.2), 2)
        
        created_at = scheduled_departure - timedelta(days=random.randint(7, 90))
        
        has_baggage = random.random() < 0.35
        baggage_count = random.randint(1, 3) if has_baggage else 0
        
        booking = {
            'booking_id': f"BK{booking_id_counter:08d}",
            'pnr': random_pnr(),
            'ticket_number': random_ticket(),
            'booking_email': booking_email,
            'booking_phone': booking_phone,
            'loyalty_id': loyalty_id,
            'loyalty_id_capture_point': random.choice(['Booking', 'Check-In', 'Profile']) if loyalty_id else '',
            'loyalty_id_captured_at': created_at.strftime('%Y-%m-%d %H:%M:%S') if loyalty_id else '',
            'passenger_name': f"{profile['last_name']}/{profile['first_name']}",
            'passenger_first_name': profile['first_name'],
            'passenger_last_name': profile['last_name'],
            'passenger_dob': profile['date_of_birth'],
            'passenger_gender': profile['gender'],
            'passport_number': '',
            'passport_country': '',
            'passport_expiry': '',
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
            'ssr_codes': '',
            'osi_remarks': '',
            'checkin_status': 'Checked-In' if status == 'COMPLETED' else 'Not Checked In',
            'checkin_time': (scheduled_departure - timedelta(hours=random.randint(2, 24))).strftime('%Y-%m-%d %H:%M:%S') if status == 'COMPLETED' else '',
            'boarding_seq': str(random.randint(1, 200)) if status == 'COMPLETED' else '',
            'baggage_count': baggage_count,
            'baggage_tags': '[]',
            'base_fare': base_fare,
            'taxes_fees': taxes,
            'total_amount': round(base_fare + taxes, 2),
            'currency': 'USD',
            'payment_method': random.choice(PAYMENT_METHODS),
            'created_at': created_at.strftime('%Y-%m-%d %H:%M:%S'),
            'updated_at': now.strftime('%Y-%m-%d %H:%M:%S'),
            '_has_baggage': has_baggage,
            '_is_future': is_future,
        }
        
        booking_id_counter += 1
        return booking
    
    print("  Generating loyalty member bookings...")
    loyalty_bookings_generated = 0
    member_idx = 0
    
    while loyalty_bookings_generated < loyalty_booking_count and member_idx < len(loyalty_members):
        member = loyalty_members[member_idx]
        num_bookings = random.randint(3, 7)
        
        profile = {
            'first_name': member['first_name'],
            'last_name': member['last_name'],
            'email': member['email'],
            'phone': member['phone'],
            'date_of_birth': member['date_of_birth'],
            'gender': member['gender'],
        }
        
        for _ in range(num_bookings):
            if loyalty_bookings_generated >= loyalty_booking_count:
                break
            booking = create_booking(profile, True, member['loyalty_id'])
            bookings.append(booking)
            loyalty_bookings_generated += 1
        
        member_idx += 1
    
    print("  Generating non-loyalty member bookings...")
    non_loyalty_generated = 0
    
    while non_loyalty_generated < non_loyalty_booking_count:
        first_name = random.choice(FIRST_NAMES)
        last_name = random.choice(LAST_NAMES)
        
        profile = {
            'first_name': first_name,
            'last_name': last_name,
            'email': f"{first_name.lower()}.{last_name.lower()}{random.randint(1, 999)}@{random.choice(EMAIL_DOMAINS)}",
            'phone': random_us_phone(),
            'date_of_birth': random_dob(),
            'gender': random.choice(['M', 'F']),
        }
        
        num_bookings = random.randint(3, 7)
        
        for _ in range(num_bookings):
            if non_loyalty_generated >= non_loyalty_booking_count:
                break
            booking = create_booking(profile, False, '')
            bookings.append(booking)
            non_loyalty_generated += 1
    
    return bookings


def generate_baggage(bookings):
    """Generate baggage for bookings that have baggage"""
    print("Generating baggage records...")
    baggage_records = []
    baggage_id = 5000
    
    for booking in bookings:
        if not booking['_has_baggage'] or booking['booking_status'] == 'CANCELLED':
            continue
        
        bag_count = booking['baggage_count']
        tags = []
        
        for _ in range(bag_count):
            tag = f"{random.randint(1000000000, 9999999999)}"
            tags.append(tag)
            
            baggage_records.append({
                'baggage_id': f"BAG{baggage_id:08d}",
                'pnr': booking['pnr'],
                'booking_id': booking['booking_id'],
                'tag_number': tag,
                'passenger_name': booking['passenger_name'],
                'weight_kg': round(random.uniform(5, 32), 2),
                'bag_type': random.choice(['Checked', 'Oversized', 'Special']),
                'status': random.choice(['Checked In', 'Loaded', 'In Transit', 'Arrived', 'Claimed']) if booking['booking_status'] == 'COMPLETED' else 'Checked In',
                'last_scan_location': random.choice(['Check-In', 'Security', 'Tarmac', 'Aircraft', 'Transfer', 'Carousel']),
                'last_scan_time': booking['created_at'],
                'created_at': datetime.now().strftime('%Y-%m-%d %H:%M:%S'),
            })
            baggage_id += 1
        
        booking['baggage_tags'] = json.dumps(tags)
    
    return baggage_records


def generate_ancillary(bookings, baggage_records):
    """
    Generate ancillary purchases:
    - 45% of baggage bookings have ancillary
    - 15% of non-baggage bookings have non-baggage ancillary
    """
    print("Generating ancillary purchases...")
    ancillary_records = []
    ancillary_id = 5000
    
    baggage_booking_ids = set(b['booking_id'] for b in baggage_records)
    
    for booking in bookings:
        if booking['booking_status'] == 'CANCELLED':
            continue
        
        has_baggage = booking['booking_id'] in baggage_booking_ids
        
        if has_baggage:
            if random.random() < 0.45:
                anc_type = random.choice(BAGGAGE_ANCILLARY + NON_BAGGAGE_ANCILLARY)
                ancillary_records.append({
                    'purchase_id': f"ANC{ancillary_id:08d}",
                    'pnr': booking['pnr'],
                    'booking_id': booking['booking_id'],
                    'passenger_name': booking['passenger_name'],
                    'ancillary_type': 'Baggage' if anc_type in BAGGAGE_ANCILLARY else anc_type.split()[0],
                    'ancillary_desc': anc_type,
                    'amount': round(random.uniform(25, 150), 2),
                    'currency': 'USD',
                    'purchased_at': booking['created_at'],
                })
                ancillary_id += 1
        else:
            if random.random() < 0.15:
                anc_type = random.choice(NON_BAGGAGE_ANCILLARY)
                ancillary_records.append({
                    'purchase_id': f"ANC{ancillary_id:08d}",
                    'pnr': booking['pnr'],
                    'booking_id': booking['booking_id'],
                    'passenger_name': booking['passenger_name'],
                    'ancillary_type': anc_type.split()[0],
                    'ancillary_desc': anc_type,
                    'amount': round(random.uniform(15, 100), 2),
                    'currency': 'USD',
                    'purchased_at': booking['created_at'],
                })
                ancillary_id += 1
    
    return ancillary_records


def write_csv(filename, records, columns):
    filepath = OUTPUT_DIR / filename
    with open(filepath, 'w', newline='', encoding='utf-8') as f:
        writer = csv.DictWriter(f, fieldnames=columns, extrasaction='ignore')
        writer.writeheader()
        writer.writerows(records)
    print(f"  Written: {filename} ({len(records):,} records)")
    return filepath


def upload_to_stage(files_to_upload):
    """Upload CSV files to Snowflake stage"""
    print("\nUploading files to Snowflake stage...")
    conn = get_snowflake_connection()
    cursor = conn.cursor()
    cursor.execute("USE WAREHOUSE IDR_DEMO_WH")
    
    stage_path = "@IDR_DEMO.BRONZE.SAMPLE_DATA_STAGE"
    
    for local_path, stage_subdir in files_to_upload:
        target = f"{stage_path}/{stage_subdir}"
        print(f"  Uploading {local_path.name} -> {target}")
        cursor.execute(f"PUT 'file://{local_path}' '{target}' AUTO_COMPRESS=FALSE OVERWRITE=TRUE")
        result = cursor.fetchone()
        status = result[6] if result else 'unknown'
        print(f"    Status: {status}")
    
    cursor.close()
    conn.close()
    print("Upload complete.")


def main():
    parser = argparse.ArgumentParser(description='Generate IDR Demo data')
    parser.add_argument('--bookings', type=int, default=1000, help='Total number of bookings to generate')
    parser.add_argument('--loyalty', type=int, default=100, help='Number of loyalty members to generate')
    parser.add_argument('--use-snowflake', action='store_true', help='Load flights from Snowflake')
    parser.add_argument('--upload', action='store_true', help='Upload generated CSVs to Snowflake stage')
    args = parser.parse_args()
    
    print("=" * 60)
    print("IDR Demo - Data Generator v3")
    print("=" * 60)
    print(f"Total bookings: {args.bookings}")
    print(f"Loyalty members: {args.loyalty}")
    print(f"Output directory: {OUTPUT_DIR}\n")
    
    if args.use_snowflake:
        flights = load_flights_from_snowflake()
        if not flights:
            print("No flights found in Snowflake, generating flights...")
            flights = generate_flights(200)
    else:
        flights = generate_flights(200)
        print(f"Generated {len(flights)} flights (no Snowflake connection)")
    
    loyalty_members = generate_loyalty_members(args.loyalty)
    bookings = generate_bookings(args.bookings, loyalty_members, flights)
    baggage = generate_baggage(bookings)
    ancillary = generate_ancillary(bookings, baggage)
    
    print("\nWriting CSV files...")
    
    loyalty_file = write_csv('loyalty_members_v3.csv', loyalty_members, [
        'loyalty_id', 'email', 'phone', 'first_name', 'last_name', 'date_of_birth', 'gender',
        'address_line1', 'address_line2', 'city', 'state', 'postal_code', 'country', 'nationality',
        'tier', 'lifetime_miles', 'ytd_miles', 'tier_expiry_date', 'enrollment_date',
        'preferred_airport', 'communication_pref', 'created_at', 'updated_at'
    ])
    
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
    bookings_file = write_csv('bookings_v3.csv', bookings, booking_columns)
    
    baggage_file = write_csv('baggage_v3.csv', baggage, [
        'baggage_id', 'pnr', 'booking_id', 'tag_number', 'passenger_name',
        'weight_kg', 'bag_type', 'status', 'last_scan_location', 'last_scan_time', 'created_at'
    ])
    
    ancillary_file = write_csv('ancillary_v3.csv', ancillary, [
        'purchase_id', 'pnr', 'booking_id', 'passenger_name',
        'ancillary_type', 'ancillary_desc', 'amount', 'currency', 'purchased_at'
    ])
    
    future_bookings = sum(1 for b in bookings if b.get('_is_future'))
    past_bookings = len(bookings) - future_bookings
    confirmed = sum(1 for b in bookings if b['booking_status'] == 'CONFIRMED')
    completed = sum(1 for b in bookings if b['booking_status'] == 'COMPLETED')
    cancelled = sum(1 for b in bookings if b['booking_status'] == 'CANCELLED')
    with_loyalty = sum(1 for b in bookings if b['loyalty_id'])
    with_baggage = sum(1 for b in bookings if b['_has_baggage'])
    
    print("\n" + "=" * 60)
    print("SUMMARY")
    print("=" * 60)
    print(f"  Loyalty Members:     {len(loyalty_members):,}")
    print(f"  Bookings:            {len(bookings):,}")
    print(f"    - Future (40%):    {future_bookings:,} ({future_bookings/len(bookings)*100:.1f}%)")
    print(f"    - Past (60%):      {past_bookings:,} ({past_bookings/len(bookings)*100:.1f}%)")
    print(f"    - CONFIRMED:       {confirmed:,}")
    print(f"    - COMPLETED:       {completed:,}")
    print(f"    - CANCELLED:       {cancelled:,}")
    print(f"    - With Loyalty:    {with_loyalty:,} ({with_loyalty/len(bookings)*100:.1f}%)")
    print(f"    - With Baggage:    {with_baggage:,} ({with_baggage/len(bookings)*100:.1f}%)")
    print(f"  Baggage Records:     {len(baggage):,}")
    print(f"  Ancillary Purchases: {len(ancillary):,}")
    print("=" * 60)
    print(f"\nCSV files written to: {OUTPUT_DIR}")
    
    if args.upload:
        files_to_upload = [
            (loyalty_file, 'loyalty'),
            (bookings_file, 'bookings'),
            (baggage_file, 'baggage'),
            (ancillary_file, 'ancillary'),
        ]
        upload_to_stage(files_to_upload)
        print("\n" + "=" * 60)
        print("Data generation and upload complete!")
        print("=" * 60)


if __name__ == "__main__":
    main()
