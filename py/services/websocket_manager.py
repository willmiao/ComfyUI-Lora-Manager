import logging
from aiohttp import web
from typing import Set, Dict, Optional, Any
from uuid import uuid4
import asyncio
import time
from datetime import datetime, timedelta

logger = logging.getLogger(__name__)

class WebSocketManager:
    """Manages WebSocket connections and broadcasts"""
    
    def __init__(self):
        self._websockets: Set[web.WebSocketResponse] = set()
        self._init_websockets: Set[web.WebSocketResponse] = set()  # New set for initialization progress clients
        self._download_websockets: Dict[str, web.WebSocketResponse] = {}  # New dict for download-specific clients
        # Add progress tracking dictionary
        self._download_progress: Dict[str, Dict[str, Any]] = {}
        # Cache last initialization progress payloads
        self._last_init_progress: Dict[str, Dict[str, Any]] = {}
        # Cache latest fetch-progress task frames so reconnects/late tabs can resync active work.
        self._fetch_progress_cache: Dict[str, Dict[str, Any]] = {}
        # Add auto-organize progress tracking
        self._auto_organize_progress: Optional[Dict[str, Any]] = None
        # Add filename template progress tracking
        self._filename_template_progress: Optional[Dict[str, Any]] = None
        # Add recipe rematch progress tracking
        self._recipe_rematch_progress: Optional[Dict[str, Any]] = None
        self._auto_organize_lock = asyncio.Lock()
        
    async def handle_connection(self, request: web.Request) -> web.WebSocketResponse:
        """Handle new WebSocket connection"""
        ws = web.WebSocketResponse()
        await ws.prepare(request)
        self._websockets.add(ws)

        try:
            await self._send_cached_fetch_progress(ws)
            async for msg in ws:
                if msg.type == web.WSMsgType.ERROR:
                    logger.error(f'WebSocket error: {ws.exception()}')
        finally:
            self._websockets.discard(ws)
        return ws
    
    async def handle_init_connection(self, request: web.Request) -> web.WebSocketResponse:
        """Handle new WebSocket connection for initialization progress"""
        ws = web.WebSocketResponse()
        await ws.prepare(request)
        self._init_websockets.add(ws)

        try:
            await self._send_cached_init_progress(ws)

            async for msg in ws:
                if msg.type == web.WSMsgType.ERROR:
                    logger.error(f'Init WebSocket error: {ws.exception()}')
        finally:
            self._init_websockets.discard(ws)
        return ws
    
    async def handle_download_connection(self, request: web.Request) -> web.WebSocketResponse:
        """Handle new WebSocket connection for download progress"""
        ws = web.WebSocketResponse()
        await ws.prepare(request)
        
        # Get download_id from query parameters
        download_id = request.query.get('id')
        
        if not download_id:
            # Generate a new download ID if not provided
            download_id = str(uuid4())
        
        # Store the websocket with its download ID
        self._download_websockets[download_id] = ws
        
        try:
            # Send the download ID back to the client
            await ws.send_json({
                'type': 'download_id',
                'download_id': download_id
            })
            
            async for msg in ws:
                if msg.type == web.WSMsgType.ERROR:
                    logger.error(f'Download WebSocket error: {ws.exception()}')
        finally:
            if download_id in self._download_websockets:
                del self._download_websockets[download_id]
            
            # Schedule cleanup of completed downloads after WebSocket disconnection
            asyncio.create_task(self._delayed_cleanup(download_id))
        return ws
    
    async def _delayed_cleanup(self, download_id: str, delay_seconds: int = 300):
        """Clean up download progress after a delay (5 minutes by default)"""
        await asyncio.sleep(delay_seconds)
        progress_data = self._download_progress.get(download_id)
        if progress_data and progress_data.get('progress', 0) >= 100:
            self.cleanup_download_progress(download_id)
            logger.debug(f"Delayed cleanup completed for download {download_id}")
    
    FETCH_PROGRESS_TERMINAL_TTL_SECONDS = 120.0
    FETCH_PROGRESS_MAX_ENTRIES = 64

    @staticmethod
    def _fetch_progress_cache_key(data: Dict[str, Any]) -> Optional[str]:
        msg_type = data.get('type')
        status = data.get('status')
        if msg_type == 'scan_progress':
            subtype = data.get('model_type') or data.get('pageType') or 'default'
            return f'scan:{subtype}'
        if msg_type == 'example_images_progress':
            return 'example_images'
        if msg_type == 'model_updates_progress':
            task_id = data.get('task_id')
            if isinstance(task_id, str) and task_id:
                model_type = data.get('model_type') if isinstance(data.get('model_type'), str) else ''
                return f'updates:{model_type}:{task_id}'
            return None
        if msg_type is None and isinstance(status, str):
            has_counts = (
                isinstance(data.get('total'), (int, float))
                or isinstance(data.get('processed'), (int, float))
            )
            if status == 'error' or (
                has_counts
                and status in {'started', 'processing', 'completed', 'cancelled', 'rate_limited', 'error'}
            ):
                return 'metadata'
        return None

    @staticmethod
    def _is_terminal_fetch_progress(data: Dict[str, Any]) -> bool:
        status = str(data.get('status') or '').lower()
        msg_type = data.get('type')
        if msg_type == 'scan_progress':
            return status in {'completed', 'complete', 'done', 'finished', 'cancelled', 'canceled', 'error'}
        if msg_type == 'example_images_progress':
            return status in {'completed', 'done', 'success', 'error', 'failed', 'stopped', 'cancelled', 'canceled'}
        if msg_type == 'model_updates_progress':
            return status in {'completed', 'complete', 'done', 'finished', 'cancelled', 'canceled', 'error', 'rate_limited'}
        if msg_type is None:
            return status in {'completed', 'cancelled', 'rate_limited', 'error'}
        return False

    def _record_fetch_progress(self, data: Dict[str, Any]) -> None:
        key = self._fetch_progress_cache_key(data)
        if not key:
            return
        now = time.monotonic()
        self._fetch_progress_cache[key] = {
            'payload': dict(data),
            'terminal': self._is_terminal_fetch_progress(data),
            'updated_at': now,
        }
        self._prune_fetch_progress_cache(now)

    def _prune_fetch_progress_cache(self, now: Optional[float] = None) -> None:
        now = time.monotonic() if now is None else now
        ttl = self.FETCH_PROGRESS_TERMINAL_TTL_SECONDS
        for key, entry in list(self._fetch_progress_cache.items()):
            if entry['terminal'] and now - entry['updated_at'] > ttl:
                self._fetch_progress_cache.pop(key, None)
        if len(self._fetch_progress_cache) <= self.FETCH_PROGRESS_MAX_ENTRIES:
            return
        # Evict old terminal snapshots first, then oldest active entries only if still over limit.
        candidates = sorted(
            self._fetch_progress_cache.items(),
            key=lambda item: (0 if item[1]['terminal'] else 1, item[1]['updated_at']),
        )
        for key, _entry in candidates[: len(self._fetch_progress_cache) - self.FETCH_PROGRESS_MAX_ENTRIES]:
            self._fetch_progress_cache.pop(key, None)

    async def _send_cached_fetch_progress(self, ws: web.WebSocketResponse) -> None:
        now = time.monotonic()
        ttl = self.FETCH_PROGRESS_TERMINAL_TTL_SECONDS
        for entry in sorted(self._fetch_progress_cache.values(), key=lambda item: item['updated_at']):
            if entry['terminal'] and now - entry['updated_at'] > ttl:
                continue
            payload = dict(entry['payload'])
            payload['_replay'] = True
            try:
                await ws.send_json(payload)
            except Exception as exc:
                logger.debug(f'Error sending cached fetch progress: {exc}')
                break

    async def broadcast(self, data: Dict[str, Any]):
        """Broadcast message to all connected clients"""
        self._record_fetch_progress(data)
        if not self._websockets:
            return
            
        for ws in self._websockets:
            try:
                await ws.send_json(data)
            except Exception as e:
                logger.error(f"Error sending progress: {e}")
    
    async def broadcast_init_progress(self, data: Dict[str, Any]):
        """Broadcast initialization progress to connected clients"""
        payload = dict(data) if data else {}

        if 'stage' not in payload:
            payload['stage'] = 'processing'
        if 'progress' not in payload:
            payload['progress'] = 0
        if 'details' not in payload:
            payload['details'] = 'Processing...'

        # `scan_started` is a one-shot multi-tab event, not scanner state.
        # Caching it under `global` would replay it on every future WS connect
        # and make late-joining clients think a fresh scan just started.
        if payload.get('stage') == 'scan_started':
            self._last_init_progress.pop('global', None)
        else:
            key = self._get_init_progress_key(payload)
            self._last_init_progress[key] = dict(payload)

        if not self._init_websockets:
            return

        stale_clients = []
        for ws in list(self._init_websockets):
            try:
                await ws.send_json(payload)
            except Exception as e:
                logger.error(f"Error sending initialization progress: {e}")
                stale_clients.append(ws)

        for ws in stale_clients:
            self._init_websockets.discard(ws)

    async def _send_cached_init_progress(self, ws: web.WebSocketResponse) -> None:
        """Send cached initialization progress payloads to a new client"""
        if not self._last_init_progress:
            return

        for payload in list(self._last_init_progress.values()):
            try:
                await ws.send_json(payload)
            except Exception as e:
                logger.debug(f'Error sending cached initialization progress: {e}')

    def _get_init_progress_key(self, data: Dict[str, Any]) -> str:
        """Return a stable key for caching initialization progress payloads"""
        page_type = data.get('pageType')
        if page_type:
            return f'page:{page_type}'
        scanner_type = data.get('scanner_type')
        if scanner_type:
            return f'scanner:{scanner_type}'
        return 'global'

    def get_init_progress_snapshot(self) -> Dict[str, Dict[str, Any]]:
        """Return a copy of cached last init-progress frames keyed by cache key."""
        return {key: dict(payload) for key, payload in self._last_init_progress.items()}

    async def broadcast_download_progress(self, download_id: str, data: Dict[str, Any]):
        """Send progress update to specific download client"""
        progress_entry = {
            'progress': data.get('progress', 0),
            'timestamp': datetime.now(),
        }

        for field in ('bytes_downloaded', 'total_bytes', 'bytes_per_second'):
            if field in data:
                progress_entry[field] = data[field]

        if 'status' in data:
            progress_entry['status'] = data['status']
        if 'message' in data:
            progress_entry['message'] = data['message']
        # Post-transfer stage reporting (see `model_source_handlers._report_phase`):
        # the byte counter has stopped by then, so the stage is the only thing
        # that still says the download is working.
        if 'stage' in data:
            progress_entry['stage'] = data['stage']
        if 'platform' in data:
            progress_entry['platform'] = data['platform']

        self._download_progress[download_id] = progress_entry
        
        if download_id not in self._download_websockets:
            logger.debug(f"No WebSocket found for download ID: {download_id}")
            return
            
        ws = self._download_websockets[download_id]
        try:
            await ws.send_json(data)
        except Exception as e:
            logger.error(f"Error sending download progress: {e}")
            
    async def broadcast_auto_organize_progress(self, data: Dict[str, Any]):
        """Broadcast auto-organize progress to connected clients"""
        # Store progress data in memory
        self._auto_organize_progress = data
        
        # Broadcast via WebSocket
        await self.broadcast(data)
    
    def get_auto_organize_progress(self) -> Optional[Dict[str, Any]]:
        """Get current auto-organize progress"""
        return self._auto_organize_progress
    
    def cleanup_auto_organize_progress(self):
        """Clear auto-organize progress data"""
        self._auto_organize_progress = None

    async def broadcast_filename_template_progress(self, data: Dict[str, Any]):
        """Broadcast filename template progress to connected clients"""
        self._filename_template_progress = data
        await self.broadcast(data)

    def get_filename_template_progress(self) -> Optional[Dict[str, Any]]:
        """Get current filename template progress"""
        return self._filename_template_progress

    def cleanup_filename_template_progress(self):
        """Clear filename template progress data"""
        self._filename_template_progress = None

    def is_filename_template_running(self) -> bool:
        """Check if a filename template operation is currently running"""
        if not self._filename_template_progress:
            return False
        status = self._filename_template_progress.get('status')
        return status in ['started', 'processing']
    
    async def broadcast_recipe_rematch_progress(self, data: Dict[str, Any]):
        """Broadcast recipe rematch progress to connected clients"""
        # Store progress data in memory
        self._recipe_rematch_progress = data
        
        # Broadcast via WebSocket
        # Clients read frames without a type as metadata fetch progress
        await self.broadcast({"type": "recipe_rematch_progress", **data})
    
    def get_recipe_rematch_progress(self) -> Optional[Dict[str, Any]]:
        """Get current recipe rematch progress"""
        return self._recipe_rematch_progress
    
    def cleanup_recipe_rematch_progress(self):
        """Clear recipe rematch progress data if it is in a finished state"""
        if self._recipe_rematch_progress and self._recipe_rematch_progress.get('status') in ['completed', 'cancelled', 'error']:
            self._recipe_rematch_progress = None
    
    def is_recipe_rematch_running(self) -> bool:
        """Check if recipe rematch is currently running"""
        if not self._recipe_rematch_progress:
            return False
        status = self._recipe_rematch_progress.get('status')
        return status in ['started', 'processing']
    
    def is_auto_organize_running(self) -> bool:
        """Check if auto-organize is currently running"""
        if not self._auto_organize_progress:
            return False
        status = self._auto_organize_progress.get('status')
        return status in ['started', 'processing', 'cleaning']
    
    async def get_auto_organize_lock(self):
        """Get the auto-organize lock"""
        return self._auto_organize_lock
    
    def get_download_progress(self, download_id: str) -> Optional[Dict[str, Any]]:
        """Get progress information for a specific download"""
        return self._download_progress.get(download_id)
    
    def cleanup_download_progress(self, download_id: str):
        """Remove progress info for a specific download"""
        self._download_progress.pop(download_id, None)
    
    def cleanup_old_downloads(self, max_age_hours: int = 24):
        """Clean up old download progress entries"""
        cutoff_time = datetime.now() - timedelta(hours=max_age_hours)
        to_remove = []
        
        for download_id, progress_data in self._download_progress.items():
            if progress_data.get('timestamp', datetime.now()) < cutoff_time:
                to_remove.append(download_id)
        
        for download_id in to_remove:
            self._download_progress.pop(download_id, None)
            logger.debug(f"Cleaned up old download progress for {download_id}")
            
    async def broadcast_cache_health_warning(self, report: 'HealthReport', page_type: Optional[str] = None):
        """
        Broadcast cache health warning to frontend.

        Args:
            report: HealthReport instance from CacheHealthMonitor
            page_type: The page type (loras, checkpoints, embeddings)
        """
        from .cache_health_monitor import CacheHealthStatus

        # Only broadcast if there are issues
        if report.status == CacheHealthStatus.HEALTHY:
            return

        payload = {
            'type': 'cache_health_warning',
            'status': report.status.value,
            'message': report.message,
            'pageType': page_type,
            'details': {
                'total': report.total_entries,
                'valid': report.valid_entries,
                'invalid': report.invalid_entries,
                'repaired': report.repaired_entries,
                'corruption_rate': f"{report.corruption_rate:.1%}",
                'invalid_paths': report.invalid_paths[:5],  # Limit to first 5
            }
        }

        logger.info(
            f"Broadcasting cache health warning: {report.status.value} "
            f"({report.invalid_entries} invalid entries)"
        )

        await self.broadcast(payload)

    def get_connected_clients_count(self) -> int:
        """Get number of connected clients"""
        return len(self._websockets)

    def get_init_clients_count(self) -> int:
        """Get number of initialization progress clients"""
        return len(self._init_websockets)
        
    def get_download_clients_count(self) -> int:
        """Get number of download progress clients"""
        return len(self._download_websockets)
        
    def generate_download_id(self) -> str:
        """Generate a unique download ID"""
        return str(uuid4())

# Global instance
ws_manager = WebSocketManager()
