import pytest

from hoarding.models import Certificate, Measured, Observation


@pytest.fixture
def oversized():
    """The demo board: certified at 12 x 6 m, built at 15 x 9 m."""
    return Observation(
        width_m=Measured(value=15, sigma=0.4),
        height_m=Measured(value=9, sigma=0.3),
        clear_m=Measured(value=3, sigma=0.2),
        road_width_m=32,
        certificate=Certificate(width_m=12, height_m=6, clear_m=3, design_wind_kmh=180),
    )


@pytest.fixture(autouse=True)
def no_past_weather(monkeypatch):
    """Tests never ask the internet about old storms."""
    monkeypatch.setattr("hoarding.api.strongest_gust", lambda *a: None)
