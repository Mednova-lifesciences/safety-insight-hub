"""Bounded HTTP article retrieval with DNS pinning and per-hop validation."""
from __future__ import annotations

import asyncio
import ipaddress
import socket
from urllib.parse import urljoin
import httpx

MAX_ARTICLE_BYTES = 2_000_000
MAX_REDIRECTS = 5
REDIRECTS = {301, 302, 303, 307, 308}


class UnsafeArticleURL(ValueError):
    pass


def resolve_public_destination(raw_url: str) -> tuple[httpx.URL, str, str]:
    try:
        url = httpx.URL(raw_url)
        host = url.host
        if url.scheme not in {"http", "https"} or not host or url.username or url.password:
            raise UnsafeArticleURL("Use a public HTTP or HTTPS article URL without credentials.")
        expected_port = 443 if url.scheme == "https" else 80
        if (url.port is not None and url.port != expected_port) or "%" in host:
            raise UnsafeArticleURL("The URL must use a standard public web port.")
        addresses = {item[4][0] for item in socket.getaddrinfo(host, expected_port, type=socket.SOCK_STREAM)}
        if not addresses:
            raise UnsafeArticleURL("The hostname could not be resolved.")
        parsed = [ipaddress.ip_address(address) for address in addresses]
        if any(not ip.is_global or ip.is_multicast or ip.is_reserved for ip in parsed):
            raise UnsafeArticleURL("Private, local and nonpublic network addresses are not allowed.")
        chosen = str(sorted(parsed, key=lambda ip: (ip.version != 4, str(ip)))[0])
        return url, host, chosen
    except (socket.gaierror, httpx.InvalidURL, UnicodeError) as exc:
        raise UnsafeArticleURL("The hostname or URL is invalid.") from exc


async def fetch_public_html(raw_url: str, *, timeout: httpx.Timeout, transport=None) -> tuple[str, str]:
    current = raw_url
    for hop in range(MAX_REDIRECTS + 1):
        url, host, address = await asyncio.to_thread(resolve_public_destination, current)
        pinned = url.copy_with(host=address)
        # A new connection per hop prevents TLS/Host reuse between unrelated
        # hostnames sharing an address. DNS is never consulted again for the
        # validated destination; TLS still verifies the original hostname.
        host_header = f"[{host}]" if ":" in host else host
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=False, trust_env=False, transport=transport) as client:
            async with client.stream(
                "GET", pinned,
                headers={"Host": host_header, "User-Agent": "SafetyCore/1.0 evidence reader", "Connection": "close"},
                extensions={"sni_hostname": host},
            ) as response:
                if response.status_code in REDIRECTS:
                    location = response.headers.get("location")
                    if not location or hop == MAX_REDIRECTS:
                        raise UnsafeArticleURL("Invalid or excessive article redirects.")
                    next_url = urljoin(str(url), location)
                    if url.scheme == "https" and httpx.URL(next_url).scheme != "https":
                        raise UnsafeArticleURL("Insecure redirect from an HTTPS article.")
                    current = next_url
                    continue
                response.raise_for_status()
                content_type = response.headers.get("content-type", "")
                if "text/html" not in content_type.lower():
                    raise UnsafeArticleURL("The URL did not return an HTML article page.")
                chunks = bytearray()
                async for chunk in response.aiter_bytes(chunk_size=65536):
                    chunks.extend(chunk)
                    if len(chunks) > MAX_ARTICLE_BYTES:
                        raise UnsafeArticleURL("The article exceeds the retrieval size limit.")
                return str(url), bytes(chunks).decode(response.encoding or "utf-8", errors="replace")
    raise UnsafeArticleURL("Excessive redirects.")
