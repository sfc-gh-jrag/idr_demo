#!/usr/bin/env python3
"""Person-centric SSP identity data generator for IDR demo.

Builds a deterministic ground-truth identity graph (households → persons →
devices) from a fixed population seed, then generates incremental bid-request,
impression, and vendor-graph events for each wave.  Every wave adds new events
for returning + new persons — no data is replayed.
"""
from __future__ import annotations

import csv
import hashlib
import json
import random
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

# ─── Generator Configuration ───────────────────────────────────────────
# Adjust these to control population size, growth rate, and behavior.

BASE_HOUSEHOLDS              = 4400      # households created in wave 0
PERSONS_PER_HOUSEHOLD        = (1, 4)    # min/max persons per household
NEW_PERSONS_PER_WAVE         = 3200      # persons added each subsequent wave
RETURNING_PERSON_RATE        = 0.28      # base fraction of existing persons active per wave
RETURNING_WAVE_WINDOW        = 5         # only persons created within the last N waves can return
RETURNING_DECAY_PER_WAVE     = 0.08      # return-rate decay per wave of age (floors at 10% of base)
SESSIONS_PER_PERSON          = (1, 3)    # min/max sessions per active person per wave
BIDS_PER_SESSION             = (1, 4)    # min/max bid requests per session
SHARED_DEVICE_SESSION_RATE   = 0.30      # fraction of sessions on a shared household device

HEM_PRESENT_PROB             = 0.70      # probability a person has HEM at all
UID2_PRESENT_PROB            = 0.60
RAMPID_PRESENT_PROB          = 0.50
PPID_PRESENT_PROB            = 0.80

MAX_DISCLOSURE_DELAY         = 3         # max waves before an ID type is first revealed
COOKIE_ROTATION_RATE         = 0.12      # per-wave probability a person's cookie rotates
ID_SUPPRESSION_RATE          = 0.15      # per-session chance of omitting an optional ID
CELLULAR_IP_RATE             = 0.10      # fraction of mobile sessions using cellular IP

TAPAD_EMIT_PROB              = 0.40      # per active person per wave
EXPERIAN_EMIT_PROB           = 0.30
SHARED_DEVICES_PER_HH        = (1, 2)    # shared CTV / tablet devices per household
PERSONAL_DEVICES_PER_PERSON  = (1, 3)

POPULATION_SEED              = 42        # changing this resets the identity universe

# ─── Reference data ────────────────────────────────────────────────────

PUBLISHERS = [
    ("PUB-A001", "news-example.com"),
    ("PUB-A002", "finance-example.com"),
    ("PUB-A003", "sports-example.com"),
    ("PUB-A004", "lifestyle-example.com"),
]

APP_BUNDLES = [
    "com.nytimes.app",
    "com.hulu.app",
    "com.spotify.app",
    "com.weather.app",
]

DESKTOP_UAS = [
    ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122.0.0.0 Safari/537.36",
     "Dell", "XPS 15", "Windows", "11"),
    ("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/537.36 Chrome/122.0.0.0 Safari/537.36",
     "Apple", "MacBook Pro", "MacOS", "14.4"),
]

MOBILE_UAS = [
    ("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/122.0 Mobile Safari/537.36",
     "Google", "Pixel 8", "Android", "14"),
    ("Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 Mobile/15E148 Safari/604.1",
     "Apple", "iPhone 14", "iOS", "17.4"),
]

CTV_UAS = [
    ("Roku/DVP-12.0 (12.0.0-4184-46)", "Roku", "Ultra", "RokuOS", "12"),
    ("Mozilla/5.0 (Linux; Android TV 13)", "Sony", "Bravia", "AndroidTV", "13"),
]

AUDIENCE_SEGMENTS = [
    "sports_enthusiast", "high_income", "family_streamer",
    "budget_shopper", "tech_savvy", "frequent_traveler",
]


# ─── Helpers ────────────────────────────────────────────────────────────

def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _iso_ts(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _sha256(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _choose(rng: random.Random, items: list) -> Any:
    return items[rng.randrange(len(items))]


def _maybe(rng: random.Random, p: float) -> bool:
    return rng.random() < p


def _devicetype_code(device_type: str) -> int:
    if device_type in ("desktop_web", "mobile_web"):
        return 2
    if device_type == "ctv":
        return 3
    return 4


# ─── Data model ─────────────────────────────────────────────────────────

@dataclass
class Device:
    device_type: str
    ua: str
    make: str
    model: str
    os: str
    osv: str
    cookie: Optional[str]
    ifa: Optional[str]
    ifa_type: Optional[str]
    id5_eid: Optional[str]


@dataclass
class Person:
    person_idx: int
    created_wave: int
    hem: Optional[str]
    uid2: Optional[str]
    rampid: Optional[str]
    ppid: Optional[str]
    personal_devices: List[Device]
    tapad_person_id: str
    experian_person_id: str
    yob: int
    gender: str
    disclosure_wave: Dict[str, int]


@dataclass
class Household:
    household_idx: int
    ip: str
    geo: Dict[str, Any]
    shared_devices: List[Device]
    members: List[Person]
    tapad_hh_id: str
    experian_hh_id: str


# ─── Population builder ────────────────────────────────────────────────

def _build_device(pop_rng: random.Random, device_type: Optional[str] = None) -> Device:
    if device_type is None:
        device_type = _choose(pop_rng, ["desktop_web", "mobile_web", "mobile_app", "ctv"])

    d_idx = pop_rng.randrange(len(DESKTOP_UAS))
    m_idx = pop_rng.randrange(len(MOBILE_UAS))
    c_idx = pop_rng.randrange(len(CTV_UAS))

    if device_type == "desktop_web":
        ua, make, model, os_name, osv = DESKTOP_UAS[d_idx]
    elif device_type in ("mobile_web", "mobile_app"):
        ua, make, model, os_name, osv = MOBILE_UAS[m_idx]
    else:
        ua, make, model, os_name, osv = CTV_UAS[c_idx]

    cookie_bits = pop_rng.getrandbits(48)
    ifa_bits = pop_rng.getrandbits(128)
    id5_bits = pop_rng.getrandbits(48)

    if device_type in ("desktop_web", "mobile_web"):
        cookie = f"CK_{cookie_bits:012x}"
        ifa = None
        ifa_type = None
    else:
        cookie = None
        ifa = str(uuid.UUID(int=ifa_bits))
        ifa_type = "AAID" if os_name == "Android" else ("IDFA" if os_name == "iOS" else "IFA")

    return Device(
        device_type=device_type,
        ua=ua, make=make, model=model, os=os_name, osv=osv,
        cookie=cookie, ifa=ifa, ifa_type=ifa_type,
        id5_eid=f"ID5_{id5_bits:012x}",
    )


def _build_shared_device(pop_rng: random.Random) -> Device:
    """Shared household device — no persistent cookie/IFA so users stay in
    separate clusters.  Identical fingerprint (IP+UA) creates ML candidates."""
    device_type = _choose(pop_rng, ["ctv", "mobile_app"])

    pop_rng.randrange(len(DESKTOP_UAS))
    m_idx = pop_rng.randrange(len(MOBILE_UAS))
    c_idx = pop_rng.randrange(len(CTV_UAS))

    if device_type == "mobile_app":
        ua, make, model, os_name, osv = MOBILE_UAS[m_idx]
    else:
        ua, make, model, os_name, osv = CTV_UAS[c_idx]

    pop_rng.getrandbits(48)
    pop_rng.getrandbits(128)
    pop_rng.getrandbits(48)

    return Device(
        device_type=device_type,
        ua=ua, make=make, model=model, os=os_name, osv=osv,
        cookie=None, ifa=None, ifa_type=None, id5_eid=None,
    )


def _build_person(pop_rng: random.Random, person_idx: int, created_wave: int) -> Person:
    hem_val = _sha256(f"person.{person_idx:06d}@example.com")
    has_hem = pop_rng.random() < HEM_PRESENT_PROB

    uid2_bits = pop_rng.getrandbits(48)
    has_uid2 = pop_rng.random() < UID2_PRESENT_PROB

    rampid_bits = pop_rng.getrandbits(48)
    has_rampid = pop_rng.random() < RAMPID_PRESENT_PROB

    ppid_bits = pop_rng.getrandbits(48)
    has_ppid = pop_rng.random() < PPID_PRESENT_PROB

    hem_delay = pop_rng.randint(0, MAX_DISCLOSURE_DELAY)
    uid2_delay = pop_rng.randint(0, MAX_DISCLOSURE_DELAY)
    rampid_delay = pop_rng.randint(0, MAX_DISCLOSURE_DELAY)
    ppid_delay = pop_rng.randint(0, MAX_DISCLOSURE_DELAY)

    num_devices = pop_rng.randint(*PERSONAL_DEVICES_PER_PERSON)
    personal_devices = [_build_device(pop_rng) for _ in range(num_devices)]

    tapad_bits = pop_rng.getrandbits(48)
    experian_bits = pop_rng.getrandbits(48)

    yob = pop_rng.randint(1975, 2004)
    gender = _choose(pop_rng, ["M", "F"])

    return Person(
        person_idx=person_idx,
        created_wave=created_wave,
        hem=hem_val if has_hem else None,
        uid2=f"UID2_{uid2_bits:012x}" if has_uid2 else None,
        rampid=f"RAMP_{rampid_bits:012x}" if has_rampid else None,
        ppid=f"PPID_{ppid_bits:012x}" if has_ppid else None,
        personal_devices=personal_devices,
        tapad_person_id=f"TAPAD_PERSON_{tapad_bits:012x}",
        experian_person_id=f"EXPERIAN_PERSON_{experian_bits:012x}",
        yob=yob,
        gender=gender,
        disclosure_wave={
            "hem": hem_delay,
            "uid2": uid2_delay,
            "rampid": rampid_delay,
            "ppid": ppid_delay,
        },
    )


def _build_household(
    pop_rng: random.Random,
    hh_idx: int,
    start_person_idx: int,
    created_wave: int,
) -> Tuple[Household, int]:
    num_members = pop_rng.randint(*PERSONS_PER_HOUSEHOLD)

    ip = f"198.66.{pop_rng.randint(1, 254)}.{pop_rng.randint(1, 254)}"
    geo = {
        "country": "US",
        "region": _choose(pop_rng, ["CA", "NY", "TX", "FL"]),
        "metro": _choose(pop_rng, ["807", "501", "528", "602"]),
        "zip": _choose(pop_rng, ["94107", "10001", "33101", "73301"]),
        "lat": round(pop_rng.uniform(25.0, 41.0), 4),
        "lon": round(pop_rng.uniform(-123.0, -73.0), 4),
    }

    tapad_hh_bits = pop_rng.getrandbits(48)
    experian_hh_bits = pop_rng.getrandbits(48)

    num_shared = pop_rng.randint(*SHARED_DEVICES_PER_HH)
    shared_devices = [_build_shared_device(pop_rng) for _ in range(num_shared)]

    members = [
        _build_person(pop_rng, start_person_idx + i, created_wave)
        for i in range(num_members)
    ]

    hh = Household(
        household_idx=hh_idx,
        ip=ip,
        geo=geo,
        shared_devices=shared_devices,
        members=members,
        tapad_hh_id=f"TAPAD_HH_{tapad_hh_bits:012x}",
        experian_hh_id=f"EXPERIAN_HH_{experian_hh_bits:012x}",
    )
    return hh, num_members


def _build_population(wave_num: int) -> List[Household]:
    """Deterministically reconstruct the identity universe for the given wave."""
    pop_rng = random.Random(POPULATION_SEED)
    households: List[Household] = []
    person_idx = 0

    for _ in range(BASE_HOUSEHOLDS):
        hh, n = _build_household(pop_rng, len(households), person_idx, created_wave=0)
        person_idx += n
        households.append(hh)

    for w in range(1, wave_num + 1):
        added = 0
        while added < NEW_PERSONS_PER_WAVE:
            if _maybe(pop_rng, 0.4):
                p = _build_person(pop_rng, person_idx, created_wave=w)
                target_hh = households[pop_rng.randrange(len(households))]
                target_hh.members.append(p)
                person_idx += 1
                added += 1
            else:
                hh, n = _build_household(pop_rng, len(households), person_idx, created_wave=w)
                person_idx += n
                added += n
                households.append(hh)

    return households


# ─── Cookie rotation ────────────────────────────────────────────────────

def _wave_cookie(original: str, person_idx: int, device_idx: int, current_wave: int) -> str:
    """Compute the current cookie value accounting for per-wave rotation."""
    current = original
    for w in range(1, current_wave + 1):
        rot_rng = random.Random(POPULATION_SEED + 7919 * person_idx + 97 * device_idx + w)
        if rot_rng.random() < COOKIE_ROTATION_RATE:
            current = f"CK_{rot_rng.getrandbits(48):012x}"
    return current


# ─── Generator state ────────────────────────────────────────────────────

class GeneratorState:
    """Wave counter persisted by /api/generate."""

    def __init__(self, wave_num: int = 0):
        self.wave_num = wave_num

    @staticmethod
    def from_path(path: Path) -> "GeneratorState":
        if not path.exists():
            return GeneratorState()
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            return GeneratorState(wave_num=int(data.get("wave_num", 0)))
        except (json.JSONDecodeError, OSError, TypeError, ValueError):
            return GeneratorState()

    def to_json(self) -> str:
        return json.dumps({"wave_num": self.wave_num}, indent=2)


# ─── Main generator ────────────────────────────────────────────────────

class IDRDemoGenerator:
    def __init__(
        self,
        rng: random.Random,
        conn: Any,
        database: str,
        scenario_count: Optional[int] = None,
        lookback_days: int = 45,
        state: Optional[GeneratorState] = None,
        record_scale: float = 1.0,
    ):
        self.rng = rng
        self.conn = conn
        self.database = database
        self.state = state or GeneratorState()
        self.wave_num = self.state.wave_num
        self.record_scale = max(0.1, record_scale)
        self.base_ts = _now_utc().replace(second=0, microsecond=0)
        self.run_id = f"RUN_{uuid.uuid4().hex[:12]}"

        self.bid_requests: List[Dict[str, Any]] = []
        self.impressions: List[Dict[str, Any]] = []
        self.tapad_rows: List[Dict[str, Any]] = []
        self.experian_rows: List[Dict[str, Any]] = []

        self._stats: Dict[str, int] = {
            "households": 0,
            "persons": 0,
            "devices": 0,
            "active_persons": 0,
            "returning_persons": 0,
            "new_persons": 0,
        }

    # ── ID resolution per session ───────────────────────────────────────

    def _resolve_session_ids(
        self,
        person: Person,
        device: Device,
        hh: Household,
        is_shared: bool,
        wrng: random.Random,
    ) -> Dict[str, Any]:
        wave = self.wave_num

        ip = hh.ip
        if device.device_type in ("mobile_web", "mobile_app") and _maybe(wrng, CELLULAR_IP_RATE):
            ip = f"198.66.{wrng.randint(1, 254)}.{wrng.randint(1, 254)}"

        cookie = ifa = ifa_type = id5 = None

        if not is_shared:
            if device.cookie:
                dev_idx = person.personal_devices.index(device)
                cookie = _wave_cookie(device.cookie, person.person_idx, dev_idx, wave)
            ifa = device.ifa
            ifa_type = device.ifa_type
            if device.id5_eid and not _maybe(wrng, ID_SUPPRESSION_RATE):
                id5 = device.id5_eid

        created = person.created_wave
        dw = person.disclosure_wave

        hem = None
        if person.hem and wave >= created + dw.get("hem", 0):
            if not _maybe(wrng, ID_SUPPRESSION_RATE):
                hem = person.hem

        uid2 = None
        if person.uid2 and wave >= created + dw.get("uid2", 0):
            if not _maybe(wrng, ID_SUPPRESSION_RATE):
                uid2 = person.uid2

        rampid = None
        if person.rampid and wave >= created + dw.get("rampid", 0):
            if not _maybe(wrng, ID_SUPPRESSION_RATE):
                rampid = person.rampid

        ppid = None
        if person.ppid and wave >= created + dw.get("ppid", 0):
            if not _maybe(wrng, ID_SUPPRESSION_RATE):
                ppid = person.ppid

        return {
            "ip": ip, "cookie": cookie, "ifa": ifa, "ifa_type": ifa_type,
            "id5": id5, "hem": hem, "uid2": uid2, "rampid": rampid, "ppid": ppid,
        }

    # ── Event emitters ──────────────────────────────────────────────────

    def _emit_bid(
        self,
        ids: Dict[str, Any],
        device: Device,
        hh: Household,
        pub_id: str,
        pub_domain: str,
        person: Person,
        ts: datetime,
        wrng: random.Random,
    ) -> str:
        auction_id = str(uuid.uuid4())
        scenario_tag = f"wave_{self.wave_num}_p{person.person_idx}"

        payload: Dict[str, Any] = {
            "_scenario": scenario_tag,
            "_anchor_mode": None,
            "_anchored": person.created_wave < self.wave_num,
            "id": auction_id,
            "at": 1,
            "tmax": 300,
            "ext": {"auction_ts": _iso_ts(ts)},
            "imp": [{
                "id": "1",
                "bidfloor": round(wrng.uniform(0.25, 4.0), 2),
                "bidfloorcur": "USD",
                "tagid": f"TAG_{uuid.uuid4().hex[:12]}",
            }],
            "regs": {"ext": {"gdpr": 0, "us_privacy": "1YNN"}},
            "device": {
                "ip": ids["ip"],
                "ua": device.ua,
                "make": device.make,
                "model": device.model,
                "os": device.os,
                "osv": device.osv,
                "devicetype": _devicetype_code(device.device_type),
                "connectiontype": _choose(wrng, [2, 3, 6]),
                "lmt": 0,
                "geo": {
                    "country": hh.geo["country"],
                    "lat": hh.geo["lat"],
                    "lon": hh.geo["lon"],
                    "metro": hh.geo["metro"],
                    "zip": hh.geo["zip"],
                    "type": 2,
                },
            },
            "user": {
                "id": ids.get("ppid"),
                "yob": person.yob,
                "gender": person.gender,
                "ext": {"eids": []},
            },
        }

        if ids.get("ifa"):
            payload["device"]["ifa"] = ids["ifa"]
            payload["device"]["ext"] = {"ifa_type": ids.get("ifa_type") or "IFA"}

        eids: list = payload["user"]["ext"]["eids"]
        if ids.get("hem"):
            eids.append({"source": "liveintent.com", "uids": [{"atype": 3, "id": ids["hem"]}]})
        if ids.get("uid2"):
            eids.append({"source": "uidapi.com", "uids": [{"atype": 3, "id": ids["uid2"]}]})
        if ids.get("rampid"):
            eids.append({"source": "liveramp.com", "uids": [{"atype": 3, "id": ids["rampid"]}]})
        if ids.get("cookie"):
            eids.append({"source": "pubmatic.com", "uids": [{"atype": 1, "id": ids["cookie"]}]})
        if ids.get("id5"):
            eids.append({"source": "id5-sync.com", "uids": [{"atype": 3, "id": ids["id5"]}]})

        if device.device_type in ("mobile_app", "ctv"):
            payload["app"] = {
                "bundle": _choose(wrng, APP_BUNDLES),
                "publisher": {"id": pub_id},
            }
        else:
            payload["site"] = {
                "domain": pub_domain,
                "page": f"https://{pub_domain}/page/{wrng.randint(1, 50)}",
                "publisher": {"id": pub_id},
            }

        self.bid_requests.append({
            "AUCTION_ID": auction_id,
            "SOURCE_FILE": f"{self.run_id}_ssp_bid_requests.jsonl",
            "RAW_PAYLOAD": payload,
        })
        return auction_id

    def _emit_impression(
        self,
        auction_id: str,
        ids: Dict[str, Any],
        device: Device,
        person: Person,
        ts: datetime,
        wrng: random.Random,
    ) -> None:
        impression_id = f"IMP_{uuid.uuid4().hex[:12]}"
        payload: Dict[str, Any] = {
            "_scenario": f"wave_{self.wave_num}_p{person.person_idx}",
            "_anchor_mode": None,
            "impression_id": impression_id,
            "auction_id": auction_id,
            "timestamp": _iso_ts(ts + timedelta(seconds=wrng.randint(1, 5))),
            "device": {
                "ip": ids["ip"],
                "ua": device.ua,
                "os": device.os,
                "devicetype": _devicetype_code(device.device_type),
            },
            "user": {"id": ids.get("ppid"), "ext": {"eids": []}},
            "buyer": {
                "dsp_id": _choose(wrng, ["TTD", "DV360", "AMZN", "XANDR"]),
                "buyer_seat": f"SEAT_{uuid.uuid4().hex[:12]}",
            },
            "creative": {"creative_id": f"CR_{uuid.uuid4().hex[:12]}"},
            "auction": {
                "deal_id": f"DEAL_{uuid.uuid4().hex[:12]}",
                "clearing_price": round(wrng.uniform(0.5, 8.0), 2),
            },
        }

        if ids.get("ifa"):
            payload["device"]["ifa"] = ids["ifa"]

        imp_eids: list = payload["user"]["ext"]["eids"]
        if ids.get("uid2") and _maybe(wrng, 0.5):
            imp_eids.append({"source": "uidapi.com", "uids": [{"atype": 3, "id": ids["uid2"]}]})
        if ids.get("cookie") and _maybe(wrng, 0.5):
            imp_eids.append({"source": "pubmatic.com", "uids": [{"atype": 1, "id": ids["cookie"]}]})
        if ids.get("id5") and _maybe(wrng, 0.5):
            imp_eids.append({"source": "id5-sync.com", "uids": [{"atype": 3, "id": ids["id5"]}]})

        self.impressions.append({
            "IMPRESSION_ID": impression_id,
            "AUCTION_ID": auction_id,
            "SOURCE_FILE": f"{self.run_id}_ssp_impression_logs.jsonl",
            "RAW_PAYLOAD": payload,
        })

    def _emit_tapad(self, person: Person, hh: Household, wrng: random.Random) -> None:
        """One Tapad row per personal device that has a trackable ID."""
        for dev_idx, dev in enumerate(person.personal_devices):
            if dev.ifa:
                id_type, id_value, link_type = "DEVICE_ID", dev.ifa, "DETERMINISTIC"
            elif dev.cookie:
                id_type = "COOKIE"
                id_value = _wave_cookie(dev.cookie, person.person_idx, dev_idx, self.wave_num)
                link_type = "DETERMINISTIC"
            else:
                continue

            self.tapad_rows.append({
                "RECORD_ID": f"TAPREC_{uuid.uuid4().hex[:12]}",
                "SOURCE_FILE": f"{self.run_id}_tapad_graph.csv",
                "TAPAD_ID": f"TAPNODE_{uuid.uuid4().hex[:12]}",
                "PERSON_ID": person.tapad_person_id,
                "HOUSEHOLD_ID": hh.tapad_hh_id,
                "ID_TYPE": id_type,
                "ID_VALUE": id_value,
                "LINK_TYPE": link_type,
                "CONFIDENCE": round(wrng.uniform(0.75, 0.95), 2),
                "FIRST_SEEN": _iso_ts(self.base_ts - timedelta(days=30)),
                "LAST_SEEN": _iso_ts(self.base_ts),
                "SCENARIO": f"wave_{self.wave_num}",
                "RAW_PAYLOAD": json.dumps({
                    "vendor": "tapad",
                    "person_idx": person.person_idx,
                    "id_type": id_type,
                    "device_type": dev.device_type,
                }),
            })

    def _emit_experian(self, person: Person, hh: Household, wrng: random.Random) -> None:
        wave = self.wave_num
        created = person.created_wave
        dw = person.disclosure_wave

        if person.hem and wave >= created + dw.get("hem", 0):
            id_type, id_value, link_type = "HEM", person.hem, "DETERMINISTIC"
        elif person.uid2 and wave >= created + dw.get("uid2", 0):
            id_type, id_value, link_type = "UID2", person.uid2, "DETERMINISTIC"
        elif person.ppid and wave >= created + dw.get("ppid", 0):
            id_type, id_value, link_type = "PPID", person.ppid, "PROBABILISTIC"
        else:
            id_type, id_value, link_type = "IP", hh.ip, "PROBABILISTIC"

        segments = wrng.sample(AUDIENCE_SEGMENTS, k=wrng.randint(1, 3))

        self.experian_rows.append({
            "RECORD_ID": f"EXPREC_{uuid.uuid4().hex[:12]}",
            "SOURCE_FILE": f"{self.run_id}_experian_graph.csv",
            "EXPERIAN_ID": f"EXPNODE_{uuid.uuid4().hex[:12]}",
            "PERSON_ID": person.experian_person_id,
            "HOUSEHOLD_ID": hh.experian_hh_id,
            "ID_TYPE": id_type,
            "ID_VALUE": id_value,
            "LINK_TYPE": link_type,
            "CONFIDENCE": round(wrng.uniform(0.70, 0.95), 2),
            "SEGMENTS": json.dumps(segments),
            "FIRST_SEEN": _iso_ts(self.base_ts - timedelta(days=30)),
            "LAST_SEEN": _iso_ts(self.base_ts),
            "SCENARIO": f"wave_{self.wave_num}",
            "RAW_PAYLOAD": json.dumps({
                "vendor": "experian",
                "person_idx": person.person_idx,
                "id_type": id_type,
                "device_type": "identity_graph",
            }),
        })

    # ── Main loop ───────────────────────────────────────────────────────

    def run(self) -> None:
        households = _build_population(self.wave_num)
        wrng = self.rng

        total_persons = 0
        total_devices = 0
        for hh in households:
            for p in hh.members:
                total_persons += 1
                total_devices += len(p.personal_devices)
            total_devices += len(hh.shared_devices)

        self._stats["households"] = len(households)
        self._stats["persons"] = total_persons
        self._stats["devices"] = total_devices

        active: List[Tuple[Household, Person]] = []
        for hh in households:
            for p in hh.members:
                if p.created_wave == self.wave_num:
                    active.append((hh, p))
                    self._stats["new_persons"] += 1
                else:
                    age = self.wave_num - p.created_wave
                    if age > RETURNING_WAVE_WINDOW:
                        continue
                    decay_rate = RETURNING_PERSON_RATE * max(0.10, 1.0 - age * RETURNING_DECAY_PER_WAVE)
                    if _maybe(wrng, decay_rate):
                        active.append((hh, p))
                        self._stats["returning_persons"] += 1

        self._stats["active_persons"] = len(active)

        base_lo, base_hi = SESSIONS_PER_PERSON
        scaled_lo = max(1, int(base_lo * self.record_scale))
        scaled_hi = max(scaled_lo, int(base_hi * self.record_scale))

        for hh, person in active:
            num_sessions = wrng.randint(scaled_lo, scaled_hi)

            for _ in range(num_sessions):
                if hh.shared_devices and _maybe(wrng, SHARED_DEVICE_SESSION_RATE):
                    device = _choose(wrng, hh.shared_devices)
                    is_shared = True
                else:
                    device = _choose(wrng, person.personal_devices)
                    is_shared = False

                pub_id, pub_domain = _choose(wrng, PUBLISHERS)
                session_ts = self.base_ts + timedelta(minutes=wrng.randint(0, 1440))
                ids = self._resolve_session_ids(person, device, hh, is_shared, wrng)

                num_bids = wrng.randint(*BIDS_PER_SESSION)
                for b in range(num_bids):
                    bid_ts = session_ts + timedelta(seconds=b * wrng.randint(1, 30))
                    auction_id = self._emit_bid(ids, device, hh, pub_id, pub_domain, person, bid_ts, wrng)
                    if _maybe(wrng, 0.60):
                        self._emit_impression(auction_id, ids, device, person, bid_ts, wrng)

            if _maybe(wrng, TAPAD_EMIT_PROB):
                self._emit_tapad(person, hh, wrng)
            if _maybe(wrng, EXPERIAN_EMIT_PROB):
                self._emit_experian(person, hh, wrng)

    # ── Summary + output ────────────────────────────────────────────────

    @property
    def summary(self) -> Dict[str, Any]:
        return {
            "created": {
                "households": self._stats["households"],
                "people": self._stats["persons"],
                "devices": self._stats["devices"],
                "bid_requests": len(self.bid_requests),
                "impressions": len(self.impressions),
                "tapad_links": len(self.tapad_rows),
                "experian_links": len(self.experian_rows),
            },
            "wave_num": self.wave_num,
            "record_scale": self.record_scale,
            "active_persons": self._stats["active_persons"],
            "returning_persons": self._stats["returning_persons"],
            "new_persons": self._stats["new_persons"],
            "run_id": self.run_id,
        }

    def write_outputs(self, outdir: Path) -> None:
        outdir.mkdir(parents=True, exist_ok=True)

        with (outdir / "ssp_bid_requests.jsonl").open("w", encoding="utf-8") as f:
            for row in self.bid_requests:
                f.write(json.dumps(row) + "\n")

        with (outdir / "ssp_impression_logs.jsonl").open("w", encoding="utf-8") as f:
            for row in self.impressions:
                f.write(json.dumps(row) + "\n")

        tapad_fields = [
            "RECORD_ID", "SOURCE_FILE", "TAPAD_ID", "PERSON_ID", "HOUSEHOLD_ID",
            "ID_TYPE", "ID_VALUE", "LINK_TYPE", "CONFIDENCE", "FIRST_SEEN",
            "LAST_SEEN", "SCENARIO", "RAW_PAYLOAD",
        ]
        with (outdir / "tapad_graph.csv").open("w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=tapad_fields)
            writer.writeheader()
            if self.tapad_rows:
                writer.writerows(self.tapad_rows)

        experian_fields = [
            "RECORD_ID", "SOURCE_FILE", "EXPERIAN_ID", "PERSON_ID", "HOUSEHOLD_ID",
            "ID_TYPE", "ID_VALUE", "LINK_TYPE", "CONFIDENCE", "SEGMENTS", "FIRST_SEEN",
            "LAST_SEEN", "SCENARIO", "RAW_PAYLOAD",
        ]
        with (outdir / "experian_graph.csv").open("w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=experian_fields)
            writer.writeheader()
            if self.experian_rows:
                writer.writerows(self.experian_rows)

        payload = {"run_id": self.run_id, **self.summary}
        (outdir / "generation_summary.json").write_text(
            json.dumps(payload, indent=2), encoding="utf-8"
        )
