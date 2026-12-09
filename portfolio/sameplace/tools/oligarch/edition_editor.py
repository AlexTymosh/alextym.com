"""Local desktop authoring, with structured controls and authoritative Python validation."""

import json
import re
import tkinter as tk
from copy import deepcopy
from pathlib import Path
from tkinter import filedialog, messagebox, simpledialog, ttk
from uuid import uuid4

from edition_tool import export, load, seed, validate_package

MAX_DRAFTS = 12
LOCAL_DIR = Path.home() / "Documents" / "OligarchEditions"
KINDS = (
    "start",
    "property",
    "transport",
    "utility",
    "tax",
    "deck",
    "jail_visit",
    "go_to_jail",
    "rest",
)
EFFECTS = (
    "credit",
    "debit",
    "move",
    "relative",
    "nearest",
    "jail",
    "release",
    "buildings",
    "pay_each",
    "collect_each",
)
LOCALES = ("ru", "uk", "en")
ID = re.compile(r"[a-z][a-z0-9_]{0,47}\Z")


class Library:
    """Private to the local OS account, not a cloud or shared multi-user library."""

    def __init__(self, root=LOCAL_DIR):
        self.root = Path(root)

    def files(self):
        return (
            sorted(
                p
                for p in self.root.glob("*.json")
                if re.fullmatch(r"[0-9a-f]{32}\.json", p.name)
                and p.is_file()
                and not p.is_symlink()
            )
            if self.root.exists()
            else []
        )

    def save(self, package, current=None):
        checked = validate_package(package)[2]
        paths = self.files()
        if current is None:
            if len(paths) >= MAX_DRAFTS:
                raise ValueError("Local library is full (12 drafts). Export/archive a draft first.")
            current = self.root / (uuid4().hex + ".json")
        elif current not in paths:
            raise ValueError("Unknown local draft")
        export(current, checked)
        return current


class Editor:
    def __init__(self, root):
        self.root = root
        self.lib = Library()
        self.doc = None
        self.path = None
        self.dirty = False
        self.form = None
        self.selection = None
        self.fields = {}
        root.title("Oligarch | City edition workshop (local drafts)")
        root.geometry("1220x800")
        root.minsize(940, 630)
        toolbar = ttk.Frame(root, padding=8)
        toolbar.pack(fill="x")
        for label, fn in (
            ("Copy Zaporizhzhia", lambda: self.copy_seed("zaporizhzhia")),
            ("Copy Ukraine", lambda: self.copy_seed("ukraine")),
            ("Library", self.open_library),
            ("Import JSON", self.import_json),
            ("Save local draft", self.save),
            ("Export JSON", self.export_json),
            ("Validate", self.validate),
        ):
            ttk.Button(toolbar, text=label, command=lambda f=fn: self.safe(f)).pack(
                side="left", padx=3
            )
        pane = ttk.Panedwindow(root, orient="horizontal")
        pane.pack(fill="both", expand=True, padx=8)
        left = ttk.Frame(pane, padding=4)
        right = ttk.Frame(pane, padding=4)
        pane.add(left, weight=2)
        pane.add(right, weight=3)
        self.tree = ttk.Treeview(left, columns=("kind",), show="tree headings", height=13)
        self.tree.heading("#0", text="Edition / board / decks")
        self.tree.heading("kind", text="Type")
        self.tree.column("kind", width=100)
        self.tree.pack(fill="both", expand=True)
        self.tree.bind("<<TreeviewSelect>>", self.select)
        actions = ttk.Frame(left)
        actions.pack(fill="x", pady=4)
        for label, fn in (
            ("Add cell", self.add_cell),
            ("Add deck", self.add_deck),
            ("Add card", self.add_card),
            ("Remove", self.remove),
            ("Up", lambda: self.move(-1)),
            ("Down", lambda: self.move(1)),
        ):
            ttk.Button(actions, text=label, command=lambda f=fn: self.safe(f)).pack(
                side="left", padx=1
            )
        self.canvas = tk.Canvas(left, height=260, bg="#f5f4ee", highlightthickness=0)
        self.canvas.pack(fill="x", pady=4)
        self.canvas.bind("<Configure>", lambda _: self.draw())
        ttk.Label(
            right,
            text="Edit selected item. Base monetary units; multiplier applied by the game.",
            wraplength=620,
        ).pack(anchor="w")
        self.scroll = tk.Canvas(right, highlightthickness=0)
        scroll = ttk.Scrollbar(right, orient="vertical", command=self.scroll.yview)
        self.scroll.configure(yscrollcommand=scroll.set)
        scroll.pack(side="right", fill="y")
        self.scroll.pack(fill="both", expand=True)
        self.body = ttk.Frame(self.scroll, padding=8)
        self.window = self.scroll.create_window((0, 0), window=self.body, anchor="nw")
        self.body.bind(
            "<Configure>", lambda _: self.scroll.configure(scrollregion=self.scroll.bbox("all"))
        )
        self.scroll.bind(
            "<Configure>", lambda e: self.scroll.itemconfigure(self.window, width=e.width)
        )
        self.status = tk.StringVar(
            value="Choose a template, or import an edition package. Nothing is published."
        )
        ttk.Label(root, textvariable=self.status, padding=8, wraplength=1150).pack(fill="x")
        root.protocol("WM_DELETE_WINDOW", self.close)

    def safe(self, fn):
        try:
            fn()
        except (ValueError, OSError, KeyError, TypeError) as exc:
            messagebox.showerror("Edition workshop", str(exc), parent=self.root)

    def close(self):
        if self.confirm_discard():
            self.root.destroy()

    def confirm_discard(self):
        # Explicit Apply keeps edits detached until accepted. Warn about draft/form edits.
        return not (self.dirty or self.pending()) or messagebox.askyesno(
            "Discard unsaved changes?",
            "Unapplied or unsaved edits may be lost. Continue?",
            parent=self.root,
        )

    def open_doc(self, data, path=None, dirty=False):
        self.doc = deepcopy(data)
        self.doc.pop("content_hash", None)
        self.path, self.dirty = path, dirty
        self.refresh("general")

    def copy_seed(self, name):
        if not self.confirm_discard():
            return
        data = seed(name)
        new_id = simpledialog.askstring(
            "Copy edition",
            "New stable ID (a-z, 0-9, underscore):",
            initialvalue=name + "_custom",
            parent=self.root,
        )
        if new_id is None:
            return
        if not ID.fullmatch(new_id) or new_id in ("zaporizhzhia", "ukraine"):
            raise ValueError("Choose a new valid edition ID")
        data = deepcopy(data)
        data["economy"].update(id=new_id, version=1)
        self.open_doc(data, dirty=True)

    def open_library(self):
        if not self.confirm_discard():
            return
        path = filedialog.askopenfilename(
            initialdir=self.lib.root if self.lib.root.exists() else Path.home(),
            filetypes=[("Edition package", "*.json")],
            parent=self.root,
        )
        if path:
            path = Path(path)
            if path not in self.lib.files():
                raise ValueError("This is not a local library draft; use Import JSON")
            self.open_doc(load(path)[2], path)

    def import_json(self):
        if not self.confirm_discard():
            return
        path = filedialog.askopenfilename(
            filetypes=[("Edition package", "*.json")], parent=self.root
        )
        if path:
            self.open_doc(load(path)[2], dirty=True)

    def pending(self):
        for var, original in self.fields.values():
            expected = (
                original
                if type(original) is bool
                else json.dumps(original)
                if isinstance(original, list)
                else ""
                if original is None
                else str(original)
            )
            if var.get() != expected:
                return True
        return False

    def checked(self):
        if self.pending():
            self.apply()
        if self.doc is None:
            raise ValueError("Open an edition first")
        return validate_package(self.doc)

    def save(self):
        _, _, data = self.checked()
        self.path = self.lib.save(data, self.path)
        self.dirty = False
        self.status.set(f"Saved local draft: {self.path}. No upload, no publication.")

    def export_json(self):
        _, _, data = self.checked()
        path = filedialog.asksaveasfilename(
            defaultextension=".json",
            initialfile=data["economy"]["id"] + ".json",
            filetypes=[("Edition package", "*.json")],
            parent=self.root,
        )
        if path:
            export(path, data)
            self.status.set(f"Exported validated package: {path}")

    def validate(self):
        ed, _, package = self.checked()
        self.status.set(
            f"Valid: {ed.id} v{ed.version}; {len(ed.cells)} cells; hash {package['content_hash']}. Simulation and review still required."
        )

    def refresh(self, item="general"):
        self.tree.delete(*self.tree.get_children())
        self.form = None
        self.fields = {}
        if self.doc is None:
            return
        eco = self.doc["economy"]
        self.tree.insert("", "end", iid="general", text=eco["id"], values=("General",))
        self.tree.insert("", "end", iid="board", text="Board", open=True)
        for i, cell in enumerate(eco["cells"]):
            name = self.doc["cell_labels"][cell["id"]]["en"]
            self.tree.insert(
                "board", "end", iid=f"cell:{i}", text=f"{i + 1}. {name}", values=(cell["kind"],)
            )
        self.tree.insert("", "end", iid="decks", text="Card decks", open=True)
        for i, deck in enumerate(eco["decks"]):
            self.tree.insert("decks", "end", iid=f"deck:{i}", text=deck["id"], open=True)
            for j, card in enumerate(deck["cards"]):
                self.tree.insert(
                    f"deck:{i}",
                    "end",
                    iid=f"card:{i}:{j}",
                    text=card["id"],
                    values=(card["effect"],),
                )
        if not self.tree.exists(item):
            item = "general"
        self.tree.selection_set(item)
        self.tree.focus(item)
        self.tree.see(item)
        self.show(item)
        self.draw()

    def select(self, _event):
        item = self.tree.selection()
        if item and item[0] != self.selection:
            target = item[0]
            if self.pending():
                try:
                    self.apply()
                except (ValueError, TypeError) as exc:
                    self.tree.selection_set(self.selection)
                    messagebox.showerror("Invalid fields", str(exc), parent=self.root)
                    return
                self.tree.selection_set(target)
                self.tree.focus(target)
            self.show(target)

    def show(self, item):
        self.selection = item
        self.form = None
        self.fields = {}
        for child in self.body.winfo_children():
            child.destroy()
        if self.doc is None:
            return
        eco = self.doc["economy"]
        parts = item.split(":")
        if item == "general":
            value = {k: v for k, v in eco.items() if k not in ("cells", "decks", "schema_version")}
            value["historical_period"] = self.doc["historical_period"]
            labels = self.doc["titles"]
        elif parts[0] == "cell":
            value = eco["cells"][int(parts[1])]
            labels = self.doc["cell_labels"][value["id"]]
        elif parts[0] == "card":
            value = eco["decks"][int(parts[1])]["cards"][int(parts[2])]
            labels = self.doc["card_labels"][value["id"]]
        else:
            ttk.Label(
                self.body, text="Select a cell or card, or use the Add/Remove controls."
            ).pack(anchor="w")
            return
        self.form = item
        ttk.Label(self.body, text="Properties", font=("Segoe UI", 13, "bold")).pack(
            anchor="w", pady=5
        )
        for key, val in value.items():
            options = KINDS if key == "kind" else EFFECTS if key == "effect" else None
            self.field(key, val, options=options, locked=key == "id" and item != "general")
        ttk.Label(self.body, text="Localized labels", font=("Segoe UI", 12, "bold")).pack(
            anchor="w", pady=5
        )
        for locale in LOCALES:
            self.field("label:" + locale, labels[locale])
        ttk.Button(
            self.body, text="Apply fields to draft", command=lambda: self.safe(self.apply)
        ).pack(anchor="w", pady=8)
        ttk.Label(
            self.body,
            text="Fields apply on selection change or save. Invalid intermediate drafts can be edited; export requires full validation.",
            wraplength=540,
        ).pack(anchor="w")
        self.draw()

    def field(self, key, val, *, options=None, locked=False):
        ttk.Label(self.body, text=key).pack(anchor="w")
        if type(val) is bool:
            var = tk.BooleanVar(value=val)
            ttk.Checkbutton(self.body, variable=var, text="Enabled").pack(anchor="w", pady=2)
        else:
            raw = json.dumps(val) if isinstance(val, list) else "" if val is None else str(val)
            var = tk.StringVar(value=raw)
            widget = (
                ttk.Combobox(self.body, textvariable=var, values=options, state="readonly")
                if options
                else ttk.Entry(
                    self.body, textvariable=var, state="readonly" if locked else "normal"
                )
            )
            widget.pack(fill="x", pady=2)
        self.fields[key] = (var, val)

    def apply(self):
        values = {}
        for key, (var, original) in self.fields.items():
            raw = var.get()
            if type(original) is int:
                values[key] = int(raw)
            elif type(original) is list:
                values[key] = json.loads(raw)
                if not isinstance(values[key], list):
                    raise ValueError("Rents must be a JSON list, e.g. [10, 20]")
            elif key in ("group", "deck", "target"):
                values[key] = raw.strip() or None
            else:
                values[key] = raw
        labels = {locale: values.pop("label:" + locale) for locale in LOCALES}
        eco = self.doc["economy"]
        parts = self.form.split(":")
        if self.form == "general":
            self.doc["historical_period"] = values.pop("historical_period")
            eco.update(values)
            self.doc["titles"] = labels
        elif parts[0] == "cell":
            eco["cells"][int(parts[1])] = values
            self.doc["cell_labels"][values["id"]] = labels
        else:
            eco["decks"][int(parts[1])]["cards"][int(parts[2])] = values
            self.doc["card_labels"][values["id"]] = labels
        self.dirty = True
        self.status.set("Fields applied. Validate before saving.")
        self.refresh(self.form)

    def new_id(self, kind, existing):
        name = simpledialog.askstring(
            "New " + kind, "Stable ID (a-z, 0-9, underscore):", parent=self.root
        )
        if name is None:
            return None
        if not ID.fullmatch(name) or name in existing:
            raise ValueError("Invalid or duplicate ID")
        return name

    def add_cell(self):
        if self.pending():
            self.apply()
        if self.doc is None:
            raise ValueError("Open an edition first")
        cells = self.doc["economy"]["cells"]
        if len(cells) >= 40:
            raise ValueError("40-cell authoring limit")
        name = self.new_id("cell", {c["id"] for c in cells})
        if name is not None:
            cells.append(
                dict(
                    id=name,
                    kind="rest",
                    group=None,
                    price=0,
                    build_cost=0,
                    rents=[],
                    tax=0,
                    deck=None,
                )
            )
            self.doc["cell_labels"][name] = dict.fromkeys(LOCALES, name)
            self.dirty = True
            self.refresh(f"cell:{len(cells) - 1}")

    def add_deck(self):
        if self.pending():
            self.apply()
        if self.doc is None:
            raise ValueError("Open an edition first")
        decks = self.doc["economy"]["decks"]
        if len(decks) >= 4:
            raise ValueError("4-deck authoring limit")
        name = self.new_id("deck", {d["id"] for d in decks})
        if name is not None:
            decks.append({"id": name, "cards": []})
            self.dirty = True
            self.refresh(f"deck:{len(decks) - 1}")

    def add_card(self):
        if self.pending():
            self.apply()
        parts = (self.selection or "").split(":")
        if parts[0] not in ("deck", "card"):
            raise ValueError("Select a deck or card first")
        decks = self.doc["economy"]["decks"]
        existing = {c["id"] for d in decks for c in d["cards"]}
        if len(existing) >= 64:
            raise ValueError("64-card authoring limit")
        name = self.new_id("card", existing)
        if name is not None:
            i = int(parts[1])
            cards = decks[i]["cards"]
            cards.append(
                dict(
                    id=name,
                    effect="credit",
                    amount=10,
                    final_amount=0,
                    target=None,
                    distance=0,
                    collect_start=False,
                    rent_multiplier=1,
                    utility_roll=False,
                    personalized=False,
                )
            )
            self.doc["card_labels"][name] = dict.fromkeys(LOCALES, name)
            self.dirty = True
            self.refresh(f"card:{i}:{len(cards) - 1}")

    def remove(self):
        if self.pending():
            self.apply()
        parts = (self.selection or "").split(":")
        if parts[0] not in ("cell", "card", "deck"):
            return
        if not messagebox.askyesno(
            "Remove item",
            "Remove selected item? References must be repaired before validation.",
            parent=self.root,
        ):
            return
        eco = self.doc["economy"]
        i = int(parts[1])
        if parts[0] == "cell":
            self.doc["cell_labels"].pop(eco["cells"].pop(i)["id"])
        elif parts[0] == "card":
            self.doc["card_labels"].pop(eco["decks"][i]["cards"].pop(int(parts[2]))["id"])
        else:
            for card in eco["decks"].pop(i)["cards"]:
                self.doc["card_labels"].pop(card["id"])
        self.dirty = True
        self.refresh()

    def move(self, step):
        if self.pending():
            self.apply()
        parts = (self.selection or "").split(":")
        if parts[0] == "cell":
            rows, i, prefix = self.doc["economy"]["cells"], int(parts[1]), "cell:"
        elif parts[0] == "card":
            rows, i, prefix = (
                self.doc["economy"]["decks"][int(parts[1])]["cards"],
                int(parts[2]),
                f"card:{parts[1]}:",
            )
        else:
            return
        j = i + step
        if 0 <= j < len(rows):
            rows[i], rows[j] = rows[j], rows[i]
            self.dirty = True
            self.refresh(prefix + str(j))

    def draw(self):
        self.canvas.delete("all")
        if not self.doc:
            return
        cells = self.doc["economy"]["cells"]
        n = len(cells)
        if not n:
            return
        w, h = max(100, self.canvas.winfo_width()), max(100, self.canvas.winfo_height())
        palette = {
            "a": "#d9b8a6",
            "b": "#a8c9d8",
            "c": "#cba7cb",
            "d": "#ebba79",
            "e": "#de938e",
            "f": "#eadb8d",
            "g": "#9ec7a0",
            "h": "#93aacb",
        }
        cols = min(8, n)
        rows = (n + cols - 1) // cols
        cw, ch = (w - 8) / cols, (h - 8) / rows
        for i, c in enumerate(cells):
            x, y = 4 + (i % cols) * cw, 4 + (i // cols) * ch
            fill = palette.get(c.get("group"), "#e2e5dc")
            active = self.selection == f"cell:{i}"
            self.canvas.create_rectangle(
                x,
                y,
                x + cw - 2,
                y + ch - 2,
                fill=fill,
                outline="#333" if active else "#c1c5b9",
                width=2 if active else 1,
                tags=(f"cell{i}",),
            )
            self.canvas.create_text(
                x + cw / 2,
                y + ch / 2,
                text=f"{i + 1}\n{c['id'][:12]}",
                width=max(10, cw - 4),
                font=("Segoe UI", 8),
                tags=(f"cell{i}",),
            )
            self.canvas.tag_bind(
                f"cell{i}", "<Button-1>", lambda _, j=i: self.tree.selection_set(f"cell:{j}")
            )


def launch():
    root = tk.Tk()
    Editor(root)
    root.mainloop()
