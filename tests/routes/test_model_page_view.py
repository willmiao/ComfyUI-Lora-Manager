from __future__ import annotations

import logging
from pathlib import Path
from types import SimpleNamespace

import jinja2

from py.routes.handlers.model_handlers import ModelPageView


class DummySettings:
    def get(self, key, default=None):
        return default


class DummyI18n:
    def __init__(self):
        self.locale = None

    def set_locale(self, locale):
        self.locale = locale

    def get_translation(self, key, default=None, **_kwargs):
        return default or key

    def create_template_filter(self):
        return lambda key, *_args, **_kwargs: key


class DummyScanner:
    def __init__(self):
        self._cache = SimpleNamespace()

    async def get_cached_data(self, *_args, **_kwargs):
        return SimpleNamespace(folders=[])


class DummyService:
    def __init__(self):
        self.scanner = DummyScanner()


async def test_model_page_view_reads_version_per_request():
    template_env = jinja2.Environment(
        loader=jinja2.DictLoader({"dummy.html": "{{ version }}"}),
        autoescape=True,
    )
    view = ModelPageView(
        template_env=template_env,
        template_name="dummy.html",
        service=DummyService(),
        settings_service=DummySettings(),  # pyright: ignore[reportArgumentType]
        server_i18n=DummyI18n(),
        logger=logging.getLogger("test_model_page_view"),
    )

    view._get_app_version = lambda: "1.0.2-old"
    first = await view.handle(SimpleNamespace(path="/loras"))  # pyright: ignore[reportArgumentType]

    view._get_app_version = lambda: "1.0.2-new"
    second = await view.handle(SimpleNamespace(path="/loras"))  # pyright: ignore[reportArgumentType]

    assert first.text == "1.0.2-old"
    assert second.text == "1.0.2-new"


class FailingCacheScanner(DummyScanner):
    async def get_cached_data(self, *_args, **_kwargs):
        raise RuntimeError("corrupt snapshot")


async def test_model_page_view_surfaces_cache_load_error():
    """A cache read failure renders the init view's error state, not a spinner."""
    template_env = jinja2.Environment(
        loader=jinja2.DictLoader(
            {"dummy.html": "{{ is_initializing }}|{{ init_error | default('') }}"}
        ),
        autoescape=True,
    )
    service = DummyService()
    service.scanner = FailingCacheScanner()
    view = ModelPageView(
        template_env=template_env,
        template_name="dummy.html",
        service=service,
        settings_service=DummySettings(),  # pyright: ignore[reportArgumentType]
        server_i18n=DummyI18n(),
        logger=logging.getLogger("test_model_page_view"),
    )

    response = await view.handle(SimpleNamespace(path="/loras"))  # pyright: ignore[reportArgumentType]

    assert response.text == "True|corrupt snapshot"


def _make_template_environment():
    templates_dir = Path(__file__).resolve().parents[2] / "templates"
    environment = jinja2.Environment(
        loader=jinja2.FileSystemLoader(templates_dir),
        autoescape=True,
    )
    environment.globals["t"] = lambda key, default=None, **_kwargs: default or key
    return environment


def test_model_controls_include_custom_tag_order_but_recipes_do_not():
    environment = _make_template_environment()
    template = environment.get_template("components/controls.html")

    model_controls = template.render(page_id="loras")
    recipe_controls = template.render(page_id="recipes")

    assert 'value="tag_order:asc"' in model_controls
    assert 'value="tag_order:desc"' in model_controls
    assert 'value="tag_order:asc"' not in recipe_controls
    assert 'value="tag_order:desc"' not in recipe_controls


def test_interface_settings_include_custom_tag_order_input_with_one_help_text():
    environment = _make_template_environment()
    rendered = environment.get_template(
        "components/modals/settings/interface.html"
    ).render()
    organization = environment.get_template(
        "components/modals/settings/organization.html"
    ).render()

    assert 'id="tagSortOrderInput"' in rendered
    assert 'id="tagSortOrderInput"' not in organization
    assert "saveInputSetting('tagSortOrderInput', 'tag_sort_order')" in rendered
    assert rendered.count("settings.tagSortOrder.description") == 1
    assert rendered.index("settings.sections.layoutSettings") < rendered.index(
        "settings.sections.sorting"
    ) < rendered.index("settings.sections.licenseIcons")
