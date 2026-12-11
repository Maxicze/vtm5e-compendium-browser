# Ukryte tagi dla przeglądarki kompendium i sklepu PD

Moduł `vtm5e-compendium-browser` (W.o.D.5e Compendium Browser & XP Shop) przy pierwszym otwarciu
sam przegląda **wszystkie** kompendia przedmiotów (Item) systemu wod5e. Nowe podręczniki i nowe pakiety
pokażą się bez zmian w kodzie sklepu. Większość rzeczy zgaduje sam (typ przedmiotu, `featuretype`,
kropki w nazwie, „Wada:”, „Amalgamat:”), ale tagi poniżej pozwalają to powiedzieć wprost i sklep wtedy
się nie myli. Wszystkie tagi są **opcjonalne** i niewidoczne dla graczy.

---

## Polecenie do wklejenia Claude'owi, który buduje kompendia (`maxicze-vtm5e-zasoby`)

> Przy budowaniu kompendiów (`build-zasoby.cjs` w `B:\Claude\FoundryRelated\Zasoby\kompendium-pl-zrodla`)
> dodawaj każdemu przedmiotowi ukryte tagi dla przeglądarki i sklepu PD według pliku
> `B:\Claude\FoundryRelated\Moduly\vtm5e-compendium-browser\KOMPENDIA-TAGI.md` (sekcje „Tagi pakietu”,
> „Tagi przedmiotu”, „Nowy podręcznik”). Zasady:
> 1. Nie zmieniaj istniejących flag (`source`, `mirror`, `loresheet`, `loresheetPage`, `disciplineIntro`,
>    `gehennaWar`) ani id przedmiotów. Tagi dopisuj w `flags["maxicze-vtm5e-zasoby"].browser`.
> 2. Polski i angielski odpowiednik mają mieć **ten sam** `browser.ruleId` (albo to samo id przedmiotu /
>    `mirror`, jak teraz). Po tym sklep paruje wpisy, a wpisy bez polskiego odpowiednika pokazuje po angielsku.
> 3. Każdy nowy podręcznik dopisz do `scripts/books.json` (klucz = `source.book`) i daj jego wpisom
>    `flags["maxicze-vtm5e-zasoby"].source = { book, page, pdf }`.
> 4. Każdej Wadzie (także Wadom Zaplecza, np. „Wada: (•) Nędzarz”) daj `browser.kind: "flaw"`, a grupę opisz w `browser.group`.
>    Uzupełniaj `browser.dots` dla Zalet/Zaplecza o zmiennej liczbie kropek (lista, np. `[2, 3]` dla „•• lub •••”), `browser.amalgam` dla mocy
>    z Amalgamatem, `browser.clans` dla Powiązań Fabularnych, Linii Krwi i Zalet tylko dla wybranych klanów oraz
>    `browser.purchasable: false` dla wpisów, których nie kupuje się za PD.
> 5. Nowy rodzaj pakietu (np. nowe Dyscypliny, nowe Zalety) dodaj jak dotąd do `module.json` z
>    `flags.lang: "pl" | "en"` i nazwą zaczynającą się od `pl-` / `en-`.
> 6. Po zbudowaniu uruchom `testy/lustro.cjs` i sprawdź, że każdy wpis z `browser.ruleId` ma parę
>    w drugim języku albo `browser.noTranslation: true`.

---

## Tagi pakietu (w `module.json`, `packs[].flags`)

| Tag | Wartość | Znaczenie |
|---|---|---|
| `lang` | `"pl"` / `"en"` | Język pakietu. Bez tego sklep patrzy na przedrostek nazwy `pl-` / `en-`; pakiet bez języka pokazuje się w obu widokach. |
| `vtmBrowser` | `false` / `"handbooks"` | `false`: pakiet pomijany przez przeglądarkę (np. makra, notatki MG). `"handbooks"`: pakiet dzienników (JournalEntry) z podręcznikami do zakładki Podręczniki. |

## Tagi przedmiotu (`flags["maxicze-vtm5e-zasoby"].browser`)

| Tag | Przykład | Znaczenie |
|---|---|---|
| `ruleId` | `"core:merit:iron-gullet"` | Ten sam identyfikator w PL i EN, służy do parowania tłumaczeń. |
| `category` | `"advantage"` | Zakładka przeglądarki: `clan`, `discipline`, `predator`, `bloodPotency`, `advantage`, `loresheet` (Powiązanie Fabularne, dostępne dla wszystkich), `bloodline` (Linia Krwi: bycie potomkiem klanu, kupowana jak poziom Powiązania Fabularnego, osobna zakładka obok), `handbook` (dziennik podręcznika, patrz niżej), `none` (ukryj). |
| `kind` | `"merit"` | Dla `advantage`: `merit`, `background`, `flaw`. **Każda Wada ma `flaw`**, także Wady Zaplecza (np. „Wada: (•) Nędzarz” to `flaw`, a to, że należy do Zaplecza/Zasobów, opisuje `group`). Nazwa zaczynająca się od „Wada:”/„Flaw:” i tak liczy się jako Wada. Dla `discipline`: `power`, `ritual`, `ceremony`, `formula`, `intro` (opis Dyscypliny). Dla `clan`: `bane` (Klątwa klanu, flaga `clanBane.clan`) i `baneVariant` (Alternatywna Klątwa, flaga `baneVariant.clan`); obie z `clans: ["<klucz>"]` i `purchasable: false`. Nie ma ich na liście, są w karcie swojego klanu (dopasowanie po kluczu klanu, a bez niego po folderze klanu). |
| `dotChoices` (w `dots`) | `[2, 3]` | Dla wpisów typu „•• lub •••”: lista dozwolonych kropek. |
| `discipline` | `"animalism"` | Klucz Dyscypliny z wod5e (`animalism`, `auspex`, `celerity`, `dominate`, `fortitude`, `obfuscate`, `potence`, `presence`, `protean`, `sorcery`, `oblivion`, `alchemy`, `rituals`, `ceremonies`). |
| `level` | `3` | Poziom mocy / rytuału / formuły / Mocy Krwi. |
| `dots` | `2` albo `[1, 3]` albo `{ "min": 1, "max": 5 }` albo `0` | Koszt w kropkach. Lista = dozwolone wartości, zakres = dowolna wartość z zakresu. `0` = wpis bez kropek (Zalety i Wady słabej krwi): widoczny, ale nie do kupienia za PD. |
| `amalgam` | `{ "discipline": "dominate", "level": 3 }` | Wymagany Amalgamat. Sklep nie pozwoli kupić mocy bez niego. |
| `requires` | `[{ "trait": "skill", "key": "occult", "level": 3 }]` | Inne wymagania (`attribute`, `skill`, `discipline`, `bloodPotency`); sklep pokaże ostrzeżenie. Wymagana moc: `{ "trait": "power", "name": "Mask of a Thousand Faces", "ruleId": "core:power:…" }` (`name` = nazwa angielska, `ruleId` opcjonalny, ale pewniejszy). Wybór „X albo Y”: `{ "trait": "power", "anyOf": [{ "name", "ruleId" }, …] }` (wystarczy jedna). Tej mocy sklep wymaga twardo, jak Amalgamatu: postać musi ją mieć albo mieć ją wcześniej w koszyku. |
| `clans` | `["toreador"]` | Tylko dla tych klanów (Linie Krwi zawsze; dla nich to twarda blokada) (klucze jak w kreatorze: `brujah`, `gangrel`, `malkavian`, `nosferatu`, `toreador`, `tremere`, `ventrue`, `banuhaqim`, `hecata`, `lasombra`, `ministry`, `ravnos`, `salubri`, `tzimisce`, `caitiff`, `thinblood`). |
| `group` | `"Zaplecze / Sprzymierzeńcy"` | Nagłówek grupy na liście (zamiast ścieżki folderów). |
| `tags` | `["schronienie", "mityczne"]` | Dodatkowe słowa do wyszukiwania i filtrowania. |
| `purchasable` | `false` | Wpis tylko do czytania (nie da się go dodać do koszyka). |
| `xpCost` | `6` | Stały koszt w PD zamiast liczonego z zasad (np. wyjątki z dodatków). |
| `original` | `"Iron Gullet"` | Oryginalna angielska nazwa, kiedy nie ma jej w nawiasie w nazwie. |
| `noTranslation` | `true` | Świadomie brak polskiego odpowiednika (sklep pokaże wpis angielski w widoku polskim). |
| `hidden` | `true` | Nie pokazuj w przeglądarce. |

Przykład (Zaleta z polskiego pakietu):

```json
"flags": {
  "maxicze-vtm5e-zasoby": {
    "source": { "book": "pl-core", "page": 181, "pdf": 183 },
    "mirror": "abcdEFGHijklMNOP",
    "browser": {
      "ruleId": "core:merit:iron-gullet",
      "category": "advantage",
      "kind": "merit",
      "dots": 3,
      "group": "Zalety / Żerowanie",
      "tags": ["żerowanie"]
    }
  }
}
```

## Dzienniki podręczników (zakładka Podręczniki)

Dziennik (JournalEntry) w pakiecie z `vtmBrowser: "handbooks"` dostaje:

```json
"flags": { "maxicze-vtm5e-zasoby": { "browser": {
  "ruleId": "handbook:core", "category": "handbook", "kind": "book",
  "book": "pl-core", "title": "Wampir: Maskarada – Podręcznik Podstawowy (2019)", "short": "Podręcznik Podstawowy",
  "purchasable": false
} } }
```

`book` to klucz z `books.json`. Książka z wpisem w `books.json` otwiera się w przeglądarce PDF (z numerem strony),
książka znana tylko z dziennika otwiera ten dziennik. Lista łączy oba źródła, więc nic nie jest wpisane na sztywno.

## Nowy podręcznik (`scripts/books.json` w `maxicze-vtm5e-zasoby`)

```json
"pl-camarilla": {
  "lang": "pl",
  "title": "Wampir: Maskarada – Camarilla",
  "short": "Camarilla",
  "file": "modules/maxicze-vtm5e-zasoby/podreczniki/pl-camarilla.pdf",
  "offset": 2
}
```

`short` jest nazwą książki w filtrze „Źródło” w przeglądarce. Książki, których nie ma w `books.json`, też
się pokażą, ale z nazwą z pola `system.source.book`.
