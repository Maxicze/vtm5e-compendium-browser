# W.o.D.5e Compendium Browser & XP Shop

Moduł do Foundry VTT v13 (system **wod5e**). Wygodna przeglądarka wszystkiego, co jest w kompendiach Wampira 5e,
oraz sklep, w którym wydaje się punkty doświadczenia według zasad z podręcznika.

## Przeglądarka

- **Otwieranie:** przycisk **Przeglądarka kompendium** na górze zakładki Przedmioty (Items).
- Kategorie w rozwijanym menu **Kategorie** obok wyszukiwarki (jak w sklepie internetowym): Klany, Dyscypliny i rytuały, Typy Drapieżnictwa, Moc Krwi, **Zalety**, **Zaplecze**, **Wady**, Karty Fabuły (Powiązania Fabularne i Linie Krwi), Podręczniki.
- Filtry po lewej: każdy zaznacza się i odznacza osobno, więc można łączyć kilka naraz, np. **Zalety i Wady** albo Animalizm i Nadwrażliwość. Są to: kategorie, Dyscyplina, poziom 1–5 i opis Dyscypliny,
  grupa (folder), liczba kropek, konkretne Powiązanie Fabularne lub Linia Krwi i ich poziom, **źródło (książka)**.
- Sortowanie (u góry po prawej): grupami, A–Z, po poziomie/kropkach, po źródle i stronie. Wyszukiwanie jest ogólne: szuka we wszystkich kategoriach naraz (po polsku i angielsku, opcjonalnie w opisach), a w filtrach po lewej można zawęzić wyniki do jednej kategorii.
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
  otwiera się sam, a do historii trafia startowe PD z podręcznika (Dziecię i Słaba Krew 0, Nowonarodzony 15, Ancilla 35).
- Zakładka **Cechy**: Atrybuty, Umiejętności, Specjalizacje, Dyscypliny i Moc Krwi z ceną następnej kropki.
- W zakładkach Dyscyplin, Zalet, Powiązań Fabularnych i Linii Krwi każdy wpis ma cenę dla tej postaci albo powód, dla którego nie da się go kupić
  (za mały poziom Dyscypliny, brak Amalgamatu, postać już to ma, Wady nie są kupowane za PD poza Wadą zakorzenionej Dyscypliny).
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
| Atut (Zaleta, Zaplecze, poziom Powiązania Fabularnego lub Linii Krwi) | 3 za kropkę |
| Moc Krwi | nowy poziom × 10 |

Ograniczenia z podręcznika:
- **Moc Krwi** nie przekroczy maksimum dla pokolenia z karty (s. 214: 13.–12. pokolenie 3, 11.–10. 4, 9. 5 … 4. 10;
  Słaba Krew 0, s. 215). Wyżej tylko przez diablerie i zmianę pokolenia na karcie.
- **Słaba Krew** kupuje tylko Alchemię Słabej Krwi i Dyscypliny, w których ma już kropki (np. z Bliskości Dyscypliny).
- **Wada zakorzenionej Dyscypliny** (Tattered Façade s. 108): jedyna Wada, którą bierze się w sklepie (0 PD, za zgodą
  Narratora). Wymaga co najmniej 3 kropek w tej Dyscyplinie, postać może mieć tylko jedną, a zwykle tylko dla Dyscypliny
  klanowej (Pariasów to nie dotyczy). Odblokowuje dodatkowe moce o łącznym poziomie 3, bez podnoszenia poziomu
  Dyscypliny: każda kosztuje poziom mocy × mnożnik Dyscypliny (np. Ventrue: moc 1. poziomu Dominacji za 5 PD).
  Moce kupione w ten sposób nie zajmują miejsc z kropek Dyscypliny.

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
await api.pick(spec);                        // okno wyboru dla kreatora postaci (wady, zalety, dyscypliny, moce)
```

## Kreator postaci

Gdy aktywny jest też `vtm5e-character-wizard` (Ver. 2.2.0+), kreator wybiera Wady, Zalety, Dyscypliny i moce w oknie
sklepu ograniczonym do jednej zakładki, z budżetem darmowych kropek (np. 2 kropki Wad, 7 kropek Zalet,
Dyscypliny klanowe ●● i ●). Bez sklepu kreator działa sam, na własnych formularzach.
