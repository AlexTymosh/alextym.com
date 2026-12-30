"""Media layout negotiation; independent of the viewer scope protocol."""

import re

LEGACY_LAYOUT = 1
MUSIC_LAYOUT = 2
_MID = re.compile(r"[A-Za-z0-9_.~-]{1,64}\Z")


def join_layout(frame, music_allowed):
    """Return the requested supported layout, or None for invalid joins."""
    fields = set(frame)
    if fields not in (
        {"type", "scope_protocol"},
        {"type", "scope_protocol", "track_layout_version"},
    ):
        return None
    if type(frame["scope_protocol"]) is not int or frame["scope_protocol"] != 2:
        return None
    layout = frame.get("track_layout_version", LEGACY_LAYOUT)
    if type(layout) is not int:
        return None
    if layout == LEGACY_LAYOUT or (layout == MUSIC_LAYOUT and music_allowed):
        return layout
    return None


def pair_layout(left, right, music_allowed):
    return MUSIC_LAYOUT if music_allowed and left == right == MUSIC_LAYOUT else LEGACY_LAYOUT


def permits_signal(layout, signal):
    """Validate the negotiated media section shape, not the complete SDP grammar.

    The existing size/type gate runs first. Keep legacy empty synthetic SDP
    fixtures compatible; browsers still validate actual descriptions. Never
    forward a third m-line into a two-track client. For music require exact
    ordering, non-rejected sections and unique MIDs; the receiver must also
    validate its transceivers after setRemoteDescription.
    """
    if layout not in (LEGACY_LAYOUT, MUSIC_LAYOUT):
        return False
    if signal["kind"] == "ice":
        index = signal["sdpMLineIndex"]
        return index is None or index < (3 if layout == MUSIC_LAYOUT else 2)
    sections = []
    for line in signal["sdp"].splitlines():
        if line.startswith("m="):
            sections.append([line[2:]])
        elif sections:
            sections[-1].append(line)
    if not sections and layout == LEGACY_LAYOUT:
        return True
    expected = ["audio", "video"] + (["audio"] if layout == MUSIC_LAYOUT else [])
    if len(sections) != len(expected):
        return False
    mids = set()
    for section, kind in zip(sections, expected):
        fields = section[0].split()
        if len(fields) < 4 or fields[0] != kind:
            return False
        if layout == LEGACY_LAYOUT:
            continue
        port = fields[1]
        if not re.fullmatch(r"[0-9]{1,5}", port) or not 0 < int(port) <= 65535:
            return False
        if fields[2] != "UDP/TLS/RTP/SAVPF":
            return False
        values = [line[6:] for line in section[1:] if line.startswith("a=mid:")]
        if len(values) != 1 or not _MID.fullmatch(values[0]) or values[0] in mids:
            return False
        mids.add(values[0])
        if "a=inactive" in section:
            return False
    return True
