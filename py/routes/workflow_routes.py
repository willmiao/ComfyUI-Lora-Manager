"""Page for managing the LoRAs of the nodes in the open ComfyUI workflow."""

import jinja2
from aiohttp import web

from ..config import config
from ..services.server_i18n import server_i18n
from ..services.settings_manager import get_settings_manager


class WorkflowRoutes:
    def __init__(self):
        self.template_env = jinja2.Environment(
            loader=jinja2.FileSystemLoader(config.templates_path), autoescape=True
        )

    async def handle_workflow_page(self, request: web.Request) -> web.Response:
        settings = get_settings_manager()
        server_i18n.set_locale(settings.get("language", "en"))
        rendered = self.template_env.get_template("workflow.html").render(
            settings=settings,
            request=request,
            t=server_i18n.get_translation,
        )
        return web.Response(text=rendered, content_type="text/html")

    def setup_routes(self, app: web.Application):
        app.router.add_get("/workflow", self.handle_workflow_page)
