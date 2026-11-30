# Vidmo – technika i obciążenia w treningu siłowym

Autor i prawa autorskie: © Wojciech Wieczorek, BikeRC P.S.A.

Aplikacja w przeglądarce (telefon lub komputer), która z jednej kamery ocenia technikę **przysiadu** (high-bar, low-bar) i **martwego ciągu** (klasyczny, rumuński). Działa jak BikeRc Motion, ale pod ćwiczenia siłowe. Obraz nie opuszcza urządzenia – model pozy MediaPipe PoseLandmarker działa lokalnie.

Strona: https://wwieczor-commits.github.io/vidmo/

## Co liczy
- kąty kolana i biodra, pochylenie tułowia od pionu, głębokość przysiadu (biodro względem kolana), oderwanie pięt,
- położenie sztangi względem środka stopy (balans) i prędkość sztangi w fazie koncentrycznej, spadek prędkości w serii,
- szacunkowe obciążenia: moment w kolanie i biodrze (na nogę), ściskanie odcinka **L5/S1** z progami NIOSH 3400 / 6400 N,
- automatyczne liczenie powtórzeń, ocena każdego powtórzenia (dobra technika / do poprawy / wysokie ryzyko) i konkretna wskazówka korekty, często z wyliczonym zyskiem (np. „bliżej o 6 cm to ok. 550 N mniej na L5/S1”),
- **pewność pomiaru 0–100** (widoczność stawów, kadr, widok z boku, wielkość sylwetki, drgania, liczba klatek) z listą, co poprawić w nagraniu. Przy pewności poniżej 50 obciążenia nie są pokazywane.

Wymagane dane: ciężar sztangi, masa ciała, wzrost (zapamiętywane w telefonie).

## Model obciążeń (orientacyjny)
Quasi-statyczny model 2D w płaszczyźnie strzałkowej: masy i środki mas segmentów wg Wintera / de Levy, skala m/px z długości uda i podudzia oraz wzrostu, sztanga na barkach (przysiad; low-bar 6 cm niżej) lub w dłoniach (martwy ciąg). Ściskanie L5/S1 = moment zginający / 6 cm (ramię prostowników) + składowa osiowa ciężaru. Model pomija przyspieszenia i zgięcie odcinka lędźwiowego.

## Raport PDF
Po zakończeniu serii przycisk **📄 Raport** tworzy 2-stronicowy raport A4 (jsPDF, w przeglądarce): dane ćwiczącego, ocena serii, kluczowe wyniki, klatki z najniższej pozycji i z największym obciążeniem, najważniejsze korekty, tabela powtórzeń, wykresy (kolano, biodro, L5/S1, sztanga–stopa), pewność pomiaru i metodyka. Dodatkowo CSV (klatki + powtórzenia, separator `;`) i JSON.

## Telefon
- Kamera działa tylko przez HTTPS (GitHub Pages spełnia ten warunek).
- Dolny pasek: Kamera / Film / Seria / Głos / Raport. Seria z kamery startuje po odliczaniu 5 s.
- Wczytanie filmu z galerii (MP4 H.264; filmy HEVC z iPhone’a mogą nie działać w Chrome).
- Trener głosowy liczy powtórzenia i podpowiada korekty (`assets/coach.js`).
- Prywatność: tło rozmyte (domyślnie włączone).
- PWA: „Dodaj do ekranu głównego”.
- **Tryb demo** („Zobacz przykład”): animowana sylwetka z danymi syntetycznymi – do prezentacji bez siłowni. Raport z demo jest oznaczony jako dane przykładowe.

## Uruchomienie lokalnie
`python3 -m http.server 8000` → http://localhost:8000

Parametry testowe: `?nomodel=1` (bez ładowania modelu), `?nosw=1` (bez service workera), `?mp=local` (biblioteki z `assets/mediapipe/`).

## Marka
Kolory Vidmo: granat #0B1F3A, turkus #14D3C2, niebieski #3B6BF6; czcionka Poppins (SIL OFL). Logo w `assets/img/`.
