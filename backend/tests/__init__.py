"""Unit tests for animeWatcher."""

import logging

# Expected error-path tests trigger library warnings; keep test output focused
# on pass/fail summaries instead of those intentional messages.
logging.getLogger("anime_watcher.library").setLevel(logging.CRITICAL)
