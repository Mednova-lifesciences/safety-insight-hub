"""Conservative UTF-8 byte bounds keep each input below embedding token limits.
Source: https://developers.openai.com/api/reference/resources/embeddings/methods/create
A 6,000-byte input is at most 6,000 byte-BPE tokens; preserve original extraction separately.
"""
import re
from .pdf_text import split_into_chunks


def embedding_chunks(text: str, max_bytes: int = 6000) -> list[dict]:
    if max_bytes < 128: raise ValueError("Chunk budget is too small")
    canonical = text.replace("\\n", "\n")
    result = []
    for piece in split_into_chunks(canonical, target_chars=5000):
        remaining = piece
        page = None
        while remaining:
            prefix = f"--- page {page} ---\n[continued]\n" if page is not None else ""
            budget = max_bytes - len(prefix.encode("utf-8"))
            head = remaining.encode("utf-8")[:budget].decode("utf-8", errors="ignore")
            if len(head) < len(remaining):
                sentences = list(re.finditer(r"[.!?]\s+|[\u3002\uff01\uff1f]", head))
                boundary = max(head.rfind("\n") + 1, sentences[-1].end() if sentences else 0)
                if boundary < len(head) // 2: boundary = head.rfind(" ") + 1
                if boundary >= len(head) // 2: head = head[:boundary]
            if not head: raise ValueError("Unable to split source text safely")
            content = prefix + head
            if content.strip(): result.append({"sequence": len(result), "content": content})
            markers = re.findall(r"--- page (\d+) ---", content)
            if markers: page = int(markers[-1])
            remaining = remaining[len(head):]
    return result
