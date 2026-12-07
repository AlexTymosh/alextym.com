"""Zaporizhzhia review candidate v1, based on ZAPORIZHZHIA_EDITION.ru.md.

Economic terms are the previously tested draft, not verified valuations.
No provider access, dynamic import, published art or external URLs.
"""

import json
import re
from functools import lru_cache
from hashlib import sha256

from ..domain.edition import Card, Cell, Deck, Edition, validate

CELL_IDS = (
    "start",
    "kosmichesky",
    "city_1",
    "shevchenkovsky",
    "income_tax",
    "old_dnieper_bridge",
    "baburka",
    "fortune_1",
    "osipenkovsky",
    "borodinsky",
    "jail",
    "peski",
    "dniprohes",
    "angolenko",
    "small_market",
    "arch_bridge",
    "metallurgov",
    "city_2",
    "socgorod",
    "polyak_square",
    "khortytsia",
    "oak_grove",
    "fortune_2",
    "shevchenko_boulevard",
    "embankment",
    "new_dnieper_bridge",
    "autozaz",
    "dniprospetsstal",
    "vodokanal",
    "ferroalloy",
    "go_to_jail",
    "ukraine_mall",
    "lenin_avenue",
    "city_3",
    "festival_square",
    "zaporizhzhia_station",
    "fortune_3",
    "motor_sich",
    "luxury_tax",
    "zaporizhstal",
)

CELL_LABELS = (
    (
        "\u0421\u0442\u0430\u0440\u0442 — \u043d\u043e\u0432\u044b\u0439 \u0434\u0435\u043b\u043e\u0432\u043e\u0439 \u043a\u0440\u0443\u0433",
        "\u0421\u0442\u0430\u0440\u0442 — \u043d\u043e\u0432\u0435 \u0434\u0456\u043b\u043e\u0432\u0435 \u043a\u043e\u043b\u043e",
        "Start — a new business round",
    ),
    (
        "\u041a\u043e\u0441\u043c\u0438\u0447\u0435\u0441\u043a\u0438\u0439 \u043c\u0438\u043a\u0440\u043e\u0440\u0430\u0439\u043e\u043d",
        "\u041a\u043e\u0441\u043c\u0456\u0447\u043d\u0438\u0439 \u043c\u0456\u043a\u0440\u043e\u0440\u0430\u0439\u043e\u043d",
        "Kosmichnyi neighbourhood",
    ),
    (
        "\u0413\u043e\u0440\u043e\u0434\u0441\u043a\u0438\u0435 \u0431\u0443\u0434\u043d\u0438",
        "\u041c\u0456\u0441\u044c\u043a\u0456 \u0431\u0443\u0434\u043d\u0456",
        "City life",
    ),
    (
        "\u0428\u0435\u0432\u0447\u0435\u043d\u043a\u043e\u0432\u0441\u043a\u0438\u0439 \u0440\u0430\u0439\u043e\u043d",
        "\u0428\u0435\u0432\u0447\u0435\u043d\u043a\u0456\u0432\u0441\u044c\u043a\u0438\u0439 \u0440\u0430\u0439\u043e\u043d",
        "Shevchenkivskyi district",
    ),
    (
        "\u041f\u043e\u0434\u043e\u0445\u043e\u0434\u043d\u044b\u0439 \u043d\u0430\u043b\u043e\u0433",
        "\u041f\u0440\u0438\u0431\u0443\u0442\u043a\u043e\u0432\u0438\u0439 \u043f\u043e\u0434\u0430\u0442\u043e\u043a",
        "Income tax",
    ),
    (
        "\u041c\u043e\u0441\u0442 \u041f\u0440\u0435\u043e\u0431\u0440\u0430\u0436\u0435\u043d\u0441\u043a\u043e\u0433\u043e \u0447\u0435\u0440\u0435\u0437 \u0421\u0442\u0430\u0440\u044b\u0439 \u0414\u043d\u0435\u043f\u0440",
        "\u041c\u0456\u0441\u0442 \u041f\u0440\u0435\u043e\u0431\u0440\u0430\u0436\u0435\u043d\u0441\u044c\u043a\u043e\u0433\u043e \u0447\u0435\u0440\u0435\u0437 \u0421\u0442\u0430\u0440\u0438\u0439 \u0414\u043d\u0456\u043f\u0440\u043e",
        "Preobrazhensky Bridge over the Old Dnipro",
    ),
    (
        "\u0411\u0430\u0431\u0443\u0440\u043a\u0430",
        "\u0411\u0430\u0431\u0443\u0440\u043a\u0430",
        "Baburka",
    ),
    (
        "\u0424\u043e\u0440\u0442\u0443\u043d\u0430",
        "\u0424\u043e\u0440\u0442\u0443\u043d\u0430",
        "Fortune",
    ),
    (
        "\u041e\u0441\u0438\u043f\u0435\u043d\u043a\u043e\u0432\u0441\u043a\u0438\u0439",
        "\u041e\u0441\u0438\u043f\u0435\u043d\u043a\u0456\u0432\u0441\u044c\u043a\u0438\u0439",
        "Osypenkivskyi",
    ),
    (
        "\u0411\u043e\u0440\u043e\u0434\u0438\u043d\u0441\u043a\u0438\u0439",
        "\u0411\u043e\u0440\u043e\u0434\u0438\u043d\u0441\u044c\u043a\u0438\u0439",
        "Borodynskyi",
    ),
    (
        "\u0422\u044e\u0440\u044c\u043c\u0430 \u043d\u0430 \u041a\u0440\u0430\u0441\u043d\u043e\u0433\u0432\u0430\u0440\u0434\u0435\u0439\u0441\u043a\u043e\u0439",
        "\u0412'\u044f\u0437\u043d\u0438\u0446\u044f \u043d\u0430 \u041a\u0440\u0430\u0441\u043d\u043e\u0433\u0432\u0430\u0440\u0434\u0456\u0439\u0441\u044c\u043a\u0456\u0439",
        "Prison on Krasnohvardiiska Street",
    ),
    ("\u041f\u0435\u0441\u043a\u0438", "\u041f\u0456\u0441\u043a\u0438", "Pisky"),
    (
        "\u0414\u043d\u0435\u043f\u0440\u043e\u0413\u042d\u0421",
        "\u0414\u043d\u0456\u043f\u0440\u043e\u0413\u0415\u0421",
        "Dnipro Hydroelectric Station",
    ),
    (
        "\u0410\u043d\u0433\u043e\u043b\u0435\u043d\u043a\u043e",
        "\u0410\u043d\u0433\u043e\u043b\u0435\u043d\u043a\u0430",
        "Anholenko",
    ),
    (
        "\u041c\u0430\u043b\u044b\u0439 \u0440\u044b\u043d\u043e\u043a",
        "\u041c\u0430\u043b\u0438\u0439 \u0440\u0438\u043d\u043e\u043a",
        "Small Market",
    ),
    (
        "\u0410\u0440\u043e\u0447\u043d\u044b\u0439 \u043c\u043e\u0441\u0442",
        "\u0410\u0440\u043a\u043e\u0432\u0438\u0439 \u043c\u0456\u0441\u0442",
        "Arch Bridge",
    ),
    (
        "\u041f\u0440\u043e\u0441\u043f\u0435\u043a\u0442 \u041c\u0435\u0442\u0430\u043b\u043b\u0443\u0440\u0433\u043e\u0432",
        "\u041f\u0440\u043e\u0441\u043f\u0435\u043a\u0442 \u041c\u0435\u0442\u0430\u043b\u0443\u0440\u0433\u0456\u0432",
        "Metallurgists Avenue",
    ),
    (
        "\u0413\u043e\u0440\u043e\u0434\u0441\u043a\u0438\u0435 \u0431\u0443\u0434\u043d\u0438",
        "\u041c\u0456\u0441\u044c\u043a\u0456 \u0431\u0443\u0434\u043d\u0456",
        "City life",
    ),
    (
        "\u0421\u043e\u0446\u0433\u043e\u0440\u043e\u0434",
        "\u0421\u043e\u0446\u043c\u0456\u0441\u0442\u043e",
        "Sotsmisto",
    ),
    (
        "\u041f\u043b\u043e\u0449\u0430\u0434\u044c \u041f\u043e\u043b\u044f\u043a\u0430",
        "\u041f\u043b\u043e\u0449\u0430 \u041f\u043e\u043b\u044f\u043a\u0430",
        "Poliak Square",
    ),
    (
        "\u0425\u043e\u0440\u0442\u0438\u0446\u0430",
        "\u0425\u043e\u0440\u0442\u0438\u0446\u044f",
        "Khortytsia",
    ),
    (
        "\u0414\u0443\u0431\u043e\u0432\u0430\u044f \u0440\u043e\u0449\u0430",
        "\u0414\u0443\u0431\u043e\u0432\u0438\u0439 \u0433\u0430\u0439",
        "Oak Grove",
    ),
    (
        "\u0424\u043e\u0440\u0442\u0443\u043d\u0430",
        "\u0424\u043e\u0440\u0442\u0443\u043d\u0430",
        "Fortune",
    ),
    (
        "\u0411\u0443\u043b\u044c\u0432\u0430\u0440 \u0428\u0435\u0432\u0447\u0435\u043d\u043a\u043e",
        "\u0411\u0443\u043b\u044c\u0432\u0430\u0440 \u0428\u0435\u0432\u0447\u0435\u043d\u043a\u0430",
        "Shevchenko Boulevard",
    ),
    (
        "\u041d\u0430\u0431\u0435\u0440\u0435\u0436\u043d\u0430\u044f",
        "\u041d\u0430\u0431\u0435\u0440\u0435\u0436\u043d\u0430",
        "Embankment",
    ),
    (
        "\u041c\u043e\u0441\u0442 \u041f\u0440\u0435\u043e\u0431\u0440\u0430\u0436\u0435\u043d\u0441\u043a\u043e\u0433\u043e \u0447\u0435\u0440\u0435\u0437 \u041d\u043e\u0432\u044b\u0439 \u0414\u043d\u0435\u043f\u0440",
        "\u041c\u0456\u0441\u0442 \u041f\u0440\u0435\u043e\u0431\u0440\u0430\u0436\u0435\u043d\u0441\u044c\u043a\u043e\u0433\u043e \u0447\u0435\u0440\u0435\u0437 \u041d\u043e\u0432\u0438\u0439 \u0414\u043d\u0456\u043f\u0440\u043e",
        "Preobrazhensky Bridge over the New Dnipro",
    ),
    (
        "\u0410\u0432\u0442\u043e\u0417\u0410\u0417",
        "\u0410\u0432\u0442\u043e\u0417\u0410\u0417",
        "AvtoZAZ",
    ),
    (
        "\u0414\u043d\u0435\u043f\u0440\u043e\u0441\u043f\u0435\u0446\u0441\u0442\u0430\u043b\u044c",
        "\u0414\u043d\u0456\u043f\u0440\u043e\u0441\u043f\u0435\u0446\u0441\u0442\u0430\u043b\u044c",
        "Dniprospetsstal",
    ),
    (
        "\u0412\u043e\u0434\u043e\u043a\u0430\u043d\u0430\u043b",
        "\u0412\u043e\u0434\u043e\u043a\u0430\u043d\u0430\u043b",
        "Vodokanal",
    ),
    (
        "\u0417\u0430\u043f\u043e\u0440\u043e\u0436\u0444\u0435\u0440\u0440\u043e\u0441\u043f\u043b\u0430\u0432",
        "\u0417\u0430\u043f\u043e\u0440\u0456\u0436\u0444\u0435\u0440\u043e\u0441\u043f\u043b\u0430\u0432",
        "Zaporizhzhia Ferroalloy Plant",
    ),
    (
        "\u041e\u0442\u043f\u0440\u0430\u0432\u043b\u044f\u0439\u0441\u044f \u0432 \u0442\u044e\u0440\u044c\u043c\u0443",
        "\u0412\u0438\u0440\u0443\u0448\u0430\u0439 \u0434\u043e \u0432'\u044f\u0437\u043d\u0438\u0446\u0456",
        "Go to jail",
    ),
    (
        "\u0422\u0426 «\u0423\u043a\u0440\u0430\u0438\u043d\u0430»",
        "\u0422\u0426 «\u0423\u043a\u0440\u0430\u0457\u043d\u0430»",
        "Ukraine Shopping Centre",
    ),
    (
        "\u041f\u0440\u043e\u0441\u043f\u0435\u043a\u0442 \u041b\u0435\u043d\u0438\u043d\u0430",
        "\u041f\u0440\u043e\u0441\u043f\u0435\u043a\u0442 \u041b\u0435\u043d\u0456\u043d\u0430",
        "Lenin Avenue",
    ),
    (
        "\u0413\u043e\u0440\u043e\u0434\u0441\u043a\u0438\u0435 \u0431\u0443\u0434\u043d\u0438",
        "\u041c\u0456\u0441\u044c\u043a\u0456 \u0431\u0443\u0434\u043d\u0456",
        "City life",
    ),
    (
        "\u041f\u043b\u043e\u0449\u0430\u0434\u044c \u0424\u0435\u0441\u0442\u0438\u0432\u0430\u043b\u044c\u043d\u0430\u044f",
        "\u041f\u043b\u043e\u0449\u0430 \u0424\u0435\u0441\u0442\u0438\u0432\u0430\u043b\u044c\u043d\u0430",
        "Festival Square",
    ),
    (
        "\u0412\u043e\u043a\u0437\u0430\u043b \u0417\u0430\u043f\u043e\u0440\u043e\u0436\u044c\u0435-1",
        "\u0412\u043e\u043a\u0437\u0430\u043b \u0417\u0430\u043f\u043e\u0440\u0456\u0436\u0436\u044f-1",
        "Zaporizhzhia-1 Station",
    ),
    (
        "\u0424\u043e\u0440\u0442\u0443\u043d\u0430",
        "\u0424\u043e\u0440\u0442\u0443\u043d\u0430",
        "Fortune",
    ),
    (
        "\u041c\u043e\u0442\u043e\u0440 \u0421\u0438\u0447",
        "\u041c\u043e\u0442\u043e\u0440 \u0421\u0456\u0447",
        "Motor Sich",
    ),
    (
        "\u041d\u0430\u043b\u043e\u0433 \u043d\u0430 \u0440\u043e\u0441\u043a\u043e\u0448\u044c",
        "\u041f\u043e\u0434\u0430\u0442\u043e\u043a \u043d\u0430 \u0440\u043e\u0437\u043a\u0456\u0448",
        "Luxury tax",
    ),
    (
        "\u0417\u0430\u043f\u043e\u0440\u043e\u0436\u0441\u0442\u0430\u043b\u044c",
        "\u0417\u0430\u043f\u043e\u0440\u0456\u0436\u0441\u0442\u0430\u043b\u044c",
        "Zaporizhstal",
    ),
)

CARD_IDS = (
    "f01",
    "f02",
    "f03",
    "f04",
    "f05",
    "f06",
    "f07",
    "f08",
    "f09",
    "f10",
    "f11",
    "f12",
    "f13",
    "f14",
    "f15",
    "f16",
    "b01",
    "b02",
    "b03",
    "b04",
    "b05",
    "b06",
    "b07",
    "b08",
    "b09",
    "b10",
    "b11",
    "b12",
    "b13",
    "b14",
    "b15",
    "b16",
)

CARD_LABELS = (
    (
        "\u0423\u0434\u0430\u0447\u043d\u0430\u044f \u0441\u0434\u0435\u043b\u043a\u0430 \u043d\u0430 \u0431\u0435\u0440\u0435\u0433\u0443 \u0414\u043d\u0435\u043f\u0440\u0430.",
        "\u0412\u0434\u0430\u043b\u0430 \u0443\u0433\u043e\u0434\u0430 \u043d\u0430 \u0431\u0435\u0440\u0435\u0437\u0456 \u0414\u043d\u0456\u043f\u0440\u0430.",
        "A successful deal on the banks of the Dnipro.",
    ),
    (
        "\u041a\u043e\u043d\u0442\u0440\u0430\u043a\u0442 \u0441 \u043a\u0440\u0443\u043f\u043d\u044b\u043c \u043f\u0440\u043e\u0438\u0437\u0432\u043e\u0434\u0441\u0442\u0432\u043e\u043c. \u041f\u043e\u0440\u0430 \u043d\u0430 \u0417\u0430\u043f\u043e\u0440\u043e\u0436\u0441\u0442\u0430\u043b\u044c.",
        "\u041a\u043e\u043d\u0442\u0440\u0430\u043a\u0442 \u0456\u0437 \u0432\u0435\u043b\u0438\u043a\u0438\u043c \u0432\u0438\u0440\u043e\u0431\u043d\u0438\u0446\u0442\u0432\u043e\u043c. \u0427\u0430\u0441 \u043d\u0430 \u0417\u0430\u043f\u043e\u0440\u0456\u0436\u0441\u0442\u0430\u043b\u044c.",
        "A contract with a major manufacturer. Time to visit Zaporizhstal.",
    ),
    (
        "\u0414\u0435\u043b\u043e\u0432\u0430\u044f \u0432\u0441\u0442\u0440\u0435\u0447\u0430 \u043d\u0430 \u043f\u0440\u043e\u0441\u043f\u0435\u043a\u0442\u0435 \u041c\u0435\u0442\u0430\u043b\u043b\u0443\u0440\u0433\u043e\u0432.",
        "\u0414\u0456\u043b\u043e\u0432\u0430 \u0437\u0443\u0441\u0442\u0440\u0456\u0447 \u043d\u0430 \u043f\u0440\u043e\u0441\u043f\u0435\u043a\u0442\u0456 \u041c\u0435\u0442\u0430\u043b\u0443\u0440\u0433\u0456\u0432.",
        "A business meeting on Metallurgists Avenue.",
    ),
    (
        "\u041e\u0442\u043a\u0440\u044b\u043b\u0441\u044f \u043d\u043e\u0432\u044b\u0439 \u043c\u0430\u0440\u0448\u0440\u0443\u0442. \u0411\u043b\u0438\u0436\u0430\u0439\u0448\u0438\u0439 \u0442\u0440\u0430\u043d\u0441\u043f\u043e\u0440\u0442\u043d\u044b\u0439 \u0443\u0437\u0435\u043b \u0436\u0434\u0451\u0442.",
        "\u0412\u0456\u0434\u043a\u0440\u0438\u0432\u0441\u044f \u043d\u043e\u0432\u0438\u0439 \u043c\u0430\u0440\u0448\u0440\u0443\u0442. \u041d\u0430\u0439\u0431\u043b\u0438\u0436\u0447\u0438\u0439 \u0442\u0440\u0430\u043d\u0441\u043f\u043e\u0440\u0442\u043d\u0438\u0439 \u0432\u0443\u0437\u043e\u043b \u0447\u0435\u043a\u0430\u0454.",
        "A new route has opened. The nearest transport hub awaits.",
    ),
    (
        "\u041d\u0443\u0436\u043d\u043e \u0441\u0440\u043e\u0447\u043d\u043e \u0434\u043e\u0441\u0442\u0430\u0432\u0438\u0442\u044c \u0437\u0430\u043a\u0430\u0437 \u0447\u0435\u0440\u0435\u0437 \u0414\u043d\u0435\u043f\u0440.",
        "\u041f\u043e\u0442\u0440\u0456\u0431\u043d\u043e \u0442\u0435\u0440\u043c\u0456\u043d\u043e\u0432\u043e \u0434\u043e\u0441\u0442\u0430\u0432\u0438\u0442\u0438 \u0437\u0430\u043c\u043e\u0432\u043b\u0435\u043d\u043d\u044f \u0447\u0435\u0440\u0435\u0437 \u0414\u043d\u0456\u043f\u0440\u043e.",
        "An urgent delivery across the Dnipro.",
    ),
    (
        "\u041f\u0440\u043e\u0432\u0435\u0440\u043a\u0430 \u043a\u043e\u043c\u043c\u0443\u043d\u0430\u043b\u044c\u043d\u043e\u0433\u043e \u0434\u043e\u0433\u043e\u0432\u043e\u0440\u0430.",
        "\u041f\u0435\u0440\u0435\u0432\u0456\u0440\u043a\u0430 \u043a\u043e\u043c\u0443\u043d\u0430\u043b\u044c\u043d\u043e\u0433\u043e \u0434\u043e\u0433\u043e\u0432\u043e\u0440\u0443.",
        "A utility contract inspection.",
    ),
    (
        "\u041d\u0430 \u0440\u0430\u0431\u043e\u0442\u0443 \u0447\u0435\u0440\u0435\u0437 \u043c\u043e\u0441\u0442: \u043f\u043e\u0440\u0430 \u043d\u0430\u0447\u0438\u043d\u0430\u0442\u044c \u043d\u043e\u0432\u044b\u0439 \u043a\u0440\u0443\u0433.",
        "\u041d\u0430 \u0440\u043e\u0431\u043e\u0442\u0443 \u0447\u0435\u0440\u0435\u0437 \u043c\u0456\u0441\u0442: \u0447\u0430\u0441 \u043f\u043e\u0447\u0438\u043d\u0430\u0442\u0438 \u043d\u043e\u0432\u0435 \u043a\u043e\u043b\u043e.",
        "Off to work across the bridge: time for a new round.",
    ),
    (
        "\u041f\u043e\u0435\u0445\u0430\u043b\u0438 \u043d\u0435 \u0442\u0443\u0434\u0430. \u0412\u0435\u0440\u043d\u0438\u0441\u044c \u043d\u0430 \u0442\u0440\u0438 \u043a\u043b\u0435\u0442\u043a\u0438.",
        "\u041f\u043e\u0457\u0445\u0430\u043b\u0438 \u043d\u0435 \u0442\u0443\u0434\u0438. \u041f\u043e\u0432\u0435\u0440\u043d\u0438\u0441\u044f \u043d\u0430 \u0442\u0440\u0438 \u043a\u043b\u0456\u0442\u0438\u043d\u043a\u0438.",
        "Wrong turn. Go back three spaces.",
    ),
    (
        "\u0414\u0440\u0443\u0437\u044c\u044f \u0437\u043e\u0432\u0443\u0442 \u043d\u0430 \u0425\u043e\u0440\u0442\u0438\u0446\u0443.",
        "\u0414\u0440\u0443\u0437\u0456 \u043a\u043b\u0438\u0447\u0443\u0442\u044c \u043d\u0430 \u0425\u043e\u0440\u0442\u0438\u0446\u044e.",
        "Friends are calling you to Khortytsia.",
    ),
    (
        "\u0414\u0438\u0432\u0438\u0434\u0435\u043d\u0434\u044b \u043e\u0442 \u0443\u0434\u0430\u0447\u043d\u043e\u0433\u043e \u043f\u0440\u043e\u0435\u043a\u0442\u0430.",
        "\u0414\u0438\u0432\u0456\u0434\u0435\u043d\u0434\u0438 \u0432\u0456\u0434 \u0432\u0434\u0430\u043b\u043e\u0433\u043e \u043f\u0440\u043e\u0454\u043a\u0442\u0443.",
        "Dividends from a successful project.",
    ),
    (
        "\u041f\u0440\u0435\u0434\u043f\u0440\u0438\u043d\u0438\u043c\u0430\u0442\u0435\u043b\u044c\u0441\u043a\u0430\u044f \u043f\u0440\u0435\u043c\u0438\u044f.",
        "\u041f\u0456\u0434\u043f\u0440\u0438\u0454\u043c\u043d\u0438\u0446\u044c\u043a\u0430 \u043f\u0440\u0435\u043c\u0456\u044f.",
        "An entrepreneurial bonus.",
    ),
    (
        "\u041f\u0435\u0440\u0435\u043f\u0443\u0442\u0430\u043b \u0434\u043e\u043a\u0443\u043c\u0435\u043d\u0442\u044b. \u0428\u0442\u0440\u0430\u0444 \u0437\u0430 \u043f\u0430\u0440\u043a\u043e\u0432\u043a\u0443.",
        "\u041f\u0435\u0440\u0435\u043f\u043b\u0443\u0442\u0430\u0432 \u0434\u043e\u043a\u0443\u043c\u0435\u043d\u0442\u0438. \u0428\u0442\u0440\u0430\u0444 \u0437\u0430 \u043f\u0430\u0440\u043a\u0443\u0432\u0430\u043d\u043d\u044f.",
        "Mixed-up paperwork. A parking fine.",
    ),
    (
        "\u0413\u043e\u0440\u043e\u0434\u0441\u043a\u043e\u0435 \u043e\u0431\u0441\u043b\u0435\u0434\u043e\u0432\u0430\u043d\u0438\u0435 \u0437\u0434\u0430\u043d\u0438\u0439.",
        "\u041c\u0456\u0441\u044c\u043a\u0435 \u043e\u0431\u0441\u0442\u0435\u0436\u0435\u043d\u043d\u044f \u0431\u0443\u0434\u0456\u0432\u0435\u043b\u044c.",
        "A city building inspection.",
    ),
    (
        "\u041f\u0440\u0438\u0433\u043b\u0430\u0441\u0438\u043b \u0434\u0440\u0443\u0437\u0435\u0439 \u043e\u0442\u043c\u0435\u0442\u0438\u0442\u044c \u0441\u0434\u0435\u043b\u043a\u0443.",
        "\u0417\u0430\u043f\u0440\u043e\u0441\u0438\u0432 \u0434\u0440\u0443\u0437\u0456\u0432 \u0432\u0456\u0434\u0441\u0432\u044f\u0442\u043a\u0443\u0432\u0430\u0442\u0438 \u0443\u0433\u043e\u0434\u0443.",
        "You invited friends to celebrate a deal.",
    ),
    (
        "\u0417\u0430\u0434\u0435\u0440\u0436\u0430\u043d\u0438\u0435 \u043f\u043e \u0438\u0433\u0440\u043e\u0432\u043e\u043c\u0443 \u0441\u0446\u0435\u043d\u0430\u0440\u0438\u044e.",
        "\u0417\u0430\u0442\u0440\u0438\u043c\u0430\u043d\u043d\u044f \u0437\u0430 \u0456\u0433\u0440\u043e\u0432\u0438\u043c \u0441\u0446\u0435\u043d\u0430\u0440\u0456\u0454\u043c.",
        "Detained under the game scenario.",
    ),
    (
        "\u0425\u043e\u0440\u043e\u0448\u0438\u0439 \u0430\u0434\u0432\u043e\u043a\u0430\u0442. \u0421\u043e\u0445\u0440\u0430\u043d\u0438 \u043d\u0430 \u0431\u0443\u0434\u0443\u0449\u0435\u0435.",
        "\u0425\u043e\u0440\u043e\u0448\u0438\u0439 \u0430\u0434\u0432\u043e\u043a\u0430\u0442. \u0417\u0431\u0435\u0440\u0435\u0436\u0438 \u043d\u0430 \u043c\u0430\u0439\u0431\u0443\u0442\u043d\u0454.",
        "A good lawyer. Keep this for later.",
    ),
    (
        "\u041a \u0442\u0435\u0431\u0435 \u0437\u0430\u0448\u0451\u043b {guest}, \u0441\u044a\u0435\u043b \u0432\u0441\u0435 \u0437\u0430\u043f\u0430\u0441\u044b \u0438 \u0432\u044b\u043f\u0438\u043b \u0432\u0441\u0451 \u043f\u0438\u0432\u043e. \u041f\u043e\u043f\u043e\u043b\u043d\u0438 \u0445\u043e\u043b\u043e\u0434\u0438\u043b\u044c\u043d\u0438\u043a.",
        "\u0414\u043e \u0442\u0435\u0431\u0435 \u0437\u0430\u0439\u0448\u043e\u0432 {guest}, \u0437'\u0457\u0432 \u0443\u0441\u0456 \u0437\u0430\u043f\u0430\u0441\u0438 \u0442\u0430 \u0432\u0438\u043f\u0438\u0432 \u0443\u0441\u0435 \u043f\u0438\u0432\u043e. \u041f\u043e\u043f\u043e\u0432\u043d\u0438 \u0445\u043e\u043b\u043e\u0434\u0438\u043b\u044c\u043d\u0438\u043a.",
        "{guest} came over, ate all the supplies and drank all the beer. Restock the fridge.",
    ),
    (
        "\u0423\u0434\u0430\u0447\u043d\u043e \u0432\u0435\u0440\u043d\u0443\u043b\u0438 \u043f\u0435\u0440\u0435\u043f\u043b\u0430\u0442\u0443 \u0437\u0430 \u043a\u043e\u043c\u043c\u0443\u043d\u0430\u043b\u044c\u043d\u044b\u0435 \u0443\u0441\u043b\u0443\u0433\u0438.",
        "\u0412\u0434\u0430\u043b\u043e \u043f\u043e\u0432\u0435\u0440\u043d\u0443\u043b\u0438 \u043f\u0435\u0440\u0435\u043f\u043b\u0430\u0442\u0443 \u0437\u0430 \u043a\u043e\u043c\u0443\u043d\u0430\u043b\u044c\u043d\u0456 \u043f\u043e\u0441\u043b\u0443\u0433\u0438.",
        "A utility overpayment has been refunded.",
    ),
    (
        "\u0414\u0435\u043d\u044c \u0440\u043e\u0436\u0434\u0435\u043d\u0438\u044f: \u0434\u0440\u0443\u0437\u044c\u044f \u0432\u0441\u0451-\u0442\u0430\u043a\u0438 \u043f\u0440\u0438\u043d\u0435\u0441\u043b\u0438 \u043f\u043e\u0434\u0430\u0440\u043a\u0438.",
        "\u0414\u0435\u043d\u044c \u043d\u0430\u0440\u043e\u0434\u0436\u0435\u043d\u043d\u044f: \u0434\u0440\u0443\u0437\u0456 \u0442\u0430\u043a\u0438 \u043f\u0440\u0438\u043d\u0435\u0441\u043b\u0438 \u043f\u043e\u0434\u0430\u0440\u0443\u043d\u043a\u0438.",
        "Birthday: your friends actually brought presents.",
    ),
    (
        "\u0420\u0435\u043c\u043e\u043d\u0442 \u043c\u0430\u0448\u0438\u043d\u044b \u043f\u043e\u0441\u043b\u0435 \u043f\u043e\u0435\u0437\u0434\u043a\u0438 \u0441 {guest}.",
        "\u0420\u0435\u043c\u043e\u043d\u0442 \u043c\u0430\u0448\u0438\u043d\u0438 \u043f\u0456\u0441\u043b\u044f \u043f\u043e\u0457\u0437\u0434\u043a\u0438 \u0437 {guest}.",
        "Car repairs after a trip with {guest}.",
    ),
    (
        "\u041f\u0440\u0435\u043c\u0438\u044f \u0437\u0430 \u0445\u043e\u0440\u043e\u0448\u0438\u0439 \u0444\u0438\u043d\u0430\u043d\u0441\u043e\u0432\u044b\u0439 \u0433\u043e\u0434.",
        "\u041f\u0440\u0435\u043c\u0456\u044f \u0437\u0430 \u0432\u0434\u0430\u043b\u0438\u0439 \u0444\u0456\u043d\u0430\u043d\u0441\u043e\u0432\u0438\u0439 \u0440\u0456\u043a.",
        "A bonus for a successful financial year.",
    ),
    (
        "\u041f\u043e\u043a\u0443\u043f\u0430\u0442\u0435\u043b\u044c \u0432\u0435\u0440\u043d\u0443\u043b \u0441\u0442\u0430\u0440\u044b\u0439 \u0434\u043e\u043b\u0433.",
        "\u041f\u043e\u043a\u0443\u043f\u0435\u0446\u044c \u043f\u043e\u0432\u0435\u0440\u043d\u0443\u0432 \u0441\u0442\u0430\u0440\u0438\u0439 \u0431\u043e\u0440\u0433.",
        "A customer repaid an old debt.",
    ),
    (
        "\u0412\u044b\u0438\u0433\u0440\u0430\u043b \u0433\u043e\u0440\u043e\u0434\u0441\u043a\u043e\u0439 \u043a\u043e\u043d\u043a\u0443\u0440\u0441 \u043f\u0440\u0435\u0434\u043f\u0440\u0438\u043d\u0438\u043c\u0430\u0442\u0435\u043b\u0435\u0439.",
        "\u0412\u0438\u0433\u0440\u0430\u0432 \u043c\u0456\u0441\u044c\u043a\u0438\u0439 \u043a\u043e\u043d\u043a\u0443\u0440\u0441 \u043f\u0456\u0434\u043f\u0440\u0438\u0454\u043c\u0446\u0456\u0432.",
        "You won a city business competition.",
    ),
    (
        "\u0421\u0442\u043e\u043c\u0430\u0442\u043e\u043b\u043e\u0433 \u043e\u043a\u0430\u0437\u0430\u043b\u0441\u044f \u0434\u043e\u0440\u043e\u0436\u0435, \u0447\u0435\u043c \u043e\u0436\u0438\u0434\u0430\u043b\u043e\u0441\u044c.",
        "\u0421\u0442\u043e\u043c\u0430\u0442\u043e\u043b\u043e\u0433 \u0432\u0438\u044f\u0432\u0438\u0432\u0441\u044f \u0434\u043e\u0440\u043e\u0436\u0447\u0438\u043c, \u043d\u0456\u0436 \u043e\u0447\u0456\u043a\u0443\u0432\u0430\u043b\u043e\u0441\u044f.",
        "The dentist cost more than expected.",
    ),
    (
        "\u0413\u043e\u0434\u043e\u0432\u0430\u044f \u0441\u0442\u0440\u0430\u0445\u043e\u0432\u043a\u0430 \u043e\u0444\u0438\u0441\u0430.",
        "\u0420\u0456\u0447\u043d\u0430 \u0441\u0442\u0440\u0430\u0445\u043e\u0432\u043a\u0430 \u043e\u0444\u0456\u0441\u0443.",
        "Annual office insurance.",
    ),
    (
        "\u0421\u043e\u0441\u0435\u0434\u0438 \u043f\u043e\u043c\u043e\u0433\u043b\u0438 \u0441 \u0440\u0435\u043c\u043e\u043d\u0442\u043e\u043c. \u0421\u044d\u043a\u043e\u043d\u043e\u043c\u0438\u043b.",
        "\u0421\u0443\u0441\u0456\u0434\u0438 \u0434\u043e\u043f\u043e\u043c\u043e\u0433\u043b\u0438 \u0437 \u0440\u0435\u043c\u043e\u043d\u0442\u043e\u043c. \u0417\u0430\u043e\u0449\u0430\u0434\u0438\u0432.",
        "Neighbours helped with repairs. You saved money.",
    ),
    (
        "\u0421\u0440\u043e\u0447\u043d\u0430\u044f \u0437\u0430\u043c\u0435\u043d\u0430 \u0442\u0440\u0443\u0431 \u0432\u043e \u0432\u0441\u0435\u0445 \u0442\u0432\u043e\u0438\u0445 \u0437\u0434\u0430\u043d\u0438\u044f\u0445.",
        "\u0422\u0435\u0440\u043c\u0456\u043d\u043e\u0432\u0430 \u0437\u0430\u043c\u0456\u043d\u0430 \u0442\u0440\u0443\u0431 \u0443 \u0432\u0441\u0456\u0445 \u0442\u0432\u043e\u0457\u0445 \u0431\u0443\u0434\u0456\u0432\u043b\u044f\u0445.",
        "Urgent pipe replacement in all your buildings.",
    ),
    (
        "\u0421\u0434\u0435\u043b\u0430\u043b \u0443\u0434\u0430\u0447\u043d\u0443\u044e \u043f\u0440\u043e\u0434\u0430\u0436\u0443 \u043d\u0430 \u0410\u043d\u0433\u043e\u043b\u0435\u043d\u043a\u043e.",
        "\u0417\u0440\u043e\u0431\u0438\u0432 \u0432\u0434\u0430\u043b\u0438\u0439 \u043f\u0440\u043e\u0434\u0430\u0436 \u043d\u0430 \u0410\u043d\u0433\u043e\u043b\u0435\u043d\u043a\u0430.",
        "A successful sale at Anholenko.",
    ),
    (
        "\u041f\u0435\u0440\u0435\u043f\u043b\u0430\u0442\u0430 \u043f\u043e \u043d\u0430\u043b\u043e\u0433\u0443 \u0432\u0435\u0440\u043d\u0443\u043b\u0430\u0441\u044c \u043d\u0430 \u0441\u0447\u0451\u0442.",
        "\u041f\u0435\u0440\u0435\u043f\u043b\u0430\u0442\u0430 \u043f\u043e\u0434\u0430\u0442\u043a\u0443 \u043f\u043e\u0432\u0435\u0440\u043d\u0443\u043b\u0430\u0441\u044f \u043d\u0430 \u0440\u0430\u0445\u0443\u043d\u043e\u043a.",
        "A tax overpayment has been refunded.",
    ),
    (
        "\u041d\u043e\u0432\u044b\u0439 \u0434\u0435\u043b\u043e\u0432\u043e\u0439 \u043a\u0440\u0443\u0433.",
        "\u041d\u043e\u0432\u0435 \u0434\u0456\u043b\u043e\u0432\u0435 \u043a\u043e\u043b\u043e.",
        "A new business round.",
    ),
    (
        "\u041d\u0435 \u043f\u043e\u0432\u0435\u0437\u043b\u043e \u0441 \u0434\u043e\u043a\u0443\u043c\u0435\u043d\u0442\u0430\u043c\u0438: \u0437\u0430\u0434\u0435\u0440\u0436\u0430\u043d\u0438\u0435.",
        "\u041d\u0435 \u043f\u043e\u0449\u0430\u0441\u0442\u0438\u043b\u043e \u0437 \u0434\u043e\u043a\u0443\u043c\u0435\u043d\u0442\u0430\u043c\u0438: \u0437\u0430\u0442\u0440\u0438\u043c\u0430\u043d\u043d\u044f.",
        "Bad luck with paperwork: detained.",
    ),
    (
        "\u0420\u0430\u0437\u0440\u0435\u0448\u0435\u043d\u0438\u0435 \u043d\u0430 \u043e\u0441\u0432\u043e\u0431\u043e\u0436\u0434\u0435\u043d\u0438\u0435. \u041d\u0435 \u043f\u043e\u0442\u0435\u0440\u044f\u0439.",
        "\u0414\u043e\u0437\u0432\u0456\u043b \u043d\u0430 \u0437\u0432\u0456\u043b\u044c\u043d\u0435\u043d\u043d\u044f. \u041d\u0435 \u0437\u0430\u0433\u0443\u0431\u0438.",
        "A release permit. Don't lose it.",
    ),
)

LOCALES = ("ru", "uk", "en")
TITLES = (
    "\u041e\u043b\u0438\u0433\u0430\u0440\u0445: \u0417\u0430\u043f\u043e\u0440\u043e\u0436\u044c\u0435",
    "\u041e\u043b\u0456\u0433\u0430\u0440\u0445: \u0417\u0430\u043f\u043e\u0440\u0456\u0436\u0436\u044f",
    "Oligarch: Zaporizhzhia",
)


@lru_cache(maxsize=1)
def edition():
    def prop(n, group, price, build, rents):
        return Cell(CELL_IDS[n], "property", group, price, build, rents)

    def transport(n):
        return Cell(CELL_IDS[n], "transport", price=200, rents=(25, 50, 100, 200))

    def utility(n):
        return Cell(CELL_IDS[n], "utility", price=150, rents=(4, 10))

    def deck_cell(n, deck):
        return Cell(CELL_IDS[n], "deck", deck=deck)

    board = (
        Cell("start", "start"),
        prop(1, "a", 60, 50, (2, 10, 30, 90, 160, 250)),
        deck_cell(2, "city"),
        prop(3, "a", 60, 50, (4, 20, 60, 180, 320, 450)),
        Cell("income_tax", "tax", tax=200),
        transport(5),
        prop(6, "b", 100, 50, (6, 30, 90, 270, 400, 550)),
        deck_cell(7, "fortune"),
        prop(8, "b", 100, 50, (6, 30, 90, 270, 400, 550)),
        prop(9, "b", 120, 50, (8, 40, 100, 300, 450, 600)),
        Cell("jail", "jail_visit"),
        prop(11, "c", 140, 100, (10, 50, 150, 450, 625, 750)),
        utility(12),
        prop(13, "c", 140, 100, (10, 50, 150, 450, 625, 750)),
        prop(14, "c", 160, 100, (12, 60, 180, 500, 700, 900)),
        transport(15),
        prop(16, "d", 180, 100, (14, 70, 200, 550, 750, 950)),
        deck_cell(17, "city"),
        prop(18, "d", 180, 100, (14, 70, 200, 550, 750, 950)),
        prop(19, "d", 200, 100, (16, 80, 220, 600, 800, 1000)),
        Cell("khortytsia", "rest"),
        prop(21, "e", 220, 150, (18, 90, 250, 700, 875, 1050)),
        deck_cell(22, "fortune"),
        prop(23, "e", 220, 150, (18, 90, 250, 700, 875, 1050)),
        prop(24, "e", 240, 150, (20, 100, 300, 750, 925, 1100)),
        transport(25),
        prop(26, "f", 260, 150, (22, 110, 330, 800, 975, 1150)),
        prop(27, "f", 260, 150, (22, 110, 330, 800, 975, 1150)),
        utility(28),
        prop(29, "f", 280, 150, (24, 120, 360, 850, 1025, 1200)),
        Cell("go_to_jail", "go_to_jail"),
        prop(31, "g", 300, 200, (26, 130, 390, 900, 1100, 1275)),
        prop(32, "g", 300, 200, (26, 130, 390, 900, 1100, 1275)),
        deck_cell(33, "city"),
        prop(34, "g", 320, 200, (28, 150, 450, 1000, 1200, 1400)),
        transport(35),
        deck_cell(36, "fortune"),
        prop(37, "h", 350, 200, (35, 175, 500, 1100, 1300, 1500)),
        Cell("luxury_tax", "tax", tax=100),
        prop(39, "h", 400, 200, (50, 200, 600, 1400, 1700, 2000)),
    )
    fortune = (
        Card("f01", "credit", 150),
        Card("f02", "move", target="zaporizhstal", collect_start=True),
        Card("f03", "move", target="metallurgov", collect_start=True),
        Card("f04", "nearest", target="transport", collect_start=True, rent_multiplier=2),
        Card("f05", "nearest", target="transport", collect_start=True, rent_multiplier=2),
        Card("f06", "nearest", target="utility", collect_start=True, utility_roll=True),
        Card("f07", "move", target="start", collect_start=True),
        Card("f08", "relative", distance=-3),
        Card("f09", "move", target="khortytsia", collect_start=True),
        Card("f10", "credit", 50),
        Card("f11", "credit", 100),
        Card("f12", "debit", 15),
        Card("f13", "buildings", 25, 100),
        Card("f14", "pay_each", 50),
        Card("f15", "jail"),
        Card("f16", "release"),
    )
    city = (
        Card("b01", "debit", 50, personalized=True),
        Card("b02", "credit", 20),
        Card("b03", "collect_each", 10),
        Card("b04", "debit", 50, personalized=True),
        Card("b05", "credit", 100),
        Card("b06", "credit", 50),
        Card("b07", "credit", 100),
        Card("b08", "debit", 100),
        Card("b09", "debit", 50),
        Card("b10", "credit", 25),
        Card("b11", "buildings", 40, 115),
        Card("b12", "credit", 10),
        Card("b13", "credit", 200),
        Card("b14", "move", target="start", collect_start=True),
        Card("b15", "jail"),
        Card("b16", "release"),
    )
    return validate(
        Edition("zaporizhzhia", 1, board, (Deck("fortune", fortune), Deck("city", city)))
    )


def _labels(row):
    return dict(zip(LOCALES, row, strict=True))


def _template_keys(value):
    # Only plain text and the explicitly allowed neutral guest placeholder.
    return re.findall(r"\{([^{}]*)\}", value)


def presentation_manifest():
    """Fresh deterministic public metadata; never the live deck or player state."""
    ed = edition()
    cards = tuple(card for deck in ed.decks for card in deck.cards)
    if tuple(c.id for c in ed.cells) != CELL_IDS or tuple(c.id for c in cards) != CARD_IDS:
        raise ValueError("Edition label order mismatch")
    for card, labels in zip(cards, CARD_LABELS, strict=True):
        expected = ["guest"] if card.personalized else []
        if any(_template_keys(label) != expected for label in labels):
            raise ValueError("Edition card placeholder mismatch")
    value = {
        "schema_version": 1,
        "edition_id": ed.id,
        "edition_version": ed.version,
        "economic_digest": ed.digest,
        "status": "draft",
        "historical_period": "2021_visual_pre_2014_street_names",
        "default_locale": "ru",
        "titles": _labels(TITLES),
        "cells": [
            {"id": cell.id, "kind": cell.kind, "labels": _labels(labels)}
            for cell, labels in zip(ed.cells, CELL_LABELS, strict=True)
        ],
        "cards": [
            {"id": card.id, "labels": _labels(labels)}
            for card, labels in zip(cards, CARD_LABELS, strict=True)
        ],
        "artwork": [],
    }
    canonical = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return {**value, "content_hash": sha256(canonical.encode("utf-8")).hexdigest()}
