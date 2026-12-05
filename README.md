# Maxicze's VtM5e Compendium Browser & XP Shop

Moduł do Foundry VTT v13 (system **wod5e**). Wygodna przeglądarka wszystkiego, co jest w kompendiach Wampira 5e,
oraz sklep, w którym wydaje się punkty doświadczenia według zasad z podręcznika.

## Przeglądarka

- **Otwieranie:** przycisk **Przeglądarka kompendium** na górze zakładki Przedmioty (Items).
- Zakładki: Klany, Dyscypliny i rytuały, Typy Drapieżnictwa, Moc Krwi, Zalety/Zaplecze/Wady, Karty Fabuły.
- Filtry: Dyscyplina (np. tylko Animalizm), poziom 1–5 i opis Dyscypliny, rodzaj (Zalety / Zaplecze / Wady),
  grupa (folder), liczba kropek, konkretna Karta Fabuły i jej poziom, **źródło (książka)**.
- Sortowanie: grupami, A–Z, po poziomie/kropkach, po źródle i stronie. Wyszukiwanie po polsku i angielsku (opcjonalnie w opisach).
- **PL / EN** w nagłówku. W widoku polskim wpisy bez polskiego tłumaczenia (np. Gehenna War) są pokazywane po angielsku,
  z oznaczeniem **EN** (można je ukryć).
- Opis z przyciskiem **Otwórz źródło** (PDF na właściwej stronie, z modułu `maxicze-vtm5e-zasoby`).
  Każdy wpis można przeciągnąć na kartę postaci.
- Kompendia są czytane **przy pierwszym otwarciu**: każde kompendium przedmiotów wod5e, także dodane później
  (nowe podręczniki, nowe moduły). Nic nie trzeba zmieniać w kodzie sklepu. Ukryte tagi opisuje
  [KOMPENDIA-TAGI.md](KOMPENDIA-TAGI.md).

## Sklep PD

- **Otwieranie:** link **Sklep PD** obok wbudowanego „Spend Experience” w zakładce Doświadczenie karty wampira,
  albo wybór postaci w nagłówku przeglądarki. Po skończeniu kreatora postaci (`vtm5e-character-wizard`) sklep
  otwiera się sam, a do historii trafia startowe PD z podręcznika (Nowonarodzony 15, Ancilla 35).
- Zakładka **Cechy**: Atrybuty, Umiejętności, Specjalizacje, Dyscypliny i Moc Krwi z ceną następnej kropki.
- W zakładkach Dyscyplin, Zalet i Kart Fabuły każdy wpis ma cenę dla tej postaci albo powód, dla którego nie da się go kupić
  (za mały poziom Dyscypliny, brak Amalgamatu, postać już to ma, Wady nie są kupowane za PD).
- Wszystko trafia najpierw do **koszyka** (zapisany na postaci, więc plan przetrwa zamknięcie okna). Koszty liczą się
  po kolei: dwie kropki Animalizmu to 2×7, potem 3×7. Kolejność można zmieniać. Przy kropce Dyscypliny w koszyku
  wybiera się moc, którą ta kropka daje.
- **Kup** pokazuje podsumowanie do potwierdzenia. Każdy zakup zapisuje się jako wydatek („Sklep: …”, wartość ujemna)
  w historii doświadczenia systemu, tej samej co przy „Spend Experience”.

### Koszty (podręcznik główny, Koszty Cech)

| Cecha | Koszt |
|---|---|
| Atrybut | nowy poziom × 5 |
| Umiejętność | nowy poziom × 3 |
| Nowa Specjalizacja | 3 |
| Dyscyplina klanowa | nowy poziom × 5 |
| Inna Dyscyplina | nowy poziom × 7 |
| Dyscyplina Pariasa | nowy poziom × 6 |
| Rytuał Magii Krwi / Ceremonia Zapomnienia | poziom × 3 |
| Formuła słabej krwi | poziom × 3 |
| Atut (Zaleta, Zaplecze, poziom Karty Fabuły) | 3 za kropkę |
| Moc Krwi | nowy poziom × 10 |

Narrator może zmienić tabelę (Ustawienia modułu → **Sklep: koszty PD**) i pozwolić na zakupy na minusie.
Dyscypliny klanowe wynikają z klanu na karcie; dla klanu, którego sklep nie rozpozna, albo przy zasadach domowych
można je ustawić ręcznie (ołówek w zakładce Cechy).

## API

```js
const api = game.modules.get("vtm5e-compendium-browser").api;
api.open();                                  // przeglądarka
api.open({ category: "discipline", discipline: "animalism" });
api.shop(actor);                             // sklep dla postaci
api.reload();                                // wczytaj kompendia od nowa
```
