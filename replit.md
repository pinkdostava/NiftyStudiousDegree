# Restoran HR

Privatna HR administracija restorana na srpskom jeziku latinicom, prilagođena računaru i telefonu.

## Product and scope

- Vlasnik sam upravlja podacima; početni obim je približno 30 zaposlenih i 5 sektora, bez tih ograničenja u aplikaciji.
- Prioritet: stvaran unos zaposlenih i sektora, mesečni raspored i proverljiva analitika. Raspored se pravi direktno u aplikaciji.
- Google Sheets povezivanje i uvoz nisu deo aplikacije. Dostavljena tabela služi samo kao vizuelni primer; raspored se unosi i uređuje u aplikaciji, a izvorna tabela se ne menja.
- U prikazu rasporeda po sektorima, radne smene idu redom po šifri; na kraju su slobodan dan, bolovanje, godišnji odmor i drugo odsustvo, tim redom.
- Nikada ne predstavljati demonstracione zaposlene kao stvarne. DEMO unos je izričita opcija, sa oznakama i odvojenim brisanjem.
- Lični podaci ne smeju biti na javnim stranicama. Plate vidi samo vlasnik; menadžer upravlja evidencijom bez iznosa plata, pregled je samo za čitanje.
- Broj dana odmora se podešava po zaposlenom i godini; ne pretpostavljati prava na odmor.
- Ne hardkodovati zakonske norme. Obračun zarade je interna procena, ne poreski ili zvanični obračun.
- U mesečnoj kvoti podrazumevano su četiri evidentirana slobodna dana po zaposlenom; vlasnik bira da li se višak ručno proverava, vodi kao neplaćen ili smanjuje kvotu narednog meseca. Novčani odbitak za neplaćeni višak ne računa se automatski — vlasnik unosi proverenu korekciju.

- Dnevni prag prekovremenog rada je podešen na 8,5 sati po zahtevu vlasnika i menja se kroz pravila.

## Run & Operate

- Managed workflows: `artifacts/api-server: API Server`, `artifacts/restoran-hr: web`.
- `pnpm run typecheck` — provera svih paketa.
- `pnpm --filter @workspace/api-spec run codegen` — OpenAPI klijent i validacioni modeli.
- `pnpm --filter @workspace/db run push` — razvojna šema; bez DDL pri pokretanju servera.
- Required runtime configuration: `DATABASE_URL`, `SESSION_SECRET`, `HR_OWNER_EMAIL`, managed Clerk configuration.
- `HR_OWNER_EMAIL` inicijalizuje vlasničko članstvo idempotentno u svakom okruženju. Identitet mora imati potvrđenu odgovarajuću email adresu; registracija sama ne odobrava pristup.

## Stack and locations

- pnpm, Node.js, TypeScript, React + Vite, Express, PostgreSQL, Drizzle, Clerk.
- `artifacts/restoran-hr/src/pages` — ekrani; `components` — obrasci i zajednički delovi.
- `artifacts/api-server/src/routes/hr*` — zaštićeni HR API.
- `artifacts/api-server/src/lib/hr*` — čuvanje, validacija, smene i računica.
- `lib/api-spec/openapi.yaml` — ugovor API-ja; nakon izmene obavezno codegen.
- `lib/db/src/schema/hr.ts` — šema baze.

## Important decisions

- Privatni zapisi, raspored i istorijski snimci su AES-GCM šifrovani na nivou aplikacije. Ključ je izveden iz `SESSION_SECRET`. Ne menjati/brisati taj secret bez kontrolisane migracije šifrovanih podataka; gubitak ključa znači gubitak pristupa postojećim zapisima.
- Sve izmene su transakcione i serijalizovane DB advisory zaključavanjem. Izmene zapisa i ćelija koriste verzije za detekciju konkurentnih izmena.
- Isti zaposleni može imati više radnih smena u jednom danu samo uz eksplicitnu potvrdu; planirana i stvarna vremena ne smeju da se preklapaju. Slobodan dan ili odsustvo ne može stajati uz radnu smenu. Sektor se čuva po raspoređenoj smeni, a osnovni sektor ostaje na profilu.
- Istorijske korekcije rasporeda dozvoljene su za datume unutar perioda zaposlenja, uključujući bivše/neaktivne zaposlene; trenutni i budući raspored i dalje poštuje status zaposlenog.
- Dodatno planirano vreme je odvojeno od stvarnih sati: povećava plan, ali se ne računa kao odrađeno niti kao prekovremeni rad dok se ne unesu stvarna vremena.
- Odobreno odsustvo kreira povezane ćelije samo na konfigurisanom skupu radnih dana. Menjati zahtev, ne direktno povezanu ćeliju. Zauzet plan se ne briše automatski.
- Stvarni sati postoje samo ako su upisana oba stvarna vremena. Pauza se odbija od ukupnog vremena; u nedostatku položaja pauze, noćni minuti se umanjuju srazmerno. Računica koristi lokalno zidno vreme i jasno navodi tu metodologiju.
- Za mesečnu platu puna ugovorena osnovica ostaje zaseban deo obračuna. Manjak prema mesečnom fondu sati odbija se od osnovice; višak fonda se ne isplaćuje samostalno. Dnevni prekovremeni sati posle praga 8,5 h, nakon prebijanja manjka, dodaju se mesečno plaćenima po osnovnoj satnici plus bonus za prekovremeni. Noćni rad dobija zaseban bonus, osim kada je već uključen u osnovnu zaradu po ugovoru. Satničari su već plaćeni za sve odrađene sate i nemaju dodatni bonus za prekovremeni ili noćni rad.
- CSV/Excel su izveštaji, JSON je poverljiv prenosivi izvoz za vlasnika, bez automatskog vraćanja podataka.
- Web auth koristi Clerk cookies, nikada ručne bearer tokene. Razvojni i produkcioni Clerk identiteti su odvojeni.
