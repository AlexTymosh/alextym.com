"""Per-connection, per-revision bounded projection retry schedule."""


class ProjectionRetry:
    def __init__(self):
        self.key = None
        self.deadline = 0.0
        self.delay = 5.0

    def ready(self, key, last_sent, now):
        if key != self.key:
            self.key = key
            self.succeeded()
        return bool(
            key is not None and (key != last_sent or self.deadline) and now >= self.deadline
        )

    def succeeded(self):
        self.deadline = 0.0
        self.delay = 5.0

    def failed(self, now):
        self.deadline = now + self.delay
        self.delay = min(30.0, self.delay * 2)
