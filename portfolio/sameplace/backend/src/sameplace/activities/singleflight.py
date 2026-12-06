"""Bounded synchronous batching. No worker, network call or wait under a Hub lock."""

from concurrent.futures import Future
from copy import deepcopy
from threading import Lock
from time import sleep

from ..rooms.storage_metrics import storage_metrics


class ProjectionBatcher:
    def __init__(self, window=0.004, max_batch=20, max_groups=120, wait_timeout=30.0):
        self.window = window
        self.max_batch = max_batch
        self.max_groups = max_groups
        self.wait_timeout = wait_timeout
        self._lock = Lock()
        self._pending = {}

    def submit(self, key, request, load):
        future = Future()
        with self._lock:
            batch = self._pending.get(key)
            if batch is not None and len(batch) < self.max_batch:
                batch.append((request, future))
                leader = False
                direct = False
            elif batch is None and len(self._pending) < self.max_groups:
                batch = [(request, future)]
                self._pending[key] = batch
                leader = True
                direct = False
            else:
                batch = [(request, future)]
                leader = True
                direct = True
        if leader:
            if not direct:
                # One small collection window, not an idle polling loop.
                sleep(self.window)
                with self._lock:
                    self._pending.pop(key, None)
            storage_metrics.add("game_projection", "projection_batches")
            storage_metrics.add("game_projection", "projection_requests", len(batch))
            try:
                results = load([item[0] for item in batch])
                if len(results) != len(batch):
                    raise RuntimeError("Invalid projection batch result")
                for (_, waiter), result in zip(batch, results, strict=True):
                    waiter.set_result(result)
            except BaseException as error:
                for _, waiter in batch:
                    if not waiter.done():
                        waiter.set_exception(error)
                if not isinstance(error, Exception):
                    raise
        result = future.result(timeout=self.wait_timeout)
        if isinstance(result, Exception):
            raise result
        return result


class InflightReads:
    """Only coalesce overlapping exact-scope provider reads; never retain results."""

    def __init__(self, max_entries=120, wait_timeout=30.0):
        self.max_entries = max_entries
        self.wait_timeout = wait_timeout
        self._lock = Lock()
        self._pending = {}

    def get(self, key, load):
        with self._lock:
            future = self._pending.get(key)
            if future is not None:
                leader = False
            else:
                future = Future()
                leader = True
                if len(self._pending) < self.max_entries:
                    self._pending[key] = future
        if leader:
            try:
                future.set_result(load())
            except BaseException as error:
                future.set_exception(error)
                if not isinstance(error, Exception):
                    raise
            finally:
                with self._lock:
                    if self._pending.get(key) is future:
                        del self._pending[key]
        else:
            storage_metrics.add("profiles", "profile_coalesced")
        return deepcopy(future.result(timeout=self.wait_timeout))
