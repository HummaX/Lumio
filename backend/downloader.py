"""SSRF-safe external URL validation and media extension inference."""

import ipaddress
from pathlib import Path
import socket
from typing import Optional
from urllib.parse import unquote, urlparse

BLOCKED_IP_NETWORKS = [
    # IPv4 loopback, private, carrier-grade, and reserved ranges
    ipaddress.ip_network("0.0.0.0/8"),
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("100.64.0.0/10"),
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("169.254.0.0/16"),
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.0.0.0/24"),
    ipaddress.ip_network("192.0.2.0/24"),
    ipaddress.ip_network("192.168.0.0/16"),
    ipaddress.ip_network("198.18.0.0/15"),
    ipaddress.ip_network("198.51.100.0/24"),
    ipaddress.ip_network("203.0.113.0/24"),
    ipaddress.ip_network("224.0.0.0/4"),
    ipaddress.ip_network("240.0.0.0/4"),
    ipaddress.ip_network("255.255.255.255/32"),
    # IPv6 loopback, unspecified, unique local (fc00::/7), link-local (fe80::/10), multicast, docs
    ipaddress.ip_network("::1/128"),
    ipaddress.ip_network("::/128"),
    ipaddress.ip_network("fc00::/7"),
    ipaddress.ip_network("fe80::/10"),
    ipaddress.ip_network("ff00::/8"),
    ipaddress.ip_network("2001:db8::/32"),
]

DIRECT_MEDIA_EXTS = (".mp4", ".mkv", ".webm", ".mov", ".avi", ".m4v", ".ts", ".flv")


def is_ip_restricted(ip_obj: ipaddress._BaseAddress) -> bool:
    """Checks if an IP address falls into private, loopback, link-local, multicast or reserved ranges."""
    if (
        ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_link_local
        or ip_obj.is_multicast
        or ip_obj.is_reserved
        or ip_obj.is_unspecified
    ):
        return True
    if isinstance(ip_obj, ipaddress.IPv6Address):
        if ip_obj.ipv4_mapped and is_ip_restricted(ip_obj.ipv4_mapped):
            return True
        if ip_obj.sixtofour and is_ip_restricted(ip_obj.sixtofour):
            return True
        if ip_obj.teredo:
            server, client = ip_obj.teredo
            if is_ip_restricted(server) or is_ip_restricted(client):
                return True
    for net in BLOCKED_IP_NETWORKS:
        if ip_obj in net:
            return True
    return False


def validate_external_url(url: str) -> str:
    """SSRF, IPv6, and DNS rebinding protection for outbound HTTP/HTTPS URLs."""
    url = (url or "").strip()
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("Invalid protocol: Only HTTP and HTTPS URLs are permitted.")

    hostname = parsed.hostname
    if not hostname:
        raise ValueError("Invalid URL: Missing hostname.")

    hostname_clean = hostname.strip().lower().strip("[]")
    if hostname_clean in ("localhost", "127.0.0.1", "::1", "169.254.169.254", "metadata.google.internal", "instance-data"):
        raise ValueError("Access to loopback or cloud metadata services is strictly forbidden.")

    if hostname_clean.endswith(".localhost") or hostname_clean.endswith(".local") or hostname_clean.endswith(".internal"):
        raise ValueError(f"Access to internal domain {hostname} is strictly forbidden.")

    try:
        direct_ip = ipaddress.ip_address(hostname_clean)
        if is_ip_restricted(direct_ip):
            raise ValueError(f"Security Alert: Destination IP {direct_ip} is in a restricted or private network range.")
    except ValueError as ve:
        if "Security Alert" in str(ve):
            raise

    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    try:
        addr_info = socket.getaddrinfo(hostname_clean, port, proto=socket.IPPROTO_TCP)
    except socket.gaierror:
        raise ValueError(f"Could not resolve hostname: {hostname}")

    if not addr_info:
        raise ValueError(f"No address records found for hostname: {hostname}")

    for _, _, _, _, sockaddr in addr_info:
        raw_ip = sockaddr[0]
        if "%" in raw_ip:
            raw_ip = raw_ip.split("%")[0]
        ip = ipaddress.ip_address(raw_ip)
        if is_ip_restricted(ip):
            raise ValueError(f"Security Alert: Destination IP {ip} is in a restricted or private network range.")

    return url.strip()


def is_direct_media_url(url: str) -> bool:
    """Detects if a URL directly points to a media file container based on path or query parameters."""
    parsed = urlparse(url)
    path = parsed.path.lower()
    for ext in DIRECT_MEDIA_EXTS:
        if path.endswith(ext) or f"{ext}?" in url.lower() or f"{ext}&" in url.lower():
            return True
    return False


def get_media_extension(url: str, content_type: Optional[str] = None) -> str:
    """Extracts or infers the video container extension (.mkv, .mp4, etc.) from URL or HTTP Content-Type."""
    parsed = urlparse(url)
    raw_path = unquote(parsed.path)
    suffix = Path(raw_path).suffix.lower()
    if suffix in DIRECT_MEDIA_EXTS:
        return suffix
    if content_type:
        ct = content_type.lower()
        if "matroska" in ct or "mkv" in ct:
            return ".mkv"
        if "mp4" in ct:
            return ".mp4"
        if "webm" in ct:
            return ".webm"
        if "quicktime" in ct or "mov" in ct:
            return ".mov"
        if "x-msvideo" in ct or "avi" in ct:
            return ".avi"
    return ".mp4"
