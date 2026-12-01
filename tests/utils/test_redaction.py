from py.utils.redaction import redact_sensitive_text


def test_redacts_url_credentials_and_proxy_authorization():
    text = (
        "download failed: http://user:FAKE-PROXY-PW@127.0.0.1:8080 "
        "Proxy-Authorization: Basic dXNlcjpwYXNz"
    )
    redacted = redact_sensitive_text(text)

    assert "FAKE-PROXY-PW" not in redacted
    assert "dXNlcjpwYXNz" not in redacted
    assert "http://***@127.0.0.1:8080" in redacted
    assert "Proxy-Authorization: ***" in redacted


def test_leaves_public_urls_unchanged():
    text = "https://example.com/image.png?a=1"
    assert redact_sensitive_text(text) == text
