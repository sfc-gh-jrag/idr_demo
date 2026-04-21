#!/usr/bin/env python3
"""Generate synthetic baggage and ancillary purchase data for existing bookings."""

import csv
import random
from datetime import datetime, timedelta
import os
import snowflake.connector

CONN_NAME = os.getenv("SNOWFLAKE_CONNECTION_NAME") or "aws-east1"

BAG_TYPES = ["Checked", "Carry-On", "Oversized", "Special"]
BAG_STATUSES = ["Checked In", "Loaded", "In Transit", "Delivered", "Delayed"]
SCAN_LOCATIONS = ["Check-in Counter", "Security", "Gate", "Tarmac", "Aircraft", "Baggage Claim", "Transfer"]

ANCILLARY_TYPES = {
    "Seat Selection": [("Extra Legroom", 45), ("Preferred Seat", 25), ("Emergency Exit", 55), ("Window Seat", 15)],
    "Baggage": [("Extra Checked Bag", 35), ("Overweight Bag", 75), ("Sports Equipment", 100), ("Pet in Cabin", 125)],
    "Lounge": [("Lounge Access", 50), ("Premium Lounge", 85)],
    "Meal": [("Premium Meal", 25), ("Special Dietary Meal", 15), ("Snack Box", 12)],
    "Entertainment": [("WiFi Pass", 15), ("Entertainment Package", 10)],
    "Priority": [("Priority Boarding", 20), ("Priority Security", 30), ("Fast Track", 40)],
    "Insurance": [("Travel Insurance", 45), ("Trip Cancellation", 65), ("Baggage Insurance", 25)],
}

def generate_tag_number():
    return f"{random.randint(100, 999)}{random.randint(1000000, 9999999)}"

def generate_baggage_id(idx):
    return f"BAG{idx:08d}"

def generate_purchase_id(idx):
    return f"ANC{idx:08d}"

def main():
    conn = snowflake.connector.connect(connection_name=CONN_NAME)
    cursor = conn.cursor()
    
    cursor.execute("USE WAREHOUSE COMPUTE_WH")
    cursor.execute("SELECT BOOKING_ID, PNR, PASSENGER_NAME, CREATED_AT FROM IDR_DEMO.RAW_DATA.BOOKING")
    bookings = cursor.fetchall()
    print(f"Found {len(bookings)} bookings")
    
    baggage_records = []
    ancillary_records = []
    baggage_idx = 1
    ancillary_idx = 1
    
    for booking_id, pnr, passenger_name, created_at in bookings:
        if created_at is None:
            created_at = datetime.now() - timedelta(days=random.randint(1, 90))
        
        if random.random() < 0.65:
            num_bags = random.choices([1, 2, 3], weights=[60, 30, 10])[0]
            for _ in range(num_bags):
                bag_type = random.choice(BAG_TYPES)
                weight = round(random.uniform(8, 32), 2) if bag_type == "Checked" else round(random.uniform(3, 12), 2)
                scan_time = created_at + timedelta(hours=random.randint(1, 48))
                
                baggage_records.append({
                    "baggage_id": generate_baggage_id(baggage_idx),
                    "pnr": pnr,
                    "tag_number": generate_tag_number(),
                    "passenger_name": passenger_name,
                    "weight_kg": weight,
                    "bag_type": bag_type,
                    "status": random.choice(BAG_STATUSES),
                    "last_scan_location": random.choice(SCAN_LOCATIONS),
                    "last_scan_time": scan_time.strftime("%Y-%m-%d %H:%M:%S"),
                })
                baggage_idx += 1
        
        if random.random() < 0.55:
            num_purchases = random.choices([1, 2, 3, 4], weights=[50, 30, 15, 5])[0]
            selected_types = random.sample(list(ANCILLARY_TYPES.keys()), min(num_purchases, len(ANCILLARY_TYPES)))
            
            for anc_type in selected_types:
                desc, base_price = random.choice(ANCILLARY_TYPES[anc_type])
                amount = round(base_price * random.uniform(0.9, 1.2), 2)
                purchase_time = created_at + timedelta(hours=random.randint(-72, 24))
                
                ancillary_records.append({
                    "purchase_id": generate_purchase_id(ancillary_idx),
                    "pnr": pnr,
                    "booking_id": booking_id,
                    "passenger_name": passenger_name,
                    "ancillary_type": anc_type,
                    "ancillary_desc": desc,
                    "amount": amount,
                    "currency": "USD",
                    "purchased_at": purchase_time.strftime("%Y-%m-%d %H:%M:%S"),
                })
                ancillary_idx += 1
    
    print(f"Generated {len(baggage_records)} baggage records")
    print(f"Generated {len(ancillary_records)} ancillary purchase records")
    
    data_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), "data")
    os.makedirs(data_dir, exist_ok=True)
    
    baggage_file = os.path.join(data_dir, "baggage.csv")
    with open(baggage_file, "w", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=["baggage_id", "pnr", "tag_number", "passenger_name", 
                                                "weight_kg", "bag_type", "status", "last_scan_location", "last_scan_time"])
        writer.writeheader()
        writer.writerows(baggage_records)
    print(f"Wrote {baggage_file}")
    
    ancillary_file = os.path.join(data_dir, "ancillary_purchases.csv")
    with open(ancillary_file, "w", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=["purchase_id", "pnr", "booking_id", "passenger_name",
                                                "ancillary_type", "ancillary_desc", "amount", "currency", "purchased_at"])
        writer.writeheader()
        writer.writerows(ancillary_records)
    print(f"Wrote {ancillary_file}")
    
    cursor.close()
    conn.close()

if __name__ == "__main__":
    main()
