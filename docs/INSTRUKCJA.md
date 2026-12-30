# BeltOps: instrukcja

[English version](GUIDE.md)

Dziennik treningowy na iPhone'a. Działa na Twoim komputerze w jednym kontenerze Dockera, a w telefonie jest ikoną na ekranie początkowym.
Opis Excela krok po kroku jest też w samym szablonie: zakładka Plan, „Pobierz szablon planu”.

## 1. Uruchomienie (raz)

Zainstaluj i włącz Docker Desktop. W Terminalu, w folderze z aplikacją:

    docker compose up -d --build

Otwórz http://localhost:8420 i ustaw 4-cyfrowy PIN. Zrób to **przed** krokiem 2.
Potem wgraj plan z Excela (rozdział „Plan w Excelu”) i wpisz swoją wagę: zakładka Postępy. Od wagi zależą kalorie.

Po restarcie komputera aplikacja wstanie razem z Dockerem (w Docker Desktop włącz start przy logowaniu).

## 2. Dostęp z iPhone'a (Tailscale)

1. Zainstaluj Tailscale na Macu i iPhonie, zaloguj oba na to samo konto.
2. Na Macu:

       tailscale serve --bg 8420

   Gdy Terminal nie zna polecenia `tailscale`:

       /Applications/Tailscale.app/Contents/MacOS/Tailscale serve --bg 8420

   Przy pierwszym razie Tailscale poprosi o włączenie HTTPS. Potem pokaże adres `https://….ts.net`.
3. Na iPhonie otwórz ten adres w Safari, wybierz Udostępnij, potem „Do ekranu początkowego”.
4. Uruchom aplikację z ikony i zaloguj się w niej.

Nie używaj `tailscale funnel` ani innego publicznego adresu: 4-cyfrowy PIN wystarcza tylko wtedy,
gdy do aplikacji docierają wyłącznie Twoje urządzenia.

## Gdy Mac śpi

Trening działa dalej, zapisuje się w telefonie i wysyła po odzyskaniu połączenia.
Połączenie jest potrzebne tylko do logowania, wgrania planu i pobrania Excela.

## Licznik i chata

Każdy zakończony trening (siłownia, BJJ, boks, inne) to jeden z 32 elementów chaty. Po 32 zaczyna się następna.
Przerwa niczego nie kasuje, tylko usunięcie treningu zabiera jego element.

## Narzędzia i „Pochwal się”

Sześć narzędzi zdobywasz raz i zostają na zawsze, nawet gdy potem usuniesz trening. Każde dokłada coś do chaty.
Trening, za który należało się narzędzie przed aktualizacją, też się liczy.
Chata, „Pochwal się” robi obrazek na relację albo post. Powstaje w telefonie i wychodzi tylko tam, gdzie go wyślesz.
Nie ma na nim wagi ciała, planu ani nazwiska.

## Trening na siłowni

- Rozruch: wiosła albo air bike, 3–5 minut. Odliczanie zapisuje się samo. Aplikacja pamięta ostatni wybór.
- Ćwiczenia na czas (np. planki) mają stoper pod seriami: 5 s na przygotowanie, sygnał przy celu, Stop zapisuje serię.
  Przy ćwiczeniach jednostronnych liczy obie strony i zapisuje krótszy czas. Wyłączysz to pod stoperem.
- Przerwa odlicza się między seriami jednego ćwiczenia, a po ostatniej serii nie.
- Podpowiedź ciężaru bierze pod uwagę ostatni trening. Komplet na górze zakresu i RPE do 8: następny ciężar.
  Gdy część serii była lżejsza: ten sam najwyższy ciężar w jednej serii więcej. Przy RPE 9–10 nic nie podpowiada.
- Pod seriami jest kolejka ćwiczeń. Dotknięte ćwiczenie zamienia się miejscem z następnym, tylko w tym treningu.
- Sauna to ostatni krok, po skakance. Odlicza 15 minut (albo 10 lub 20), także przy zablokowanym telefonie, ale bez sygnału.
  Nie wlicza się do czasu siłowni ani do kalorii. Zakończyć możesz też bez niej.
- Co ile kg są hantle na siłowni, ustawisz w zakładce Plan, „Gryf i kalorie”.

## Skakanka i interwały

Start, Stop i Wznów to jeden szeroki przycisk. Tak samo działa dotknięcie liczby albo lasu.
Osobne interwały (skakanka, tabata, boks albo własne czasy) włączysz z ekranu Dziś. Zapisane liczą się jako trening.
Sygnał przy zmianie pracy i przerwy wymaga włączonego dzwonka i odblokowanego ekranu.

## Filmy

Przycisk pojawia się przy ćwiczeniach z linkiem w Excelu. Na iPhonie otwiera aplikację YouTube.
Link dodasz też sam: Plan, dotknij ćwiczenia, „Link do filmu”.

## Plan w Excelu

1. Zakładka Plan, „Pobierz szablon planu”. W pliku są: Instrukcja, Przykład i pusty arkusz „Nowy”.
2. Wypełnij „Nowy”. Kolumna „Kontrola” pokazuje OK albo co poprawić.
3. Zakładka Plan, „Wgraj plan z Excela”, wybierz plik i arkusz. Aplikacja pokaże cały odczytany plan.
4. Sprawdź serie, powtórzenia i przerwy, dopiero potem dotknij „Użyj tego planu”. Wyniki z poprzednich planów zostają.

Plan trenera w innym układzie też zwykle się wczyta, jeśli ma kolumny: nazwa ćwiczenia, ciężar, powtórzenia, serie, przerwa.

| Pole | Co aplikacja rozumie |
|---|---|
| Powtórzenia | `10`, `8/12`, `8-12`, `8 do 12`, `10/10` (na stronę), `12 na stronę`, `3x10` |
| Czas | `30s`, `20/30s`, `30 sek`, `1 min`, `1:30` |
| Przerwa | `90s`, `60/90s`, `2 min`, `1-2 min`, `1:30`, samo `2` (minuty) |
| Ciężar | `RPE 7`, `@8`, `RIR 2`. Kilogramy z planu nie są wczytywane |
| Sprzęt | Sztanga, Hantle, Kettlebell, Masa ciała, Maszyna. Puste: zgaduje po nazwie |

Plik musi być zapisany jako `.xlsx`, bez hasła. Z Numbers i Arkuszy Google użyj eksportu do Excela.

## Excel dla trenera

Zakładka Plan, „Pobierz Excel dla trenera”. Arkusze:

- **Wyniki**: tydzień po tygodniu ciężar, powtórzenia, serie, RPE i Twoje uwagi. Gdy trening był w tygodniu dwa razy, widać ostatni.
- **Plan**: bieżący plan w układzie szablonu. Trener może go poprawić, a Ty wgrasz ten sam plik z powrotem.
- **Postępy**: pierwszy, najlepszy i ostatni wynik w każdym ćwiczeniu.
- **Serie**, **Aktywności i kalorie**, **Waga**: pełne listy z filtrami.

## Język

Aplikacja jest po polsku i po angielsku. Zmienisz to w zakładce Plan, „English version”, albo na ekranie logowania.
Wybór dotyczy tylko tego telefonu. W wybranym języku są też szablon, Excel dla trenera i komunikaty.
Nazwy ćwiczeń i Twoje uwagi zostają takie, jak je wpisano.

## Kalorie

Kalorie = (MET − 1) × waga × godziny, czyli wydatek ponad spoczynek. Wartości MET:

| Aktywność | MET | Źródło |
|---|---|---|
| Siłownia, serie 8–15 powt. | 3,5 | 2024 Compendium, 02054 |
| Skakanka, tylko czas skakania | 11,8 | 2024 Compendium, 15551 |
| BJJ lub boks, technika | 5,3 | 2024 Compendium, 15425 |
| BJJ lub boks, mieszany | 7,5 | wartość pośrednia |
| BJJ lub boks, mocne sparingi | 10,3 | 2024 Compendium, 15430 |

To szacunek. https://pacompendium.com

## PIN, kopie, aktualizacja

- PIN zmienisz w zakładce Plan. Po zalogowaniu telefon pamięta Cię 180 dni.
- Zapomniany PIN: `docker compose exec dad python -m app.reset_password`
- Kopia: zakładka Plan, „Pobierz kopię danych”. Serwer trzyma też 14 dziennych kopii w wolumenie:
  `docker compose cp dad:/data/kopie ./kopie`
- Aktualizacja po zmianie kodu: `docker compose up -d --build`. Dane zostają.
- Która wersja działa: zakładka Plan, na samym dole, albo w Terminalu `curl -s localhost:8420/api/me`.
- Nowa ikona na iPhonie: poczekaj na „Zsynchronizowane” na ekranie Dziś, usuń starą ikonę,
  otwórz adres `https://….ts.net` w Safari i znów wybierz „Do ekranu początkowego”. Zaloguj się PIN-em.
- **Nie używaj** `docker compose down -v`: `-v` kasuje dane.

## Gdy coś nie działa

| Objaw | Co zrobić |
|---|---|
| Aplikacja na telefonie się nie otwiera pierwszy raz | Sprawdź, czy na Macu i iPhonie włączony jest Tailscale oraz czy działa Docker Desktop |
| Widać starą wersję | Otwórz aplikację, zamknij i otwórz jeszcze raz. Albo zakładka Plan, na dole „Wczytaj nową wersję” |
| „W telefonie bezpieczne, na komputer nie weszło” | Nic nie zginęło. Zaktualizuj kontener i otwórz aplikację ponownie |
| „Nie znaleziono planu” | Porównaj nagłówki kolumn z szablonem |
| „Za dużo prób” | Po 5 złych PIN-ach blokada trwa od 1 minuty do godziny |
| Port 8420 jest zajęty | Zmień pierwszą liczbę w `ports` w `docker-compose.yml`, np. `127.0.0.1:8421:8420` |
| Pusta aplikacja po przebudowie | Nie zapisuj nic na komputerze, zaloguj się telefonem. Telefon odda nowej bazie wszystko, co pamięta |

Dziennik zdarzeń serwera: `docker compose logs --tail 50`.
