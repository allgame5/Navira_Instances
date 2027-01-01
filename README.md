# Navira Instances

Die Instanzen für den [Navira Launcher](https://github.com/allgame5/Navira). Der Launcher lädt zuerst nur die kleine Liste
`dist/index.json` und die Dateien einer Instanz erst, wenn sie jemand installiert.

| Ordner | Inhalt |
| --- | --- |
| `modules/` | Bausteine: je Datei eine Gruppe von Mods |
| `presets/` | Voreinstellungen: Grafik, Tasten, Speicher und Einstellungen der Mods |
| `packs/` | eigene kleine Ressourcenpakete |
| `instances/` | je Datei eine Instanz, setzt Bausteine zusammen |
| `defaults.json` | gilt für jede Instanz, die nichts anderes angibt |
| `dist/` | fertiger Katalog für den Launcher, **wird erzeugt, nicht von Hand ändern** |

## Bausteine

| Datei | Mods |
| --- | --- |
| `base.json` | Fabric API |
| `navira.json` | NaviraCORE (Pflicht), NaviraSOCIALS, NaviraMENUS, Navira Client |
| `graphics.json` | Sodium, Iris für Shader und Sodium Extra. Steht vorne, damit andere Mods kein Sodium erzwingen, das Iris nicht kennt |
| `world.json` | neue Landschaften, Biome, Dörfer und Bauwerke. Nur für Navira Realismus |
| `realism.json` | Shader, 128x-Texturen, Fernsicht, Physik, Animationen und Klang. Nur für Navira Realismus |
| `performance.json` | alles andere für mehr FPS und weniger RAM |

Welche Mod in welcher Version in welcher Instanz steckt und warum eine fehlt, steht in [`dist/MODS.md`](dist/MODS.md).

## Was von selbst passiert

Die Action läuft nach jeder Änderung und jede Stunde:

1. **Auswählen:** Sie sucht zu jeder Mod die neueste Version, die zu Minecraft **und** zu allen anderen Mods passt. Dafür liest
   sie die Angaben in den Jars, holt Abhängigkeiten dazu und nimmt notfalls eine ältere Version. Was nicht passt, bleibt weg.
2. **Starten:** Jede geänderte Instanz wird mit dem Code des Launchers wirklich gestartet und lädt eine Welt.
3. **Veröffentlichen:** Erst dann kommt sie nach `dist/`. Stürzt sie ab, gilt weiter der letzte funktionierende Stand.

Neue Mod-Versionen und neue Minecraft-Versionen kommen so von selbst an. Andere Branches als `main` testen nur.

## Eine Mod hinzufügen

In einen Baustein eintragen:

```json
{ "modrinth": "lithium" }
```

- `modrinth`: Name aus der Adresse der Projektseite. Abhängigkeiten kommen von selbst dazu.
- `github` und `file`: Datei aus dem neuesten Release, nur aus Repositories von `allgame5`.
- `type`: `resourcepack` oder `shader`, wenn es keine Mod ist. Dazu gehört `as`, der Dateiname im Spiel. Er bleibt bei Updates gleich,
  damit die Auswahl in `resourcePacks` und `iris.properties` weiter stimmt.
- `local`: eigenes Paket aus `packs/` statt einer Datei von Modrinth.
- `from` und `to`: erste und letzte Minecraft-Version, für die die Mod passt. Bei einem neuen Minecraft `to` anheben.
- `skip`: Liste von Minecraft-Versionen, in denen die Mod wegbleibt, etwa weil sie dort abstürzt.
- `disabled`: Liegt bei, ist am Anfang aber ausgeschaltet. Einschalten geht im Launcher unter Browse → Installiert.
- `required`: Ohne diese Mod wird die Instanz nicht angeboten.

Weiter oben steht, was wichtiger ist: Vertragen sich zwei Mods nicht, bleibt die untere weg.

## Voreinstellungen

Jeder Ordner in `presets/` ist ein Satz Voreinstellungen. `standard` gilt für jede Instanz (steht in `defaults.json`).

```
presets/standard/
  preset.json      Speicher, Java und die Einstellungen von Minecraft
  config/          Einstellungen der Mods, so wie sie im Ordner config der Instanz liegen
```

```json
{
  "ramMb": 4096,
  "jvmArgs": "-XX:+UseZGC",
  "options": { "renderDistance": "12", "fov": "0.5", "key_key.sprint": "key.keyboard.r" }
}
```

- Alles darin ist freiwillig. Die Namen in `options` sind die aus der `options.txt` von Minecraft.
- **So geht es am einfachsten:** Im Launcher eine Instanz starten, alles einstellen, beenden, den Ordner öffnen und die Zeilen aus
  `options.txt` und die Dateien aus `config/` hierher übernehmen. Nur eintragen, was vom Standard abweichen soll.
- Mehrere Sätze für eine Instanz: `"presets": ["standard", "pvp"]`, der spätere gewinnt. Einzelne Werte gehen auch direkt in der Datei
  der Instanz: `"preset": { "ramMb": 6144 }`.

Voreinstellungen gelten nur am Anfang: Speicher und Java beim Installieren, `options` beim ersten Start. Hat jemand im Launcher schon
gemeinsame Minecraft-Einstellungen, gehen diese vor. Dateien aus `config/` kommen auch bei installierten Instanzen an, aber nur, solange
weder der Spieler noch die Mod sie geändert hat. Auf PCs mit wenig Speicher nimmt der Launcher weniger als `ramMb`.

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

`"without": ["name"]` lässt einzelne Mods aus den Bausteinen weg.

Bilder: `campfire`, `bridge`, `city`, `camp`, `coral`, `bamboo`, `autumn`, `dropper`. Weitere Angaben: `loader`,
`loaderVersion`, `published`, `presets`, `preset`.

## Navira Realismus

`navira-realism` ist für Bilder gemacht, nicht für FPS. Sie steht auf Minecraft 26.3, weil dort alles zusammenpasst.

- **Shader:** Photon ist an. Complementary Unbound und Bliss liegen bei, umschalten geht im Spiel unter Optionen → Grafik → Shader Packs.
  Auf einem Mac läuft Photon nicht, dort Complementary Unbound nehmen.
- **Texturen:** ModernArch in 128x mit Tiefenwirkung, dazu Fresh Animations für Tiere und Monster und Enhanced Audio.
  `packs/navira-texturen.zip` ersetzt eine 1×1 große Glas-Textur, die sonst die Mipmaps aller Blöcke abschaltet.
- **Welt:** Tectonic, Terralith, Geophilic und mehrere Mods für Bauwerke. Sie wirken nur in **neuen** Welten und Gebieten.
- **Fernsicht:** Distant Horizons berechnet die Ferne nach und nach, am Anfang dauert das einige Minuten.
- **Minecraft-Version wechseln:** `minecraft` in `instances/navira-realism.json` ändern, sobald es Photon, ModernArch, Tectonic, Terralith und
  Distant Horizons dafür gibt. Fehlt etwas davon, behält der Katalog den letzten Stand. Alte Welten vorher sichern.

Prüfen vor dem Hochladen: `node --test && node scripts/build.mjs --check`
