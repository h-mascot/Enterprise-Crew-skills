#!/usr/bin/env python3
"""Read-only macOS diagnostic & baseline benchmark collector (zero sudo, zero mutations)."""

from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import glob
import json
import os
import plistlib
import pwd
import random
import re
import shutil
import socket
import statistics
import struct
import subprocess
import sys
import time
from pathlib import Path
from typing import Any


HOME = Path.home()


def run_cmd(cmd: list[str], timeout: int = 15) -> dict[str, Any]:
    """Run a read-only command with a hard timeout and never raise."""
    start = time.monotonic()
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            errors="replace",
            timeout=timeout,
            stdin=subprocess.DEVNULL,
        )
        return {
            "ok": proc.returncode == 0,
            "returncode": proc.returncode,
            "stdout": proc.stdout,
            "stderr": proc.stderr,
            "timed_out": False,
            "duration_s": round(time.monotonic() - start, 3),
        }
    except subprocess.TimeoutExpired as exc:
        out = exc.stdout.decode("utf-8", "replace") if isinstance(exc.stdout, bytes) else (exc.stdout or "")
        err = exc.stderr.decode("utf-8", "replace") if isinstance(exc.stderr, bytes) else (exc.stderr or "")
        return {
            "ok": False,
            "returncode": None,
            "stdout": out,
            "stderr": f"timeout after {timeout}s; {err}".strip(),
            "timed_out": True,
            "duration_s": round(time.monotonic() - start, 3),
        }
    except FileNotFoundError:
        return {
            "ok": False,
            "returncode": None,
            "stdout": "",
            "stderr": f"command not found: {cmd[0]}",
            "timed_out": False,
            "duration_s": round(time.monotonic() - start, 3),
        }
    except Exception as exc:
        return {
            "ok": False,
            "returncode": None,
            "stdout": "",
            "stderr": str(exc),
            "timed_out": False,
            "duration_s": round(time.monotonic() - start, 3),
        }


def sysctl_val(key: str) -> str | None:
    res = run_cmd(["/usr/sbin/sysctl", "-n", key], timeout=5)
    if res["ok"]:
        return res["stdout"].strip()
    return None


def du_kb(path: Path, timeout: int = 8) -> int | None:
    if not path.exists():
        return None
    res = run_cmd(["/usr/bin/du", "-sk", str(path)], timeout=timeout)
    if res["stdout"].strip():
        first = res["stdout"].strip().splitlines()[0].split()[0]
        if first.isdigit():
            return int(first)
    return None


def du_children_top(parent: Path, limit: int = 15, timeout: int = 15) -> list[dict[str, Any]]:
    if not parent.exists():
        return []
    try:
        children = [str(p) for p in parent.iterdir()]
    except PermissionError:
        return [{"path": str(parent), "error": "permission_denied"}]
    if not children:
        return []
    res = run_cmd(["/usr/bin/du", "-sk", *children], timeout=timeout)
    rows: list[dict[str, Any]] = []
    for line in res["stdout"].splitlines():
        parts = line.split("\t", 1)
        if len(parts) == 2 and parts[0].strip().isdigit():
            kb = int(parts[0].strip())
            rows.append(
                {
                    "name": Path(parts[1]).name,
                    "path": parts[1],
                    "size_kb": kb,
                    "size_mb": round(kb / 1024.0, 2),
                }
            )
    rows.sort(key=lambda r: r["size_kb"], reverse=True)
    return rows[:limit]


def parse_ps_processes() -> list[dict[str, Any]]:
    res = run_cmd(["/bin/ps", "-axo", "pid=,ppid=,%cpu=,%mem=,rss=,etime=,comm="], timeout=8)
    procs: list[dict[str, Any]] = []
    if not res["ok"]:
        return procs
    for raw in res["stdout"].splitlines():
        line = raw.strip()
        if not line:
            continue
        parts = line.split(None, 6)
        if len(parts) < 7:
            continue
        try:
            pid = int(parts[0])
            ppid = int(parts[1])
            cpu = float(parts[2])
            mem = float(parts[3])
            rss_kb = int(parts[4])
            etime = parts[5]
            comm = parts[6]
        except ValueError:
            continue
        procs.append(
            {
                "pid": pid,
                "ppid": ppid,
                "cpu_pct": cpu,
                "mem_pct": mem,
                "rss_kb": rss_kb,
                "rss_mb": round(rss_kb / 1024.0, 2),
                "etime": etime,
                "comm": comm,
                "name": Path(comm).name,
            }
        )
    return procs


def collect_system_profiler_bulk(limitations: list[str]) -> dict[str, Any]:
    cmd = [
        "/usr/sbin/system_profiler",
        "SPHardwareDataType",
        "SPDisplaysDataType",
        "SPPowerDataType",
        "SPNVMeDataType",
        "SPUSBDataType",
        "SPBluetoothDataType",
        "SPAudioDataType",
        "-json",
    ]
    res = run_cmd(cmd, timeout=20)
    if not res["ok"]:
        limitations.append(f"system_profiler bulk failed: {res['stderr'][:200]}")
        return {}
    try:
        return json.loads(res["stdout"])
    except json.JSONDecodeError as exc:
        limitations.append(f"system_profiler bulk JSON parse error: {exc}")
        return {}


def collect_hardware_system(
    sp: dict[str, Any], procs: list[dict[str, Any]], limitations: list[str]
) -> dict[str, Any]:
    sw = run_cmd(["/usr/bin/sw_vers"], timeout=5)
    sw_map: dict[str, str] = {}
    for line in sw["stdout"].splitlines():
        if ":" in line:
            k, v = line.split(":", 1)
            sw_map[k.strip()] = v.strip()

    arch = run_cmd(["/usr/bin/uname", "-m"], timeout=5)["stdout"].strip()
    uptime_str = run_cmd(["/usr/bin/uptime"], timeout=5)["stdout"].strip()

    mem_bytes = int(sysctl_val("hw.memsize") or 0)
    hw_info = (sp.get("SPHardwareDataType") or [{}])[0]

    # Displays
    displays: list[dict[str, Any]] = []
    for gpu in sp.get("SPDisplaysDataType") or []:
        gpu_model = gpu.get("sppci_model") or gpu.get("_name")
        gpu_cores = gpu.get("sppci_cores")
        for d in gpu.get("spdisplays_ndrvs") or []:
            displays.append(
                {
                    "name": d.get("_name"),
                    "gpu_model": gpu_model,
                    "gpu_cores": gpu_cores,
                    "resolution_pixels": d.get("_spdisplays_pixels") or d.get("spdisplays_pixelresolution"),
                    "ui_resolution": d.get("_spdisplays_resolution") or d.get("spdisplays_resolution"),
                    "display_type": d.get("spdisplays_display_type"),
                    "connection_type": d.get("spdisplays_connection_type"),
                    "retina": d.get("spdisplays_retina"),
                    "main": d.get("spdisplays_main"),
                    "refresh_rate": d.get("spdisplays_refresh_rate"),
                }
            )

    # Power & Thermals
    pm_batt = run_cmd(["/usr/bin/pmset", "-g", "batt"], timeout=5)["stdout"].strip()
    pm_therm = run_cmd(["/usr/bin/pmset", "-g", "therm"], timeout=5)["stdout"].strip()
    pm_custom = run_cmd(["/usr/bin/pmset", "-g", "custom"], timeout=5)["stdout"].strip()

    power_items = sp.get("SPPowerDataType") or []
    battery_info: dict[str, Any] | None = None
    ac_info: dict[str, Any] | None = None
    for item in power_items:
        if item.get("_name") == "spbattery_information":
            health = item.get("sppower_battery_health_info") or {}
            charge = item.get("sppower_battery_charge_info") or {}
            battery_info = {
                "cycle_count": health.get("sppower_battery_cycle_count"),
                "condition": health.get("sppower_battery_health"),
                "max_capacity": health.get("sppower_battery_health_maximum_capacity"),
                "state_of_charge": charge.get("sppower_battery_state_of_charge"),
                "fully_charged": charge.get("sppower_battery_fully_charged"),
                "is_charging": charge.get("sppower_battery_is_charging"),
            }
        elif item.get("_name") == "sppower_ac_charger_information":
            ac_info = {
                "connected": item.get("sppower_ac_charger_connected"),
                "watts": item.get("sppower_ac_charger_watts"),
                "name": item.get("sppower_ac_charger_name"),
            }

    # SSD / SMART
    nvme_devices: list[dict[str, Any]] = []
    for ctrl in sp.get("SPNVMeDataType") or []:
        for dev in ctrl.get("_items") or []:
            nvme_devices.append(
                {
                    "bsd_name": dev.get("bsd_name"),
                    "model": dev.get("device_model") or dev.get("_name"),
                    "revision": dev.get("device_revision"),
                    "size": dev.get("size"),
                    "size_bytes": dev.get("size_in_bytes"),
                    "smart_status": dev.get("smart_status"),
                    "trim_support": dev.get("spnvme_trim_support"),
                }
            )

    diskutil_res = run_cmd(["/usr/sbin/diskutil", "info", "disk0"], timeout=8)["stdout"]
    smart_diskutil = None
    for line in diskutil_res.splitlines():
        if "SMART Status:" in line:
            smart_diskutil = line.split(":", 1)[1].strip()

    smartctl_path = shutil.which("smartctl")
    smartctl_out = None
    if smartctl_path:
        sc = run_cmd([smartctl_path, "-a", "/dev/disk0"], timeout=8)
        smartctl_out = sc["stdout"][:2000] if sc["stdout"] else sc["stderr"][:300]
    else:
        limitations.append("smartctl not installed; SSD wear percentage/TBW counters unavailable without smartmontools")

    top_cpu = sorted(procs, key=lambda p: p["cpu_pct"], reverse=True)[:15]
    top_rss = sorted(procs, key=lambda p: p["rss_kb"], reverse=True)[:15]

    return {
        "os": sw_map,
        "arch": arch,
        "hostname": socket.gethostname(),
        "uptime": uptime_str,
        "hardware": {
            "machine_name": hw_info.get("machine_name"),
            "machine_model": hw_info.get("machine_model") or sysctl_val("hw.model"),
            "model_number": hw_info.get("model_number"),
            "chip_type": hw_info.get("chip_type") or sysctl_val("machdep.cpu.brand_string"),
            "total_cores": hw_info.get("number_processors") or sysctl_val("hw.ncpu"),
            "p_cores": sysctl_val("hw.perflevel0.physicalcpu"),
            "e_cores": sysctl_val("hw.perflevel1.physicalcpu"),
            "memory_gb": round(mem_bytes / (1024**3), 2) if mem_bytes else None,
        },
        "displays": displays,
        "power": {
            "battery": battery_info,
            "ac_charger": ac_info,
            "pmset_batt": pm_batt,
            "pmset_therm": pm_therm,
            "pmset_custom": pm_custom,
        },
        "storage_health": {
            "nvme_devices": nvme_devices,
            "disk0_smart_status": smart_diskutil,
            "smartctl_available": bool(smartctl_path),
            "smartctl_excerpt": smartctl_out,
        },
        "total_processes": len(procs),
        "top_cpu_processes": top_cpu,
        "top_rss_processes": top_rss,
    }


def udp_dns_query(resolver_ip: str, domain: str, timeout_s: float = 2.5) -> dict[str, Any]:
    """Send a minimal DNS A-record query over UDP to measure raw resolver latency."""
    txid = random.randint(0, 65535)
    header = struct.pack("!HHHHHH", txid, 0x0100, 1, 0, 0, 0)
    qname = b"".join(bytes([len(p)]) + p.encode("ascii") for p in domain.strip(".").split(".")) + b"\x00"
    question = qname + struct.pack("!HH", 1, 1)  # TYPE=A, CLASS=IN
    packet = header + question

    family = socket.AF_INET6 if ":" in resolver_ip else socket.AF_INET
    sock = socket.socket(family, socket.SOCK_DGRAM)
    sock.settimeout(timeout_s)
    t0 = time.perf_counter()
    try:
        sock.sendto(packet, (resolver_ip, 53))
        data, _ = sock.recvfrom(512)
        rtt_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        if len(data) < 12:
            return {"ok": False, "rtt_ms": rtt_ms, "error": "short_response"}
        r_txid, flags, _qd, ancount, _ns, _ar = struct.unpack("!HHHHHH", data[:12])
        rcode = flags & 0x000F
        return {"ok": r_txid == txid and rcode == 0, "rtt_ms": rtt_ms, "answers": ancount, "rcode": rcode}
    except Exception as exc:
        return {"ok": False, "rtt_ms": None, "error": str(exc)}
    finally:
        sock.close()


def parse_ping(stdout: str) -> dict[str, Any]:
    loss_m = re.search(r"([0-9.]+)%\s+packet loss", stdout)
    rtt_m = re.search(
        r"(?:round-trip|rtt)\s+min/avg/max/(?:stddev|mdev)\s*=\s*([0-9.]+)/([0-9.]+)/([0-9.]+)/([0-9.]+)\s*ms",
        stdout,
    )
    return {
        "packet_loss_pct": float(loss_m.group(1)) if loss_m else None,
        "min_ms": float(rtt_m.group(1)) if rtt_m else None,
        "avg_ms": float(rtt_m.group(2)) if rtt_m else None,
        "max_ms": float(rtt_m.group(3)) if rtt_m else None,
        "stddev_ms": float(rtt_m.group(4)) if rtt_m else None,
    }


def collect_network(run_nq: bool, limitations: list[str]) -> dict[str, Any]:
    route_res = run_cmd(["/sbin/route", "-n", "get", "default"], timeout=5)
    default_iface = None
    gateway = None
    for line in route_res["stdout"].splitlines():
        s = line.strip()
        if s.startswith("interface:"):
            default_iface = s.split(":", 1)[1].strip()
        elif s.startswith("gateway:"):
            gateway = s.split(":", 1)[1].strip()

    services_res = run_cmd(["/usr/sbin/networksetup", "-listallnetworkservices"], timeout=5)
    services = [
        line.strip()
        for line in services_res["stdout"].splitlines()
        if line.strip() and not line.startswith("An asterisk")
    ]
    ports_res = run_cmd(["/usr/sbin/networksetup", "-listallhardwareports"], timeout=5)

    iface_info = ""
    if default_iface:
        iface_info = run_cmd(["/sbin/ifconfig", default_iface], timeout=5)["stdout"].strip()

    # netstat counters for primary interface
    netstat_line = None
    if default_iface:
        ns_res = run_cmd(["/usr/sbin/netstat", "-ibn", "-I", default_iface], timeout=5)
        for line in ns_res["stdout"].splitlines():
            if line.startswith(default_iface) and "<Link#" in line:
                netstat_line = line
                break

    # Wi-Fi via SPAirPortDataType
    wifi_summary: dict[str, Any] = {}
    air_res = run_cmd(["/usr/sbin/system_profiler", "SPAirPortDataType", "-json"], timeout=28)
    if air_res["ok"]:
        try:
            air_json = json.loads(air_res["stdout"])
            for entry in air_json.get("SPAirPortDataType") or []:
                ifaces = entry.get("spairport_airport_interfaces") or []
                # Prefer primary Wi-Fi interface (en0) or the connected interface over awdl0
                ifaces_sorted = sorted(
                    ifaces,
                    key=lambda x: (
                        x.get("_name") == "en0",
                        "connected" in str(x.get("spairport_status_information") or "").lower(),
                    ),
                    reverse=True,
                )
                for iface in ifaces_sorted:
                    if iface.get("_name") == "awdl0" and wifi_summary:
                        continue
                    cur = iface.get("spairport_current_network_information") or {}
                    others = iface.get("spairport_airport_other_local_wireless_networks") or []
                    other_channels: dict[str, int] = {}
                    for n in others:
                        ch = str(n.get("spairport_network_channel") or "unknown")
                        other_channels[ch] = other_channels.get(ch, 0) + 1
                    wifi_summary = {
                        "interface": iface.get("_name"),
                        "status": iface.get("spairport_status_information"),
                        "country_code": iface.get("spairport_wireless_country_code"),
                        "ssid": cur.get("_name"),
                        "phy_mode": cur.get("spairport_network_phymode"),
                        "channel": cur.get("spairport_network_channel"),
                        "security": cur.get("spairport_security_mode"),
                        "signal_noise": cur.get("spairport_signal_noise"),
                        "tx_rate": cur.get("spairport_network_rate"),
                        "mcs_index": cur.get("spairport_network_mcs"),
                        "nearby_network_count": len(others),
                        "nearby_channels_top": sorted(
                            other_channels.items(), key=lambda kv: kv[1], reverse=True
                        )[:8],
                    }
                    if cur.get("_name") in (None, "<redacted>"):
                        limitations.append(
                            "macOS redacted Wi-Fi SSID in SPAirPortDataType (Location Services privacy for non-GUI shells)"
                        )
                    break
        except json.JSONDecodeError as exc:
            limitations.append(f"SPAirPortDataType JSON parse failed: {exc}")
    else:
        limitations.append(f"SPAirPortDataType failed: {air_res['stderr'][:160]}")

    # DNS configuration
    dns_res = run_cmd(["/usr/sbin/scutil", "--dns"], timeout=5)
    resolvers: list[dict[str, Any]] = []
    cur_res: dict[str, Any] | None = None
    for raw in dns_res["stdout"].splitlines():
        line = raw.strip()
        if line.startswith("resolver #"):
            if cur_res:
                resolvers.append(cur_res)
            cur_res = {"resolver": line, "nameservers": [], "flags": [], "if_index": None, "domain": None}
        elif cur_res is not None:
            if line.startswith("nameserver["):
                cur_res["nameservers"].append(line.split(":", 1)[1].strip())
            elif line.startswith("domain"):
                cur_res["domain"] = line.split(":", 1)[1].strip()
            elif line.startswith("if_index"):
                cur_res["if_index"] = line.split(":", 1)[1].strip()
            elif line.startswith("flags"):
                cur_res["flags"].append(line.split(":", 1)[1].strip())
    if cur_res:
        resolvers.append(cur_res)

    primary_nameservers = []
    for r in resolvers:
        if r.get("resolver") == "resolver #1":
            primary_nameservers = r.get("nameservers") or []
            break

    # DNS latency probes (direct UDP to configured primary DNS vs 1.1.1.1 & 8.8.8.8)
    dns_targets: list[tuple[str, str]] = []
    if primary_nameservers:
        dns_targets.append(("configured_primary", primary_nameservers[0]))
    if "1.1.1.1" not in [ip for _, ip in dns_targets]:
        dns_targets.append(("cloudflare_1.1.1.1", "1.1.1.1"))
    if "8.8.8.8" not in [ip for _, ip in dns_targets]:
        dns_targets.append(("google_8.8.8.8", "8.8.8.8"))

    dns_benchmarks: dict[str, Any] = {}
    test_domains = ["apple.com", "github.com", "cloudflare.com", "openai.com", "google.com"]
    for label, ip in dns_targets:
        samples = [udp_dns_query(ip, dom) for dom in test_domains]
        rtts = [s["rtt_ms"] for s in samples if s["ok"] and s["rtt_ms"] is not None]
        dns_benchmarks[label] = {
            "ip": ip,
            "ok_count": len(rtts),
            "total": len(test_domains),
            "median_ms": round(statistics.median(rtts), 2) if rtts else None,
            "avg_ms": round(statistics.mean(rtts), 2) if rtts else None,
            "max_ms": max(rtts) if rtts else None,
        }

    # Pings
    ping_gateway = None
    if gateway:
        pg = run_cmd(["/sbin/ping", "-c", "10", "-i", "0.2", "-W", "1500", gateway], timeout=8)
        ping_gateway = {"target": gateway, **parse_ping(pg["stdout"])}

    p1 = run_cmd(["/sbin/ping", "-c", "10", "-i", "0.2", "-W", "1500", "1.1.1.1"], timeout=8)
    ping_internet = {"target": "1.1.1.1", **parse_ping(p1["stdout"])}

    # networkQuality bufferbloat & throughput
    nq_summary: dict[str, Any] | None = None
    if run_nq:
        nq = run_cmd(["/usr/bin/networkQuality", "-c", "-M", "16"], timeout=26)
        if nq["ok"] and nq["stdout"].strip():
            try:
                nd = json.loads(nq["stdout"])
                dl_bps = nd.get("dl_throughput")
                ul_bps = nd.get("ul_throughput")
                nq_summary = {
                    "interface_name": nd.get("interface_name"),
                    "base_rtt_ms": round(nd["base_rtt"], 2) if nd.get("base_rtt") is not None else None,
                    "dl_mbps": round(dl_bps / 1_000_000.0, 2) if dl_bps is not None else None,
                    "ul_mbps": round(ul_bps / 1_000_000.0, 2) if ul_bps is not None else None,
                    "responsiveness_rpm": nd.get("responsiveness"),
                    "dl_responsiveness_rpm": nd.get("dl_responsiveness"),
                    "ul_responsiveness_rpm": nd.get("ul_responsiveness"),
                    "dl_flows": nd.get("dl_flows"),
                    "ul_flows": nd.get("ul_flows"),
                    "dl_duration_s": round(nd.get("dl_phase_duration", 0), 2),
                    "ul_duration_s": round(nd.get("ul_phase_duration", 0), 2)
                    if nd.get("ul_phase_duration") is not None
                    else None,
                    "raw_keys": sorted(nd.keys()),
                }
            except json.JSONDecodeError as exc:
                limitations.append(f"networkQuality JSON parse error: {exc}")
        else:
            limitations.append(f"networkQuality failed or timed out: {nq['stderr'][:160]}")

    # Tailscale & scutil --nwi
    nwi_out = run_cmd(["/usr/sbin/scutil", "--nwi"], timeout=5)["stdout"].strip()
    ts_summary = None
    ts_bin = shutil.which("tailscale") or (
        "/Applications/Tailscale.app/Contents/MacOS/Tailscale"
        if Path("/Applications/Tailscale.app/Contents/MacOS/Tailscale").exists()
        else None
    )
    if ts_bin:
        ts_res = run_cmd([ts_bin, "status", "--json"], timeout=6)
        if ts_res["ok"]:
            try:
                td = json.loads(ts_res["stdout"])
                self_node = td.get("Self") or {}
                peers = td.get("Peer") or {}
                ts_summary = {
                    "backend_state": td.get("BackendState"),
                    "hostname": self_node.get("HostName"),
                    "online": self_node.get("Online"),
                    "magic_dns_suffix": td.get("MagicDNSSuffix"),
                    "peer_count": len(peers),
                    "online_peers": sum(1 for p in peers.values() if p.get("Online")),
                    "exit_node_status": td.get("ExitNodeStatus"),
                }
            except json.JSONDecodeError:
                ts_summary = {"error": "json_parse_error"}

    # Active network sockets by process (counts only)
    lsof_res = run_cmd(["/usr/sbin/lsof", "-nP", "-i"], timeout=8)
    sock_counts: dict[str, dict[str, int]] = {}
    for line in lsof_res["stdout"].splitlines()[1:]:
        parts = line.split()
        if not parts:
            continue
        cmd_name = parts[0]
        rec = sock_counts.setdefault(cmd_name, {"total": 0, "established": 0, "listen": 0})
        rec["total"] += 1
        if "(ESTABLISHED)" in line:
            rec["established"] += 1
        elif "(LISTEN)" in line:
            rec["listen"] += 1
    top_socket_procs = [
        {"command": k, **v}
        for k, v in sorted(sock_counts.items(), key=lambda kv: kv[1]["total"], reverse=True)[:15]
    ]

    return {
        "default_interface": default_iface,
        "gateway": gateway,
        "network_services": services,
        "hardware_ports": ports_res["stdout"].strip(),
        "primary_ifconfig": iface_info,
        "primary_netstat_link": netstat_line,
        "wifi": wifi_summary,
        "dns_resolvers": resolvers[:6],
        "dns_benchmarks": dns_benchmarks,
        "ping_gateway": ping_gateway,
        "ping_1_1_1_1": ping_internet,
        "network_quality": nq_summary,
        "scutil_nwi": nwi_out,
        "tailscale": ts_summary,
        "top_network_socket_processes": top_socket_procs,
    }


BROWSER_PROCESS_MATCHERS = [
    ("Google Chrome", ("/Google Chrome.app/", "Google Chrome Helper")),
    ("Dia", ("/Dia.app/", "Dia Helper")),
    ("Ardia", ("/Ardia.app/", "Ardia Helper")),
    ("Safari", ("/Safari.app/", "com.apple.WebKit.")),
    ("Brave Browser", ("/Brave Browser.app/", "Brave Browser Helper")),
    ("Arc", ("/Arc.app/", "Arc Helper")),
    ("Microsoft Edge", ("/Microsoft Edge.app/", "Microsoft Edge Helper")),
    ("Comet", ("/Comet.app/", "Comet Helper")),
    ("Firefox", ("/Firefox.app/", "plugin-container")),
]


CHROMIUM_DIRS = [
    (
        "Google Chrome",
        HOME / "Library/Application Support/Google/Chrome",
        HOME / "Library/Caches/Google/Chrome",
    ),
    (
        "Dia",
        HOME / "Library/Application Support/Dia/User Data",
        HOME / "Library/Caches/Dia",
    ),
    (
        "Brave Browser",
        HOME / "Library/Application Support/BraveSoftware/Brave-Browser",
        HOME / "Library/Caches/BraveSoftware/Brave-Browser",
    ),
    (
        "Arc",
        HOME / "Library/Application Support/Arc/User Data",
        HOME / "Library/Caches/company.thebrowser.Browser",
    ),
    (
        "Ardia",
        HOME / "Library/Application Support/com.ardia.browser",
        HOME / "Library/Caches/com.ardia.browser",
    ),
    (
        "Comet",
        HOME / "Library/Application Support/Comet",
        HOME / "Library/Caches/Comet",
    ),
    (
        "Microsoft Edge",
        HOME / "Library/Application Support/Microsoft Edge",
        HOME / "Library/Caches/Microsoft Edge",
    ),
]


def resolve_extension_name(ext_ver_dir: Path, manifest: dict[str, Any]) -> str:
    raw_name = str(manifest.get("name") or ext_ver_dir.parent.name)
    if raw_name.startswith("__MSG_") and raw_name.endswith("__"):
        msg_key = raw_name[6:-2]
        for loc in ("en", "en_US", "en_GB"):
            msg_file = ext_ver_dir / "_locales" / loc / "messages.json"
            if msg_file.is_file():
                try:
                    data = json.loads(msg_file.read_text(encoding="utf-8", errors="replace"))
                    for k, v in data.items():
                        if k.lower() == msg_key.lower() and isinstance(v, dict) and v.get("message"):
                            return str(v["message"])
                except Exception:
                    pass
    return raw_name


def collect_browsers(procs: list[dict[str, Any]], limitations: list[str]) -> dict[str, Any]:
    running_summary: dict[str, dict[str, Any]] = {}
    for p in procs:
        comm = p["comm"]
        matched_browser = None
        for bname, tokens in BROWSER_PROCESS_MATCHERS:
            if any(tok in comm for tok in tokens):
                matched_browser = bname
                break
        if not matched_browser:
            continue
        rec = running_summary.setdefault(
            matched_browser,
            {
                "process_count": 0,
                "total_cpu_pct": 0.0,
                "total_rss_mb": 0.0,
                "roles": {"main": 0, "renderer": 0, "gpu": 0, "other_helper": 0},
            },
        )
        rec["process_count"] += 1
        rec["total_cpu_pct"] = round(rec["total_cpu_pct"] + p["cpu_pct"], 2)
        rec["total_rss_mb"] = round(rec["total_rss_mb"] + p["rss_mb"], 2)
        if "Helper (Renderer)" in comm or "WebKit.WebContent" in comm:
            rec["roles"]["renderer"] += 1
        elif "Helper (GPU)" in comm or "WebKit.GPU" in comm:
            rec["roles"]["gpu"] += 1
        elif "Helper" in comm or "WebKit." in comm:
            rec["roles"]["other_helper"] += 1
        else:
            rec["roles"]["main"] += 1

    # Check Safari caches carefully
    safari_cache_paths = [
        HOME / "Library/Caches/com.apple.Safari",
        HOME / "Library/Containers/com.apple.Safari/Data/Library/Caches",
    ]
    safari_info: dict[str, Any] = {"cache_dirs": []}
    for spath in safari_cache_paths:
        if spath.exists():
            kb = du_kb(spath, timeout=5)
            safari_info["cache_dirs"].append(
                {
                    "path": str(spath),
                    "size_mb": round(kb / 1024.0, 2) if kb is not None else "permission_restricted",
                }
            )

    profiles_summary: list[dict[str, Any]] = []
    for bname, app_dir, cache_dir in CHROMIUM_DIRS:
        if not app_dir.exists() and not cache_dir.exists():
            continue
        entry: dict[str, Any] = {
            "browser": bname,
            "app_support_path": str(app_dir) if app_dir.exists() else None,
            "cache_path": str(cache_dir) if cache_dir.exists() else None,
            "cache_size_mb": round((du_kb(cache_dir, timeout=8) or 0) / 1024.0, 2) if cache_dir.exists() else 0.0,
            "local_state_flags": {},
            "profiles": [],
        }
        local_state = app_dir / "Local State"
        if local_state.is_file():
            try:
                ls_data = json.loads(local_state.read_text(encoding="utf-8", errors="replace"))
                entry["local_state_flags"] = {
                    "hardware_acceleration_enabled": (ls_data.get("hardware_acceleration_mode") or {}).get("enabled"),
                    "background_mode_enabled": (ls_data.get("background_mode") or {}).get("enabled"),
                    "performance_tuning": ls_data.get("performance_tuning"),
                    "enabled_labs_experiments_count": len(
                        (ls_data.get("browser") or {}).get("enabled_labs_experiments") or []
                    ),
                }
            except Exception as exc:
                entry["local_state_error"] = str(exc)

        if app_dir.exists():
            # Detect Chromium profiles cleanly without touching Cookies/Login Data/History
            candidate_dirs: list[Path] = []
            for p in sorted(app_dir.iterdir()):
                if p.is_dir() and (p.name == "Default" or p.name.startswith("Profile ")):
                    candidate_dirs.append(p)
            if not candidate_dirs and (app_dir / "Preferences").is_file():
                candidate_dirs = [app_dir]

            for prof in candidate_dirs:
                prof_rec: dict[str, Any] = {
                    "profile_dir": prof.name,
                    "service_worker_cache_mb": round(
                        (du_kb(prof / "Service Worker" / "CacheStorage", timeout=6) or 0) / 1024.0, 2
                    ),
                    "code_cache_mb": round((du_kb(prof / "Code Cache", timeout=6) or 0) / 1024.0, 2),
                    "gpu_cache_mb": round((du_kb(prof / "GPUCache", timeout=6) or 0) / 1024.0, 2),
                    "extension_count": 0,
                    "extensions": [],
                }
                prefs_file = prof / "Preferences"
                if prefs_file.is_file():
                    try:
                        prefs = json.loads(prefs_file.read_text(encoding="utf-8", errors="replace"))
                        prof_rec["settings"] = {
                            "high_efficiency_mode": (prefs.get("performance_tuning") or {}).get(
                                "high_efficiency_mode"
                            ),
                            "battery_saver_mode": (prefs.get("performance_tuning") or {}).get(
                                "battery_saver_mode"
                            ),
                        }
                    except Exception:
                        pass
                ext_root = prof / "Extensions"
                if ext_root.is_dir():
                    exts: list[dict[str, Any]] = []
                    for ext_id_dir in sorted(ext_root.iterdir()):
                        if not ext_id_dir.is_dir() or ext_id_dir.name == "Temp":
                            continue
                        ver_dirs = [d for d in sorted(ext_id_dir.iterdir()) if d.is_dir()]
                        if not ver_dirs:
                            continue
                        latest = ver_dirs[-1]
                        manifest_file = latest / "manifest.json"
                        if manifest_file.is_file():
                            try:
                                m = json.loads(manifest_file.read_text(encoding="utf-8", errors="replace"))
                                exts.append(
                                    {
                                        "id": ext_id_dir.name,
                                        "name": resolve_extension_name(latest, m),
                                        "version": m.get("version"),
                                    }
                                )
                            except Exception:
                                exts.append({"id": ext_id_dir.name, "name": ext_id_dir.name})
                    prof_rec["extension_count"] = len(exts)
                    prof_rec["extensions"] = exts
                entry["profiles"].append(prof_rec)

        profiles_summary.append(entry)

    return {
        "running_browsers": running_summary,
        "total_browser_processes": sum(v["process_count"] for v in running_summary.values()),
        "total_browser_rss_mb": round(sum(v["total_rss_mb"] for v in running_summary.values()), 2),
        "safari": safari_info,
        "chromium_profiles": profiles_summary,
    }


OVERLAY_INPUT_KEYWORDS = (
    "bettertouchtool",
    "karabiner",
    "raycast",
    "alfred",
    "rectangle",
    "magnet",
    "bartender",
    "/ice.app",
    "jordanbaird-ice",
    "betterdisplay",
    "logioptions",
    "popclip",
    "grammarly",
    "cleanshot",
    "alt-tab",
    "macwhisper",
    "superwhisper",
    "spokenly",
    "copyclip",
    "lan-mouse",
    "istat",
)


def walk_usb_nodes(items: list[dict[str, Any]], out: list[dict[str, Any]]) -> None:
    for item in items:
        name = item.get("_name")
        if name:
            out.append(
                {
                    "name": name,
                    "vendor_id": item.get("vendor_id"),
                    "product_id": item.get("product_id"),
                    "manufacturer": item.get("manufacturer"),
                    "speed": item.get("device_speed"),
                }
            )
        if item.get("_items"):
            walk_usb_nodes(item["_items"], out)


def collect_input_responsiveness(
    sp: dict[str, Any], procs: list[dict[str, Any]], limitations: list[str]
) -> dict[str, Any]:
    key_daemons = {}
    for target in ("WindowServer", "coreaudiod", "bluetoothd", "hidd", "Dock", "Finder"):
        matches = [p for p in procs if p["name"] == target]
        key_daemons[target] = matches[0] if matches else None

    usb_devices: list[dict[str, Any]] = []
    for bus in sp.get("SPUSBDataType") or []:
        if bus.get("_items"):
            walk_usb_nodes(bus["_items"], usb_devices)

    bt_connected: list[dict[str, Any]] = []
    for bt in sp.get("SPBluetoothDataType") or []:
        for dev_group in bt.get("device_connected") or []:
            if isinstance(dev_group, dict):
                for dev_name, props in dev_group.items():
                    if isinstance(props, dict):
                        bt_connected.append(
                            {
                                "name": dev_name,
                                "minor_type": props.get("device_minorType"),
                                "battery_level": props.get("device_batteryLevelMain"),
                                "rssi": props.get("device_rssi"),
                            }
                        )

    audio_devices: list[dict[str, Any]] = []
    for audio in sp.get("SPAudioDataType") or []:
        for dev in audio.get("_items") or []:
            audio_devices.append(
                {
                    "name": dev.get("_name"),
                    "manufacturer": dev.get("coreaudio_device_manufacturer"),
                    "transport": dev.get("coreaudio_device_transport"),
                    "input_channels": dev.get("coreaudio_device_input"),
                    "output_channels": dev.get("coreaudio_device_output"),
                    "sample_rate": dev.get("coreaudio_device_srate"),
                    "default_input": dev.get("coreaudio_default_audio_input_device"),
                    "default_output": dev.get("coreaudio_default_audio_output_device"),
                }
            )

    hal_plugins: list[str] = []
    for hal_dir in (Path("/Library/Audio/Plug-Ins/HAL"), HOME / "Library/Audio/Plug-Ins/HAL"):
        if hal_dir.is_dir():
            for item in sorted(hal_dir.iterdir()):
                hal_plugins.append(str(item))

    ui_helpers = [
        p
        for p in procs
        if any(tok in p["comm"].lower() for tok in OVERLAY_INPUT_KEYWORDS)
    ]

    # Recent DiagnosticReports (last 14 days, metadata only)
    cutoff = time.time() - 14 * 86400
    diag_by_proc: dict[str, int] = {}
    diag_by_ext: dict[str, int] = {}
    diag_recent_files: list[dict[str, Any]] = []
    for ddir in (HOME / "Library/Logs/DiagnosticReports", Path("/Library/Logs/DiagnosticReports")):
        if not ddir.is_dir():
            continue
        try:
            for p in ddir.iterdir():
                if not p.is_file():
                    continue
                st = p.stat()
                if st.st_mtime < cutoff:
                    continue
                ext = p.suffix.lower() or "other"
                if ext not in (".ips", ".diag", ".spin", ".crash", ".hang", ".gpurestart"):
                    continue
                proc_name = p.name.split("-")[0].split("_")[0]
                diag_by_proc[proc_name] = diag_by_proc.get(proc_name, 0) + 1
                diag_by_ext[ext] = diag_by_ext.get(ext, 0) + 1
                diag_recent_files.append(
                    {
                        "name": p.name,
                        "dir": str(ddir),
                        "mtime_utc": dt.datetime.fromtimestamp(st.st_mtime, tz=dt.timezone.utc).isoformat(),
                    }
                )
        except PermissionError:
            limitations.append(f"Permission denied scanning {ddir}")

    diag_recent_files.sort(key=lambda r: r["mtime_utc"], reverse=True)

    return {
        "core_ui_audio_daemons": key_daemons,
        "usb_devices": usb_devices,
        "bluetooth_connected": bt_connected,
        "audio_devices": audio_devices,
        "third_party_audio_hal_plugins": hal_plugins,
        "running_input_overlay_helpers": ui_helpers,
        "diagnostic_reports_14d": {
            "total": sum(diag_by_ext.values()),
            "by_extension": diag_by_ext,
            "top_processes": sorted(diag_by_proc.items(), key=lambda kv: kv[1], reverse=True)[:15],
            "newest": diag_recent_files[:15],
        },
    }


def collect_startup_background(limitations: list[str]) -> dict[str, Any]:
    lctl_res = run_cmd(["/bin/launchctl", "list"], timeout=8)
    launchctl_map: dict[str, dict[str, Any]] = {}
    non_apple_loaded: list[dict[str, Any]] = []
    if lctl_res["ok"]:
        for line in lctl_res["stdout"].splitlines()[1:]:
            parts = line.split("\t")
            if len(parts) != 3:
                continue
            pid_s, status_s, label = parts
            pid = int(pid_s) if pid_s.isdigit() else None
            exit_code = int(status_s) if re.fullmatch(r"-?\d+", status_s) else status_s
            entry = {"label": label, "pid": pid, "last_exit_code": exit_code}
            launchctl_map[label] = entry
            if not label.startswith("com.apple."):
                non_apple_loaded.append(entry)

    plist_dirs = [
        ("user_launch_agents", HOME / "Library/LaunchAgents"),
        ("global_launch_agents", Path("/Library/LaunchAgents")),
        ("global_launch_daemons", Path("/Library/LaunchDaemons")),
    ]
    plist_items: list[dict[str, Any]] = []
    for scope, d in plist_dirs:
        if not d.is_dir():
            continue
        try:
            files = sorted(d.glob("*.plist"))
        except PermissionError:
            limitations.append(f"Permission denied listing {d}")
            continue
        for pf in files:
            item: dict[str, Any] = {"scope": scope, "plist_path": str(pf), "filename": pf.name}
            try:
                with pf.open("rb") as fh:
                    pl = plistlib.load(fh)
                label = pl.get("Label") or pf.stem
                prog = pl.get("Program")
                prog_args = pl.get("ProgramArguments")
                exe_path = prog or (prog_args[0] if isinstance(prog_args, list) and prog_args else None)
                exe_exists = Path(str(exe_path)).exists() if isinstance(exe_path, str) and exe_path.startswith("/") else None
                live = launchctl_map.get(label)
                item.update(
                    {
                        "label": label,
                        "executable": exe_path,
                        "executable_exists": exe_exists,
                        "run_at_load": pl.get("RunAtLoad"),
                        "keep_alive": pl.get("KeepAlive"),
                        "disabled_key": pl.get("Disabled"),
                        "start_interval": pl.get("StartInterval"),
                        "has_calendar_interval": "StartCalendarInterval" in pl,
                        "live_pid": live["pid"] if live else None,
                        "live_last_exit": live["last_exit_code"] if live else None,
                        "loaded_in_user_session": bool(live),
                    }
                )
            except Exception as exc:
                item["parse_error"] = str(exc)
            plist_items.append(item)

    cron_res = run_cmd(["/usr/bin/crontab", "-l"], timeout=5)
    crontab_lines = [
        l for l in cron_res["stdout"].splitlines() if l.strip() and not l.strip().startswith("#")
    ] if cron_res["ok"] else []

    btm_res = run_cmd(["/usr/bin/sfltool", "dumpbtm"], timeout=6)
    btm_status = "ok" if btm_res["ok"] else ("timed_out" if btm_res["timed_out"] else btm_res["stderr"][:120])
    if not btm_res["ok"]:
        limitations.append(f"sfltool dumpbtm unavailable without elevation ({btm_status}); used launchctl list + plist scan")

    return {
        "plist_items": plist_items,
        "non_apple_launchctl_entries": sorted(non_apple_loaded, key=lambda x: x["label"]),
        "crontab_entries": crontab_lines,
        "sfltool_dumpbtm_status": btm_status,
        "sfltool_dumpbtm_excerpt": btm_res["stdout"][:4000] if btm_res["ok"] else None,
    }


def collect_storage_memory(limitations: list[str]) -> dict[str, Any]:
    df_res = run_cmd(["/bin/df", "-k", "/", "/System/Volumes/Data"], timeout=5)
    filesystems: list[dict[str, Any]] = []
    for line in df_res["stdout"].splitlines()[1:]:
        parts = line.split()
        if len(parts) >= 9:
            filesystems.append(
                {
                    "filesystem": parts[0],
                    "size_gb": round(int(parts[1]) / (1024 * 1024), 2),
                    "used_gb": round(int(parts[2]) / (1024 * 1024), 2),
                    "avail_gb": round(int(parts[3]) / (1024 * 1024), 2),
                    "capacity": parts[4],
                    "mount": parts[-1],
                }
            )

    snaps_res = run_cmd(["/usr/bin/tmutil", "listlocalsnapshots", "/"], timeout=8)
    snapshots = [
        line.strip()
        for line in snaps_res["stdout"].splitlines()
        if "com.apple." in line or line.strip().startswith("Snapshots for")
    ]

    mp_res = run_cmd(["/usr/bin/memory_pressure", "-Q"], timeout=6)
    free_pct_m = re.search(r"System-wide memory free percentage:\s*(\d+)%", mp_res["stdout"])
    swap_str = sysctl_val("vm.swapusage") or ""
    vm_stat_str = run_cmd(["/usr/bin/vm_stat"], timeout=5)["stdout"].strip()

    cache_paths_to_check = [
        ("user_caches_total", HOME / "Library/Caches"),
        ("user_logs_total", HOME / "Library/Logs"),
        ("user_trash", HOME / ".Trash"),
        ("xcode_derived_data", HOME / "Library/Developer/Xcode/DerivedData"),
        ("core_simulator", HOME / "Library/Developer/CoreSimulator"),
        ("xcode_archives", HOME / "Library/Developer/Xcode/Archives"),
        ("ios_device_support", HOME / "Library/Developer/Xcode/iOS DeviceSupport"),
        ("homebrew_cache", HOME / "Library/Caches/Homebrew"),
        ("npm_cache", HOME / ".npm"),
        ("pnpm_store", HOME / ".pnpm-store"),
        ("pnpm_library_store", HOME / "Library/pnpm"),
        ("yarn_cache", HOME / "Library/Caches/Yarn"),
        ("dot_cache", HOME / ".cache"),
        ("cargo_cache", HOME / ".cargo"),
        ("rustup_home", HOME / ".rustup"),
        ("go_mod_cache", HOME / "go/pkg/mod"),
        ("docker_data", HOME / "Library/Containers/com.docker.docker"),
        ("orbstack_data", HOME / "OrbStack"),
        ("colima_data", HOME / ".colima"),
        ("tmp_dir", Path("/tmp")),
    ]
    targeted_sizes: list[dict[str, Any]] = []
    for name, p in cache_paths_to_check:
        if p.exists():
            kb = du_kb(p, timeout=10)
            targeted_sizes.append(
                {
                    "name": name,
                    "path": str(p),
                    "size_kb": kb,
                    "size_gb": round(kb / (1024 * 1024), 3) if kb is not None else None,
                }
            )

    return {
        "filesystems": filesystems,
        "apfs_local_snapshots": snapshots,
        "memory": {
            "free_percentage": int(free_pct_m.group(1)) if free_pct_m else None,
            "memory_pressure_raw": mp_res["stdout"].strip(),
            "swapusage": swap_str,
            "vm_stat": vm_stat_str,
        },
        "targeted_sizes": targeted_sizes,
        "top_user_caches": du_children_top(HOME / "Library/Caches", limit=15, timeout=15),
        "top_user_app_support": du_children_top(HOME / "Library/Application Support", limit=15, timeout=18),
        "top_user_logs": du_children_top(HOME / "Library/Logs", limit=15, timeout=12),
    }


GENERIC_APP_STEMS = frozenset(
    {
        "app",
        "apps",
        "help",
        "test",
        "setup",
        "mail",
        "code",
        "util",
        "tools",
        "home",
        "core",
        "sync",
        "data",
        "menu",
        "file",
        "note",
    }
)


def _dir_newest_mtime(path: Path) -> float:
    """Return bounded newest mtime across an entry and standard sandbox subdirs."""
    try:
        newest = path.lstat().st_mtime
    except OSError:
        return 0.0
    if not path.is_dir() or path.is_symlink():
        return newest
    subdirs = (
        path,
        path / "Data" / "Library" / "Preferences",
        path / "Data" / "Library" / "Application Support",
        path / "Data" / "Library" / "Caches",
    )
    for sub in subdirs:
        if not sub.is_dir():
            continue
        try:
            newest = max(newest, sub.lstat().st_mtime)
            with os.scandir(sub) as it:
                for entry in it:
                    try:
                        newest = max(newest, entry.stat(follow_symlinks=False).st_mtime)
                    except OSError:
                        pass
        except OSError:
            pass
    return newest


def _build_user_state_index() -> list[tuple[str, str, str, float]]:
    """Pre-index non-sandboxed and sandboxed ~/Library state without CloudStorage/Mobile Documents."""
    records: list[tuple[str, str, str, float]] = []
    flat_roots = (
        ("prefs", HOME / "Library/Preferences"),
        ("app_support", HOME / "Library/Application Support"),
        ("caches", HOME / "Library/Caches"),
        ("http_storage", HOME / "Library/HTTPStorages"),
        ("saved_state", HOME / "Library/Saved Application State"),
        ("logs", HOME / "Library/Logs"),
    )
    for source, root in flat_roots:
        if not root.is_dir():
            continue
        try:
            with os.scandir(root) as it:
                for entry in it:
                    try:
                        mtime = entry.stat(follow_symlinks=False).st_mtime
                        low = entry.name.lower()
                        norm = re.sub(r"[^a-z0-9]", "", re.sub(r"\.(plist|savedstate)$", "", low))
                        records.append((source, low, norm, mtime))
                    except OSError:
                        pass
        except OSError:
            pass

    sandbox_roots = (
        ("container", HOME / "Library/Containers"),
        ("group_container", HOME / "Library/Group Containers"),
    )
    for source, root in sandbox_roots:
        if not root.is_dir():
            continue
        try:
            with os.scandir(root) as it:
                for entry in it:
                    mtime = _dir_newest_mtime(Path(entry.path))
                    if mtime > 0:
                        low = entry.name.lower()
                        norm = re.sub(r"[^a-z0-9]", "", low)
                        records.append((source, low, norm, mtime))
        except OSError:
            pass
    return records


def _collect_brew_casks() -> tuple[set[str], dict[str, str]]:
    """Return installed cask tokens and lowercase .app/artifact -> cask token mapping."""
    brew_bin = shutil.which("brew") or (
        "/opt/homebrew/bin/brew" if Path("/opt/homebrew/bin/brew").exists() else None
    )
    if not brew_bin:
        return set(), {}
    res = run_cmd([brew_bin, "list", "--cask"], timeout=6)
    if not res["ok"]:
        return set(), {}
    casks = {line.strip() for line in res["stdout"].splitlines() if line.strip()}
    artifact_map: dict[str, str] = {}
    caskroom = Path("/opt/homebrew/Caskroom") if Path("/opt/homebrew/Caskroom").is_dir() else Path("/usr/local/Caskroom")
    for token in casks:
        meta_dir = caskroom / token / ".metadata"
        receipt = meta_dir / "INSTALL_RECEIPT.json"
        if not receipt.is_file():
            # Newer Homebrew also writes INSTALL_RECEIPT.json directly under .metadata or version dirs
            candidates = list(meta_dir.glob("*/INSTALL_RECEIPT.json")) if meta_dir.is_dir() else []
            receipt = candidates[0] if candidates else receipt
        if receipt.is_file():
            try:
                data = json.loads(receipt.read_text(encoding="utf-8", errors="replace"))
                for art in data.get("uninstall_artifacts") or []:
                    if isinstance(art, dict):
                        for app_name in art.get("app") or []:
                            if isinstance(app_name, str):
                                artifact_map[app_name.lower()] = token
            except Exception:
                pass
    return casks, artifact_map


def _collect_system_extensions() -> list[dict[str, str]]:
    """Return active third-party/system extensions via systemextensionsctl list."""
    res = run_cmd(["/usr/bin/systemextensionsctl", "list"], timeout=5)
    if not res["ok"]:
        return []
    extensions: list[dict[str, str]] = []
    for raw in res["stdout"].splitlines():
        line = raw.strip()
        if not line or line.startswith("---") or line.startswith("enabled") or "extension(s)" in line:
            continue
        m = re.match(r"^(?:[\*\s]+)?([A-Z0-9]{10})\s+([^\s(]+)\s+\(([^)]+)\)\s+(.*?)\s+(\[[^\]]+\])$", line)
        if m:
            extensions.append(
                {
                    "team_id": m.group(1),
                    "bundle_id": m.group(2),
                    "version": m.group(3),
                    "name": m.group(4).strip(),
                    "state": m.group(5),
                }
            )
    return extensions


def _mdls_last_used_map(paths: list[Path], timeout_total_s: float = 10.0) -> dict[str, float]:
    """Query Spotlight kMDItemLastUsedDate concurrently per app (mdls handles 1 path reliably)."""
    results: dict[str, float] = {}
    deadline = time.monotonic() + timeout_total_s

    def _probe(path: Path) -> tuple[str, float | None]:
        if time.monotonic() >= deadline:
            return str(path), None
        try:
            proc = subprocess.run(
                ["/usr/bin/mdls", "-name", "kMDItemLastUsedDate", "-raw", "-nullMarker", "NULL", str(path)],
                capture_output=True,
                text=True,
                errors="replace",
                timeout=3,
                stdin=subprocess.DEVNULL,
            )
            val = proc.stdout.strip()
            if proc.returncode == 0 and val and val != "NULL":
                parsed = dt.datetime.strptime(val, "%Y-%m-%d %H:%M:%S %z")
                return str(path), parsed.timestamp()
        except Exception:
            pass
        return str(path), None

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        futures = [pool.submit(_probe, p) for p in paths]
        try:
            for fut in concurrent.futures.as_completed(
                futures, timeout=max(1.0, deadline - time.monotonic() + 1.0)
            ):
                try:
                    p_str, ts = fut.result()
                    if ts is not None:
                        results[p_str] = ts
                except Exception:
                    pass
        except concurrent.futures.TimeoutError:
            pass
    return results


def collect_installed_apps(procs: list[dict[str, Any]], limitations: list[str]) -> dict[str, Any]:
    """Read-only audit of installed apps in /Applications and ~/Applications (last usage & size)."""
    now_ts = time.time()
    roots = [Path("/Applications"), HOME / "Applications"]
    app_paths: list[Path] = []
    size_kb_map: dict[str, int] = {}

    for root in roots:
        if not root.is_dir():
            continue
        children = [
            p
            for p in sorted(root.iterdir())
            if not p.name.startswith(".") and (p.suffix == ".app" or p.is_dir())
        ]
        if not children:
            continue
        app_paths.extend(children)
        du_res = run_cmd(["/usr/bin/du", "-xsk", *(str(c) for c in children)], timeout=20)
        if du_res["timed_out"]:
            limitations.append(f"du -xsk timed out on {root}")
        for line in du_res["stdout"].splitlines():
            parts = line.split("\t", 1)
            if len(parts) == 2 and parts[0].strip().isdigit():
                size_kb_map[parts[1]] = int(parts[0].strip())

    mdls_map = _mdls_last_used_map(app_paths, timeout_total_s=10.0) if app_paths else {}
    mdls_populated_count = len(mdls_map)
    if app_paths and mdls_populated_count == 0:
        limitations.append(
            "Spotlight kMDItemLastUsedDate returned (null) for all apps; used ~/Library, container, and bundle timestamps"
        )
    elif app_paths and mdls_populated_count <= max(2, int(len(app_paths) * 0.05)):
        limitations.append(
            f"Spotlight kMDItemLastUsedDate populated for only {mdls_populated_count}/{len(app_paths)} apps; relied on ~/Library, container, and bundle timestamps"
        )

    user_state = _build_user_state_index()
    casks, cask_artifact_map = _collect_brew_casks()
    sys_exts = _collect_system_extensions()

    all_apps: list[dict[str, Any]] = []
    for p in app_paths:
        p_str = str(p)
        is_symlink = p.is_symlink()
        owner = "unknown"
        bundle_mtime = 0.0
        try:
            st = os.lstat(p_str)
            bundle_mtime = st.st_mtime
            try:
                owner = pwd.getpwuid(st.st_uid).pw_name
            except KeyError:
                owner = str(st.st_uid)
        except OSError:
            pass

        bundle_id = None
        short_version = None
        bundle_version = None
        plist_candidates = [p / "Contents/Info.plist"]
        if not plist_candidates[0].is_file() and p.is_dir() and not is_symlink:
            plist_candidates.extend(sorted(Path(x) for x in glob.glob(str(p / "*.app/Contents/Info.plist"))))
        for pl in plist_candidates:
            if pl.is_file():
                try:
                    with pl.open("rb") as fh:
                        info = plistlib.load(fh)
                    bundle_id = info.get("CFBundleIdentifier")
                    short_version = info.get("CFBundleShortVersionString")
                    bundle_version = info.get("CFBundleVersion")
                    break
                except Exception:
                    pass

        # Running check via exact app folder path in process command line
        resolved_name = p.resolve().name if is_symlink else p.name
        is_running = any(
            (f"/{p.name}/" in pr["comm"]) or (f"/{resolved_name}/" in pr["comm"])
            for pr in procs
        )

        raw_stem = p.stem if p.suffix == ".app" else p.name
        stem_norm = re.sub(r"[^a-z0-9]", "", raw_stem.lower())
        bid_low = bundle_id.lower() if isinstance(bundle_id, str) else ""

        best_ts = 0.0
        best_src = ""
        if is_running:
            best_ts = now_ts
            best_src = "running"
        else:
            if p_str in mdls_map and mdls_map[p_str] > best_ts:
                best_ts = mdls_map[p_str]
                best_src = "mdls"
            for src, low, norm, mtime in user_state:
                base = re.sub(r"\.(plist|savedstate)$", "", low)
                # Ignore background updaters and widget/sync extensions so they do not mask idle parent apps
                if base != bid_low and any(
                    tok in base
                    for tok in (
                        "widgetextension",
                        "calendarwidget",
                        "standaloneupdater",
                        ".updater",
                        "findersync",
                        "fileprovider",
                        "shareextension",
                        ".intents",
                        ".helper",
                    )
                ):
                    continue
                bid_match = bool(
                    bid_low
                    and len(bid_low) >= 4
                    and (
                        base == bid_low
                        or base.startswith(bid_low + ".")
                        or ("." + bid_low) in base
                    )
                )
                stem_match = bool(
                    len(stem_norm) >= 4
                    and stem_norm not in GENERIC_APP_STEMS
                    and (norm == stem_norm or stem_norm in re.split(r"[^a-z0-9]+", base))
                )
                if (bid_match or stem_match) and mtime > best_ts:
                    best_ts = mtime
                    best_src = src

        if best_ts <= 0.0:
            best_ts = bundle_mtime or now_ts
            best_src = "bundle_only"

        days_since = max(0, int((now_ts - best_ts) // 86400))
        last_utc = dt.datetime.fromtimestamp(best_ts, tz=dt.timezone.utc).strftime("%Y-%m-%d")

        # Match Homebrew cask cleanly via artifact receipt first, then normalized token
        cask_name = cask_artifact_map.get(p.name.lower())
        if not cask_name and stem_norm:
            for c in casks:
                if re.sub(r"[^a-z0-9]", "", c.lower()) == stem_norm:
                    cask_name = c
                    break

        matched_exts = [
            ext
            for ext in sys_exts
            if (
                bid_low
                and (
                    ext["bundle_id"].lower().startswith(bid_low)
                    or ext["bundle_id"].lower().startswith(bid_low.rsplit(".", 1)[0] + ".")
                )
            )
            and "activated" in ext["state"].lower()
        ]

        size_kb = size_kb_map.get(p_str, 0)
        all_apps.append(
            {
                "name": p.name,
                "path": p_str,
                "size_kb": size_kb,
                "size_mb": round(size_kb / 1024.0, 2),
                "owner": owner,
                "needs_admin_to_remove": owner == "root",
                "is_symlink": is_symlink,
                "bundle_id": bundle_id,
                "short_version": short_version,
                "bundle_version": bundle_version,
                "is_running": is_running,
                "days_since_activity": days_since,
                "last_activity_date": last_utc,
                "last_activity_source": best_src,
                "brew_cask": cask_name,
                "active_system_extensions": matched_exts,
            }
        )

    unused_12m_plus = sorted(
        [a for a in all_apps if a["days_since_activity"] >= 365],
        key=lambda a: a["size_kb"],
        reverse=True,
    )
    unused_6_to_12m = sorted(
        [a for a in all_apps if 180 <= a["days_since_activity"] < 365],
        key=lambda a: a["size_kb"],
        reverse=True,
    )
    watchlist_3_to_6m = sorted(
        [a for a in all_apps if 90 <= a["days_since_activity"] < 180 and a["size_mb"] >= 100.0],
        key=lambda a: a["size_kb"],
        reverse=True,
    )
    top_20_largest = sorted(all_apps, key=lambda a: a["size_kb"], reverse=True)[:20]

    total_kb = sum(a["size_kb"] for a in all_apps)
    b12_kb = sum(a["size_kb"] for a in unused_12m_plus)
    b6_kb = sum(a["size_kb"] for a in unused_6_to_12m)
    b3_kb = sum(a["size_kb"] for a in watchlist_3_to_6m)

    return {
        "total_count": len(all_apps),
        "total_size_gb": round(total_kb / (1024 * 1024), 2),
        "mdls_populated_count": mdls_populated_count,
        "buckets_summary": {
            "unused_12m_plus": {"count": len(unused_12m_plus), "size_gb": round(b12_kb / (1024 * 1024), 2)},
            "unused_6_to_12m": {"count": len(unused_6_to_12m), "size_gb": round(b6_kb / (1024 * 1024), 2)},
            "watchlist_3_to_6m_ge_100mb": {"count": len(watchlist_3_to_6m), "size_gb": round(b3_kb / (1024 * 1024), 2)},
        },
        "unused_12m_plus": unused_12m_plus,
        "unused_6_to_12m": unused_6_to_12m,
        "watchlist_3_to_6m": watchlist_3_to_6m,
        "top_20_largest": top_20_largest,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Read-only macOS diagnostic & baseline benchmark collector")
    parser.add_argument("--json-out", type=Path, help="Optional path to write full JSON snapshot")
    parser.add_argument(
        "--skip-network-quality",
        action="store_true",
        help="Skip active networkQuality throughput/bufferbloat test",
    )
    parser.add_argument(
        "--skip-app-audit",
        action="store_true",
        help="Skip installed application usage scan across /Applications and ~/Applications",
    )
    args = parser.parse_args()

    limitations: list[str] = []
    t0 = time.monotonic()

    sp = collect_system_profiler_bulk(limitations)
    procs = parse_ps_processes()

    report = {
        "collected_at_utc": dt.datetime.now(tz=dt.timezone.utc).isoformat(),
        "mode": "read_only",
        "limitations": limitations,
        "hardware_system": collect_hardware_system(sp, procs, limitations),
        "network": collect_network(run_nq=not args.skip_network_quality, limitations=limitations),
        "browsers": collect_browsers(procs, limitations),
        "input_responsiveness": collect_input_responsiveness(sp, procs, limitations),
        "startup_background": collect_startup_background(limitations),
        "storage_memory": collect_storage_memory(limitations),
        "installed_apps": None if args.skip_app_audit else collect_installed_apps(procs, limitations),
        "collection_duration_s": round(time.monotonic() - t0, 2),
    }

    if args.json_out:
        args.json_out.parent.mkdir(parents=True, exist_ok=True)
        args.json_out.write_text(json.dumps(report, indent=2), encoding="utf-8")

    # Concise stdout summary
    hw = report["hardware_system"]
    net = report["network"]
    br = report["browsers"]
    sm = report["storage_memory"]
    st = report["startup_background"]
    ia = report.get("installed_apps") or {}
    bs = ia.get("buckets_summary") or {}
    u12 = bs.get("unused_12m_plus") or {}
    u6 = bs.get("unused_6_to_12m") or {}
    nq = net.get("network_quality") or {}

    summary = {
        "collected_at_utc": report["collected_at_utc"],
        "duration_s": report["collection_duration_s"],
        "mac": f"{hw['hardware'].get('machine_model')} / {hw['hardware'].get('chip_type')} / {hw['hardware'].get('memory_gb')} GB",
        "os": f"{hw['os'].get('ProductName')} {hw['os'].get('ProductVersion')} ({hw['os'].get('BuildVersion')})",
        "memory_free_pct": sm["memory"]["free_percentage"],
        "swap": sm["memory"]["swapusage"],
        "ssd_smart": hw["storage_health"]["disk0_smart_status"],
        "disk_avail_gb": next((fs["avail_gb"] for fs in sm["filesystems"] if fs["mount"] == "/System/Volumes/Data"), None),
        "network_iface": net["default_interface"],
        "wifi_rate_mcs": f"{(net.get('wifi') or {}).get('tx_rate')} Mbps / MCS {(net.get('wifi') or {}).get('mcs_index')}",
        "ping_1_1_1_1_avg_ms": (net.get("ping_1_1_1_1") or {}).get("avg_ms"),
        "nq_dl_ul_mbps_rpm": f"{nq.get('dl_mbps')} / {nq.get('ul_mbps')} Mbps @ {nq.get('responsiveness_rpm')} RPM",
        "browser_total_rss_mb": br["total_browser_rss_mb"],
        "diagnostic_reports_14d": report["input_responsiveness"]["diagnostic_reports_14d"]["total"],
        "plist_items": len(st["plist_items"]),
        "installed_apps_total": ia.get("total_count"),
        "installed_apps_unused_6m_plus_count": (u12.get("count", 0) + u6.get("count", 0)) if ia else None,
        "installed_apps_unused_6m_plus_gb": round(u12.get("size_gb", 0.0) + u6.get("size_gb", 0.0), 2) if ia else None,
        "limitations_count": len(limitations),
    }
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
