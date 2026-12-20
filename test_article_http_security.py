import asyncio
import unittest
from unittest.mock import patch
import httpx
from src.server.public_article_http import fetch_public_html, resolve_public_destination, UnsafeArticleURL


def dns(host, port, **kwargs):
    address = "127.0.0.1" if host == "private.example" else "93.184.216.34"
    return [(2, 1, 6, "", (address, port))]


class ArticleSecurityTests(unittest.TestCase):
    def test_private_and_nonstandard_destinations(self):
        with patch("src.server.public_article_http.socket.getaddrinfo", side_effect=dns):
            for url in ("http://private.example", "http://public.example:8080", "https://user:pass@public.example"):
                with self.assertRaises(UnsafeArticleURL):
                    resolve_public_destination(url)

    def test_redirect_blocked_before_private_connection(self):
        requests = []
        async def handler(request):
            requests.append(str(request.url))
            self.assertEqual(request.headers["host"], "public.example")
            self.assertEqual(request.extensions["sni_hostname"], "public.example")
            return httpx.Response(302, headers={"Location":"http://private.example/secret"})
        with patch("src.server.public_article_http.socket.getaddrinfo", side_effect=dns):
            with self.assertRaises(UnsafeArticleURL):
                asyncio.run(fetch_public_html("http://public.example", timeout=httpx.Timeout(1), transport=httpx.MockTransport(handler)))
        self.assertEqual(len(requests), 1)
        self.assertIn("93.184.216.34", requests[0])

    def test_valid_public_article(self):
        async def handler(request):
            self.assertEqual(request.url.host, "93.184.216.34")
            return httpx.Response(200, headers={"Content-Type":"text/html"}, text="<article>Article</article>")
        with patch("src.server.public_article_http.socket.getaddrinfo", side_effect=dns):
            url, html = asyncio.run(fetch_public_html("https://public.example/article", timeout=httpx.Timeout(1), transport=httpx.MockTransport(handler)))
        self.assertEqual(url, "https://public.example/article")
        self.assertIn("Article", html)


if __name__ == "__main__":
    unittest.main()
