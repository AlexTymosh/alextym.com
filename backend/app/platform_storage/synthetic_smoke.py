"""A single, synthetic-only site diagnostic, never an account pilot release."""

from base64 import b64decode

# The fixed 2x2, solid-colour PNG contains no user data. The deployed host
# must process exactly this input using the normal bounded image pipeline.
SMOKE_PNG_BASE64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGMM"
    "6DnBwMDAxMDAwMDAAAATYgGoi/w1rQAAAABJRU5ErkJggg=="
)
SMOKE_PNG = b64decode(SMOKE_PNG_BASE64)
# Output from the pinned Pillow 13.0.0 pipeline. Different encoder output
# fails closed rather than treating arbitrary small photos as synthetic.
SMOKE_DIGESTS = {
    "avatar": "187db55200e6250531aecb296df49f486e745db1dafe44967275b02a6cc5d52f",
    "portrait": "19116e747d188589c34e7acfd01c3875b0fa58dec5db5889be78680ea7865905",
}
SMOKE_VERSION = 4
SMOKE_RECOVERY_VERSION = 5
SMOKE_VERSIONS = (SMOKE_VERSION, SMOKE_RECOVERY_VERSION)
SMOKE_APPROVAL = "OWNER_SYNTHETIC_SMOKE_ESTIMATED_HEADROOM"
SMOKE_RECOVERY_APPROVAL = "OWNER_SYNTHETIC_PRISTINE_RECOVERY_ESTIMATED_HEADROOM"
SMOKE_APPROVALS = (SMOKE_APPROVAL, SMOKE_RECOVERY_APPROVAL)
SMOKE_LEASE_MS = 30 * 60 * 1000
SMOKE_ALLOCATIONS = {"r2_bytes": 16 * 1024, "r2_a": 20, "r2_b": 20, "calls": 10}
# Provider amplification is a conservative estimate, not an assertion about
# the provider internals. The controller itself dispatches at most 2 PUTs,
# 1 GET and 2 DELETEs without retry.
SMOKE_MULTIPLIER = 4
