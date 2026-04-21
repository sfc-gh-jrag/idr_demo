#!/usr/bin/env python3
"""Generate 3 bookings for Larry Baker with LYL770000056"""

import os
import random
import string
import csv
from datetime import datetime, timedelta
from pathlib import Path
import snowflake.connector

random.seed(12345)

OUTPUT_DIR = Path(__file__).parent.parent / 'data'

FARE_CLASSES = ['Y', 'B', 'M', 'H', 'K', 'L', 'Q', 'V', 'W', 'S', 'N']
CABIN_CLASSES = ['Economy', 'Premium Economy', 'Business', 'First']
BOOKING_CHANNELS = ['Web', 'Mobile App', 'Call Center', 'Airport Kiosk', 'Travel Agent']
GDS_SOURCES = ['Amadeus', 'Sabre', 'Travelport', 'Direct']
PAYMENT_METHODS = ['Credit Card', 'Debit Card', 'Apple Pay', 'Google Pay', 'PayPal']

def random_pnr():
    return ''.join(random.choices(string.ascii_uppercase + string.digits, k=6))

def random_ticket():
    return ''.join(random.choices(string.digits, k=13))

def random_seat():
    return f"{random.randint(1, 45)}{random.choice(['A', 'B', 'C', 'D', 'E', 'F'])}"

def load_flights_from_snowflake():
    conn = snowflake.connector.connect(connection_name=os.getenv("SNOWFLAKE_CONNECTION_NAME", "aws-east1"))
    cursor = conn.cursor()
    cursor.execute("USE WAREHOUSE IDR_DEMO_WH")
    cursor.execute("""
        SELECT FLIGHT_ID, FLIGHT_NUMBER, ORIGIN, DESTINATION, 
               SCHEDULED_DEPARTURE_TIME, SCHEDULED_ARRIVAL_TIME
        FROM IDR_DEMO.RAW_DATA.FLIGHT 
        ORDER BY RANDOM()
        LIMIT 10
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
    return flights

def parse_time(time_val):
    if isinstance(time_val, str):
        parts = time_val.split(':')
        return int(parts[0]), int(parts[1]), int(parts[2]) if len(parts) > 2 else 0
    elif hasattr(time_val, 'hour'):
        return time_val.hour, time_val.minute, time_val.second
    else:
        return 12, 0, 0

def create_booking(booking_id, flight, profile, loyalty_id):
    now = datetime.now()
    is_future = random.random() < 0.5
    
    if is_future:
        flight_date = now.date() + timedelta(days=random.randint(1, 180))
        status = 'CONFIRMED'
    else:
        flight_date = now.date() - timedelta(days=random.randint(1, 365))
        status = 'COMPLETED'
    
    dep_h, dep_m, dep_s = parse_time(flight['scheduled_departure_time'])
    arr_h, arr_m, arr_s = parse_time(flight['scheduled_arrival_time'])
    
    scheduled_departure = datetime.combine(flight_date, datetime.min.time().replace(hour=dep_h, minute=dep_m, second=dep_s))
    if arr_h < dep_h:
        arrival_date = flight_date + timedelta(days=1)
    else:
        arrival_date = flight_date
    scheduled_arrival = datetime.combine(arrival_date, datetime.min.time().replace(hour=arr_h, minute=arr_m, second=arr_s))
    
    if status == 'COMPLETED':
        dep_delay = random.randint(0, 45)
        arr_delay = random.randint(0, 45)
        actual_departure = scheduled_departure + timedelta(minutes=dep_delay)
        actual_arrival = scheduled_arrival + timedelta(minutes=arr_delay)
    else:
        actual_departure = None
        actual_arrival = None
    
    cabin = random.choices(CABIN_CLASSES, weights=[0.70, 0.15, 0.12, 0.03])[0]
    base_fare = round(random.uniform(250, 800), 2)
    taxes = round(base_fare * random.uniform(0.1, 0.18), 2)
    created_at = scheduled_departure - timedelta(days=random.randint(14, 60))
    
    return {
        'booking_id': booking_id,
        'pnr': random_pnr(),
        'ticket_number': random_ticket(),
        'booking_email': profile['email'],
        'booking_phone': profile['phone'],
        'loyalty_id': loyalty_id,
        'loyalty_id_capture_point': 'Booking',
        'loyalty_id_captured_at': created_at.strftime('%Y-%m-%d %H:%M:%S'),
        'passenger_name': f"{profile['last_name']}/{profile['first_name']}",
        'passenger_first_name': profile['first_name'],
        'passenger_last_name': profile['last_name'],
        'passenger_dob': profile['dob'],
        'passenger_gender': 'M',
        'passport_number': '',
        'passport_country': '',
        'passport_expiry': '',
        'known_traveler_num': '',
        'redress_number': '',
        'flight_id': flight['flight_id'],
        'fare_class': random.choice(FARE_CLASSES),
        'cabin_class': cabin,
        'fare_basis_code': ''.join(random.choices(string.ascii_uppercase + string.digits, k=7)),
        'booking_status': status,
        'booking_channel': random.choice(BOOKING_CHANNELS),
        'gds_source': random.choice(GDS_SOURCES),
        'seat_number': random_seat() if status != 'CANCELLED' else '',
        'ssr_codes': '[]',
        'osi_remarks': '',
        'checkin_status': 'Checked-In' if status == 'COMPLETED' else 'Not Checked In',
        'checkin_time': (scheduled_departure - timedelta(hours=random.randint(2, 24))).strftime('%Y-%m-%d %H:%M:%S') if status == 'COMPLETED' else '',
        'boarding_seq': str(random.randint(1, 200)) if status == 'COMPLETED' else '',
        'baggage_count': random.randint(0, 2),
        'baggage_tags': '[]',
        'base_fare': base_fare,
        'taxes_fees': taxes,
        'total_amount': round(base_fare + taxes, 2),
        'currency': 'USD',
        'payment_method': random.choice(PAYMENT_METHODS),
        'created_at': created_at.strftime('%Y-%m-%d %H:%M:%S'),
        'updated_at': now.strftime('%Y-%m-%d %H:%M:%S'),
        'actual_departure_time': actual_departure.strftime('%Y-%m-%d %H:%M:%S') if actual_departure else '',
        'actual_arrival_time': actual_arrival.strftime('%Y-%m-%d %H:%M:%S') if actual_arrival else '',
        'scheduled_departure_time': scheduled_departure.strftime('%Y-%m-%d %H:%M:%S'),
        'scheduled_arrival_time': scheduled_arrival.strftime('%Y-%m-%d %H:%M:%S'),
    }

def main():
    print("Loading flights from Snowflake...")
    flights = load_flights_from_snowflake()
    print(f"Loaded {len(flights)} flights")
    
    profile = {
        'first_name': 'Larry',
        'last_name': 'Baker',
        'email': 'larry.baker77@gmail.com',
        'phone': '(555)123-4567',
        'dob': '1975-03-15'
    }
    loyalty_id = 'LYL770000056'
    
    bookings = []
    for i in range(3):
        booking_id = f"BK000990{10 + i:02d}"
        flight = flights[i % len(flights)]
        booking = create_booking(booking_id, flight, profile, loyalty_id)
        bookings.append(booking)
        print(f"Created {booking_id}: {flight['flight_number']} {flight['origin']}->{flight['destination']}")
    
    columns = [
        'booking_id', 'pnr', 'ticket_number', 'booking_email', 'booking_phone',
        'loyalty_id', 'loyalty_id_capture_point', 'loyalty_id_captured_at',
        'passenger_name', 'passenger_first_name', 'passenger_last_name',
        'passenger_dob', 'passenger_gender', 'passport_number', 'passport_country',
        'passport_expiry', 'known_traveler_num', 'redress_number', 'flight_id',
        'fare_class', 'cabin_class', 'fare_basis_code', 'booking_status',
        'booking_channel', 'gds_source', 'seat_number', 'ssr_codes', 'osi_remarks',
        'checkin_status', 'checkin_time', 'boarding_seq', 'baggage_count',
        'baggage_tags', 'base_fare', 'taxes_fees', 'total_amount', 'currency',
        'payment_method', 'created_at', 'updated_at',
        'actual_departure_time', 'actual_arrival_time', 
        'scheduled_departure_time', 'scheduled_arrival_time'
    ]
    
    output_file = OUTPUT_DIR / 'larry_baker_lyl77_v3.csv'
    with open(output_file, 'w', newline='', encoding='utf-8') as f:
        writer = csv.DictWriter(f, fieldnames=columns)
        writer.writeheader()
        writer.writerows(bookings)
    
    print(f"\nCSV written to: {output_file}")
    print(f"Columns: {len(columns)}")

if __name__ == "__main__":
    main()
