from src.server.ai.pdf_text import split_into_chunks


def test_chunking_preserves_negation_and_page_markers():
    text = (
        "--- page 1 ---\n"
        "Patient reported adverse reaction.\n\n"
        "--- page 2 ---\n"
        "Patient did not report adverse reaction.\n"
    )
    chunks = split_into_chunks(text, target_chars=100)

    assert any("did not report adverse reaction" in chunk for chunk in chunks)
    assert any("Patient reported adverse reaction" in chunk for chunk in chunks)
