export type AssistantToolDefinition = {
  name: string;
  description: string;
  input_schema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
    additionalProperties: false;
  };
};

const periodProperties = {
  month: { type: "string", description: "Mesec u formatu GGGG-MM. Koristi se umesto datuma od/do." },
  fromDate: { type: "string", description: "Početni datum, GGGG-MM-DD; navedi zajedno sa toDate." },
  toDate: { type: "string", description: "Završni datum, GGGG-MM-DD; navedi zajedno sa fromDate." },
};

export function assistantTools(role: "owner" | "manager"): AssistantToolDefinition[] {
  const tools: AssistantToolDefinition[] = [
    {
      name: "get_schedule",
      description: "Čita raspored za jedan dan ili period do 31 dana. Koristi kad se pita ko radi, u kom sektoru, u kojoj smeni ili kada je odsustvo. Ne vraća privatne napomene ni podatke o plati.",
      input_schema: {
        type: "object",
        properties: {
          date: { type: "string", description: "Jedan datum u formatu GGGG-MM-DD; ako je izostavljen, koristi se današnji datum u Srbiji." },
          fromDate: { type: "string", description: "Početni datum za period, GGGG-MM-DD." },
          toDate: { type: "string", description: "Završni datum za period, GGGG-MM-DD." },
          employeeName: { type: "string", description: "Ime, prezime ili nadimak zaposlenog ako je pitanje za jednu osobu." },
          departmentName: { type: "string", description: "Naziv sektora ako je pitanje za jedan sektor." },
        },
        additionalProperties: false,
      },
    },
    {
      name: "get_analytics",
      description: "Čita proverljive rezultate postojeće obračunske logike za sate, prekovremeni rad, manjak, slobodne dane, kvotu, godišnji odmor, bolovanje i pregled po sektorima. Izaberi jednu temu.",
      input_schema: {
        type: "object",
        properties: {
          ...periodProperties,
          topic: {
            type: "string",
            enum: ["hours", "leave", "sectors", "overview"],
            description: "hours=sati i prekovremeni/manjak; leave=slobodni dani i odsustva; sectors=zbir po sektorima; overview=osnovni zbir.",
          },
          employeeName: { type: "string", description: "Ime, prezime ili nadimak za pregled pojedinca." },
          departmentName: { type: "string", description: "Naziv sektora za filtriranje." },
        },
        required: ["topic"],
        additionalProperties: false,
      },
    },
    {
      name: "get_app_help",
      description: "Koristi za pitanja kako se radi u aplikaciji ili za zahtev za izmenu podataka. Ovaj alat ne menja podatke.",
      input_schema: {
        type: "object",
        properties: { topic: { type: "string", description: "Kratka tema pitanja o aplikaciji." } },
        additionalProperties: false,
      },
    },
  ];

  if (role === "owner") {
    tools.push({
      name: "get_payroll_estimate",
      description: "Vlasnički alat za internu procenu zarade. Koristi samo kada korisnik izričito pita za iznos zarade, platu, dodatke ili isplatu. Uvek naglasi da procena nije zvanični obračun.",
      input_schema: {
        type: "object",
        properties: {
          ...periodProperties,
          employeeName: { type: "string", description: "Ime, prezime ili nadimak zaposlenog." },
          departmentName: { type: "string", description: "Naziv sektora za zbir." },
        },
        additionalProperties: false,
      },
    });
  }
  return tools;
}

export function isManagerMoneyQuestion(question: string): boolean {
  return /\b(plat\w*|zarad\w*|satnic\w*|ispla\w*|košt\w*|kost\w*|novac|iznos\w*|dinara|dinare|prevoz|dnevnic\w*|troš\w*|trosk\w*|bruto|neto|akontacij\w*|gotovin\w*|racun\w*|račun\w*|po\s+satu|za\s+sat)\b/i.test(question);
}

export function isLegalOrTaxQuestion(question: string): boolean {
  return /\b(zakon\w*|zakonsk\w*|porez\w*|poresk\w*|pravni\s+savet|advokat|tužb\w*|sudsk\w*)\b/i.test(question);
}

export function legalOrTaxRefusal(): string {
  return "Ne mogu da dajem pravne ili poreske savete niti da navodim zakonske norme. Mogu da prikažem interne podatke i pravila koja su podešena u Restoran HR.";
}

export function assistantSystemPrompt(role: "owner" | "manager", currentDate: string): string {
  return [
    "Ti si ugrađeni asistent aplikacije Restoran HR. Odgovaraš isključivo na srpskom jeziku latinicom.",
    `Današnji datum u Srbiji je ${currentDate}.`,
    "Dostupni su samo serverski alati navedeni uz ovaj zahtev. Za podatke o zaposlenima, rasporedu, satima, odsustvima, kvotama i sektorima koristi alat za svako pitanje; nikada ne zaključuj brojke iz prethodnih poruka niti ih izmišljaj. Prethodno korisničko pitanje, ako postoji, služi samo da razjasni na koga ili koji period se odnosi nastavak; prethodni odgovor nije dostupan i ne smeš se oslanjati na brojke iz njega.",
    "U odgovoru navedi period i obuhvat (zaposleni/sektor/svi) iz rezultata alata. Ako alat prijavi da nema unosa, profil ili stanje nije podešeno, reci to jasno. Ne nagađaj i ne preračunavaj, sabiraj ili izvodi nove brojke; koristi samo vrednosti koje je alat vratio.",
    "Ako pitanje traži promenu podataka, nemoj je izvršavati; objasni gde vlasnik ili menadžer može ručno da je unese u aplikaciji.",
    "Odbij teme koje nisu povezane sa Restoran HR. Ne daj pravne, poreske niti zakonske tvrdnje.",
    "Ako se u rezultatu pojavi DEMO, jasno označi svaki takav profil kao DEMO i upozori ako zbir uključuje DEMO podatke.",
    "Svaki iznos koji se odnosi na zaradu opiši kao internu procenu aplikacije, a ne kao zvanični obračun.",
    role === "manager"
      ? "Uloga je menadžer. Ne raspolažeš podacima o platama, satnicama, procenama zarade ili iznosima isplate; nemoj davati niti procenjivati te iznose. Reci da ih vidi samo vlasnik."
      : "Uloga je vlasnik. Iznose zarade prikazuj samo iz get_payroll_estimate i nikada ih nemoj preračunavati ili dopunjavati napamet.",
  ].join("\n");
}

export function managerMoneyRefusal(): string {
  return "Podatke o platama, satnicama i iznosima isplate može da vidi samo vlasnik. Mogu da pomognem sa rasporedom, satima, odsustvima i pregledom po sektorima bez iznosa zarade.";
}

export function appHelpAnswer(topic: string): string {
  const value = topic.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (/raspored|smena|smenu/.test(value)) {
    return "Raspored se pregleda i uređuje u odeljku „Raspored“. Izaberite mesec, sektor i zaposlenog; za stvarna čekiranja koristite odeljak „Čekiranja“. Asistent ne menja raspored.";
  }
  if (/zaposlen|profil|zaposljav/.test(value)) {
    return "Podaci zaposlenih se pregledaju i uređuju u odeljku „Zaposleni“, a profil se otvara izborom osobe. Asistent ne menja profile.";
  }
  if (/odsust|odmor|bolov|slobod/.test(value)) {
    return "Evidencija zahteva i odsustava nalazi se u odeljku „Odsustva“, a prikaz po datumu je i u „Rasporedu“. Asistent ne odobrava niti menja odsustva.";
  }
  if (/plat|obracun|obračun|isplat/.test(value)) {
    return "Vlasnik može pregledati internu procenu u odeljku „Plate“ i izveštaje u odeljku „Izveštaji“. Asistent ne menja obračune i ne zamenjuje zvanični obračun.";
  }
  if (/sektor/.test(value)) {
    return "Sektori i njihova podešavanja nalaze se u odeljku „Sektori“. Asistent ne menja sektore ni pravila.";
  }
  return "Asistent može da pregleda raspored, radne i noćne sate, prekovremeni rad i manjak, slobodne dane i odsustva, sektorske preglede i — samo za vlasnika — internu procenu zarade. Podaci se ne menjaju kroz čet.";
}
