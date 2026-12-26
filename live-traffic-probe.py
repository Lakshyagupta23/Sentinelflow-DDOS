# -*- coding: utf-8 -*-
"""
Live Host Network Telemetry Probe for SentinelFlow
Reads actual live network adapter statistics from the host operating system
and feeds them in real-time to SentinelFlow's FastAPI Machine Learning Service.
"""

import os
import time
import subprocess
import requests
import json

ML_SERVICE_URL = os.getenv("ML_SERVICE_URL", "http://127.0.0.1:5000").rstrip("/") + "/predict"
INGEST_URL = os.getenv("SENTINEL_INGEST_URL", "").strip()
INGEST_API_KEY = os.getenv("INGEST_API_KEY", os.getenv("ML_API_KEY", "")).strip()

def get_live_adapter_bytes():
    """
    Queries actual live network adapter received/sent bytes from the Windows host.
    """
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

def run_live_probe():
    print("=" * 70)
    print("SENTINELFLOW LIVE NETWORK TELEMETRY PROBE")
    print("Capturing REAL live network adapter metrics from this host machine...")
    print("Target ML Engine:", ML_SERVICE_URL)
    print("=" * 70)

    last_recv, last_sent = get_live_adapter_bytes()
    last_time = time.time()

    print("\n[Probe Active] Monitoring live Wi-Fi / Ethernet adapter traffic...")
    print("Browse YouTube, download a file, or open websites to see real live shifts!\n")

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
        traffic_volume_gbps = round(bits_per_sec / (1024 ** 3), 4)
        if traffic_volume_gbps < 0.001:
            traffic_volume_gbps = 0.001

        request_rate = round(bytes_delta / 1500 / elapsed, 1) # Estimated packets/sec assuming ~1.5KB MTU
        if request_rate < 5:
            request_rate = 15.0

        # Live bandwidth & MTU-estimated packet rate are measured from host adapter counters.
        # Protocol ratios and ip_entropy are explicitly labeled defaults (raw packet capture is required to measure them).
        payload = {
            "trafficVolume": float(traffic_volume_gbps),
            "requestRate": float(request_rate),
            "tcp_syn_ratio": 0.04,
            "udp_ratio": 0.03,
            "http_ratio": 0.65,
            "ip_entropy": 4.15
        }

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
                    print(f"[INGESTED] {bits_per_sec / (1024**2):7.2f} Mbps | {request_rate:6.1f} pkt/s -> {status} (score={pred.get('score')}, attackId={body.get('attackId')})")
                else:
                    print(f"[INGEST ERR] HTTP {res.status_code}: {res.text[:140]}")
            except requests.RequestException as exc:
                print(f"[INGEST ERR] {exc}")
            continue

        try:
            res = requests.post(ML_SERVICE_URL, json=payload, timeout=2.0)
            if res.status_code == 200:
                result = res.json()
                status = "ANOMALY (ATTACK)" if result.get("anomaly") else "NORMAL TRAFFIC"
                score = result.get("score", 0.0)
                print(f"[LIVE NET] Host Bandwidth: {bits_per_sec / (1024**2):7.2f} Mbps | Rate: {request_rate:6.1f} pkt/s -> ML Score: {score:.4f} [{status}]")
            else:
                print(f"[LIVE NET] ML Service returned status: {res.status_code}")
        except requests.exceptions.ConnectionError:
            print(f"[LIVE NET] Host Bandwidth: {bits_per_sec / (1024**2):7.2f} Mbps (FastAPI ML Service is offline on port 5000)")

if __name__ == "__main__":
    run_live_probe()
