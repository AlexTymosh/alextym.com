"""Process-local, bounded meeting-private memory; never persisted or logged."""

from collections import OrderedDict
from contextlib import contextmanager
from threading import RLock
from time import monotonic

from ..rooms.service import require


class Memory:
    def __init__(self, clock=monotonic):
        self._clock = clock
        self._lock = RLock()
        self._rows = OrderedDict()
        self._busy = set()
        self._epochs = {}

    @contextmanager
    def conversation(self, key, consent_scope=frozenset()):
        with self._lock:
            now = self._clock()
            for item, (expires, _, _) in list(self._rows.items()):
                if expires <= now:
                    del self._rows[item]
            require(key not in self._busy, 409, "ASSISTANT_BUSY")
            require(len(self._busy) < 16, 429, "ASSISTANT_BUSY")
            self._busy.add(key)
            epoch = self._epochs.get(key, 0)
            _, history, prior_scope = self._rows.get(key, (0, (), frozenset()))
            if not prior_scope.issubset(consent_scope):
                history = ()
                self._rows.pop(key, None)
        try:
            yield history, epoch
        finally:
            with self._lock:
                self._busy.discard(key)
                self._epochs.pop(key, None)

    def append(self, key, epoch, history, turn, consent_scope=frozenset()):
        with self._lock:
            if self._epochs.get(key, 0) != epoch:
                return
            self._rows[key] = (self._clock() + 1800, (*history, turn)[-10:], consent_scope)
            self._rows.move_to_end(key)
            while len(self._rows) > 128:
                self._rows.popitem(last=False)

    def clear_meeting(self, meeting_id):
        with self._lock:
            for key in list(self._rows):
                if key[1] == meeting_id:
                    del self._rows[key]
            for key in self._busy:
                if key[1] == meeting_id:
                    self._epochs[key] = self._epochs.get(key, 0) + 1
