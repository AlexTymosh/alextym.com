"""Error backoff must never postpone a new authorized game revision."""

from sameplace.activities.projection_retry import ProjectionRetry


def test_success_and_idle_do_not_poll_storage():
    retry = ProjectionRetry()
    assert not retry.ready(None, None, 0)
    assert retry.ready("v1", None, 0)
    retry.succeeded()
    assert not retry.ready("v1", "v1", 10000)


def test_exponential_backoff_is_bounded_and_new_revision_immediate():
    retry = ProjectionRetry()
    assert retry.ready("v1", None, 0)
    retry.failed(0)
    assert not retry.ready("v1", None, 4.99)
    assert retry.ready("v1", None, 5)
    retry.failed(5)
    assert not retry.ready("v1", "v1", 14.99)
    assert retry.ready("v1", "v1", 15)
    retry.failed(15)
    retry.failed(35)
    retry.failed(65)
    assert retry.delay == 30
    assert retry.ready("v2", "v1", 66)
    assert retry.delay == 5


def test_disconnect_clears_prior_backoff():
    retry = ProjectionRetry()
    retry.ready("v1", None, 1)
    retry.failed(1)
    assert not retry.ready(None, None, 2)
    assert retry.ready("v1", None, 3)
