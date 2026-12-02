"""Reviewed model IDs. Change here, not in hosting environment variables."""

RAG_MODEL = "gpt-6.1-terra"
RAG_CONTEXT_MODEL = "gpt-6.1-terra"
WORKFORCE_MODEL = "gpt-6.1-terra"
SAMEPLACE_MODEL = "gpt-6.1-terra"
EMBEDDING_MODEL = "text-embedding-3-small"

# Migration bridge: only when ALL dedicated key variables are absent.
# Remove the legacy key and set False in a follow-up after acceptance.
ALLOW_LEGACY_KEY_FALLBACK = True
