import pytest


@pytest.mark.parametrize(
    "origin",
    [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "https://bugget-tracker.vercel.app",
        "https://budget-tracker.vercel.app",
    ],
)
def test_cors_preflight_allows_configured_frontends(client, origin):
    response = client.options(
        "/api/auth/login",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == origin
    assert response.headers["access-control-allow-credentials"] == "true"


def test_cors_preflight_rejects_unconfigured_origin(client):
    response = client.options(
        "/api/auth/login",
        headers={
            "Origin": "https://example.invalid",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )

    assert response.status_code == 400
    assert "access-control-allow-origin" not in response.headers


PRODUCTION_ORIGINS = ['https://budget-tracker.vercel.app', 'https://bugget-tracker.vercel.app']


@pytest.mark.parametrize('origin', PRODUCTION_ORIGINS)
@pytest.mark.parametrize('requested_headers', ['content-type', 'authorization,content-type', 'Authorization, Content-Type'])
def test_provider_preflight_matches_frontend_headers_and_does_not_enter_oauth_route(client, monkeypatch, origin, requested_headers):
    def should_not_run(*args):
        raise AssertionError('CORS preflight must not run the provider endpoint or OAuth validation')
    monkeypatch.setattr('routers.oauth_router.provider_config', should_not_run)
    monkeypatch.setattr('routers.oauth_router.frontend_origin', should_not_run)
    response = client.options('/api/auth/oauth/providers', headers={
        'Origin': origin, 'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': requested_headers})
    assert response.status_code == 200
    assert response.headers['access-control-allow-origin'] == origin
    assert response.headers['access-control-allow-credentials'] == 'true'
    assert 'GET' in response.headers['access-control-allow-methods']
    assert 'origin' in response.headers['vary'].lower()


@pytest.mark.parametrize('origin', PRODUCTION_ORIGINS)
def test_provider_get_allows_production_origins_without_auth_or_cookie(client, origin):
    response = client.get('/api/auth/oauth/providers', headers={'Origin': origin})
    assert response.status_code == 200
    assert response.headers['access-control-allow-origin'] == origin
    assert response.headers['access-control-allow-credentials'] == 'true'
    assert 'google' in response.json()


def test_cors_does_not_allow_arbitrary_origins_headers_or_methods(client):
    base = {'Origin': PRODUCTION_ORIGINS[0], 'Access-Control-Request-Method': 'GET',
            'Access-Control-Request-Headers': 'authorization,content-type'}
    for changes in [{'Origin': 'https://attacker.example'},
                    {'Access-Control-Request-Headers': 'x-unapproved-header'},
                    {'Access-Control-Request-Method': 'TRACE'}]:
        response = client.options('/api/auth/oauth/providers', headers={**base, **changes})
        assert response.status_code == 400
        if 'Origin' in changes:
            assert 'access-control-allow-origin' not in response.headers


def test_csv_parsing_normalizes_origins_and_preserves_explicit_allowlist(client, monkeypatch):
    import config
    monkeypatch.setenv('CORS_ORIGINS', ' https://budget-tracker.vercel.app/ , https://bugget-tracker.vercel.app/ , https://other-legitimate.example/ ')
    config.get_settings.cache_clear()
    assert config.get_settings().cors_origins == (
        'https://budget-tracker.vercel.app', 'https://bugget-tracker.vercel.app', 'https://other-legitimate.example')
    monkeypatch.setenv('CORS_ORIGINS', 'https://other-legitimate.example')
    config.get_settings.cache_clear()
    assert config.get_settings().cors_origins == ('https://other-legitimate.example',)


@pytest.mark.parametrize('origin', PRODUCTION_ORIGINS)
def test_unhandled_provider_error_retains_cors_headers(client, monkeypatch, origin):
    def unavailable(*args):
        raise RuntimeError('Simulated internal provider error')
    monkeypatch.setattr('routers.oauth_router.provider_config', unavailable)
    from fastapi.testclient import TestClient
    with TestClient(client.app, raise_server_exceptions=False) as error_client:
        response = error_client.get('/api/auth/oauth/providers', headers={'Origin': origin})
    assert response.status_code == 500
    assert response.json() == {'message': 'Internal server error'}
    assert response.headers['access-control-allow-origin'] == origin
    assert response.headers['access-control-allow-credentials'] == 'true'
