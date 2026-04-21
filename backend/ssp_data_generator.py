#!/usr/bin/env python3
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import random
import uuid
from dataclasses import dataclass, asdict, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Dict, List, Optional


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def iso_ts(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def uid(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def sha256_hex(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def choose(rng: random.Random, items: List):
    return items[rng.randrange(len(items))]


def maybe(rng: random.Random, p: float) -> bool:
    return rng.random() < p


@dataclass
class HouseholdState:
    household_id: str
    ip: str
    country: str
    region: str
    metro: str
    zip_code: str
    lat: float
    lon: float


@dataclass
class DeviceState:
    device_id: str
    device_type: str
    ifa: Optional[str]
    ifa_type: Optional[str]
    cookie_id: Optional[str]
    user_agent: str
    make: str
    model: str
    os: str
    osv: str
    app_bundle: Optional[str]
    site_domain: Optional[str]


@dataclass
class PersonState:
    person_id: str
    household_id: str
    name: str
    email: Optional[str]
    hem: Optional[str]
    uid2: Optional[str]
    rampid: Optional[str]
    ppid: Optional[str]
    device_ids: List[str] = field(default_factory=list)
    cluster_hint: Optional[str] = None


@dataclass
class ClusterState:
    cluster_id: str
    person_ids: List[str]
    household_id: str


@dataclass
class GeneratorState:
    wave_num: int = 0
    households: Dict[str, HouseholdState] = field(default_factory=dict)
    devices: Dict[str, DeviceState] = field(default_factory=dict)
    people: Dict[str, PersonState] = field(default_factory=dict)
    clusters: Dict[str, ClusterState] = field(default_factory=dict)

    def to_json(self) -> str:
        return json.dumps(asdict(self), indent=2)

    @staticmethod
    def from_path(path: Path) -> "GeneratorState":
        if not path.exists():
            return GeneratorState()
        data = json.loads(path.read_text())
        state = GeneratorState()
        state.wave_num = data.get("wave_num", 0)
        state.households = {k: HouseholdState(**v) for k, v in data.get("households", {}).items()}
        state.devices = {k: DeviceState(**v) for k, v in data.get("devices", {}).items()}
        state.people = {k: PersonState(**v) for k, v in data.get("people", {}).items()}
        state.clusters = {k: ClusterState(**v) for k, v in data.get("clusters", {}).items()}
        return state


class IDRDemoGenerator:
    def __init__(self, rng: random.Random, state: GeneratorState):
        self.rng = rng
        self.state = state
        self.base_ts = now_utc().replace(minute=0, second=0, microsecond=0)

        self.publishers = [
            ("PUB-A001", "news-example.com"),
            ("PUB-A002", "finance-example.com"),
            ("PUB-A003", "sports-example.com"),
            ("PUB-A004", "lifestyle-example.com"),
        ]
        self.app_bundles = ["com.nytimes.app", "com.hulu.app", "com.spotify.app", "com.weather.app"]
        self.desktop_uas = [
            ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122.0.0.0 Safari/537.36", "Dell", "XPS 15", "Windows", "11"),
            ("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/537.36 Chrome/122.0.0.0 Safari/537.36", "Apple", "MacBook Pro", "MacOS", "14.4"),
        ]
        self.mobile_uas = [
            ("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/122.0 Mobile Safari/537.36", "Google", "Pixel 8", "Android", "14"),
            ("Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 Mobile/15E148 Safari/604.1", "Apple", "iPhone 14", "iOS", "17.4"),
        ]
        self.ctv_uas = [
            ("Roku/DVP-12.0 (12.0.0-4184-46)", "Roku", "Ultra", "RokuOS", "12"),
            ("Mozilla/5.0 (Linux; Android TV 13)", "Sony", "Bravia", "AndroidTV", "13"),
        ]

        self.bid_requests = []
        self.impressions = []
        self.tapad_rows = []
        self.experian_rows = []

        self.summary = {
            "created": {
                "households": 0,
                "people": 0,
                "devices": 0,
                "bid_requests": 0,
                "impressions": 0,
                "tapad_links": 0,
                "experian_links": 0,
            },
            "idr_outcomes": {
                "new_clusters": 0,
                "updated_clusters": 0,
                "merged_clusters": 0,
                "household_only_cases": 0,
                "ambiguous_candidates": 0,
                "no_match_cases": 0,
            },
            "samples": {
                "new_clusters": [],
                "updated_clusters": [],
                "merged_clusters": [],
                "ambiguous_candidates": [],
                "no_match_cases": [],
            },
        }

    def new_household(self) -> HouseholdState:
        idx = len(self.state.households) + 1
        h = HouseholdState(
            household_id=f"HH{idx:05d}",
            ip=f"198.66.{self.rng.randint(1,254)}.{self.rng.randint(1,254)}",
            country="US",
            region=choose(self.rng, ["CA", "NY", "TX", "FL"]),
            metro=choose(self.rng, ["807", "501", "528", "602"]),
            zip_code=choose(self.rng, ["94107", "10001", "33101", "73301"]),
            lat=round(self.rng.uniform(25.0, 41.0), 4),
            lon=round(self.rng.uniform(-123.0, -73.0), 4),
        )
        self.state.households[h.household_id] = h
        self.summary["created"]["households"] += 1
        return h

    def new_device(self, device_type: str) -> DeviceState:
        if device_type == "desktop_web":
            ua, make, model, os_name, osv = choose(self.rng, self.desktop_uas)
            return DeviceState(uid("DEV"), device_type, None, None, uid("CK"), ua, make, model, os_name, osv, None, choose(self.rng, [p[1] for p in self.publishers]))
        if device_type == "mobile_web":
            ua, make, model, os_name, osv = choose(self.rng, self.mobile_uas)
            return DeviceState(uid("DEV"), device_type, None, None, uid("CK"), ua, make, model, os_name, osv, None, choose(self.rng, [p[1] for p in self.publishers]))
        if device_type == "mobile_app":
            ua, make, model, os_name, osv = choose(self.rng, self.mobile_uas)
            ifa_type = "AAID" if os_name == "Android" else "IDFA"
            return DeviceState(uid("DEV"), device_type, str(uuid.uuid4()), ifa_type, None, ua, make, model, os_name, osv, choose(self.rng, self.app_bundles), None)
        ua, make, model, os_name, osv = choose(self.rng, self.ctv_uas)
        return DeviceState(uid("DEV"), "ctv", str(uuid.uuid4()), "IFA", None, ua, make, model, os_name, osv, choose(self.rng, self.app_bundles), None)

    def new_person(self, household_id: str, name: Optional[str] = None) -> PersonState:
        idx = len(self.state.people) + 1
        first = choose(self.rng, ["Alex", "Jamie", "Taylor", "Jordan", "Casey", "Morgan", "Avery"])
        last = choose(self.rng, ["Smith", "Clark", "Brown", "Ramirez", "White", "Flores", "Hernandez"])
        name = name or f"{first} {last}"
        email = f"{first.lower()}.{last.lower()}.{idx}@example.com"
        p = PersonState(
            person_id=f"P{idx:05d}",
            household_id=household_id,
            name=name,
            email=email,
            hem=sha256_hex(email.lower()),
            uid2=uid("UID2"),
            rampid=uid("RAMP"),
            ppid=uid("PPID"),
            device_ids=[],
            cluster_hint=None,
        )
        self.state.people[p.person_id] = p
        self.summary["created"]["people"] += 1
        return p

    def attach_device(self, person: PersonState, device_type: str) -> DeviceState:
        d = self.new_device(device_type)
        self.state.devices[d.device_id] = d
        person.device_ids.append(d.device_id)
        self.summary["created"]["devices"] += 1
        return d

    def ensure_cluster(self, person: PersonState) -> ClusterState:
        if person.cluster_hint and person.cluster_hint in self.state.clusters:
            return self.state.clusters[person.cluster_hint]
        cid = f"C{len(self.state.clusters)+1:05d}"
        c = ClusterState(cluster_id=cid, person_ids=[person.person_id], household_id=person.household_id)
        self.state.clusters[cid] = c
        person.cluster_hint = cid
        self.summary["idr_outcomes"]["new_clusters"] += 1
        self.summary["samples"]["new_clusters"].append(cid)
        return c

    def emit_bid_request(self, person: PersonState, device: DeviceState, ts: datetime, scenario: str) -> str:
        hh = self.state.households[person.household_id]
        auction_id = str(uuid.uuid4())
        payload = {
            "_true_person_id": person.person_id,
            "_true_household_id": person.household_id,
            "_scenario": scenario,
            "id": auction_id,
            "at": 1,
            "tmax": 300,
            "ext": {"auction_ts": iso_ts(ts)},
            "imp": [{"id": "1", "bidfloor": round(self.rng.uniform(0.25, 4.0), 2), "bidfloorcur": "USD", "tagid": uid("TAG")}],
            "regs": {"ext": {"gdpr": 0, "us_privacy": "1YNN"}},
            "device": {
                "ip": hh.ip,
                "ua": device.user_agent,
                "make": device.make,
                "model": device.model,
                "os": device.os,
                "osv": device.osv,
                "devicetype": 2 if device.device_type in ("desktop_web", "mobile_web") else (3 if device.device_type == "ctv" else 4),
                "connectiontype": choose(self.rng, [2, 3, 6]),
                "lmt": 0,
                "geo": {"country": hh.country, "lat": hh.lat, "lon": hh.lon, "metro": hh.metro, "zip": hh.zip_code, "type": 2},
            },
            "user": {"id": person.ppid, "yob": choose(self.rng, list(range(1975, 2005))), "gender": choose(self.rng, ["M", "F"]), "ext": {"eids": []}},
        }
        if device.ifa:
            payload["device"]["ifa"] = device.ifa
            payload["device"]["ext"] = {"ifa_type": device.ifa_type}
        if maybe(self.rng, 0.8) and person.uid2:
            payload["user"]["ext"]["eids"].append({"source": "uidapi.com", "uids": [{"atype": 3, "id": person.uid2}]})
        if maybe(self.rng, 0.5) and person.rampid:
            payload["user"]["ext"]["eids"].append({"source": "liveramp.com", "uids": [{"atype": 3, "id": person.rampid}]})
        if device.cookie_id:
            payload["user"]["ext"]["eids"].append({"source": "pubmatic.com", "uids": [{"atype": 1, "id": device.cookie_id}]})
        if device.app_bundle:
            payload["app"] = {"bundle": device.app_bundle, "publisher": {"id": choose(self.rng, [p[0] for p in self.publishers])}}
        else:
            domain = device.site_domain or choose(self.rng, [p[1] for p in self.publishers])
            payload["site"] = {"domain": domain, "page": f"https://{domain}/page/{self.rng.randint(1,50)}", "publisher": {"id": choose(self.rng, [p[0] for p in self.publishers])}}
        self.bid_requests.append({"AUCTION_ID": auction_id, "SOURCE_FILE": f"wave_{self.state.wave_num:03d}_ssp_bid_requests.jsonl", "RAW_PAYLOAD": payload})
        self.summary["created"]["bid_requests"] += 1
        return auction_id

    def emit_impression(self, person: PersonState, device: DeviceState, auction_id: str, ts: datetime, scenario: str):
        hh = self.state.households[person.household_id]
        impression_id = uid("IMP")
        payload = {
            "_true_person_id": person.person_id,
            "_true_household_id": person.household_id,
            "_scenario": scenario,
            "impression_id": impression_id,
            "auction_id": auction_id,
            "timestamp": iso_ts(ts),
            "device": {"ip": hh.ip, "ua": device.user_agent, "os": device.os, "devicetype": 2 if device.device_type in ("desktop_web", "mobile_web") else (3 if device.device_type == "ctv" else 4)},
            "user": {"id": person.ppid, "ext": {"eids": []}},
            "buyer": {"dsp_id": choose(self.rng, ["TTD", "DV360", "AMZN", "XANDR"]), "buyer_seat": uid("SEAT")},
            "creative": {"creative_id": uid("CR")},
            "auction": {"deal_id": uid("DEAL"), "clearing_price": round(self.rng.uniform(0.5, 8.0), 2)},
        }
        if device.ifa:
            payload["device"]["ifa"] = device.ifa
        if person.uid2 and maybe(self.rng, 0.7):
            payload["user"]["ext"]["eids"].append({"source": "uidapi.com", "uids": [{"atype": 3, "id": person.uid2}]})
        if device.cookie_id and maybe(self.rng, 0.5):
            payload["user"]["ext"]["eids"].append({"source": "pubmatic.com", "uids": [{"atype": 1, "id": device.cookie_id}]})
        self.impressions.append({"IMPRESSION_ID": impression_id, "AUCTION_ID": auction_id, "SOURCE_FILE": f"wave_{self.state.wave_num:03d}_ssp_impression_logs.jsonl", "RAW_PAYLOAD": payload})
        self.summary["created"]["impressions"] += 1

    def emit_tapad_link(self, person: PersonState, id_type: str, id_value: str, link_type: str, confidence: float, scenario: str):
        self.tapad_rows.append({
            "RECORD_ID": uid("TAPREC"),
            "SOURCE_FILE": f"wave_{self.state.wave_num:03d}_tapad_graph.csv",
            "TAPAD_ID": uid("TAPNODE"),
            "PERSON_ID": f"TAPAD_PERSON_{person.person_id}",
            "HOUSEHOLD_ID": f"TAPAD_HH_{person.household_id}",
            "ID_TYPE": id_type,
            "ID_VALUE": id_value,
            "LINK_TYPE": link_type,
            "CONFIDENCE": confidence,
            "FIRST_SEEN": iso_ts(self.base_ts - timedelta(days=30)),
            "LAST_SEEN": iso_ts(self.base_ts),
            "SCENARIO": scenario,
            "RAW_PAYLOAD": json.dumps({"vendor": "tapad", "person": person.person_id, "id_type": id_type, "id_value": id_value, "scenario": scenario}),
        })
        self.summary["created"]["tapad_links"] += 1

    def emit_experian_link(self, person: PersonState, id_type: str, id_value: str, link_type: str, confidence: float, scenario: str):
        self.experian_rows.append({
            "RECORD_ID": uid("EXPREC"),
            "SOURCE_FILE": f"wave_{self.state.wave_num:03d}_experian_graph.csv",
            "EXPERIAN_ID": uid("EXPNODE"),
            "PERSON_ID": f"EXPERIAN_PERSON_{person.person_id}",
            "HOUSEHOLD_ID": f"EXPERIAN_HH_{person.household_id}",
            "ID_TYPE": id_type,
            "ID_VALUE": id_value,
            "LINK_TYPE": link_type,
            "CONFIDENCE": confidence,
            "SEGMENTS": json.dumps([choose(self.rng, ["sports_enthusiast", "high_income", "family_streamer", "budget_shopper"])]),
            "FIRST_SEEN": iso_ts(self.base_ts - timedelta(days=30)),
            "LAST_SEEN": iso_ts(self.base_ts),
            "SCENARIO": scenario,
            "RAW_PAYLOAD": json.dumps({"vendor": "experian", "person": person.person_id, "id_type": id_type, "id_value": id_value, "scenario": scenario}),
        })
        self.summary["created"]["experian_links"] += 1

    def scenario_new_cluster(self):
        hh = self.new_household()
        person = self.new_person(hh.household_id)
        self.ensure_cluster(person)
        d = self.attach_device(person, choose(self.rng, ["desktop_web", "mobile_app", "mobile_web"]))
        ts = self.base_ts + timedelta(minutes=self.rng.randint(1, 50))
        auc = self.emit_bid_request(person, d, ts, "new_cluster")
        if maybe(self.rng, 0.6):
            self.emit_impression(person, d, auc, ts + timedelta(seconds=1), "new_cluster")
        self.emit_tapad_link(person, "DEVICE_ID" if d.ifa else "COOKIE", d.ifa or d.cookie_id, "DETERMINISTIC", 0.90, "new_cluster")
        if person.uid2:
            self.emit_experian_link(person, "UID2", person.uid2, "DETERMINISTIC", 0.95, "new_cluster")

    def scenario_update_cluster(self):
        if not self.state.people:
            return self.scenario_new_cluster()
        person = choose(self.rng, list(self.state.people.values()))
        cluster_before = person.cluster_hint
        d = self.attach_device(person, choose(self.rng, ["desktop_web", "mobile_app", "ctv"]))
        ts = self.base_ts + timedelta(minutes=self.rng.randint(51, 100))
        auc = self.emit_bid_request(person, d, ts, "update_cluster")
        self.emit_impression(person, d, auc, ts + timedelta(seconds=2), "update_cluster")
        self.emit_tapad_link(person, "DEVICE_ID" if d.ifa else "COOKIE", d.ifa or d.cookie_id, "DETERMINISTIC", 0.88, "update_cluster")
        self.summary["idr_outcomes"]["updated_clusters"] += 1
        self.summary["samples"]["updated_clusters"].append({"cluster_id": cluster_before, "person_id": person.person_id})

    def scenario_merge_clusters(self):
        hh = self.new_household()
        person = self.new_person(hh.household_id, name="Merge Candidate")
        d_mobile = self.attach_device(person, "mobile_app")
        c1 = self.ensure_cluster(person)
        auc1 = self.emit_bid_request(person, d_mobile, self.base_ts + timedelta(minutes=110), "merge_cluster_partial_a")
        self.emit_impression(person, d_mobile, auc1, self.base_ts + timedelta(minutes=110, seconds=1), "merge_cluster_partial_a")

        shadow = self.new_person(hh.household_id, name="Merge Candidate")
        shadow.email = None
        shadow.hem = None
        shadow.uid2 = None
        shadow.rampid = None
        d_desktop = self.attach_device(shadow, "desktop_web")
        c2 = self.ensure_cluster(shadow)
        auc2 = self.emit_bid_request(shadow, d_desktop, self.base_ts + timedelta(minutes=130), "merge_cluster_partial_b")
        self.emit_impression(shadow, d_desktop, auc2, self.base_ts + timedelta(minutes=130, seconds=1), "merge_cluster_partial_b")

        self.emit_tapad_link(person, "DEVICE_ID", d_mobile.ifa, "DETERMINISTIC", 0.95, "merge_bridge")
        self.emit_tapad_link(person, "COOKIE", d_desktop.cookie_id, "DETERMINISTIC", 0.92, "merge_bridge")
        self.emit_experian_link(person, "UID2", person.uid2, "DETERMINISTIC", 0.96, "merge_bridge")

        if c1.cluster_id != c2.cluster_id:
            self.state.clusters[c1.cluster_id].person_ids.extend(self.state.clusters[c2.cluster_id].person_ids)
            del self.state.clusters[c2.cluster_id]
            shadow.cluster_hint = c1.cluster_id
            self.summary["idr_outcomes"]["merged_clusters"] += 1
            self.summary["samples"]["merged_clusters"].append({"from": [c1.cluster_id, c2.cluster_id], "to": c1.cluster_id})

    def scenario_household_only(self):
        hh = self.new_household()
        p1 = self.new_person(hh.household_id)
        p2 = self.new_person(hh.household_id)
        self.ensure_cluster(p1)
        self.ensure_cluster(p2)
        d1 = self.attach_device(p1, "ctv")
        d2 = self.attach_device(p2, "mobile_web")
        self.emit_bid_request(p1, d1, self.base_ts + timedelta(minutes=150), "household_only")
        self.emit_bid_request(p2, d2, self.base_ts + timedelta(minutes=153), "household_only")
        self.emit_tapad_link(p1, "IP", hh.ip, "PROBABILISTIC", 0.76, "household_only")
        self.emit_experian_link(p2, "IP", hh.ip, "PROBABILISTIC", 0.79, "household_only")
        self.summary["idr_outcomes"]["household_only_cases"] += 1

    def scenario_ambiguous_ml(self):
        hh = self.new_household()
        p = self.new_person(hh.household_id)
        self.ensure_cluster(p)
        d = self.attach_device(p, "desktop_web")
        p.uid2 = None
        p.rampid = None
        p.hem = None
        self.emit_bid_request(p, d, self.base_ts + timedelta(minutes=180), "ambiguous_ml")
        self.emit_bid_request(p, d, self.base_ts + timedelta(minutes=191), "ambiguous_ml")
        self.emit_tapad_link(p, "COOKIE", d.cookie_id, "PROBABILISTIC", 0.62, "ambiguous_ml")
        self.emit_experian_link(p, "IP", hh.ip, "PROBABILISTIC", 0.60, "ambiguous_ml")
        self.summary["idr_outcomes"]["ambiguous_candidates"] += 1
        self.summary["samples"]["ambiguous_candidates"].append({"person_id": p.person_id, "cookie_id": d.cookie_id})

    def scenario_no_match(self):
        hh1 = self.new_household()
        hh2 = self.new_household()
        p1 = self.new_person(hh1.household_id, name="Chris Clark")
        p2 = self.new_person(hh2.household_id, name="Christopher Clark")
        self.ensure_cluster(p1)
        self.ensure_cluster(p2)
        d1 = self.attach_device(p1, "desktop_web")
        d2 = self.attach_device(p2, "desktop_web")
        self.emit_bid_request(p1, d1, self.base_ts + timedelta(minutes=210), "no_match")
        self.emit_bid_request(p2, d2, self.base_ts + timedelta(minutes=214), "no_match")
        self.summary["idr_outcomes"]["no_match_cases"] += 1
        self.summary["samples"]["no_match_cases"].append({"left": p1.person_id, "right": p2.person_id})

    def run(self):
        self.state.wave_num += 1
        self.scenario_new_cluster()
        self.scenario_new_cluster()
        self.scenario_update_cluster()
        self.scenario_update_cluster()
        self.scenario_merge_clusters()
        self.scenario_household_only()
        self.scenario_ambiguous_ml()
        self.scenario_no_match()

    def write_outputs(self, outdir: Path):
        outdir.mkdir(parents=True, exist_ok=True)

        with (outdir / "ssp_bid_requests.jsonl").open("w", encoding="utf-8") as f:
            for row in self.bid_requests:
                f.write(json.dumps(row) + "\n")

        with (outdir / "ssp_impression_logs.jsonl").open("w", encoding="utf-8") as f:
            for row in self.impressions:
                f.write(json.dumps(row) + "\n")

        with (outdir / "tapad_graph.csv").open("w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=["RECORD_ID", "SOURCE_FILE", "TAPAD_ID", "PERSON_ID", "HOUSEHOLD_ID", "ID_TYPE", "ID_VALUE", "LINK_TYPE", "CONFIDENCE", "FIRST_SEEN", "LAST_SEEN", "SCENARIO", "RAW_PAYLOAD"])
            writer.writeheader()
            writer.writerows(self.tapad_rows)

        with (outdir / "experian_graph.csv").open("w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=["RECORD_ID", "SOURCE_FILE", "EXPERIAN_ID", "PERSON_ID", "HOUSEHOLD_ID", "ID_TYPE", "ID_VALUE", "LINK_TYPE", "CONFIDENCE", "SEGMENTS", "FIRST_SEEN", "LAST_SEEN", "SCENARIO", "RAW_PAYLOAD"])
            writer.writeheader()
            writer.writerows(self.experian_rows)

        payload = {"wave_id": f"wave_{self.state.wave_num:03d}", **self.summary}
        (outdir / "generation_summary.json").write_text(json.dumps(payload, indent=2), encoding="utf-8")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--outdir", required=True)
    parser.add_argument("--state", required=True)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    state_path = Path(args.state)
    outdir = Path(args.outdir)

    state = GeneratorState.from_path(state_path)
    rng = random.Random(args.seed + state.wave_num)

    gen = IDRDemoGenerator(rng, state)
    gen.run()
    gen.write_outputs(outdir)

    state_path.write_text(gen.state.to_json(), encoding="utf-8")
    print(json.dumps({"status": "ok", "wave": gen.state.wave_num, "outdir": str(outdir)}, indent=2))


if __name__ == "__main__":
    main()
