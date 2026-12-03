import asyncio
import io
import unittest
from pathlib import Path
from unittest.mock import patch
from fastapi import HTTPException, UploadFile
from server.routes import ai_psur


class PdfUploadTests(unittest.IsolatedAsyncioTestCase):
    async def test_concurrent_real_documents(self):
        raw = Path("sample-psur-complete.pdf").read_bytes()
        async def parse():
            return await ai_psur._read_pdf(UploadFile(io.BytesIO(raw), size=len(raw)))
        first, second = await asyncio.gather(parse(), parse())
        self.assertEqual(first, second)
        self.assertTrue(first[0].strip())
        self.assertGreater(first[1], 0)

    async def test_size_limit_with_and_without_declared_size(self):
        with patch.object(ai_psur, "MAX_PDF_BYTES", 10):
            for size in (None, 11):
                with self.assertRaises(HTTPException) as result:
                    await ai_psur._read_pdf(UploadFile(io.BytesIO(b"x" * 11), size=size))
                self.assertEqual(result.exception.status_code, 413)
