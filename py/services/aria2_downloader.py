# pyright: reportImportCycles=false
# Lazy (function-local) imports still count as static edges in basedpyright's
# reportImportCycles, so the ServiceRegistry singleton pattern necessarily forms
# import cycles. Breaking them would require an architectural refactor.
from __future__ import annotations

import asyncio
import json
import logging
import os
import secrets
import shutil
import socket
import time
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

import aiohttp

from .downloader import DownloadProgress, get_downloader, is_ssl_cert_verify_error
from .aria2_transfer_state import Aria2TransferStateStore
from .settings_manager import get_settings_manager
from ..utils.redaction import redact_sensitive_text

logger = logging.getLogger(__name__)

# Maximum times the download poll loop will re-schedule a transfer after it
# is lost (daemon restart / RPC outage) before failing the download.
MAX_TRANSFER_RECOVERY_ATTEMPTS = 2

# stderr lines matching these markers indicate a disk write failure inside
# aria2 (piece cache flush or raw file write).  They are promoted to INFO so
# the root cause (disk full, permission denied, file locked by another
# process, ...) is visible in the default logs; all other stderr output stays
# at DEBUG to avoid noise.
_DISK_WRITE_ERROR_MARKERS = (
    # aria2 wrapper messages (write disk cache flush path)
    "write disk cache flush failure",
    "error when trying to flush write cache",
    "failed to write into the file",
    "failed to open the file",
    "failed to seek the file",
    # underlying root-cause phrases reported via "cause: ..." (POSIX + Windows)
    "no space left on device",
    "not enough space on the disk",
    "input/output error",
    "permission denied",
    "access is denied",
    "disk quota exceeded",
    "used by another process",
    "sharing violation",
)

# Minimum interval between INFO-level reports of the same stderr line so a
# repeated failure (e.g. aria2 retrying against a full disk) does not spam
# the log.
STDERR_ERROR_REPORT_INTERVAL = 60.0


def _try_certifi_ca_path() -> str | None:
    """Return the certifi CA bundle path if available, else None."""
    try:
        import certifi  # pyright: ignore[reportMissingTypeStubs]

        path = certifi.where()
        if os.path.isfile(path):
            logger.debug(
                "aria2 --ca-certificate: using certifi CA bundle at %s", path
            )
            return path
    except ImportError:
        pass

    logger.debug("aria2 --ca-certificate: certifi not available")
    return None


CIVITAI_DOWNLOAD_URL_PREFIXES = (
    "https://civitai.com/api/download/",
    "https://civitai.red/api/download/",
)

#: Hosts whose authenticated downloads redirect to a signed CDN URL.  aria2
#: forwards custom headers to redirect targets, so for these hosts the
#: redirect is resolved first and the signed URL is handed to aria2 without
#: the credentials.
AUTH_REDIRECT_DOWNLOAD_URL_PREFIXES = CIVITAI_DOWNLOAD_URL_PREFIXES + (
    "https://huggingface.co/",
)


def _is_no_uri_available_error(message: str) -> bool:
    """Return True for aria2's "No URI available" transfer failure.

    aria2 reports this when every URI for the transfer has become unusable.
    For CivitAI downloads this typically means the temporary signed URL
    expired mid-download; the transfer can be recovered by resolving a fresh
    signed URL and re-scheduling with ``continue=true``.
    """
    return "no uri available" in message.lower()


class Aria2Error(RuntimeError):
    """Raised when aria2 integration fails."""


@dataclass
class Aria2Transfer:
    """Track an aria2 download registered by the Python coordinator."""

    gid: str
    save_path: str


class Aria2Downloader:
    """Manage an aria2 RPC daemon for recommended model downloads."""

    _instance = None
    _lock = asyncio.Lock()

    @classmethod
    async def get_instance(cls) -> "Aria2Downloader":
        async with cls._lock:
            if cls._instance is None:
                cls._instance = cls()
            return cls._instance

    def __init__(self) -> None:
        if hasattr(self, "_initialized"):
            return

        self._initialized = True
        self._process: Optional[asyncio.subprocess.Process] = None
        self._rpc_port: Optional[int] = None
        self._rpc_secret = ""
        self._rpc_url = ""
        self._rpc_session: Optional[aiohttp.ClientSession] = None
        self._rpc_session_lock = asyncio.Lock()
        self._process_lock = asyncio.Lock()
        self._register_lock = asyncio.Lock()
        self._transfers: Dict[str, Aria2Transfer] = {}
        self._save_path_locks: Dict[str, asyncio.Lock] = {}
        self._poll_interval = 0.5
        self._state_store = Aria2TransferStateStore()
        self._stderr_reader_task: Optional[asyncio.Task[Any]] = None
        self._stderr_error_report: Dict[str, float] = {}

    @property
    def is_running(self) -> bool:
        return self._process is not None and self._process.returncode is None

    def _get_save_path_lock(self, save_path: str) -> asyncio.Lock:
        """Return a per-target-path lock shared across download_ids.

        Keys are normalized with ``normcase`` so case-insensitive filesystems
        (e.g. Windows drive letters) serialize on the same physical file.
        """
        key = os.path.normcase(os.path.abspath(save_path))
        return self._save_path_locks.setdefault(key, asyncio.Lock())

    async def download_file(
        self,
        url: str,
        save_path: str,
        *,
        download_id: str,
        progress_callback=None,
        headers: Optional[Dict[str, str]] = None,
    ) -> Tuple[bool, str]:
        """Download a file using aria2 RPC and wait for completion.

        Transfers to the same target path are serialized so concurrent
        download_ids cannot share one ``.aria2`` control file and cause
        aria2 error 13 ("file exists, but a control file does not exist").

        The poll loop is self-healing: when the in-memory transfer entry
        disappears (e.g. another download restarted the daemon and
        ``close()`` cleared ``_transfers``) or the RPC becomes unreachable,
        the transfer is re-scheduled with ``continue=true`` so the download
        resumes from the on-disk ``.aria2`` control file.  The same
        re-scheduling happens when aria2 fails with "No URI available"
        (typically an expired CivitAI signed URL): a fresh URL is resolved
        and the partial download continues.  Recovery is bounded by
        ``MAX_TRANSFER_RECOVERY_ATTEMPTS``.

        Cancellation never leaks daemon transfers: the gid is tracked in
        ``_transfers`` before any post-``addUri`` await, and a gid accepted
        by the daemon while the caller is being cancelled is removed again
        before the ``CancelledError`` propagates.
        """
        async with self._get_save_path_lock(save_path):
            return await self._download_file_locked(
                url,
                save_path,
                download_id=download_id,
                progress_callback=progress_callback,
                headers=headers,
            )

    async def _download_file_locked(
        self,
        url: str,
        save_path: str,
        *,
        download_id: str,
        progress_callback=None,
        headers: Optional[Dict[str, str]] = None,
    ) -> Tuple[bool, str]:
        await self._ensure_process()
        save_path = os.path.abspath(save_path)

        async with self._register_lock:
            transfer = self._transfers.get(download_id)
            if transfer is None or os.path.abspath(transfer.save_path) != save_path:
                transfer = await self._register_transfer(
                    url,
                    save_path,
                    download_id=download_id,
                    headers=headers,
                )

        recovery_attempts = 0
        try:
            while True:
                try:
                    status = await self._get_status_with_retry(download_id)
                except Aria2Error:
                    status = None

                if status is None:
                    if recovery_attempts >= MAX_TRANSFER_RECOVERY_ATTEMPTS:
                        return False, "aria2 download not found"
                    recovery_attempts += 1
                    logger.warning(
                        "aria2 transfer %s lost; re-scheduling with resume "
                        "(attempt %d/%d)",
                        download_id,
                        recovery_attempts,
                        MAX_TRANSFER_RECOVERY_ATTEMPTS,
                    )
                    await asyncio.sleep(1.0)
                    await self._ensure_process()
                    async with self._register_lock:
                        transfer = await self._register_transfer(
                            url,
                            save_path,
                            download_id=download_id,
                            headers=headers,
                        )
                    continue

                snapshot = self._build_progress_snapshot(status)
                if progress_callback is not None:
                    await self._dispatch_progress(progress_callback, snapshot)

                state = status.get("status", "")
                if state == "complete":
                    completed_path = self._resolve_completed_path(status, save_path)
                    return True, completed_path
                if state == "error":
                    error_message = status.get("errorMessage") or "aria2 download failed"
                    if (
                        _is_no_uri_available_error(error_message)
                        and recovery_attempts < MAX_TRANSFER_RECOVERY_ATTEMPTS
                    ):
                        # The signed URL (e.g. CivitAI's) expired before the
                        # transfer finished.  Re-registering resolves a fresh
                        # URL and resumes from the on-disk partial payload and
                        # .aria2 control file via ``continue=true``.
                        recovery_attempts += 1
                        logger.warning(
                            "aria2 transfer %s failed with %r; refreshing the "
                            "URL and resuming the partial download "
                            "(attempt %d/%d)",
                            download_id,
                            error_message,
                            recovery_attempts,
                            MAX_TRANSFER_RECOVERY_ATTEMPTS,
                        )
                        await asyncio.sleep(1.0)
                        await self._ensure_process()
                        async with self._register_lock:
                            transfer = await self._register_transfer(
                                url,
                                save_path,
                                download_id=download_id,
                                headers=headers,
                            )
                        continue
                    return False, error_message
                if state == "removed":
                    return False, "Download was cancelled"

                await asyncio.sleep(self._poll_interval)
        finally:
            current = self._transfers.get(download_id)
            if (
                transfer is not None
                and current is not None
                and current.gid == transfer.gid
            ):
                self._transfers.pop(download_id, None)

    async def _get_status_with_retry(
        self, download_id: str, *, max_retries: int = 4, retry_delay: float = 3.0
    ) -> Optional[Dict[str, Any]]:
        """Call get_status with retry for transient RPC failures.

        Only retries on :exc:`Aria2Error` (RPC-level failure).  Returns
        ``None`` immediately when the transfer is not tracked or its GID is
        gone from the daemon (a missing transfer is not a transient
        condition, so retrying is pointless).

        A single failed RPC call should not immediately fail the download,
        because aria2 may be temporarily busy (e.g. finalizing multiple
        concurrent downloads) and a retry will often succeed.
        """
        last_exc: Optional[Exception] = None
        for attempt in range(max_retries):
            try:
                return await self.get_status(download_id)
            except Aria2Error as exc:
                last_exc = exc
                if attempt < max_retries - 1:
                    logger.warning(
                        "aria2 get_status transient failure (attempt %d/%d) for %s: %s",
                        attempt + 1, max_retries, download_id, exc,
                    )
                    await asyncio.sleep(retry_delay)
        raise Aria2Error(
            f"Failed to query aria2 download status after {max_retries} attempts: {last_exc}"
        ) from last_exc

    async def _schedule_download(
        self,
        url: str,
        save_path: str,
        *,
        download_id: str,
        headers: Optional[Dict[str, str]] = None,
    ) -> str:
        save_dir = os.path.dirname(save_path)
        out_name = os.path.basename(save_path)

        Path(save_dir).mkdir(parents=True, exist_ok=True)

        resolved_url = url
        request_headers = headers
        if headers and url.startswith(AUTH_REDIRECT_DOWNLOAD_URL_PREFIXES):
            resolved_url = await self._resolve_authenticated_redirect_url(url, headers)
            if resolved_url != url:
                request_headers = None
                logger.debug(
                    "Resolved authenticated download %s to signed URL for aria2",
                    download_id,
                )

        options: Dict[str, Any] = {
            "dir": save_dir,
            "out": out_name,
            "continue": "true",
            "max-connection-per-server": "4",
            "split": "4",
            "min-split-size": "1M",
            "allow-overwrite": "true",
            "auto-file-renaming": "false",
            "file-allocation": "none",
        }

        # Pass proxy to aria2 so the actual file transfer goes through the
        # same proxy used by the aiohttp-based URL resolution step above.
        downloader = await get_downloader()
        if downloader.proxy_url:
            options["all-proxy"] = downloader.proxy_url

        if request_headers:
            options["header"] = [
                f"{key}: {value}" for key, value in request_headers.items()
            ]

        logger.debug(
            "Submitting aria2 download %s -> %s (auth=%s, signed_url=%s)",
            download_id,
            save_path,
            bool(request_headers),
            resolved_url != url,
        )

        # Shield the addUri RPC from cancellation: the daemon may accept the
        # download even when the caller is cancelled while the request is in
        # flight.  On cancellation, wait for the RPC result so the freshly
        # created gid can be removed instead of leaking an untracked
        # download that keeps running in the daemon.
        add_task = asyncio.ensure_future(
            self._rpc_call("aria2.addUri", [[resolved_url], options])
        )
        try:
            gid = await asyncio.shield(add_task)
        except asyncio.CancelledError:
            leaked_gid: Any = None
            try:
                leaked_gid = await add_task
            except Exception:
                leaked_gid = None
            if isinstance(leaked_gid, str) and leaked_gid:
                logger.info(
                    "Removing aria2 gid %s accepted while download %s was "
                    "being cancelled",
                    leaked_gid,
                    download_id,
                )
                try:
                    await self._rpc_call("aria2.forceRemove", [leaked_gid])
                except Exception as exc:
                    logger.warning(
                        "Failed to remove leaked aria2 gid %s for download %s: %s",
                        leaked_gid,
                        download_id,
                        exc,
                    )
            raise
        except Exception as exc:
            raise Aria2Error(f"Failed to schedule aria2 download: {exc}") from exc

        logger.debug("aria2 accepted download %s with gid %s", download_id, gid)
        return gid

    async def _register_transfer(
        self,
        url: str,
        save_path: str,
        *,
        download_id: str,
        headers: Optional[Dict[str, str]] = None,
    ) -> Aria2Transfer:
        """Schedule a download and track it in the in-memory transfer registry."""
        gid = await self._schedule_download(
            url,
            save_path,
            download_id=download_id,
            headers=headers,
        )
        transfer = Aria2Transfer(gid=gid, save_path=os.path.abspath(save_path))
        # Register the transfer before any further await: once the daemon
        # holds the gid, cancel_download() must be able to find it.  An await
        # in between would open a window where a concurrent cancel reports
        # "Download task not found" and the daemon keeps downloading
        # untracked.
        self._transfers[download_id] = transfer
        try:
            await self._state_store.upsert(
                download_id,
                {
                    "gid": gid,
                    "save_path": transfer.save_path,
                    "status": "downloading",
                    "url": url,
                },
            )
        except asyncio.CancelledError:
            # The task was cancelled while persisting state and the
            # coordinator's cancel ran before the transfer was registered
            # above.  Remove the daemon transfer unless it was deliberately
            # paused (skip_download preserves paused transfers for resume).
            status = None
            try:
                status = await self.get_status(download_id)
            except Exception:
                status = None
            if status is not None and status.get("status") != "paused":
                try:
                    await self._rpc_call("aria2.forceRemove", [gid])
                except Exception as exc:
                    logger.warning(
                        "Failed to remove aria2 gid %s for cancelled download %s: %s",
                        gid,
                        download_id,
                        exc,
                    )
                current = self._transfers.get(download_id)
                if current is not None and current.gid == gid:
                    self._transfers.pop(download_id, None)
            raise
        return transfer

    async def get_status(self, download_id: str) -> Optional[Dict[str, Any]]:
        """Return the raw aria2 status payload for a known download.

        Returns ``None`` when the download_id is not tracked or the daemon no
        longer knows the transfer's GID (daemon restart / forceRemove).  A
        forgotten GID is permanent, not transient, so the caller's recovery
        path handles it instead of burning retry attempts on a dead GID.
        """

        transfer = self._transfers.get(download_id)
        if transfer is None:
            return None

        keys = [
            "gid",
            "status",
            "totalLength",
            "completedLength",
            "downloadSpeed",
            "errorMessage",
            "files",
        ]
        try:
            status = await self._rpc_call(
                "aria2.tellStatus", [transfer.gid, keys], log_errors=False
            )
        except Exception as exc:
            if "not found" in str(exc).lower():
                logger.debug(
                    "aria2 GID %s for download %s is gone; treating as lost transfer",
                    transfer.gid,
                    download_id,
                )
                return None
            raise Aria2Error(f"Failed to query aria2 download status: {exc}") from exc

        if isinstance(status, dict):
            return status
        return None

    async def get_status_by_gid(self, gid: str) -> Optional[Dict[str, Any]]:
        keys = [
            "gid",
            "status",
            "totalLength",
            "completedLength",
            "downloadSpeed",
            "errorMessage",
            "files",
        ]
        try:
            status = await self._rpc_call(
                "aria2.tellStatus", [gid, keys], log_errors=False
            )
        except Exception as exc:
            message = str(exc)
            if "cannot be found" in message.lower() or "not found" in message.lower():
                return None
            raise Aria2Error(f"Failed to query aria2 download status: {exc}") from exc

        if isinstance(status, dict):
            return status
        return None

    async def restore_transfer(self, download_id: str, gid: str, save_path: str) -> None:
        await self._ensure_process()
        self._transfers[download_id] = Aria2Transfer(
            gid=gid,
            save_path=os.path.abspath(save_path),
        )

    async def reassign_transfer(
        self, from_download_id: str, to_download_id: str
    ) -> Optional[Aria2Transfer]:
        transfer = self._transfers.get(from_download_id)
        if transfer is None:
            return None

        self._transfers[to_download_id] = transfer
        if from_download_id != to_download_id:
            self._transfers.pop(from_download_id, None)
        return transfer

    async def has_transfer(self, download_id: str) -> bool:
        return download_id in self._transfers

    async def pause_download(self, download_id: str) -> Dict[str, Any]:
        transfer = self._transfers.get(download_id)
        if transfer is None:
            return {"success": False, "error": "Download task not found"}

        try:
            await self._rpc_call("aria2.forcePause", [transfer.gid])
        except Exception as exc:
            return {"success": False, "error": str(exc)}

        await self._state_store.upsert(download_id, {"status": "paused"})
        return {"success": True, "message": "Download paused successfully"}

    async def resume_download(self, download_id: str) -> Dict[str, Any]:
        transfer = self._transfers.get(download_id)
        if transfer is None:
            return {"success": False, "error": "Download task not found"}

        try:
            await self._rpc_call("aria2.unpause", [transfer.gid])
        except Exception as exc:
            return {"success": False, "error": str(exc)}

        await self._state_store.upsert(download_id, {"status": "downloading"})
        return {"success": True, "message": "Download resumed successfully"}

    async def cancel_download(self, download_id: str) -> Dict[str, Any]:
        transfer = self._transfers.get(download_id)
        if transfer is None:
            return {"success": False, "error": "Download task not found"}

        try:
            await self._rpc_call("aria2.forceRemove", [transfer.gid])
        except Exception as exc:
            if "not found" not in str(exc).lower():
                return {"success": False, "error": str(exc)}
            # The daemon already forgot this GID (restart / prior removal),
            # so the transfer is effectively cancelled.
            logger.debug(
                "aria2 GID %s for download %s already gone during cancel",
                transfer.gid,
                download_id,
            )

        # Drop the in-memory entry as well so a concurrent poll loop does
        # not mistake the removal for a lost transfer and re-register it.
        self._transfers.pop(download_id, None)
        await self._state_store.remove(download_id)
        return {"success": True, "message": "Download cancelled successfully"}

    async def close(self) -> None:
        """Shut down the RPC process and session."""

        # Cancel the background stderr reader first so it stops reading
        # from the pipe before the subprocess is terminated.
        if self._stderr_reader_task is not None:
            self._stderr_reader_task.cancel()
            try:
                await asyncio.wait_for(self._stderr_reader_task, timeout=2.0)
            except (asyncio.CancelledError, asyncio.TimeoutError):
                pass
            self._stderr_reader_task = None

        if self._rpc_session is not None:
            await self._rpc_session.close()
            self._rpc_session = None

        process = self._process
        self._process = None
        self._transfers.clear()

        if process is None:
            return

        if process.returncode is None:
            process.terminate()
            try:
                await asyncio.wait_for(process.wait(), timeout=5.0)
            except asyncio.TimeoutError:
                process.kill()
                await process.wait()

    async def _drain_stderr(self) -> None:
        """Continuously drain aria2's stderr pipe so it never blocks.

        When the 64 KB pipe buffer fills up, aria2's ``write()`` to stderr
        blocks, which freezes the entire ``aria2c`` process — including its
        RPC handler.  This background task reads lines from stderr as they
        arrive and forwards them to Python's logger.

        Lines that indicate a disk write failure (e.g. the "cause: No space
        left on device" line that follows "Write disk cache flush failure")
        are promoted to INFO so the root cause is visible without enabling
        debug logging; every other line stays at DEBUG to avoid noise.
        """
        try:
            assert self._process is not None and self._process.stderr is not None
            async for line in self._process.stderr:
                text = line.decode("utf-8", errors="replace").rstrip()
                if text:
                    if self._is_disk_write_error(text):
                        self._report_stderr_error(text)
                    else:
                        logger.debug("aria2 stderr: %s", text)
        except Exception:
            pass

    @staticmethod
    def _is_disk_write_error(text: str) -> bool:
        lowered = text.lower()
        return any(marker in lowered for marker in _DISK_WRITE_ERROR_MARKERS)

    def _report_stderr_error(self, text: str) -> None:
        """INFO-log a disk write failure line, rate-limited per line text.

        aria2 re-emits the same error chain on every poll/retry while the
        underlying condition persists; only the first occurrence within
        ``STDERR_ERROR_REPORT_INTERVAL`` seconds is promoted to INFO.
        """
        now = time.monotonic()
        last = self._stderr_error_report.get(text)
        if last is not None and now - last < STDERR_ERROR_REPORT_INTERVAL:
            logger.debug("aria2 stderr (repeated disk write error): %s", text)
            return
        # Drop entries older than the window so the map stays bounded even
        # during a long disk-full episode (piece indexes change per line).
        self._stderr_error_report = {
            line: timestamp
            for line, timestamp in self._stderr_error_report.items()
            if now - timestamp < STDERR_ERROR_REPORT_INTERVAL
        }
        self._stderr_error_report[text] = now
        logger.info("aria2 disk write failure: %s", text)

    async def _dispatch_progress(self, callback, snapshot: DownloadProgress) -> None:
        try:
            result = callback(snapshot, snapshot)
        except TypeError:
            result = callback(snapshot.percent_complete)

        if asyncio.iscoroutine(result):
            await result
        elif hasattr(result, "__await__"):
            await result

    def _build_progress_snapshot(self, status: Dict[str, Any]) -> DownloadProgress:
        completed = self._parse_int(status.get("completedLength"))
        total = self._parse_int(status.get("totalLength"))
        speed = float(self._parse_int(status.get("downloadSpeed")))
        percent = 0.0
        if total > 0:
            percent = (completed / total) * 100.0

        return DownloadProgress(
            percent_complete=max(0.0, min(percent, 100.0)),
            bytes_downloaded=completed,
            total_bytes=total or None,
            bytes_per_second=speed,
            timestamp=datetime.now().timestamp(),
        )

    def _resolve_completed_path(self, status: Dict[str, Any], default_path: str) -> str:
        files = status.get("files")
        if isinstance(files, list) and files:
            first = files[0]
            if isinstance(first, dict):
                candidate = first.get("path")
                if isinstance(candidate, str) and candidate:
                    return candidate
        return default_path

    @staticmethod
    def _parse_int(value: Any) -> int:
        try:
            return int(value)
        except (TypeError, ValueError):
            return 0

    async def _resolve_authenticated_redirect_url(
        self,
        url: str,
        headers: Dict[str, str],
    ) -> str:
        downloader = await get_downloader()
        session = await downloader.session
        request_headers = dict(downloader.default_headers)
        request_headers.update(headers)
        request_headers["Accept-Encoding"] = "identity"

        try:
            async with session.get(
                url,
                headers=request_headers,
                allow_redirects=False,
                proxy=downloader.proxy_url,
            ) as response:
                if response.status in {301, 302, 303, 307, 308}:
                    location = response.headers.get("Location")
                    if location:
                        return location
                    raise Aria2Error(
                        "Authenticated redirect did not include a Location header"
                    )

                if response.status == 200:
                    return url

                body = await response.text()
                raise Aria2Error(
                    f"Failed to resolve authenticated redirect: status={response.status} "
                    f"body={redact_sensitive_text(body[:300])}"
                )
        except aiohttp.ClientError as exc:
            if is_ssl_cert_verify_error(exc):
                logger.error(
                    "SSL certificate verification failed during authenticated redirect "
                    "resolution for %s. This is usually caused by an outdated CA "
                    "certificate bundle. Recommended fixes:\n"
                    "  1. pip install --upgrade certifi\n"
                    "  2. pip install pip-system-certs",
                    url,
                )
            raise Aria2Error(
                "Failed to resolve authenticated redirect: "
                f"{redact_sensitive_text(exc)}"
            ) from exc

    async def _ensure_process(self) -> None:
        async with self._process_lock:
            if self.is_running and await self._ping():
                return

            await self.close()

            executable = self._resolve_executable()
            self._rpc_port = self._find_free_port()
            self._rpc_secret = secrets.token_hex(16)
            self._rpc_url = f"http://127.0.0.1:{self._rpc_port}/jsonrpc"

            command = [
                executable,
                "--enable-rpc=true",
                "--rpc-listen-all=false",
                f"--rpc-listen-port={self._rpc_port}",
                f"--rpc-secret={self._rpc_secret}",
                "--check-certificate=true",
                # Point aria2 at certifi's CA bundle when available so it uses
                # the same certificate store as Python downloads.
                *((
                    f"--ca-certificate={ca_cert}",
                ) if (ca_cert := _try_certifi_ca_path()) else ()),
                "--allow-overwrite=true",
                "--auto-file-renaming=false",
                "--file-allocation=none",
                "--max-concurrent-downloads=5",
                "--continue=true",
                "--daemon=false",
                "--quiet=true",
                f"--stop-with-process={os.getpid()}",
            ]

            logger.info("Starting aria2 RPC daemon from %s", executable)
            self._process = await asyncio.create_subprocess_exec(
                *command,
                stdout=asyncio.subprocess.DEVNULL,
                stderr=asyncio.subprocess.PIPE,
            )

            await self._wait_until_ready()

            # Drain aria2's stderr in a background task so the pipe buffer
            # never fills up.  If the pipe blocks, aria2 itself freezes and
            # cannot respond to RPC — this was the root cause of the
            # "Failed to query aria2 download status" timeout bug.
            # Must start AFTER _wait_until_ready to avoid a race where the
            # drain task consumes aria2's early-exit error message before
            # _wait_until_ready can read it.
            self._stderr_reader_task = asyncio.create_task(
                self._drain_stderr()
            )

    def _resolve_executable(self) -> str:
        settings = get_settings_manager()
        configured_path = (settings.get("aria2c_path") or "").strip()
        candidate = configured_path or "aria2c"

        resolved = shutil.which(candidate)
        if resolved:
            return resolved

        if configured_path and os.path.isfile(configured_path) and os.access(
            configured_path, os.X_OK
        ):
            return configured_path

        raise Aria2Error(
            "aria2c executable was not found. Install aria2 or configure aria2c_path."
        )

    async def _wait_until_ready(self) -> None:
        assert self._process is not None

        start_time = asyncio.get_running_loop().time()
        last_error = ""
        while asyncio.get_running_loop().time() - start_time < 10.0:
            if self._process.returncode is not None:
                stderr_output = ""
                if self._process.stderr is not None:
                    try:
                        stderr_output = (
                            await asyncio.wait_for(self._process.stderr.read(), timeout=0.2)
                        ).decode("utf-8", errors="replace")
                    except Exception:
                        stderr_output = ""
                raise Aria2Error(
                    f"aria2 RPC process exited early with code {self._process.returncode}: {stderr_output.strip()}"
                )

            try:
                if await self._ping():
                    return
            except Exception as exc:  # pragma: no cover - startup race
                last_error = str(exc)

            await asyncio.sleep(0.2)

        raise Aria2Error(
            f"Timed out waiting for aria2 RPC to become ready{': ' + last_error if last_error else ''}"
        )

    async def _ping(self) -> bool:
        try:
            result = await self._rpc_call("aria2.getVersion", [])
        except Exception:
            return False

        return isinstance(result, dict)

    async def _rpc_call(
        self, method: str, params: list[Any], *, log_errors: bool = True
    ) -> Any:
        if not self._rpc_url:
            raise Aria2Error("aria2 RPC endpoint is not initialized")

        session = await self._get_rpc_session()
        payload = {
            "jsonrpc": "2.0",
            "id": secrets.token_hex(8),
            "method": method,
            "params": [f"token:{self._rpc_secret}", *params],
        }

        async with session.post(self._rpc_url, json=payload) as response:
            text = await response.text()

        try:
            body = json.loads(text)
        except json.JSONDecodeError:
            body = None

        if body is None:
            if response.status != 200:
                raise Aria2Error(
                    f"aria2 RPC returned status {response.status} with non-JSON body: {text}"
                )
            raise Aria2Error(f"Invalid aria2 RPC response: {text}")

        if "error" in body:
            error = body["error"] or {}
            code = error.get("code") if isinstance(error, dict) else None
            message = error.get("message") if isinstance(error, dict) else str(error)
            # Probing calls (e.g. tellStatus for a GID the daemon may have
            # forgotten) pass log_errors=False: an expected "not found" must
            # not spam the log at ERROR level.
            (logger.error if log_errors else logger.debug)(
                "aria2 RPC %s failed with HTTP %s, code=%s, message=%s",
                method,
                response.status,
                code,
                message,
            )
            status_message = (
                f"aria2 RPC {method} failed with status {response.status}: {message}"
                if response.status != 200
                else message
            )
            raise Aria2Error(status_message or "Unknown aria2 RPC error")

        if response.status != 200:
            (logger.error if log_errors else logger.debug)(
                "aria2 RPC %s returned unexpected HTTP status %s without error payload: %s",
                method,
                response.status,
                body,
            )
            raise Aria2Error(
                f"aria2 RPC {method} returned unexpected status {response.status}"
            )

        return body.get("result")

    async def _get_rpc_session(self) -> aiohttp.ClientSession:
        if self._rpc_session is None or self._rpc_session.closed:
            async with self._rpc_session_lock:
                if self._rpc_session is None or self._rpc_session.closed:
                    timeout = aiohttp.ClientTimeout(
                        total=None, sock_connect=10, sock_read=60
                    )
                    self._rpc_session = aiohttp.ClientSession(timeout=timeout)
        return self._rpc_session

    @staticmethod
    def _find_free_port() -> int:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.bind(("127.0.0.1", 0))
            sock.listen(1)
            return int(sock.getsockname()[1])


async def get_aria2_downloader() -> Aria2Downloader:
    """Get the singleton aria2 downloader."""

    return await Aria2Downloader.get_instance()
