"""Facade re-exporting demo seeders so callers can import from memcanvas_server.demo."""

from memcanvas_server.demo_media_app import seed_media_app_demo
from memcanvas_server.demo_scientific import seed_scientific_demo

__all__ = ["seed_media_app_demo", "seed_scientific_demo"]
