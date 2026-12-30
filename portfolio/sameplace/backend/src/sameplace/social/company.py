"""Grant roster projection and private contact preferences; no host dependencies."""

from .directory_policy import normal, salutation_for
from threading import Lock
from time import monotonic


def name_for(account, person):
    return person.get("directory_name") or account.get("name") or person.get("nickname") or ""


def contact_for(person, uid):
    return person.get("contacts", {}).get(uid, {})


def visible(person, uid, key):
    # A contact override may restrict, never broaden, the global permission.
    return bool(person["privacy"].get(key)) and not contact_for(person, uid).get(
        "hide_" + key, False
    )


def card(account, person, own):
    from .service import public

    result = {
        **public(person),
        "display_name": name_for(account, person),
        "status": own["friends"].get(person["uid"], "none"),
        "photo_url": account.get("photo_url"),
        "description": person.get("description", ""),
        "contact": contact_for(own, person["uid"]),
    }
    if salutation_for(person) != "unset":
        result["salutation"] = salutation_for(person)
    if result["status"] == person["friends"].get(own["uid"]) == "accepted":
        result["skills"] = person.get("skills", {})
        result["questionnaire"] = person.get("questionnaire", {})
    return result


def matches(account, person, query):
    if not query:
        return True
    if "@" in query:
        return normal(account.get("email", "")) == normal(query)
    text = normal(
        " ".join(
            [account.get("name", ""), person.get("directory_name", ""), person.get("nickname", "")]
        )
    )
    return len(normal(query)) >= 2 and all(part in text for part in normal(query).split())


class RosterLimiter:
    """Additional process-local protection for bounded roster reads."""

    def __init__(self, clock=monotonic):
        self.clock = clock
        self.lock = Lock()
        self.window = -1
        self.total = 0
        self.users = {}

    def allow(self, uid):
        with self.lock:
            window = int(self.clock() // 60)
            if window != self.window:
                self.window, self.total, self.users = window, 0, {}
            count = self.users.get(uid, 0)
            if count >= 12 or self.total >= 36:
                return False
            self.users[uid] = count + 1
            self.total += 1
            return True
