# Restoran HR van Replita (Render)

Ova grana (`selidba-render`) omogućava da aplikacija radi i van Replita. Na Replitu
se ponaša isto kao do sada: nova ponašanja se uključuju samo promenljivama okruženja.

## Šta je promenjeno

| Deo | Na Replitu (bez promene) | Van Replita |
|---|---|---|
| Web aplikacija | Isporučuje je platforma | Isporučuje je API server kada je podešen `STATIC_DIR` |
| Dokumenta i fotografije | Replit Object Storage | Trajni disk servera kada je podešen `UPLOADS_DIR` |
| Mejl obaveštenja | Replit veza sa Gmail-om | Resend kada su podešeni `RESEND_API_KEY` i `EMAIL_FROM` |
| Google Sheets | Replit veza | Ne radi; link se sakriva sa `VITE_HIDE_GOOGLE_SHEETS=1` |
| Prijava (Clerk) | Ključevi kojima upravlja Replit | Ključevi iz sopstvenog Clerk naloga |

## Promenljive okruženja

| Naziv | Obavezno | Opis |
|---|---|---|
| `DATABASE_URL` | da | PostgreSQL baza |
| `SESSION_SECRET` | da | **Ista vrednost kao na Replitu.** Iz nje se izvodi ključ kojim su podaci šifrovani |
| `HR_OWNER_EMAIL` | da | Mejl adresa vlasnika |
| `CLERK_PUBLISHABLE_KEY`, `VITE_CLERK_PUBLISHABLE_KEY` | da | Javni ključ iz Clerk naloga (ista vrednost u oba) |
| `CLERK_SECRET_KEY` | da | Tajni ključ iz Clerk naloga |
| `STATIC_DIR` | da | `artifacts/restoran-hr/dist/public` |
| `UPLOADS_DIR` | da | Folder na trajnom disku, npr. `/var/data/uploads` |
| `RESEND_API_KEY`, `EMAIL_FROM` | ne | Za mejl obaveštenja; `EMAIL_FROM` mora biti adresa na potvrđenom domenu |
| `VITE_HIDE_GOOGLE_SHEETS` | ne | `1` sakriva link ka stranici Google Sheets |

`VITE_*` vrednosti se ugrađuju pri izgradnji, pa posle njihove izmene treba ponovo izgraditi aplikaciju.

## Podešavanje servisa

Sve je opisano u `render.yaml` u korenu repozitorijuma: jedan web servis (Node 24),
PostgreSQL 16 i trajni disk od 1 GB, region Frankfurt.

## Prenos podataka sa Replita

1. Bazu izvesti alatom `pg_dump` iz produkcione Replit baze i uvesti u novu bazu.
2. Fajlove iz Replit Object Storage (folder `uploads`) prekopirati u `UPLOADS_DIR`.
   Za svaki fajl `<id>` potreban je i `<id>.json` sa sadržajem
   `{"contentType":"...","size":N}`; vrednosti postoje u zapisima dokumenata i zaposlenih.
3. Postaviti isti `SESSION_SECRET`.
4. Korisnici se ponovo registruju u novom Clerk nalogu istim mejl adresama.

## Šta još nije provereno

Izmene nisu izgrađene niti pokrenute pre slanja na GitHub: prva izgradnja na Renderu je i prva provera.
