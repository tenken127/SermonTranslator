"""Playwright + pytest end-to-end regression tests using offline prescripted sermon data.

Install once:
  pip install -r tests/requirements.txt
  playwright install chromium

Run:
  pytest tests/test_sermon_e2e.py -v
"""

import json
import os
import sys
import threading
from pathlib import Path

import pytest

TESTS_DIR = Path(__file__).resolve().parent
if str(TESTS_DIR) not in sys.path:
    sys.path.insert(0, str(TESTS_DIR))

import mock_server  # noqa: E402
import sermon_dialogue  # noqa: E402

playwright_sync = pytest.importorskip("playwright.sync_api")


@pytest.fixture(scope="module")
def local_app_url():
    os.environ["MOCK_SERVER_QUIET"] = "1"
    server = mock_server.create_server("127.0.0.1", 0)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield "http://127.0.0.1:{}/?mock=1".format(port)
    server.shutdown()
    server.server_close()


def test_prescripted_sermon_e2e_flow(local_app_url):
    with playwright_sync.sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page()
        page.goto(local_app_url, wait_until="networkidle")

        # 1. Verify Audience View audio defaults to OFF
        mute_btn = page.locator("#btn-audience-mute")
        assert mute_btn.get_attribute("aria-pressed") == "true"
        assert "OFF" in mute_btn.inner_text()

        # 2. Verify male & female voice personas exist
        persona_values = page.locator("#tts-voice-persona option").evaluate_all(
            "els => els.map(e => e.value)"
        )
        for voice in ("Charon", "Orus", "Alnilam", "Kore"):
            assert voice in persona_values

        # 3. Fill Pastor View Sermon Prompting context & trigger prescripted lines
        page.fill("#sermon-topic-input", sermon_dialogue.SERMON_METADATA["title"])
        page.fill("#sermon-terms-input", sermon_dialogue.SERMON_METADATA["key_terms"])
        page.fill("#sermon-context-input", sermon_dialogue.SERMON_METADATA["context"])

        first_seg = sermon_dialogue.SERMON_SCRIPT[2]  # Psalm 23:1
        page.evaluate("(txt) => processSpokenText(txt)", first_seg["source_text"])

        page.wait_for_function(
            "(expected) => document.querySelector('#speaker-stream-box').innerText.includes(expected)",
            arg=first_seg["translations"]["en"],
        )
        assert first_seg["translations"]["en"] in page.locator("#listener-stream-box").inner_text()

        # 4. Navigate Pastor -> Audience -> Admin -> Pastor and verify translation continues
        page.click("#tab-listener")
        assert "active" in (page.locator("#view-listener").get_attribute("class") or "")

        # Toggle Audience Audio ON & adjust volume
        mute_btn.click()
        assert mute_btn.get_attribute("aria-pressed") == "false"
        page.locator("#audience-volume-slider").fill("65")
        page.locator("#audience-volume-slider").dispatch_event("input")
        assert page.locator("#audience-volume-label").inner_text() == "65%"

        page.click("#tab-admin")
        assert "active" in (page.locator("#view-admin").get_attribute("class") or "")

        # Trigger another prescripted line after navigation
        second_seg = sermon_dialogue.SERMON_SCRIPT[3]
        page.evaluate("(txt) => processSpokenText(txt)", second_seg["source_text"])
        page.wait_for_function(
            "(expected) => document.querySelector('#listener-stream-box').innerText.includes(expected)",
            arg=second_seg["translations"]["en"],
        )

        browser.close()


def test_multi_audience_member_pages(local_app_url):
    with playwright_sync.sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page()
        page.goto(local_app_url, wait_until="networkidle")
        page.click("#tab-listener")

        # Base Audience cannot be closed
        assert page.locator("#audience-tab-base .audience-tab-close").count() == 0

        # Add 5 extra Audience Member windows chronologically
        add_btn = page.locator("#btn-add-audience-member")
        for idx in range(1, 6):
            add_btn.click()
            assert "Audience Member {}".format(idx) in page.locator("#audience-tab-member-{}".format(idx)).inner_text()

        assert add_btn.is_disabled()

        # Close Audience Member 2 and launch a 6th chronologically
        page.click("#audience-tab-member-2 .audience-tab-close")
        assert page.locator("#audience-tab-member-2").count() == 0
        assert not add_btn.is_disabled()

        add_btn.click()
        assert "Audience Member 6" in page.locator("#audience-tab-member-6").inner_text()
        assert add_btn.is_disabled()

        # Customize Audience Member 1 (Portuguese, Orus, font size, audio ON)
        page.click("#audience-tab-member-1")
        page.select_option("#listener-language-select-member-1", "pt")
        page.select_option("#tts-voice-persona-member-1", "Orus")
        page.click("#btn-audience-mute-member-1")
        assert page.locator("#btn-audience-mute-member-1").get_attribute("aria-pressed") == "false"

        # Trigger Spanish sermon line in Pastor View; all open audience pages update simultaneously
        seg = sermon_dialogue.SERMON_SCRIPT[2]
        page.evaluate("(txt) => processSpokenText(txt)", seg["source_text"])
        page.wait_for_function(
            "(expected) => document.querySelector('#listener-stream-box-member-1').innerText.includes(expected)",
            arg=seg["translations"]["pt"],
        )
        assert seg["translations"]["en"] in page.locator("#listener-stream-box").inner_text()
        assert seg["translations"]["en"] in page.locator("#listener-stream-box-member-6").inner_text()

        browser.close()
