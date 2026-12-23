"""Derive document citations from saved evidence without regenerating content."""
import re


def unpack_fields(payload: dict) -> dict:
    fields = payload.get("extracted_fields", payload)
    if not isinstance(fields, dict):
        raise ValueError("Document extracted_fields must be an object")
    return {key: value for key, value in fields.items() if key != "conflicts"}


def field_evidence(field, text: str) -> dict:
    source = str(field.get("source") or "") if isinstance(field, dict) else ""
    value = field.get("value", field) if isinstance(field, dict) else field
    canonical = text.replace("\\n", "\n")
    pages = list(re.finditer(r"--- page (\d+) ---", canonical))
    requested = re.search(r"\bpage\s+(\d+)\b", source, re.I)
    page_number = int(requested.group(1)) if requested else None
    valid_pages = {int(match.group(1)) for match in pages}
    if page_number not in valid_pages:
        page_number = None
    evidence_text = canonical
    if page_number is not None:
        index = next(i for i, match in enumerate(pages) if int(match.group(1)) == page_number)
        evidence_text = canonical[pages[index].end():pages[index + 1].start() if index + 1 < len(pages) else len(canonical)]
    candidates = []
    def collect(item):
        if isinstance(item, dict):
            for key, entry in item.items():
                if key in ("source_text", "original_text") and isinstance(entry, str):
                    candidates.append(entry)
                elif isinstance(entry, (dict, list)):
                    collect(entry)
        elif isinstance(item, list):
            for entry in item:
                collect(entry)
    collect(field)
    if isinstance(value, str) and value.strip():
        candidates.append(value)
    candidates += re.findall(r'"([^"\n]+)"', source)
    excerpts = []
    for candidate in candidates:
        position = evidence_text.casefold().find(candidate.casefold())
        if position >= 0:
            excerpt = evidence_text[position:position + len(candidate)]
            if excerpt not in excerpts:
                excerpts.append(excerpt)
    original_text = "\n".join(excerpts) or None
    section = source or None
    if not section and excerpts:
        offset = canonical.casefold().find(excerpts[0].casefold())
        section = "Paragraph " + str(len(re.split(r"\n\s*\n", canonical[:offset])) )
    return {"normalized_value": value, "original_text": original_text,
            "page_number": page_number, "section_reference": section,
            "data": {"source_field": field}}
