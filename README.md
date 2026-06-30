# Planificator Capital & Independență Financiară

Aplicație locală de previzionare a capitalului familiei, an de an, pornind de la cele
două fișiere Excel ale familiei. Răspunde la întrebarea centrală: **când câștigul anual
din capital depășește cheltuielile — adică momentul în care puteți ieși la pensie mai
devreme sau munci mult mai puțin.**

## Cum o deschizi

Două variante, ambele fără instalare:

1. **Dublu-click pe `index.html`** — se deschide direct în browser. Datele se salvează
   automat în browser-ul respectiv.
2. **Cu server local** (recomandat dacă vrei să o folosești pe mai multe dispozitive):
   ```
   node server.js
   ```
   apoi deschizi `http://localhost:8123`.

## Cele 5 zone de control

| Secțiune | La ce folosește |
|---|---|
| **⚙️ Configurare centrală** | Valoare de start, orizont (ani), inflație, randament capital, vârste, pensie, pragul independenței financiare. Tot ce setezi aici se aplică automat în toate previziunile. |
| **💶 Venituri & cheltuieli lunare de bază** | Cele 3 fluxuri: salarii, cheltuieli curente, **costuri investiții** (taxe, TVA, consultanță, abonamente, pierderi FX). Chiriile sunt la elemente personalizate. |
| **➕ Elemente personalizate** | Venituri/cheltuieli pe un **interval de ani**, grupate pe **categorii**: *Venit din investiții* (chirii), *Indemnizație*, *Aport de capital*, *Copii*, *Rate achiziții personale* (mașină, casă), *Rate achiziții investiții* (apartamente, terenuri), *Alte cheltuieli*. |
| **🔧 Evenimente de viață** | Alegi un eveniment (maternitate, part-time, demisie, mărire) și intervalul; restul se completează automat, iar sub card vezi în cuvinte ce se întâmplă. |
| **📈 Rezultate** | Graficul (capital, cheltuieli, venit din investiții + markerul independenței) și tabelul anual detaliat, cu coloana **Note** auto-populată și defalcarea cheltuielilor adiționale pe categorii. |

## Categorii de elemente

- **Venit din investiții (chirii)** — venit pasiv din proprietăți; **contează la pragul de independență**, alături de câștigul de capital.
- **Indemnizație / Alt venit** — venituri recurente (ex. indemnizație creștere copil).
- **Aport de capital** — injecție unică (o singură dată), ex. economii adăugate sau moștenire.
- **Copii** — cheltuieli cu copiii; generează automat note („Apare copil", „pleacă de acasă").
- **Rate achiziții personale** — credite pentru consum/uz propriu (mașină, casă de locuit).
- **Rate achiziții investiții** — credite pentru active care produc randament (apartamente, terenuri). Se adună la **„Ch. investiții"**, nu la cele adiționale.
- **Costuri investiții (flux de bază)** — taxe, TVA, abonamente comunități, consultanță, pierderi FX. Sunt cheltuieli reale care scad capitalul lichid.
- **Alte cheltuieli adiționale** — orice altceva.

## Cum modelezi situații concrete

- **Apartament cumpărat cu credit, pentru închiriere:** un element *Rate achiziții investiții*
  (rata lunară, pe durata creditului) + un element *Venit din investiții* cu chiria lunară.
- **Cumpărarea casei de locuit cu rată pe 30 ani:** „+ Adaugă element" → categoria
  *Rate achiziții personale*, sumă lunară, anii 1–30.
- **Apariția unui copil:** un element *Copii* 600/lună pe ~25 de ani (de la anul nașterii),
  opțional o *Indemnizație* pe primii 1–2 ani, plus un eveniment *Maternitate* (salariul scade).
- **Demisia unuia dintre voi:** „+ Adaugă eveniment" → *Demisie / oprire job* pe intervalul dorit.
- **Moștenire / bonus mare:** element *Aport de capital*, frecvență *O singură dată*, în anul respectiv.

## Modelul de calcul (an cu an)

```
Val. inițială[t]   = Val. finală[t-1]            (anul 1 = Valoarea de start)
fiecare flux[t]    = sumă_lunară × 12 × (1+inflație)^t × (1+creștere_reală)^t
Economii[t]        = Venituri − Cheltuieli
Val. rămasă[t]     = Val. inițială + Economii + Aporturi unice
Câștig capital[t]  = Val. INIȚIALĂ × randament
Val. finală[t]     = Val. rămasă + Câștig capital
Venit pasiv[t]     = Câștig capital + Chirii      (folosit pentru pragul de independență)
```

> Notă: câștigul de capital se calculează din **valoarea inițială de la începutul anului**
> (capitalul deja investit), nu din economiile/aporturile adăugate în cursul anului — o
> ipoteză mai prudentă și mai realistă.

## Două praguri diferite

Aplicația marchează pe grafic **două** momente, complementare:

1. **Independență financiară (marker portocaliu „IF")** — primul an în care **venitul din
   investiții** (câștigul de capital + chiriile) acoperă pragul ales în fiecare an de aici încolo:
   - *Cheltuieli de trai* (implicit): curente + adiționale (exclude costurile de investiții);
   - *Cheltuieli totale*: include taxe/costuri investiții și ratele pe credite investiționale.
   E definiția strictă, „nu mai trebuie să muncesc niciodată".

2. **Punct de redresare (marker violet)** — momentul realist al pensionării anticipate:
   dacă te oprești din muncă, capitalul **scade** o perioadă (rate + copii, fără salariu),
   atinge un **minim**, apoi se **redresează** și crește până la finalul vieții — pentru că
   între timp pleacă copiii, se termină ratele și **începe pensia**. E anul de la care
   capitalul total doar crește. Adesea vine cu mult înaintea independenței financiare
   stricte (sau chiar dacă aceea nu se atinge deloc).

## Pensia

În configurarea centrală setezi **pensia lunară** a gospodăriei și **vârsta** la care
începe (implicit 64). E venit automat, indexat cu inflația. De la vârsta pensionării,
**salariile se opresc automat** — pensia vine în locul lor.

## Nominal vs. „În banii de azi"

Comutatorul **În banii de azi** (lângă grafic) afișează totul în putere de cumpărare
reală, deflatând cu inflația: `valoare_reală[t] = valoare_nominală[t] / (1+inflație)^t`.
Util pe orizonturi lungi — ex. 28,9 mil € nominali la 65 de ani înseamnă ~2,26 mil € în
banii de azi. Anul independenței financiare e același în ambele moduri (raportul nu se
schimbă); ce se schimbă e că **cheltuielile apar aproape constante** (cresc doar real, nu
cu inflația), deci graficul devine mult mai ușor de interpretat.

Rulează `node test_engine.js` pentru a verifica invariantele motorului (câștigul din valoarea
inițială, venitul pasiv, defalcarea pe categorii, notele automate) și câteva valori calculate manual.

## Backup și scenarii

- **Salvează scenariu** (sus) — păstrează configurarea curentă sub un nume (ex. „Demisie
  la 40", „Cu casă", „Best case") și comuți între ele.
- **Export configurare (JSON)** — backup pe disc / mutare pe alt calculator.
- **Export CSV** — previziunea anuală pentru Excel.

## Fișiere

- `index.html`, `styles.css`, `app.js` — aplicația.
- `server.js`, `.claude/launch.json` — server local opțional.
- `test_engine.js` — testul de validare a invariantelor motorului.
