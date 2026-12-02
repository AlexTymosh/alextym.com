import os
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

from app.core.ai_models import (
    ALLOW_LEGACY_KEY_FALLBACK,
    EMBEDDING_MODEL,
    RAG_CONTEXT_MODEL,
    RAG_MODEL,
    SAMEPLACE_MODEL,
    WORKFORCE_MODEL,
)


@dataclass(frozen=True)
class Settings:
    app_name: str
    environment: str
    frontend_origin: str
    openai_api_key: str = field(repr=False)
    openai_model: str
    openai_embedding_model: str
    openai_embedding_dimensions: int
    openai_max_output_tokens: int
    openai_reasoning_effort: str
    qdrant_url: str
    qdrant_api_key: str
    qdrant_collection: str
    rag_top_k: int
    rag_score_threshold: float
    resend_api_key: str
    contact_target_email: str
    contact_from_email: str
    rate_limiting_enabled: bool
    chat_daily_limit_per_ip: int
    contact_daily_limit_per_ip: int
    service_name: str = "portfolio-backend"
    service_version: str = "0.1.0"
    log_level: str = "INFO"
    log_format: str = "json"
    request_id_header: str = "X-Request-ID"
    log_export_enabled: bool = False
    log_export_min_level: str = "WARNING"
    loki_push_url: str = ""
    loki_username: str = ""
    loki_token: str = ""
    loki_queue_max_size: int = 1000
    loki_timeout_seconds: float = 1.5
    loki_batch_size: int = 50
    loki_flush_interval_seconds: float = 2.0
    metrics_enabled: bool = False
    metrics_token: str = ""
    metrics_path: str = "/internal/metrics"
    telegram_bot_token: str = ""
    telegram_owner_chat_id: str = ""
    telegram_webhook_secret: str = ""
    telegram_webhook_url: str = ""
    escalation_daily_limit_per_ip: int = 3
    escalation_message_daily_limit_per_ip: int = 30
    upstash_redis_rest_url: str = ""
    upstash_redis_rest_token: str = ""
    redis_probe_token: str = ""
    escalation_session_ttl_seconds: int = 7200
    handoff_availability_enabled: bool = True
    handoff_availability_timezone: str = "Europe/London"
    handoff_availability_start: str = "09:00"
    handoff_availability_end: str = "21:00"
    qdrant_vector_mode: str = "single"
    qdrant_query_vector_name: str = "body_dense"
    # None means absent; an explicitly empty key is a disabled project.
    rag_openai_api_key: str | None = field(default=None, repr=False)
    rag_openai_model: str = RAG_MODEL
    rag_openai_context_model: str = RAG_CONTEXT_MODEL
    workforce_openai_api_key: str | None = field(default=None, repr=False)
    workforce_openai_model: str = WORKFORCE_MODEL
    sameplace_openai_api_key: str | None = field(default=None, repr=False)
    sameplace_openai_model: str = SAMEPLACE_MODEL
    openai_allow_legacy_key_fallback: bool = ALLOW_LEGACY_KEY_FALLBACK

    def _project_key(self, key: str | None) -> str:
        if key is not None:
            return key.strip()
        # Never silently bill another project after dedicated-key cutover begins.
        dedicated = (
            self.rag_openai_api_key,
            self.workforce_openai_api_key,
            self.sameplace_openai_api_key,
        )
        if self.openai_allow_legacy_key_fallback and all(
            value is None for value in dedicated
        ):
            return self.openai_api_key.strip()
        return ""

    @property
    def rag_key(self) -> str:
        return self._project_key(self.rag_openai_api_key)

    @property
    def rag_model(self) -> str:
        return self.rag_openai_model

    @property
    def rag_context_model(self) -> str:
        return self.rag_openai_context_model

    @property
    def workforce_key(self) -> str:
        return self._project_key(self.workforce_openai_api_key)

    @property
    def workforce_model(self) -> str:
        return self.workforce_openai_model

    @property
    def sameplace_key(self) -> str:
        return self._project_key(self.sameplace_openai_api_key)


def _load_env_file(env_path: Path) -> None:
    if not env_path.exists():
        return

    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue

        name, raw_value = line.split("=", 1)
        name = name.strip()
        if not name or name in os.environ:
            continue

        value = raw_value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {'"', "'"}:
            value = value[1:-1]

        os.environ[name] = value


def _load_local_env_file() -> None:
    if os.getenv("ENVIRONMENT") == "test":
        return

    for env_path in _local_env_candidates():
        if env_path.exists():
            _load_env_file(env_path)
            return


def _local_env_candidates() -> tuple[Path, ...]:
    cwd = Path.cwd()
    return (
        cwd / ".env",
        cwd / "backend" / ".env",
        Path(__file__).resolve().parents[2] / ".env",
    )


def _get_bool(name: str, default: bool) -> bool:
    raw_value = os.getenv(name)
    if raw_value is None:
        return default
    return raw_value.lower() in {"1", "true", "yes", "on"}


def _get_int(name: str, default: int) -> int:
    raw_value = os.getenv(name)
    if raw_value is None:
        return default
    try:
        return int(raw_value)
    except ValueError:
        return default


def _get_min_int(name: str, default: int, minimum: int) -> int:
    return max(minimum, _get_int(name, default))


def _get_float(name: str, default: float) -> float:
    raw_value = os.getenv(name)
    if raw_value is None:
        return default
    try:
        return float(raw_value)
    except ValueError:
        return default


def _get_min_float(name: str, default: float, minimum: float) -> float:
    return max(minimum, _get_float(name, default))


def _get_vector_mode() -> str:
    raw_value = os.getenv("QDRANT_VECTOR_MODE", "single").strip().lower()
    return raw_value if raw_value in {"single", "named"} else "single"


def _get_log_format() -> str:
    raw_value = os.getenv("LOG_FORMAT", "json").strip().lower()
    return raw_value if raw_value in {"json", "console"} else "json"


def _get_metrics_path() -> str:
    raw_value = os.getenv("METRICS_PATH", "/internal/metrics").strip()
    if not raw_value.startswith("/") or "?" in raw_value or "#" in raw_value:
        return "/internal/metrics"
    if raw_value == "/":
        return "/internal/metrics"
    return raw_value.rstrip("/")


def _get_log_export_min_level() -> str:
    raw_value = os.getenv("LOG_EXPORT_MIN_LEVEL", "WARNING").strip().upper()
    allowed_values = {"DEBUG", "INFO", "WARNING", "ERROR"}
    return raw_value if raw_value in allowed_values else "WARNING"


@lru_cache
def get_settings() -> Settings:
    _load_local_env_file()

    return Settings(
        app_name=os.getenv("APP_NAME", "alextym API"),
        environment=os.getenv("ENVIRONMENT", "local"),
        frontend_origin=os.getenv("FRONTEND_ORIGIN", "http://localhost:3000"),
        openai_api_key=os.getenv("OPENAI_API_KEY", ""),
        openai_model=RAG_MODEL,
        openai_embedding_model=EMBEDDING_MODEL,
        openai_embedding_dimensions=_get_int("OPENAI_EMBEDDING_DIMENSIONS", 1536),
        openai_max_output_tokens=_get_int("OPENAI_MAX_OUTPUT_TOKENS", 600),
        openai_reasoning_effort=os.getenv("OPENAI_REASONING_EFFORT", "low"),
        qdrant_url=os.getenv("QDRANT_URL", ""),
        qdrant_api_key=os.getenv("QDRANT_API_KEY", ""),
        qdrant_collection=os.getenv("QDRANT_COLLECTION", "alex_public_knowledge"),
        rag_top_k=_get_int("RAG_TOP_K", 6),
        rag_score_threshold=_get_float("RAG_SCORE_THRESHOLD", 0.4),
        resend_api_key=os.getenv("RESEND_API_KEY", ""),
        contact_target_email=os.getenv("CONTACT_TARGET_EMAIL", ""),
        contact_from_email=os.getenv("CONTACT_FROM_EMAIL", ""),
        rate_limiting_enabled=_get_bool("RATE_LIMITING_ENABLED", True),
        chat_daily_limit_per_ip=_get_int("CHAT_DAILY_LIMIT_PER_IP", 50),
        contact_daily_limit_per_ip=_get_int("CONTACT_DAILY_LIMIT_PER_IP", 5),
        service_name=os.getenv("SERVICE_NAME", "portfolio-backend"),
        service_version=os.getenv("SERVICE_VERSION", "0.1.0"),
        log_level=os.getenv("LOG_LEVEL", "INFO"),
        log_format=_get_log_format(),
        request_id_header=os.getenv("REQUEST_ID_HEADER", "X-Request-ID"),
        log_export_enabled=_get_bool("LOG_EXPORT_ENABLED", False),
        log_export_min_level=_get_log_export_min_level(),
        loki_push_url=os.getenv("LOKI_PUSH_URL", ""),
        loki_username=os.getenv("LOKI_USERNAME", ""),
        loki_token=os.getenv("LOKI_TOKEN", ""),
        loki_queue_max_size=_get_min_int("LOKI_QUEUE_MAX_SIZE", 1000, 1),
        loki_timeout_seconds=_get_min_float("LOKI_TIMEOUT_SECONDS", 1.5, 0.1),
        loki_batch_size=_get_min_int("LOKI_BATCH_SIZE", 50, 1),
        loki_flush_interval_seconds=_get_min_float(
            "LOKI_FLUSH_INTERVAL_SECONDS",
            2.0,
            0.1,
        ),
        metrics_enabled=_get_bool("METRICS_ENABLED", False),
        metrics_token=os.getenv("METRICS_TOKEN", ""),
        metrics_path=_get_metrics_path(),
        telegram_bot_token=os.getenv("TELEGRAM_BOT_TOKEN", ""),
        telegram_owner_chat_id=os.getenv("TELEGRAM_OWNER_CHAT_ID", ""),
        telegram_webhook_secret=os.getenv("TELEGRAM_WEBHOOK_SECRET", ""),
        telegram_webhook_url=os.getenv("TELEGRAM_WEBHOOK_URL", ""),
        escalation_daily_limit_per_ip=_get_int("ESCALATION_DAILY_LIMIT_PER_IP", 3),
        escalation_message_daily_limit_per_ip=_get_int(
            "ESCALATION_MESSAGE_DAILY_LIMIT_PER_IP",
            30,
        ),
        upstash_redis_rest_url=os.getenv("UPSTASH_REDIS_REST_URL", ""),
        upstash_redis_rest_token=os.getenv("UPSTASH_REDIS_REST_TOKEN", ""),
        redis_probe_token=os.getenv("REDIS_PROBE_TOKEN", ""),
        escalation_session_ttl_seconds=_get_int(
            "ESCALATION_SESSION_TTL_SECONDS",
            7200,
        ),
        handoff_availability_enabled=_get_bool(
            "HANDOFF_AVAILABILITY_ENABLED",
            True,
        ),
        handoff_availability_timezone=os.getenv(
            "HANDOFF_AVAILABILITY_TIMEZONE",
            "Europe/London",
        ),
        handoff_availability_start=os.getenv(
            "HANDOFF_AVAILABILITY_START",
            "09:00",
        ),
        handoff_availability_end=os.getenv(
            "HANDOFF_AVAILABILITY_END",
            "21:00",
        ),
        rag_openai_api_key=os.getenv("RAG_OPENAI_API_KEY"),
        workforce_openai_api_key=os.getenv("WORKFORCE_OPENAI_API_KEY"),
        sameplace_openai_api_key=os.getenv("SAMEPLACE_OPENAI_API_KEY"),
        qdrant_vector_mode=_get_vector_mode(),
        qdrant_query_vector_name=os.getenv(
            "QDRANT_QUERY_VECTOR_NAME",
            "body_dense",
        ),
    )
