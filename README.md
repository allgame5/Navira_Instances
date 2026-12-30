# Navira Instances

Die Instanzen für den [Navira Launcher](https://github.com/allgame5/Navira). Der Launcher lädt zuerst nur die kleine Liste
`dist/index.json` und die Dateien einer Instanz erst, wenn sie jemand installiert.

| Ordner | Inhalt |
| --- | --- |
| `modules/` | Bausteine: je Datei eine Gruppe von Mods |
| `instances/` | je Datei eine Instanz, setzt Bausteine zusammen |
| `defaults.json` | gilt für jede Instanz, die nichts anderes angibt |
| `dist/` | fertiger Katalog für den Launcher, **wird erzeugt, nicht von Hand ändern** |

`modules/base.json` ist das Fundament jeder Instanz: die Fabric API und NaviraCORE. NaviraSOCIALS und NaviraMENUS stehen in
`modules/navira.json` und lassen sich einzeln abschalten, NaviraCORE bleibt dabei erhalten.

## Was von selbst passiert

Die Action baut `dist/` nach jeder Änderung und jede Stunde neu:

- Erscheint eine neue Version einer Mod, trägt sie Adresse und Prüfsumme ein. Die Instanz bekommt eine neue `revision`,
  daran erkennt der Launcher, dass sich etwas geändert hat.
- Erscheint ein neues Minecraft, legt sie die Instanz an, sobald alle Mods mit `"required": true` dafür da sind.
- Ist Modrinth nicht erreichbar, bleibt der letzte Stand.

## Eine Mod hinzufügen

In einen Baustein eintragen, zum Beispiel in `modules/performance.json`:

```json
{ "mods": [{ "modrinth": "sodium" }, { "modrinth": "lithium" }] }
```

Damit alle Instanzen ihn bekommen, `"performance"` in `defaults.json` bei `modules` ergänzen.

- `modrinth`: Name aus der Adresse der Projektseite. Gibt es die Mod für eine Version nicht, wird sie dort weggelassen.
- `github` und `file`: Datei aus dem neuesten Release, nur aus Repositories von `allgame5`.
- `from` und `to`: erste und letzte Minecraft-Version, für die die Mod passt. Bei einem neuen Minecraft `to` anheben.
- `required`: Ohne diese Mod wird die Instanz nicht angeboten.

## Eine Instanz ändern oder hinzufügen

Der Dateiname ist die Kennung und darf sich später nicht ändern. Nötig ist nur `minecraft`:

```json
{
  "minecraft": "1.21.4",
  "name": "Navira PvP",
  "subtitle": { "de": "Für schnelle Kämpfe.", "en": "For fast fights." },
  "modules": ["base", "navira", "performance"],
  "image": "city"
}
```

Bilder: `campfire`, `bridge`, `city`, `camp`, `coral`, `bamboo`, `autumn`, `dropper`. Weitere Angaben: `loader`,
`loaderVersion`, `published`.

Prüfen vor dem Hochladen: `node --test && node scripts/build.mjs --check`
