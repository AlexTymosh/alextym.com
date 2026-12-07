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
    ("Старт — новый деловой круг", "Старт — нове ділове коло", "Start — a new business round"),
    ("Космический микрорайон", "Космічний мікрорайон", "Kosmichnyi neighbourhood"),
    ("Городские будни", "Міські будні", "City life"),
    ("Шевченковский район", "Шевченківський район", "Shevchenkivskyi district"),
    ("Подоходный налог", "Прибутковий податок", "Income tax"),
    (
        "Мост Преображенского через Старый Днепр",
        "Міст Преображенського через Старий Дніпро",
        "Preobrazhensky Bridge over the Old Dnipro",
    ),
    ("Бабурка", "Бабурка", "Baburka"),
    ("Фортуна", "Фортуна", "Fortune"),
    ("Осипенковский", "Осипенківський", "Osypenkivskyi"),
    ("Бородинский", "Бородинський", "Borodynskyi"),
    (
        "Тюрьма на Красногвардейской",
        "В'язниця на Красногвардійській",
        "Prison on Krasnohvardiiska Street",
    ),
    ("Пески", "Піски", "Pisky"),
    ("ДнепроГЭС", "ДніпроГЕС", "Dnipro Hydroelectric Station"),
    ("Анголенко", "Анголенка", "Anholenko"),
    ("Малый рынок", "Малий ринок", "Small Market"),
    ("Арочный мост", "Арковий міст", "Arch Bridge"),
    ("Проспект Металлургов", "Проспект Металургів", "Metallurgists Avenue"),
    ("Городские будни", "Міські будні", "City life"),
    ("Соцгород", "Соцмісто", "Sotsmisto"),
    ("Площадь Поляка", "Площа Поляка", "Poliak Square"),
    ("Хортица", "Хортиця", "Khortytsia"),
    ("Дубовая роща", "Дубовий гай", "Oak Grove"),
    ("Фортуна", "Фортуна", "Fortune"),
    ("Бульвар Шевченко", "Бульвар Шевченка", "Shevchenko Boulevard"),
    ("Набережная", "Набережна", "Embankment"),
    (
        "Мост Преображенского через Новый Днепр",
        "Міст Преображенського через Новий Дніпро",
        "Preobrazhensky Bridge over the New Dnipro",
    ),
    ("АвтоЗАЗ", "АвтоЗАЗ", "AvtoZAZ"),
    ("Днепроспецсталь", "Дніпроспецсталь", "Dniprospetsstal"),
    ("Водоканал", "Водоканал", "Vodokanal"),
    ("Запорожферросплав", "Запоріжферосплав", "Zaporizhzhia Ferroalloy Plant"),
    ("Отправляйся в тюрьму", "Вирушай до в'язниці", "Go to jail"),
    ("ТЦ «Украина»", "ТЦ «Україна»", "Ukraine Shopping Centre"),
    ("Проспект Ленина", "Проспект Леніна", "Lenin Avenue"),
    ("Городские будни", "Міські будні", "City life"),
    ("Площадь Фестивальная", "Площа Фестивальна", "Festival Square"),
    ("Вокзал Запорожье-1", "Вокзал Запоріжжя-1", "Zaporizhzhia-1 Station"),
    ("Фортуна", "Фортуна", "Fortune"),
    ("Мотор Сич", "Мотор Січ", "Motor Sich"),
    ("Налог на роскошь", "Податок на розкіш", "Luxury tax"),
    ("Запорожсталь", "Запоріжсталь", "Zaporizhstal"),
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
        "Удачная сделка на берегу Днепра.",
        "Вдала угода на березі Дніпра.",
        "A successful deal on the banks of the Dnipro.",
    ),
    (
        "Контракт с крупным производством. Пора на Запорожсталь.",
        "Контракт із великим виробництвом. Час на Запоріжсталь.",
        "A contract with a major manufacturer. Time to visit Zaporizhstal.",
    ),
    (
        "Деловая встреча на проспекте Металлургов.",
        "Ділова зустріч на проспекті Металургів.",
        "A business meeting on Metallurgists Avenue.",
    ),
    (
        "Открылся новый маршрут. Ближайший транспортный узел ждёт.",
        "Відкрився новий маршрут. Найближчий транспортний вузол чекає.",
        "A new route has opened. The nearest transport hub awaits.",
    ),
    (
        "Нужно срочно доставить заказ через Днепр.",
        "Потрібно терміново доставити замовлення через Дніпро.",
        "An urgent delivery across the Dnipro.",
    ),
    (
        "Проверка коммунального договора.",
        "Перевірка комунального договору.",
        "A utility contract inspection.",
    ),
    (
        "На работу через мост: пора начинать новый круг.",
        "На роботу через міст: час починати нове коло.",
        "Off to work across the bridge: time for a new round.",
    ),
    (
        "Поехали не туда. Вернись на три клетки.",
        "Поїхали не туди. Повернися на три клітинки.",
        "Wrong turn. Go back three spaces.",
    ),
    (
        "Друзья зовут на Хортицу.",
        "Друзі кличуть на Хортицю.",
        "Friends are calling you to Khortytsia.",
    ),
    (
        "Дивиденды от удачного проекта.",
        "Дивіденди від вдалого проєкту.",
        "Dividends from a successful project.",
    ),
    ("Предпринимательская премия.", "Підприємницька премія.", "An entrepreneurial bonus."),
    (
        "Перепутал документы. Штраф за парковку.",
        "Переплутав документи. Штраф за паркування.",
        "Mixed-up paperwork. A parking fine.",
    ),
    (
        "Городское обследование зданий.",
        "Міське обстеження будівель.",
        "A city building inspection.",
    ),
    (
        "Пригласил друзей отметить сделку.",
        "Запросив друзів відсвяткувати угоду.",
        "You invited friends to celebrate a deal.",
    ),
    (
        "Задержание по игровому сценарию.",
        "Затримання за ігровим сценарієм.",
        "Detained under the game scenario.",
    ),
    (
        "Хороший адвокат. Сохрани на будущее.",
        "Хороший адвокат. Збережи на майбутнє.",
        "A good lawyer. Keep this for later.",
    ),
    (
        "К тебе зашёл {guest}, съел все запасы и выпил всё пиво. Пополни холодильник.",
        "До тебе зайшов {guest}, з'їв усі запаси та випив усе пиво. Поповни холодильник.",
        "{guest} came over, ate all the supplies and drank all the beer. Restock the fridge.",
    ),
    (
        "Удачно вернули переплату за коммунальные услуги.",
        "Вдало повернули переплату за комунальні послуги.",
        "A utility overpayment has been refunded.",
    ),
    (
        "День рождения: друзья всё-таки принесли подарки.",
        "День народження: друзі таки принесли подарунки.",
        "Birthday: your friends actually brought presents.",
    ),
    (
        "Ремонт машины после поездки с {guest}.",
        "Ремонт машини після поїздки з {guest}.",
        "Car repairs after a trip with {guest}.",
    ),
    (
        "Премия за хороший финансовый год.",
        "Премія за вдалий фінансовий рік.",
        "A bonus for a successful financial year.",
    ),
    (
        "Покупатель вернул старый долг.",
        "Покупець повернув старий борг.",
        "A customer repaid an old debt.",
    ),
    (
        "Выиграл городской конкурс предпринимателей.",
        "Виграв міський конкурс підприємців.",
        "You won a city business competition.",
    ),
    (
        "Стоматолог оказался дороже, чем ожидалось.",
        "Стоматолог виявився дорожчим, ніж очікувалося.",
        "The dentist cost more than expected.",
    ),
    ("Годовая страховка офиса.", "Річна страховка офісу.", "Annual office insurance."),
    (
        "Соседи помогли с ремонтом. Сэкономил.",
        "Сусіди допомогли з ремонтом. Заощадив.",
        "Neighbours helped with repairs. You saved money.",
    ),
    (
        "Срочная замена труб во всех твоих зданиях.",
        "Термінова заміна труб у всіх твоїх будівлях.",
        "Urgent pipe replacement in all your buildings.",
    ),
    (
        "Сделал удачную продажу на Анголенко.",
        "Зробив вдалий продаж на Анголенка.",
        "A successful sale at Anholenko.",
    ),
    (
        "Переплата по налогу вернулась на счёт.",
        "Переплата податку повернулася на рахунок.",
        "A tax overpayment has been refunded.",
    ),
    ("Новый деловой круг.", "Нове ділове коло.", "A new business round."),
    (
        "Не повезло с документами: задержание.",
        "Не пощастило з документами: затримання.",
        "Bad luck with paperwork: detained.",
    ),
    (
        "Разрешение на освобождение. Не потеряй.",
        "Дозвіл на звільнення. Не загуби.",
        "A release permit. Don't lose it.",
    ),
)

LOCALES = ("ru", "uk", "en")
TITLES = ("Олигарх: Запорожье", "Олігарх: Запоріжжя", "Oligarch: Zaporizhzhia")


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
