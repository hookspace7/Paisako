from app.errors import broker_error, error_body


def test_broker_errors_are_actionable_and_do_not_expose_raw_failures():
    status, message, code, action = broker_error(RuntimeError("request timed out at api.india.delta.exchange"))
    assert status == 503
    assert code == "BROKER_UNAVAILABLE"
    assert action == "RETRY"
    assert "temporarily unavailable" in message
    assert "api.india" not in message

    status, message, code, action = broker_error(RuntimeError("invalid_api_key"))
    assert status == 401
    assert code == "BROKER_AUTH_FAILED"
    assert action == "RECONNECT_BROKER"
    assert "Reconnect" in message


def test_public_error_body_keeps_compatibility_and_reference():
    payload = error_body(
        "Connect a broker account before syncing.",
        status_code=409,
        reference="abc123",
        code="BROKER_REQUIRED",
        action="CONNECT_BROKER",
    )
    assert payload["detail"] == payload["error"]["message"]
    assert payload["error"] == {
        "code": "BROKER_REQUIRED",
        "message": "Connect a broker account before syncing.",
        "reference": "abc123",
        "action": "CONNECT_BROKER",
    }
