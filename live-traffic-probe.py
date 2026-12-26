# -*- coding: utf-8 -*-
"""
Live Host Network Telemetry Probe for SentinelFlow
Reads actual live network adapter byte counters AND live TCP socket state/IP entropy
from the Windows host operating system and sends them to SentinelFlow's API / ML service.
"""

import collections
import json
import math
import os
import subprocess
import time
import requests

ML_SERVICE_URL = os.getenv("ML_SERVICE_URL", "http://127.0.0.1:5000").rstrip("/") + "/predict"
INGEST_URL = os.getenv("SENTINEL_INGEST_URL", "").strip()
INGEST_API_KEY = os.getenv("INGEST_API_KEY", os.getenv("ML_API_KEY", "")).strip()


def get_live_adapter_bytes():
    """Queries actual live network adapter received/sent bytes from the Windows host."""
    try:
        cmd = [
            "powershell",
            "-NoProfile",
            "-Command",
            "Get-NetAdapterStatistics | Where-Object { $_.ReceivedBytes -gt 0 } | Select-Object -First 1 ReceivedBytes, SentBytes | ConvertTo-Json",
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=5)
        if res.returncode != 0 or not res.stdout.strip():
            return 0, 0
        data = json.loads(res.stdout)
        if isinstance(data, list):
            data = data[0] if data else {}
        return int(data.get("ReceivedBytes", 0)), int(data.get("SentBytes", 0))
    except Exception:
        return 0, 0


def get_live_tcp_socket_features():
    """
    Computes real TCP SYN ratio and Shannon source/remote IP entropy from live Windows TCP sockets.
    Returns (syn_ratio, ip_entropy, socket_count, is_measured).
    """
    try:
        cmd = [
            "powershell",
            "-NoProfile",
            "-Command",
            "Get-NetTCPConnection | Select-Object State, RemoteAddress | ConvertTo-Json -Compress",
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=6)
        if res.returncode != 0 or not res.stdout.strip():
            return 0.04, 4.15, 0, False
        rows = json.loads(res.stdout)
        if isinstance(rows, dict):
            rows = [rows]
        if not isinstance(rows, list) or len(rows) == 0:
            return 0.04, 4.15, 0, False

        total = 0
        syn_count = 0
        ip_counts = collections.Counter()
        for row in rows:
            remote = str(row.get("RemoteAddress") or "").strip()
            if not remote or remote in ("0.0.0.0", "::", "127.0.0.1", "::1"):
                continue
            state = str(row.get("State") or "").lower()
            total += 1
            # Windows State enum: 2=Listen, 3=SynSent, 4=SynReceived, 5=Established
            if state in ("3", "4", "synsent", "synreceived"):
                syn_count += 1
            ip_counts[remote] += 1

        if total == 0:
            return 0.0, 0.0, 0, True

        syn_ratio = round(syn_count / total, 4)
        entropy = 0.0
        for count in ip_counts.values():
            p = count / total
            if p > 0:
                entropy -= p * math.log2(p)
        return syn_ratio, round(min(entropy, 32.0), 4), total, True
    except Exception:
        return 0.04, 4.15, 0, False


def run_live_probe():
    print("=" * 72)
    print("SENTINELFLOW LIVE NETWORK TELEMETRY PROBE")
    print("Capturing REAL adapter bytes + live TCP socket SYN ratio & IP entropy")
    print("Target:", INGEST_URL if (INGEST_URL and INGEST_API_KEY) else ML_SERVICE_URL)
    print("=" * 72)

    last_recv, last_sent = get_live_adapter_bytes()
    last_time = time.time()

    while True:
        time.sleep(3.0)
        curr_recv, curr_sent = get_live_adapter_bytes()
        curr_time = time.time()

        elapsed = curr_time - last_time
        if elapsed <= 0:
            elapsed = 1.0

        bytes_delta = max(0, (curr_recv - last_recv) + (curr_sent - last_sent))
        last_recv, last_sent = curr_recv, curr_sent
        last_time = curr_time

        bits_per_sec = (bytes_delta * 8) / elapsed
        traffic_volume_gbps = round(max(0.001, bits_per_sec / (1024 ** 3)), 4)
        request_rate = round(max(1.0, bytes_delta / 1500 / elapsed), 1)

        syn_ratio, ip_entropy, sock_count, sock_measured = get_live_tcp_socket_features()

        # udp_ratio and http_ratio require raw packet capture (eBPF/Npcap) to measure accurately.
        payload = {
            "trafficVolume": float(traffic_volume_gbps),
            "requestRate": float(request_rate),
            "tcp_syn_ratio": float(syn_ratio),
            "udp_ratio": 0.03,
            "http_ratio": 0.65,
            "ip_entropy": float(ip_entropy),
        }

        tag = f"sockets={sock_count}" if sock_measured else "sockets=fallback"

        if INGEST_URL and INGEST_API_KEY:
            try:
                res = requests.post(
                    INGEST_URL,
                    json=payload,
                    headers={"X-API-Key": INGEST_API_KEY},
                    timeout=5.0,
                )
                if res.status_code in (200, 201):
                    body = res.json()
                    pred = body.get("prediction", {})
                    status = "ANOMALY" if pred.get("anomaly") else "NORMAL"
                    print(
                        f"[INGESTED] {bits_per_sec / (1024**2):7.2f} Mbps | {request_rate:6.1f} pkt/s | "
                        f"SYN={syn_ratio:.2f} H={ip_entropy:.2f} ({tag}) -> {status} (score={pred.get('score')})"
                    )
                else:
                    print(f"[INGEST ERR] HTTP {res.status_code}: {res.text[:140]}")
            except requests.RequestException as exc:
                print(f"[INGEST ERR] {exc}")
            continue

        try:
            headers = {"X-API-Key": INGEST_API_KEY} if INGEST_API_KEY else {}
            res = requests.post(ML_SERVICE_URL, json=payload, headers=headers, timeout=2.0)
            if res.status_code == 200:
                result = res.json()
                status = "ANOMALY (ATTACK)" if result.get("anomaly") else "NORMAL TRAFFIC"
                score = result.get("score", 0.0)
                print(
                    f"[LIVE NET] {bits_per_sec / (1024**2):7.2f} Mbps | {request_rate:6.1f} pkt/s | "
                    f"SYN={syn_ratio:.2f} H={ip_entropy:.2f} ({tag}) -> score={score:.4f} [{status}]"
                )
            else:
                print(f"[LIVE NET] ML Service returned status: {res.status_code}")
        except requests.exceptions.ConnectionError:
            print(f"[LIVE NET] {bits_per_sec / (1024**2):7.2f} Mbps (FastAPI ML Service is offline)")


if __name__ == "__main__":
    run_live_probe()
